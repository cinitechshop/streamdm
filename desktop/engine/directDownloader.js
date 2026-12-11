const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { EventEmitter } = require('events');
const { probeUrl, openStream } = require('./httpClient');

async function safeRename(src, dest, retries = 8) {
  for (let i = 0; i < retries; i++) {
    try {
      await fsp.rename(src, dest);
      return;
    } catch (err) {
      if ((err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES') && i < retries - 1) {
        await new Promise((r) => setTimeout(r, 150 * (i + 1)));
        continue;
      }
      if (err.code === 'EXDEV') {
        await fsp.copyFile(src, dest);
        await fsp.unlink(src).catch(() => {});
        return;
      }
      throw err;
    }
  }
}

async function uniqueOutputPath(targetPath) {
  const dir = path.dirname(targetPath);
  const ext = path.extname(targetPath);
  const base = path.basename(targetPath, ext);
  let candidate = targetPath;
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${counter})${ext}`);
    counter += 1;
  }
  return candidate;
}

class DirectDownloader extends EventEmitter {
  constructor(options) {
    super();
    this.id = options.id;
    this.url = options.url;
    this.headers = options.headers || {};
    this.outputPath = options.outputPath;
    this.tempDir = options.tempDir;
    this.connections = Math.max(1, Math.min(16, Number(options.connections || 8)));
    this.maxRetries = Math.max(1, Number(options.maxRetries || 5));
    this.globalLimiter = options.globalLimiter || null;
    this.itemLimiter = options.itemLimiter || null;
    this.onBytes = options.onBytes || null;

    this.partPath = path.join(this.tempDir, `${this.id}.part`);
    this.metaPath = path.join(this.tempDir, `${this.id}.meta.json`);
    this.abortController = null;
    this.paused = false;
    this.cancelled = false;
    this.segments = [];
    this.totalSize = Number(options.totalSize || 0);
    this.resumeSupported = false;
    this.lastSpeedBytes = 0;
    this.lastSpeedAt = Date.now();
    this.currentSpeed = 0;
  }

  _saveMeta() {
    try {
      fs.mkdirSync(this.tempDir, { recursive: true });
      const data = {
        url: this.url,
        totalSize: this.totalSize,
        resumeSupported: this.resumeSupported,
        segments: this.segments.map((s) => ({
          id: s.id,
          start: s.start,
          end: s.end,
          downloaded: s.downloaded,
          status: s.status,
        })),
      };
      fs.writeFileSync(this.metaPath, JSON.stringify(data), 'utf8');
    } catch {
      // Non-fatal checkpoint error
    }
  }

  _loadMeta() {
    if (!fs.existsSync(this.metaPath) || !fs.existsSync(this.partPath)) {
      return null;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.metaPath, 'utf8'));
      if (parsed && Array.isArray(parsed.segments) && parsed.segments.length > 0) {
        return parsed;
      }
    } catch {
      // Ignore corrupt meta
    }
    return null;
  }

  _emitProgress(force = false) {
    const now = Date.now();
    const dt = (now - this.lastSpeedAt) / 1000;
    const totalDownloaded = this.segments.reduce((acc, s) => acc + s.downloaded, 0);

    if (dt >= 0.4 || force) {
      const delta = Math.max(0, totalDownloaded - this.lastSpeedBytes);
      if (dt > 0) {
        const instant = delta / dt;
        this.currentSpeed = this.currentSpeed > 0 ? this.currentSpeed * 0.45 + instant * 0.55 : instant;
      }
      this.lastSpeedBytes = totalDownloaded;
      this.lastSpeedAt = now;
    }

    const remaining = this.totalSize > 0 ? Math.max(0, this.totalSize - totalDownloaded) : 0;
    const eta = this.currentSpeed > 0 && remaining > 0 ? Math.ceil(remaining / this.currentSpeed) : 0;

    this.emit('progress', {
      downloaded: totalDownloaded,
      totalSize: this.totalSize,
      speed: Math.round(this.currentSpeed),
      eta,
      resumeSupported: this.resumeSupported,
      segments: this.segments.map((s) => ({
        id: s.id,
        start: s.start,
        end: s.end,
        size: s.end >= s.start ? s.end - s.start + 1 : 0,
        downloaded: s.downloaded,
        status: s.status,
      })),
    });
  }

  async start() {
    this.paused = false;
    this.cancelled = false;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    fs.mkdirSync(this.tempDir, { recursive: true });
    fs.mkdirSync(path.dirname(this.outputPath), { recursive: true });

    const existing = this._loadMeta();
    let probe;
    if (existing && existing.resumeSupported && existing.totalSize > 0) {
      this.totalSize = existing.totalSize;
      this.resumeSupported = true;
      this.segments = existing.segments.map((s) => ({
        ...s,
        status: s.downloaded >= s.end - s.start + 1 ? 'Done' : 'Waiting',
      }));
    } else {
      try {
        probe = await probeUrl(this.url, this.headers, { signal });
      } catch (err) {
        if (this.paused || this.cancelled) {
          return { status: this.cancelled ? 'cancelled' : 'paused', outputPath: this.outputPath };
        }
        throw err;
      }
      if (this.paused || this.cancelled) {
        return { status: this.cancelled ? 'cancelled' : 'paused', outputPath: this.outputPath };
      }
      this.url = probe.finalUrl || this.url;
      this.totalSize = probe.contentLength || this.totalSize || 0;
      this.resumeSupported = Boolean(probe.acceptRanges && this.totalSize > 0);

      if (this.resumeSupported && this.totalSize >= 256 * 1024 && this.connections > 1) {
        const count = Math.min(this.connections, Math.max(1, Math.floor(this.totalSize / (128 * 1024))));
        const chunkSize = Math.floor(this.totalSize / count);
        this.segments = [];
        for (let i = 0; i < count; i++) {
          const start = i * chunkSize;
          const end = i === count - 1 ? this.totalSize - 1 : (i + 1) * chunkSize - 1;
          this.segments.push({
            id: i + 1,
            start,
            end,
            downloaded: 0,
            status: 'Waiting',
          });
        }
      } else {
        this.segments = [
          {
            id: 1,
            start: 0,
            end: this.totalSize > 0 ? this.totalSize - 1 : -1,
            downloaded: 0,
            status: 'Waiting',
          },
        ];
      }
      this._saveMeta();
    }

    this.lastSpeedBytes = this.segments.reduce((acc, s) => acc + s.downloaded, 0);
    this.lastSpeedAt = Date.now();
    this._emitProgress(true);

    const fileHandle = await fsp.open(this.partPath, fs.existsSync(this.partPath) ? 'r+' : 'w+');
    const progressTimer = setInterval(() => {
      this._saveMeta();
      this._emitProgress(true);
    }, 650);

    try {
      await Promise.all(
        this.segments.map((seg) => this._downloadSegment(seg, fileHandle, signal))
      );
    } finally {
      clearInterval(progressTimer);
      await fileHandle.close().catch(() => {});
    }

    if (this.paused || this.cancelled) {
      this._saveMeta();
      this._emitProgress(true);
      return { status: this.cancelled ? 'cancelled' : 'paused', outputPath: this.outputPath };
    }

    const totalDownloaded = this.segments.reduce((acc, s) => acc + s.downloaded, 0);
    if (!this.totalSize && totalDownloaded > 0) {
      this.totalSize = totalDownloaded;
    }

    const finalPath = await uniqueOutputPath(this.outputPath);
    await safeRename(this.partPath, finalPath);
    await fsp.unlink(this.metaPath).catch(() => {});

    this._emitProgress(true);
    return {
      status: 'completed',
      outputPath: finalPath,
      totalSize: this.totalSize || totalDownloaded,
    };
  }

  async _downloadSegment(seg, fileHandle, signal) {
    const segTotal = seg.end >= seg.start ? seg.end - seg.start + 1 : 0;
    if (segTotal > 0 && seg.downloaded >= segTotal) {
      seg.status = 'Done';
      return;
    }

    let attempt = 0;
    while (attempt < this.maxRetries) {
      if (signal.aborted || this.paused || this.cancelled) return;
      attempt += 1;
      try {
        seg.status = 'Send GET...';
        const reqStart = this.resumeSupported ? seg.start + seg.downloaded : undefined;
        const reqEnd = this.resumeSupported && seg.end >= 0 ? seg.end : undefined;

        if (!this.resumeSupported) {
          seg.downloaded = 0;
        }

        const { res } = await openStream(this.url, this.headers, {
          start: reqStart,
          end: reqEnd,
          signal,
        });

        seg.status = 'Receiving data...';
        let writeOffset = this.resumeSupported ? seg.start + seg.downloaded : 0;

        await new Promise((resolve, reject) => {
          let chain = Promise.resolve();
          let streamEnded = false;
          let failed = false;

          const abortHandler = () => {
            res.destroy(new Error('Aborted'));
          };
          signal.addEventListener('abort', abortHandler, { once: true });

          res.on('data', (chunk) => {
            if (failed) return;
            res.pause();
            chain = chain
              .then(async () => {
                if (signal.aborted) throw new Error('Aborted');
                if (this.itemLimiter) await this.itemLimiter.consume(chunk.length, signal);
                if (this.globalLimiter) await this.globalLimiter.consume(chunk.length, signal);

                let toWrite = chunk;
                if (segTotal > 0 && seg.downloaded + chunk.length > segTotal) {
                  toWrite = chunk.subarray(0, segTotal - seg.downloaded);
                }
                if (toWrite.length > 0) {
                  await fileHandle.write(toWrite, 0, toWrite.length, writeOffset);
                  writeOffset += toWrite.length;
                  seg.downloaded += toWrite.length;
                  if (this.onBytes) this.onBytes(toWrite.length);
                }
                if (!streamEnded) res.resume();
              })
              .catch((err) => {
                failed = true;
                signal.removeEventListener('abort', abortHandler);
                res.destroy(err);
                reject(err);
              });
          });

          res.on('end', () => {
            streamEnded = true;
            chain
              .then(() => {
                signal.removeEventListener('abort', abortHandler);
                resolve();
              })
              .catch(reject);
          });

          res.on('error', (err) => {
            failed = true;
            signal.removeEventListener('abort', abortHandler);
            reject(err);
          });
        });

        seg.status = 'Done';
        return;
      } catch (err) {
        if (signal.aborted || this.paused || this.cancelled) {
          seg.status = 'Paused';
          return;
        }
        if (attempt >= this.maxRetries) {
          seg.status = `Error: ${err.message}`;
          throw err;
        }
        seg.status = `Retry ${attempt}...`;
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }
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
    fs.unlink(this.partPath, () => {});
    fs.unlink(this.metaPath, () => {});
  }
}

module.exports = {
  DirectDownloader,
  uniqueOutputPath,
  safeRename,
};
