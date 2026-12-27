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
      getSecret: (key: 'wanRemoteToken') => Promise<{ value?: string; error?: string }>;
      setSecret: (key: 'wanRemoteToken', value: string) => Promise<{ ok: boolean; error?: string }>;
      deleteSecret: (key: 'wanRemoteToken') => Promise<{ ok: boolean; error?: string }>;
      saveMediaFile: (payload: { fileName: string; mimeType: string; bytes: Uint8Array }) => Promise<{ canceled: boolean; savedPath?: string; folderPath?: string; error?: string }>;
      getRuntimeState: () => Promise<KalaNodeRuntimeState>;
      retryRuntimeSetup: () => Promise<{ ok: boolean; error?: string }>;
      chooseRuntimeFolder: () => Promise<{ canceled: boolean; path?: string; error?: string }>;
      onRuntimeState: (callback: (state: KalaNodeRuntimeState) => void) => () => void;
    };
  }
}
