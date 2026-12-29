'use strict';

const { app, BrowserWindow, dialog, ipcMain, shell, safeStorage, session } = require('electron');
const express = require('express');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { createApiApp } = require('../release/server.cjs');
const { RuntimeManager } = require('./runtime-manager.cjs');
const { KaggleManager } = require('./kaggle-manager.cjs');

const APP_ID = 'com.ntech.kalanode';
let mainWindow = null;
let webServer = null;
let runtimeManager = null;
let kaggleManager = null;
let isQuitting = false;

app.setAppUserModelId(APP_ID);
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const hasSingleInstance = app.requestSingleInstanceLock();
if (!hasSingleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function sendRuntimeState(state) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('runtime:state', state);
  }
}

function sendKaggleState(state) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('kaggle:state', state);
  }
}

function registerIpc() {
  const secretVaultPath = path.join(app.getPath('userData'), 'secure-vault.json');
  const readSecretVault = () => {
    try { return JSON.parse(fs.readFileSync(secretVaultPath, 'utf8')); }
    catch { return {}; }
  };
  const allowedSecretKey = (key) => key === 'wanRemoteToken' || key === 'kaggleCredentials';

  ipcMain.handle('security:get-secret', (_event, key) => {
    if (!allowedSecretKey(key)) return { error: 'Unsupported secure setting.' };
    if (!safeStorage.isEncryptionAvailable()) return { error: 'Windows secure storage is not available on this PC.' };
    try {
      const encrypted = readSecretVault()[key];
      if (!encrypted) return { value: '' };
      return { value: safeStorage.decryptString(Buffer.from(encrypted, 'base64')) };
    } catch {
      return { error: 'The saved Remote GPU token could not be decrypted.' };
    }
  });

  ipcMain.handle('security:set-secret', (_event, key, value) => {
    if (!allowedSecretKey(key)) return { ok: false, error: 'Unsupported secure setting.' };
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'Windows secure storage is not available on this PC.' };
    if (typeof value !== 'string' || value.length > 8192) return { ok: false, error: 'The secure setting is invalid or too long.' };
    try {
      const vault = readSecretVault();
      if (value) vault[key] = safeStorage.encryptString(value).toString('base64');
      else delete vault[key];
      fs.mkdirSync(path.dirname(secretVaultPath), { recursive: true });
      fs.writeFileSync(secretVaultPath, JSON.stringify(vault, null, 2), { mode: 0o600 });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Could not save the secure setting.' };
    }
  });

  ipcMain.handle('security:delete-secret', (_event, key) => {
    if (!allowedSecretKey(key)) return { ok: false, error: 'Unsupported secure setting.' };
    try {
      const vault = readSecretVault();
      delete vault[key];
      fs.writeFileSync(secretVaultPath, JSON.stringify(vault, null, 2), { mode: 0o600 });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Could not remove the secure setting.' };
    }
  });
  const readKaggleCredentials = () => {
    const encrypted = readSecretVault().kaggleCredentials;
    if (!encrypted) return null;
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is not available on this PC.');
    let parsed;
    try {
      parsed = JSON.parse(safeStorage.decryptString(Buffer.from(encrypted, 'base64')));
    } catch {
      throw new Error('The saved Kaggle credentials could not be read. Import kaggle.json again.');
    }
    if (!parsed || typeof parsed.username !== 'string' || typeof parsed.key !== 'string') {
      throw new Error('The saved Kaggle credentials are missing. Import a valid kaggle.json file.');
    }
    const username = parsed.username.trim();
    const key = parsed.key.trim();
    if (!/^[a-zA-Z0-9_-]{2,80}$/.test(username) || key.length < 8 || key.length > 512) {
      throw new Error('The saved Kaggle credentials are incomplete or invalid. Import a valid kaggle.json file again.');
    }
    return { username, key };
  };

  ipcMain.handle('kaggle:get-state', () => {
    try {
      const credentials = readKaggleCredentials();
      return { configured: Boolean(credentials), username: credentials?.username || '' };
    } catch (error) {
      return { configured: false, username: '', error: error instanceof Error ? error.message : 'Could not read Kaggle credentials.' };
    }
  });

  ipcMain.handle('kaggle:connect', async () => {
    try {
      if (!kaggleManager) throw new Error('Kaggle connector is not ready.');
      const credentials = readKaggleCredentials();
      if (!credentials) throw new Error('Import your Kaggle API credentials (kaggle.json) first.');
      return await kaggleManager.connect(credentials);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not connect to Kaggle.';
      sendKaggleState({ phase: 'error', progress: 0, message, busy: false });
      throw new Error(message);
    }
  });

  ipcMain.handle('kaggle:generate', async (_event, payload = {}) => {
    try {
      if (!kaggleManager) throw new Error('Kaggle connector is not ready.');
      const credentials = readKaggleCredentials();
      if (!credentials) throw new Error('Import your Kaggle API credentials (kaggle.json) first.');
      return await kaggleManager.generate(credentials, payload);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Kaggle video generation failed.';
      sendKaggleState({ phase: 'error', progress: 0, message, busy: false });
      throw new Error(message);
    }
  });

  ipcMain.handle('kaggle:train-wan-lora', async (_event, payload = {}) => {
    try {
      if (!kaggleManager) throw new Error('Kaggle connector is not ready.');
      const credentials = readKaggleCredentials();
      if (!credentials) throw new Error('Import your Kaggle API credentials (kaggle.json) in Kaggle Cloud first.');
      return await kaggleManager.trainWanLora(credentials, payload);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Wan 2.1 LoRA training failed.';
      sendKaggleState({ phase: 'error', progress: 0, message, busy: false });
      throw new Error(message);
    }
  });

  ipcMain.handle('kaggle:open-lora-folder', async () => {
    try {
      const folder = path.join(app.getPath('userData'), 'KaggleLoRAs');
      fs.mkdirSync(folder, { recursive: true });
      const error = await shell.openPath(folder);
      if (error) throw new Error(error);
      return { ok: true, path: folder };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Could not open the LoRA folder.' };
    }
  });

  ipcMain.handle('media:save-file', async (_event, payload = {}) => {
    try {
      const mimeType = String(payload.mimeType || '').split(';')[0].trim().toLowerCase();
      const extensions = {
        'image/png': '.png',
        'image/jpeg': '.jpg',
        'image/webp': '.webp',
        'video/webm': '.webm',
        'video/mp4': '.mp4',
      };
      const extension = extensions[mimeType];
      if (!extension) return { canceled: false, error: 'This image or video format is not supported for download.' };

      const raw = payload.bytes;
      let bytes;
      if (raw instanceof ArrayBuffer) bytes = Buffer.from(raw);
      else if (ArrayBuffer.isView(raw)) bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
      else return { canceled: false, error: 'The rendered file data was not received correctly.' };
      if (!bytes.length || bytes.length > 512 * 1024 * 1024) {
        return { canceled: false, error: 'The rendered file is empty or larger than the 512 MB download limit.' };
      }

      const requested = path.basename(String(payload.fileName || 'kalanode-media'));
      const baseName = path.parse(requested).name
        .replace(/[^a-zA-Z0-9 _.-]/g, '_')
        .replace(/[. ]+$/g, '')
        .slice(0, 100) || 'kalanode-media';
      const downloadDirectory = path.join(app.getPath('downloads'), 'KalaNode');
      fs.mkdirSync(downloadDirectory, { recursive: true });

      let savedPath = path.join(downloadDirectory, baseName + extension);
      let suffix = 1;
      while (fs.existsSync(savedPath)) {
        savedPath = path.join(downloadDirectory, baseName + '-' + suffix + extension);
        suffix += 1;
      }
      await fs.promises.writeFile(savedPath, bytes, { flag: 'wx' });
      await shell.openPath(downloadDirectory);
      return { canceled: false, savedPath, folderPath: downloadDirectory };
    } catch (error) {
      return { canceled: false, error: error instanceof Error ? error.message : 'Could not save the rendered media.' };
    }
  });

  ipcMain.handle('runtime:get-state', () => runtimeManager?.getState() ?? {
    phase: 'checking',
    progress: 0,
    message: 'Preparing the AI engine...',
    ready: false,
  });

  ipcMain.handle('runtime:retry', async () => {
    if (!runtimeManager) return { ok: false, error: 'Runtime manager is unavailable.' };
    runtimeManager.installAndStart().catch(() => undefined);
    return { ok: true };
  });

  ipcMain.handle('runtime:choose-folder', async () => {
    if (!mainWindow) return { canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose AI Engine Storage Folder',
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Use This Folder',
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    try {
      await runtimeManager.setInstallRoot(result.filePaths[0]);
      runtimeManager.installAndStart().catch(() => undefined);
      return { canceled: false, path: result.filePaths[0] };
    } catch (error) {
      return { canceled: false, error: error instanceof Error ? error.message : 'Could not use this folder.' };
    }
  });
}

function createMainWindow(startUrl) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 960,
    minHeight: 680,
    show: false,
    backgroundColor: '#0F1115',
    autoHideMenuBar: true,
    title: 'KalaNode Studio',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(startUrl)) event.preventDefault();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.loadURL(startUrl);
}

async function startDesktopApp() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    dialog.showErrorBox('Unsupported Windows build', 'This installer currently supports 64-bit Windows only.');
    app.quit();
    return;
  }

  // Electron keeps the same loopback origin between app releases. Clear only
  // service-worker state and CacheStorage before loading the packaged UI so an
  // older PWA bundle cannot hide newer navigation or features. IndexedDB (Gallery,
  // workflows and settings) is deliberately preserved.
  try {
    await session.defaultSession.clearStorageData({
      storages: ['serviceworkers', 'cachestorage'],
    });
    await session.defaultSession.clearCache();
  } catch (error) {
    console.warn('Could not clear stale desktop web caches:', error);
  }

  const userData = app.getPath('userData');
  runtimeManager = new RuntimeManager(userData, sendRuntimeState);
  kaggleManager = new KaggleManager(userData, () => runtimeManager?.getPortableRoot(), sendKaggleState);
  await runtimeManager.prepareEndpoint();

  process.env.KALANODE_DESKTOP_APP = '1';
  process.env.KALANODE_COMFYUI_ENDPOINT = runtimeManager.endpointUrl;
  process.env.KALANODE_MANAGED_COMFYUI = runtimeManager.managed ? '1' : '0';
  process.env.NODE_ENV = 'production';

  const apiApp = createApiApp();
  const distDirectory = path.join(app.getAppPath(), 'dist');
  apiApp.use(express.static(distDirectory));
  apiApp.get('*', (_req, res) => {
    res.sendFile(path.join(distDirectory, 'index.html'), (error) => {
      if (error && !res.headersSent) res.status(404).send('KalaNode app files are missing. Reinstall the application.');
    });
  });

  webServer = http.createServer(apiApp);

  // Keep a stable per-user loopback port so IndexedDB, Gallery assets,
  // workflows and settings retain the same origin across restarts.
  const portConfigPath = path.join(userData, 'desktop-server.json');
  let savedPort = null;
  try {
    const stored = JSON.parse(fs.readFileSync(portConfigPath, 'utf8'));
    if (Number.isInteger(stored.port) && stored.port >= 30000 && stored.port <= 60000) {
      savedPort = stored.port;
    }
  } catch {
    // First desktop launch: choose and persist a stable port below.
  }

  const candidates = savedPort ? [savedPort] : Array.from({ length: 21 }, (_, index) => 37651 + index);
  let selectedPort = null;
  let lastListenError = null;

  for (const port of candidates) {
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          webServer.removeListener('listening', onListening);
          reject(error);
        };
        const onListening = () => {
          webServer.removeListener('error', onError);
          resolve();
        };
        webServer.once('error', onError);
        webServer.once('listening', onListening);
        webServer.listen(port, '127.0.0.1');
      });
      selectedPort = port;
      break;
    } catch (error) {
      lastListenError = error;
      if (savedPort || error.code !== 'EADDRINUSE') break;
    }
  }

  if (!selectedPort) {
    const detail = lastListenError?.code === 'EADDRINUSE'
      ? 'KalaNode’s saved private app port is being used by another program. Close that program and restart KalaNode to keep your Gallery and settings.'
      : 'Could not start the private KalaNode app server: ' + (lastListenError?.message || 'unknown server error');
    throw new Error(detail);
  }

  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(portConfigPath, JSON.stringify({ port: selectedPort }, null, 2));
  const startUrl = 'http://127.0.0.1:' + selectedPort;

  registerIpc();
  createMainWindow(startUrl);

  runtimeManager.installAndStart().catch((error) => {
    runtimeManager.setError(error instanceof Error ? error.message : 'AI engine setup failed.');
  });
}

if (hasSingleInstance) {
  app.whenReady().then(() => {
    startDesktopApp().catch((error) => {
      dialog.showErrorBox('KalaNode could not start', error instanceof Error ? error.message : String(error));
      app.quit();
    });
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  kaggleManager?.stop();
  runtimeManager?.stop();
  if (webServer) webServer.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && webServer) {
    const address = webServer.address();
    if (webServer.listening) {
      const configPath = path.join(app.getPath('userData'), 'desktop-server.json');
      try {
        const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        if (Number.isInteger(config.port)) createMainWindow('http://127.0.0.1:' + config.port);
      } catch {
        // The server remains running; the next launch will recreate the app window.
      }
    }
  }
});

process.on('uncaughtException', (error) => {
  if (!isQuitting) {
    runtimeManager?.setError('Desktop app error: ' + error.message);
  }
});
