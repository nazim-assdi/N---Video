import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { Router, type Request, type Response } from 'express';
import { buildComfyImageWorkflow } from '../src/utils/comfyWorkflow';

interface ActiveComfyJob {
  endpointUrl: string;
  createdAt: number;
  result?: Array<{ dataUrl: string; filename: string }>;
}

const jobs = new Map<string, ActiveComfyJob>();
const MAX_REFERENCE_BYTES = 12 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 30 * 1024 * 1024;

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function isAllowedHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) return true;

  const ipVersion = isIP(host);
  if (ipVersion === 4) return isPrivateIpv4(host);
  if (ipVersion === 6) {
    return host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('::ffff:127.');
  }

  const explicitlyAllowed = (process.env.COMFYUI_ALLOWED_HOSTS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  return explicitlyAllowed.includes(host);
}

function resolveEndpoint(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('Enter the ComfyUI server address in Model Hub.');
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('The ComfyUI address is not a valid URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('ComfyUI address must use HTTP or HTTPS.');
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('Use the ComfyUI base address only, for example http://127.0.0.1:8188.');
  }
  if (!isAllowedHost(url.hostname)) {
    throw new Error('For security, ComfyUI must be on localhost or a private LAN IP. To allow a trusted remote host, add its exact hostname to COMFYUI_ALLOWED_HOSTS in .env.');
  }
  return url.origin.replace(/\/$/, '');
}

async function requestComfy(endpoint: string, route: string, init: RequestInit = {}, timeoutMs = 15000): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(new URL(route, endpoint + '/'), { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('ComfyUI request timed out. Check that the server is running and responsive.');
    }
    throw new Error(error instanceof Error ? error.message : 'Could not reach the ComfyUI server.');
  } finally {
    clearTimeout(timer);
  }
}

async function responseJson(response: globalThis.Response): Promise<Record<string, unknown>> {
  const raw = await response.text();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { error: raw.slice(0, 1200) };
  }
}

function stringChoices(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function readNodeChoices(info: Record<string, unknown>, nodeName: string, inputName: string): string[] {
  const node = info[nodeName] as { input?: { required?: Record<string, unknown[]> } } | undefined;
  const field = node?.input?.required?.[inputName];
  return Array.isArray(field) ? stringChoices(field[0]) : [];
}

async function getCheckpoints(endpoint: string): Promise<string[]> {
  try {
    const response = await requestComfy(endpoint, '/models/checkpoints');
    if (response.ok) {
      const payload = await response.json() as unknown;
      if (Array.isArray(payload)) {
        return payload.map((item) => typeof item === 'string' ? item : String((item as { name?: string; filename?: string }).name || (item as { filename?: string }).filename || '')).filter(Boolean);
      }
      const list = (payload as { models?: unknown; checkpoints?: unknown }).models ?? (payload as { checkpoints?: unknown }).checkpoints;
      if (Array.isArray(list)) return list.map((item) => typeof item === 'string' ? item : String((item as { name?: string; filename?: string }).name || (item as { filename?: string }).filename || '')).filter(Boolean);
    }
  } catch {
    // Older ComfyUI builds may not expose the models folder route.
  }

  try {
    const response = await requestComfy(endpoint, '/object_info/CheckpointLoaderSimple');
    if (!response.ok) return [];
    const info = await response.json() as Record<string, unknown>;
    return readNodeChoices(info, 'CheckpointLoaderSimple', 'ckpt_name');
  } catch {
    return [];
  }
}

function findPrompt(items: unknown, promptId: string): number {
  if (!Array.isArray(items)) return -1;
  return items.findIndex((entry) => {
    if (Array.isArray(entry)) return entry[1] === promptId;
    return Boolean(entry && typeof entry === 'object' && (entry as { prompt_id?: string }).prompt_id === promptId);
  });
}

function errorFromHistory(item: Record<string, unknown>): string | null {
  const status = item.status as { status_str?: string; messages?: unknown[] } | undefined;
  if (status?.status_str === 'error') {
    const messages = Array.isArray(status.messages) ? status.messages : [];
    for (const message of messages) {
      if (Array.isArray(message) && message[0] === 'execution_error' && message[1] && typeof message[1] === 'object') {
        const detail = (message[1] as { exception_message?: string }).exception_message;
        if (detail) return detail;
      }
    }
    return 'ComfyUI reported an execution error. Open its console for the full node error.';
  }
  return null;
}

function cleanOldJobs(): void {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, job] of jobs) {
    if (job.createdAt < cutoff) jobs.delete(id);
  }
}

const router = Router();

router.post('/status', async (req: Request, res: Response) => {
  try {
    const endpoint = resolveEndpoint(req.body?.endpointUrl);
    const response = await requestComfy(endpoint, '/system_stats');
    if (!response.ok) {
      res.status(502).json({ error: 'ComfyUI is reachable but /system_stats returned HTTP ' + response.status + '.' });
      return;
    }
    const systemStats = await response.json() as ComfyStatusPayload;
    const checkpoints = await getCheckpoints(endpoint);

    let samplers: string[] = [];
    let schedulers: string[] = [];
    try {
      const samplerResponse = await requestComfy(endpoint, '/object_info/KSampler');
      if (samplerResponse.ok) {
        const info = await samplerResponse.json() as Record<string, unknown>;
        samplers = readNodeChoices(info, 'KSampler', 'sampler_name');
        schedulers = readNodeChoices(info, 'KSampler', 'scheduler');
      }
    } catch {
      // Keep safe common defaults when node metadata is unavailable.
    }

    res.json({ connected: true, systemStats, checkpoints, samplers, schedulers });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'ComfyUI connection failed.' });
  }
});

interface ComfyStatusPayload {
  system?: { comfyui_version?: string; python_version?: string; os?: string };
  devices?: Array<{ name?: string; type?: string; vram_total?: number; vram_free?: number }>;
  [key: string]: unknown;
}

router.post('/generate', async (req: Request, res: Response) => {
  try {
    const endpoint = resolveEndpoint(req.body?.endpointUrl);
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const negativePrompt = typeof req.body?.negativePrompt === 'string' ? req.body.negativePrompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'Enter a positive prompt before generating.' });
      return;
    }
    if (prompt.length > 5000 || negativePrompt.length > 5000) {
      res.status(400).json({ error: 'Prompt fields must be 5,000 characters or fewer.' });
      return;
    }

    const checkpoints = await getCheckpoints(endpoint);
    const checkpoint = typeof req.body?.checkpoint === 'string' ? req.body.checkpoint.trim() : '';
    if (!checkpoint) {
      res.status(400).json({ error: 'No checkpoint selected. Put an SD 1.5 or SDXL checkpoint in ComfyUI/models/checkpoints and refresh the model list.' });
      return;
    }
    if (checkpoints.length > 0 && !checkpoints.includes(checkpoint)) {
      res.status(400).json({ error: 'The selected checkpoint is no longer available. Refresh the model list and choose an installed checkpoint.' });
      return;
    }

    const width = Number(req.body?.width) || 1024;
    const height = Number(req.body?.height) || 1024;
    const steps = Number(req.body?.steps) || 28;
    const cfg = Number(req.body?.cfg) || 6.5;
    const seed = Number(req.body?.seed) || 1;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 256 || height < 256 || width > 2048 || height > 2048) {
      res.status(400).json({ error: 'Image width and height must be between 256 and 2048 pixels.' });
      return;
    }
    if (!Number.isFinite(steps) || steps < 1 || steps > 80 || !Number.isFinite(cfg) || cfg < 1 || cfg > 30 || !Number.isSafeInteger(seed) || seed < 0) {
      res.status(400).json({ error: 'Steps, CFG, or seed is outside the supported range.' });
      return;
    }

    let uploadedImageName: string | undefined;
    const sourceData = req.body?.sourceImageDataUrl;
    if (typeof sourceData === 'string' && sourceData.trim()) {
      const match = sourceData.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/);
      if (!match) {
        res.status(400).json({ error: 'Reference image must be a PNG, JPEG, or WebP data URL.' });
        return;
      }
      const mimeType = match[1];
      const imageBuffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
      if (imageBuffer.byteLength > MAX_REFERENCE_BYTES) {
        res.status(413).json({ error: 'Reference image is larger than 12 MB. Resize it and try again.' });
        return;
      }
      const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
      const form = new FormData();
      const uploadBytes = new Uint8Array(imageBuffer.byteLength);
      uploadBytes.set(imageBuffer);
      form.append('image', new Blob([uploadBytes], { type: mimeType }), 'kalanode-reference-' + Date.now() + '.' + extension);
      form.append('type', 'input');
      form.append('overwrite', 'true');
      const uploadResponse = await requestComfy(endpoint, '/upload/image', { method: 'POST', body: form }, 60000);
      const uploadPayload = await responseJson(uploadResponse);
      if (!uploadResponse.ok || typeof uploadPayload.name !== 'string') {
        res.status(502).json({ error: typeof uploadPayload.error === 'string' ? uploadPayload.error : 'ComfyUI could not upload the reference image.' });
        return;
      }
      uploadedImageName = uploadPayload.name;
    }

    const sampler = typeof req.body?.sampler === 'string' ? req.body.sampler : 'dpmpp_2m';
    const scheduler = typeof req.body?.scheduler === 'string' ? req.body.scheduler : 'karras';
    const graph = buildComfyImageWorkflow({
      checkpoint,
      prompt,
      negativePrompt,
      width,
      height,
      steps,
      cfg,
      seed,
      sampler,
      scheduler,
      uploadedImageName,
      denoise: Number(req.body?.denoise ?? 0.55),
    });
    const clientId = randomUUID();
    const queueResponse = await requestComfy(endpoint, '/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: graph, client_id: clientId }),
    }, 30000);
    const queuePayload = await responseJson(queueResponse);
    if (!queueResponse.ok || typeof queuePayload.prompt_id !== 'string') {
      const detail = typeof queuePayload.error === 'string'
        ? queuePayload.error
        : queuePayload.node_errors
          ? JSON.stringify(queuePayload.node_errors)
          : 'ComfyUI rejected the generation workflow.';
      res.status(502).json({ error: detail });
      return;
    }

    cleanOldJobs();
    const promptId = queuePayload.prompt_id;
    jobs.set(promptId, { endpointUrl: endpoint, createdAt: Date.now() });
    res.json({ promptId, queueNumber: queuePayload.number });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Could not submit the ComfyUI workflow.' });
  }
});

router.get('/jobs/:promptId', async (req: Request, res: Response) => {
  const promptId = String(req.params.promptId || '');
  const job = jobs.get(promptId);
  if (!job) {
    res.status(404).json({ error: 'This ComfyUI job is no longer available in the app server. Submit the workflow again.' });
    return;
  }
  if (job.result) {
    res.json({ status: 'completed', images: job.result });
    return;
  }

  try {
    const historyResponse = await requestComfy(job.endpointUrl, '/history/' + encodeURIComponent(promptId), {}, 30000);
    if (historyResponse.ok) {
      const historyPayload = await historyResponse.json() as Record<string, Record<string, unknown>>;
      const item = historyPayload[promptId];
      if (item) {
        const failure = errorFromHistory(item);
        if (failure) {
          res.json({ status: 'failed', error: failure });
          return;
        }
        const outputs = item.outputs && typeof item.outputs === 'object'
          ? Object.values(item.outputs as Record<string, { images?: Array<{ filename?: string; subfolder?: string; type?: string }> }>)
          : [];
        const imageOutputs = outputs.flatMap((output) => Array.isArray(output.images) ? output.images : []);
        const images: Array<{ dataUrl: string; filename: string }> = [];
        for (const output of imageOutputs.slice(0, 4)) {
          if (!output.filename) continue;
          const params = new URLSearchParams({
            filename: output.filename,
            subfolder: output.subfolder || '',
            type: output.type || 'output',
          });
          const imageResponse = await requestComfy(job.endpointUrl, '/view?' + params.toString(), {}, 60000);
          if (!imageResponse.ok) continue;
          const contentType = imageResponse.headers.get('content-type') || 'image/png';
          if (!contentType.startsWith('image/')) continue;
          const bytes = Buffer.from(await imageResponse.arrayBuffer());
          if (bytes.byteLength > MAX_OUTPUT_BYTES) continue;
          images.push({
            dataUrl: 'data:' + contentType + ';base64,' + bytes.toString('base64'),
            filename: output.filename,
          });
        }
        if (images.length === 0) {
          res.json({ status: 'failed', error: 'The ComfyUI workflow finished but did not produce an image. Check that it contains a SaveImage output node.' });
          return;
        }
        job.result = images;
        res.json({ status: 'completed', images });
        return;
      }
    }

    const queueResponse = await requestComfy(job.endpointUrl, '/queue');
    const queue = queueResponse.ok ? await queueResponse.json() as { queue_running?: unknown; queue_pending?: unknown } : {};
    const runningIndex = findPrompt(queue.queue_running, promptId);
    const pendingIndex = findPrompt(queue.queue_pending, promptId);
    res.json({
      status: runningIndex >= 0 ? 'running' : 'queued',
      queuePosition: pendingIndex >= 0 ? pendingIndex + 1 : undefined,
    });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : 'Could not read ComfyUI job status.' });
  }
});

router.post('/jobs/:promptId/cancel', async (req: Request, res: Response) => {
  const promptId = String(req.params.promptId || '');
  const job = jobs.get(promptId);
  if (!job) {
    res.status(404).json({ error: 'ComfyUI job not found.' });
    return;
  }
  try {
    const queueResponse = await requestComfy(job.endpointUrl, '/queue');
    const queue = queueResponse.ok ? await queueResponse.json() as { queue_running?: unknown } : {};
    if (findPrompt(queue.queue_running, promptId) >= 0) {
      await requestComfy(job.endpointUrl, '/interrupt', { method: 'POST' });
    } else {
      await requestComfy(job.endpointUrl, '/queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delete: [promptId] }),
      });
    }
    res.json({ cancelled: true });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : 'Could not cancel the ComfyUI job.' });
  }
});

export function createComfyRouter(): Router {
  return router;
}
