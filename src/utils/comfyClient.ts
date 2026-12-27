export interface ComfyStatus {
  connected: boolean;
  checkpoints: string[];
  samplers: string[];
  schedulers: string[];
  systemStats?: {
    devices?: Array<{ name?: string; type?: string; vram_total?: number; vram_free?: number }>;
    system?: { comfyui_version?: string; python_version?: string; os?: string };
  };
}

export interface ComfyGenerateOptions {
  checkpoint: string;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  steps: number;
  cfg: number;
  seed: number;
  sampler: string;
  scheduler: string;
  sourceImageDataUrl?: string;
  denoise: number;
}

export interface ComfyGeneratedImage {
  dataUrl: string;
  filename: string;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const raw = await response.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    payload = { error: raw || response.statusText };
  }
  if (!response.ok) {
    const detail = typeof payload.error === 'string'
      ? payload.error
      : typeof payload.message === 'string'
        ? payload.message
        : response.statusText;
    throw new Error(detail || 'ComfyUI request failed.');
  }
  return payload;
}

export async function getComfyStatus(endpointUrl: string): Promise<ComfyStatus> {
  const response = await fetch('/api/comfy/status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpointUrl }),
  });
  const payload = await readJson(response);
  return {
    connected: payload.connected === true,
    checkpoints: Array.isArray(payload.checkpoints) ? payload.checkpoints.filter((v): v is string => typeof v === 'string') : [],
    samplers: Array.isArray(payload.samplers) ? payload.samplers.filter((v): v is string => typeof v === 'string') : [],
    schedulers: Array.isArray(payload.schedulers) ? payload.schedulers.filter((v): v is string => typeof v === 'string') : [],
    systemStats: payload.systemStats as ComfyStatus['systemStats'],
  };
}

export async function generateComfyImage(
  endpointUrl: string,
  options: ComfyGenerateOptions,
  onStage?: (message: string) => void,
  signal?: AbortSignal
): Promise<{ promptId: string; images: ComfyGeneratedImage[] }> {
  let promptId: string | null = null;
  try {
    onStage?.('Sending API workflow to ComfyUI...');
    const submitResponse = await fetch('/api/comfy/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpointUrl, ...options }),
      signal,
    });
    const submitted = await readJson(submitResponse);
    promptId = typeof submitted.promptId === 'string' ? submitted.promptId : null;
    if (!promptId) throw new Error('ComfyUI did not return a prompt ID.');

    const deadline = Date.now() + 10 * 60 * 1000;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new Error('Generation cancelled.');
      await new Promise<void>((resolve, reject) => {
        let timer = 0;
        const abort = () => {
          window.clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          reject(new Error('Generation cancelled.'));
        };
        timer = window.setTimeout(() => {
          signal?.removeEventListener('abort', abort);
          resolve();
        }, 1200);
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
      });

      const jobResponse = await fetch('/api/comfy/jobs/' + encodeURIComponent(promptId), { signal });
      const job = await readJson(jobResponse);
      const status = String(job.status || 'running');
      if (status === 'completed') {
        const images = Array.isArray(job.images) ? job.images as ComfyGeneratedImage[] : [];
        if (images.length === 0) throw new Error('ComfyUI completed the workflow but returned no image output.');
        onStage?.('Image received from ComfyUI.');
        return { promptId, images };
      }
      if (status === 'failed') {
        throw new Error(typeof job.error === 'string' ? job.error : 'ComfyUI workflow failed.');
      }
      onStage?.(status === 'queued' ? 'Waiting in the ComfyUI queue...' : 'ComfyUI is generating your image...');
    }
    throw new Error('ComfyUI has not finished after 10 minutes. Check its queue and memory status.');
  } catch (error) {
    if (promptId && (signal?.aborted || (error instanceof Error && error.message === 'Generation cancelled.'))) {
      void fetch('/api/comfy/jobs/' + encodeURIComponent(promptId) + '/cancel', { method: 'POST' }).catch(() => undefined);
    }
    throw error;
  }
}
