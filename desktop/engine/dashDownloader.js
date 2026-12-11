const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { EventEmitter } = require('events');
const { fetchText, fetchBuffer } = require('./httpClient');
const { parseDash } = require('./dashParser');
const { DirectDownloader, uniqueOutputPath } = require('./directDownloader');
const { remuxToMp4 } = require('./ffmpeg');

class DashDownloader extends EventEmitter {
  constructor(options) {
    super();
    this.id = options.id;
    this.url = options.url;
    this.audioUrl = options.audioUrl || null;
    this.qualityHeight = Number(options.qualityHeight || 0);
    this.headers = options.headers || {};
    this.outputPath = options.outputPath;
    this.tempDir = path.join(options.tempDir, `dash_${this.id}`);
    this.connections = Math.max(1, Math.min(16, Number(options.connections || 8)));
    this.maxRetries = Math.max(1, Number(options.maxRetries || 5));
    this.globalLimiter = options.globalLimiter || null;
    this.itemLimiter = options.itemLimiter || null;
    this.onBytes = options.onBytes || null;

    this.abortController = null;
    this.activeChild = null;
    this.paused = false;
    this.cancelled = false;
  }

  async _downloadSegmentedStream(stream, destFile, label, signal) {
    const segDir = path.join(this.tempDir, label);
    fs.mkdirSync(segDir, { recursive: true });

    const parts = [];
    if (stream.initialization) {
      const { buffer } = await fetchBuffer(stream.initialization, this.headers, { signal });
      parts.push(buffer);
      if (this.onBytes) this.onBytes(buffer.length);
    }

    let totalBytes = parts.reduce((a, b) => a + b.length, 0);
    let nextIdx = 0;
    const buffers = new Array(stream.segments.length);
    const workers = Math.min(this.connections, Math.max(1, stream.segments.length));

    const runWorker = async () => {
      while (!signal.aborted && !this.paused && !this.cancelled) {
        const idx = nextIdx++;
        if (idx >= stream.segments.length) return;
        const seg = stream.segments[idx];
        const { buffer } = await fetchBuffer(seg.url, this.headers, { signal });
        if (this.itemLimiter) await this.itemLimiter.consume(buffer.length, signal);
        if (this.globalLimiter) await this.globalLimiter.consume(buffer.length, signal);
        buffers[idx] = buffer;
        totalBytes += buffer.length;
        if (this.onBytes) this.onBytes(buffer.length);
        this.emit('progress', {
          downloaded: totalBytes,
          totalSize: 0,
          speed: 0,
          eta: 0,
          resumeSupported: false,
          phase: `${label} ${idx + 1}/${stream.segments.length}`,
          segments: [],
        });
      }
    };

    await Promise.all(Array.from({ length: workers }, () => runWorker()));
    if (this.paused || this.cancelled) return null;

    const ws = fs.createWriteStream(destFile);
    for (const buf of [...parts, ...buffers]) {
      if (!buf) continue;
      await new Promise((resolve, reject) => ws.write(buf, (e) => (e ? reject(e) : resolve())));
    }
    await new Promise((resolve) => ws.end(resolve));
    return destFile;
  }

  async start() {
    this.paused = false;
    this.cancelled = false;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    fs.mkdirSync(this.tempDir, { recursive: true });
    fs.mkdirSync(path.dirname(this.outputPath), { recursive: true });

    let videoStream = null;
    let audioStream = null;

    // If caller already passed direct video baseUrl (or mpdUrl), handle both
    if (this.url.toLowerCase().includes('.mpd')) {
      const { text, finalUrl } = await fetchText(this.url, this.headers, { signal });
      const parsed = parseDash(text, finalUrl);
      if (parsed.qualities.length === 0) {
        throw new Error('DASH manifest contains no video streams');
      }
      videoStream =
        (this.qualityHeight
          ? parsed.qualities.find((q) => q.height === this.qualityHeight)
          : null) || parsed.qualities[0];
      audioStream = videoStream.audio || parsed.audioStreams[0] || null;
    } else {
      videoStream = { baseUrl: this.url, segments: [] };
      if (this.audioUrl) {
        audioStream = { baseUrl: this.audioUrl, segments: [] };
      }
    }

    const videoFile = path.join(this.tempDir, 'video_track.mp4');
    const audioFile = audioStream ? path.join(this.tempDir, 'audio_track.m4a') : null;

    let finalVideoPath = videoFile;
    if (videoStream.baseUrl && (!videoStream.segments || videoStream.segments.length === 0)) {
      const dl = new DirectDownloader({
        id: `${this.id}_v`,
        url: videoStream.baseUrl,
        headers: this.headers,
        outputPath: videoFile,
        tempDir: this.tempDir,
        connections: this.connections,
        maxRetries: this.maxRetries,
        globalLimiter: this.globalLimiter,
        itemLimiter: this.itemLimiter,
        onBytes: this.onBytes,
      });
      this.activeChild = dl;
      dl.on('progress', (p) => this.emit('progress', { ...p, phase: 'Descargando vídeo DASH' }));
      const res = await dl.start();
      if (res.status !== 'completed') {
        return { status: res.status, outputPath: this.outputPath };
      }
      finalVideoPath = res.outputPath;
    } else {
      finalVideoPath = await this._downloadSegmentedStream(videoStream, videoFile, 'video', signal);
      if (!finalVideoPath) {
        return { status: this.cancelled ? 'cancelled' : 'paused', outputPath: this.outputPath };
      }
    }

    let finalAudioPath = null;
    if (audioStream) {
      if (audioStream.baseUrl && (!audioStream.segments || audioStream.segments.length === 0)) {
        const dlA = new DirectDownloader({
          id: `${this.id}_a`,
          url: audioStream.baseUrl,
          headers: this.headers,
          outputPath: audioFile,
          tempDir: this.tempDir,
          connections: Math.min(4, this.connections),
          maxRetries: this.maxRetries,
          globalLimiter: this.globalLimiter,
          itemLimiter: this.itemLimiter,
          onBytes: this.onBytes,
        });
        this.activeChild = dlA;
        dlA.on('progress', (p) => this.emit('progress', { ...p, phase: 'Descargando audio DASH' }));
        const resA = await dlA.start();
        if (resA.status !== 'completed') {
          return { status: resA.status, outputPath: this.outputPath };
        }
        finalAudioPath = resA.outputPath;
      } else {
        finalAudioPath = await this._downloadSegmentedStream(audioStream, audioFile, 'audio', signal);
        if (!finalAudioPath) {
          return { status: this.cancelled ? 'cancelled' : 'paused', outputPath: this.outputPath };
        }
      }
    }

    this.activeChild = null;
    let finalOut = this.outputPath;
    if (!finalOut.toLowerCase().endsWith('.mp4')) {
      finalOut = `${finalOut.replace(/\.[^.]+$/, '')}.mp4`;
    }
    finalOut = await uniqueOutputPath(finalOut);

    await remuxToMp4({
      inputPath: finalVideoPath,
      audioPath: finalAudioPath,
      outputPath: finalOut,
      isTs: false,
      signal,
    });

    const st = fs.statSync(finalOut);
    await fsp.rm(this.tempDir, { recursive: true, force: true }).catch(() => {});

    return {
      status: 'completed',
      outputPath: finalOut,
      totalSize: st.size,
    };
  }

  pause() {
    this.paused = true;
    if (this.activeChild) this.activeChild.pause();
    if (this.abortController) this.abortController.abort();
  }

  cancel() {
    this.cancelled = true;
    if (this.activeChild) this.activeChild.cancel();
    if (this.abortController) this.abortController.abort();
    fsp.rm(this.tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = DashDownloader;
