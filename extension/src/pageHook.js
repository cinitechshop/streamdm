/**
 * Runs in page MAIN world across all frames (including nested cross-origin iframes).
 * Captures dynamic media URLs from fetch, XHR, and <video>/<source> elements.
 */
(function () {
  if (window.__STREAMDM_HOOKED__) return;
  window.__STREAMDM_HOOKED__ = true;

  const MEDIA_EXT_RE = /\.(m3u8|mpd|mp4|webm|mkv|flv|mov|ogv|m4v|mp3|m4a)(\?|#|$)/i;
  const CHUNK_RE = /\.(ts|m4s|vtt|aac|jpg|jpeg|png|webp|gif|css|js)(\?|#|$)/i;

  function toAbsUrl(raw) {
    try {
      return new URL(raw, location.href).toString();
    } catch {
      return null;
    }
  }

  function isLikelyMedia(url, contentType = '', bodyPrefix = '') {
    if (!url || !/^https?:/i.test(url)) return false;
    if (CHUNK_RE.test(url)) return false;
    const ct = String(contentType || '').toLowerCase();
    if (
      ct.includes('mpegurl') ||
      ct.includes('dash+xml') ||
      ct.startsWith('video/') ||
      ct.startsWith('audio/')
    ) {
      return true;
    }
    if (MEDIA_EXT_RE.test(url)) return true;
    if (bodyPrefix && (bodyPrefix.startsWith('#EXTM3U') || bodyPrefix.includes('<MPD'))) {
      return true;
    }
    return false;
  }

  function detectType(url, contentType = '', bodyPrefix = '') {
    const u = String(url).toLowerCase();
    const ct = String(contentType).toLowerCase();
    if (u.includes('.m3u8') || ct.includes('mpegurl') || bodyPrefix.startsWith('#EXTM3U')) {
      return 'hls';
    }
    if (u.includes('.mpd') || ct.includes('dash+xml') || bodyPrefix.includes('<MPD')) {
      return 'dash';
    }
    return 'direct';
  }

  function notify(url, contentType = '', manifestText = '') {
    const abs = toAbsUrl(url);
    if (!abs || !/^https?:/i.test(abs)) return;
    if (CHUNK_RE.test(abs)) return;
    const mediaType = detectType(abs, contentType, manifestText.slice(0, 200));
    window.postMessage(
      {
        source: 'streamdm-pagehook',
        type: 'STREAMDM_MEDIA_FOUND',
        url: abs,
        mediaType,
        contentType,
        manifestText: manifestText ? manifestText.slice(0, 512 * 1024) : '',
        pageTitle: document.title || '',
        frameHref: location.href,
      },
      '*'
    );
  }

  // Hook window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function (...args) {
      const res = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === 'string' ? args[0] : args[0] && args[0].url;
        const finalUrl = res.url || reqUrl;
        const ct = res.headers ? res.headers.get('content-type') || '' : '';
        if (isLikelyMedia(finalUrl, ct)) {
          const typeGuess = detectType(finalUrl, ct);
          if (typeGuess === 'hls' || typeGuess === 'dash') {
            res
              .clone()
              .text()
              .then((txt) => {
                if (txt && (txt.trim().startsWith('#EXTM3U') || txt.includes('<MPD'))) {
                  notify(finalUrl, ct, txt.trim());
                } else {
                  notify(finalUrl, ct, '');
                }
              })
              .catch(() => notify(finalUrl, ct, ''));
          } else {
            notify(finalUrl, ct, '');
          }
        }
      } catch {
        // Never interfere with host page fetch
      }
      return res;
    };
  }

  // Hook XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    this.__streamdmUrl = url;
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', function () {
      try {
        const finalUrl = this.responseURL || this.__streamdmUrl;
        const ct = this.getResponseHeader('content-type') || '';
        let bodyText = '';
        if ((!this.responseType || this.responseType === 'text') && typeof this.responseText === 'string') {
          bodyText = this.responseText;
        }
        const prefix = bodyText.trim().slice(0, 200);
        if (isLikelyMedia(finalUrl, ct, prefix)) {
          const t = detectType(finalUrl, ct, prefix);
          notify(finalUrl, ct, t === 'hls' || t === 'dash' ? bodyText : '');
        }
      } catch {
        // ignore
      }
    });
    return origSend.apply(this, arguments);
  };

  // Scan <video> / <source> elements in DOM
  function scanDomVideos() {
    document.querySelectorAll('video, source, audio').forEach((el) => {
      const src = el.currentSrc || el.getAttribute('src');
      if (src && /^https?:/i.test(src) && isLikelyMedia(src)) {
        notify(src, el.getAttribute('type') || '', '');
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanDomVideos);
  } else {
    scanDomVideos();
  }

  const mo = new MutationObserver(() => scanDomVideos());
  mo.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src'],
  });
})();
