const { URL } = require('url');
const path = require('path');
const { fetchText } = require('./httpClient');
const { detectCategory } = require('./store');

/**
 * Extracts downloadable links and embedded media streams from a webpage HTML.
 */
async function scanPage(pageUrl, headers = {}) {
  const { text, finalUrl } = await fetchText(pageUrl, headers);
  const found = new Map();

  const addUrl = (rawUrl, sourceTag) => {
    if (!rawUrl || rawUrl.startsWith('data:') || rawUrl.startsWith('javascript:') || rawUrl.startsWith('blob:')) {
      return;
    }
    let abs;
    try {
      abs = new URL(rawUrl.replace(/&amp;/g, '&'), finalUrl).toString();
    } catch {
      return;
    }
    if (!/^https?:/i.test(abs)) return;
    if (!found.has(abs)) {
      let filename = '';
      try {
        filename = decodeURIComponent(path.posix.basename(new URL(abs).pathname || '')) || 'file';
      } catch {
        filename = 'file';
      }
      const lower = abs.toLowerCase();
      let mediaType = 'direct';
      if (lower.includes('.m3u8')) mediaType = 'hls';
      else if (lower.includes('.mpd')) mediaType = 'dash';

      const category = detectCategory(filename, mediaType);
      found.set(abs, {
        url: abs,
        filename,
        category,
        mediaType,
        sourceTag,
      });
    }
  };

  // HTML attributes: href, src, data-src
  const attrRe = /(?:href|src|data-src)\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = attrRe.exec(text)) !== null) {
    addUrl(m[1], 'attr');
  }

  // Inline JS/JSON media URLs (.m3u8, .mpd, .mp4, .webm, .mkv, .mp3, .zip)
  const mediaRe = /https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mpd|mp4|webm|mkv|mov|mp3|m4a|zip|rar|7z|pdf)(?:\?[^\s"'<>\\]*)?/gi;
  while ((m = mediaRe.exec(text)) !== null) {
    addUrl(m[0], 'script');
  }

  return {
    pageUrl: finalUrl,
    items: Array.from(found.values()),
  };
}

module.exports = {
  scanPage,
};
