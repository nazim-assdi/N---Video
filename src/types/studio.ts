export type StudioView = 'workflows' | 'image' | 'video' | 'models' | 'gallery';

export type SocketType = 'PROMPT' | 'MODEL' | 'IMAGE' | 'MOTION' | 'VIDEO' | 'GRADE';

export type NodeKind =
  | 'prompt'
  | 'checkpoint'
  | 'image_source'
  | 'image_synth'
  | 'motion_ctrl'
  | 'color_grade'
  | 'video_render'
  | 'output_preview';

export interface NodeSocket {
  id: string;
  label: string;
  type: SocketType;
}

export interface NodeDefinition {
  kind: NodeKind;
  title: string;
  category: 'Input' | 'Model' | 'Generate' | 'Post' | 'Output';
  description: string;
  inputs: NodeSocket[];
  outputs: NodeSocket[];
  defaultParams: Record<string, string | number | boolean>;
}

export interface WorkflowNode {
  id: string;
  kind: NodeKind;
  title: string;
  x: number;
  y: number;
  params: Record<string, string | number | boolean>;
  outputAssetUrl?: string;
  outputAssetType?: 'image' | 'video';
  status?: 'idle' | 'running' | 'done' | 'error';
  errorMessage?: string;
}

export interface WorkflowEdge {
  id: string;
  sourceNodeId: string;
  sourceSocketId: string;
  targetNodeId: string;
  targetSocketId: string;
  socketType: SocketType;
}

export interface WorkflowDocument {
  id: string;
  name: string;
  description: string;
  updatedAt: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export type AspectRatio = '16:9' | '1:1' | '9:16' | '4:3';
export type ImageStyle =
  | 'editorial'
  | 'architectural'
  | 'atmospheric'
  | 'botanical'
  | 'minimal'
  | 'noir';

export type ColorGrade =
  | 'neutral'
  | 'amber_film'
  | 'cool_slate'
  | 'silver_noir'
  | 'velvia'
  | 'golden_hour';

export type CameraMotion =
  | 'zoom_in'
  | 'zoom_out'
  | 'pan_left'
  | 'pan_right'
  | 'tilt_up'
  | 'dolly_orbit';

export type AtmosphereEffect =
  | 'none'
  | 'dust'
  | 'rain'
  | 'mist'
  | 'rays'
  | 'snow';

export interface ImageSynthOptions {
  prompt: string;
  negativePrompt?: string;
  style: ImageStyle;
  grade: ColorGrade;
  aspectRatio: AspectRatio;
  seed: number;
  steps: number; // controls layer/detail complexity (8..40)
  resolution: 768 | 1024 | 1536 | 2048;
  grain: number; // 0..1
  contrast: number; // 0.6..1.5
  sourceImageUrl?: string;
  img2imgStrength?: number; // 0..1
}

export interface VideoRenderOptions {
  mode: 'image-to-video' | 'text-to-video';
  prompt: string;
  sourceImageUrl?: string;
  motion: CameraMotion;
  atmosphere: AtmosphereEffect;
  grade: ColorGrade;
  style: ImageStyle;
  aspectRatio: AspectRatio;
  durationSec: number; // 3..8
  fps: 24 | 30;
  resolution: '720p' | '1080p';
  seed: number;
  intensity: number; // 0.2..1.0
  grain: number; // 0..1
}

export interface MediaAsset {
  id: string;
  title: string;
  type: 'image' | 'video';
  prompt: string;
  createdAt: string;
  aspectRatio: AspectRatio;
  width: number;
  height: number;
  durationSec?: number;
  seed: number;
  modelName: string;
  style?: ImageStyle;
  grade?: ColorGrade;
  motion?: CameraMotion;
  dataUrl: string;
  blob?: Blob;
  posterUrl?: string;
  source: 'starter' | 'offline-synth' | 'workflow' | 'uploaded';
}

export interface ModelPack {
  id: string;
  repoId: string;
  name: string;
  publisher: string;
  modality: 'Image' | 'Video' | 'Style' | 'Control';
  format: string;
  runtime: 'Built-in Offline' | 'ComfyUI Bridge' | 'Reference Card';
  parameters: string;
  vramNote: string;
  description: string;
  recommendedStyle: ImageStyle;
  recommendedGrade: ColorGrade;
  recommendedMotion?: CameraMotion;
  pinned?: boolean;
  tags: string[];
  workflowPresetId: string;
}

export interface ComfyBridgeConfig {
  endpointUrl: string;
  enabled: boolean;
  lastStatus: 'untested' | 'connected' | 'unreachable';
  lastCheckedAt?: string;
}
