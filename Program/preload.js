const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vault', {
  load: () => ipcRenderer.invoke('data:load'),
  save: chars => ipcRenderer.invoke('data:save', chars),
  saveImage: (id, src) => ipcRenderer.invoke('data:save-image', id, src),
  copyImage: src => ipcRenderer.invoke('data:copy-image', src),
  openDataFolder: () => ipcRenderer.invoke('data:open-folder'),
  importMarkdown: () => ipcRenderer.invoke('data:import-markdown'),
  onBeforeClose: handler => ipcRenderer.on('app:before-close', () => handler()),
  flushed: () => ipcRenderer.send('app:flushed')
});
