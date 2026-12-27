import React, { useMemo, useState } from 'react';
import { Check, Copy, Pin, Plug, Search, Workflow } from 'lucide-react';
import type { ComfyBridgeConfig, ModelPack } from '../types/studio';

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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models.filter((m) => {
      if (modality !== 'All' && m.modality !== modality) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.repoId.toLowerCase().includes(q) ||
        m.publisher.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.tags.some((t) => t.toLowerCase().includes(q))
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
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const url = bridgeConfig.endpointUrl.replace(/\/+$/, '');
      const res = await fetch(`${url}/system_stats`, { signal: controller.signal });
      clearTimeout(timeout);
      onUpdateBridge({
        ...bridgeConfig,
        lastStatus: res.ok ? 'connected' : 'unreachable',
        lastCheckedAt: new Date().toISOString(),
      });
    } catch {
      onUpdateBridge({
        ...bridgeConfig,
        lastStatus: 'unreachable',
        lastCheckedAt: new Date().toISOString(),
      });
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
            Browse built-in offline synthesis profiles alongside open-weight Hugging Face image and video checkpoints ready for local ComfyUI desktop bridges.
          </p>
        </div>

        <div className="text-xs font-mono tabular-nums text-[#9CA6B4]">
          {pinnedIds.length} pinned offline · {models.length} models listed
        </div>
      </div>

      {/* Local ComfyUI Bridge Configuration */}
      <section className="rounded-lg border border-[#2A303B] bg-[#16191F] p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#F2F4F7]">
              <Plug className="h-4 w-4 text-[#E59A2B]" aria-hidden="true" />
              Local ComfyUI Desktop Bridge
            </div>
            <p className="text-xs text-[#9CA6B4]">
              Optional: connect a native ComfyUI server running on your own GPU (with <span className="font-mono">--enable-cors-header</span>) to dispatch SafeTensors or GGUF weights. Built-in offline engines work with zero GPU setup.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label htmlFor="comfy-endpoint" className="sr-only">
              Local ComfyUI endpoint URL
            </label>
            <input
              id="comfy-endpoint"
              type="url"
              value={bridgeConfig.endpointUrl}
              onChange={(e) =>
                onUpdateBridge({
                  ...bridgeConfig,
                  endpointUrl: e.target.value,
                  lastStatus: 'untested',
                })
              }
              className="w-60 rounded-md border border-[#2A303B] bg-[#0F1115] px-3 py-2 font-mono text-xs text-[#F2F4F7] focus:border-[#E59A2B]"
            />
            <button
              type="button"
              onClick={handleTestBridge}
              disabled={testingBridge}
              className="rounded-md border border-[#39414F] bg-[#1D2129] px-4 py-2 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] whitespace-nowrap cursor-pointer"
            >
              {testingBridge ? 'Checking...' : 'Test Connection'}
            </button>
          </div>
        </div>

        {bridgeConfig.lastStatus !== 'untested' && (
          <p className="mt-3 text-xs text-[#9CA6B4]">
            {bridgeConfig.lastStatus === 'connected'
              ? `Connected to ${bridgeConfig.endpointUrl}. Native GPU workflows are reachable.`
              : `No local server detected at ${bridgeConfig.endpointUrl}. KalaNode continues using built-in offline image and WebM video engines.`}
          </p>
        )}
      </section>

      {/* Filter & Search Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 rounded-md border border-[#2A303B] bg-[#16191F] p-1 w-fit overflow-x-auto">
          {MODALITIES.map((mod) => (
            <button
              key={mod}
              type="button"
              onClick={() => setModality(mod)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                modality === mod
                  ? 'bg-[#1D2129] text-[#F2F4F7]'
                  : 'text-[#9CA6B4] hover:text-[#F2F4F7]'
              }`}
            >
              {mod}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#788291]"
            aria-hidden="true"
          />
          <label htmlFor="model-search" className="sr-only">
            Search models
          </label>
          <input
            id="model-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search repos, Wan 2.1, FLUX, LUT..."
            className="w-full rounded-md border border-[#2A303B] bg-[#16191F] pl-9 pr-3 py-2 text-sm text-[#F2F4F7] placeholder:text-[#788291] focus:border-[#E59A2B]"
          />
        </div>
      </div>

      {/* Model Cards Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-lg border border-[#2A303B] bg-[#16191F] p-12 text-center">
          <p className="text-sm text-[#9CA6B4]">No model packs match your search filter.</p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setModality('All');
            }}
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
              <article
                key={model.id}
                className="flex flex-col justify-between rounded-lg border border-[#2A303B] bg-[#16191F] p-5 transition-colors hover:border-[#39414F]"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold text-[#F2F4F7]">{model.name}</h2>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#9CA6B4]">
                        <span>{model.publisher}</span>
                        <span aria-hidden="true">·</span>
                        <span>{model.modality}</span>
                        <span aria-hidden="true">·</span>
                        <span>{model.runtime}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      aria-label={isPinned ? `Unpin ${model.name}` : `Pin ${model.name} offline`}
                      onClick={() => onTogglePin(model.id)}
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium shrink-0 cursor-pointer ${
                        isPinned
                          ? 'border-[#E59A2B] text-[#E59A2B]'
                          : 'border-[#2A303B] text-[#9CA6B4] hover:text-[#F2F4F7]'
                      }`}
                    >
                      <Pin className="h-3 w-3" aria-hidden="true" />
                      {isPinned ? 'Pinned' : 'Pin'}
                    </button>
                  </div>

                  <p className="text-sm leading-relaxed text-[#9CA6B4]">{model.description}</p>

                  <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-[11px] text-[#788291]">
                    <span>{model.format}</span>
                    <span aria-hidden="true">·</span>
                    <span>{model.vramNote}</span>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#2A303B] pt-4">
                  <button
                    type="button"
                    onClick={() => handleCopyRepo(model.repoId)}
                    className="inline-flex items-center gap-1.5 font-mono text-xs text-[#9CA6B4] hover:text-[#F2F4F7] truncate max-w-[240px] cursor-pointer"
                  >
                    {copiedId === model.repoId ? (
                      <Check className="h-3.5 w-3.5 text-[#7BD3A8] shrink-0" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="truncate">{model.repoId}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onUseModelWorkflow(model)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#1D2129] border border-[#39414F] px-3 py-1.5 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] whitespace-nowrap cursor-pointer"
                  >
                    <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
                    Load Workflow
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
