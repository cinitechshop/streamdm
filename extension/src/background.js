/* global chrome, browser, StreamDMParser */
try {
  importScripts('hlsDashParser.js');
} catch {
  // Loaded via manifest background.scripts on Firefox
}

const api = typeof browser !== 'undefined' ? browser : chrome;

const MEDIA_EXT_RE = /\.(m3u8|mpd|mp4|webm|mkv|flv|mov|ogv|m4v|mp3|m4a)(\?|#|$)/i;
const CHUNK_IGNORE_RE = /\.(ts|m4s|aac|vtt|srt|jpg|jpeg|png|gif|webp|svg|woff2?|css|js)(\?|#|$)/i;
const INTERCEPT_DOWNLOAD_EXT_RE = /\.(zip|rar|7z|tar|gz|iso|exe|msi|deb|rpm|appimage|mp4|mkv|webm|avi|mov|mp3|flac|pdf)(\?|#|$)/i;

const tabRegistry = new Map(); // tabId -> { items: Map<url, MediaItem> }
const requestHeadersCache = new Map(); // url -> { headers, tabId, frameId, ts }
const frameRefererCache = new Map(); // `${tabId}:${frameId}` -> referer

const defaultExtSettings = {
  bridgePort: 45821,
  showFloatingButton: true,
  interceptDownloads: false,
};

async function getExtSettings() {
  try {
    const res = await api.storage.local.get(defaultExtSettings);
    return { ...defaultExtSettings, ...res };
  } catch {
    return defaultExtSettings;
  }
}

function getTabEntry(tabId) {
  let entry = tabRegistry.get(tabId);
  if (!entry) {
    entry = { items: new Map() };
    tabRegistry.set(tabId, entry);
  }
  return entry;
}

function updateBadge(tabId) {
  if (tabId < 0) return;
  const entry = tabRegistry.get(tabId);
  const count = entry ? entry.items.size : 0;
  const text = count > 0 ? String(count) : '';
  if (api.action && api.action.setBadgeText) {
    api.action.setBadgeText({ tabId, text }).catch(() => {});
    if (count > 0 && api.action.setBadgeBackgroundColor) {
      api.action.setBadgeBackgroundColor({ tabId, color: '#16a34a' }).catch(() => {});
    }
  }
}

function detectMediaType(url, contentType = '', manifestText = '') {
  const u = String(url).toLowerCase();
  const ct = String(contentType).toLowerCase();
  const body = String(manifestText).trim();
  if (u.includes('.m3u8') || ct.includes('mpegurl') || body.startsWith('#EXTM3U')) return 'hls';
  if (u.includes('.mpd') || ct.includes('dash+xml') || body.includes('<MPD')) return 'dash';
  return 'direct';
}

function isMediaUrlOrHeader(url, contentType = '') {
  if (!url || !/^https?:/i.test(url)) return false;
  if (CHUNK_IGNORE_RE.test(url)) return false;
  const ct = String(contentType || '').toLowerCase();
  if (
    ct.includes('mpegurl') ||
    ct.includes('dash+xml') ||
    ct.startsWith('video/') ||
    ct.startsWith('audio/')
  ) {
    return true;
  }
  return MEDIA_EXT_RE.test(url);
}

async function collectCookiesForUrl(url) {
  if (!api.cookies || !api.cookies.getAll) return '';
  try {
    const list = await api.cookies.getAll({ url });
    if (!list || list.length === 0) return '';
    return list.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return '';
  }
}

function buildEffectiveHeaders(url, tabId, frameId) {
  const cached = requestHeadersCache.get(url);
  const headers = { ...(cached ? cached.headers : {}) };
  if (!headers.Referer && tabId >= 0 && frameId >= 0) {
    const frameRef = frameRefererCache.get(`${tabId}:${frameId}`);
    if (frameRef) headers.Referer = frameRef;
  }
  return headers;
}

async function enrichManifest(item) {
  if (item.mediaType !== 'hls' && item.mediaType !== 'dash') return;
  if (item.qualities && item.qualities.length > 0 && !item.needsFetch) return;

  try {
    let text = item.manifestText || '';
    if (!text) {
      const resp = await fetch(item.url, {
        credentials: 'include',
        headers: item.headers && item.headers.Referer ? { Referer: item.headers.Referer } : undefined,
      });
      if (!resp.ok) return;
      text = await resp.text();
    }

    if (item.mediaType === 'hls' && text.trim().startsWith('#EXTM3U')) {
      const parsed = StreamDMParser.parseHlsQualities(text, item.url);
      item.qualities = parsed.qualities;
      item.isMaster = parsed.isMaster;
      item.needsFetch = false;
    } else if (item.mediaType === 'dash' && text.includes('<MPD')) {
      const parsed = StreamDMParser.parseDashQualities(text, item.url);
      item.qualities = parsed.qualities;
      item.needsFetch = false;
    }
  } catch {
    // Fallback to raw manifest URL
  }
}

async function registerMedia({
  tabId,
  frameId = 0,
  url,
  mediaType,
  contentType = '',
  contentLength = 0,
  manifestText = '',
  pageTitle = '',
  frameHref = '',
}) {
  if (tabId < 0 || !url || CHUNK_IGNORE_RE.test(url)) return;
  const entry = getTabEntry(tabId);
  const type = mediaType || detectMediaType(url, contentType, manifestText);
  const headers = buildEffectiveHeaders(url, tabId, frameId);
  if (!headers.Referer && frameHref) {
    headers.Referer = frameHref;
  }

  let existing = entry.items.get(url);
  if (!existing) {
    existing = {
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      url,
      frameId,
      frameHref: frameHref || headers.Referer || '',
      mediaType: type,
      contentType,
      size: Number(contentLength) || 0,
      pageTitle: pageTitle || '',
      headers,
      manifestText: manifestText || '',
      qualities: [],
      needsFetch: type === 'hls' || type === 'dash',
      detectedAt: Date.now(),
    };

    if (type === 'direct') {
      let ext = 'MP4';
      try {
        const p = new URL(url).pathname.split('.').pop();
        if (p && p.length <= 5) ext = p.toUpperCase();
      } catch {
        // ignore
      }
      existing.qualities = [
        {
          label: `${ext} directo`,
          url,
          audioUrl: null,
          width: 0,
          height: 0,
          bandwidth: 0,
          size: existing.size,
          type: 'direct',
        },
      ];
      existing.needsFetch = false;
    }

    entry.items.set(url, existing);
  } else {
    if (contentLength && !existing.size) existing.size = Number(contentLength);
    if (manifestText && !existing.manifestText) existing.manifestText = manifestText;
    if (pageTitle && !existing.pageTitle) existing.pageTitle = pageTitle;
    existing.headers = { ...existing.headers, ...headers };
  }

  await enrichManifest(existing);
  updateBadge(tabId);
}

// Capture request headers across all frames
const beforeSendOpts = ['requestHeaders'];
if (
  typeof chrome !== 'undefined' &&
  chrome.webRequest &&
  chrome.webRequest.OnBeforeSendHeadersOptions &&
  chrome.webRequest.OnBeforeSendHeadersOptions.EXTRA_HEADERS
) {
  beforeSendOpts.push('extraHeaders');
}

api.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (details.tabId < 0) return;
    const hdrs = {};
    for (const h of details.requestHeaders || []) {
      const lower = h.name.toLowerCase();
      if (['referer', 'origin', 'user-agent', 'cookie', 'authorization'].includes(lower)) {
        hdrs[h.name] = h.value;
      }
    }
    if (hdrs.Referer || hdrs.referer) {
      frameRefererCache.set(`${details.tabId}:${details.frameId}`, hdrs.Referer || hdrs.referer);
    }
    requestHeadersCache.set(details.url, {
      headers: hdrs,
      tabId: details.tabId,
      frameId: details.frameId,
      ts: Date.now(),
    });
    if (requestHeadersCache.size > 1500) {
      const firstKey = requestHeadersCache.keys().next().value;
      requestHeadersCache.delete(firstKey);
    }
  },
  { urls: ['<all_urls>'] },
  beforeSendOpts
);

api.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return;
    let contentType = '';
    let contentLength = 0;
    for (const h of details.responseHeaders || []) {
      const lower = h.name.toLowerCase();
      if (lower === 'content-type') contentType = h.value || '';
      if (lower === 'content-length') contentLength = Number(h.value || 0);
    }
    if (isMediaUrlOrHeader(details.url, contentType)) {
      // Ignore tiny audio/video probes (< 25 KB) for direct files
      const type = detectMediaType(details.url, contentType);
      if (type === 'direct' && contentLength > 0 && contentLength < 25 * 1024) {
        return;
      }
      registerMedia({
        tabId: details.tabId,
        frameId: details.frameId,
        url: details.url,
        mediaType: type,
        contentType,
        contentLength,
      });
    }
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);

// Clean up on tab close or top-frame navigation
api.tabs.onRemoved.addListener((tabId) => {
  tabRegistry.delete(tabId);
});

api.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    tabRegistry.delete(tabId);
    updateBadge(tabId);
  }
});

// Context Menu: "Descargar con StreamDM"
api.runtime.onInstalled.addListener(() => {
  if (api.contextMenus) {
    api.contextMenus.removeAll(() => {
      api.contextMenus.create({
        id: 'streamdm-download-link',
        title: 'Descargar con StreamDM',
        contexts: ['link', 'video', 'audio', 'page', 'frame'],
      });
    });
  }
});

if (api.contextMenus) {
  api.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== 'streamdm-download-link') return;
    const targetUrl = info.linkUrl || info.srcUrl || info.frameUrl || info.pageUrl;
    if (!targetUrl) return;
    const headers = buildEffectiveHeaders(targetUrl, tab ? tab.id : -1, info.frameId || 0);
    if (!headers.Referer && (info.frameUrl || info.pageUrl)) {
      headers.Referer = info.frameUrl || info.pageUrl;
    }
    await sendToDesktopApp({
      url: targetUrl,
      headers,
      pageUrl: info.pageUrl || (tab ? tab.url : ''),
      title: tab ? tab.title : '',
      startNow: true,
    });
  });
}

// Optional browser download interception
if (api.downloads && api.downloads.onCreated) {
  api.downloads.onCreated.addListener(async (dlItem) => {
    const settings = await getExtSettings();
    if (!settings.interceptDownloads) return;
    const url = dlItem.finalUrl || dlItem.url;
    if (!url || !/^https?:/i.test(url)) return;
    if (!INTERCEPT_DOWNLOAD_EXT_RE.test(url)) return;

    const ping = await pingDesktopApp(settings.bridgePort);
    if (!ping.ok) return;

    try {
      await api.downloads.cancel(dlItem.id);
      await api.downloads.erase({ id: dlItem.id });
    } catch {
      return;
    }

    const cookieStr = await collectCookiesForUrl(url);
    await sendToDesktopApp({
      url,
      filename: dlItem.filename ? dlItem.filename.split(/[\\/]/).pop() : undefined,
      headers: {
        Referer: dlItem.referrer || '',
        Cookie: cookieStr,
      },
      pageUrl: dlItem.referrer || '',
      startNow: true,
    });
  });
}

async function pingDesktopApp(port) {
  const settings = await getExtSettings();
  const targetPort = port || settings.bridgePort || 45821;
  try {
    const resp = await fetch(`http://127.0.0.1:${targetPort}/api/ping`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!resp.ok) return { ok: false };
    return await resp.json();
  } catch {
    return { ok: false };
  }
}

async function sendToDesktopApp(payload) {
  const settings = await getExtSettings();
  const port = settings.bridgePort || 45821;
  const headers = { ...(payload.headers || {}) };
  if (!headers.Cookie) {
    const cookieStr = await collectCookiesForUrl(payload.url);
    if (cookieStr) headers.Cookie = cookieStr;
  }

  try {
    const resp = await fetch(`http://127.0.0.1:${port}/api/downloads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        headers,
      }),
    });
    const data = await resp.json();
    return { ok: resp.ok, ...data };
  } catch (err) {
    return { ok: false, offline: true, error: err.message };
  }
}

async function sendBatchToDesktopApp(items) {
  const settings = await getExtSettings();
  const port = settings.bridgePort || 45821;
  const enriched = [];
  for (const item of items) {
    const headers = { ...(item.headers || {}) };
    if (!headers.Cookie) {
      const c = await collectCookiesForUrl(item.url);
      if (c) headers.Cookie = c;
    }
    enriched.push({ ...item, headers });
  }
  try {
    const resp = await fetch(`http://127.0.0.1:${port}/api/downloads/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: enriched }),
    });
    const data = await resp.json();
    return { ok: resp.ok, ...data };
  } catch (err) {
    return { ok: false, offline: true, error: err.message };
  }
}

function buildFlattenedQualities(tabId, preferredFrameId) {
  const entry = tabRegistry.get(tabId);
  if (!entry) return [];

  const allItems = Array.from(entry.items.values());
  // Prioritize streams detected inside the caller's frame, then include tab-wide streams
  allItems.sort((a, b) => {
    const aSame = a.frameId === preferredFrameId ? 0 : 1;
    const bSame = b.frameId === preferredFrameId ? 0 : 1;
    if (aSame !== bSame) return aSame - bSame;
    return b.detectedAt - a.detectedAt;
  });

  const choices = [];
  const seenUrls = new Set();

  for (const item of allItems) {
    const qs = item.qualities && item.qualities.length > 0
      ? item.qualities
      : [{ label: item.mediaType.toUpperCase(), url: item.url, type: item.mediaType }];

    for (const q of qs) {
      const key = `${q.url}|${q.qualityHeight || 0}`;
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);

      // Avoid showing raw master playlist if its child variants were already expanded
      if (item.isMaster && q.url === item.url && qs.length > 1) continue;

      choices.push({
        url: q.url,
        audioUrl: q.audioUrl || null,
        qualityHeight: q.qualityHeight || q.height || 0,
        label: q.label,
        type: q.type || item.mediaType,
        bandwidth: q.bandwidth || 0,
        size: q.size || item.size || 0,
        headers: item.headers || {},
        pageTitle: item.pageTitle || '',
        frameHref: item.frameHref || '',
        frameId: item.frameId,
      });
    }
  }
  return choices;
}

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === 'MEDIA_FOUND_FROM_PAGE') {
      const tabId = sender.tab ? sender.tab.id : -1;
      const frameId = sender.frameId ?? 0;
      await registerMedia({
        tabId,
        frameId,
        url: msg.url,
        mediaType: msg.mediaType,
        contentType: msg.contentType,
        manifestText: msg.manifestText,
        pageTitle: msg.pageTitle || (sender.tab ? sender.tab.title : ''),
        frameHref: msg.frameHref || sender.url || '',
      });
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'GET_FRAME_MEDIA') {
      const tabId = msg.tabId ?? (sender.tab ? sender.tab.id : -1);
      const frameId = sender.frameId ?? 0;
      const list = buildFlattenedQualities(tabId, frameId);
      sendResponse({ ok: true, items: list });
      return;
    }

    if (msg.type === 'PING_APP') {
      sendResponse(await pingDesktopApp(msg.port));
      return;
    }

    if (msg.type === 'SEND_TO_APP') {
      sendResponse(await sendToDesktopApp(msg.payload));
      return;
    }

    if (msg.type === 'SEND_BATCH_TO_APP') {
      sendResponse(await sendBatchToDesktopApp(msg.items || []));
      return;
    }

    if (msg.type === 'DIRECT_BROWSER_DOWNLOAD') {
      if (api.downloads && api.downloads.download) {
        api.downloads.download({
          url: msg.url,
          filename: msg.filename || undefined,
          saveAs: true,
        });
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false });
      }
      return;
    }

    sendResponse({ ok: false });
  })();
  return true;
});
