'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kalaNode', {
  saveMediaFile: (payload) => ipcRenderer.invoke('media:save-file', payload),
  getRuntimeState: () => ipcRenderer.invoke('runtime:get-state'),
  retryRuntimeSetup: () => ipcRenderer.invoke('runtime:retry'),
  chooseRuntimeFolder: () => ipcRenderer.invoke('runtime:choose-folder'),
  onRuntimeState: (callback) => {
    if (typeof callback !== 'function') return () => undefined;
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('runtime:state', listener);
    return () => ipcRenderer.removeListener('runtime:state', listener);
  },
});
