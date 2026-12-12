const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { fetchText, fetchBuffer } = require('./httpClient');
const { parseHls } = require('./hlsParser');
const { remuxToMp4 } = require('./ffmpeg');
const { uniqueOutputPath } = require('./directDownloader');

function sequenceToIv(seq) {
  const iv = Buffer.alloc(16, 0);
  iv.writeUInt32BE(Math.floor(seq / 0x100000000), 8);
  iv.writeUInt32BE(seq >>> 0, 12);
  return iv;
}

function parseHexIv(ivStr, seq) {
  if (!ivStr) return sequenceToIv(seq);
  const clean = ivStr.replace(/^0x/i, '').padStart(32, '0').slice(-32);
  return Buffer.from(clean, 'hex');
}

class HlsDownloader extends EventEmitter {
  constructor(options) {
    super();
    this.id = options.id;
    this.url = options.url;
    this.audioUrl = options.audioUrl || null;
    this.headers = options.headers || {};
    this.outputPath = options.outputPath;
    this.tempDir = path.join(options.tempDir, `hls_${this.id}`);
    this.connections = Math.max(1, Math.min(16, Number(options.connections || 8)));
    this.maxRetries = Math.max(1, Number(options.maxRetries || 5));
    this.globalLimiter = options.globalLimiter || null;
    this.itemLimiter = options.itemLimiter || null;
    this.onBytes = options.onBytes || null;

    this.abortController = null;
    this.paused = false;
    this.cancelled = false;
    this.workerStates = [];
    this.downloadedBytes = 0;
    this.totalSegments = 0;
    this.completedSegments = 0;
    this.estimatedTotalBytes = 0;
    this.lastSpeedBytes = 0;
    this.lastSpeedAt = Date.now();
    this.currentSpeed = 0;
  }

  _emitProgress(phaseLabel) {
    const now = Date.now();
    const dt = (now - this.lastSpeedAt) / 1000;
    if (dt >= 0.4) {
      const delta = Math.max(0, this.downloadedBytes - this.lastSpeedBytes);
      if (dt > 0) {
        const instant = delta / dt;
        this.currentSpeed = this.currentSpeed > 0 ? this.currentSpeed * 0.45 + instant * 0.55 : instant;
      }
      this.lastSpeedBytes = this.downloadedBytes;
      this.lastSpeedAt = now;
    }

    if (this.completedSegments > 0 && this.totalSegments > 0) {
      const avgSegBytes = this.downloadedBytes / this.completedSegments;
      this.estimatedTotalBytes = Math.max(this.downloadedBytes, Math.round(avgSegBytes * this.totalSegments));
    }

    const remaining = Math.max(0, this.estimatedTotalBytes - this.downloadedBytes);
    const eta = this.currentSpeed > 0 ? Math.ceil(remaining / this.currentSpeed) : 0;

    this.emit('progress', {
      downloaded: this.downloadedBytes,
      totalSize: this.estimatedTotalBytes,
      speed: Math.round(this.currentSpeed),
      eta,
      resumeSupported: true,
      phase: phaseLabel || `Segmentos ${this.completedSegments}/${this.totalSegments}`,
      segments: this.workerStates.map((w) => ({
        id: w.id,
        start: 0,
        end: Math.max(1, w.total),
        size: Math.max(1, w.total),
        downloaded: w.downloaded,
        status: w.status,
      })),
    });
  }

  async _resolveMediaPlaylist(playlistUrl, signal) {
    const { text, finalUrl } = await fetchText(playlistUrl, this.headers, { signal });
    const parsed = parseHls(text, finalUrl);
    if (parsed.isMaster) {
      if (parsed.variants.length === 0) {
        throw new Error('HLS master playlist has no playable variants');
      }
      const best = parsed.variants[0];
      if (!this.audioUrl && best.audioUrl) {
        this.audioUrl = best.audioUrl;
      }
      return this._resolveMediaPlaylist(best.url, signal);
    }
    return parsed;
  }

  async _downloadTrackSegments(playlist, trackDir, labelPrefix, signal) {
    fs.mkdirSync(trackDir, { recursive: true });
    const keyCache = new Map();
    const mapCache = new Map();
    const segPaths = new Array(playlist.segments.length);

    let nextIdx = 0;
    const workerCount = Math.min(this.connections, Math.max(1, playlist.segments.length));

    const getKey = async (uri) => {
      if (keyCache.has(uri)) return keyCache.get(uri);
      const { buffer } = await fetchBuffer(uri, this.headers, { signal });
      keyCache.set(uri, buffer);
      return buffer;
    };

    const getMap = async (mapObj) => {
      const cacheKey = `${mapObj.uri}|${mapObj.byteRange ? mapObj.byteRange.offset : ''}`;
      if (mapCache.has(cacheKey)) return mapCache.get(cacheKey);
      const hdrs = { ...this.headers };
      if (mapObj.byteRange) {
        const start = mapObj.byteRange.offset || 0;
        const end = start + mapObj.byteRange.length - 1;
        hdrs.Range = `bytes=${start}-${end}`;
      }
      const { buffer } = await fetchBuffer(mapObj.uri, hdrs, { signal });
      mapCache.set(cacheKey, buffer);
      return buffer;
    };

    const runWorker = async (workerSlot) => {
      const state = this.workerStates[workerSlot] || {
        id: workerSlot + 1,
        downloaded: 0,
        total: 1,
        status: 'Waiting',
      };
      this.workerStates[workerSlot] = state;

      while (!signal.aborted && !this.paused && !this.cancelled) {
        const idx = nextIdx;
        nextIdx += 1;
        if (idx >= playlist.segments.length) {
          state.status = 'Done';
          return;
        }

        const seg = playlist.segments[idx];
        const ext = playlist.isFmp4 ? '.m4s' : '.ts';
        const segFile = path.join(trackDir, `seg_${String(idx).padStart(6, '0')}${ext}`);
        segPaths[idx] = segFile;

        // Resume support: skip segment if already completed on disk
        if (fs.existsSync(segFile)) {
          const st = fs.statSync(segFile);
          if (st.size > 0) {
            this.downloadedBytes += st.size;
            this.completedSegments += 1;
            state.downloaded += st.size;
            state.total = Math.max(state.total, state.downloaded);
            state.status = `${labelPrefix} #${idx + 1} (cached)`;
            continue;
          }
        }

        let attempt = 0;
        while (attempt < this.maxRetries) {
          if (signal.aborted || this.paused || this.cancelled) return;
          attempt += 1;
          try {
            state.status = `${labelPrefix} #${idx + 1}/${playlist.segments.length}`;
            const reqHeaders = { ...this.headers };
            if (seg.byteRange) {
              const start = seg.byteRange.offset || 0;
              const end = start + seg.byteRange.length - 1;
              reqHeaders.Range = `bytes=${start}-${end}`;
            }

            const { buffer } = await fetchBuffer(seg.url, reqHeaders, { signal });
            if (this.itemLimiter) await this.itemLimiter.consume(buffer.length, signal);
            if (this.globalLimiter) await this.globalLimiter.consume(buffer.length, signal);

            let outputBuf = buffer;
            if (seg.key && seg.key.method === 'AES-128' && seg.key.uri) {
              const keyBuf = await getKey(seg.key.uri);
              const ivBuf = parseHexIv(seg.key.iv, seg.sequence);
              const decipher = crypto.createDecipheriv('aes-128-cbc', keyBuf, ivBuf);
              outputBuf = Buffer.concat([decipher.update(buffer), decipher.final()]);
            }

            if (playlist.isFmp4 && idx === 0 && seg.map && seg.map.uri) {
              const initBuf = await getMap(seg.map);
              outputBuf = Buffer.concat([initBuf, outputBuf]);
            }

            const tmpPart = `${segFile}.tmp`;
            await fsp.writeFile(tmpPart, outputBuf);
            await fsp.rename(tmpPart, segFile);

            this.downloadedBytes += outputBuf.length;
            this.completedSegments += 1;
            state.downloaded += outputBuf.length;
            state.total = Math.max(state.total, state.downloaded);
            if (this.onBytes) this.onBytes(outputBuf.length);
            break;
          } catch (err) {
            if (signal.aborted || this.paused || this.cancelled) return;
            if (attempt >= this.maxRetries) throw err;
            state.status = `Retry #${idx + 1} (${attempt})`;
            await new Promise((r) => setTimeout(r, 350 * attempt));
          }
        }
      }
    };

    const workers = [];
    for (let w = 0; w < workerCount; w++) {
      workers.push(runWorker(w));
    }
    await Promise.all(workers);

    return segPaths;
  }

  async _assembleFmp4Track(segPaths, outFile) {
    const writeStream = fs.createWriteStream(outFile);
    for (const segPath of segPaths) {
      const data = await fsp.readFile(segPath);
      await new Promise((resolve, reject) => {
        writeStream.write(data, (err) => (err ? reject(err) : resolve()));
      });
    }
    await new Promise((resolve) => writeStream.end(resolve));
  }

  async start() {
    this.paused = false;
    this.cancelled = false;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    fs.mkdirSync(this.tempDir, { recursive: true });
    fs.mkdirSync(path.dirname(this.outputPath), { recursive: true });

    const videoPlaylist = await this._resolveMediaPlaylist(this.url, signal);
    if (videoPlaylist.segments.length === 0) {
      throw new Error('HLS playlist contains 0 segments');
    }

    let audioPlaylist = null;
    if (this.audioUrl) {
      audioPlaylist = await this._resolveMediaPlaylist(this.audioUrl, signal);
    }

    this.downloadedBytes = 0;
    this.completedSegments = 0;
    this.totalSegments =
      videoPlaylist.segments.length + (audioPlaylist ? audioPlaylist.segments.length : 0);
    this.workerStates = Array.from({ length: Math.min(this.connections, this.totalSegments) }, (_, i) => ({
      id: i + 1,
      downloaded: 0,
      total: 1,
      status: 'Waiting',
    }));

    this.lastSpeedBytes = 0;
    this.lastSpeedAt = Date.now();

    const progressTimer = setInterval(() => this._emitProgress(), 500);
    let videoSegs = [];
    let audioSegs = [];

    try {
      videoSegs = await this._downloadTrackSegments(
        videoPlaylist,
        path.join(this.tempDir, 'video'),
        'Video',
        signal
      );

      if (audioPlaylist && !this.paused && !this.cancelled) {
        audioSegs = await this._downloadTrackSegments(
          audioPlaylist,
          path.join(this.tempDir, 'audio'),
          'Audio',
          signal
        );
      }
    } finally {
      clearInterval(progressTimer);
    }

    if (this.paused || this.cancelled) {
      this._emitProgress('Pausado');
      return { status: this.cancelled ? 'cancelled' : 'paused', outputPath: this.outputPath };
    }

    this._emitProgress('Ensamblando MP4 con FFmpeg...');

    let finalOut = this.outputPath;
    if (!finalOut.toLowerCase().endsWith('.mp4')) {
      finalOut = `${finalOut.replace(/\.[^.]+$/, '')}.mp4`;
    }
    finalOut = await uniqueOutputPath(finalOut);

    if (videoPlaylist.isFmp4) {
      const videoCombined = path.join(this.tempDir, 'video_combined.mp4');
      await this._assembleFmp4Track(videoSegs, videoCombined);

      let audioCombined = null;
      if (audioSegs.length > 0) {
        audioCombined = path.join(this.tempDir, 'audio_combined.mp4');
        await this._assembleFmp4Track(audioSegs, audioCombined);
      }

      await remuxToMp4({
        inputPath: videoCombined,
        audioPath: audioCombined,
        outputPath: finalOut,
        isTs: false,
        signal,
      });
    } else {
      const videoCombinedTs = path.join(this.tempDir, 'video_combined.ts');
      await this._assembleFmp4Track(videoSegs, videoCombinedTs);

      let audioCombinedTs = null;
      if (audioSegs.length > 0) {
        audioCombinedTs = path.join(this.tempDir, 'audio_combined.ts');
        await this._assembleFmp4Track(audioSegs, audioCombinedTs);
      }

      await remuxToMp4({
        inputPath: videoCombinedTs,
        audioPath: audioCombinedTs,
        outputPath: finalOut,
        isTs: true,
        signal,
      });
    }

    const finalStat = fs.statSync(finalOut);
    await fsp.rm(this.tempDir, { recursive: true, force: true }).catch(() => {});

    this.downloadedBytes = finalStat.size;
    this.estimatedTotalBytes = finalStat.size;
    this._emitProgress('Completado');

    return {
      status: 'completed',
      outputPath: finalOut,
      totalSize: finalStat.size,
    };
  }

  pause() {
    this.paused = true;
    if (this.abortController) {
      this.abortController.abort();
    }
  }

  cancel() {
    this.cancelled = true;
    if (this.abortController) {
      this.abortController.abort();
    }
    fsp.rm(this.tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = HlsDownloader;
