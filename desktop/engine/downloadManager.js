const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { probeUrl, fetchText } = require('./httpClient');
const { parseHls } = require('./hlsParser');
const { parseDash } = require('./dashParser');
const SpeedLimiter = require('./speedLimiter');
const { DirectDownloader } = require('./directDownloader');
const HlsDownloader = require('./hlsDownloader');
const DashDownloader = require('./dashDownloader');
const { detectCategory } = require('./store');

function sanitizeFilename(name) {
  const clean = String(name || 'download')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
    .trim();
  return clean || 'download';
}

function detectMediaTypeFromUrl(rawUrl = '', explicitType = '') {
  if (explicitType === 'hls' || explicitType === 'dash' || explicitType === 'direct') {
    return explicitType;
  }
  const lower = String(rawUrl).toLowerCase();
  if (/\.m3u8(\?|#|$)/i.test(lower) || lower.includes('m3u8')) return 'hls';
  if (/\.mpd(\?|#|$)/i.test(lower) || lower.includes('.mpd')) return 'dash';
  return 'direct';
}

class DownloadManager extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.tempDir = path.join(store.dataDir, 'tmp');
    fs.mkdirSync(this.tempDir, { recursive: true });
    this.activeWorkers = new Map(); // id -> downloader instance
    this.itemLimiters = new Map(); // id -> SpeedLimiter
    this.globalLimiter = new SpeedLimiter((store.settings.globalSpeedLimitKbps || 0) * 1024);
    this.scheduler = null;
    this._saveTimer = null;
  }

  attachScheduler(scheduler) {
    this.scheduler = scheduler;
  }

  _scheduleSave() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.store.saveDownloads();
      this.store.saveUsage();
    }, 900);
  }

  shutdown() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
      this.store.saveDownloads();
      this.store.saveUsage();
    }
    this.pauseAll();
  }

  getDownloads() {
    return this.store.downloads;
  }

  getDownload(id) {
    return this.store.downloads.find((d) => d.id === id) || null;
  }

  getSettings() {
    return this.store.settings;
  }

  updateSettings(patch) {
    Object.assign(this.store.settings, patch);
    if (patch.globalSpeedLimitKbps !== undefined) {
      this.globalLimiter.setLimit((Number(this.store.settings.globalSpeedLimitKbps) || 0) * 1024);
    }
    this.store.saveSettings();
    this.emit('settings-updated', this.store.settings);
    return this.store.settings;
  }

  setItemSpeedLimit(id, kbps) {
    const item = this.getDownload(id);
    if (!item) return null;
    item.speedLimitKbps = Math.max(0, Number(kbps) || 0);
    let limiter = this.itemLimiters.get(id);
    if (!limiter) {
      limiter = new SpeedLimiter(item.speedLimitKbps * 1024);
      this.itemLimiters.set(id, limiter);
    } else {
      limiter.setLimit(item.speedLimitKbps * 1024);
    }
    this.store.saveDownloads();
    this.emit('download-updated', item);
    return item;
  }

  isQuotaExceeded() {
    const s = this.store.settings;
    if (!s.quotaEnabled) return false;
    const limitBytes = Math.max(1, Number(s.quotaMaxMb || 200)) * 1024 * 1024;
    const usedBytes = this.store.getUsageBytesInWindow(s.quotaWindowHours || 5);
    return usedBytes >= limitBytes;
  }

  getQuotaStatus() {
    const s = this.store.settings;
    const limitBytes = Math.max(1, Number(s.quotaMaxMb || 200)) * 1024 * 1024;
    const usedBytes = this.store.getUsageBytesInWindow(s.quotaWindowHours || 5);
    return {
      enabled: Boolean(s.quotaEnabled),
      usedBytes,
      limitBytes,
      windowHours: Number(s.quotaWindowHours || 5),
      exceeded: Boolean(s.quotaEnabled && usedBytes >= limitBytes),
    };
  }

  async probeMedia(rawUrl, headers = {}) {
    const mediaType = detectMediaTypeFromUrl(rawUrl);
    if (mediaType === 'hls') {
      const { text, finalUrl } = await fetchText(rawUrl, headers);
      const parsed = parseHls(text, finalUrl);
      if (parsed.isMaster) {
        return {
          type: 'hls',
          url: finalUrl,
          filename: sanitizeFilename('video.mp4'),
          size: 0,
          qualities: parsed.variants.map((v) => ({
            label: v.label,
            url: v.url,
            audioUrl: v.audioUrl,
            width: v.width,
            height: v.height,
            bandwidth: v.bandwidth,
            type: 'hls',
          })),
        };
      }
      return {
        type: 'hls',
        url: finalUrl,
        filename: sanitizeFilename('video.mp4'),
        size: 0,
        qualities: [
          {
            label: `Stream (${parsed.segments.length} segmentos)`,
            url: finalUrl,
            type: 'hls',
          },
        ],
      };
    }

    if (mediaType === 'dash') {
      const { text, finalUrl } = await fetchText(rawUrl, headers);
      const parsed = parseDash(text, finalUrl);
      return {
        type: 'dash',
        url: finalUrl,
        filename: sanitizeFilename('video.mp4'),
        size: 0,
        qualities: parsed.qualities.map((q) => ({
          label: q.label,
          url: finalUrl,
          qualityHeight: q.height,
          width: q.width,
          height: q.height,
          bandwidth: q.bandwidth,
          type: 'dash',
        })),
      };
    }

    const probe = await probeUrl(rawUrl, headers);
    return {
      type: 'direct',
      url: probe.finalUrl || rawUrl,
      filename: sanitizeFilename(probe.filename),
      size: probe.contentLength || 0,
      acceptRanges: probe.acceptRanges,
      contentType: probe.contentType,
      qualities: [],
    };
  }

  addDownload(input) {
    const mediaType = detectMediaTypeFromUrl(input.url, input.type);
    let filename = sanitizeFilename(input.filename || input.title || 'download');
    if ((mediaType === 'hls' || mediaType === 'dash') && !/\.(mp4|mkv|webm)$/i.test(filename)) {
      filename = `${filename.replace(/\.[^.]+$/, '')}.mp4`;
    } else if (mediaType === 'direct' && !path.extname(filename)) {
      try {
        const urlBase = path.posix.basename(new URL(input.url).pathname || '');
        if (urlBase && path.extname(urlBase)) {
          filename = sanitizeFilename(urlBase);
        }
      } catch {
        // ignore
      }
    }

    const category = input.category || detectCategory(filename, mediaType);
    const baseDir = input.saveDir || path.join(this.store.settings.downloadDir, category);
    const outputPath = path.join(baseDir, filename);

    const id = crypto.randomUUID ? crypto.randomUUID() : `dl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const record = {
      id,
      url: input.url,
      audioUrl: input.audioUrl || null,
      qualityHeight: Number(input.qualityHeight || 0),
      quality: input.quality || '',
      pageUrl: input.pageUrl || '',
      headers: input.headers || {},
      mediaType,
      filename,
      category,
      outputPath,
      queueId: input.queueId || 'main',
      status: input.startNow === false ? 'Queued' : 'Queued',
      totalSize: Number(input.size || 0),
      downloaded: 0,
      speed: 0,
      eta: 0,
      resumeSupported: mediaType === 'hls',
      phase: '',
      segments: [],
      speedLimitKbps: Number(input.speedLimitKbps || 0),
      openWhenDone: Boolean(input.openWhenDone),
      shutdownWhenDone: Boolean(input.shutdownWhenDone),
      createdAt: Date.now(),
      lastTryAt: Date.now(),
      error: null,
    };

    this.store.downloads.unshift(record);
    this.store.saveDownloads();
    this.emit('download-added', record);

    if (input.startNow !== false) {
      this.startDownload(record.id);
    }
    return record;
  }

  startDownload(id) {
    const item = this.getDownload(id);
    if (!item) return null;
    if (this.activeWorkers.has(id) || item.status === 'Complete') {
      return item;
    }

    if (this.isQuotaExceeded()) {
      item.status = 'Paused';
      item.error = 'Límite de descarga por cuota alcanzado';
      this.store.saveDownloads();
      this.emit('download-updated', item);
      return item;
    }

    item.status = 'Downloading';
    item.error = null;
    item.lastTryAt = Date.now();
    this.store.saveDownloads();
    this.emit('download-updated', item);

    let itemLimiter = this.itemLimiters.get(id);
    if (!itemLimiter) {
      itemLimiter = new SpeedLimiter((item.speedLimitKbps || 0) * 1024);
      this.itemLimiters.set(id, itemLimiter);
    }

    const commonOpts = {
      id: item.id,
      url: item.url,
      audioUrl: item.audioUrl,
      qualityHeight: item.qualityHeight,
      headers: item.headers,
      outputPath: item.outputPath,
      tempDir: this.tempDir,
      connections: this.store.settings.maxConnections || 8,
      maxRetries: this.store.settings.maxRetries || 5,
      globalLimiter: this.globalLimiter,
      itemLimiter,
      totalSize: item.totalSize,
      onBytes: (n) => {
        this.store.recordUsageBytes(n);
        if (this.isQuotaExceeded()) {
          this.pauseAll('Límite de descarga alcanzado');
        }
      },
    };

    let worker;
    if (item.mediaType === 'hls') {
      worker = new HlsDownloader(commonOpts);
    } else if (item.mediaType === 'dash') {
      worker = new DashDownloader(commonOpts);
    } else {
      worker = new DirectDownloader(commonOpts);
    }

    this.activeWorkers.set(id, worker);

    worker.on('progress', (prog) => {
      item.downloaded = prog.downloaded;
      if (prog.totalSize > 0) item.totalSize = prog.totalSize;
      item.speed = prog.speed || 0;
      item.eta = prog.eta || 0;
      item.resumeSupported = Boolean(prog.resumeSupported);
      item.phase = prog.phase || '';
      item.segments = prog.segments || [];
      this.emit('download-progress', { ...item });
      this._scheduleSave();
    });

    worker
      .start()
      .then((result) => {
        this.activeWorkers.delete(id);
        if (result.status === 'completed') {
          item.status = 'Complete';
          item.outputPath = result.outputPath || item.outputPath;
          item.filename = path.basename(item.outputPath);
          if (result.totalSize) {
            item.totalSize = result.totalSize;
            item.downloaded = result.totalSize;
          }
          item.speed = 0;
          item.eta = 0;
          item.phase = 'Completado';
          this.store.saveDownloads();
          this.emit('download-updated', item);
          this.emit('download-completed', item);
          if (this.scheduler) {
            this.scheduler.runAntivirusScan(item.outputPath);
            this.processQueue(item.queueId);
          }
          if (item.openWhenDone) {
            this.emit('open-file-request', item.outputPath);
          }
          if (item.shutdownWhenDone && this.scheduler) {
            this.scheduler.executePowerAction('shutdown');
          }
        } else if (result.status === 'paused') {
          item.status = 'Paused';
          item.speed = 0;
          this.store.saveDownloads();
          this.emit('download-updated', item);
        }
      })
      .catch((err) => {
        this.activeWorkers.delete(id);
        if (item.status !== 'Paused') {
          item.status = 'Error';
          item.error = err.message || 'Download failed';
          item.speed = 0;
          this.store.saveDownloads();
          this.emit('download-updated', item);
          if (this.scheduler) this.processQueue(item.queueId);
        }
      });

    return item;
  }

  pauseDownload(id, reason = null) {
    const item = this.getDownload(id);
    if (!item) return null;
    const worker = this.activeWorkers.get(id);
    if (worker) {
      worker.pause();
    }
    if (item.status === 'Downloading' || item.status === 'Queued' || item.status === 'Assembling') {
      item.status = 'Paused';
      item.speed = 0;
      if (reason) item.error = reason;
      this.store.saveDownloads();
      this.emit('download-updated', item);
    }
    return item;
  }

  pauseAll(reason = null) {
    for (const d of this.store.downloads) {
      if (d.status === 'Downloading' || d.status === 'Queued') {
        this.pauseDownload(d.id, reason);
      }
    }
  }

  deleteDownload(id, deleteFileFromDisk = false) {
    const idx = this.store.downloads.findIndex((d) => d.id === id);
    if (idx === -1) return false;
    const [item] = this.store.downloads.splice(idx, 1);
    const worker = this.activeWorkers.get(id);
    if (worker) {
      worker.cancel();
      this.activeWorkers.delete(id);
    }
    this.itemLimiters.delete(id);
    if (deleteFileFromDisk && item.outputPath && fs.existsSync(item.outputPath)) {
      fs.unlink(item.outputPath, () => {});
    }
    this.store.saveDownloads();
    this.emit('download-removed', id);
    return true;
  }

  deleteCompleted() {
    const remaining = [];
    for (const d of this.store.downloads) {
      if (d.status === 'Complete') {
        this.emit('download-removed', d.id);
      } else {
        remaining.push(d);
      }
    }
    this.store.downloads = remaining;
    this.store.saveDownloads();
  }

  processQueue(queueId = 'main') {
    const q = this.store.queues.find((item) => item.id === queueId);
    if (!q || !q.running) return;
    const maxConcurrent = Math.max(1, Number(q.maxConcurrent || 3));
    const activeInQueue = this.store.downloads.filter(
      (d) => d.queueId === queueId && d.status === 'Downloading'
    ).length;

    const slots = maxConcurrent - activeInQueue;
    if (slots <= 0) return;

    const candidates = this.store.downloads.filter(
      (d) => d.queueId === queueId && (d.status === 'Queued' || d.status === 'Paused')
    );
    for (let i = 0; i < Math.min(slots, candidates.length); i++) {
      this.startDownload(candidates[i].id);
    }
  }
}

module.exports = {
  DownloadManager,
  detectMediaTypeFromUrl,
  sanitizeFilename,
};
