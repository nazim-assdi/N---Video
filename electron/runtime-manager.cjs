'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const { path7za } = require('7zip-bin');

const COMFY_RELEASE = 'v0.49.0';
const COMFY_ARCHIVE_URL = 'https://github.com/Comfy-Org/ComfyUI/releases/download/v0.49.0/ComfyUI_windows_portable_nvidia.7z';
const COMFY_ARCHIVE_SHA256 = 'e9b0c0ca2cb171082f814489e106e377aaa20034aa3a9acb3ffd32667e95405d';
const COMFY_ARCHIVE_BYTES = 1920000000;
const MODEL_URL = 'https://huggingface.co/Comfy-Org/stable-diffusion-1.5/resolve/main/v1-5-pruned-emaonly-fp16.safetensors';
const MODEL_SHA256 = 'e9476a13728cd75d8279f6ec8bad753a66a1957ca375a1464dc63b37db6e3916';
const MODEL_BYTES = 2130000000;
const MODEL_FILE = 'v1-5-pruned-emaonly-fp16.safetensors';
const PORTABLE_NAME = 'ComfyUI_windows_portable';
const PORTABLE_MARKER = 'kalanode-runtime.json';
const MIN_FREE_BYTES = 9 * 1024 * 1024 * 1024;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class RuntimeManager {
  constructor(userData, onState) {
    this.userData = userData;
    this.onState = onState;
    this.configPath = path.join(userData, 'desktop-runtime.json');
    this.config = this.readConfig();
    this.baseDirectory = this.config.installRoot || path.join(userData, 'AIEngine');
    this.portableRoot = null;
    this.endpointUrl = 'http://127.0.0.1:8188';
    this.port = 8188;
    this.managed = true;
    this.child = null;
    this.stopRequested = false;
    this.state = {
      phase: 'checking',
      progress: 0,
      message: 'Preparing KalaNode AI Engine...',
      ready: false,
      error: null,
      installRoot: this.baseDirectory,
      endpointUrl: this.endpointUrl,
      deviceMode: 'CPU',
    };
  }

  readConfig() {
    try {
      return JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
    } catch {
      return {};
    }
  }

  writeConfig() {
    fs.mkdirSync(this.userData, { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify({
      installRoot: this.baseDirectory,
      endpointUrl: this.endpointUrl,
      release: COMFY_RELEASE,
      model: MODEL_FILE,
    }, null, 2));
  }

  getState() {
    return { ...this.state, installRoot: this.baseDirectory, endpointUrl: this.endpointUrl };
  }

  setState(patch) {
    this.state = { ...this.state, ...patch, installRoot: this.baseDirectory, endpointUrl: this.endpointUrl };
    this.onState(this.getState());
  }

  setError(message) {
    this.setState({
      phase: 'error',
      progress: 0,
      ready: false,
      error: message,
      message,
    });
  }

  async setInstallRoot(folder) {
    if (this.child) throw new Error('Stop the running AI engine before changing its storage folder.');
    const selectedFolder = path.resolve(folder);
    this.baseDirectory = path.basename(selectedFolder).toLowerCase() === 'kalanodeaiengine'
      ? selectedFolder
      : path.join(selectedFolder, 'KalaNodeAIEngine');
    this.config.installRoot = this.baseDirectory;
    this.writeConfig();
    this.setState({
      phase: 'checking',
      progress: 0,
      ready: false,
      error: null,
      message: 'AI Engine will be installed in the selected folder.',
    });
  }

  async prepareEndpoint() {
    for (let candidate = 8188; candidate <= 8198; candidate += 1) {
      if (await this.isComfyReady(candidate)) {
        this.port = candidate;
        this.endpointUrl = 'http://127.0.0.1:' + candidate;
        this.managed = false;
        this.setState({
          phase: 'ready',
          progress: 100,
          ready: true,
          error: null,
          message: 'Using an existing ComfyUI server.',
        });
        this.writeConfig();
        return;
      }
      if (await this.isPortFree(candidate)) {
        this.port = candidate;
        this.endpointUrl = 'http://127.0.0.1:' + candidate;
        this.managed = true;
        this.writeConfig();
        this.setState({
          phase: 'checking',
          ready: false,
          message: 'Checking AI Engine files...',
          error: null,
        });
        return;
      }
    }
    throw new Error('All local AI engine ports 8188–8198 are busy. Close another local ComfyUI session and restart KalaNode.');
  }

  async isComfyReady(port) {
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/system_stats', {
        signal: AbortSignal.timeout(1200),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  isPortFree(port) {
    return new Promise((resolve) => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
    });
  }

  hasNvidiaGpu() {
    const result = spawnSync('nvidia-smi', ['-L'], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 3500,
    });
    return result.status === 0 && Boolean(result.stdout?.trim());
  }

  getPortableRoot() {
    const candidates = [
      this.baseDirectory,
      path.join(this.baseDirectory, PORTABLE_NAME),
    ];
    return candidates.find((candidate) =>
      fs.existsSync(path.join(candidate, 'python_embeded', 'python.exe')) &&
      fs.existsSync(path.join(candidate, 'ComfyUI', 'main.py'))
    ) || null;
  }

  getFreeBytes(folder) {
    let target = folder;
    while (!fs.existsSync(target)) {
      const parent = path.dirname(target);
      if (parent === target) break;
      target = parent;
    }
    try {
      const stats = fs.statfsSync(target);
      return Number(stats.bavail) * Number(stats.bsize);
    } catch {
      return 0;
    }
  }

  async installAndStart() {
    if (!this.managed) {
      this.setState({
        phase: 'ready',
        progress: 100,
        ready: true,
        error: null,
        message: 'ComfyUI is already running on this computer.',
      });
      return;
    }
    if (this.child) return;

    this.stopRequested = false;
    this.setState({
      phase: 'checking',
      progress: 0,
      ready: false,
      error: null,
      message: 'Checking available storage and AI files...',
    });

    try {
      if (process.platform !== 'win32' || process.arch !== 'x64') {
        throw new Error('The bundled AI runtime currently supports Windows 64-bit only.');
      }

      fs.mkdirSync(this.baseDirectory, { recursive: true });
      this.portableRoot = this.getPortableRoot();
      const modelPath = this.portableRoot
        ? path.join(this.portableRoot, 'ComfyUI', 'models', 'checkpoints', MODEL_FILE)
        : null;

      if (!this.portableRoot || !modelPath || !fs.existsSync(modelPath)) {
        const freeBytes = this.getFreeBytes(this.baseDirectory);
        const requiredBytes = this.portableRoot ? 2.5 * (1024 ** 3) : MIN_FREE_BYTES;
        if (freeBytes > 0 && freeBytes < requiredBytes) {
          const requiredGiB = Math.ceil(requiredBytes / (1024 ** 3));
          const freeGiB = (freeBytes / (1024 ** 3)).toFixed(1);
          throw new Error('KalaNode needs about ' + requiredGiB + ' GB of free space for this setup step. This drive has ' + freeGiB + ' GB free. Choose another drive using “Choose AI Storage”.');
        }
      }

      if (!this.portableRoot) {
        await this.downloadComfyRuntime();
      } else {
        this.setState({
          phase: 'checking',
          progress: 58,
          message: 'ComfyUI runtime is already installed. Checking the SD 1.5 model...',
        });
      }

      this.portableRoot = this.getPortableRoot();
      if (!this.portableRoot) {
        throw new Error('The ComfyUI archive was extracted, but its Python runtime was not found. Retry setup.');
      }

      const installedModel = path.join(this.portableRoot, 'ComfyUI', 'models', 'checkpoints', MODEL_FILE);
      if (!this.isFileSizeValid(installedModel, MODEL_BYTES * 0.98)) {
        await this.downloadModel(installedModel);
      } else {
        this.setState({
          phase: 'checking',
          progress: 92,
          message: 'Stable Diffusion 1.5 model is already installed.',
        });
      }

      fs.writeFileSync(path.join(this.baseDirectory, PORTABLE_MARKER), JSON.stringify({
        comfyRelease: COMFY_RELEASE,
        comfyArchiveSha256: COMFY_ARCHIVE_SHA256,
        modelFile: MODEL_FILE,
        modelSha256: MODEL_SHA256,
        installedAt: new Date().toISOString(),
      }, null, 2));

      this.writeConfig();
      await this.startComfyProcess();
    } catch (error) {
      if (!this.stopRequested) this.setError(error instanceof Error ? error.message : 'AI Engine setup failed.');
      throw error;
    }
  }

  isFileSizeValid(filePath, minimumBytes) {
    try {
      return fs.statSync(filePath).isFile() && fs.statSync(filePath).size >= minimumBytes;
    } catch {
      return false;
    }
  }

  async downloadComfyRuntime() {
    const archive = path.join(this.baseDirectory, 'ComfyUI_windows_portable_nvidia.7z');
    if (!this.isFileSizeValid(archive, COMFY_ARCHIVE_BYTES * 0.98)) {
      this.setState({
        phase: 'download-comfy',
        progress: 0,
        message: 'Downloading official ComfyUI runtime (about 1.9 GB)...',
      });
      await this.downloadAndVerify(
        COMFY_ARCHIVE_URL,
        archive,
        COMFY_ARCHIVE_SHA256,
        COMFY_ARCHIVE_BYTES,
        'download-comfy',
        'ComfyUI runtime'
      );
    } else {
      await this.verifyFileHash(archive, COMFY_ARCHIVE_SHA256, 'ComfyUI runtime');
    }

    this.setState({
      phase: 'extract-comfy',
      progress: 0,
      message: 'Extracting the ComfyUI runtime...',
    });
    await this.extractArchive(archive);
    fs.rmSync(archive, { force: true });
    this.portableRoot = this.getPortableRoot();
    if (!this.portableRoot) {
      throw new Error('ComfyUI portable files were not found after extraction.');
    }
  }

  async downloadModel(modelPath) {
    fs.mkdirSync(path.dirname(modelPath), { recursive: true });
    this.setState({
      phase: 'download-model',
      progress: 0,
      message: 'Downloading Stable Diffusion 1.5 model (about 2.1 GB)...',
    });
    await this.downloadAndVerify(
      MODEL_URL,
      modelPath,
      MODEL_SHA256,
      MODEL_BYTES,
      'download-model',
      'Stable Diffusion 1.5 model'
    );
  }

  async downloadAndVerify(url, destination, expectedHash, expectedBytes, phase, label) {
    const partial = destination + '.download';
    await this.downloadFile(url, partial, expectedBytes, phase, label);
    this.setState({
      phase,
      progress: 97,
      message: 'Verifying ' + label + ' integrity...',
    });
    await this.verifyFileHash(partial, expectedHash, label);
    fs.rmSync(destination, { force: true });
    fs.renameSync(partial, destination);
    this.setState({
      phase,
      progress: 100,
      message: label + ' download verified.',
    });
  }

  async downloadFile(url, destination, expectedBytes, phase, label) {
    let existing = 0;
    try {
      existing = fs.statSync(destination).size;
    } catch {
      existing = 0;
    }
    if (existing > expectedBytes * 1.02) {
      fs.rmSync(destination, { force: true });
      existing = 0;
    }

    const headers = existing > 0 ? { Range: 'bytes=' + existing + '-' } : {};
    const response = await fetch(url, { headers });
    if (existing > 0 && response.status !== 206) {
      fs.rmSync(destination, { force: true });
      existing = 0;
    }
    if (!response.ok && response.status !== 206) {
      throw new Error('Could not download ' + label + ' (HTTP ' + response.status + '). Check your internet connection and retry.');
    }
    if (!response.body) throw new Error('The download server returned an empty response for ' + label + '.');

    const received = Number(response.headers.get('content-length')) || expectedBytes - existing;
    const total = existing + received;
    const output = fs.createWriteStream(destination, { flags: existing > 0 ? 'a' : 'w' });
    let downloaded = existing;
    let lastSent = 0;
    const source = Readable.fromWeb(response.body);
    source.on('data', (chunk) => {
      downloaded += chunk.length;
      const now = Date.now();
      if (now - lastSent > 250) {
        lastSent = now;
        const percent = Math.min(96, Math.floor((downloaded / (total || expectedBytes)) * 96));
        const sizeGiB = (downloaded / (1024 ** 3)).toFixed(2);
        const totalGiB = (total / (1024 ** 3)).toFixed(2);
        this.setState({
          phase,
          progress: percent,
          message: 'Downloading ' + label + ' · ' + sizeGiB + ' / ' + totalGiB + ' GB',
        });
      }
    });
    await pipeline(source, output);
    const actual = fs.statSync(destination).size;
    if (actual < expectedBytes * 0.98) {
      throw new Error('The ' + label + ' download was incomplete (' + (actual / (1024 ** 3)).toFixed(2) + ' GB). Retry to resume it.');
    }
  }

  async verifyFileHash(filePath, expectedHash, label) {
    const hash = crypto.createHash('sha256');
    const input = fs.createReadStream(filePath);
    for await (const chunk of input) hash.update(chunk);
    const actual = hash.digest('hex');
    if (actual.toLowerCase() !== expectedHash.toLowerCase()) {
      fs.rmSync(filePath, { force: true });
      throw new Error(label + ' failed SHA-256 integrity verification. The damaged download was removed; retry setup.');
    }
  }

  async extractArchive(archive) {
    const unpackedBinary = path7za.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    const executable = fs.existsSync(unpackedBinary) ? unpackedBinary : path7za;
    if (!fs.existsSync(executable)) throw new Error('The embedded archive extractor is missing. Reinstall KalaNode.');

    await new Promise((resolve, reject) => {
      const child = spawn(executable, [
        'x',
        '-y',
        '-bsp1',
        '-bso0',
        archive,
        '-o' + this.baseDirectory,
      ], {
        cwd: this.baseDirectory,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let lastPercent = 0;
      const parseProgress = (chunk) => {
        const text = chunk.toString();
        const matches = [...text.matchAll(/(\d{1,3})%/g)];
        if (matches.length) {
          const value = Number(matches[matches.length - 1][1]);
          if (value >= 0 && value <= 100 && value !== lastPercent) {
            lastPercent = value;
            this.setState({
              phase: 'extract-comfy',
              progress: value,
              message: 'Extracting ComfyUI runtime · ' + value + '%',
            });
          }
        }
      };
      child.stdout.on('data', parseProgress);
      child.stderr.on('data', parseProgress);
      child.once('error', reject);
      child.once('exit', (code) => {
        if (code === 0) resolve();
        else reject(new Error('ComfyUI runtime extraction failed (7-Zip exit ' + code + '). Retry setup.'));
      });
    });
  }

  async startComfyProcess() {
    if (await this.isComfyReady(this.port)) {
      this.setState({
        phase: 'ready',
        progress: 100,
        ready: true,
        error: null,
        message: 'AI Engine is ready. ComfyUI and SD 1.5 are available.',
      });
      return;
    }

    const pythonPath = path.join(this.portableRoot, 'python_embeded', 'python.exe');
    const mainPath = path.join('ComfyUI', 'main.py');
    if (!fs.existsSync(pythonPath) || !fs.existsSync(path.join(this.portableRoot, mainPath))) {
      throw new Error('ComfyUI Python runtime is missing. Please reinstall the AI Engine.');
    }

    const useNvidia = this.hasNvidiaGpu();
    const args = ['-s', mainPath, '--windows-standalone-build', '--listen', '127.0.0.1', '--port', String(this.port)];
    if (!useNvidia) args.push('--cpu');

    const logDirectory = path.join(this.userData, 'logs');
    fs.mkdirSync(logDirectory, { recursive: true });
    const logFile = fs.createWriteStream(path.join(logDirectory, 'comfyui.log'), { flags: 'a' });
    this.setState({
      phase: 'starting',
      progress: 97,
      ready: false,
      error: null,
      deviceMode: useNvidia ? 'NVIDIA GPU' : 'CPU',
      message: useNvidia
        ? 'Starting ComfyUI with NVIDIA acceleration...'
        : 'Starting ComfyUI in CPU mode. Image generation will be slower.',
    });

    this.child = spawn(pythonPath, args, {
      cwd: this.portableRoot,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
      },
    });
    this.child.stdout.on('data', (chunk) => logFile.write(chunk));
    this.child.stderr.on('data', (chunk) => logFile.write(chunk));
    this.child.once('exit', (code, signal) => {
      logFile.end();
      this.child = null;
      if (!this.stopRequested && this.state.phase === 'ready') {
        this.setError('ComfyUI stopped unexpectedly (exit ' + code + ', signal ' + signal + '). Restart KalaNode to try again.');
      }
    });

    const deadline = Date.now() + 5 * 60 * 1000;
    while (Date.now() < deadline && !this.stopRequested) {
      if (await this.isComfyReady(this.port)) {
        this.setState({
          phase: 'ready',
          progress: 100,
          ready: true,
          error: null,
          message: useNvidia
            ? 'AI Engine is ready with NVIDIA acceleration.'
            : 'AI Engine is ready in CPU mode. Start with 512px for best stability.',
        });
        return;
      }
      if (!this.child) {
        throw new Error('ComfyUI closed before it was ready. Open the Help logs in the app for details.');
      }
      await delay(1500);
    }

    if (this.stopRequested) return;
    throw new Error('ComfyUI did not become ready within five minutes. Check free memory and the ComfyUI log, then retry.');
  }

  async waitUntilReady() {
    return this.isComfyReady(this.port);
  }

  stop() {
    this.stopRequested = true;
    if (this.child && !this.child.killed) {
      this.child.kill();
      this.child = null;
    }
  }
}

module.exports = { RuntimeManager };
