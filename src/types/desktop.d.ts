export {};

interface KaggleCloudProgress {
  phase: string;
  progress: number;
  message: string;
  busy?: boolean;
}

interface KaggleGeneratedVideo {
  dataUrl: string;
  filename: string;
  width: number;
  height: number;
  aspectRatio: '16:9' | '9:16';
  frames: number;
  seed: number;
  durationSec: number;
  kernelUrl: string;
}

declare global {
  interface KalaNodeRuntimeState {
    phase: 'checking' | 'download-comfy' | 'extract-comfy' | 'download-model' | 'starting' | 'ready' | 'error';
    progress: number;
    message: string;
    ready: boolean;
    error: string | null;
    installRoot: string;
    endpointUrl: string;
    deviceMode: string;
  }

  interface Window {
    kalaNode?: {
      getSecret: (key: 'wanRemoteToken' | 'kaggleCredentials') => Promise<{ value?: string; error?: string }>;
      setSecret: (key: 'wanRemoteToken' | 'kaggleCredentials', value: string) => Promise<{ ok: boolean; error?: string }>;
      deleteSecret: (key: 'wanRemoteToken' | 'kaggleCredentials') => Promise<{ ok: boolean; error?: string }>;
      saveMediaFile: (payload: { fileName: string; mimeType: string; bytes: Uint8Array }) => Promise<{ canceled: boolean; savedPath?: string; folderPath?: string; error?: string }>;
      getRuntimeState: () => Promise<KalaNodeRuntimeState>;
      retryRuntimeSetup: () => Promise<{ ok: boolean; error?: string }>;
      chooseRuntimeFolder: () => Promise<{ canceled: boolean; path?: string; error?: string }>;
      onRuntimeState: (callback: (state: KalaNodeRuntimeState) => void) => () => void;
      kaggleGetState: () => Promise<{ configured: boolean; username: string; error?: string }>;
      kaggleConnect: () => Promise<{ ok: boolean; username: string }>;
      kaggleGenerate: (payload: {
        prompt: string;
        negativePrompt: string;
        mode: 'text-to-video' | 'image-to-video';
        aspectRatio: '16:9' | '9:16';
        frames: number;
        seed: number;
        sourceImageDataUrl?: string;
      }) => Promise<KaggleGeneratedVideo>;
      kaggleTrainWanLora: (payload: {
        name: string;
        triggerToken: string;
        epochs: number;
        rank: number;
        previewPrompt: string;
        clips: Array<{ filename: string; caption: string; dataUrl: string }>;
      }) => Promise<{
        ok: boolean;
        loraFileName: string;
        previewDataUrl: string;
        kernelUrl: string;
        datasetId: string;
        triggerToken: string;
        rank: number;
        epochs: number;
      }>;
      kaggleOpenLoraFolder: () => Promise<{ ok: boolean; error?: string; path?: string }>;
      onKaggleState: (callback: (state: KaggleCloudProgress) => void) => () => void;
    };
  }
}
