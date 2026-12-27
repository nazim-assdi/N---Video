export interface WanVideoWorkflowOptions {
  mode: 'text-to-video' | 'image-to-video';
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  frames: number;
  seed: number;
  imageName?: string;
}

export const WAN21_MODELS = {
  t2v: 'wan2.1_t2v_1.3B_fp16.safetensors',
  i2v: 'wan2.1_i2v_480p_14B_fp16.safetensors',
  textEncoder: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
  vae: 'wan_2.1_vae.safetensors',
  clipVision: 'clip_vision_h.safetensors',
} as const;

export function normalizeWanFrameCount(frames: number): number {
  const safe = Math.max(5, Math.min(97, Math.round(frames)));
  return Math.ceil((safe - 1) / 4) * 4 + 1;
}

export function buildWanVideoWorkflow(options: WanVideoWorkflowOptions): Record<string, unknown> {
  const frames = normalizeWanFrameCount(options.frames);
  const modelName = options.mode === 'text-to-video' ? WAN21_MODELS.t2v : WAN21_MODELS.i2v;
  const graph: Record<string, unknown> = {
    '1': {
      class_type: 'UNETLoader',
      inputs: { unet_name: modelName, weight_dtype: 'default' },
    },
    '2': {
      class_type: 'ModelSamplingSD3',
      inputs: { model: ['1', 0], shift: 8 },
    },
    '3': {
      class_type: 'CLIPLoader',
      inputs: { clip_name: WAN21_MODELS.textEncoder, type: 'wan', device: 'default' },
    },
    '4': {
      class_type: 'CLIPTextEncode',
      inputs: { clip: ['3', 0], text: options.prompt },
    },
    '5': {
      class_type: 'CLIPTextEncode',
      inputs: { clip: ['3', 0], text: options.negativePrompt },
    },
    '6': {
      class_type: 'VAELoader',
      inputs: { vae_name: WAN21_MODELS.vae },
    },
    '7': {
      class_type: 'KSampler',
      inputs: {
        model: ['2', 0],
        positive: options.mode === 'text-to-video' ? ['4', 0] : ['14', 0],
        negative: options.mode === 'text-to-video' ? ['5', 0] : ['14', 1],
        latent_image: options.mode === 'text-to-video' ? ['8', 0] : ['14', 2],
        seed: Math.max(0, Math.floor(options.seed)),
        steps: options.mode === 'text-to-video' ? 30 : 20,
        cfg: 6,
        sampler_name: 'uni_pc',
        scheduler: 'simple',
        denoise: 1,
      },
    },
    '9': {
      class_type: 'VAEDecode',
      inputs: { samples: ['7', 0], vae: ['6', 0] },
    },
    '10': {
      class_type: 'CreateVideo',
      inputs: { images: ['9', 0], fps: 16 },
    },
    '11': {
      class_type: 'SaveVideo',
      inputs: {
        video: ['10', 0],
        filename_prefix: 'KalaNode/Wan21',
        format: { format: 'mp4', codec: { codec: 'h264' } },
      },
    },
  };

  if (options.mode === 'text-to-video') {
    graph['8'] = {
      class_type: 'EmptyHunyuanLatentVideo',
      inputs: {
        width: options.width,
        height: options.height,
        length: frames,
        batch_size: 1,
      },
    };
  } else {
    if (!options.imageName) throw new Error('Image-to-video needs an uploaded reference image.');
    graph['12'] = {
      class_type: 'CLIPVisionLoader',
      inputs: { clip_name: WAN21_MODELS.clipVision },
    };
    graph['13'] = {
      class_type: 'CLIPVisionEncode',
      inputs: { clip_vision: ['12', 0], image: ['15', 0], crop: 'center' },
    };
    graph['14'] = {
      class_type: 'WanImageToVideo',
      inputs: {
        positive: ['4', 0],
        negative: ['5', 0],
        vae: ['6', 0],
        clip_vision_output: ['13', 0],
        start_image: ['15', 0],
        width: options.width,
        height: options.height,
        length: frames,
        batch_size: 1,
      },
    };
    graph['15'] = {
      class_type: 'LoadImage',
      inputs: { image: options.imageName },
    };
  }

  return graph;
}
