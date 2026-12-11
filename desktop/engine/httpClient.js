const http = require('http');
const https = require('https');
const { URL } = require('url');
const path = require('path');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

function sanitizeHeaders(rawHeaders = {}, targetUrl, originalOrigin, isCrossOrigin) {
  const headers = {};
  for (const [k, v] of Object.entries(rawHeaders || {})) {
    if (v === undefined || v === null || v === '') continue;
    const lower = k.toLowerCase();
    if (lower === 'host' || lower === 'content-length' || lower === 'accept-encoding' || lower === 'range') {
      continue;
    }
    if (isCrossOrigin && (lower === 'cookie' || lower === 'authorization')) {
      continue;
    }
    headers[k] = String(v);
  }
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'user-agent')) {
    headers['User-Agent'] = DEFAULT_UA;
  }
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'accept')) {
    headers['Accept'] = '*/*';
  }
  if (originalOrigin && !Object.keys(headers).some((k) => k.toLowerCase() === 'referer')) {
    // keep any user-supplied referer only
  }
  return headers;
}

function parseFilenameFromDisposition(disposition) {
  if (!disposition) return null;
  const utfMatch = disposition.match(/filename\*=UTF-8''([^;\r\n]+)/i);
  if (utfMatch) {
    try {
      return decodeURIComponent(utfMatch[1].replace(/["']/g, '').trim());
    } catch {
      return utfMatch[1].replace(/["']/g, '').trim();
    }
  }
  const plainMatch = disposition.match(/filename="?([^";\r\n]+)"?/i);
  if (plainMatch) {
    return plainMatch[1].trim();
  }
  return null;
}

function filenameFromUrl(rawUrl, contentType = '') {
  try {
    const u = new URL(rawUrl);
    let base = path.posix.basename(u.pathname || '');
    if (base) {
      base = decodeURIComponent(base).replace(/[\\/:*?"<>|]/g, '_');
    }
    if (!base || base === '/' || base === '.') {
      base = 'download';
    }
    if (!path.extname(base) && contentType) {
      const ct = contentType.toLowerCase();
      if (ct.includes('mp4')) base += '.mp4';
      else if (ct.includes('webm')) base += '.webm';
      else if (ct.includes('mpegurl')) base += '.m3u8';
      else if (ct.includes('dash+xml')) base += '.mpd';
      else if (ct.includes('mpeg')) base += '.mp3';
      else if (ct.includes('zip')) base += '.zip';
    }
    return base;
  } catch {
    return 'download';
  }
}

function requestRaw(targetUrl, { method = 'GET', headers = {}, timeoutMs = 30000, signal, maxRedirects = 10 } = {}) {
  return new Promise((resolve, reject) => {
    let initialOrigin;
    try {
      initialOrigin = new URL(targetUrl).origin;
    } catch (err) {
      reject(err);
      return;
    }

    function doHop(currentUrl, hopsLeft) {
      let parsed;
      try {
        parsed = new URL(currentUrl);
      } catch (err) {
        reject(err);
        return;
      }

      const lib = parsed.protocol === 'https:' ? https : http;
      const isCrossOrigin = parsed.origin !== initialOrigin;
      const cleanHeaders = sanitizeHeaders(headers, currentUrl, initialOrigin, isCrossOrigin);
      if (headers.Range || headers.range) {
        cleanHeaders.Range = headers.Range || headers.range;
      }

      const req = lib.request(
        parsed,
        {
          method,
          headers: cleanHeaders,
          timeout: timeoutMs,
        },
        (res) => {
          if (REDIRECT_CODES.has(res.statusCode) && res.headers.location && hopsLeft > 0) {
            res.resume();
            const nextUrl = new URL(res.headers.location, currentUrl).toString();
            doHop(nextUrl, hopsLeft - 1);
            return;
          }
          resolve({ res, finalUrl: currentUrl });
        }
      );

      const onAbort = () => {
        req.destroy(new Error('Aborted'));
      };

      if (signal) {
        if (signal.aborted) {
          req.destroy(new Error('Aborted'));
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      resCleanup(req, signal, onAbort);

      req.on('timeout', () => {
        req.destroy(new Error(`Request timeout (${timeoutMs}ms): ${currentUrl}`));
      });

      req.on('error', (err) => {
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(err);
      });

      req.end();
    }

    doHop(targetUrl, maxRedirects);
  });
}

function resCleanup(req, signal, onAbort) {
  req.on('close', () => {
    if (signal) signal.removeEventListener('abort', onAbort);
  });
}

async function openStream(url, headers = {}, { start, end, signal, timeoutMs = 45000 } = {}) {
  const reqHeaders = { ...headers };
  if (typeof start === 'number') {
    reqHeaders.Range = typeof end === 'number' ? `bytes=${start}-${end}` : `bytes=${start}-`;
  }
  const { res, finalUrl } = await requestRaw(url, {
    method: 'GET',
    headers: reqHeaders,
    signal,
    timeoutMs,
  });

  if (res.statusCode >= 400) {
    res.resume();
    throw new Error(`HTTP ${res.statusCode} for ${finalUrl}`);
  }
  return { res, finalUrl };
}

async function fetchBuffer(url, headers = {}, { signal, timeoutMs = 45000, maxBytes = 64 * 1024 * 1024 } = {}) {
  const { res, finalUrl } = await openStream(url, headers, { signal, timeoutMs });
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    res.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        res.destroy(new Error(`Response exceeded maxBytes (${maxBytes})`));
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', () => resolve({ buffer: Buffer.concat(chunks), headers: res.headers, finalUrl }));
    res.on('error', reject);
  });
}

async function fetchText(url, headers = {}, opts = {}) {
  const { buffer, headers: resHeaders, finalUrl } = await fetchBuffer(url, headers, opts);
  return {
    text: buffer.toString('utf8'),
    headers: resHeaders,
    finalUrl,
  };
}

function parseContentRangeTotal(contentRange) {
  if (!contentRange) return null;
  const m = String(contentRange).match(/bytes\s+\d+-\d+\/(\d+|\*)/i);
  if (m && m[1] !== '*') {
    return Number(m[1]);
  }
  return null;
}

async function probeUrl(url, headers = {}, { signal } = {}) {
  let headRes = null;
  let finalUrl = url;
  try {
    const out = await requestRaw(url, { method: 'HEAD', headers, signal, timeoutMs: 20000 });
    headRes = out.res;
    finalUrl = out.finalUrl;
    headRes.resume();
  } catch {
    headRes = null;
  }

  let contentLength = 0;
  let acceptRanges = false;
  let contentType = '';
  let disposition = '';

  if (headRes && headRes.statusCode >= 200 && headRes.statusCode < 400) {
    contentLength = Number(headRes.headers['content-length'] || 0);
    acceptRanges = String(headRes.headers['accept-ranges'] || '').toLowerCase() === 'bytes';
    contentType = String(headRes.headers['content-type'] || '');
    disposition = String(headRes.headers['content-disposition'] || '');
  }

  // Fallback or verify Range support using GET Range: bytes=0-0
  if (!headRes || headRes.statusCode >= 400 || !contentLength || !acceptRanges) {
    try {
      const rangeHeaders = { ...headers, Range: 'bytes=0-0' };
      const out = await requestRaw(finalUrl, { method: 'GET', headers: rangeHeaders, signal, timeoutMs: 20000 });
      const r = out.res;
      finalUrl = out.finalUrl;
      r.resume();
      if (r.statusCode === 206) {
        acceptRanges = true;
        const rangeTotal = parseContentRangeTotal(r.headers['content-range']);
        if (rangeTotal) contentLength = rangeTotal;
      } else if (r.statusCode >= 200 && r.statusCode < 300) {
        if (!contentLength && r.headers['content-length']) {
          contentLength = Number(r.headers['content-length']);
        }
      }
      if (!contentType && r.headers['content-type']) {
        contentType = String(r.headers['content-type']);
      }
      if (!disposition && r.headers['content-disposition']) {
        disposition = String(r.headers['content-disposition']);
      }
    } catch {
      // Keep best-effort values from HEAD
    }
  }

  const filename = parseFilenameFromDisposition(disposition) || filenameFromUrl(finalUrl, contentType);

  return {
    finalUrl,
    contentLength: Number.isFinite(contentLength) ? contentLength : 0,
    acceptRanges,
    contentType,
    filename,
  };
}

module.exports = {
  DEFAULT_UA,
  requestRaw,
  openStream,
  fetchBuffer,
  fetchText,
  probeUrl,
  filenameFromUrl,
};
