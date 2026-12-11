const state = {
  downloads: [],
  settings: {},
  queues: [],
  quota: {},
  extensionPaths: {},
  selectedId: null,
  statusModalId: null,
  statusDetailsOpen: true,
  filter: 'all',
  search: '',
  selectedSchedId: 'main',
  probedQualities: [],
  grabbedItems: [],
};

const $ = (id) => document.getElementById(id);

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n <= 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = n;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

function formatSpeed(bps) {
  const n = Number(bps || 0);
  if (n <= 0) return '';
  return `${formatBytes(n)}/s`;
}

function formatEta(sec) {
  const s = Number(sec || 0);
  if (s <= 0) return '';
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}m ${rem}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function formatDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function translateStatus(item) {
  if (item.status === 'Complete') return 'Completado';
  if (item.status === 'Paused') return 'Pausado';
  if (item.status === 'Queued') return 'En cola';
  if (item.status === 'Error') return `Error: ${item.error || 'fallo'}`;
  if (item.status === 'Downloading') {
    if (item.totalSize > 0) {
      const pct = Math.min(100, (item.downloaded / item.totalSize) * 100).toFixed(1);
      return `${pct}%`;
    }
    return item.phase || 'Descargando...';
  }
  return item.status;
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
}

function getFilteredDownloads() {
  return state.downloads.filter((d) => {
    if (state.filter === 'unfinished' && d.status === 'Complete') return false;
    if (state.filter === 'finished' && d.status !== 'Complete') return false;
    if (state.filter.startsWith('cat:')) {
      const cat = state.filter.slice(4);
      if (d.category !== cat) return false;
    }
    if (state.filter.startsWith('queue:')) {
      const qid = state.filter.slice(6);
      if (d.queueId !== qid) return false;
    }
    if (state.search) {
      const q = state.search.toLowerCase();
      const hay = `${d.filename} ${d.url} ${d.quality || ''} ${d.pageUrl || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function updateCounts() {
  const counts = {
    all: state.downloads.length,
    Compressed: 0,
    Documents: 0,
    Music: 0,
    Programs: 0,
    Video: 0,
    Other: 0,
    unfinished: 0,
    finished: 0,
  };
  for (const d of state.downloads) {
    if (counts[d.category] !== undefined) counts[d.category]++;
    else counts.Other++;
    if (d.status === 'Complete') counts.finished++;
    else counts.unfinished++;
  }
  for (const [k, v] of Object.entries(counts)) {
    const el = $(`cnt-${k}`);
    if (el) el.textContent = String(v);
  }
}

function renderQueueTree() {
  const ul = $('queue-tree');
  ul.innerHTML = '';
  for (const q of state.queues) {
    const li = document.createElement('li');
    const filterKey = `queue:${q.id}`;
    li.className = `tree-item${state.filter === filterKey ? ' active' : ''}`;
    li.dataset.filter = filterKey;
    const count = state.downloads.filter((d) => d.queueId === q.id).length;
    li.innerHTML = `<span>${q.running ? '▶' : '🗂'} ${q.name}</span><span class="tree-count">${count}</span>`;
    li.addEventListener('click', () => selectSidebarFilter(filterKey));
    ul.appendChild(li);
  }
}

function renderTable() {
  updateCounts();
  renderQueueTree();
  const list = getFilteredDownloads();
  const tbody = $('downloads-tbody');
  tbody.innerHTML = '';

  let totalSpeed = 0;
  for (const item of list) {
    if (item.status === 'Downloading') totalSpeed += item.speed || 0;
    const tr = document.createElement('tr');
    if (item.id === state.selectedId) tr.classList.add('selected');

    const qualityInfo = [
      item.quality || (item.mediaType !== 'direct' ? item.mediaType.toUpperCase() : ''),
      item.pageUrl ? new URL(item.pageUrl).hostname : '',
    ]
      .filter(Boolean)
      .join(' · ');

    tr.innerHTML = `
      <td title="${item.outputPath || item.filename}">${item.filename}</td>
      <td>${item.queueId === 'main' ? 'P' : item.queueId === 'sync' ? 'S' : 'Q'}</td>
      <td>${item.totalSize > 0 ? formatBytes(item.totalSize) : item.downloaded > 0 ? formatBytes(item.downloaded) : '-'}</td>
      <td><span class="status-badge status-${item.status}">${translateStatus(item)}</span></td>
      <td>${item.status === 'Downloading' ? formatEta(item.eta) : ''}</td>
      <td>${item.status === 'Downloading' ? formatSpeed(item.speed) : ''}</td>
      <td>${formatDate(item.lastTryAt)}</td>
      <td title="${item.url}">${qualityInfo || item.url}</td>
    `;

    tr.addEventListener('click', () => {
      state.selectedId = item.id;
      renderTable();
    });

    tr.addEventListener('dblclick', () => {
      state.selectedId = item.id;
      openStatusModal(item.id);
    });

    tr.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      state.selectedId = item.id;
      renderTable();
      showContextMenu(e.clientX, e.clientY);
    });

    tbody.appendChild(tr);
  }

  $('status-summary').textContent = `${list.length} elemento(s) · ${state.downloads.filter((d) => d.status === 'Downloading').length} activa(s)`;
  $('status-speed').textContent = `Velocidad total: ${formatSpeed(totalSpeed) || '0 KB/s'}`;

  if (state.statusModalId) {
    const activeItem = state.downloads.find((d) => d.id === state.statusModalId);
    if (activeItem) renderStatusModalContent(activeItem);
  }
}

function selectSidebarFilter(filterKey) {
  state.filter = filterKey;
  document.querySelectorAll('.sidebar .tree-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.filter === filterKey);
  });
  renderTable();
}

function showContextMenu(x, y) {
  const menu = $('context-menu');
  menu.hidden = false;
  menu.style.left = `${Math.min(x, window.innerWidth - 225)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - 250)}px`;
}

function hideContextMenu() {
  $('context-menu').hidden = true;
}

function openModal(id) {
  $(id).hidden = false;
}

function closeModal(id) {
  $(id).hidden = true;
  if (id === 'modal-status') state.statusModalId = null;
}

function openStatusModal(id) {
  const item = state.downloads.find((d) => d.id === id);
  if (!item) return;
  state.statusModalId = id;
  $('st-limit-enabled').checked = (item.speedLimitKbps || 0) > 0;
  $('st-limit-kbps').value = item.speedLimitKbps || 500;
  $('st-done-open').checked = Boolean(item.openWhenDone);
  $('st-done-shutdown').checked = Boolean(item.shutdownWhenDone);
  renderStatusModalContent(item);
  openModal('modal-status');
}

function renderStatusModalContent(item) {
  let pct = 0;
  if (item.status === 'Complete') pct = 100;
  else if (item.totalSize > 0) pct = Math.min(100, (item.downloaded / item.totalSize) * 100);

  $('st-window-title').textContent = `${pct.toFixed(0)}% ${item.filename}`;
  $('st-url').textContent = item.url;
  $('st-status').textContent = item.status === 'Downloading' ? (item.phase || 'Recibiendo datos...') : translateStatus(item);
  $('st-size').textContent = item.totalSize > 0 ? formatBytes(item.totalSize) : 'Desconocido (stream)';
  $('st-downloaded').textContent = `${formatBytes(item.downloaded)} (${pct.toFixed(2)}%)`;
  $('st-speed').textContent = formatSpeed(item.speed) || '0 KB/s';
  $('st-eta').textContent = item.status === 'Complete' ? '0 s' : formatEta(item.eta) || '-';
  $('st-resume').textContent = item.resumeSupported ? 'Sí' : 'No';
  $('st-progress-bar').style.width = `${pct}%`;

  const pauseBtn = $('st-btn-pause-resume');
  if (item.status === 'Downloading') {
    pauseBtn.textContent = 'Pausar';
    pauseBtn.hidden = false;
  } else if (item.status === 'Complete') {
    pauseBtn.hidden = true;
  } else {
    pauseBtn.textContent = 'Reanudar';
    pauseBtn.hidden = false;
  }

  $('st-btn-open-folder').hidden = item.status !== 'Complete';

  // Segment bars + rows (IDM Image 5)
  const segMap = $('st-seg-map');
  const segTbody = $('st-seg-tbody');
  const segs = Array.isArray(item.segments) ? item.segments : [];
  segMap.innerHTML = '';
  segTbody.innerHTML = '';

  if (segs.length === 0) {
    const block = document.createElement('div');
    block.className = 'seg-block';
    block.innerHTML = `<div class="seg-block-fill" style="width:${pct}%"></div>`;
    segMap.appendChild(block);
  } else {
    for (const s of segs) {
      const sPct = s.size > 0 ? Math.min(100, (s.downloaded / s.size) * 100) : item.status === 'Complete' ? 100 : 0;
      const block = document.createElement('div');
      block.className = 'seg-block';
      block.innerHTML = `<div class="seg-block-fill" style="width:${sPct}%"></div>`;
      segMap.appendChild(block);

      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${s.id}</td><td>${formatBytes(s.downloaded)}</td><td>${s.status || '-'}</td>`;
      segTbody.appendChild(tr);
    }
  }
}

function openAddModal(prefill = {}) {
  $('add-url').value = prefill.url || '';
  $('add-filename').value = prefill.filename || prefill.title || '';
  $('add-category').value = prefill.category || '';
  $('add-referer').value = (prefill.headers && prefill.headers.Referer) || '';
  $('add-cookie').value = (prefill.headers && prefill.headers.Cookie) || '';
  $('add-probe-note').textContent = '';
  $('add-qualities-wrap').hidden = true;
  state.probedQualities = [];
  openModal('modal-add');
  $('add-url').focus();
}

async function probeAddUrl() {
  const url = $('add-url').value.trim();
  if (!url) return;
  $('add-probe-note').textContent = 'Analizando enlace y calidades disponibles...';
  const headers = {};
  if ($('add-referer').value.trim()) headers.Referer = $('add-referer').value.trim();
  if ($('add-cookie').value.trim()) headers.Cookie = $('add-cookie').value.trim();

  try {
    const res = await window.streamdm.probeMedia(url, headers);
    if (!$('add-filename').value.trim() && res.filename) {
      $('add-filename').value = res.filename;
    }
    if (res.qualities && res.qualities.length > 0) {
      state.probedQualities = res.qualities;
      const sel = $('add-quality-select');
      sel.innerHTML = '';
      res.qualities.forEach((q, idx) => {
        const opt = document.createElement('option');
        opt.value = String(idx);
        const bw = q.bandwidth ? ` · ${Math.round(q.bandwidth / 1000)} kbps` : '';
        opt.textContent = `${idx + 1}. ${q.label}${bw} (${q.type.toUpperCase()})`;
        sel.appendChild(opt);
      });
      $('add-qualities-wrap').hidden = false;
      $('add-probe-note').textContent = `Detectadas ${res.qualities.length} calidades (${res.type.toUpperCase()}).`;
    } else {
      $('add-qualities-wrap').hidden = true;
      const sizeStr = res.size > 0 ? formatBytes(res.size) : 'tamaño desconocido';
      const resumeStr = res.acceptRanges ? 'Soporta reanudación' : 'Conexión única';
      $('add-probe-note').textContent = `Archivo directo · ${sizeStr} · ${resumeStr}`;
    }
  } catch (err) {
    $('add-probe-note').textContent = `Error al analizar: ${err.message}`;
  }
}

async function submitAddDownload(startNow) {
  const rawUrl = $('add-url').value.trim();
  if (!rawUrl) return;
  const headers = {};
  if ($('add-referer').value.trim()) headers.Referer = $('add-referer').value.trim();
  if ($('add-cookie').value.trim()) headers.Cookie = $('add-cookie').value.trim();

  let targetUrl = rawUrl;
  let audioUrl = null;
  let type = '';
  let quality = '';
  let qualityHeight = 0;

  if (!$('add-qualities-wrap').hidden && state.probedQualities.length > 0) {
    const picked = state.probedQualities[Number($('add-quality-select').value) || 0];
    if (picked) {
      targetUrl = picked.url;
      audioUrl = picked.audioUrl || null;
      type = picked.type;
      quality = picked.label;
      qualityHeight = picked.qualityHeight || picked.height || 0;
    }
  }

  const rec = await window.streamdm.addDownload({
    url: targetUrl,
    audioUrl,
    type,
    quality,
    qualityHeight,
    filename: $('add-filename').value.trim() || undefined,
    category: $('add-category').value || undefined,
    headers,
    startNow,
  });

  state.selectedId = rec.id;
  closeModal('modal-add');
  await refreshState();
}

function openOptionsModal() {
  const s = state.settings;
  $('opt-dir').value = s.downloadDir || '';
  $('opt-conn').value = s.maxConnections || 8;
  $('opt-speed').value = s.globalSpeedLimitKbps || 0;
  $('opt-port').value = s.bridgePort || 45821;
  $('opt-theme').value = s.theme || 'dark';
  $('opt-autostart').checked = Boolean(s.autoStartExtensionDownloads);
  $('opt-av').checked = Boolean(s.antivirusEnabled);
  $('opt-ext-chromium').textContent = state.extensionPaths.chromium || '';
  $('opt-ext-firefox').textContent = state.extensionPaths.firefox || '';
  openModal('modal-options');
}

async function saveOptionsModal() {
  const patch = {
    downloadDir: $('opt-dir').value.trim(),
    maxConnections: Math.max(1, Math.min(16, Number($('opt-conn').value) || 8)),
    globalSpeedLimitKbps: Math.max(0, Number($('opt-speed').value) || 0),
    bridgePort: Math.max(1024, Math.min(65535, Number($('opt-port').value) || 45821)),
    theme: $('opt-theme').value,
    autoStartExtensionDownloads: $('opt-autostart').checked,
    antivirusEnabled: $('opt-av').checked,
  };
  state.settings = await window.streamdm.updateSettings(patch);
  applyTheme(state.settings.theme);
  $('bridge-pill').textContent = `Extensión lista :${state.settings.bridgePort}`;
  closeModal('modal-options');
}

function openSchedulerModal() {
  renderSchedulerList();
  selectSchedItem(state.selectedSchedId || 'main');
  openModal('modal-scheduler');
}

function renderSchedulerList() {
  const ul = $('sched-list');
  ul.innerHTML = '';
  for (const q of state.queues) {
    const li = document.createElement('li');
    li.textContent = q.name;
    if (state.selectedSchedId === q.id) li.classList.add('active');
    li.addEventListener('click', () => selectSchedItem(q.id));
    ul.appendChild(li);
  }
  const limLi = document.createElement('li');
  limLi.textContent = 'Límites de descarga';
  if (state.selectedSchedId === '__limits__') limLi.classList.add('active');
  limLi.addEventListener('click', () => selectSchedItem('__limits__'));
  ul.appendChild(limLi);
}

function selectSchedItem(id) {
  state.selectedSchedId = id;
  renderSchedulerList();
  if (id === '__limits__') {
    $('sched-right-queue').hidden = true;
    $('sched-right-limits').hidden = false;
    $('ql-enabled').checked = Boolean(state.settings.quotaEnabled);
    $('ql-max-mb').value = state.settings.quotaMaxMb || 200;
    $('ql-hours').value = state.settings.quotaWindowHours || 5;
    const usedMb = ((state.quota.usedBytes || 0) / (1024 * 1024)).toFixed(2);
    $('ql-usage-note').textContent = `Uso actual en la ventana: ${usedMb} MB`;
    return;
  }

  $('sched-right-queue').hidden = false;
  $('sched-right-limits').hidden = true;
  const q = state.queues.find((item) => item.id === id) || state.queues[0];
  if (!q) return;
  $('sched-q-title').textContent = q.name;
  document.querySelectorAll('input[name="sched-mode"]').forEach((r) => {
    r.checked = r.value === (q.mode || 'one-time');
  });
  $('sq-startup').checked = Boolean(q.startOnStartup);
  $('sq-start-at').checked = Boolean(q.startAtEnabled);
  $('sq-start-time').value = q.startAtTime || '23:00:00';
  $('sq-repeat').checked = Boolean(q.repeatEnabled);
  $('sq-rep-h').value = q.repeatHours || 2;
  $('sq-rep-m').value = q.repeatMinutes || 0;
  $('sq-stop-at').checked = Boolean(q.stopAtEnabled);
  $('sq-stop-time').value = q.stopAtTime || '07:30:00';
  $('sq-concurrent').value = q.maxConcurrent || 3;
  $('sq-retries').value = q.retries ?? 10;
  $('sq-exit-done').checked = Boolean(q.exitWhenDone);
  $('sq-shutdown-done').checked = Boolean(q.shutdownWhenDone);
  $('sq-shutdown-mode').value = q.shutdownMode || 'shutdown';
  document.querySelectorAll('#sq-days input[type="checkbox"]').forEach((cb) => {
    const idx = Number(cb.dataset.day);
    cb.checked = !Array.isArray(q.days) || q.days[idx] !== false;
  });
}

function collectQueueForm() {
  const modeRadio = document.querySelector('input[name="sched-mode"]:checked');
  const days = [0, 1, 2, 3, 4, 5, 6].map((idx) => {
    const cb = document.querySelector(`#sq-days input[data-day="${idx}"]`);
    return cb ? cb.checked : true;
  });
  return {
    mode: modeRadio ? modeRadio.value : 'one-time',
    startOnStartup: $('sq-startup').checked,
    startAtEnabled: $('sq-start-at').checked,
    startAtTime: $('sq-start-time').value.trim() || '23:00:00',
    repeatEnabled: $('sq-repeat').checked,
    repeatHours: Number($('sq-rep-h').value) || 0,
    repeatMinutes: Number($('sq-rep-m').value) || 0,
    days,
    stopAtEnabled: $('sq-stop-at').checked,
    stopAtTime: $('sq-stop-time').value.trim() || '07:30:00',
    maxConcurrent: Math.max(1, Number($('sq-concurrent').value) || 3),
    retries: Math.max(0, Number($('sq-retries').value) || 0),
    exitWhenDone: $('sq-exit-done').checked,
    shutdownWhenDone: $('sq-shutdown-done').checked,
    shutdownMode: $('sq-shutdown-mode').value,
  };
}

async function refreshState() {
  const s = await window.streamdm.getState();
  state.downloads = s.downloads || [];
  state.settings = s.settings || {};
  state.queues = s.queues || [];
  state.quota = s.quota || {};
  state.extensionPaths = s.extensionPaths || {};
  applyTheme(state.settings.theme);
  $('bridge-pill').textContent = `Extensión lista :${s.bridgePort || 45821}`;
  if (state.quota.exceeded) {
    $('quota-banner').hidden = false;
    $('quota-banner').textContent = `⚠ Cuota alcanzada (${(state.quota.usedBytes / 1048576).toFixed(1)} MB)`;
  } else {
    $('quota-banner').hidden = true;
  }
  renderTable();
}

function bindEvents() {
  document.addEventListener('click', () => hideContextMenu());

  document.querySelectorAll('.modal-close, [data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  document.querySelectorAll('#category-tree .tree-item').forEach((el) => {
    el.addEventListener('click', () => selectSidebarFilter(el.dataset.filter));
  });

  $('search-input').addEventListener('input', (e) => {
    state.search = e.target.value.trim();
    renderTable();
  });

  // Toolbar & Menu buttons
  $('tb-add').addEventListener('click', () => openAddModal());
  $('menu-add-url').addEventListener('click', () => openAddModal());
  $('tb-resume').addEventListener('click', () => state.selectedId && window.streamdm.startDownload(state.selectedId));
  $('menu-resume-selected').addEventListener('click', () => state.selectedId && window.streamdm.startDownload(state.selectedId));
  $('tb-stop').addEventListener('click', () => state.selectedId && window.streamdm.pauseDownload(state.selectedId));
  $('tb-stop-all').addEventListener('click', () => window.streamdm.pauseAll());
  $('tb-delete').addEventListener('click', () => state.selectedId && window.streamdm.deleteDownload(state.selectedId, false));
  $('tb-delete-comp').addEventListener('click', () => window.streamdm.deleteCompleted());
  $('tb-options').addEventListener('click', openOptionsModal);
  $('menu-options').addEventListener('click', openOptionsModal);
  $('menu-help-ext').addEventListener('click', openOptionsModal);
  $('tb-scheduler').addEventListener('click', openSchedulerModal);
  $('tb-start-queue').addEventListener('click', async () => {
    state.queues = await window.streamdm.startQueue('main');
    renderTable();
  });
  $('tb-stop-queue').addEventListener('click', async () => {
    state.queues = await window.streamdm.stopQueue('main');
    renderTable();
  });
  $('tb-grabber').addEventListener('click', () => openModal('modal-grabber'));

  const toggleTheme = async () => {
    const next = state.settings.theme === 'light' ? 'dark' : 'light';
    state.settings = await window.streamdm.updateSettings({ theme: next });
    applyTheme(next);
  };
  $('btn-theme-toggle').addEventListener('click', toggleTheme);
  $('menu-toggle-theme').addEventListener('click', toggleTheme);

  // Context Menu
  $('context-menu').addEventListener('click', async (e) => {
    const action = e.target.dataset.action;
    if (!action || !state.selectedId) return;
    const item = state.downloads.find((d) => d.id === state.selectedId);
    if (!item) return;

    if (action === 'status') openStatusModal(item.id);
    else if (action === 'resume') await window.streamdm.startDownload(item.id);
    else if (action === 'pause') await window.streamdm.pauseDownload(item.id);
    else if (action === 'open') await window.streamdm.openFile(item.outputPath);
    else if (action === 'folder') await window.streamdm.showInFolder(item.outputPath);
    else if (action === 'copy-url') navigator.clipboard.writeText(item.url);
    else if (action === 'delete') await window.streamdm.deleteDownload(item.id, false);
    else if (action === 'delete-disk') await window.streamdm.deleteDownload(item.id, true);
  });

  // Add URL modal
  $('btn-probe-url').addEventListener('click', probeAddUrl);
  $('btn-add-now').addEventListener('click', () => submitAddDownload(true));
  $('btn-add-later').addEventListener('click', () => submitAddDownload(false));

  // Status modal tabs & actions
  document.querySelectorAll('#modal-status .tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('#modal-status .tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('#modal-status .tab-panel').forEach((p) => p.classList.remove('active'));
      tab.classList.add('active');
      $(tab.dataset.tab).classList.add('active');
    });
  });

  $('st-toggle-details').addEventListener('click', () => {
    state.statusDetailsOpen = !state.statusDetailsOpen;
    $('st-details-panel').hidden = !state.statusDetailsOpen;
    $('st-toggle-details').textContent = state.statusDetailsOpen ? '<< Ocultar detalles' : 'Mostrar detalles >>';
  });

  $('st-btn-pause-resume').addEventListener('click', async () => {
    const item = state.downloads.find((d) => d.id === state.statusModalId);
    if (!item) return;
    if (item.status === 'Downloading') await window.streamdm.pauseDownload(item.id);
    else await window.streamdm.startDownload(item.id);
  });

  $('st-btn-open-folder').addEventListener('click', () => {
    const item = state.downloads.find((d) => d.id === state.statusModalId);
    if (item) window.streamdm.showInFolder(item.outputPath);
  });

  $('st-limit-apply').addEventListener('click', async () => {
    if (!state.statusModalId) return;
    const kbps = $('st-limit-enabled').checked ? Number($('st-limit-kbps').value) || 0 : 0;
    await window.streamdm.setItemSpeedLimit(state.statusModalId, kbps);
  });

  $('st-done-open').addEventListener('change', async () => {
    if (state.statusModalId) {
      await window.streamdm.updateDownload(state.statusModalId, { openWhenDone: $('st-done-open').checked });
    }
  });

  $('st-done-shutdown').addEventListener('change', async () => {
    if (state.statusModalId) {
      await window.streamdm.updateDownload(state.statusModalId, { shutdownWhenDone: $('st-done-shutdown').checked });
    }
  });

  // Options modal
  $('opt-browse').addEventListener('click', async () => {
    const dir = await window.streamdm.chooseDirectory();
    if (dir) $('opt-dir').value = dir;
  });
  $('opt-save').addEventListener('click', saveOptionsModal);
  $('btn-open-ext-chromium').addEventListener('click', () => window.streamdm.openPath(state.extensionPaths.chromium));
  $('btn-open-ext-firefox').addEventListener('click', () => window.streamdm.openPath(state.extensionPaths.firefox));

  // Scheduler modal
  $('sched-new-queue').addEventListener('click', async () => {
    const name = prompt('Nombre de la nueva cola:', `Cola ${state.queues.length + 1}`);
    if (!name) return;
    const q = await window.streamdm.createQueue(name);
    state.queues = await window.streamdm.getQueues();
    selectSchedItem(q.id);
    renderTable();
  });

  $('sched-del-queue').addEventListener('click', async () => {
    if (state.selectedSchedId === 'main' || state.selectedSchedId === 'sync' || state.selectedSchedId === '__limits__') return;
    state.queues = await window.streamdm.deleteQueue(state.selectedSchedId);
    selectSchedItem('main');
    renderTable();
  });

  $('sq-save').addEventListener('click', async () => {
    await window.streamdm.updateQueue(state.selectedSchedId, collectQueueForm());
    state.queues = await window.streamdm.getQueues();
    renderTable();
  });

  $('sq-start-now').addEventListener('click', async () => {
    await window.streamdm.updateQueue(state.selectedSchedId, collectQueueForm());
    state.queues = await window.streamdm.startQueue(state.selectedSchedId);
    renderTable();
  });

  $('sq-stop-now').addEventListener('click', async () => {
    state.queues = await window.streamdm.stopQueue(state.selectedSchedId);
    renderTable();
  });

  $('ql-save').addEventListener('click', async () => {
    state.settings = await window.streamdm.updateSettings({
      quotaEnabled: $('ql-enabled').checked,
      quotaMaxMb: Math.max(1, Number($('ql-max-mb').value) || 200),
      quotaWindowHours: Math.max(1, Number($('ql-hours').value) || 5),
    });
    await refreshState();
    selectSchedItem('__limits__');
  });

  // Grabber modal
  $('grab-scan').addEventListener('click', async () => {
    const url = $('grab-url').value.trim();
    if (!url) return;
    $('grab-status').textContent = 'Escaneando página...';
    try {
      const res = await window.streamdm.scanPage(url);
      state.grabbedItems = res.items || [];
      const tbody = $('grab-tbody');
      tbody.innerHTML = '';
      state.grabbedItems.forEach((item, idx) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><input type="checkbox" class="grab-cb" data-idx="${idx}" checked /></td>
          <td>${item.filename}</td>
          <td>${item.category}</td>
          <td>${item.mediaType.toUpperCase()}</td>
          <td title="${item.url}">${item.url}</td>
        `;
        tbody.appendChild(tr);
      });
      $('grab-status').textContent = `${state.grabbedItems.length} enlaces detectados.`;
    } catch (err) {
      $('grab-status').textContent = `Error: ${err.message}`;
    }
  });

  $('grab-check-all').addEventListener('change', (e) => {
    document.querySelectorAll('.grab-cb').forEach((cb) => {
      cb.checked = e.target.checked;
    });
  });

  $('grab-download-selected').addEventListener('click', async () => {
    const checked = [...document.querySelectorAll('.grab-cb:checked')];
    for (const cb of checked) {
      const item = state.grabbedItems[Number(cb.dataset.idx)];
      if (!item) continue;
      await window.streamdm.addDownload({
        url: item.url,
        filename: item.filename,
        category: item.category,
        type: item.mediaType,
        startNow: true,
      });
    }
    closeModal('modal-grabber');
    await refreshState();
  });

  // Real-time IPC push listeners
  window.streamdm.onDownloadAdded((item) => {
    if (!state.downloads.some((d) => d.id === item.id)) {
      state.downloads.unshift(item);
      renderTable();
    }
  });

  window.streamdm.onDownloadUpdated((item) => {
    const idx = state.downloads.findIndex((d) => d.id === item.id);
    if (idx !== -1) state.downloads[idx] = item;
    else state.downloads.unshift(item);
    renderTable();
  });

  window.streamdm.onDownloadProgress((item) => {
    const idx = state.downloads.findIndex((d) => d.id === item.id);
    if (idx !== -1) state.downloads[idx] = item;
    renderTable();
  });

  window.streamdm.onDownloadRemoved((id) => {
    state.downloads = state.downloads.filter((d) => d.id !== id);
    if (state.selectedId === id) state.selectedId = null;
    renderTable();
  });

  window.streamdm.onPromptDownload((payload) => {
    openAddModal(payload);
  });
}

(async function init() {
  bindEvents();
  await refreshState();
})();
