export {};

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
      saveMediaFile: (payload: { fileName: string; mimeType: string; bytes: Uint8Array }) => Promise<{ canceled: boolean; savedPath?: string; folderPath?: string; error?: string }>;
      getRuntimeState: () => Promise<KalaNodeRuntimeState>;
      retryRuntimeSetup: () => Promise<{ ok: boolean; error?: string }>;
      chooseRuntimeFolder: () => Promise<{ canceled: boolean; path?: string; error?: string }>;
      onRuntimeState: (callback: (state: KalaNodeRuntimeState) => void) => () => void;
    };
  }
}
