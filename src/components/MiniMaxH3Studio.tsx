import React, { useMemo, useState } from 'react';
import { Wan21LoraTrainer } from './Wan21LoraTrainer';
import {
  AudioLines,
  Check,
  Clipboard,
  ExternalLink,
  FileJson,
  Film,
  Image as ImageIcon,
  Info,
  Layers3,
  ShieldAlert,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { MediaAsset } from '../types/studio';

interface MiniMaxH3StudioProps {
  galleryAssets: MediaAsset[];
  onAssetCreated: (asset: MediaAsset) => void;
  onOpenKaggle: () => void;
}

type H3Workflow = 'ref2va' | 'fl2va';

const COMMUNITY_LORAS = [
  {
    name: 'LightX2V H3 Turbo',
    publisher: 'LightX2V',
    detail: 'Community acceleration LoRA · 4 or 8 steps · FL2VA',
    url: 'https://huggingface.co/lightx2v/Minimax-h3-Turbo',
    tag: '4–8 steps',
  },
  {
    name: 'ModelTC H3 Turbo',
    publisher: 'ModelTC',
    detail: 'Community acceleration LoRA · use its matching workflow and base checkpoint',
    url: 'https://huggingface.co/ModelTC/Minimax-H3-Turbo',
    tag: 'Turbo',
  },
  {
    name: 'LarryVRH H3 Turbo',
    publisher: 'Community',
    detail: 'Community re-bake · check the exact checkpoint format before loading',
    url: 'https://huggingface.co/larryvrh/MiniMax-H3-Turbo-Lora',
    tag: 'Community',
  },
];

function buildReferenceBrief(prompt: string, workflow: H3Workflow, selectedAssets: MediaAsset[]) {
  const references = selectedAssets.map((asset) => ({
    title: asset.title,
    type: asset.type,
    note: asset.type === 'image' ? 'Use as a visual identity, subject or style reference.' : 'Use as a motion, camera or continuity reference.',
  }));
  return [
    'KALANODE · MINIMAX H3 REFERENCE BRIEF',
    'Workflow: ' + (workflow === 'ref2va' ? 'Reference-to-Audio-Video (Ref2VA)' : 'Text / First-Last-Frame-to-Audio-Video (FL2VA)'),
    '',
    'PROMPT',
    prompt.trim(),
    '',
    'SELECTED LOCAL REFERENCES',
    ...(references.length ? references.map((item, index) => (index + 1) + '. ' + item.title + ' (' + item.type + ') — ' + item.note) : ['No local Gallery references selected.']),
    '',
    'UPLOAD NOTE',
    'The selected Gallery file names are a planning list only. Upload the original files in the H3 app or your compatible ComfyUI workflow; KalaNode does not transmit them to MiniMax.',
  ].join('\n');
}

export const MiniMaxH3Studio: React.FC<MiniMaxH3StudioProps> = ({ galleryAssets, onAssetCreated, onOpenKaggle }) => {
  const [workflow, setWorkflow] = useState<H3Workflow>('ref2va');
  const [prompt, setPrompt] = useState('Keep the same character identity and clothing from the reference. Show the character crossing a rain-soaked old city street at blue hour. A slow cinematic tracking shot, natural body movement, subtle cloth motion, realistic wet reflections, expressive but restrained performance. Generate synchronized ambient rain, footsteps and distant city sound.');
  const [selectedAssets, setSelectedAssets] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [showAllLoras, setShowAllLoras] = useState(false);

  const availableReferences = useMemo(
    () => galleryAssets.filter((asset) => asset.type === 'image' || asset.type === 'video'),
    [galleryAssets]
  );
  const selected = availableReferences.filter((asset) => selectedAssets.includes(asset.id));
  const selectedImages = selected.filter((asset) => asset.type === 'image').length;
  const selectedVideos = selected.filter((asset) => asset.type === 'video').length;
  const canAddAsset = (asset: MediaAsset) => {
    if (selectedAssets.includes(asset.id)) return true;
    if (asset.type === 'image') return selectedImages < 9;
    return selectedVideos < 3;
  };

  const toggleAsset = (asset: MediaAsset) => {
    setSelectedAssets((current) => {
      if (current.includes(asset.id)) return current.filter((id) => id !== asset.id);
      if (!canAddAsset(asset)) return current;
      return [...current, asset.id];
    });
  };

  const copyBrief = async () => {
    const brief = buildReferenceBrief(prompt, workflow, selected);
    try {
      await navigator.clipboard.writeText(brief);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const exportBrief = () => {
    const brief = buildReferenceBrief(prompt, workflow, selected);
    const blob = new Blob([JSON.stringify({
      format: 'kalanode-minimax-h3-reference-brief',
      version: 1,
      workflow: workflow === 'ref2va' ? 'Ref2VA' : 'FL2VA',
      prompt: prompt.trim(),
      references: selected.map((asset) => ({ id: asset.id, title: asset.title, type: asset.type })),
      note: 'Reference metadata only. Original files must be uploaded to the selected H3 runtime by the user.',
      textBrief: brief,
    }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'KalaNode-MiniMax-H3-Reference-Brief.json';
    anchor.click();
    URL.revokeObjectURL(url);
    setDownloaded(true);
    window.setTimeout(() => setDownloaded(false), 1800);
  };

  const loras = showAllLoras ? COMMUNITY_LORAS : COMMUNITY_LORAS.slice(0, 2);

  return (
    <div className="min-h-full bg-[#0F1115] px-4 py-6 text-[#F2F4F7] md:px-6">
      <div className="mx-auto max-w-[1440px] space-y-6">
        <section className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-[#E6A13B]">
              <Sparkles className="h-4 w-4" /> MiniMax H3 Studio
            </div>
            <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Reference-driven video, audio and LoRA workflows</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-[#9CA6B4]">
              Build an H3 prompt and reference brief, explore community Turbo LoRAs, and open the official H3 workflow resources.
            </p>
          </div>
          <a
            href="https://hailuoai.video/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-md bg-[#E59A2B] px-4 py-2.5 text-sm font-semibold text-[#171717] hover:bg-[#F0AB42]"
          >
            Open Hailuo AI <ExternalLink className="h-4 w-4" />
          </a>
        </section>

        <section className="rounded-xl border border-amber-500/30 bg-[#211D17] p-4 md:p-5">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#E9B45D]" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#F3D39D]">Check H3 open-weight eligibility before downloading</h2>
              <p className="text-sm leading-6 text-[#D1C2A9]">
                MiniMax’s current open-weight terms exclude the United States, EU, UK and South Korea. Do not download or run H3 open weights or derived LoRAs where the license does not permit it. Hosted H3 API access is separate and requires a Pay-as-you-go entitlement; this Studio does not call a paid API or create charges.
              </p>
              <a href="https://design.minimax.io/h3" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-[#F3BD6B] hover:underline">
                Read current H3 license and regional FAQ <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-[#2A303B] bg-[#15181E] p-4">
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#AEB8C6]" />
            <p className="text-xs leading-5 text-[#929DAD]">
              Local H3 weights are not installed by KalaNode. They require tens of gigabytes of model storage and much more memory and GPU capacity than this 8 GB RAM PC provides. The open-weight route is only for license-eligible regions and compatible cloud or local hardware; this page will not silently download a large model.
            </p>
          </div>
        </section>

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.85fr)]">
          <section className="rounded-xl border border-[#2A303B] bg-[#15181E] p-4 md:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">H3 workflow builder</h2>
                <p className="mt-1 text-xs text-[#8993A2]">Prepare prompts and reference lists for an H3-compatible runtime.</p>
              </div>
              <span className="rounded-full border border-[#39414F] px-2.5 py-1 text-[11px] text-[#AEB8C6]">No API calls · No charges</span>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setWorkflow('ref2va')}
                className={'rounded-lg border p-3 text-left transition-colors ' + (workflow === 'ref2va' ? 'border-[#E59A2B] bg-[#2A2419]' : 'border-[#303744] bg-[#1B1F26] hover:border-[#596477]')}
              >
                <div className="flex items-center gap-2 text-sm font-semibold"><Layers3 className="h-4 w-4" /> Reference-to-Video</div>
                <p className="mt-1 text-xs leading-5 text-[#9CA6B4]">Identity, style, motion and scene references.</p>
              </button>
              <button
                type="button"
                onClick={() => setWorkflow('fl2va')}
                className={'rounded-lg border p-3 text-left transition-colors ' + (workflow === 'fl2va' ? 'border-[#E59A2B] bg-[#2A2419]' : 'border-[#303744] bg-[#1B1F26] hover:border-[#596477]')}
              >
                <div className="flex items-center gap-2 text-sm font-semibold"><Film className="h-4 w-4" /> Text / Frame-to-Video</div>
                <p className="mt-1 text-xs leading-5 text-[#9CA6B4]">Text prompt with optional first/last-frame control.</p>
              </button>
            </div>

            <label className="mb-2 block text-xs font-medium text-[#C8D0DB]" htmlFor="h3-prompt">Video direction and audio brief</label>
            <textarea
              id="h3-prompt"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              rows={8}
              maxLength={4000}
              placeholder="Describe subject, identity, action, environment, camera movement, lighting, sound effects, dialogue and music..."
              className="w-full resize-y rounded-lg border border-[#39414F] bg-[#0F1115] px-3 py-3 text-sm leading-6 text-[#F2F4F7] outline-none placeholder:text-[#657080] focus:border-[#E59A2B]"
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#788291]">
              <span>Tip: describe identity first, then action, camera, environment and audio.</span>
              <span>{prompt.length}/4000</span>
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <button type="button" onClick={copyBrief} disabled={!prompt.trim()} className="inline-flex items-center gap-2 rounded-md bg-[#E59A2B] px-3.5 py-2 text-xs font-semibold text-[#161616] hover:bg-[#F0AB42] disabled:opacity-40">
                {copied ? <Check className="h-4 w-4" /> : <Clipboard className="h-4 w-4" />}
                {copied ? 'Copied brief' : 'Copy H3 brief'}
              </button>
              <button type="button" onClick={exportBrief} disabled={!prompt.trim()} className="inline-flex items-center gap-2 rounded-md border border-[#39414F] bg-[#1D2129] px-3.5 py-2 text-xs font-semibold text-[#E0E5EC] hover:border-[#E59A2B] disabled:opacity-40">
                {downloaded ? <Check className="h-4 w-4" /> : <FileJson className="h-4 w-4" />}
                {downloaded ? 'Exported' : 'Export reference brief'}
              </button>
              <a href="https://docs.comfy.org/tutorials/video/minimax/minimax-h3-native" target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-md border border-[#39414F] px-3.5 py-2 text-xs font-semibold text-[#B9C3D0] hover:border-[#E59A2B]">
                Open ComfyUI guide <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
            <p className="mt-3 text-[11px] leading-5 text-[#768191]">
              Exported briefs contain reference filenames and descriptions only. KalaNode does not upload your Gallery media to Hailuo, MiniMax or any cloud service.
            </p>
          </section>

          <div className="space-y-5">
            <section className="rounded-xl border border-[#2A303B] bg-[#15181E] p-4 md:p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold">Gallery references</h2>
                  <p className="mt-1 text-xs text-[#8993A2]">Select files to include in the exported brief.</p>
                </div>
                <span className="rounded-full bg-[#242A34] px-2.5 py-1 text-xs tabular-nums text-[#D0D7E1]">{selected.length} selected</span>
              </div>
              <div className="mb-3 grid grid-cols-2 gap-2 text-[11px] text-[#929DAD]">
                <div className="rounded-md bg-[#1E232B] p-2"><ImageIcon className="mb-1 h-4 w-4" />{selectedImages}/9 images</div>
                <div className="rounded-md bg-[#1E232B] p-2"><Film className="mb-1 h-4 w-4" />{selectedVideos}/3 videos</div>
              </div>
              {availableReferences.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#39414F] p-4 text-center text-xs leading-5 text-[#8993A2]">
                  Your KalaNode Gallery is empty. Add images or videos to Gallery first.
                </div>
              ) : (
                <div className="max-h-[280px] space-y-1.5 overflow-y-auto pr-1">
                  {availableReferences.map((asset) => {
                    const active = selectedAssets.includes(asset.id);
                    const allowed = canAddAsset(asset);
                    return (
                      <label key={asset.id} className={'flex cursor-pointer items-center gap-2.5 rounded-lg border p-2 transition-colors ' + (active ? 'border-[#B47A29] bg-[#282219]' : 'border-transparent bg-[#1B1F26] hover:border-[#39414F]') + (!allowed ? ' opacity-45' : '')}>
                        <input type="checkbox" checked={active} disabled={!allowed} onChange={() => toggleAsset(asset)} className="accent-[#E59A2B]" />
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#2A303B] text-[#AEB8C6]">
                          {asset.type === 'image' ? <ImageIcon className="h-4 w-4" /> : <Film className="h-4 w-4" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-[#DCE2EA]">{asset.title}</span>
                          <span className="block text-[10px] uppercase tracking-wide text-[#7F8A99]">{asset.type}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
              <p className="mt-3 text-[11px] leading-5 text-[#788291]">H3 Ref2VA supports up to 9 image references, 3 video references and 3 audio references in its official API/workflow. Audio can be added later in the H3 runtime.</p>
            </section>

            <section className="rounded-xl border border-[#2A303B] bg-[#15181E] p-4 md:p-5">
              <div className="mb-3 flex items-center gap-2">
                <Zap className="h-4 w-4 text-[#E6A13B]" />
                <h2 className="text-base font-semibold">Community Turbo LoRA library</h2>
              </div>
              <p className="mb-3 text-xs leading-5 text-[#8993A2]">These are community adapter projects, not standalone video models. They need a compatible H3 base checkpoint and runtime.</p>
              <div className="space-y-2">
                {loras.map((lora) => (
                  <a key={lora.name} href={lora.url} target="_blank" rel="noreferrer" className="flex items-start justify-between gap-2 rounded-lg border border-[#303744] bg-[#1B1F26] p-3 hover:border-[#9C6A28]">
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-[#E2E7EF]">{lora.name}</span>
                      <span className="mt-1 block text-[11px] leading-5 text-[#8D98A8]">{lora.detail}</span>
                    </span>
                    <span className="shrink-0 rounded-full bg-[#2C261C] px-2 py-1 text-[10px] text-[#E7B568]">{lora.tag}</span>
                  </a>
                ))}
              </div>
              <button type="button" onClick={() => setShowAllLoras((value) => !value)} className="mt-3 text-xs font-medium text-[#E6B15F] hover:underline">
                {showAllLoras ? 'Show fewer adapters' : 'Show all community adapters'}
              </button>
              <a href="https://github.com/MiniMax-AI/awesome-minimax-h3-integration" target="_blank" rel="noreferrer" className="mt-3 flex items-center gap-1 text-xs text-[#9CA6B4] hover:text-[#F2F4F7]">
                Full H3 community index <ExternalLink className="h-3 w-3" />
              </a>
            </section>
          </div>
        </div>

        <Wan21LoraTrainer
          galleryAssets={galleryAssets}
          onAssetCreated={onAssetCreated}
          onOpenKaggle={onOpenKaggle}
        />

        <section className="grid gap-3 md:grid-cols-3">
          <a href="https://hailuoai.video/" target="_blank" rel="noreferrer" className="rounded-xl border border-[#2A303B] bg-[#15181E] p-4 hover:border-[#9C6A28]">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><Sparkles className="h-4 w-4 text-[#E6A13B]" /> Hailuo AI app</div>
            <p className="text-xs leading-5 text-[#8993A2]">Try hosted MiniMax video tools. Free credits or limits depend on the account and current offer.</p>
            <span className="mt-3 inline-flex items-center gap-1 text-xs text-[#E6B15F]">Open Hailuo <ExternalLink className="h-3 w-3" /></span>
          </a>
          <a href="https://github.com/shootthesound/Fizgig" target="_blank" rel="noreferrer" className="rounded-xl border border-[#2A303B] bg-[#15181E] p-4 hover:border-[#9C6A28]">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><Layers3 className="h-4 w-4 text-[#E6A13B]" /> Fizgig LoRA Trainer</div>
            <p className="text-xs leading-5 text-[#8993A2]">Open-source training studio listed in the H3 community ecosystem. Training still needs a compatible GPU and eligible H3 base weights.</p>
            <span className="mt-3 inline-flex items-center gap-1 text-xs text-[#E6B15F]">View trainer <ExternalLink className="h-3 w-3" /></span>
          </a>
          <a href="https://design.minimax.io/h3" target="_blank" rel="noreferrer" className="rounded-xl border border-[#2A303B] bg-[#15181E] p-4 hover:border-[#9C6A28]">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><Info className="h-4 w-4 text-[#E6A13B]" /> H3 model & license guide</div>
            <p className="text-xs leading-5 text-[#8993A2]">Check up-to-date regions, open-weight downloads, local requirements and hosted API options before use.</p>
            <span className="mt-3 inline-flex items-center gap-1 text-xs text-[#E6B15F]">Read official guide <ExternalLink className="h-3 w-3" /></span>
          </a>
        </section>

        <section className="rounded-lg border border-[#2A303B] bg-[#11151B] p-4">
          <div className="flex items-start gap-2">
            <AudioLines className="mt-0.5 h-4 w-4 shrink-0 text-[#AEB8C6]" />
            <p className="text-xs leading-5 text-[#929DAD]">
              Turbo trade-off: 4-step adapters are fastest, but can soften audio or smear fast motion. For Reference-to-Video, aggressive 4-step Turbo can weaken identity and pose matching; start without Turbo for the closest reference match, or test 6–8 steps with the adapter's recommended strength. Do not stack distillation adapters unless the workflow explicitly supports it.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
};
