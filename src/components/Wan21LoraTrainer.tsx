import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cloud,
  FolderOpen,
  LoaderCircle,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  Video,
} from 'lucide-react';
import type { MediaAsset } from '../types/studio';

interface Wan21LoraTrainerProps {
  galleryAssets: MediaAsset[];
  onAssetCreated: (asset: MediaAsset) => void;
  onOpenKaggle: () => void;
}

interface TrainingClip {
  id: string;
  title: string;
  dataUrl: string;
  caption: string;
  bytes: number;
  extension: string;
}

interface TrainingProgress {
  phase: string;
  progress: number;
  message: string;
  busy?: boolean;
}

const MAX_CLIP_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_CLIPS = 12;
const MIN_CLIPS = 3;

function dataUrlSize(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return 0;
  return Math.floor((dataUrl.length - comma - 1) * 3 / 4);
}

function videoExtension(dataUrl: string): string {
  const match = dataUrl.match(/^data:video\/(mp4|webm);base64,/i);
  return match ? match[1].toLowerCase() : '';
}

export const Wan21LoraTrainer: React.FC<Wan21LoraTrainerProps> = ({
  galleryAssets,
  onAssetCreated,
  onOpenKaggle,
}) => {
  const videoAssets = useMemo(
    () => galleryAssets.filter((asset) => asset.type === 'video'),
    [galleryAssets]
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [captions, setCaptions] = useState<Record<string, string>>({});
  const [name, setName] = useState('my-character');
  const [triggerToken, setTriggerToken] = useState('mychar');
  const [epochs, setEpochs] = useState(4);
  const [rank, setRank] = useState(16);
  const [previewPrompt, setPreviewPrompt] = useState(
    'mychar, a cinematic close-up portrait, natural subtle movement, realistic lighting, detailed face and clothing, slow camera push-in'
  );
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [runtimeReady, setRuntimeReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<TrainingProgress>({
    phase: 'idle',
    progress: 0,
    message: 'Choose your video clips to prepare a private Wan 2.1 LoRA training job.',
  });
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    loraFileName: string;
    previewDataUrl: string;
    kernelUrl: string;
    datasetId: string;
    triggerToken: string;
    rank: number;
    epochs: number;
  } | null>(null);
  const [openingFolder, setOpeningFolder] = useState(false);

  useEffect(() => {
    if (!window.kalaNode) return;
    let alive = true;
    window.kalaNode.kaggleGetState().then((state) => {
      if (alive) setConfigured(state.configured);
    }).catch(() => undefined);
    window.kalaNode.getRuntimeState().then((state) => {
      if (alive) setRuntimeReady(state.ready);
    }).catch(() => undefined);
    const unsubscribeRuntime = window.kalaNode.onRuntimeState((state) => {
      if (alive) setRuntimeReady(state.ready);
    });
    const unsubscribeKaggle = window.kalaNode.onKaggleState((state) => {
      if (!alive) return;
      setProgress(state);
      if (state.phase === 'error') setRunning(false);
    });
    return () => {
      alive = false;
      unsubscribeRuntime();
      unsubscribeKaggle();
    };
  }, []);

  useEffect(() => {
    setSelectedIds((current) => current.filter((id) => videoAssets.some((asset) => asset.id === id)));
  }, [videoAssets]);

  const selectedClips: TrainingClip[] = selectedIds
    .map((id) => videoAssets.find((asset) => asset.id === id))
    .filter((asset): asset is MediaAsset => Boolean(asset))
    .map((asset) => ({
      id: asset.id,
      title: asset.title,
      dataUrl: asset.dataUrl,
      caption: captions[asset.id] ?? asset.prompt ?? '',
      bytes: dataUrlSize(asset.dataUrl),
      extension: videoExtension(asset.dataUrl),
    }));

  const totalBytes = selectedClips.reduce((sum, clip) => sum + clip.bytes, 0);
  const invalidClip = selectedClips.find((clip) => !clip.extension || clip.bytes <= 0 || clip.bytes > MAX_CLIP_BYTES);
  const missingCaption = selectedClips.find((clip) => clip.caption.trim().length < 4);
  const canTrain = Boolean(
    window.kalaNode &&
    configured &&
    runtimeReady &&
    !running &&
    selectedClips.length >= MIN_CLIPS &&
    selectedClips.length <= MAX_CLIPS &&
    !invalidClip &&
    !missingCaption &&
    totalBytes <= MAX_TOTAL_BYTES &&
    name.trim() &&
    /^[A-Za-z0-9_]{2,48}$/.test(triggerToken.trim()) &&
    previewPrompt.trim().length >= 8 &&
    rightsConfirmed
  );

  const toggleClip = (asset: MediaAsset) => {
    setResult(null);
    setSelectedIds((current) => {
      if (current.includes(asset.id)) return current.filter((id) => id !== asset.id);
      if (current.length >= MAX_CLIPS) return current;
      setCaptions((old) => ({
        ...old,
        [asset.id]: old[asset.id] ?? asset.prompt ?? '',
      }));
      return [...current, asset.id];
    });
  };

  const startTraining = async () => {
    if (!window.kalaNode || !canTrain) return;
    setRunning(true);
    setError('');
    setResult(null);
    setProgress({ phase: 'preparing', progress: 2, message: 'Preparing secure Kaggle training upload...' });
    try {
      const connected = await window.kalaNode.kaggleConnect();
      if (!connected.ok) throw new Error('KalaNode could not verify your Kaggle account.');
      const trained = await window.kalaNode.kaggleTrainWanLora({
        name: name.trim(),
        triggerToken: triggerToken.trim(),
        epochs,
        rank,
        previewPrompt: previewPrompt.trim(),
        clips: selectedClips.map((clip) => ({
          filename: clip.title,
          caption: clip.caption.trim(),
          dataUrl: clip.dataUrl,
        })),
      });
      setResult(trained);
      if (trained.previewDataUrl) {
        const previewAsset: MediaAsset = {
          id: 'wan21-lora-preview-' + Date.now(),
          title: name.trim() + ' · Wan 2.1 LoRA preview',
          type: 'video',
          prompt: previewPrompt.trim(),
          createdAt: new Date().toISOString(),
          aspectRatio: '16:9',
          width: 640,
          height: 384,
          durationSec: 33 / 16,
          seed: 42,
          modelName: 'Wan 2.1 T2V 1.3B + ' + name.trim() + ' LoRA',
          dataUrl: trained.previewDataUrl,
          source: 'kaggle',
        };
        onAssetCreated(previewAsset);
      }
      setProgress({
        phase: 'complete',
        progress: 100,
        message: trained.previewDataUrl
          ? 'LoRA saved and a matching Wan 2.1 preview was added to your Gallery.'
          : 'LoRA saved. Preview rendering was unavailable, but the trained adapter is ready.',
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Wan 2.1 LoRA training failed.';
      setError(message);
      setProgress({ phase: 'error', progress: 0, message });
    } finally {
      setRunning(false);
    }
  };

  const openLoraFolder = async () => {
    if (!window.kalaNode) return;
    setOpeningFolder(true);
    try {
      const response = await window.kalaNode.kaggleOpenLoraFolder();
      if (!response.ok) setError(response.error || 'Could not open the local LoRA folder.');
    } finally {
      setOpeningFolder(false);
    }
  };

  return (
    <section className="rounded-xl border border-[#4A3B25] bg-[#181711] p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#E6B15F]">
            <Sparkles className="h-4 w-4" /> Free cloud LoRA alternative
          </div>
          <h2 className="text-lg font-semibold">Wan 2.1 · 1.3B LoRA Trainer</h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-[#9CA6B4]">
            Train a custom character or style adapter from your own clips on Kaggle GPU, then render a short preview with that exact LoRA.
          </p>
        </div>
        <span className="rounded-full border border-[#62502F] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#E7C17D]">T4 ×2 requested</span>
      </div>

      <div className="mt-4 rounded-lg border border-[#5B4A2D] bg-[#211D16] p-3">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E9B45D]" />
          <p className="text-xs leading-5 text-[#D4C4A5]">
            This is a <strong>Wan 2.1 T2V 1.3B</strong> LoRA, not a MiniMax H3 adapter and not compatible with the current Wan 2.2 5B renderer. Your clips are uploaded to a new private Kaggle dataset under your account. The private dataset remains in Kaggle after training; remove it there when you no longer need it. GPU quota, storage, queue time and memory are controlled by Kaggle.
          </p>
        </div>
      </div>

      {!window.kalaNode && (
        <div className="mt-4 rounded-md border border-[#794646] bg-[#2B1A1A] p-3 text-xs text-[#F0A2A2]">
          LoRA training is available in the installed Windows desktop app, not the browser preview.
        </div>
      )}

      {window.kalaNode && !configured && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#39414F] bg-[#171B22] p-3">
          <span className="text-xs text-[#C5CEDA]">Import your Kaggle credentials in Kaggle Cloud first.</span>
          <button type="button" onClick={onOpenKaggle} className="rounded-md bg-[#E59A2B] px-3 py-2 text-xs font-semibold text-[#171717]">
            Open Kaggle Cloud
          </button>
        </div>
      )}

      {window.kalaNode && configured && !runtimeReady && (
        <div className="mt-4 rounded-md border border-[#62502F] bg-[#211D16] p-3 text-xs text-[#E7C17D]">
          KalaNode AI Engine must be ready before it can use its embedded Python Kaggle connector. Open AI Render and wait until it is ready.
        </div>
      )}

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(300px,0.85fr)]">
        <div className="space-y-4">
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-[#D8DEE7]">Training clips from Gallery</label>
              <span className="text-[11px] tabular-nums text-[#9CA6B4]">{selectedClips.length}/12 selected · {(totalBytes / (1024 * 1024)).toFixed(1)} MB / 100 MB</span>
            </div>
            {videoAssets.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#4A4F59] p-4 text-center">
                <Video className="mx-auto mb-2 h-5 w-5 text-[#9CA6B4]" />
                <p className="text-xs text-[#9CA6B4]">Add 3–12 short training videos to Gallery first.</p>
              </div>
            ) : (
              <div className="max-h-[310px] space-y-2 overflow-y-auto pr-1">
                {videoAssets.map((asset) => {
                  const active = selectedIds.includes(asset.id);
                  const size = dataUrlSize(asset.dataUrl);
                  const ext = videoExtension(asset.dataUrl);
                  const tooLarge = !ext || size > MAX_CLIP_BYTES || size <= 0;
                  const blockedByCount = !active && selectedIds.length >= MAX_CLIPS;
                  return (
                    <div key={asset.id} className={'rounded-lg border p-3 ' + (active ? 'border-[#9C6A28] bg-[#282219]' : 'border-[#343B47] bg-[#1D2129]')}>
                      <label className="flex cursor-pointer items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={active}
                          disabled={tooLarge || blockedByCount || running}
                          onChange={() => toggleClip(asset)}
                          className="accent-[#E59A2B]"
                        />
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#303744] text-[#C2CBD7]">
                          <Video className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-[#E0E5EC]">{asset.title}</span>
                          <span className="block text-[10px] text-[#8993A2]">
                            {ext ? ext.toUpperCase() : 'Unsupported format'} · {(size / (1024 * 1024)).toFixed(1)} MB
                            {tooLarge ? ' · max 25 MB' : ''}
                          </span>
                        </span>
                      </label>
                      {active && (
                        <div className="mt-2 pl-6">
                          <label className="mb-1 block text-[10px] font-medium text-[#AEB8C6]">Caption / what happens in this clip</label>
                          <textarea
                            value={captions[asset.id] ?? asset.prompt ?? ''}
                            onChange={(event) => setCaptions((old) => ({ ...old, [asset.id]: event.target.value }))}
                            rows={2}
                            maxLength={700}
                            disabled={running}
                            className="w-full resize-y rounded-md border border-[#414958] bg-[#11151B] px-2.5 py-2 text-xs leading-5 text-[#F2F4F7] outline-none focus:border-[#E59A2B]"
                            placeholder="Describe the subject, clothing, action, camera and visual style..."
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {invalidClip && <p className="mt-2 text-[11px] text-[#E7B568]">Each clip must be an MP4 or WebM under 25 MB.</p>}
            {totalBytes > MAX_TOTAL_BYTES && <p className="mt-2 text-[11px] text-[#E7B568]">Compress or remove clips until their combined size is under 100 MB.</p>}
            {missingCaption && <p className="mt-2 text-[11px] text-[#E7B568]">Add a caption for every selected clip before training.</p>}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="wan-lora-name" className="mb-1.5 block text-xs font-medium text-[#D8DEE7]">LoRA name</label>
              <input id="wan-lora-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={36} disabled={running} className="w-full rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-xs text-[#F2F4F7]" />
            </div>
            <div>
              <label htmlFor="wan-lora-trigger" className="mb-1.5 block text-xs font-medium text-[#D8DEE7]">Trigger token</label>
              <input id="wan-lora-trigger" value={triggerToken} onChange={(event) => setTriggerToken(event.target.value)} maxLength={48} disabled={running} className="w-full rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-xs text-[#F2F4F7]" />
            </div>
            <div>
              <label htmlFor="wan-lora-epochs" className="mb-1.5 block text-xs font-medium text-[#D8DEE7]">Training epochs</label>
              <select id="wan-lora-epochs" value={epochs} onChange={(event) => setEpochs(Number(event.target.value))} disabled={running} className="w-full rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-xs text-[#F2F4F7]">
                <option value={4}>4 · faster first test</option>
                <option value={6}>6 · balanced</option>
                <option value={8}>8 · longer training</option>
              </select>
            </div>
            <div>
              <label htmlFor="wan-lora-rank" className="mb-1.5 block text-xs font-medium text-[#D8DEE7]">LoRA rank</label>
              <select id="wan-lora-rank" value={rank} onChange={(event) => setRank(Number(event.target.value))} disabled={running} className="w-full rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-xs text-[#F2F4F7]">
                <option value={8}>8 · light adapter</option>
                <option value={16}>16 · recommended start</option>
                <option value={32}>32 · larger adapter</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="wan-lora-preview" className="mb-1.5 block text-xs font-medium text-[#D8DEE7]">Preview prompt (uses the new trigger token)</label>
            <textarea id="wan-lora-preview" value={previewPrompt} onChange={(event) => setPreviewPrompt(event.target.value)} rows={3} maxLength={900} disabled={running} className="w-full resize-y rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-xs leading-5 text-[#F2F4F7]" />
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-lg border border-[#303744] bg-[#1B1F26] p-3">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[#E1E6EE]"><ShieldCheck className="h-4 w-4 text-[#79C9A2]" /> Private upload permission</div>
            <label className="flex items-start gap-2 text-xs leading-5 text-[#B6C0CD]">
              <input type="checkbox" checked={rightsConfirmed} onChange={(event) => setRightsConfirmed(event.target.checked)} disabled={running} className="mt-1 accent-[#E59A2B]" />
              I own these clips or have permission to upload and use them for private AI training on Kaggle.
            </label>
            <p className="mt-2 text-[10px] leading-4 text-[#7F8A99]">
              Kaggle receives the selected videos and caption files in a private dataset under your account. KalaNode does not make the dataset public. You can delete it later from Kaggle Datasets.
            </p>
          </div>

          <div className="rounded-lg border border-[#303744] bg-[#1B1F26] p-3">
            <h3 className="mb-2 text-xs font-semibold text-[#E1E6EE]">Training setup</h3>
            <div className="space-y-2 text-[11px] text-[#9CA6B4]">
              <div className="flex justify-between gap-2"><span>Base model</span><span className="text-[#DDE3EB]">Wan 2.1 T2V 1.3B</span></div>
              <div className="flex justify-between gap-2"><span>Training resolution</span><span className="text-[#DDE3EB]">640 × 384</span></div>
              <div className="flex justify-between gap-2"><span>Frames / clip</span><span className="text-[#DDE3EB]">33 · about 2 sec</span></div>
              <div className="flex justify-between gap-2"><span>Precision</span><span className="text-[#DDE3EB]">FP16</span></div>
              <div className="flex justify-between gap-2"><span>Trainer</span><span className="text-[#DDE3EB]">Musubi Tuner</span></div>
              <div className="flex justify-between gap-2"><span>GPU request</span><span className="text-[#DDE3EB]">Kaggle T4 ×2</span></div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void startTraining()}
            disabled={!canTrain}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#E59A2B] px-4 py-3 text-sm font-semibold text-[#141414] transition-colors hover:bg-[#F0AB42] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {running ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
            {running ? 'Training on Kaggle GPU...' : 'Train LoRA + Create Preview'}
          </button>
          {!rightsConfirmed && <p className="text-[10px] text-[#8993A2]">Confirm the private upload permission to enable training.</p>}

          <div className="rounded-lg border border-[#303744] bg-[#11151B] p-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#E1E6EE]">Cloud job status</span>
              <span className="font-mono tabular-nums text-[#E7B568]">{Math.max(0, Math.min(100, progress.progress || 0))}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-[#252B35]">
              <div className="h-full rounded-full bg-[#E59A2B] transition-all duration-500" style={{ width: Math.max(0, Math.min(100, progress.progress || 0)) + '%' }} />
            </div>
            <p className="mt-2 text-[11px] leading-5 text-[#AEB8C6]">{progress.message}</p>
            {error && <p role="alert" className="mt-2 rounded-md border border-[#794646] bg-[#2B1A1A] p-2 text-[11px] leading-5 text-[#F0A2A2]">{error}</p>}
          </div>

          {result && (
            <div className="rounded-lg border border-[#42604F] bg-[#17231C] p-3">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[#9BD3AE]"><Check className="h-4 w-4" /> Wan 2.1 LoRA saved</div>
              <p className="break-all text-[11px] text-[#D9E9DF]">{result.loraFileName}</p>
              <p className="mt-1 text-[10px] text-[#91AD9A]">Base: Wan 2.1 T2V 1.3B · Trigger: {result.triggerToken}</p>
              {result.datasetId && <p className="mt-1 break-all text-[10px] text-[#91AD9A]">Private dataset: {result.datasetId}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => void openLoraFolder()} disabled={openingFolder} className="inline-flex items-center gap-1.5 rounded-md border border-[#527A60] px-3 py-2 text-[11px] font-semibold text-[#B9E1C6] hover:bg-[#263D2D] disabled:opacity-40">
                  {openingFolder ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <FolderOpen className="h-3.5 w-3.5" />}
                  Open LoRA folder
                </button>
                {result.kernelUrl && <a href={result.kernelUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-md border border-[#527A60] px-3 py-2 text-[11px] font-semibold text-[#B9E1C6] hover:bg-[#263D2D]">View Kaggle run</a>}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
