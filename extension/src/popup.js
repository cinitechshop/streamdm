/* global chrome, browser */
const api = typeof browser !== 'undefined' ? browser : chrome;
const $ = (id) => document.getElementById(id);

function formatMeta(item) {
  const parts = [item.type.toUpperCase()];
  if (item.size > 0) {
    parts.push(`${(item.size / (1024 * 1024)).toFixed(1)} MB`);
  } else if (item.bandwidth > 0) {
    parts.push(`${Math.round(item.bandwidth / 1000)} kbps`);
  }
  if (item.frameId && item.frameId !== 0) {
    parts.push('iframe');
  }
  return parts.join(' · ');
}

async function init() {
  const settings = await api.storage.local.get({
    bridgePort: 45821,
    showFloatingButton: true,
    interceptDownloads: false,
  });

  $('opt-floating').checked = Boolean(settings.showFloatingButton);
  $('opt-intercept').checked = Boolean(settings.interceptDownloads);
  $('opt-port').value = settings.bridgePort || 45821;

  $('opt-floating').addEventListener('change', () => {
    api.storage.local.set({ showFloatingButton: $('opt-floating').checked });
  });
  $('opt-intercept').addEventListener('change', () => {
    api.storage.local.set({ interceptDownloads: $('opt-intercept').checked });
  });
  $('btn-save-port').addEventListener('click', async () => {
    const port = Math.max(1024, Math.min(65535, Number($('opt-port').value) || 45821));
    await api.storage.local.set({ bridgePort: port });
    await checkApp(port);
  });

  await checkApp(settings.bridgePort);

  const [activeTab] = await api.tabs.query({ active: true, currentWindow: true });
  if (!activeTab) return;

  const resp = await api.runtime.sendMessage({ type: 'GET_FRAME_MEDIA', tabId: activeTab.id });
  const items = (resp && resp.items) || [];
  const container = $('media-list');

  if (items.length === 0) return;

  container.innerHTML = '';
  if (items.length > 1) {
    $('btn-download-all').hidden = false;
    $('btn-download-all').addEventListener('click', async () => {
      const payloadItems = items.map((it) => ({
        url: it.url,
        audioUrl: it.audioUrl,
        qualityHeight: it.qualityHeight,
        quality: it.label,
        type: it.type,
        title: it.pageTitle || activeTab.title || 'video',
        headers: it.headers,
        pageUrl: activeTab.url || '',
      }));
      const res = await api.runtime.sendMessage({ type: 'SEND_BATCH_TO_APP', items: payloadItems });
      if (res && res.ok) window.close();
    });
  }

  for (const it of items) {
    const card = document.createElement('div');
    card.className = 'media-card';

    const info = document.createElement('div');
    info.className = 'media-info';
    info.innerHTML = `
      <div class="media-label">${it.label}</div>
      <div class="media-sub" title="${it.url}">${formatMeta(it)} · ${it.url}</div>
    `;

    const btn = document.createElement('button');
    btn.className = 'btn-dl';
    btn.textContent = 'Descargar';
    btn.addEventListener('click', async () => {
      const title = (it.pageTitle || activeTab.title || 'video').replace(/[\\/:*?"<>|]/g, '_');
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
          pageUrl: activeTab.url || '',
        },
      });
      if (res && res.ok) {
        btn.textContent = 'Enviado ✓';
      } else if (it.type === 'direct') {
        api.runtime.sendMessage({ type: 'DIRECT_BROWSER_DOWNLOAD', url: it.url, filename });
        btn.textContent = 'Navegador ↓';
      } else {
        btn.textContent = 'Abre App';
      }
    });

    const btnCopy = document.createElement('button');
    btnCopy.className = 'btn-mini';
    btnCopy.title = 'Copiar enlace para Auto-VOD';
    btnCopy.textContent = '📋 Copiar';
    btnCopy.addEventListener('click', async () => {
      const hasExtras = Boolean(it.audioUrl || (it.headers && Object.keys(it.headers).length));
      const text = hasExtras
        ? JSON.stringify({
            url: it.url,
            audioUrl: it.audioUrl || undefined,
            headers: it.headers || undefined,
            pageUrl: activeTab.url || '',
            type: it.type,
          })
        : it.url;
      try {
        await navigator.clipboard.writeText(text);
        btnCopy.textContent = 'Copiado ✓';
        setTimeout(() => { btnCopy.textContent = '📋 Copiar'; }, 1500);
      } catch {
        btnCopy.textContent = 'Error';
      }
    });

    card.appendChild(info);
    card.appendChild(btnCopy);
    card.appendChild(btn);
    container.appendChild(card);
  }
}

async function checkApp(port) {
  const pill = $('app-status');
  const ping = await api.runtime.sendMessage({ type: 'PING_APP', port });
  if (ping && ping.ok) {
    pill.textContent = `Conectado :${port}`;
    pill.className = 'badge online';
  } else {
    pill.textContent = 'App desconectada';
    pill.className = 'badge offline';
  }
}

init();
