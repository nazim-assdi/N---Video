'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kalaNode', {
  saveMediaFile: (payload) => ipcRenderer.invoke('media:save-file', payload),
  getSecret: (key) => ipcRenderer.invoke('security:get-secret', key),
  setSecret: (key, value) => ipcRenderer.invoke('security:set-secret', key, value),
  deleteSecret: (key) => ipcRenderer.invoke('security:delete-secret', key),
  getRuntimeState: () => ipcRenderer.invoke('runtime:get-state'),
  retryRuntimeSetup: () => ipcRenderer.invoke('runtime:retry'),
  chooseRuntimeFolder: () => ipcRenderer.invoke('runtime:choose-folder'),
  kaggleGetState: () => ipcRenderer.invoke('kaggle:get-state'),
  kaggleConnect: () => ipcRenderer.invoke('kaggle:connect'),
  kaggleGenerate: (payload) => ipcRenderer.invoke('kaggle:generate', payload),
  kaggleTrainWanLora: (payload) => ipcRenderer.invoke('kaggle:train-wan-lora', payload),
  kaggleOpenLoraFolder: () => ipcRenderer.invoke('kaggle:open-lora-folder'),
  onKaggleState: (callback) => {
    if (typeof callback !== 'function') return () => undefined;
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('kaggle:state', listener);
    return () => ipcRenderer.removeListener('kaggle:state', listener);
  },
  onRuntimeState: (callback) => {
    if (typeof callback !== 'function') return () => undefined;
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('runtime:state', listener);
    return () => ipcRenderer.removeListener('runtime:state', listener);
  },
});
