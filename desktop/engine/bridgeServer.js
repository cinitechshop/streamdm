const http = require('http');

/**
 * Local HTTP bridge on 127.0.0.1 for communication with the StreamDM browser extension.
 */
class BridgeServer {
  constructor({ downloadManager, port = 45821, onFocusApp, onPromptDownload }) {
    this.dm = downloadManager;
    this.port = port === undefined || port === null ? 45821 : Number(port);
    this.onFocusApp = onFocusApp;
    this.onPromptDownload = onPromptDownload;
    this.server = null;
  }

  _sendJson(res, statusCode, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  }

  _readJsonBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on('data', (c) => {
        total += c.length;
        if (total > 4 * 1024 * 1024) {
          reject(new Error('Payload too large'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve(text ? JSON.parse(text) : {});
        } catch (err) {
          reject(err);
        }
      });
      req.on('error', reject);
    });
  }

  start() {
    if (this.server) return Promise.resolve(this.port);

    return new Promise((resolve, reject) => {
      this.server = http.createServer(async (req, res) => {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
          });
          res.end();
          return;
        }

        const urlPath = (req.url || '/').split('?')[0];

        try {
          if (req.method === 'GET' && urlPath === '/api/ping') {
            const list = this.dm.getDownloads();
            const activeCount = list.filter((d) => d.status === 'Downloading').length;
            this._sendJson(res, 200, {
              ok: true,
              app: 'StreamDM',
              version: '1.0.0',
              activeCount,
              totalCount: list.length,
            });
            return;
          }

          if (req.method === 'GET' && urlPath === '/api/downloads') {
            const list = this.dm.getDownloads().map((d) => ({
              id: d.id,
              filename: d.filename,
              status: d.status,
              totalSize: d.totalSize,
              downloaded: d.downloaded,
              speed: d.speed,
              quality: d.quality,
              mediaType: d.mediaType,
            }));
            this._sendJson(res, 200, { ok: true, downloads: list });
            return;
          }

          if (req.method === 'POST' && urlPath === '/api/probe') {
            const body = await this._readJsonBody(req);
            if (!body.url) {
              this._sendJson(res, 400, { ok: false, error: 'Missing url' });
              return;
            }
            const info = await this.dm.probeMedia(body.url, body.headers || {});
            this._sendJson(res, 200, { ok: true, ...info });
            return;
          }

          if (req.method === 'POST' && urlPath === '/api/downloads') {
            const body = await this._readJsonBody(req);
            if (!body.url) {
              this._sendJson(res, 400, { ok: false, error: 'Missing url' });
              return;
            }
            const settings = this.dm.getSettings();
            const shouldAutoStart =
              body.startNow !== undefined ? Boolean(body.startNow) : settings.autoStartExtensionDownloads;

            if (!shouldAutoStart && this.onPromptDownload) {
              this.onPromptDownload(body);
              this._sendJson(res, 202, { ok: true, prompted: true });
              return;
            }

            const record = this.dm.addDownload({
              url: body.url,
              audioUrl: body.audioUrl,
              qualityHeight: body.qualityHeight,
              quality: body.quality,
              type: body.type,
              filename: body.filename || body.title,
              title: body.title,
              headers: body.headers || {},
              pageUrl: body.pageUrl || '',
              category: body.category,
              queueId: body.queueId || 'main',
              size: body.size || 0,
              startNow: true,
            });
            this._sendJson(res, 201, { ok: true, id: record.id, download: record });
            return;
          }

          if (req.method === 'POST' && urlPath === '/api/downloads/batch') {
            const body = await this._readJsonBody(req);
            const items = Array.isArray(body.items) ? body.items : [];
            const created = [];
            for (const item of items) {
              if (!item || !item.url) continue;
              const rec = this.dm.addDownload({
                ...item,
                startNow: item.startNow !== false,
              });
              created.push(rec.id);
            }
            this._sendJson(res, 201, { ok: true, count: created.length, ids: created });
            return;
          }

          if (req.method === 'POST' && urlPath === '/api/open-app') {
            if (this.onFocusApp) this.onFocusApp();
            this._sendJson(res, 200, { ok: true });
            return;
          }

          this._sendJson(res, 404, { ok: false, error: 'Not found' });
        } catch (err) {
          this._sendJson(res, 500, { ok: false, error: err.message || 'Internal error' });
        }
      });

      this.server.on('error', (err) => {
        if (!this.server.listening) {
          reject(err);
        }
      });

      this.server.listen(this.port, '127.0.0.1', () => {
        const addr = this.server.address();
        this.port = addr ? addr.port : this.port;
        resolve(this.port);
      });
    });
  }

  stop() {
    if (!this.server) return Promise.resolve();
    return new Promise((resolve) => {
      this.server.close(() => {
        this.server = null;
        resolve();
      });
    });
  }
}

module.exports = BridgeServer;
