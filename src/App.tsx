/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { Cloud, Play, Sparkles } from 'lucide-react';
import type {
  ComfyBridgeConfig,
  MediaAsset,
  ModelPack,
  StudioView,
  WorkflowDocument,
} from './types/studio';
import { MODEL_PACKS, STARTER_ASSETS } from './data/models';
import { STARTER_WORKFLOWS } from './utils/workflowEngine';
import {
  DEFAULT_BRIDGE_CONFIG,
  deleteAsset,
  loadAssets,
  loadSetting,
  loadWorkflows,
  saveAsset,
  saveSetting,
  saveWorkflow,
} from './utils/offlineDb';
import { WorkflowCanvas } from './components/WorkflowCanvas';
import { ImageStudio } from './components/ImageStudio';
import { ComfyUIStudio } from './components/ComfyUIStudio';
import { VideoStudio } from './components/VideoStudio';
import { ModelHub } from './components/ModelHub';
import { GalleryView } from './components/GalleryView';
import { KaggleCloudStudio } from './components/KaggleCloudStudio';
import { MiniMaxH3Studio } from './components/MiniMaxH3Studio';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';

const NAV_ITEMS: { id: StudioView; label: string }[] = [
  { id: 'workflows', label: 'Workflows' },
  { id: 'image', label: 'Image Studio' },
  { id: 'ai-render', label: 'AI Render' },
  { id: 'video', label: 'Video Studio' },
  { id: 'models', label: 'Models' },
  { id: 'gallery', label: 'Gallery' },
];

export default function App() {
  const [view, setView] = useState<StudioView>(() => window.kalaNode ? 'ai-render' : 'workflows');
  const [workflows, setWorkflows] = useState<WorkflowDocument[]>(STARTER_WORKFLOWS);
  const [activeWorkflowId, setActiveWorkflowId] = useState<string>(STARTER_WORKFLOWS[0].id);
  const [assets, setAssets] = useState<MediaAsset[]>(STARTER_ASSETS);
  const [pinnedModelIds, setPinnedModelIds] = useState<string[]>(
    MODEL_PACKS.filter((m) => m.pinned).map((m) => m.id)
  );
  const [bridgeConfig, setBridgeConfig] = useState<ComfyBridgeConfig>(DEFAULT_BRIDGE_CONFIG);
  const [wanRemoteUrl, setWanRemoteUrl] = useState('');
  const [wanRemoteToken, setWanRemoteToken] = useState('');

  const [videoSeedImage, setVideoSeedImage] = useState<string | undefined>(undefined);
  const [videoSeedPrompt, setVideoSeedPrompt] = useState<string | undefined>(undefined);
  const [runTrigger, setRunTrigger] = useState(0);

  useEffect(() => {
    loadAssets().then((items) => setAssets(items));
    loadSetting<string>('wan_remote_url', '').then(setWanRemoteUrl);
    if (window.kalaNode) {
      window.kalaNode.getSecret('wanRemoteToken').then((result) => {
        if (result.value) setWanRemoteToken(result.value);
      }).catch(() => undefined);
    }
    loadWorkflows().then((wfs) => {
      if (wfs.length > 0) setWorkflows(wfs);
    });
    loadSetting<string[]>(
      'pinned_models',
      MODEL_PACKS.filter((m) => m.pinned).map((m) => m.id)
    ).then((ids) => setPinnedModelIds(ids));
    loadSetting<ComfyBridgeConfig>('comfy_bridge', DEFAULT_BRIDGE_CONFIG).then(async (cfg) => {
      try {
        const response = await fetch('/api/runtime/config');
        const runtime = await response.json() as { desktop?: boolean; endpointUrl?: string };
        setBridgeConfig({
          ...cfg,
          endpointUrl: runtime.desktop && runtime.endpointUrl ? runtime.endpointUrl : cfg.endpointUrl,
        });
      } catch {
        setBridgeConfig(cfg);
      }
    });
  }, []);

  const handleUpdateWorkflow = (updated: WorkflowDocument) => {
    setWorkflows((prev) => {
      const exists = prev.some((w) => w.id === updated.id);
      return exists ? prev.map((w) => (w.id === updated.id ? updated : w)) : [...prev, updated];
    });
    setActiveWorkflowId(updated.id);
    saveWorkflow(updated);
  };

  const handleAssetCreated = (asset: MediaAsset) => {
    setAssets((prev) => [asset, ...prev.filter((a) => a.id !== asset.id)]);
    saveAsset(asset);
  };

  const handleDeleteAsset = (id: string) => {
    setAssets((prev) => prev.filter((a) => a.id !== id));
    deleteAsset(id);
  };

  const handleTogglePinModel = (id: string) => {
    setPinnedModelIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      saveSetting('pinned_models', next);
      return next;
    });
  };

  const handleUpdateBridge = (cfg: ComfyBridgeConfig) => {
    setBridgeConfig(cfg);
    saveSetting('comfy_bridge', cfg);
  };

  const handleUpdateWanRemoteUrl = (url: string) => {
    setWanRemoteUrl(url);
    saveSetting('wan_remote_url', url);
  };

  const handleUpdateWanRemoteToken = async (token: string) => {
    if (window.kalaNode) {
      const result = await window.kalaNode.setSecret('wanRemoteToken', token);
      if (!result.ok) throw new Error(result.error || 'Could not save the encrypted Remote GPU token.');
    }
    setWanRemoteToken(token);
  };

  const handleAnimateImage = (imageUrl: string, prompt?: string) => {
    setVideoSeedImage(imageUrl);
    if (prompt) setVideoSeedPrompt(prompt);
    setView('video');
  };

  const handleSendToWorkflow = (imageUrl: string, prompt: string) => {
    const img2vid = workflows.find((w) => w.id === 'wf_img2vid_cinema') ?? workflows[0];
    const updated: WorkflowDocument = {
      ...img2vid,
      updatedAt: new Date().toISOString(),
      nodes: img2vid.nodes.map((n) => {
        if (n.kind === 'image_source') {
          return {
            ...n,
            outputAssetUrl: imageUrl,
            outputAssetType: 'image',
            params: { ...n.params, imageUrl, label: 'From Studio' },
          };
        }
        if (n.kind === 'prompt') {
          return { ...n, params: { ...n.params, prompt } };
        }
        return n;
      }),
    };
    handleUpdateWorkflow(updated);
    setView('workflows');
  };

  const handleUseModelWorkflow = (model: ModelPack) => {
    const target = workflows.find((w) => w.id === model.workflowPresetId) ?? workflows[0];
    const updated: WorkflowDocument = {
      ...target,
      updatedAt: new Date().toISOString(),
      nodes: target.nodes.map((n) => {
        if (n.kind === 'checkpoint') {
          return {
            ...n,
            params: { ...n.params, modelName: model.name, style: model.recommendedStyle },
          };
        }
        if (n.kind === 'color_grade') {
          return { ...n, params: { ...n.params, grade: model.recommendedGrade } };
        }
        if (n.kind === 'motion_ctrl' && model.recommendedMotion) {
          return { ...n, params: { ...n.params, motion: model.recommendedMotion } };
        }
        return n;
      }),
    };
    handleUpdateWorkflow(updated);
    setView('workflows');
  };

  const handlePrimaryHeaderAction = () => {
    if (view === 'workflows') setRunTrigger((current) => current + 1);
    else setView('workflows');
  };

  return (
    <div className="min-h-screen bg-[#0F1115] text-[#F2F4F7] flex flex-col">
      <div className="sticky top-0 z-30 bg-[#111316]/95 backdrop-blur-sm">
        <header className="flex h-14 md:h-16 items-center justify-between gap-8 border-b border-[#2A303B] px-4 md:px-6">
          <button
            type="button"
            onClick={() => setView('workflows')}
            className="inline-flex items-center gap-2 font-display text-lg font-bold tracking-tight text-[#F2F4F7] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img src="/icon.svg" alt="" className="h-8 w-8 object-contain" />
            <span>KalaNode</span>
          </button>

          <nav aria-label="Studio navigation" className="hidden md:flex items-center gap-5">
            {NAV_ITEMS.map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
                  className={'relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ' + (active ? 'text-[#F2F4F7]' : 'text-[#9CA6B4] hover:text-[#F2F4F7]')}
                >
                  {item.label}
                  {active && <span className="absolute inset-x-0 -bottom-[17px] h-[2px] bg-[#E59A2B]" aria-hidden="true" />}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setView('minimax-h3')}
              aria-label="Open MiniMax H3 Studio"
              className={'inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ' + (view === 'minimax-h3' ? 'border-[#E59A2B] bg-[#2A2419] text-[#F3BD6B]' : 'border-[#39414F] bg-[#1D2129] text-[#D8DEE7] hover:border-[#E59A2B] hover:text-[#F3BD6B]')}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              MiniMax H3
            </button>
            <button
              type="button"
              onClick={() => setView('minimax-h3')}
              aria-label="Open MiniMax H3 Studio"
              className={'inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ' + (view === 'minimax-h3' ? 'border-[#E59A2B] bg-[#2A2419] text-[#F3BD6B]' : 'border-[#39414F] bg-[#1D2129] text-[#D8DEE7] hover:border-[#E59A2B] hover:text-[#F3BD6B]')}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              MiniMax H3
            </button>
            <button
              type="button"
              onClick={() => setView('kaggle')}
              aria-label="Open Kaggle Cloud"
              className={'inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ' + (view === 'kaggle' ? 'border-[#E59A2B] bg-[#2A2419] text-[#F3BD6B]' : 'border-[#39414F] bg-[#1D2129] text-[#D8DEE7] hover:border-[#E59A2B] hover:text-[#F3BD6B]')}
            >
              <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
              Kaggle Cloud
            </button>
            <button
              type="button"
              onClick={handlePrimaryHeaderAction}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#E59A2B] px-4 py-2 text-xs font-semibold text-[#121212] transition-colors hover:bg-[#F0AB42] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {view === 'workflows' ? <><Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />Run Workflow</> : 'Open Graph'}
            </button>
          </div>
        </header>

        <nav aria-label="Mobile studio navigation" className="flex md:hidden h-10 items-center gap-1 overflow-x-auto border-b border-[#2A303B] bg-[#16191F] px-3">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              className={'rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ' + (view === item.id ? 'bg-[#1D2129] text-[#E59A2B]' : 'text-[#9CA6B4]')}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setView('kaggle')}
            className={'rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ' + (view === 'kaggle' ? 'bg-[#1D2129] text-[#E59A2B]' : 'text-[#9CA6B4]')}
          >
            Kaggle Cloud
          </button>
          <button
            type="button"
            onClick={() => setView('minimax-h3')}
            className={'rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ' + (view === 'minimax-h3' ? 'bg-[#1D2129] text-[#E59A2B]' : 'text-[#9CA6B4]')}
          >
            MiniMax H3
          </button>
        </nav>
      </div>

      <main className="flex-1">
        {view === 'workflows' && (
          <WorkflowCanvas
            workflows={workflows}
            activeWorkflowId={activeWorkflowId}
            onSelectWorkflow={setActiveWorkflowId}
            onUpdateWorkflow={handleUpdateWorkflow}
            onAssetCreated={handleAssetCreated}
            onOpenInVideoStudio={(imageUrl) => handleAnimateImage(imageUrl)}
            galleryAssets={assets}
            runTrigger={runTrigger}
          />
        )}

        {view === 'image' && (
          <ImageStudio
            galleryAssets={assets}
            onAssetCreated={handleAssetCreated}
            onAnimateImage={handleAnimateImage}
            onSendToWorkflow={handleSendToWorkflow}
          />
        )}

        {view === 'ai-render' && (
          <ComfyUIStudio
            bridgeConfig={bridgeConfig}
            onUpdateBridge={handleUpdateBridge}
            onAssetCreated={handleAssetCreated}
          />
        )}

        {view === 'video' && (
          <VideoStudio
            galleryAssets={assets}
            initialImageUrl={videoSeedImage}
            initialPrompt={videoSeedPrompt}
            onAssetCreated={handleAssetCreated}
            wanRemoteUrl={wanRemoteUrl}
            wanRemoteToken={wanRemoteToken}
          />
        )}

        {view === 'models' && (
          <ModelHub
            models={MODEL_PACKS}
            pinnedIds={pinnedModelIds}
            onTogglePin={handleTogglePinModel}
            onUseModelWorkflow={handleUseModelWorkflow}
            bridgeConfig={bridgeConfig}
            onUpdateBridge={handleUpdateBridge}
            wanRemoteUrl={wanRemoteUrl}
            onUpdateWanRemoteUrl={handleUpdateWanRemoteUrl}
            wanRemoteToken={wanRemoteToken}
            onUpdateWanRemoteToken={handleUpdateWanRemoteToken}
          />
        )}

        {view === 'gallery' && (
          <GalleryView
            assets={assets}
            onDeleteAsset={handleDeleteAsset}
            onAssetCreated={handleAssetCreated}
            onAnimateImage={handleAnimateImage}
            onGoCreate={() => setView('image')}
          />
        )}

        {view === 'minimax-h3' && (
          <MiniMaxH3Studio galleryAssets={assets} />
        )}

        {view === 'kaggle' && (
          <KaggleCloudStudio
            galleryAssets={assets}
            onAssetCreated={handleAssetCreated}
          />
        )}
      </main>

      {view !== 'workflows' && (
        <footer className="border-t border-[#2A303B] bg-[#111316] px-6 py-4">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 text-xs text-[#788291]">
            <span>KalaNode · ComfyUI outputs and local renders are archived in your Gallery</span>
            <PWAInstallButton compact />
          </div>
        </footer>
      )}

      <OfflineBanner />
    </div>
  );
}
