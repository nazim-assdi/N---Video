import type {
  NodeDefinition,
  NodeKind,
  SocketType,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowNode,
} from '../types/studio';

export const SOCKET_COLORS: Record<SocketType, string> = {
  PROMPT: '#8CB4FF',
  MODEL: '#F0B98C',
  IMAGE: '#E59A2B',
  MOTION: '#D8A8FF',
  VIDEO: '#7BD3A8',
  GRADE: '#E38D9B',
};

export const NODE_DEFINITIONS: Record<NodeKind, NodeDefinition> = {
  prompt: {
    kind: 'prompt',
    title: 'Prompt Encoder',
    category: 'Input',
    description: 'Positive and negative creative direction for image or video synthesis.',
    inputs: [],
    outputs: [{ id: 'out_prompt', label: 'Prompt', type: 'PROMPT' }],
    defaultParams: {
      prompt: 'Minimalist concrete pavilion beside a tranquil alpine lake at twilight, warm amber horizon light, Leica 35mm grain',
      negativePrompt: 'oversaturated, watermark, text, blurry',
    },
  },
  checkpoint: {
    kind: 'checkpoint',
    title: 'Model Loader',
    category: 'Model',
    description: 'Select an offline synthesis profile or local ComfyUI checkpoint reference.',
    inputs: [],
    outputs: [{ id: 'out_model', label: 'Model', type: 'MODEL' }],
    defaultParams: {
      modelName: 'KalaSynth Editorial XL (Offline)',
      style: 'atmospheric',
      steps: 24,
      seed: 48291,
    },
  },
  image_source: {
    kind: 'image_source',
    title: 'Load Image',
    category: 'Input',
    description: 'Supply a local artwork, photograph, or starter frame for editing or animation.',
    inputs: [],
    outputs: [{ id: 'out_image', label: 'Image', type: 'IMAGE' }],
    defaultParams: {
      imageUrl: '/src/assets/images/sample_alpine_lake_1798347131071.jpg',
      label: 'Alpine Glacial Lake',
    },
  },
  image_synth: {
    kind: 'image_synth',
    title: 'Image Synthesizer',
    category: 'Generate',
    description: 'Multi-layer high-resolution offline image generator and img2img processor.',
    inputs: [
      { id: 'in_prompt', label: 'Prompt', type: 'PROMPT' },
      { id: 'in_model', label: 'Model', type: 'MODEL' },
      { id: 'in_image', label: 'Init Image', type: 'IMAGE' },
    ],
    outputs: [{ id: 'out_image', label: 'Image', type: 'IMAGE' }],
    defaultParams: {
      aspectRatio: '16:9',
      resolution: 1024,
      grain: 0.22,
      contrast: 1.08,
      img2imgStrength: 0.55,
    },
  },
  color_grade: {
    kind: 'color_grade',
    title: 'Film Grade',
    category: 'Post',
    description: 'Apply calibrated film LUT curves, contrast balance, and analog grain.',
    inputs: [{ id: 'in_image', label: 'Image', type: 'IMAGE' }],
    outputs: [
      { id: 'out_image', label: 'Image', type: 'IMAGE' },
      { id: 'out_grade', label: 'Grade', type: 'GRADE' },
    ],
    defaultParams: {
      grade: 'amber_film',
      grain: 0.26,
      contrast: 1.1,
    },
  },
  motion_ctrl: {
    kind: 'motion_ctrl',
    title: 'Camera Motion',
    category: 'Input',
    description: 'Define dolly movement, duration, frame rate, and atmospheric particles.',
    inputs: [],
    outputs: [{ id: 'out_motion', label: 'Motion', type: 'MOTION' }],
    defaultParams: {
      motion: 'zoom_in',
      atmosphere: 'mist',
      durationSec: 4,
      fps: 30,
      intensity: 0.65,
    },
  },
  video_render: {
    kind: 'video_render',
    title: 'Video Encoder',
    category: 'Generate',
    description: 'Render WebM clips locally from an image frame or text prompt sequence.',
    inputs: [
      { id: 'in_prompt', label: 'Prompt', type: 'PROMPT' },
      { id: 'in_image', label: 'Frame', type: 'IMAGE' },
      { id: 'in_motion', label: 'Motion', type: 'MOTION' },
      { id: 'in_grade', label: 'Grade', type: 'GRADE' },
    ],
    outputs: [{ id: 'out_video', label: 'Video', type: 'VIDEO' }],
    defaultParams: {
      aspectRatio: '16:9',
      resolution: '720p',
    },
  },
  output_preview: {
    kind: 'output_preview',
    title: 'Save & Preview',
    category: 'Output',
    description: 'Inspect the final media output and archive it into local IndexedDB storage.',
    inputs: [
      { id: 'in_image', label: 'Image', type: 'IMAGE' },
      { id: 'in_video', label: 'Video', type: 'VIDEO' },
    ],
    outputs: [],
    defaultParams: {
      saveToGallery: true,
      filenamePrefix: 'kalanode_render',
    },
  },
};

export function canConnectSockets(sourceType: SocketType, targetType: SocketType): boolean {
  return sourceType === targetType;
}

export function getTopologicalOrder(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[]
): { order: string[]; hasCycle: boolean } {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const id of nodeIds) {
    inDegree.set(id, 0);
    adj.set(id, []);
  }

  for (const edge of edges) {
    if (!nodeIds.has(edge.sourceNodeId) || !nodeIds.has(edge.targetNodeId)) continue;
    adj.get(edge.sourceNodeId)!.push(edge.targetNodeId);
    inDegree.set(edge.targetNodeId, (inDegree.get(edge.targetNodeId) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const order: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    order.push(current);
    for (const next of adj.get(current) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  return {
    order,
    hasCycle: order.length !== nodes.length,
  };
}

export function createsCycle(
  edges: WorkflowEdge[],
  nodes: WorkflowNode[],
  sourceNodeId: string,
  targetNodeId: string
): boolean {
  if (sourceNodeId === targetNodeId) return true;
  const candidate: WorkflowEdge = {
    id: '__cycle_check__',
    sourceNodeId,
    sourceSocketId: '',
    targetNodeId,
    targetSocketId: '',
    socketType: 'IMAGE',
  };
  return getTopologicalOrder(nodes, [...edges, candidate]).hasCycle;
}

export function exportWorkflowToJson(workflow: WorkflowDocument): string {
  const payload = {
    format: 'kalanode-comfy-workflow/v1',
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    updatedAt: workflow.updatedAt,
    nodes: workflow.nodes.map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      x: Math.round(n.x),
      y: Math.round(n.y),
      params: n.params,
    })),
    edges: workflow.edges,
  };
  return JSON.stringify(payload, null, 2);
}

export function importWorkflowFromJson(raw: string): WorkflowDocument {
  const parsed = JSON.parse(raw) as Partial<WorkflowDocument>;
  if (!parsed || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
    throw new Error('Invalid workflow file: missing nodes or edges.');
  }

  const validKinds = new Set<string>(Object.keys(NODE_DEFINITIONS));
  const nodes: WorkflowNode[] = parsed.nodes.map((n, index) => {
    if (!n || typeof n.id !== 'string' || typeof n.kind !== 'string' || !validKinds.has(n.kind)) {
      throw new Error(`Invalid node entry at index ${index}.`);
    }
    return {
      id: n.id,
      kind: n.kind as NodeKind,
      title: typeof n.title === 'string' ? n.title : NODE_DEFINITIONS[n.kind as NodeKind].title,
      x: typeof n.x === 'number' && Number.isFinite(n.x) ? n.x : 80 + index * 240,
      y: typeof n.y === 'number' && Number.isFinite(n.y) ? n.y : 120,
      params: typeof n.params === 'object' && n.params ? n.params : { ...NODE_DEFINITIONS[n.kind as NodeKind].defaultParams },
      status: 'idle',
    };
  });

  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: WorkflowEdge[] = parsed.edges
    .filter(
      (e): e is WorkflowEdge =>
        Boolean(e) &&
        typeof e.id === 'string' &&
        typeof e.sourceNodeId === 'string' &&
        typeof e.targetNodeId === 'string' &&
        nodeIds.has(e.sourceNodeId) &&
        nodeIds.has(e.targetNodeId)
    )
    .map((e) => ({
      id: e.id,
      sourceNodeId: e.sourceNodeId,
      sourceSocketId: e.sourceSocketId,
      targetNodeId: e.targetNodeId,
      targetSocketId: e.targetSocketId,
      socketType: e.socketType,
    }));

  return {
    id: typeof parsed.id === 'string' ? parsed.id : `wf_${Date.now()}`,
    name: typeof parsed.name === 'string' ? parsed.name : 'Imported Workflow',
    description: typeof parsed.description === 'string' ? parsed.description : 'Custom node pipeline imported from JSON.',
    updatedAt: new Date().toISOString(),
    nodes,
    edges,
  };
}

export const STARTER_WORKFLOWS: WorkflowDocument[] = [
  {
    id: 'wf_txt2img_grade',
    name: 'Text → High-Res Image',
    description: 'Prompt encoder feeds the offline synthesizer and film grading pass before saving locally.',
    updatedAt: '2026-12-26T10:00:00.000Z',
    nodes: [
      {
        id: 'n_prompt_1',
        kind: 'prompt',
        title: 'Prompt Encoder',
        x: 32,
        y: 64,
        params: {
          prompt: 'Serene alpine glacial lake at twilight, towering misty limestone peaks with soft amber alpenglow, Leica 35mm film grain',
          negativePrompt: 'oversaturated, text, watermark',
        },
        status: 'done',
      },
      {
        id: 'n_model_1',
        kind: 'checkpoint',
        title: 'Model Loader',
        x: 32,
        y: 310,
        params: {
          modelName: 'KalaSynth Atmospheric XL',
          style: 'atmospheric',
          steps: 28,
          seed: 48291,
        },
        status: 'done',
      },
      {
        id: 'n_synth_1',
        kind: 'image_synth',
        title: 'Image Synthesizer',
        x: 344,
        y: 132,
        params: {
          aspectRatio: '16:9',
          resolution: 1024,
          grain: 0.24,
          contrast: 1.08,
          img2imgStrength: 0.5,
        },
        status: 'done',
        outputAssetUrl: '/src/assets/images/sample_alpine_lake_1798347131071.jpg',
        outputAssetType: 'image',
      },
      {
        id: 'n_grade_1',
        kind: 'color_grade',
        title: 'Film Grade',
        x: 656,
        y: 162,
        params: {
          grade: 'amber_film',
          grain: 0.22,
          contrast: 1.1,
        },
        status: 'done',
        outputAssetUrl: '/src/assets/images/sample_alpine_lake_1798347131071.jpg',
        outputAssetType: 'image',
      },
      {
        id: 'n_out_1',
        kind: 'output_preview',
        title: 'Save & Preview',
        x: 968,
        y: 132,
        params: {
          saveToGallery: true,
          filenamePrefix: 'alpine_twilight',
        },
        status: 'done',
        outputAssetUrl: '/src/assets/images/sample_alpine_lake_1798347131071.jpg',
        outputAssetType: 'image',
      },
    ],
    edges: [
      { id: 'e1', sourceNodeId: 'n_prompt_1', sourceSocketId: 'out_prompt', targetNodeId: 'n_synth_1', targetSocketId: 'in_prompt', socketType: 'PROMPT' },
      { id: 'e2', sourceNodeId: 'n_model_1', sourceSocketId: 'out_model', targetNodeId: 'n_synth_1', targetSocketId: 'in_model', socketType: 'MODEL' },
      { id: 'e3', sourceNodeId: 'n_synth_1', sourceSocketId: 'out_image', targetNodeId: 'n_grade_1', targetSocketId: 'in_image', socketType: 'IMAGE' },
      { id: 'e4', sourceNodeId: 'n_grade_1', sourceSocketId: 'out_image', targetNodeId: 'n_out_1', targetSocketId: 'in_image', socketType: 'IMAGE' },
    ],
  },
  {
    id: 'wf_img2vid_cinema',
    name: 'Image → Cinematic Video',
    description: 'Animate any local photograph with camera dolly motion, mist particles, and film grading into WebM.',
    updatedAt: '2026-12-26T10:00:00.000Z',
    nodes: [
      {
        id: 'v_img_1',
        kind: 'image_source',
        title: 'Load Image',
        x: 60,
        y: 80,
        params: {
          imageUrl: '/src/assets/images/sample_desert_architecture_1798347131359.jpg',
          label: 'Desert Pavilion',
        },
        status: 'done',
        outputAssetUrl: '/src/assets/images/sample_desert_architecture_1798347131359.jpg',
        outputAssetType: 'image',
      },
      {
        id: 'v_motion_1',
        kind: 'motion_ctrl',
        title: 'Camera Motion',
        x: 60,
        y: 340,
        params: {
          motion: 'pan_right',
          atmosphere: 'rays',
          durationSec: 4,
          fps: 30,
          intensity: 0.65,
        },
        status: 'done',
      },
      {
        id: 'v_grade_1',
        kind: 'color_grade',
        title: 'Film Grade',
        x: 370,
        y: 120,
        params: {
          grade: 'golden_hour',
          grain: 0.18,
          contrast: 1.06,
        },
        status: 'done',
        outputAssetUrl: '/src/assets/images/sample_desert_architecture_1798347131359.jpg',
        outputAssetType: 'image',
      },
      {
        id: 'v_enc_1',
        kind: 'video_render',
        title: 'Video Encoder',
        x: 680,
        y: 165,
        params: {
          aspectRatio: '16:9',
          resolution: '720p',
        },
        status: 'idle',
      },
      {
        id: 'v_out_1',
        kind: 'output_preview',
        title: 'Save & Preview',
        x: 980,
        y: 155,
        params: {
          saveToGallery: true,
          filenamePrefix: 'desert_dolly',
        },
        status: 'idle',
      },
    ],
    edges: [
      { id: 've1', sourceNodeId: 'v_img_1', sourceSocketId: 'out_image', targetNodeId: 'v_grade_1', targetSocketId: 'in_image', socketType: 'IMAGE' },
      { id: 've2', sourceNodeId: 'v_grade_1', sourceSocketId: 'out_image', targetNodeId: 'v_enc_1', targetSocketId: 'in_image', socketType: 'IMAGE' },
      { id: 've3', sourceNodeId: 'v_grade_1', sourceSocketId: 'out_grade', targetNodeId: 'v_enc_1', targetSocketId: 'in_grade', socketType: 'GRADE' },
      { id: 've4', sourceNodeId: 'v_motion_1', sourceSocketId: 'out_motion', targetNodeId: 'v_enc_1', targetSocketId: 'in_motion', socketType: 'MOTION' },
      { id: 've5', sourceNodeId: 'v_enc_1', sourceSocketId: 'out_video', targetNodeId: 'v_out_1', targetSocketId: 'in_video', socketType: 'VIDEO' },
    ],
  },
  {
    id: 'wf_txt2vid_storyboard',
    name: 'Text → Motion Video',
    description: 'Synthesize animated multi-layer atmospheric scenes straight from a text prompt into downloadable WebM.',
    updatedAt: '2026-12-26T10:00:00.000Z',
    nodes: [
      {
        id: 't_prompt_1',
        kind: 'prompt',
        title: 'Prompt Encoder',
        x: 60,
        y: 90,
        params: {
          prompt: 'Rainy lantern alley in Kyoto at night, wet stone reflections, quiet cinematic drift, warm amber glow',
          negativePrompt: 'harsh flicker, watermark',
        },
        status: 'done',
      },
      {
        id: 't_motion_1',
        kind: 'motion_ctrl',
        title: 'Camera Motion',
        x: 60,
        y: 330,
        params: {
          motion: 'zoom_in',
          atmosphere: 'rain',
          durationSec: 4,
          fps: 30,
          intensity: 0.72,
        },
        status: 'done',
      },
      {
        id: 't_enc_1',
        kind: 'video_render',
        title: 'Video Encoder',
        x: 420,
        y: 170,
        params: {
          aspectRatio: '16:9',
          resolution: '720p',
        },
        status: 'idle',
      },
      {
        id: 't_out_1',
        kind: 'output_preview',
        title: 'Save & Preview',
        x: 780,
        y: 155,
        params: {
          saveToGallery: true,
          filenamePrefix: 'kyoto_motion',
        },
        status: 'idle',
      },
    ],
    edges: [
      { id: 'te1', sourceNodeId: 't_prompt_1', sourceSocketId: 'out_prompt', targetNodeId: 't_enc_1', targetSocketId: 'in_prompt', socketType: 'PROMPT' },
      { id: 'te2', sourceNodeId: 't_motion_1', sourceSocketId: 'out_motion', targetNodeId: 't_enc_1', targetSocketId: 'in_motion', socketType: 'MOTION' },
      { id: 'te3', sourceNodeId: 't_enc_1', sourceSocketId: 'out_video', targetNodeId: 't_out_1', targetSocketId: 'in_video', socketType: 'VIDEO' },
    ],
  },
];
