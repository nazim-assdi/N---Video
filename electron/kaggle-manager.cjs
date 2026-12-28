'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const JOB_TIMEOUT_MS = 11 * 60 * 60 * 1000;
const MIN_KAGGLE_CLI_VERSION = '2.2.6';

function isVersionAtLeast(actual, minimum) {
  const parse = (value) => String(value || '').split('.').map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(actual);
  const right = parse(minimum);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index] || 0;
    const b = right[index] || 0;
    if (a > b) return true;
    if (a < b) return false;
  }
  return true;
}

class KaggleManager {
  constructor(userData, getPythonRoot, onState) {
    this.userData = userData;
    this.getPythonRoot = getPythonRoot;
    this.onState = typeof onState === 'function' ? onState : () => undefined;
    this.packagesDirectory = path.join(userData, 'KaggleCLI', 'site-packages');
    this.activeChild = null;
    this.busy = false;
  }

  emit(phase, progress, message) {
    this.onState({ phase, progress, message, busy: this.busy });
  }

  getPythonPath() {
    const root = this.getPythonRoot ? this.getPythonRoot() : null;
    if (!root) {
      throw new Error('KalaNode AI Engine is still being prepared. Wait until the AI Engine is ready, then try Kaggle Cloud again.');
    }
    const python = path.join(root, 'python_embeded', 'python.exe');
    if (!fs.existsSync(python)) {
      throw new Error('The embedded Python runtime was not found. Open AI Render, let the AI Engine finish setup, and retry.');
    }
    return python;
  }

  runChild(executable, args, options = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(executable, args, {
        cwd: options.cwd,
        env: options.env || process.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.activeChild = child;
      let stdout = '';
      let stderr = '';
      let settled = false;
      let carry = '';
      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.activeChild === child) this.activeChild = null;
        if (error) reject(error);
        else resolve(result);
      };
      const handleLines = (chunk) => {
        carry += chunk.toString('utf8');
        const lines = carry.split(/\r?\n/);
        carry = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('KALANODE_EVENT:')) continue;
          try { this.onState({ ...JSON.parse(line.slice('KALANODE_EVENT:'.length)), busy: this.busy }); }
          catch { /* Ignore malformed progress events. */ }
        }
      };
      child.stdout.on('data', (chunk) => {
        stdout = (stdout + chunk.toString('utf8')).slice(-300000);
        handleLines(chunk);
      });
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-100000);
        handleLines(chunk);
      });
      child.once('error', (error) => finish(error));
      child.once('close', (code, signal) => {
        if (code === 0) finish(null, { stdout, stderr });
        else {
          const detail = (stderr || stdout).trim().slice(-5000);
          finish(new Error(detail || ('Kaggle helper stopped (exit ' + (code ?? signal ?? 'unknown') + ').')));
        }
      });
      const timer = setTimeout(() => {
        child.kill();
        finish(new Error('The Kaggle task exceeded its local wait limit. Check the Kaggle kernel page before starting another run.'));
      }, options.timeoutMs || 10 * 60 * 1000);
    });
  }

  prepareRunnerScripts() {
    const directory = path.join(this.userData, 'KaggleCLI', 'scripts');
    fs.mkdirSync(directory, { recursive: true });
    for (const name of ['kaggle-runner.py', 'kaggle-kernel.py']) {
      const source = path.join(__dirname, name);
      const destination = path.join(directory, name);
      if (!fs.existsSync(source)) throw new Error('The bundled Kaggle helper is missing: ' + name);
      fs.copyFileSync(source, destination);
    }
    return path.join(directory, 'kaggle-runner.py');
  }

  async ensureKaggleInstalled() {
    const python = this.getPythonPath();
    const packageMarker = path.join(this.packagesDirectory, 'kaggle', '__init__.py');
    const probeVersion = async () => {
      if (!fs.existsSync(packageMarker)) return '';
      try {
        const probe = await this.runChild(python, [
          '-c',
          'import sys; from importlib.metadata import distributions; p=sys.argv[1]; d=next((x for x in distributions(path=[p]) if (x.metadata.get("Name") or "").lower()=="kaggle"),None); print(d.version if d else "")',
          this.packagesDirectory,
        ], {
          timeoutMs: 45 * 1000,
          env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
        });
        return String(probe.stdout || '').trim().split(/\r?\n/).pop() || '';
      } catch {
        return '';
      }
    };

    const installedVersion = await probeVersion();
    if (isVersionAtLeast(installedVersion, MIN_KAGGLE_CLI_VERSION)) return python;

    this.emit('installing', 4, installedVersion
      ? 'Updating the Kaggle connector to a GPU-capable release...'
      : 'Preparing the current Kaggle connector inside KalaNode...');
    // This package folder is isolated from ComfyUI. Replace it completely so
    // stale Kaggle CLI modules cannot shadow the current accelerator API.
    fs.rmSync(this.packagesDirectory, { recursive: true, force: true });
    fs.mkdirSync(this.packagesDirectory, { recursive: true });
    const result = await this.runChild(python, [
      '-m', 'pip', 'install',
      '--disable-pip-version-check',
      '--no-warn-script-location',
      '--upgrade',
      '--upgrade-strategy', 'eager',
      '--target', this.packagesDirectory,
      'kaggle>=2.2.6',
    ], {
      timeoutMs: 8 * 60 * 1000,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    });
    if (!fs.existsSync(packageMarker)) {
      throw new Error('Kaggle connector installation did not complete. ' + (result.stderr || result.stdout).slice(-1800));
    }
    const updatedVersion = await probeVersion();
    if (!isVersionAtLeast(updatedVersion, MIN_KAGGLE_CLI_VERSION)) {
      throw new Error('KalaNode could not install a Kaggle CLI version with GPU accelerator support. Check your internet connection and retry.');
    }
    this.emit('ready', 6, 'Kaggle CLI ' + updatedVersion + ' is ready with GPU accelerator support.');
    return python;
  }

  validateCredentials(credentials) {
    if (!credentials || typeof credentials.username !== 'string' || typeof credentials.key !== 'string') {
      throw new Error('Import your Kaggle API credentials (kaggle.json) first.');
    }
    const username = credentials.username.trim();
    const key = credentials.key.trim();
    if (!/^[a-zA-Z0-9_-]{2,80}$/.test(username) || key.length < 8 || key.length > 512) {
      throw new Error('The Kaggle API credentials are invalid. Download a fresh kaggle.json from Kaggle Settings → API.');
    }
    return { username, key };
  }

  async withAuth(credentials, action, jobConfigPath) {
    const safe = this.validateCredentials(credentials);
    const python = await this.ensureKaggleInstalled();
    const authDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'kalanode-kaggle-auth-'));
    try {
      fs.writeFileSync(path.join(authDirectory, 'kaggle.json'), JSON.stringify(safe), { encoding: 'utf8', mode: 0o600 });
      const env = {
        ...process.env,
        KAGGLE_CONFIG_DIR: authDirectory,
        KALANODE_KAGGLE_PACKAGES: this.packagesDirectory,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
      };
      const runner = this.prepareRunnerScripts();
      const args = [runner, '--action', action];
      if (jobConfigPath) args.push('--job-config', jobConfigPath);
      return await this.runChild(python, args, {
        env,
        timeoutMs: action === 'generate' ? JOB_TIMEOUT_MS : 2 * 60 * 1000,
      });
    } finally {
      fs.rmSync(authDirectory, { recursive: true, force: true });
    }
  }

  parseResult(output) {
    const lines = String(output || '').split(/\r?\n/);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index].trim();
      if (line.startsWith('KALANODE_RESULT:')) {
        try { return JSON.parse(line.slice('KALANODE_RESULT:'.length)); }
        catch { throw new Error('Kaggle returned an unreadable result.'); }
      }
    }
    throw new Error('Kaggle finished without returning a result. Check the Kaggle kernel output.');
  }

  async connect(credentials) {
    this.validateCredentials(credentials);
    this.emit('connecting', 2, 'Checking your Kaggle account...');
    const result = await this.withAuth(credentials, 'check');
    const payload = this.parseResult(result.stdout);
    this.emit('connected', 100, 'Connected to Kaggle as ' + payload.username + '.');
    return { ok: true, username: payload.username };
  }

  async generate(credentials, options = {}) {
    if (this.busy) throw new Error('A Kaggle render is already running.');
    const safe = this.validateCredentials(credentials);
    const prompt = typeof options.prompt === 'string' ? options.prompt.trim() : '';
    if (!prompt || prompt.length > 1200) throw new Error('Enter a video prompt (up to 1,200 characters).');
    const mode = options.mode === 'image-to-video' ? 'image-to-video' : 'text-to-video';
    if (mode === 'image-to-video' && typeof options.sourceImageDataUrl !== 'string') {
      throw new Error('Choose a Gallery image for Image-to-Video.');
    }

    let sourceImageBase64 = '';
    let sourceImageMime = '';
    if (mode === 'image-to-video') {
      const match = options.sourceImageDataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) throw new Error('The selected image format is not supported. Use JPEG, PNG, or WebP.');
      sourceImageMime = match[1];
      sourceImageBase64 = match[2];
      if (Buffer.from(sourceImageBase64, 'base64').length > MAX_IMAGE_BYTES) {
        throw new Error('The selected image is too large. Choose an image under 8 MB.');
      }
    }

    const aspectRatio = options.aspectRatio === '9:16' ? '9:16' : '16:9';
    const width = aspectRatio === '9:16' ? 480 : 832;
    const height = aspectRatio === '9:16' ? 832 : 480;
    let frames = Number(options.frames) || 49;
    frames = Math.max(49, Math.min(97, Math.round(frames)));
    frames = Math.ceil((frames - 1) / 4) * 4 + 1;
    const seed = Math.max(0, Math.floor(Number(options.seed) || Math.floor(Math.random() * 2147483647)));
    const job = {
      prompt,
      negativePrompt: typeof options.negativePrompt === 'string' ? options.negativePrompt.slice(0, 800) : '',
      mode,
      aspectRatio,
      width,
      height,
      frames,
      seed,
      sourceImageBase64,
      sourceImageMime,
    };

    this.busy = true;
    let jobDirectory = null;
    try {
      jobDirectory = path.join(this.userData, 'KaggleJobs', 'job-' + Date.now());
      fs.mkdirSync(jobDirectory, { recursive: true });
      const jobConfigPath = path.join(jobDirectory, 'job.json');
      fs.writeFileSync(jobConfigPath, JSON.stringify(job), { encoding: 'utf8', mode: 0o600 });
      this.emit('preparing', 8, 'Preparing Wan 2.2 TI2V-5B job for Kaggle...');
      const result = await this.withAuth(safe, 'generate', jobConfigPath);
      const payload = this.parseResult(result.stdout);
      if (!payload.outputPath || !fs.existsSync(payload.outputPath)) {
        throw new Error('Kaggle reported success but the MP4 file was not downloaded.');
      }
      const stat = fs.statSync(payload.outputPath);
      if (!stat.size || stat.size > MAX_VIDEO_BYTES) {
        throw new Error('The generated MP4 is empty or larger than KalaNode Gallery’s 100 MB limit.');
      }
      this.emit('saving', 97, 'Video received. Adding it to your KalaNode Gallery...');
      const bytes = fs.readFileSync(payload.outputPath);
      try {
        const runnerOutputDirectory = path.dirname(payload.outputPath);
        if (path.basename(runnerOutputDirectory).startsWith('kalanode-kaggle-job-')) {
          fs.rmSync(runnerOutputDirectory, { recursive: true, force: true });
        }
      } catch { /* Best-effort cleanup of the temporary downloaded MP4. */ }
      return {
        dataUrl: 'data:video/mp4;base64,' + bytes.toString('base64'),
        filename: 'KalaNode-Wan22.mp4',
        width,
        height,
        aspectRatio,
        frames,
        seed,
        durationSec: frames / 24,
        kernelUrl: payload.kernelUrl || '',
      };
    } finally {
      this.busy = false;
      if (jobDirectory) fs.rmSync(jobDirectory, { recursive: true, force: true });
      this.emit('idle', 0, 'Ready for the next Kaggle render.');
    }
  }

  stop() {
    if (this.activeChild && !this.activeChild.killed) {
      this.activeChild.kill();
      this.activeChild = null;
    }
  }
}

module.exports = { KaggleManager, isVersionAtLeast };
