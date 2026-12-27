import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { Router, type Request, type Response } from 'express';
import { buildWanVideoWorkflow, WAN21_MODELS } from '../src/utils/wanWorkflow';

const MAX_REFERENCE_BYTES = 12 * 1024 * 1024;
const MAX_VIDEO_BYTES = 300 * 1024 * 1024;
const jobs = new Map<string, {
  endpointUrl: string;
  authToken: string;
  createdAt: number;
  width: number;
  height: number;
  frames: number;
  result?: { dataUrl: string; mimeType: string; filename: string; width: number; height: number; durationSec: number };
}>();

function isPrivateIPv4(host: string): boolean {
  const octets = host.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = octets;
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function normalizeEndpoint(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('Enter your Remote ComfyUI HTTPS address in Model Hub.');
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('The Remote ComfyUI address is not a valid URL.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Remote ComfyUI must use HTTPS. HTTP is allowed only for a local or private-LAN server.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Do not put credentials, query strings or fragments in the server URL. Put the access token in the separate token field.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const ipVersion = isIP(host);
  const localHost = host === 'localhost' || host.endsWith('.localhost') ||
    host === '::1' || host.startsWith('fc') || host.startsWith('fd') ||
    (ipVersion === 4 && isPrivateIPv4(host));
  if (url.protocol === 'http:' && !localHost) {
    throw new Error('Public Remote GPU servers must use HTTPS to protect your access token.');
  }
  const path = url.pathname.replace(/\/+$/, '');
  return url.origin + path;
}

async function remoteRequest(
  endpoint: string,
  route: string,
  authToken: string,
  init: RequestInit = {},
  timeoutMs = 30000
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init.headers || {});
    if (authToken) headers.set('Authorization', 'Bearer ' + authToken);
    return await fetch(new URL(route.replace(/^\/+/, ''), endpoint.replace(/\/+$/, '') + '/'), {
      ...init,
      headers,
      signal: controller.signal,
      redirect: 'error',
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('Remote GPU request timed out. Check the server and its queue.');
    }
    if (error instanceof Error && error.message.toLowerCase().includes('redirect')) {
      throw new Error('Remote GPU redirected the API request. Configure the final HTTPS ComfyUI API URL directly.');
    }
    throw new Error(error instanceof Error ? error.message : 'Could not reach the Remote GPU server.');
  } finally {
    clearTimeout(timer);
  }
}

async function readJson(response: globalThis.Response): Promise<Record<string, unknown>> {
  const raw = await response.text();
  if (!raw) return {};
  try { return JSON.parse(raw) as Record<string, unknown>; }
  catch { return { error: raw.slice(0, 1500) }; }
}

function choices(info: Record<string, unknown>, nodeName: string, inputName: string): string[] {
  const node = info[nodeName] as { input?: { required?: Record<string, unknown[]> } } | undefined;
  const field = node?.input?.required?.[inputName];
  if (!Array.isArray(field) || !Array.isArray(field[0])) return [];
  return field[0].filter((v): v is string => typeof v === 'string');
}

async function getWanStatus(endpoint: string, token: string) {
  const statsResponse = await remoteRequest(endpoint, 'system_stats', token, {}, 20000);
  if (!statsResponse.ok) throw new Error('Remote server returned HTTP ' + statsResponse.status + ' from /system_stats.');
  const systemStats = await statsResponse.json() as { devices?: Array<{ name?: string; type?: string; vram_total?: number; vram_free?: number }>; system?: Record<string, unknown> };
  const names = ['UNETLoader', 'CLIPLoader', 'VAELoader', 'CLIPVisionLoader', 'EmptyHunyuanLatentVideo', 'WanImageToVideo', 'CreateVideo', 'SaveVideo', 'ModelSamplingSD3'];
  const metadata = await Promise.all(names.map(async (name) => {
    try {
      const response = await remoteRequest(endpoint, 'object_info/' + name, token, {}, 20000);
      return response.ok ? await response.json() as Record<string, unknown> : {};
    } catch { return {}; }
  }));
  const unets = choices(metadata[0], 'UNETLoader', 'unet_name');
  const clips = choices(metadata[1], 'CLIPLoader', 'clip_name');
  const vaes = choices(metadata[2], 'VAELoader', 'vae_name');
  const clipVision = choices(metadata[3], 'CLIPVisionLoader', 'clip_name');
  const requiredT2VNodes = ['EmptyHunyuanLatentVideo', 'CreateVideo', 'SaveVideo', 'ModelSamplingSD3'];
  const requiredI2VNodes = ['WanImageToVideo', 'CreateVideo', 'SaveVideo', 'ModelSamplingSD3'];
  const missingT2VNodes = requiredT2VNodes.filter((name) => {
    const index = names.indexOf(name);
    return !metadata[index]?.[name];
  });
  const missingI2VNodes = requiredI2VNodes.filter((name) => {
    const index = names.indexOf(name);
    return !metadata[index]?.[name];
  });
  const t2vMissing = [
    !unets.includes(WAN21_MODELS.t2v) ? WAN21_MODELS.t2v : '',
    !clips.includes(WAN21_MODELS.textEncoder) ? WAN21_MODELS.textEncoder : '',
    !vaes.includes(WAN21_MODELS.vae) ? WAN21_MODELS.vae : '',
  ].filter(Boolean).concat(missingT2VNodes.map((name) => 'ComfyUI node: ' + name));
  const i2vMissing = [
    !unets.includes(WAN21_MODELS.i2v) ? WAN21_MODELS.i2v : '',
    !clips.includes(WAN21_MODELS.textEncoder) ? WAN21_MODELS.textEncoder : '',
    !vaes.includes(WAN21_MODELS.vae) ? WAN21_MODELS.vae : '',
    !clipVision.includes(WAN21_MODELS.clipVision) ? WAN21_MODELS.clipVision : '',
  ].filter(Boolean).concat(missingI2VNodes.map((name) => 'ComfyUI node: ' + name));
  return {
    connected: true,
    comfyVersion: String(systemStats.system?.comfyui_version || 'ComfyUI'),
    devices: Array.isArray(systemStats.devices) ? systemStats.devices : [],
    t2vReady: t2vMissing.length === 0,
    i2vReady: i2vMissing.length === 0,
    t2vMissing,
    i2vMissing,
  };
}

function findPrompt(items: unknown, promptId: string): number {
  if (!Array.isArray(items)) return -1;
  return items.findIndex((entry) => Array.isArray(entry)
    ? entry[1] === promptId
    : Boolean(entry && typeof entry === 'object' && (entry as { prompt_id?: string }).prompt_id === promptId));
}

function historyError(item: Record<string, unknown>): string | null {
  const status = item.status as { status_str?: string; messages?: unknown[] } | undefined;
  if (status?.status_str !== 'error') return null;
  for (const message of status.messages || []) {
    if (Array.isArray(message) && message[0] === 'execution_error' && message[1] && typeof message[1] === 'object') {
      const detail = (message[1] as { exception_message?: string }).exception_message;
      if (detail) return detail;
    }
  }
  return 'Wan 2.1 workflow failed on the remote ComfyUI server. Check its execution log.';
}

function cleanOldJobs() {
  const cutoff = Date.now() - 45 * 60 * 1000;
  for (const [id, job] of jobs) if (job.createdAt < cutoff) jobs.delete(id);
}

const router = Router();

router.post('/status', async (req: Request, res: Response) => {
  try {
    const endpoint = normalizeEndpoint(req.body?.endpointUrl);
    const token = typeof req.body?.authToken === 'string' ? req.body.authToken.trim() : '';
    if (token.length > 4096) throw new Error('Access token is too long.');
    res.json(await getWanStatus(endpoint, token));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Remote GPU connection failed.' });
  }
});

router.post('/generate', async (req: Request, res: Response) => {
  try {
    const endpoint = normalizeEndpoint(req.body?.endpointUrl);
    const token = typeof req.body?.authToken === 'string' ? req.body.authToken.trim() : '';
    if (token.length > 4096) throw new Error('Access token is too long.');
    const mode = req.body?.mode === 'image-to-video' ? 'image-to-video' : 'text-to-video';
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const negativePrompt = typeof req.body?.negativePrompt === 'string' ? req.body.negativePrompt.trim() : '';
    if (!prompt) throw new Error('Write a prompt before generating.');
    if (prompt.length > 5000 || negativePrompt.length > 5000) throw new Error('Prompt fields must be 5,000 characters or fewer.');

    const width = Number(req.body?.width);
    const height = Number(req.body?.height);
    const frames = Number(req.body?.frames);
    const seed = Number(req.body?.seed);
    if (![width, height].every((v) => Number.isInteger(v) && v >= 320 && v <= 1024) ||
        !Number.isInteger(frames) || frames < 5 || frames > 97 ||
        !Number.isSafeInteger(seed) || seed < 0) {
      throw new Error('Wan video size, frame count or seed is outside the supported range.');
    }

    const status = await getWanStatus(endpoint, token);
    if (mode === 'text-to-video' && !status.t2vReady) {
      throw new Error('Wan 2.1 Text-to-Video model files are missing on the remote GPU. Open Model Hub for the required file list.');
    }
    if (mode === 'image-to-video' && !status.i2vReady) {
      throw new Error('Wan 2.1 Image-to-Video model files are missing on the remote GPU. Open Model Hub for the required file list.');
    }

    let imageName: string | undefined;
    if (mode === 'image-to-video') {
      const dataUrl = typeof req.body?.sourceImageDataUrl === 'string' ? req.body.sourceImageDataUrl : '';
      const match = dataUrl.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\r\n]+)$/);
      if (!match) throw new Error('Upload a PNG, JPEG or WebP reference image for Image-to-Video.');
      const bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
      if (!bytes.length || bytes.byteLength > MAX_REFERENCE_BYTES) {
        res.status(413).json({ error: 'Reference image must be smaller than 12 MB.' });
        return;
      }
      const mimeType = 'image/' + match[1];
      const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
      const form = new FormData();
      const uint8 = new Uint8Array(bytes.byteLength);
      uint8.set(bytes);
      form.append('image', new Blob([uint8], { type: mimeType }), 'kalanode-wan-start.' + extension);
      form.append('type', 'input');
      form.append('overwrite', 'true');
      const upload = await remoteRequest(endpoint, 'upload/image', token, { method: 'POST', body: form }, 90000);
      const uploadResult = await readJson(upload);
      if (!upload.ok || typeof uploadResult.name !== 'string') {
        throw new Error(typeof uploadResult.error === 'string' ? uploadResult.error : 'Remote ComfyUI could not upload the start image.');
      }
      imageName = uploadResult.name;
    }

    const graph = buildWanVideoWorkflow({
      mode,
      prompt,
      negativePrompt: negativePrompt || 'low quality, flicker, distorted anatomy, blurry details, static scene, watermark, subtitles',
      width,
      height,
      frames,
      seed,
      imageName,
    });
    const queued = await remoteRequest(endpoint, 'prompt', token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: graph, client_id: randomUUID() }),
    }, 60000);
    const queueResult = await readJson(queued);
    if (!queued.ok || typeof queueResult.prompt_id !== 'string') {
      const detail = typeof queueResult.error === 'string'
        ? queueResult.error
        : queueResult.node_errors ? JSON.stringify(queueResult.node_errors) : 'Remote ComfyUI rejected the Wan workflow.';
      throw new Error(detail);
    }

    cleanOldJobs();
    const promptId = queueResult.prompt_id;
    jobs.set(promptId, { endpointUrl: endpoint, authToken: token, createdAt: Date.now(), width, height, frames });
    res.json({ promptId, queueNumber: queueResult.number });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Could not submit Wan 2.1 workflow.' });
  }
});

router.get('/jobs/:promptId', async (req: Request, res: Response) => {
  const promptId = String(req.params.promptId || '');
  const job = jobs.get(promptId);
  if (!job) {
    res.status(404).json({ error: 'This Wan video job is no longer available. Submit it again.' });
    return;
  }
  if (job.result) {
    res.json({ status: 'completed', ...job.result });
    return;
  }

  try {
    const historyResponse = await remoteRequest(job.endpointUrl, 'history/' + encodeURIComponent(promptId), job.authToken, {}, 45000);
    if (historyResponse.ok) {
      const history = await historyResponse.json() as Record<string, Record<string, unknown>>;
      const item = history[promptId];
      if (item) {
        const failure = historyError(item);
        if (failure) {
          res.json({ status: 'failed', error: failure });
          return;
        }
        const outputs = item.outputs && typeof item.outputs === 'object'
          ? Object.values(item.outputs as Record<string, { videos?: Array<{ filename?: string; subfolder?: string; type?: string }>; gifs?: Array<{ filename?: string; subfolder?: string; type?: string }> }>)
          : [];
        const videoFiles = outputs.flatMap((output) => [
          ...(Array.isArray(output.videos) ? output.videos : []),
          ...(Array.isArray(output.gifs) ? output.gifs : []),
        ]);
        for (const file of videoFiles) {
          if (!file.filename) continue;
          const query = new URLSearchParams({
            filename: file.filename,
            subfolder: file.subfolder || '',
            type: file.type || 'output',
          });
          const response = await remoteRequest(job.endpointUrl, 'view?' + query.toString(), job.authToken, {}, 120000);
          if (!response.ok) continue;
          const declaredType = (response.headers.get('content-type') || '').split(';')[0];
          const extension = file.filename.toLowerCase().split('.').pop();
          const contentType = declaredType.startsWith('video/') ? declaredType : extension === 'webm' ? 'video/webm' : 'video/mp4';
          const bytes = Buffer.from(await response.arrayBuffer());
          if (!bytes.length || bytes.byteLength > MAX_VIDEO_BYTES) continue;
          const mimeType = contentType === 'video/quicktime' ? 'video/mp4' : contentType;
          const width = job.width;
          const height = job.height;
          const durationSec = job.frames / 16;
          job.result = {
            dataUrl: 'data:' + mimeType + ';base64,' + bytes.toString('base64'),
            mimeType,
            filename: file.filename,
            width,
            height,
            durationSec,
          };
          res.json({ status: 'completed', ...job.result });
          return;
        }
        res.json({ status: 'failed', error: 'Wan completed without a video output. Confirm that the remote workflow has a SaveVideo node.' });
        return;
      }
    }

    const queueResponse = await remoteRequest(job.endpointUrl, 'queue', job.authToken);
    const queue = queueResponse.ok ? await queueResponse.json() as { queue_running?: unknown; queue_pending?: unknown } : {};
    const running = findPrompt(queue.queue_running, promptId) >= 0;
    const pending = findPrompt(queue.queue_pending, promptId);
    res.json({
      status: running ? 'running' : 'queued',
      queuePosition: pending >= 0 ? pending + 1 : undefined,
    });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : 'Could not read the Remote GPU job status.' });
  }
});

router.post('/jobs/:promptId/cancel', async (req: Request, res: Response) => {
  const promptId = String(req.params.promptId || '');
  const job = jobs.get(promptId);
  if (!job) {
    res.status(404).json({ error: 'Wan video job not found.' });
    return;
  }
  try {
    const response = await remoteRequest(job.endpointUrl, 'queue', job.authToken);
    const queue = response.ok ? await response.json() as { queue_running?: unknown } : {};
    if (findPrompt(queue.queue_running, promptId) >= 0) {
      await remoteRequest(job.endpointUrl, 'interrupt', job.authToken, { method: 'POST' });
    } else {
      await remoteRequest(job.endpointUrl, 'queue', job.authToken, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delete: [promptId] }),
      });
    }
    jobs.delete(promptId);
    res.json({ cancelled: true });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : 'Could not cancel the Wan job.' });
  }
});

export function createWanRouter(): Router {
  return router;
}
