const fs = require('fs');
const path = require('path');
const os = require('os');

const CATEGORY_MAP = {
  Compressed: ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.iso'],
  Documents: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.csv', '.epub'],
  Music: ['.mp3', '.flac', '.wav', '.aac', '.ogg', '.m4a', '.opus', '.wma'],
  Programs: ['.exe', '.msi', '.appimage', '.deb', '.rpm', '.dmg', '.sh', '.bat', '.apk'],
  Video: ['.mp4', '.mkv', '.webm', '.avi', '.mov', '.flv', '.ogv', '.m4v', '.ts', '.m3u8', '.mpd'],
};

function detectCategory(filename, mediaType = '') {
  if (mediaType === 'hls' || mediaType === 'dash') return 'Video';
  const ext = path.extname(String(filename || '')).toLowerCase();
  for (const [cat, exts] of Object.entries(CATEGORY_MAP)) {
    if (exts.includes(ext)) return cat;
  }
  return 'Other';
}

function defaultSettings() {
  const downloadsRoot = path.join(os.homedir(), 'Downloads', 'StreamDM');
  return {
    downloadDir: downloadsRoot,
    maxConnections: 8,
    globalSpeedLimitKbps: 0,
    bridgePort: 45821,
    autoStartExtensionDownloads: true,
    theme: 'dark',
    antivirusEnabled: false,
    antivirusCommand: '',
    quotaEnabled: false,
    quotaMaxMb: 200,
    quotaWindowHours: 5,
    maxRetries: 5,
  };
}

function defaultQueues() {
  return [
    {
      id: 'main',
      name: 'Main download queue',
      maxConcurrent: 3,
      mode: 'one-time',
      startOnStartup: false,
      startAtEnabled: false,
      startAtTime: '23:00:00',
      repeatEnabled: false,
      repeatHours: 2,
      repeatMinutes: 0,
      days: [true, true, true, true, true, true, true],
      stopAtEnabled: false,
      stopAtTime: '07:30:00',
      retries: 10,
      openFileWhenDone: false,
      openFilePath: '',
      exitWhenDone: false,
      shutdownWhenDone: false,
      shutdownMode: 'shutdown',
      running: false,
    },
    {
      id: 'sync',
      name: 'Synchronization queue',
      maxConcurrent: 2,
      mode: 'periodic',
      startOnStartup: false,
      startAtEnabled: false,
      startAtTime: '23:00:00',
      repeatEnabled: false,
      repeatHours: 2,
      repeatMinutes: 0,
      days: [true, true, true, true, true, true, true],
      stopAtEnabled: false,
      stopAtTime: '07:30:00',
      retries: 10,
      openFileWhenDone: false,
      openFilePath: '',
      exitWhenDone: false,
      shutdownWhenDone: false,
      shutdownMode: 'shutdown',
      running: false,
    },
  ];
}

class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.downloadsFile = path.join(this.dataDir, 'downloads.json');
    this.settingsFile = path.join(this.dataDir, 'settings.json');
    this.queuesFile = path.join(this.dataDir, 'queues.json');
    this.usageFile = path.join(this.dataDir, 'usage.json');

    this.settings = this._readJson(this.settingsFile, defaultSettings());
    this.downloads = this._readJson(this.downloadsFile, []);
    this.queues = this._readJson(this.queuesFile, defaultQueues());
    this.usage = this._readJson(this.usageFile, { events: [] });

    // Normalize any downloads that were mid-flight during an unclean shutdown
    let dirty = false;
    for (const d of this.downloads) {
      if (d.status === 'Downloading' || d.status === 'Assembling') {
        d.status = 'Paused';
        d.speed = 0;
        dirty = true;
      }
    }
    if (dirty) this.saveDownloads();
  }

  _readJson(filePath, fallback) {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (Array.isArray(fallback)) {
          return Array.isArray(parsed) ? parsed : fallback;
        }
        return { ...fallback, ...parsed };
      }
    } catch {
      // ignore corrupt store file
    }
    return fallback;
  }

  _writeJson(filePath, data) {
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  saveDownloads() {
    this._writeJson(this.downloadsFile, this.downloads);
  }

  saveSettings() {
    this._writeJson(this.settingsFile, this.settings);
  }

  saveQueues() {
    this._writeJson(this.queuesFile, this.queues);
  }

  saveUsage() {
    this._writeJson(this.usageFile, this.usage);
  }

  recordUsageBytes(bytes) {
    if (!bytes || bytes <= 0) return;
    const now = Date.now();
    const bucketTs = Math.floor(now / 60000) * 60000;
    const last = this.usage.events[this.usage.events.length - 1];
    if (last && last.ts === bucketTs) {
      last.bytes += bytes;
    } else {
      this.usage.events.push({ ts: bucketTs, bytes });
    }
    // Prune older than 72 hours
    const cutoff = now - 72 * 3600 * 1000;
    if (this.usage.events.length > 500) {
      this.usage.events = this.usage.events.filter((e) => e.ts >= cutoff);
    }
  }

  getUsageBytesInWindow(hours) {
    const cutoff = Date.now() - Math.max(1, Number(hours || 1)) * 3600 * 1000;
    let total = 0;
    for (const ev of this.usage.events) {
      if (ev.ts >= cutoff) total += ev.bytes;
    }
    return total;
  }
}

module.exports = {
  Store,
  detectCategory,
  defaultSettings,
  defaultQueues,
};
