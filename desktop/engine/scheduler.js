const { spawn } = require('child_process');
const path = require('path');

function parseTimeHms(hms) {
  const parts = String(hms || '00:00:00')
    .split(':')
    .map((n) => Number(n) || 0);
  return {
    h: parts[0] || 0,
    m: parts[1] || 0,
    s: parts[2] || 0,
  };
}

function sameMinute(now, hms) {
  const { h, m } = parseTimeHms(hms);
  return now.getHours() === h && now.getMinutes() === m;
}

class Scheduler {
  constructor({ store, downloadManager, onOpenFile, onExitApp }) {
    this.store = store;
    this.dm = downloadManager;
    this.onOpenFile = onOpenFile;
    this.onExitApp = onExitApp;
    this.timer = null;
    this.lastTriggeredMinute = new Map();
    this.lastRepeatAt = new Map();
  }

  start() {
    if (this.timer) return;
    // Start any queues marked startOnStartup
    for (const q of this.store.queues) {
      if (q.startOnStartup) {
        this.startQueue(q.id);
      }
    }
    this.timer = setInterval(() => this.tick(), 5000);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getQueues() {
    return this.store.queues;
  }

  createQueue(name) {
    const clean = String(name || '').trim();
    if (!clean) throw new Error('Queue name is required');
    const id = `q_${Date.now().toString(36)}`;
    const q = {
      id,
      name: clean,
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
    };
    this.store.queues.push(q);
    this.store.saveQueues();
    return q;
  }

  updateQueue(queueId, patch) {
    const q = this.store.queues.find((item) => item.id === queueId);
    if (!q) throw new Error(`Queue not found: ${queueId}`);
    Object.assign(q, patch);
    q.id = queueId; // preserve immutable id
    this.store.saveQueues();
    return q;
  }

  deleteQueue(queueId) {
    if (queueId === 'main' || queueId === 'sync') {
      throw new Error('Default queues cannot be deleted');
    }
    this.store.queues = this.store.queues.filter((q) => q.id !== queueId);
    for (const d of this.store.downloads) {
      if (d.queueId === queueId) d.queueId = 'main';
    }
    this.store.saveQueues();
    this.store.saveDownloads();
  }

  startQueue(queueId = 'main') {
    const q = this.store.queues.find((item) => item.id === queueId);
    if (!q) return;
    q.running = true;
    this.store.saveQueues();
    this.dm.processQueue(queueId);
  }

  stopQueue(queueId = 'main') {
    const q = this.store.queues.find((item) => item.id === queueId);
    if (!q) return;
    q.running = false;
    this.store.saveQueues();
    for (const d of this.store.downloads) {
      if (d.queueId === queueId && (d.status === 'Downloading' || d.status === 'Queued')) {
        this.dm.pauseDownload(d.id);
      }
    }
  }

  async tick() {
    const now = new Date();
    const dayIdx = now.getDay(); // 0=Sunday .. 6=Saturday
    const minuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;

    for (const q of this.store.queues) {
      const dayEnabled = !Array.isArray(q.days) || q.days[dayIdx] !== false;

      if (q.startAtEnabled && dayEnabled && sameMinute(now, q.startAtTime)) {
        if (this.lastTriggeredMinute.get(`start:${q.id}`) !== minuteKey) {
          this.lastTriggeredMinute.set(`start:${q.id}`, minuteKey);
          this.startQueue(q.id);
        }
      }

      if (q.mode === 'periodic' && q.repeatEnabled && dayEnabled) {
        const intervalMs = Math.max(60000, ((Number(q.repeatHours) || 0) * 3600 + (Number(q.repeatMinutes) || 0) * 60) * 1000);
        const last = this.lastRepeatAt.get(q.id) || 0;
        if (Date.now() - last >= intervalMs) {
          this.lastRepeatAt.set(q.id, Date.now());
          this.startQueue(q.id);
        }
      }

      if (q.stopAtEnabled && sameMinute(now, q.stopAtTime)) {
        if (this.lastTriggeredMinute.get(`stop:${q.id}`) !== minuteKey) {
          this.lastTriggeredMinute.set(`stop:${q.id}`, minuteKey);
          this.stopQueue(q.id);
        }
      }

      if (q.running) {
        const activeOrPending = this.store.downloads.filter(
          (d) => d.queueId === q.id && (d.status === 'Downloading' || d.status === 'Queued' || d.status === 'Assembling')
        );
        if (activeOrPending.length === 0) {
          q.running = false;
          this.store.saveQueues();
          await this._runQueueCompletionActions(q);
        }
      }
    }
  }

  async _runQueueCompletionActions(q) {
    if (q.openFileWhenDone && q.openFilePath && this.onOpenFile) {
      this.onOpenFile(q.openFilePath);
    }
    if (q.shutdownWhenDone) {
      this.executePowerAction(q.shutdownMode || 'shutdown');
      return;
    }
    if (q.exitWhenDone && this.onExitApp) {
      this.onExitApp();
    }
  }

  executePowerAction(mode = 'shutdown') {
    if (process.platform === 'win32') {
      if (mode === 'sleep') {
        spawn('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], {
          detached: true,
          windowsHide: true,
          stdio: 'ignore',
        }).unref();
      } else if (mode === 'restart') {
        spawn('shutdown', ['/r', '/t', '15'], {
          detached: true,
          windowsHide: true,
          stdio: 'ignore',
        }).unref();
      } else {
        spawn('shutdown', ['/s', '/t', '15'], {
          detached: true,
          windowsHide: true,
          stdio: 'ignore',
        }).unref();
      }
    } else {
      const cmd = mode === 'sleep' ? 'suspend' : mode === 'restart' ? 'reboot' : 'poweroff';
      spawn('systemctl', [cmd], {
        detached: true,
        stdio: 'ignore',
      }).unref();
    }
  }

  runAntivirusScan(filePath) {
    const settings = this.store.settings;
    if (!settings.antivirusEnabled || !filePath) return;

    if (settings.antivirusCommand && settings.antivirusCommand.trim()) {
      const parts = settings.antivirusCommand.trim().split(/\s+/);
      const bin = parts[0];
      const args = parts.slice(1).map((a) => a.replace('{file}', filePath));
      if (!args.some((a) => a.includes(filePath))) args.push(filePath);
      spawn(bin, args, { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
      return;
    }

    if (process.platform === 'win32') {
      const defender = path.join(
        process.env.ProgramFiles || 'C:\\Program Files',
        'Windows Defender',
        'MpCmdRun.exe'
      );
      spawn(defender, ['-Scan', '-ScanType', '3', '-File', filePath], {
        detached: true,
        windowsHide: true,
        stdio: 'ignore',
      }).unref();
    } else {
      spawn('clamscan', ['--no-summary', filePath], {
        detached: true,
        stdio: 'ignore',
      }).unref();
    }
  }
}

module.exports = Scheduler;
