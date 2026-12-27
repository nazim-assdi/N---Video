export interface WanRemoteStatus {
  connected: boolean;
  comfyVersion: string;
  devices: Array<{ name?: string; type?: string; vram_total?: number; vram_free?: number }>;
  t2vReady: boolean;
  i2vReady: boolean;
  t2vMissing: string[];
  i2vMissing: string[];
}

export interface WanGenerateOptions {
  endpointUrl: string;
  authToken: string;
  mode: 'text-to-video' | 'image-to-video';
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  frames: number;
  seed: number;
  sourceImageDataUrl?: string;
}

export interface WanGeneratedVideo {
  dataUrl: string;
  mimeType: string;
  filename: string;
  width: number;
  height: number;
  durationSec: number;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const raw = await response.text();
  let payload: Record<string, unknown> = {};
  try { payload = raw ? JSON.parse(raw) as Record<string, unknown> : {}; }
  catch { payload = { error: raw || response.statusText }; }
  if (!response.ok) {
    const message = typeof payload.error === 'string' ? payload.error
      : typeof payload.message === 'string' ? payload.message : response.statusText;
    throw new Error(message || 'Remote Wan server request failed.');
  }
  return payload;
}

export async function getWanRemoteStatus(endpointUrl: string, authToken: string): Promise<WanRemoteStatus> {
  const response = await fetch('/api/wan/status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpointUrl, authToken }),
  });
  const result = await readJson(response);
  return {
    connected: result.connected === true,
    comfyVersion: String(result.comfyVersion || 'ComfyUI'),
    devices: Array.isArray(result.devices) ? result.devices as WanRemoteStatus['devices'] : [],
    t2vReady: result.t2vReady === true,
    i2vReady: result.i2vReady === true,
    t2vMissing: Array.isArray(result.t2vMissing) ? result.t2vMissing.filter((v): v is string => typeof v === 'string') : [],
    i2vMissing: Array.isArray(result.i2vMissing) ? result.i2vMissing.filter((v): v is string => typeof v === 'string') : [],
  };
}

export async function generateWanVideo(
  options: WanGenerateOptions,
  onStage?: (stage: string) => void,
  signal?: AbortSignal
): Promise<WanGeneratedVideo> {
  onStage?.('Checking Remote GPU and Wan 2.1 model files...');
  const submit = await fetch('/api/wan/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
    signal,
  });
  const queued = await readJson(submit);
  const promptId = typeof queued.promptId === 'string' ? queued.promptId : '';
  if (!promptId) throw new Error('Remote ComfyUI did not return a Wan job ID.');

  const deadline = Date.now() + 30 * 60 * 1000;
  try {
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new Error('Wan generation cancelled.');
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          signal?.removeEventListener('abort', abort);
          resolve();
        }, 2000);
        const abort = () => {
          window.clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          reject(new Error('Wan generation cancelled.'));
        };
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
      });
      const response = await fetch('/api/wan/jobs/' + encodeURIComponent(promptId), { signal });
      const result = await readJson(response);
      const status = String(result.status || 'running');
      if (status === 'completed') {
        if (typeof result.dataUrl !== 'string' || !result.dataUrl.startsWith('data:video/')) {
          throw new Error('Remote Wan job completed but no video file was returned.');
        }
        onStage?.('Wan 2.1 video received. Saving to Gallery...');
        return {
          dataUrl: result.dataUrl,
          mimeType: String(result.mimeType || 'video/mp4'),
          filename: String(result.filename || 'kalanode-wan21.mp4'),
          width: Number(result.width) || options.width,
          height: Number(result.height) || options.height,
          durationSec: Number(result.durationSec) || (options.frames / 16),
        };
      }
      if (status === 'failed') throw new Error(typeof result.error === 'string' ? result.error : 'Wan 2.1 generation failed.');
      onStage?.(status === 'queued'
        ? 'Wan 2.1 is waiting in the Remote GPU queue...'
        : 'Wan 2.1 is generating real video frames on the Remote GPU...');
    }
    throw new Error('Wan generation exceeded 30 minutes. Check the Remote GPU queue.');
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.message === 'Wan generation cancelled.')) {
      void fetch('/api/wan/jobs/' + encodeURIComponent(promptId) + '/cancel', { method: 'POST' }).catch(() => undefined);
    }
    throw error;
  }
}
