import { useEffect, useState } from 'react';

export interface DesktopRuntimeState {
  phase: 'checking' | 'download-comfy' | 'extract-comfy' | 'download-model' | 'starting' | 'ready' | 'error';
  progress: number;
  message: string;
  ready: boolean;
  error: string | null;
  installRoot: string;
  endpointUrl: string;
  deviceMode: string;
}

export function useDesktopRuntime() {
  const [state, setState] = useState<DesktopRuntimeState | null>(null);

  useEffect(() => {
    const bridge = window.kalaNode;
    if (!bridge) return;

    let active = true;
    bridge.getRuntimeState().then((next) => {
      if (active) setState(next);
    }).catch(() => undefined);

    const unsubscribe = bridge.onRuntimeState((next) => {
      if (active) setState(next);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const retry = async () => {
    const result = await window.kalaNode?.retryRuntimeSetup();
    if (result && !result.ok && result.error) {
      setState((current) => current ? { ...current, phase: 'error', ready: false, error: result.error || 'Setup failed.', message: result.error || 'Setup failed.' } : current);
    }
  };

  const chooseFolder = async () => {
    const result = await window.kalaNode?.chooseRuntimeFolder();
    if (result && result.error) {
      setState((current) => current ? { ...current, phase: 'error', ready: false, error: result.error || 'Could not use this folder.', message: result.error || 'Could not use this folder.' } : current);
    }
    return result;
  };

  return {
    isDesktop: Boolean(window.kalaNode),
    state,
    retry,
    chooseFolder,
  };
}
