'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const JOB_TIMEOUT_MS = 11 * 60 * 60 * 1000;
const MAX_LORA_CLIPS = 12;
const MIN_LORA_CLIPS = 3;
const MAX_LORA_CLIP_BYTES = 25 * 1024 * 1024;
const MAX_LORA_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_LORA_FILE_BYTES = 512 * 1024 * 1024;
const MAX_LORA_PREVIEW_BYTES = 20 * 1024 * 1024;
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

function sanitizeLoraName(value) {
  const slug = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/g, '');
  if (slug.length < 3) throw new Error('LoRA name must contain at least 3 letters or numbers.');
  return slug;
}

function validateWanLoraOptions(options = {}) {
  const name = sanitizeLoraName(options.name);
  const triggerToken = String(options.triggerToken || '').trim();
  if (!/^[A-Za-z0-9_]{2,48}$/.test(triggerToken)) {
    throw new Error('Trigger token must be 2–48 letters, numbers or underscores.');
  }
  const previewPrompt = typeof options.previewPrompt === 'string' ? options.previewPrompt.trim() : '';
  if (previewPrompt.length < 8 || previewPrompt.length > 900) {
    throw new Error('Enter a preview prompt between 8 and 900 characters.');
  }
  const epochs = Number(options.epochs);
  if (![4, 6, 8].includes(epochs)) throw new Error('Choose 4, 6 or 8 training epochs.');
  const rank = Number(options.rank);
  if (![8, 16, 32].includes(rank)) throw new Error('Choose a LoRA rank of 8, 16 or 32.');
  if (!Array.isArray(options.clips) || options.clips.length < MIN_LORA_CLIPS || options.clips.length > MAX_LORA_CLIPS) {
    throw new Error('Choose 3–12 video clips for LoRA training.');
  }

  let totalBytes = 0;
  const clips = options.clips.map((clip, index) => {
    const dataUrl = typeof clip?.dataUrl === 'string' ? clip.dataUrl : '';
    const match = dataUrl.match(/^data:video\/(mp4|webm);base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) throw new Error('Clip ' + (index + 1) + ' is not a supported MP4 or WebM video.');
    const base64 = match[2];
    const estimatedBytes = Math.floor(base64.length * 3 / 4);
    if (!estimatedBytes || estimatedBytes > MAX_LORA_CLIP_BYTES) {
      throw new Error('Each training clip must be under 25 MB. Compress clip ' + (index + 1) + ' and retry.');
    }
    const bytes = Buffer.from(base64, 'base64');
    if (!bytes.length || bytes.length > MAX_LORA_CLIP_BYTES) {
      throw new Error('Clip ' + (index + 1) + ' is empty or exceeds the 25 MB limit.');
    }
    totalBytes += bytes.length;
    if (totalBytes > MAX_LORA_TOTAL_BYTES) {
      throw new Error('All training clips together must be under 100 MB. Remove or compress some clips.');
    }
    const caption = typeof clip.caption === 'string' ? clip.caption.trim() : '';
    if (caption.length < 4 || caption.length > 700) {
      throw new Error('Add a caption of 4–700 characters for clip ' + (index + 1) + '.');
    }
    const filename = 'clip-' + String(index + 1).padStart(2, '0') + (match[1].toLowerCase() === 'webm' ? '.webm' : '.mp4');
    return { filename, caption, bytes };
  });
  if (totalBytes > MAX_LORA_TOTAL_BYTES) {
    throw new Error('All training clips together must be under 100 MB. Remove or compress some clips.');
  }
  return { name, triggerToken, previewPrompt, epochs, rank, clips, totalBytes };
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
    for (const name of ['kaggle-runner.py', 'kaggle-kernel.py', 'kaggle-lora-kernel.py']) {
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
        timeoutMs: action === 'generate' || action === 'train-lora' ? JOB_TIMEOUT_MS : 2 * 60 * 1000,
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

  async trainWanLora(credentials, options = {}) {
    if (this.busy) throw new Error('A Kaggle render or LoRA training job is already running.');
    const safe = this.validateCredentials(credentials);
    const training = validateWanLoraOptions(options);
    this.busy = true;
    let jobDirectory = null;
    try {
      const suffix = Date.now().toString(36);
      const datasetSlug = 'kalanode-wan21-lora-' + suffix;
      const kernelSlug = 'kalanode-wan21-lora-' + suffix;
      jobDirectory = path.join(this.userData, 'KaggleJobs', 'wan21-lora-' + suffix);
      const clipsDirectory = path.join(jobDirectory, 'clips');
      fs.mkdirSync(clipsDirectory, { recursive: true });
      training.clips.forEach((clip) => {
        fs.writeFileSync(path.join(clipsDirectory, clip.filename), clip.bytes, { mode: 0o600 });
        fs.writeFileSync(path.join(clipsDirectory, path.parse(clip.filename).name + '.txt'), clip.caption, { encoding: 'utf8', mode: 0o600 });
      });
      const job = {
        datasetSlug,
        kernelSlug,
        name: training.name,
        triggerToken: training.triggerToken,
        previewPrompt: training.previewPrompt,
        epochs: training.epochs,
        rank: training.rank,
        clipCount: training.clips.length,
      };
      const jobConfigPath = path.join(jobDirectory, 'job.json');
      fs.writeFileSync(jobConfigPath, JSON.stringify(job), { encoding: 'utf8', mode: 0o600 });
      this.emit('preparing', 5, 'Preparing a private Kaggle dataset with your video clips...');
      const result = await this.withAuth(safe, 'train-lora', jobConfigPath);
      const payload = this.parseResult(result.stdout);
      if (!payload.loraPath || !fs.existsSync(payload.loraPath)) {
        throw new Error('Kaggle finished without returning a Wan 2.1 LoRA file.');
      }
      const loraStat = fs.statSync(payload.loraPath);
      if (!loraStat.size || loraStat.size > MAX_LORA_FILE_BYTES || !payload.loraPath.toLowerCase().endsWith('.safetensors')) {
        throw new Error('The trained LoRA file is empty, invalid or larger than the 512 MB limit.');
      }
      const loraDirectory = path.join(this.userData, 'KaggleLoRAs');
      fs.mkdirSync(loraDirectory, { recursive: true });
      const loraFileName = training.name + '-' + suffix + '.safetensors';
      const loraDestination = path.join(loraDirectory, loraFileName);
      fs.copyFileSync(payload.loraPath, loraDestination);
      const metadata = {
        name: training.name,
        baseModel: 'Wan 2.1 T2V 1.3B',
        triggerToken: training.triggerToken,
        rank: training.rank,
        epochs: training.epochs,
        clipCount: training.clips.length,
        trainedAt: new Date().toISOString(),
        kaggleDataset: payload.datasetId || '',
        kernelUrl: payload.kernelUrl || '',
      };
      fs.writeFileSync(path.join(loraDirectory, training.name + '-' + suffix + '.json'), JSON.stringify(metadata, null, 2), { encoding: 'utf8', mode: 0o600 });

      let previewDataUrl = '';
      if (payload.previewPath && fs.existsSync(payload.previewPath)) {
        const previewStat = fs.statSync(payload.previewPath);
        if (previewStat.size > 0 && previewStat.size <= MAX_LORA_PREVIEW_BYTES) {
          previewDataUrl = 'data:video/mp4;base64,' + fs.readFileSync(payload.previewPath).toString('base64');
        } else {
          this.emit('saving', 96, 'LoRA saved. Preview video exceeded the Gallery preview size limit.');
        }
      }
      this.emit('saving', 98, 'Wan 2.1 LoRA saved to KalaNode local storage.');
      return {
        ok: true,
        loraFileName,
        loraPath: loraDestination,
        previewDataUrl,
        kernelUrl: payload.kernelUrl || '',
        datasetId: payload.datasetId || '',
        triggerToken: training.triggerToken,
        rank: training.rank,
        epochs: training.epochs,
      };
    } finally {
      this.busy = false;
      if (jobDirectory) fs.rmSync(jobDirectory, { recursive: true, force: true });
      this.emit('idle', 0, 'Ready for the next Kaggle job.');
    }
  }

  stop() {
    if (this.activeChild && !this.activeChild.killed) {
      this.activeChild.kill();
      this.activeChild = null;
    }
  }
}

module.exports = { KaggleManager, isVersionAtLeast, sanitizeLoraName, validateWanLoraOptions };
