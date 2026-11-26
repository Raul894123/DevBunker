const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('devbunkerDesktop', {
  isDesktop: true,
  platform: process.platform,
  minimize: () => ipcRenderer.invoke('desktop:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('desktop:toggle-maximize'),
  closeToTray: () => ipcRenderer.invoke('desktop:close-to-tray'),
  quitApp: () => ipcRenderer.invoke('desktop:quit'),
  getState: () => ipcRenderer.invoke('desktop:get-state'),
  switchMode: (opts) => ipcRenderer.invoke('desktop:switch-mode', opts),
  setAutoStart: (enabled) => ipcRenderer.invoke('desktop:set-autostart', enabled),
  setLanguage: (lang) => ipcRenderer.invoke('desktop:set-language', lang),
  openDataDir: () => ipcRenderer.invoke('desktop:open-data-dir'),
  restartLocalServer: () => ipcRenderer.invoke('desktop:restart-local'),
  onWindowState: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, isMaximized) => callback(Boolean(isMaximized));
    ipcRenderer.on('desktop:window-state', listener);
    return () => ipcRenderer.removeListener('desktop:window-state', listener);
  },
});
