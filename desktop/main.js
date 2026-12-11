const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, dialog, nativeImage } = require('electron');
const { Store } = require('./engine/store');
const { DownloadManager } = require('./engine/downloadManager');
const Scheduler = require('./engine/scheduler');
const BridgeServer = require('./engine/bridgeServer');
const { scanPage } = require('./engine/siteGrabber');

const isSmokeTest = process.argv.includes('--smoke-test');

let mainWindow = null;
let tray = null;
let store = null;
let downloadManager = null;
let scheduler = null;
let bridgeServer = null;
let isQuitting = false;

function getDataDir() {
  if (process.env.STREAMDM_DATA_DIR) {
    return process.env.STREAMDM_DATA_DIR;
  }
  return path.join(app.getPath('userData'), 'streamdm-data');
}

function getExtensionPaths() {
  const roots = [
    path.join(process.resourcesPath || '', 'extensions'),
    path.join(__dirname, '..', 'extension', 'dist'),
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'extension', 'dist'),
  ];
  for (const r of roots) {
    if (fs.existsSync(r)) {
      return {
        chromium: path.join(r, 'chromium'),
        firefox: path.join(r, 'firefox'),
      };
    }
  }
  return {
    chromium: path.join(__dirname, '..', 'extension', 'dist', 'chromium'),
    firefox: path.join(__dirname, '..', 'extension', 'dist', 'firefox'),
  };
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 700,
    minWidth: 880,
    minHeight: 540,
    show: !isSmokeTest,
    title: 'StreamDM — Internet Download Manager',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('close', (e) => {
    if (!isQuitting && !isSmokeTest && tray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray() {
  if (isSmokeTest) return;
  const trayPath = path.join(__dirname, 'assets', 'tray.png');
  if (!fs.existsSync(trayPath)) return;
  const img = nativeImage.createFromPath(trayPath);
  tray = new Tray(img);
  tray.setToolTip('StreamDM');
  const menu = Menu.buildFromTemplate([
    { label: 'Abrir StreamDM', click: () => focusMainWindow() },
    { label: 'Pausar todas', click: () => downloadManager && downloadManager.pauseAll() },
    { type: 'separator' },
    {
      label: 'Salir',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on('double-click', () => focusMainWindow());
}

function registerIpc() {
  ipcMain.handle('dm:get-state', () => ({
    downloads: downloadManager.getDownloads(),
    settings: downloadManager.getSettings(),
    queues: scheduler.getQueues(),
    quota: downloadManager.getQuotaStatus(),
    bridgePort: bridgeServer ? bridgeServer.port : store.settings.bridgePort,
    extensionPaths: getExtensionPaths(),
    platform: process.platform,
  }));

  ipcMain.handle('dm:probe', async (_, { url, headers }) => {
    return downloadManager.probeMedia(url, headers || {});
  });

  ipcMain.handle('dm:add-download', (_, payload) => {
    return downloadManager.addDownload(payload);
  });

  ipcMain.handle('dm:start-download', (_, id) => {
    return downloadManager.startDownload(id);
  });

  ipcMain.handle('dm:pause-download', (_, id) => {
    return downloadManager.pauseDownload(id);
  });

  ipcMain.handle('dm:pause-all', () => {
    downloadManager.pauseAll();
    return true;
  });

  ipcMain.handle('dm:delete-download', (_, { id, deleteFile }) => {
    return downloadManager.deleteDownload(id, Boolean(deleteFile));
  });

  ipcMain.handle('dm:delete-completed', () => {
    downloadManager.deleteCompleted();
    return true;
  });

  ipcMain.handle('dm:set-item-limit', (_, { id, kbps }) => {
    return downloadManager.setItemSpeedLimit(id, kbps);
  });

  ipcMain.handle('dm:update-download', (_, { id, patch }) => {
    const item = downloadManager.getDownload(id);
    if (!item) return null;
    Object.assign(item, patch);
    store.saveDownloads();
    sendToRenderer('dm:download-updated', item);
    return item;
  });

  ipcMain.handle('dm:update-settings', async (_, patch) => {
    const prevPort = store.settings.bridgePort;
    const updated = downloadManager.updateSettings(patch);
    if (patch.bridgePort && Number(patch.bridgePort) !== prevPort && bridgeServer) {
      await bridgeServer.stop();
      bridgeServer.port = Number(patch.bridgePort);
      await bridgeServer.start();
    }
    return updated;
  });

  ipcMain.handle('dm:queues-get', () => scheduler.getQueues());
  ipcMain.handle('dm:queue-create', (_, name) => scheduler.createQueue(name));
  ipcMain.handle('dm:queue-update', (_, { id, patch }) => scheduler.updateQueue(id, patch));
  ipcMain.handle('dm:queue-delete', (_, id) => {
    scheduler.deleteQueue(id);
    return scheduler.getQueues();
  });
  ipcMain.handle('dm:queue-start', (_, id) => {
    scheduler.startQueue(id);
    return scheduler.getQueues();
  });
  ipcMain.handle('dm:queue-stop', (_, id) => {
    scheduler.stopQueue(id);
    return scheduler.getQueues();
  });

  ipcMain.handle('dm:grabber-scan', async (_, { url, headers }) => {
    return scanPage(url, headers || {});
  });

  ipcMain.handle('dm:open-file', async (_, filePath) => {
    if (filePath && fs.existsSync(filePath)) {
      await shell.openPath(filePath);
      return true;
    }
    return false;
  });

  ipcMain.handle('dm:show-in-folder', (_, filePath) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return true;
    }
    return false;
  });

  ipcMain.handle('dm:open-path', async (_, dirPath) => {
    if (dirPath) {
      fs.mkdirSync(dirPath, { recursive: true });
      await shell.openPath(dirPath);
      return true;
    }
    return false;
  });

  ipcMain.handle('dm:choose-directory', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });
}

async function boot() {
  store = new Store(getDataDir());
  downloadManager = new DownloadManager(store);
  scheduler = new Scheduler({
    store,
    downloadManager,
    onOpenFile: (p) => shell.openPath(p),
    onExitApp: () => {
      isQuitting = true;
      app.quit();
    },
  });
  downloadManager.attachScheduler(scheduler);

  downloadManager.on('download-added', (item) => sendToRenderer('dm:download-added', item));
  downloadManager.on('download-updated', (item) => sendToRenderer('dm:download-updated', item));
  downloadManager.on('download-progress', (item) => sendToRenderer('dm:download-progress', item));
  downloadManager.on('download-removed', (id) => sendToRenderer('dm:download-removed', id));
  downloadManager.on('open-file-request', (p) => shell.openPath(p));

  bridgeServer = new BridgeServer({
    downloadManager,
    port: store.settings.bridgePort || 45821,
    onFocusApp: () => focusMainWindow(),
    onPromptDownload: (payload) => {
      focusMainWindow();
      sendToRenderer('dm:prompt-download', payload);
    },
  });

  await bridgeServer.start();
  scheduler.start();
  registerIpc();
  createWindow();
  createTray();

  if (isSmokeTest) {
    console.log(`SMOKE_OK port=${bridgeServer.port}`);
  }
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.streamdm.app');
}

const gotLock = isSmokeTest ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    focusMainWindow();
  });

  app.whenReady().then(boot).catch((err) => {
    console.error('StreamDM boot failed:', err);
    app.exit(1);
  });
}

app.on('before-quit', async () => {
  isQuitting = true;
  if (scheduler) scheduler.stop();
  if (downloadManager) downloadManager.shutdown();
  if (bridgeServer) await bridgeServer.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) {
    app.quit();
  }
});
