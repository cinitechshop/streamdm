/* global chrome, browser */
(function () {
  const api = typeof browser !== 'undefined' ? browser : chrome;
  const MIN_VIDEO_W = 180;
  const MIN_VIDEO_H = 100;

  let floatingHost = null;
  let shadowRoot = null;
  let activeVideo = null;
  let menuOpen = false;
  let dismissedUntil = 0;
  let settingsCache = { showFloatingButton: true };

  // Fallback MAIN-world injection for browsers that ignore manifest "world": "MAIN" (e.g. Firefox)
  function ensurePageHookInjected() {
    if (document.documentElement.dataset.streamdmInjected) return;
    document.documentElement.dataset.streamdmInjected = '1';
    try {
      const s = document.createElement('script');
      s.src = api.runtime.getURL('pageHook.js');
      s.async = false;
      (document.head || document.documentElement).appendChild(s);
      s.onload = () => s.remove();
    } catch {
      // Ignored if CSP blocks inline script tag when MAIN world already injected
    }
  }

  ensurePageHookInjected();

  try {
    api.storage.local.get({ showFloatingButton: true }, (res) => {
      settingsCache = res || { showFloatingButton: true };
    });
  } catch {
    // ignore
  }

  // Relay pageHook detections to background script
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== 'streamdm-pagehook' || data.type !== 'STREAMDM_MEDIA_FOUND') {
      return;
    }
    api.runtime
      .sendMessage({
        type: 'MEDIA_FOUND_FROM_PAGE',
        url: data.url,
        mediaType: data.mediaType,
        contentType: data.contentType,
        manifestText: data.manifestText,
        pageTitle: data.pageTitle || document.title,
        frameHref: data.frameHref || location.href,
      })
      .catch(() => {});
    setTimeout(refreshFloatingOverlay, 250);
  });

  function formatSizeOrBitrate(item) {
    if (item.size && item.size > 0) {
      const mb = item.size / (1024 * 1024);
      return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(item.size / 1024)} KB`;
    }
    if (item.bandwidth && item.bandwidth > 0) {
      return item.bandwidth >= 1000000
        ? `${(item.bandwidth / 1000000).toFixed(1)} Mbps`
        : `${Math.round(item.bandwidth / 1000)} kbps`;
    }
    return '';
  }

  function createOverlay() {
    if (floatingHost) return;
    floatingHost = document.createElement('div');
    floatingHost.id = 'streamdm-floating-host';
    floatingHost.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:auto;display:none;font-family:"Segoe UI",system-ui,sans-serif;';

    shadowRoot = floatingHost.attachShadow({ mode: 'open' });
    shadowRoot.innerHTML = `
      <style>
        .sdm-wrap { position: relative; display: inline-flex; flex-direction: column; align-items: flex-end; }
        .sdm-bar {
          display: inline-flex; align-items: stretch;
          background: linear-gradient(180deg, #f8fafc 0%, #dce7f3 100%);
          border: 1px solid #6b88a8;
          border-radius: 4px;
          box-shadow: 0 4px 14px rgba(0,0,0,0.42);
          overflow: hidden;
          font-size: 12px;
          color: #16202a;
        }
        .sdm-main-btn {
          display: inline-flex; align-items: center; gap: 6px;
          background: transparent; border: none; padding: 4px 9px;
          cursor: pointer; font-weight: 600; color: #16202a; font-size: 12px;
        }
        .sdm-main-btn:hover { background: rgba(24, 184, 133, 0.18); }
        .sdm-badge {
          width: 14px; height: 14px; border-radius: 3px;
          background: linear-gradient(135deg, #10b981, #059669);
          color: #fff; display: inline-flex; align-items: center; justify-content: center;
          font-size: 10px; font-weight: 800;
        }
        .sdm-icon-btn {
          border: none; border-left: 1px solid #a8bfd6; background: transparent;
          padding: 4px 7px; cursor: pointer; font-size: 11px; color: #314357;
        }
        .sdm-icon-btn:hover { background: rgba(0,0,0,0.08); }
        .sdm-menu {
          margin-top: 2px;
          min-width: 265px;
          max-width: 360px;
          max-height: 290px;
          overflow-y: auto;
          background: #ffffff;
          border: 1px solid #7f9ab8;
          border-radius: 4px;
          box-shadow: 0 10px 26px rgba(0,0,0,0.38);
          display: none;
          flex-direction: column;
          padding: 3px 0;
        }
        .sdm-menu.open { display: flex; }
        .sdm-item {
          display: flex; justify-content: space-between; align-items: center; gap: 8px;
          padding: 6px 10px; border: none; background: transparent; text-align: left;
          cursor: pointer; font-size: 12px; color: #1a232e;
        }
        .sdm-item:hover { background: #1a73e8; color: #fff; }
        .sdm-item-meta { font-size: 11px; opacity: 0.78; white-space: nowrap; }
        .sdm-sep { height: 1px; background: #e2e8f0; margin: 3px 0; }
        .sdm-toast {
          margin-top: 4px; padding: 6px 10px; border-radius: 4px;
          background: #14222f; color: #e2f5ee; font-size: 11.5px;
          border: 1px solid #16a34a; box-shadow: 0 6px 16px rgba(0,0,0,0.35);
          display: none; max-width: 320px;
        }
      </style>
      <div class="sdm-wrap">
        <div class="sdm-bar">
          <button class="sdm-main-btn" id="sdm-toggle">
            <span class="sdm-badge">↓</span>
            <span>Descargar este vídeo</span>
          </button>
          <button class="sdm-icon-btn" id="sdm-refresh" title="Actualizar calidades">↻</button>
          <button class="sdm-icon-btn" id="sdm-close" title="Ocultar botón">✕</button>
        </div>
        <div class="sdm-menu" id="sdm-menu"></div>
        <div class="sdm-toast" id="sdm-toast"></div>
      </div>
    `;

    shadowRoot.getElementById('sdm-toggle').addEventListener('click', (e) => {
      e.stopPropagation();
      menuOpen = !menuOpen;
      renderDropdownItems();
    });

    shadowRoot.getElementById('sdm-refresh').addEventListener('click', (e) => {
      e.stopPropagation();
      menuOpen = true;
      renderDropdownItems();
    });

    shadowRoot.getElementById('sdm-close').addEventListener('click', (e) => {
      e.stopPropagation();
      dismissedUntil = Date.now() + 60000;
      menuOpen = false;
      floatingHost.style.display = 'none';
    });

    document.addEventListener('click', (e) => {
      if (menuOpen && e.target !== floatingHost) {
        menuOpen = false;
        const menu = shadowRoot.getElementById('sdm-menu');
        if (menu) menu.classList.remove('open');
      }
    });

    (document.body || document.documentElement).appendChild(floatingHost);
  }

  function showToast(msg) {
    if (!shadowRoot) return;
    const t = shadowRoot.getElementById('sdm-toast');
    t.textContent = msg;
    t.style.display = 'block';
    setTimeout(() => {
      t.style.display = 'none';
    }, 3600);
  }

  async function renderDropdownItems() {
    if (!shadowRoot) return;
    const menu = shadowRoot.getElementById('sdm-menu');
    menu.classList.toggle('open', menuOpen);
    if (!menuOpen) return;

    menu.innerHTML = '<div class="sdm-item">Buscando calidades...</div>';
    const resp = await api.runtime.sendMessage({ type: 'GET_FRAME_MEDIA' }).catch(() => ({ items: [] }));
    const items = (resp && resp.items) || [];

    menu.innerHTML = '';
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sdm-item';
      empty.textContent = 'Pulsa Play en el vídeo para capturar el stream...';
      menu.appendChild(empty);
      return;
    }

    if (items.length > 1) {
      const allBtn = document.createElement('button');
      allBtn.className = 'sdm-item';
      allBtn.innerHTML = `<strong>Descargar todo (${items.length})</strong><span class="sdm-item-meta">Cola</span>`;
      allBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        menuOpen = false;
        menu.classList.remove('open');
        const payloadItems = items.map((it) => ({
          url: it.url,
          audioUrl: it.audioUrl,
          qualityHeight: it.qualityHeight,
          quality: it.label,
          type: it.type,
          title: it.pageTitle || document.title || 'video',
          headers: it.headers,
          pageUrl: location.href,
        }));
        const res = await api.runtime.sendMessage({ type: 'SEND_BATCH_TO_APP', items: payloadItems });
        if (res && res.ok) showToast(`Enviados ${res.count} vídeos a StreamDM.`);
        else showToast('Abre StreamDM en tu PC para descargar múltiples calidades.');
      });
      menu.appendChild(allBtn);

      const sep = document.createElement('div');
      sep.className = 'sdm-sep';
      menu.appendChild(sep);
    }

    items.forEach((it, idx) => {
      const btn = document.createElement('button');
      btn.className = 'sdm-item';
      const meta = formatSizeOrBitrate(it);
      const kind = it.type === 'hls' ? 'MP4 (HLS)' : it.type === 'dash' ? 'MP4 (DASH)' : 'Vídeo';
      btn.innerHTML = `<span>${idx + 1}. ${kind} · ${it.label}</span><span class="sdm-item-meta">${meta}</span>`;
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        menuOpen = false;
        menu.classList.remove('open');

        const title = (it.pageTitle || document.title || 'video').replace(/[\\/:*?"<>|]/g, '_');
        const filename = `${title}_${it.label.replace(/\s+/g, '_')}.mp4`;
        const res = await api.runtime.sendMessage({
          type: 'SEND_TO_APP',
          payload: {
            url: it.url,
            audioUrl: it.audioUrl,
            qualityHeight: it.qualityHeight,
            quality: it.label,
            type: it.type,
            filename,
            title,
            headers: it.headers,
            pageUrl: location.href,
          },
        });

        if (res && res.ok) {
          showToast(`Descargando "${it.label}" en StreamDM.`);
        } else if (it.type === 'direct') {
          showToast('StreamDM no está abierto. Iniciando descarga directa en navegador...');
          api.runtime.sendMessage({
            type: 'DIRECT_BROWSER_DOWNLOAD',
            url: it.url,
            filename,
          });
        } else {
          try {
            await navigator.clipboard.writeText(it.url);
            showToast('Abre StreamDM para ensamblar HLS/DASH. URL copiada al portapapeles.');
          } catch {
            showToast('Abre la app StreamDM en Windows/Linux para descargar este stream.');
          }
        }
      });
      menu.appendChild(btn);
    });
  }

  function findLargestVisibleVideo() {
    const videos = [...document.querySelectorAll('video')];
    let best = null;
    let bestArea = 0;
    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      if (rect.width < MIN_VIDEO_W || rect.height < MIN_VIDEO_H) continue;
      if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        best = v;
      }
    }
    return best;
  }

  function positionOverlay() {
    if (!floatingHost || !activeVideo) return;
    const rect = activeVideo.getBoundingClientRect();
    if (rect.width < MIN_VIDEO_W || rect.height < MIN_VIDEO_H) {
      floatingHost.style.display = 'none';
      return;
    }
    const top = Math.max(6, Math.min(window.innerHeight - 40, rect.top + 8));
    const right = Math.max(8, window.innerWidth - rect.right + 8);
    floatingHost.style.top = `${top}px`;
    floatingHost.style.right = `${right}px`;
    floatingHost.style.left = 'auto';
    floatingHost.style.display = 'block';
  }

  async function refreshFloatingOverlay() {
    if (!settingsCache.showFloatingButton || Date.now() < dismissedUntil) {
      if (floatingHost) floatingHost.style.display = 'none';
      return;
    }
    const v = findLargestVisibleVideo();
    if (!v) {
      if (floatingHost && !menuOpen) floatingHost.style.display = 'none';
      return;
    }
    activeVideo = v;
    createOverlay();
    positionOverlay();
  }

  const domObserver = new MutationObserver(() => refreshFloatingOverlay());
  domObserver.observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener('resize', positionOverlay, { passive: true });
  window.addEventListener('scroll', positionOverlay, { passive: true });
  document.addEventListener('fullscreenchange', positionOverlay);
  setInterval(refreshFloatingOverlay, 1500);
})();
