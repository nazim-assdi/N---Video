import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, DownloadCloud, FileKey2, Film, ImagePlus, LoaderCircle, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import type { MediaAsset } from '../types/studio';

interface KaggleCloudStudioProps {
  galleryAssets: MediaAsset[];
  onAssetCreated: (asset: MediaAsset) => void;
}

interface KaggleProgress {
  phase: string;
  progress: number;
  message: string;
  busy?: boolean;
}

async function makeSmallImageDataUrl(dataUrl: string): Promise<string> {
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('The selected Gallery image could not be opened.'));
    image.src = dataUrl;
  });
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 832 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not prepare the selected image.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.78);
}

export const KaggleCloudStudio: React.FC<KaggleCloudStudioProps> = ({
  galleryAssets,
  onAssetCreated,
}) => {
  const imageAssets = useMemo(() => galleryAssets.filter((asset) => asset.type === 'image'), [galleryAssets]);
  const [isDesktop, setIsDesktop] = useState(Boolean(window.kalaNode));
  const [configured, setConfigured] = useState(false);
  const [runtimeReady, setRuntimeReady] = useState(false);
  const [runtimeMessage, setRuntimeMessage] = useState('Preparing KalaNode AI Engine...');
  const [username, setUsername] = useState('');
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [mode, setMode] = useState<'text-to-video' | 'image-to-video'>('text-to-video');
  const [prompt, setPrompt] = useState('A cinematic close-up of a lone red fox walking through a quiet snowy pine forest at dawn, soft falling snow, natural animal movement, gentle tracking camera, realistic winter light');
  const [negativePrompt, setNegativePrompt] = useState('blurry, flicker, duplicate subject, deformed body, extra limbs, text, watermark, oversaturated, low quality');
  const [selectedImageId, setSelectedImageId] = useState(imageAssets[0]?.id || '');
  const [frames, setFrames] = useState(49);
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 2147483647));
  const [progress, setProgress] = useState<KaggleProgress>({
    phase: 'idle',
    progress: 0,
    message: 'Connect Kaggle to start a private GPU render.',
  });
  const [error, setError] = useState('');
  const [latestVideo, setLatestVideo] = useState<string | null>(null);
  const [kernelUrl, setKernelUrl] = useState('');
  const credentialInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIsDesktop(Boolean(window.kalaNode));
    if (!window.kalaNode) return;
    let alive = true;
    window.kalaNode.kaggleGetState().then((result) => {
      if (!alive) return;
      setConfigured(result.configured);
      setUsername(result.username || '');
      if (result.error) setError(result.error);
      if (!result.configured) setConnected(false);
    }).catch((cause) => {
      if (!alive) return;
      setConfigured(false);
      setConnected(false);
      setError(cause instanceof Error ? cause.message : 'Could not read saved Kaggle credentials.');
    });
    const updateRuntime = (state: KalaNodeRuntimeState) => {
      if (!alive) return;
      setRuntimeReady(state.ready);
      setRuntimeMessage(state.ready ? 'KalaNode AI Engine ready' : state.message);
    };
    window.kalaNode.getRuntimeState().then(updateRuntime).catch(() => undefined);
    const unsubscribeRuntime = window.kalaNode.onRuntimeState(updateRuntime);
    const unsubscribe = window.kalaNode.onKaggleState((state) => {
      if (!alive) return;
      setProgress(state);
    });
    return () => {
      alive = false;
      unsubscribe();
      unsubscribeRuntime();
    };
  }, []);

  useEffect(() => {
    if (!imageAssets.some((asset) => asset.id === selectedImageId)) setSelectedImageId(imageAssets[0]?.id || '');
  }, [imageAssets, selectedImageId]);

  const selectedImage = imageAssets.find((asset) => asset.id === selectedImageId) || imageAssets[0] || null;

  const handleConnect = async () => {
    if (!window.kalaNode) return;
    if (!configured) {
      setConnected(false);
      setError('Import a valid kaggle.json file before connecting to Kaggle.');
      return;
    }
    if (!runtimeReady) {
      setError('KalaNode AI Engine is still preparing. Connect when its status becomes ready.');
      return;
    }
    setConnecting(true);
    setConnected(false);
    setError('');
    try {
      const result = await window.kalaNode.kaggleConnect();
      setConfigured(true);
      setConnected(true);
      setUsername(result.username);
      setProgress({
        phase: 'connected',
        progress: 100,
        message: 'Connected to Kaggle as ' + result.username + '.',
      });
    } catch (cause) {
      setConnected(false);
      const message = cause instanceof Error ? cause.message : 'Could not connect to Kaggle.';
      if (/credentials|kaggle\.json/i.test(message)) setConfigured(false);
      setError(message);
    } finally {
      setConnecting(false);
    }
  };

  const handleImportCredentials = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !window.kalaNode) return;
    setError('');
    try {
      if (file.size > 16 * 1024) throw new Error('The kaggle.json file is unexpectedly large.');
      const parsed = JSON.parse(await file.text()) as { username?: unknown; key?: unknown };
      if (typeof parsed.username !== 'string' || typeof parsed.key !== 'string') {
        throw new Error('This is not a valid Kaggle API credentials file.');
      }
      const usernameValue = parsed.username.trim();
      const keyValue = parsed.key.trim();
      if (!/^[a-zA-Z0-9_-]{2,80}$/.test(usernameValue)) {
        throw new Error('The Kaggle username is missing or invalid in this kaggle.json file.');
      }
      if (keyValue.length < 8 || keyValue.length > 512) {
        throw new Error('The Kaggle API key is missing or invalid in this kaggle.json file.');
      }
      const saved = await window.kalaNode.setSecret('kaggleCredentials', JSON.stringify({
        username: usernameValue,
        key: keyValue,
      }));
      if (!saved.ok) throw new Error(saved.error || 'Could not store Kaggle credentials securely.');
      setConfigured(true);
      setConnected(false);
      setUsername(usernameValue);
      setProgress({
        phase: 'saved',
        progress: 0,
        message: 'Credentials saved securely. Click Connect Kaggle to verify your account.',
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not import Kaggle credentials.');
    }
  };

  const handleGenerate = async () => {
    if (!window.kalaNode) return;
    if (!connected) {
      setError('Connect your Kaggle account first.');
      return;
    }
    if (!prompt.trim()) {
      setError('Enter a prompt before generating.');
      return;
    }
    if (mode === 'image-to-video' && !selectedImage) {
      setError('Add an image to your KalaNode Gallery first.');
      return;
    }

    setGenerating(true);
    setError('');
    setLatestVideo(null);
    setKernelUrl('');
    try {
      const sourceImageDataUrl = mode === 'image-to-video' && selectedImage
        ? await makeSmallImageDataUrl(selectedImage.dataUrl)
        : undefined;
      const result = await window.kalaNode.kaggleGenerate({
        prompt: prompt.trim(),
        negativePrompt: negativePrompt.trim(),
        mode,
        aspectRatio,
        frames,
        seed,
        sourceImageDataUrl,
      });
      const asset: MediaAsset = {
        id: 'kaggle_' + Date.now(),
        title: 'Wan 2.2 · ' + prompt.trim().slice(0, 42),
        type: 'video',
        prompt: prompt.trim(),
        createdAt: new Date().toISOString(),
        aspectRatio: result.aspectRatio,
        width: result.width,
        height: result.height,
        durationSec: result.durationSec,
        seed: result.seed,
        modelName: 'Wan 2.2 TI2V-5B · Kaggle GPU',
        dataUrl: result.dataUrl,
        source: 'kaggle',
      };
      onAssetCreated(asset);
      setLatestVideo(result.dataUrl);
      setKernelUrl(result.kernelUrl || '');
      setProgress({
        phase: 'completed',
        progress: 100,
        message: 'Wan 2.2 video generated and saved to your KalaNode Gallery.',
      });
      setSeed(Math.floor(Math.random() * 2147483647));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Kaggle video generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  if (!isDesktop) {
    return (
      <div className="mx-auto max-w-[900px] px-6 py-12">
        <section className="rounded-xl border border-[#2A303B] bg-[#16191F] p-8 text-center">
          <Cloud className="mx-auto h-9 w-9 text-[#E59A2B]" />
          <h1 className="mt-4 text-xl font-semibold text-[#F2F4F7]">Kaggle Cloud requires KalaNode for Windows</h1>
          <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-[#9CA6B4]">
            The integrated Kaggle connector uses KalaNode’s protected desktop credential storage and embedded Python runtime.
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1180px] px-5 py-7 md:px-7 space-y-6">
      <div className="flex flex-col gap-3 border-b border-[#2A303B] pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="flex items-center gap-2 text-[#E59A2B]">
            <Cloud className="h-5 w-5" />
            <span className="text-xs font-semibold uppercase tracking-[0.18em]">Cloud GPU</span>
          </div>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[#F2F4F7]">Kaggle · Wan 2.2</h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#9CA6B4]">
            Generate real AI video on a Kaggle GPU. Finished MP4 files are added directly to your local Gallery.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-md border border-[#2A303B] bg-[#16191F] px-3 py-2 text-xs text-[#D8DEE7]">
          <ShieldCheck className="h-4 w-4 text-[#79C9A2]" />
          Private Kaggle kernel · No public tunnel
        </div>
      </div>

      <section className="rounded-lg border border-[#2A303B] bg-[#16191F] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#F2F4F7]">Kaggle account</h2>
            <p className="mt-1 text-xs text-[#9CA6B4]">
              {configured ? 'Valid API credentials are stored encrypted on this Windows PC.' : 'Import a valid Kaggle API key first. KalaNode keeps it encrypted on this PC.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input ref={credentialInput} type="file" accept="application/json,.json" className="hidden" onChange={(event) => void handleImportCredentials(event)} />
            <button
              type="button"
              onClick={() => credentialInput.current?.click()}
              disabled={connecting || generating}
              className="inline-flex items-center gap-2 rounded-md border border-[#39414F] bg-[#1D2129] px-3 py-2 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] disabled:opacity-50"
            >
              <FileKey2 className="h-3.5 w-3.5" />
              {configured ? 'Change kaggle.json' : 'Import kaggle.json'}
            </button>
            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={!configured || !runtimeReady || connecting || generating}
              className="inline-flex items-center gap-2 rounded-md bg-[#E59A2B] px-4 py-2 text-xs font-semibold text-[#121212] hover:bg-[#F0AB42] disabled:opacity-50"
            >
              {connecting ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              {connecting ? 'Connecting...' : !runtimeReady ? 'AI Engine preparing...' : connected ? 'Reconnect' : 'Connect Kaggle'}
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className={connected ? 'text-[#79C9A2]' : 'text-[#9CA6B4]'}>
            {connected ? 'Connected as ' + username : configured ? 'Credentials saved · Click Connect Kaggle to verify' : 'Kaggle credentials missing · Import kaggle.json first'}
          </span>
          <a href="https://www.kaggle.com/settings/api" target="_blank" rel="noreferrer" className="text-[#E59A2B] hover:underline">
            Get API credentials from Kaggle
          </a>
        </div>
        <p className="text-[11px] leading-relaxed text-[#788291]">
          Download the API credentials JSON from Kaggle Settings → API. Your key is only used for Kaggle API calls and is never added to the private video kernel. The prompt and selected reference image are sent to your private Kaggle kernel.
        </p>
        <p className={'text-[11px] ' + (runtimeReady ? 'text-[#79C9A2]' : 'text-[#E5B15B]')}>{runtimeMessage}</p>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(300px,0.7fr)]">
        <section className="rounded-lg border border-[#2A303B] bg-[#16191F] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-[#F2F4F7]">Video generation</h2>
            <span className="rounded bg-[#252B34] px-2 py-1 text-[10px] font-medium text-[#D8DEE7]">Wan 2.2 TI2V · 5B</span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setMode('text-to-video')} className={'rounded-md border px-3 py-2.5 text-xs font-medium ' + (mode === 'text-to-video' ? 'border-[#E59A2B] bg-[#2A2419] text-[#F3BD6B]' : 'border-[#39414F] bg-[#1D2129] text-[#9CA6B4]')}>
              <Film className="mr-2 inline h-3.5 w-3.5" />Text to Video
            </button>
            <button type="button" onClick={() => setMode('image-to-video')} className={'rounded-md border px-3 py-2.5 text-xs font-medium ' + (mode === 'image-to-video' ? 'border-[#E59A2B] bg-[#2A2419] text-[#F3BD6B]' : 'border-[#39414F] bg-[#1D2129] text-[#9CA6B4]')}>
              <ImagePlus className="mr-2 inline h-3.5 w-3.5" />Image to Video
            </button>
          </div>

          <div>
            <label htmlFor="kaggle-prompt" className="mb-1.5 block text-xs font-medium text-[#D8DEE7]">Prompt</label>
            <textarea id="kaggle-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={4} maxLength={1200} placeholder="Describe the video you want..." className="w-full resize-y rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-sm leading-relaxed text-[#F2F4F7] placeholder:text-[#687383] focus:border-[#E59A2B]" />
            <div className="mt-1 text-right text-[10px] text-[#788291]">{prompt.length}/1200</div>
          </div>

          <div>
            <label htmlFor="kaggle-negative" className="mb-1.5 block text-xs font-medium text-[#D8DEE7]">Negative prompt</label>
            <textarea id="kaggle-negative" value={negativePrompt} onChange={(event) => setNegativePrompt(event.target.value)} rows={2} maxLength={800} className="w-full resize-y rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-xs leading-relaxed text-[#F2F4F7] focus:border-[#E59A2B]" />
          </div>

          {mode === 'image-to-video' && (
            <div>
              <label htmlFor="kaggle-source-image" className="mb-1.5 block text-xs font-medium text-[#D8DEE7]">Source image from Gallery</label>
              <select id="kaggle-source-image" value={selectedImageId} onChange={(event) => setSelectedImageId(event.target.value)} disabled={imageAssets.length === 0} className="w-full rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-xs text-[#F2F4F7]">
                {imageAssets.length === 0 ? <option value="">No Gallery images available</option> : imageAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.title}</option>)}
              </select>
              {selectedImage && <img src={selectedImage.dataUrl} alt={selectedImage.title} className="mt-3 max-h-40 rounded-md border border-[#39414F] object-contain" />}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="kaggle-aspect" className="mb-1.5 block text-xs font-medium text-[#D8DEE7]">Video format</label>
              <select id="kaggle-aspect" value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value as '16:9' | '9:16')} className="w-full rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-xs text-[#F2F4F7]">
                <option value="16:9">Landscape · 832 × 480</option>
                <option value="9:16">Portrait · 480 × 832</option>
              </select>
            </div>
            <div>
              <label htmlFor="kaggle-duration" className="mb-1.5 block text-xs font-medium text-[#D8DEE7]">Clip length</label>
              <select id="kaggle-duration" value={frames} onChange={(event) => setFrames(Number(event.target.value))} className="w-full rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-xs text-[#F2F4F7]">
                <option value={49}>About 2 seconds · 49 frames</option>
                <option value={73}>About 3 seconds · 73 frames</option>
                <option value={97}>About 4 seconds · 97 frames</option>
              </select>
            </div>
            <div>
              <label htmlFor="kaggle-seed" className="mb-1.5 block text-xs font-medium text-[#D8DEE7]">Seed</label>
              <input id="kaggle-seed" type="number" min={0} value={seed} onChange={(event) => setSeed(Math.max(0, Number(event.target.value) || 0))} className="w-full rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-xs text-[#F2F4F7]" />
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={!connected || generating || !prompt.trim() || (mode === 'image-to-video' && !selectedImage)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#E59A2B] px-4 py-3 text-sm font-semibold text-[#121212] transition-colors hover:bg-[#F0AB42] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {generating ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {generating ? 'Rendering on Kaggle GPU...' : 'Generate Wan 2.2 Video'}
          </button>
        </section>

        <div className="space-y-5">
          <section className="rounded-lg border border-[#2A303B] bg-[#16191F] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#F2F4F7]">Cloud job status</h2>
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-[#D8DEE7]">{progress.phase || 'idle'}</span>
              <span className="font-mono tabular-nums text-[#E59A2B]">{Math.max(0, Math.min(100, progress.progress || 0))}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-[#0F1115]">
              <div className="h-full rounded-full bg-[#E59A2B] transition-all duration-500" style={{ width: Math.max(0, Math.min(100, progress.progress || 0)) + '%' }} />
            </div>
            <p className="text-xs leading-relaxed text-[#9CA6B4]">{progress.message}</p>
            {error && <p role="alert" className="rounded-md border border-[#794646] bg-[#2B1A1A] px-3 py-2 text-xs leading-relaxed text-[#F0A2A2]">{error}</p>}
            {kernelUrl && <a href={kernelUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-[#E59A2B] hover:underline"><DownloadCloud className="h-3.5 w-3.5" />View private Kaggle job</a>}
          </section>

          <section className="rounded-lg border border-[#2A303B] bg-[#16191F] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#F2F4F7]">Render settings</h2>
            <div className="space-y-2 text-xs text-[#9CA6B4]">
              <div className="flex justify-between gap-3"><span>Model</span><span className="text-[#D8DEE7]">Wan 2.2 TI2V-5B</span></div>
              <div className="flex justify-between gap-3"><span>Cloud GPU</span><span className="text-[#D8DEE7]">Kaggle NVIDIA T4</span></div>
              <div className="flex justify-between gap-3"><span>Resolution</span><span className="text-[#D8DEE7]">{aspectRatio === '9:16' ? '480 × 832' : '832 × 480'}</span></div>
              <div className="flex justify-between gap-3"><span>Frame rate</span><span className="text-[#D8DEE7]">24 FPS</span></div>
              <div className="flex justify-between gap-3"><span>Steps</span><span className="text-[#D8DEE7]">20</span></div>
            </div>
            <p className="border-t border-[#2A303B] pt-3 text-[11px] leading-relaxed text-[#788291]">
              First run downloads roughly 17 GB of model files. Kaggle sessions are temporary, so a fresh session may need to download the models again. GPU availability and weekly quota are controlled by Kaggle.
            </p>
          </section>

          {latestVideo && (
            <section className="rounded-lg border border-[#2A303B] bg-[#16191F] p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F2F4F7]"><Film className="h-4 w-4 text-[#79C9A2]" />Generated video</div>
              <video src={latestVideo} controls loop className="w-full rounded-md bg-black" />
              <p className="text-xs text-[#79C9A2]">Automatically saved in Gallery → Videos.</p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
