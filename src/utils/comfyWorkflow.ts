export interface ComfyImageWorkflowInput {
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
  uploadedImageName?: string;
  denoise?: number;
}

type ApiWorkflow = Record<string, { class_type: string; inputs: Record<string, unknown> }>;

export function buildComfyImageWorkflow(input: ComfyImageWorkflowInput): ApiWorkflow {
  const checkpoint = input.checkpoint.trim();
  const prompt = input.prompt.trim();
  if (!checkpoint) throw new Error('Choose a ComfyUI checkpoint before generating.');
  if (!prompt) throw new Error('Enter a prompt before generating.');

  const width = Math.min(2048, Math.max(256, Math.round(input.width / 8) * 8));
  const height = Math.min(2048, Math.max(256, Math.round(input.height / 8) * 8));
  const steps = Math.min(80, Math.max(1, Math.round(input.steps)));
  const cfg = Math.min(30, Math.max(1, Number(input.cfg)));
  const seed = Math.max(0, Math.floor(input.seed));
  const sampler = input.sampler.trim() || 'euler';
  const scheduler = input.scheduler.trim() || 'normal';
  const img2img = Boolean(input.uploadedImageName);
  const workflow: ApiWorkflow = {
    '1': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: checkpoint },
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: { text: prompt, clip: ['1', 1] },
    },
    '3': {
      class_type: 'CLIPTextEncode',
      inputs: { text: input.negativePrompt || '', clip: ['1', 1] },
    },
  };

  if (img2img) {
    workflow['4'] = {
      class_type: 'LoadImage',
      inputs: { image: input.uploadedImageName },
    };
    workflow['5'] = {
      class_type: 'ImageScale',
      inputs: {
        image: ['4', 0],
        upscale_method: 'lanczos',
        width,
        height,
        crop: 'center',
      },
    };
    workflow['6'] = {
      class_type: 'VAEEncode',
      inputs: { pixels: ['5', 0], vae: ['1', 2] },
    };
  } else {
    workflow['4'] = {
      class_type: 'EmptyLatentImage',
      inputs: { width, height, batch_size: 1 },
    };
  }

  const latentNode = img2img ? '6' : '4';
  const samplerNode = img2img ? '7' : '5';
  const decodeNode = img2img ? '8' : '6';
  const saveNode = img2img ? '9' : '7';

  workflow[samplerNode] = {
    class_type: 'KSampler',
    inputs: {
      seed,
      steps,
      cfg,
      sampler_name: sampler,
      scheduler,
      denoise: img2img
        ? Math.min(1, Math.max(0.05, Number(input.denoise ?? 0.55)))
        : 1,
      model: ['1', 0],
      positive: ['2', 0],
      negative: ['3', 0],
      latent_image: [latentNode, 0],
    },
  };
  workflow[decodeNode] = {
    class_type: 'VAEDecode',
    inputs: { samples: [samplerNode, 0], vae: ['1', 2] },
  };
  workflow[saveNode] = {
    class_type: 'SaveImage',
    inputs: { filename_prefix: 'KalaNode/ComfyUI', images: [decodeNode, 0] },
  };

  return workflow;
}
