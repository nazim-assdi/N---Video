import React, { useMemo, useState } from 'react';
import { Check, Copy, Pin, Plug, Search, Workflow } from 'lucide-react';
import type { ComfyBridgeConfig, ModelPack } from '../types/studio';
import { useDesktopRuntime } from '../hooks/useDesktopRuntime';

interface ModelHubProps {
  models: ModelPack[];
  pinnedIds: string[];
  onTogglePin: (id: string) => void;
  onUseModelWorkflow: (model: ModelPack) => void;
  bridgeConfig: ComfyBridgeConfig;
  onUpdateBridge: (cfg: ComfyBridgeConfig) => void;
}

const MODALITIES: ('All' | ModelPack['modality'])[] = ['All', 'Image', 'Video', 'Style', 'Control'];

export const ModelHub: React.FC<ModelHubProps> = ({
  models,
  pinnedIds,
  onTogglePin,
  onUseModelWorkflow,
  bridgeConfig,
  onUpdateBridge,
}) => {
  const [search, setSearch] = useState('');
  const [modality, setModality] = useState<'All' | ModelPack['modality']>('All');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [testingBridge, setTestingBridge] = useState(false);
  const [bridgeMessage, setBridgeMessage] = useState('');
  const runtime = useDesktopRuntime();

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return models.filter((model) => {
      if (modality !== 'All' && model.modality !== modality) return false;
      if (!query) return true;
      return (
        model.name.toLowerCase().includes(query) ||
        model.repoId.toLowerCase().includes(query) ||
        model.publisher.toLowerCase().includes(query) ||
        model.description.toLowerCase().includes(query) ||
        model.tags.some((tag) => tag.toLowerCase().includes(query))
      );
    });
  }, [models, search, modality]);

  const handleCopyRepo = async (repoId: string) => {
    try {
      await navigator.clipboard.writeText(repoId);
      setCopiedId(repoId);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      setCopiedId(repoId);
      setTimeout(() => setCopiedId(null), 1600);
    }
  };

  const handleTestBridge = async () => {
    setTestingBridge(true);
    setBridgeMessage('');
    try {
      const response = await fetch('/api/comfy/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpointUrl: bridgeConfig.endpointUrl }),
      });
      const payload = await response.json() as { error?: string; checkpoints?: string[] };
      if (!response.ok) throw new Error(payload.error || 'ComfyUI is not reachable.');
      const checkpoints = Array.isArray(payload.checkpoints) ? payload.checkpoints : [];
      onUpdateBridge({
        ...bridgeConfig,
        enabled: true,
        lastStatus: 'connected',
        lastCheckedAt: new Date().toISOString(),
      });
      setBridgeMessage('Connected · ' + checkpoints.length + ' checkpoint(s) detected. Open AI Render to generate.');
    } catch (error) {
      onUpdateBridge({
        ...bridgeConfig,
        enabled: false,
        lastStatus: 'unreachable',
        lastCheckedAt: new Date().toISOString(),
      });
      setBridgeMessage(error instanceof Error ? error.message : 'Could not connect to ComfyUI.');
    } finally {
      setTestingBridge(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] px-6 py-8 space-y-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between border-b border-[#2A303B] pb-6">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight text-[#F2F4F7]">Model Hub</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#9CA6B4]">
            Browse model reference cards and inspect models actually installed in your connected ComfyUI server. Reference cards are not downloaded weights.
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-[#9CA6B4]">
          {pinnedIds.length} pinned · {models.length} reference cards
        </div>
      </div>

      <section className="rounded-lg border border-[#2A303B] bg-[#16191F] p-5">
        {runtime.isDesktop ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#F2F4F7]">
              <Plug className="h-4 w-4 text-[#E59A2B]" aria-hidden="true" />
              KalaNode AI Engine
            </div>
            <p className="text-xs text-[#9CA6B4]">
              {runtime.state?.message || 'ComfyUI and its model are managed automatically by the desktop app.'}
            </p>
            {runtime.state && !runtime.state.ready && runtime.state.phase !== 'error' && (
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#0F1115]">
                <div className="h-full rounded-full bg-[#E59A2B] transition-all" style={{ width: runtime.state.progress + '%' }} />
              </div>
            )}
            {runtime.state?.phase === 'error' && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" onClick={() => void runtime.retry()} className="rounded-md bg-[#E59A2B] px-3 py-2 text-xs font-semibold text-[#121212]">Retry setup</button>
                <button type="button" onClick={() => void runtime.chooseFolder()} className="rounded-md border border-[#39414F] px-3 py-2 text-xs font-medium text-[#F2F4F7]">Choose storage</button>
              </div>
            )}
          </div>
        ) : (
          <>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#F2F4F7]">
              <Plug className="h-4 w-4 text-[#E59A2B]" aria-hidden="true" />
              ComfyUI Server Bridge
            </div>
            <p className="text-xs text-[#9CA6B4]">
              The app server proxies ComfyUI requests, so browser CORS flags are not needed. Use a local or private-LAN ComfyUI address.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label htmlFor="comfy-endpoint" className="sr-only">ComfyUI endpoint URL</label>
            <input
              id="comfy-endpoint"
              type="url"
              value={bridgeConfig.endpointUrl}
              onChange={(event) => {
                onUpdateBridge({ ...bridgeConfig, endpointUrl: event.target.value, enabled: false, lastStatus: 'untested' });
                setBridgeMessage('');
              }}
              className="w-60 rounded-md border border-[#2A303B] bg-[#0F1115] px-3 py-2 font-mono text-xs text-[#F2F4F7] focus:border-[#E59A2B]"
            />
            <button
              type="button"
              onClick={handleTestBridge}
              disabled={testingBridge}
              className="rounded-md border border-[#39414F] bg-[#1D2129] px-4 py-2 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              {testingBridge ? 'Checking...' : 'Test Connection'}
            </button>
          </div>
        </div>
        {(bridgeMessage || bridgeConfig.lastStatus !== 'untested') && (
          <p className="mt-3 text-xs text-[#9CA6B4]">
            {bridgeMessage || (bridgeConfig.lastStatus === 'connected' ? 'Connection was successful. Open AI Render to submit a real workflow.' : 'No ComfyUI server detected.')}
          </p>
        )}
          </>
        )}
      </section>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex w-fit items-center gap-1 overflow-x-auto rounded-md border border-[#2A303B] bg-[#16191F] p-1">
          {MODALITIES.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setModality(item)}
              className={'rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ' + (modality === item ? 'bg-[#1D2129] text-[#F2F4F7]' : 'text-[#9CA6B4] hover:text-[#F2F4F7]')}
            >
              {item}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#788291]" aria-hidden="true" />
          <label htmlFor="model-search" className="sr-only">Search models</label>
          <input
            id="model-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search repos, SDXL, Wan, FLUX..."
            className="w-full rounded-md border border-[#2A303B] bg-[#16191F] py-2 pl-9 pr-3 text-sm text-[#F2F4F7] placeholder:text-[#788291] focus:border-[#E59A2B]"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-lg border border-[#2A303B] bg-[#16191F] p-12 text-center">
          <p className="text-sm text-[#9CA6B4]">No model packs match your search filter.</p>
          <button
            type="button"
            onClick={() => { setSearch(''); setModality('All'); }}
            className="mt-4 rounded-md border border-[#39414F] px-4 py-2 text-xs font-medium text-[#F2F4F7] cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((model) => {
            const isPinned = pinnedIds.includes(model.id);
            return (
              <article key={model.id} className="flex flex-col justify-between rounded-lg border border-[#2A303B] bg-[#16191F] p-5 transition-colors hover:border-[#39414F]">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold text-[#F2F4F7]">{model.name}</h2>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#9CA6B4]">
                        <span>{model.publisher}</span><span aria-hidden="true">·</span><span>{model.modality}</span><span aria-hidden="true">·</span><span>{model.runtime}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={isPinned ? 'Unpin ' + model.name : 'Pin ' + model.name}
                      onClick={() => onTogglePin(model.id)}
                      className={'inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium shrink-0 cursor-pointer ' + (isPinned ? 'border-[#E59A2B] text-[#E59A2B]' : 'border-[#2A303B] text-[#9CA6B4] hover:text-[#F2F4F7]')}
                    >
                      <Pin className="h-3 w-3" aria-hidden="true" />{isPinned ? 'Pinned' : 'Pin'}
                    </button>
                  </div>
                  <p className="text-sm leading-relaxed text-[#9CA6B4]">{model.description}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-[11px] text-[#788291]">
                    <span>{model.format}</span><span aria-hidden="true">·</span><span>{model.vramNote}</span>
                  </div>
                </div>
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#2A303B] pt-4">
                  <button
                    type="button"
                    onClick={() => handleCopyRepo(model.repoId)}
                    className="inline-flex max-w-[240px] items-center gap-1.5 truncate font-mono text-xs text-[#9CA6B4] hover:text-[#F2F4F7] cursor-pointer"
                  >
                    {copiedId === model.repoId ? <Check className="h-3.5 w-3.5 shrink-0 text-[#7BD3A8]" /> : <Copy className="h-3.5 w-3.5 shrink-0" />}
                    <span className="truncate">{model.repoId}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onUseModelWorkflow(model)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#39414F] bg-[#1D2129] px-3 py-1.5 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] whitespace-nowrap cursor-pointer"
                  >
                    <Workflow className="h-3.5 w-3.5" aria-hidden="true" />Load Workflow
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
