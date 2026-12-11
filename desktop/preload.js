const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('streamdm', {
  getState: () => ipcRenderer.invoke('dm:get-state'),
  probeMedia: (url, headers) => ipcRenderer.invoke('dm:probe', { url, headers }),
  addDownload: (payload) => ipcRenderer.invoke('dm:add-download', payload),
  startDownload: (id) => ipcRenderer.invoke('dm:start-download', id),
  pauseDownload: (id) => ipcRenderer.invoke('dm:pause-download', id),
  pauseAll: () => ipcRenderer.invoke('dm:pause-all'),
  deleteDownload: (id, deleteFile = false) => ipcRenderer.invoke('dm:delete-download', { id, deleteFile }),
  deleteCompleted: () => ipcRenderer.invoke('dm:delete-completed'),
  setItemSpeedLimit: (id, kbps) => ipcRenderer.invoke('dm:set-item-limit', { id, kbps }),
  updateDownload: (id, patch) => ipcRenderer.invoke('dm:update-download', { id, patch }),
  updateSettings: (patch) => ipcRenderer.invoke('dm:update-settings', patch),

  getQueues: () => ipcRenderer.invoke('dm:queues-get'),
  createQueue: (name) => ipcRenderer.invoke('dm:queue-create', name),
  updateQueue: (id, patch) => ipcRenderer.invoke('dm:queue-update', { id, patch }),
  deleteQueue: (id) => ipcRenderer.invoke('dm:queue-delete', id),
  startQueue: (id) => ipcRenderer.invoke('dm:queue-start', id),
  stopQueue: (id) => ipcRenderer.invoke('dm:stopQueue' in ipcRenderer ? 'dm:queue-stop' : 'dm:queue-stop', id),

  scanPage: (url, headers) => ipcRenderer.invoke('dm:grabber-scan', { url, headers }),
  openFile: (filePath) => ipcRenderer.invoke('dm:open-file', filePath),
  showInFolder: (filePath) => ipcRenderer.invoke('dm:show-in-folder', filePath),
  openPath: (dirPath) => ipcRenderer.invoke('dm:open-path', dirPath),
  chooseDirectory: () => ipcRenderer.invoke('dm:choose-directory'),

  onDownloadAdded: (cb) => ipcRenderer.on('dm:download-added', (_, data) => cb(data)),
  onDownloadUpdated: (cb) => ipcRenderer.on('dm:download-updated', (_, data) => cb(data)),
  onDownloadProgress: (cb) => ipcRenderer.on('dm:download-progress', (_, data) => cb(data)),
  onDownloadRemoved: (cb) => ipcRenderer.on('dm:download-removed', (_, id) => cb(id)),
  onPromptDownload: (cb) => ipcRenderer.on('dm:prompt-download', (_, data) => cb(data)),
});
