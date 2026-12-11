const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('os');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const { resolveFfmpegPath } = require('../desktop/engine/ffmpeg');
const { parseHls } = require('../desktop/engine/hlsParser');
const { parseDash } = require('../desktop/engine/dashParser');
const { DirectDownloader } = require('../desktop/engine/directDownloader');
const HlsDownloader = require('../desktop/engine/hlsDownloader');
const DashDownloader = require('../desktop/engine/dashDownloader');
const { Store } = require('../desktop/engine/store');
const { DownloadManager } = require('../desktop/engine/downloadManager');
const BridgeServer = require('../desktop/engine/bridgeServer');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('HLS parser extracts sorted qualities and separate audio track', () => {
  const master = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Esp",DEFAULT=YES,URI="audio/es.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480,AUDIO="aud"',
    '480p/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=3500000,RESOLUTION=1920x1080,AUDIO="aud"',
    '1080p/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=1800000,RESOLUTION=1280x720,AUDIO="aud"',
    '720p/index.m3u8',
  ].join('\n');

  const parsed = parseHls(master, 'https://cdn.example.test/video/master.m3u8');
  assert.equal(parsed.isMaster, true);
  assert.equal(parsed.variants.length, 3);
  assert.equal(parsed.variants[0].height, 1080);
  assert.equal(parsed.variants[0].label, '1080p HD');
  assert.equal(parsed.variants[0].url, 'https://cdn.example.test/video/1080p/index.m3u8');
  assert.equal(parsed.variants[0].audioUrl, 'https://cdn.example.test/video/audio/es.m3u8');
  assert.equal(parsed.variants[2].height, 480);
});

test('DASH parser extracts video qualities paired with best audio', () => {
  const mpd = `<?xml version="1.0"?>
  <MPD mediaPresentationDuration="PT10S">
    <Period>
      <AdaptationSet mimeType="video/mp4" contentType="video">
        <Representation id="v480" width="854" height="480" bandwidth="900000"><BaseURL>v480.mp4</BaseURL></Representation>
        <Representation id="v1080" width="1920" height="1080" bandwidth="3200000"><BaseURL>v1080.mp4</BaseURL></Representation>
      </AdaptationSet>
      <AdaptationSet mimeType="audio/mp4" contentType="audio">
        <Representation id="a128" bandwidth="128000"><BaseURL>a128.m4a</BaseURL></Representation>
      </AdaptationSet>
    </Period>
  </MPD>`;

  const parsed = parseDash(mpd, 'https://cdn.example.test/dash/manifest.mpd');
  assert.equal(parsed.qualities.length, 2);
  assert.equal(parsed.qualities[0].height, 1080);
  assert.equal(parsed.qualities[0].baseUrl, 'https://cdn.example.test/dash/v1080.mp4');
  assert.equal(parsed.qualities[0].audio.baseUrl, 'https://cdn.example.test/dash/a128.m4a');
});

test('DirectDownloader multi-segment download with header check, pause/resume, and SHA-256 verification', async () => {
  const tmpDir = makeTempDir('streamdm_direct_');
  const payload = crypto.randomBytes(2 * 1024 * 1024); // 2 MB
  const expectedHash = crypto.createHash('sha256').update(payload).digest('hex');

  const server = http.createServer((req, res) => {
    if (req.headers.referer !== 'https://embed.example.test/' || req.headers.cookie !== 'session=ok') {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'Content-Length': payload.length,
        'Accept-Ranges': 'bytes',
        'Content-Type': 'application/octet-stream',
      });
      res.end();
      return;
    }

    const range = req.headers.range;
    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/);
      const start = Number(m[1]);
      const end = m[2] ? Number(m[2]) : payload.length - 1;
      const chunk = payload.subarray(start, end + 1);
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${payload.length}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunk.length,
      });
      // Throttle slightly so pause can interrupt cleanly
      setTimeout(() => res.end(chunk), 30);
      return;
    }

    res.writeHead(200, { 'Content-Length': payload.length });
    res.end(payload);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const outPath = path.join(tmpDir, 'out', 'sample.bin');
    const dl = new DirectDownloader({
      id: 'test_direct_1',
      url: `http://127.0.0.1:${port}/sample.bin`,
      headers: {
        Referer: 'https://embed.example.test/',
        Cookie: 'session=ok',
      },
      outputPath: outPath,
      tempDir: path.join(tmpDir, 'parts'),
      connections: 4,
    });

    // Pause deterministically once download starts receiving segments, then resume
    let didPause = false;
    dl.on('progress', () => {
      if (!didPause) {
        didPause = true;
        setTimeout(() => dl.pause(), 10);
      }
    });
    const firstRun = await dl.start();
    assert.equal(firstRun.status, 'paused');

    const secondRun = await dl.start();
    assert.equal(secondRun.status, 'completed');
    const actualBytes = fs.readFileSync(secondRun.outputPath);
    const actualHash = crypto.createHash('sha256').update(actualBytes).digest('hex');
    assert.equal(actualHash, expectedHash);
  } finally {
    if (server.closeAllConnections) server.closeAllConnections();
    await new Promise((r) => server.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HlsDownloader downloads AES-128 encrypted TS segments and remuxes valid MP4 via ffmpeg', async () => {
  const tmpDir = makeTempDir('streamdm_hls_');
  const ffmpeg = resolveFfmpegPath();

  // Generate 2 real MPEG-TS segments using bundled ffmpeg-static
  const seg1Raw = path.join(tmpDir, 'seg1.ts');
  const seg2Raw = path.join(tmpDir, 'seg2.ts');
  const gen1 = spawnSync(
    ffmpeg,
    ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=1', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '1', '-c:v', 'mpeg2video', '-c:a', 'aac', '-f', 'mpegts', seg1Raw],
    { windowsHide: true }
  );
  assert.equal(gen1.status, 0, `ffmpeg gen1 failed: ${gen1.stderr?.toString()}`);

  const gen2 = spawnSync(
    ffmpeg,
    ['-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x240:d=1', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '1', '-c:v', 'mpeg2video', '-c:a', 'aac', '-f', 'mpegts', seg2Raw],
    { windowsHide: true }
  );
  assert.equal(gen2.status, 0, `ffmpeg gen2 failed: ${gen2.stderr?.toString()}`);

  const aesKey = crypto.randomBytes(16);
  const iv = Buffer.alloc(16, 0);
  iv.writeUInt32BE(0, 12); // media sequence 0
  const enc = (buf, seq) => {
    const segIv = Buffer.alloc(16, 0);
    segIv.writeUInt32BE(seq, 12);
    const c = crypto.createCipheriv('aes-128-cbc', aesKey, segIv);
    return Buffer.concat([c.update(buf), c.final()]);
  };

  const seg1Enc = enc(fs.readFileSync(seg1Raw), 0);
  const seg2Enc = enc(fs.readFileSync(seg2Raw), 1);

  const server = http.createServer((req, res) => {
    if (req.url === '/master.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720\n/720p.m3u8\n');
    } else if (req.url === '/720p.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end(
        '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-KEY:METHOD=AES-128,URI="/key.bin"\n#EXTINF:1.0,\n/seg0.ts\n#EXTINF:1.0,\n/seg1.ts\n#EXT-X-ENDLIST\n'
      );
    } else if (req.url === '/key.bin') {
      res.writeHead(200);
      res.end(aesKey);
    } else if (req.url === '/seg0.ts') {
      res.writeHead(200);
      res.end(seg1Enc);
    } else if (req.url === '/seg1.ts') {
      res.writeHead(200);
      res.end(seg2Enc);
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const outPath = path.join(tmpDir, 'final.mp4');
    const hls = new HlsDownloader({
      id: 'hls_1',
      url: `http://127.0.0.1:${port}/master.m3u8`,
      outputPath: outPath,
      tempDir: path.join(tmpDir, 'work'),
      connections: 2,
    });
    const res = await hls.start();
    assert.equal(res.status, 'completed');
    assert.ok(fs.existsSync(res.outputPath));
    const mp4Head = fs.readFileSync(res.outputPath).subarray(4, 8).toString('ascii');
    assert.equal(mp4Head, 'ftyp');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DashDownloader downloads video + audio BaseURL streams and muxes valid MP4', async () => {
  const tmpDir = makeTempDir('streamdm_dash_');
  const ffmpeg = resolveFfmpegPath();

  const videoMp4 = path.join(tmpDir, 'v.mp4');
  const audioM4a = path.join(tmpDir, 'a.m4a');
  const gV = spawnSync(
    ffmpeg,
    ['-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x240:d=1', '-t', '1', '-c:v', 'mpeg4', videoMp4],
    { windowsHide: true }
  );
  assert.equal(gV.status, 0);
  const gA = spawnSync(
    ffmpeg,
    ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '1', '-c:a', 'aac', audioM4a],
    { windowsHide: true }
  );
  assert.equal(gA.status, 0);

  const vBuf = fs.readFileSync(videoMp4);
  const aBuf = fs.readFileSync(audioM4a);

  const server = http.createServer((req, res) => {
    if (req.url === '/manifest.mpd') {
      res.writeHead(200, { 'Content-Type': 'application/dash+xml' });
      res.end(`<MPD mediaPresentationDuration="PT1S"><Period>
        <AdaptationSet mimeType="video/mp4"><Representation id="v1" width="320" height="240" bandwidth="500000"><BaseURL>/v.mp4</BaseURL></Representation></AdaptationSet>
        <AdaptationSet mimeType="audio/mp4"><Representation id="a1" bandwidth="64000"><BaseURL>/a.m4a</BaseURL></Representation></AdaptationSet>
      </Period></MPD>`);
    } else if (req.url === '/v.mp4') {
      res.writeHead(200, { 'Content-Length': vBuf.length });
      res.end(vBuf);
    } else if (req.url === '/a.m4a') {
      res.writeHead(200, { 'Content-Length': aBuf.length });
      res.end(aBuf);
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const outPath = path.join(tmpDir, 'dash_out.mp4');
    const dash = new DashDownloader({
      id: 'dash_1',
      url: `http://127.0.0.1:${port}/manifest.mpd`,
      outputPath: outPath,
      tempDir: path.join(tmpDir, 'work'),
      connections: 2,
    });
    const res = await dash.start();
    assert.equal(res.status, 'completed');
    assert.ok(fs.existsSync(res.outputPath));
    const mp4Head = fs.readFileSync(res.outputPath).subarray(4, 8).toString('ascii');
    assert.equal(mp4Head, 'ftyp');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BridgeServer /api/ping, /api/probe, /api/downloads and quota limit enforcement', async () => {
  const dataDir = makeTempDir('streamdm_bridge_');
  const store = new Store(dataDir);
  store.settings.downloadDir = path.join(dataDir, 'downloads');
  store.settings.autoStartExtensionDownloads = true;

  const dm = new DownloadManager(store);
  const bridge = new BridgeServer({ downloadManager: dm, port: 0 });
  const port = await bridge.start();

  // Mock media server
  const mediaServer = http.createServer((req, res) => {
    if (req.url === '/master.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080\n/v1080.m3u8\n');
    } else if (req.url === '/file.bin') {
      const b = Buffer.alloc(65536, 7);
      res.writeHead(200, { 'Content-Length': b.length, 'Accept-Ranges': 'bytes' });
      res.end(b);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => mediaServer.listen(0, '127.0.0.1', r));
  const mPort = mediaServer.address().port;

  try {
    const pingRes = await fetch(`http://127.0.0.1:${port}/api/ping`).then((r) => r.json());
    assert.equal(pingRes.ok, true);
    assert.equal(pingRes.app, 'StreamDM');

    const probeRes = await fetch(`http://127.0.0.1:${port}/api/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `http://127.0.0.1:${mPort}/master.m3u8` }),
    }).then((r) => r.json());
    assert.equal(probeRes.ok, true);
    assert.equal(probeRes.type, 'hls');
    assert.equal(probeRes.qualities[0].height, 1080);

    const dlRes = await fetch(`http://127.0.0.1:${port}/api/downloads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: `http://127.0.0.1:${mPort}/file.bin`,
        filename: 'test_bridge.bin',
        startNow: true,
      }),
    }).then((r) => r.json());
    assert.equal(dlRes.ok, true);

    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timeout waiting for completion')), 5000);
      const check = () => {
        const rec = dm.getDownload(dlRes.id);
        if (rec && rec.status === 'Complete') {
          clearTimeout(timeout);
          resolve();
        }
      };
      dm.on('download-updated', check);
      check();
    });

    // Test quota enforcement
    dm.updateSettings({ quotaEnabled: true, quotaMaxMb: 1, quotaWindowHours: 5 });
    store.recordUsageBytes(2 * 1024 * 1024);
    assert.equal(dm.isQuotaExceeded(), true);
  } finally {
    dm.shutdown();
    await bridge.stop();
    await new Promise((r) => mediaServer.close(r));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
