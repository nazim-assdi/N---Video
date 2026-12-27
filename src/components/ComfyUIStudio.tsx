import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Dices, Image as ImageIcon, RefreshCw, Server, Upload, WandSparkles } from 'lucide-react';
import type { AspectRatio, ComfyBridgeConfig, MediaAsset } from '../types/studio';
import { generateComfyImage, getComfyStatus, type ComfyStatus } from '../utils/comfyClient';
import { useDesktopRuntime } from '../hooks/useDesktopRuntime';
import { saveMediaToDisk } from '../utils/mediaDownload';

interface ComfyUIStudioProps {
  bridgeConfig: ComfyBridgeConfig;
  onUpdateBridge: (config: ComfyBridgeConfig) => void;
  onAssetCreated: (asset: MediaAsset) => void;
}

const RATIOS: AspectRatio[] = ['16:9', '1:1', '4:3', '9:16'];

function dimensionsFor(base: number, ratio: AspectRatio): { width: number; height: number } {
  const dimensions: Record<AspectRatio, [number, number]> = {
    '16:9': [16, 9],
    '1:1': [1, 1],
    '4:3': [4, 3],
    '9:16': [9, 16],
  };
  const [rw, rh] = dimensions[ratio];
  const width = rw >= rh ? base : Math.round((base * rw / rh) / 8) * 8;
  const height = rh >= rw ? base : Math.round((base * rh / rw) / 8) * 8;
  return { width, height };
}

function readImageSize(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth || 1024, height: image.naturalHeight || 1024 });
    image.onerror = () => resolve({ width: 1024, height: 1024 });
    image.src = dataUrl;
  });
}

export const ComfyUIStudio: React.FC<ComfyUIStudioProps> = ({
  bridgeConfig,
  onUpdateBridge,
  onAssetCreated,
}) => {
  const runtime = useDesktopRuntime();
  const [status, setStatus] = useState<ComfyStatus | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [checkpoint, setCheckpoint] = useState('');
  const [prompt, setPrompt] = useState('A breathtaking cinematic photograph of a remote alpine lake at blue hour, dramatic mountain silhouettes, delicate atmospheric mist, natural color, refined composition, realistic details');
  const [negativePrompt, setNegativePrompt] = useState('low quality, blurry, distorted anatomy, extra limbs, text, watermark, logo, oversaturated, plastic skin');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [resolution, setResolution] = useState(() => window.kalaNode ? 512 : 1024);
  const [steps, setSteps] = useState(() => window.kalaNode ? 20 : 28);
  const [cfg, setCfg] = useState(6.5);
  const [sampler, setSampler] = useState('dpmpp_2m');
  const [scheduler, setScheduler] = useState('karras');
  const [seed, setSeed] = useState(48291);
  const [denoise, setDenoise] = useState(0.55);
  const [referenceImage, setReferenceImage] = useState<string | undefined>();
  const [stage, setStage] = useState('');
  const [activeImage, setActiveImage] = useState<string | null>(null);
  const [latestImages, setLatestImages] = useState<Array<{ dataUrl: string; filename: string }>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadStatus = async (quiet = false) => {
    if (!quiet) setIsChecking(true);
    setConnectionError(null);
    try {
      const next = await getComfyStatus(bridgeConfig.endpointUrl);
      setStatus(next);
      setCheckpoint((current) => current && next.checkpoints.includes(current) ? current : (next.checkpoints[0] || current));
      setSampler((current) => next.samplers.includes(current) ? current : (next.samplers.includes('dpmpp_2m') ? 'dpmpp_2m' : (next.samplers[0] || 'euler')));
      setScheduler((current) => next.schedulers.includes(current) ? current : (next.schedulers.includes('karras') ? 'karras' : (next.schedulers[0] || 'normal')));
      onUpdateBridge({
        ...bridgeConfig,
        enabled: true,
        lastStatus: 'connected',
        lastCheckedAt: new Date().toISOString(),
      });
    } catch (error) {
      setStatus(null);
      const message = error instanceof Error ? error.message : 'Could not connect to ComfyUI.';
      setConnectionError(message);
      onUpdateBridge({
        ...bridgeConfig,
        enabled: false,
        lastStatus: 'unreachable',
        lastCheckedAt: new Date().toISOString(),
      });
    } finally {
      if (!quiet) setIsChecking(false);
    }
  };

  useEffect(() => {
    if (runtime.isDesktop && !runtime.state?.ready) return;
    void loadStatus(true);
    return () => abortRef.current?.abort();
  }, [bridgeConfig.endpointUrl, runtime.isDesktop, runtime.state?.ready]);

  const handleReferenceUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setConnectionError('Use a PNG, JPEG, or WebP reference image.');
      event.target.value = '';
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setConnectionError('Reference image must be 12 MB or smaller.');
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setReferenceImage(reader.result);
        setConnectionError(null);
      }
    };
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const handleGenerate = async () => {
    if (!status?.connected) {
      setConnectionError('Connect to ComfyUI first. Check the server address in Model Hub.');
      return;
    }
    if (!checkpoint.trim()) {
      setConnectionError('No checkpoint is selected. Add an SD 1.5 or SDXL checkpoint to ComfyUI/models/checkpoints, then refresh.');
      return;
    }
    if (!prompt.trim()) {
      setConnectionError('Enter a prompt before generating.');
      return;
    }

    setIsGenerating(true);
    setConnectionError(null);
    setLatestImages([]);
    setStage('Preparing your ComfyUI workflow...');
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const size = dimensionsFor(resolution, aspectRatio);
      const result = await generateComfyImage(
        bridgeConfig.endpointUrl,
        {
          checkpoint,
          prompt: prompt.trim(),
          negativePrompt: negativePrompt.trim(),
          width: size.width,
          height: size.height,
          steps,
          cfg,
          seed,
          sampler,
          scheduler,
          sourceImageDataUrl: referenceImage,
          denoise,
        },
        setStage,
        controller.signal
      );

      setLatestImages(result.images);
      for (let index = 0; index < result.images.length; index += 1) {
        const output = result.images[index];
        const actualSize = await readImageSize(output.dataUrl);
        const firstLine = prompt.split(',')[0].trim();
        const titleBase = firstLine.slice(0, 36).replace(/\s+\S*$/, '').trim() || 'ComfyUI Render';
        const asset: MediaAsset = {
          id: 'comfy_' + result.promptId + '_' + index,
          title: titleBase + (result.images.length > 1 ? ' ' + (index + 1) : ''),
          type: 'image',
          prompt: prompt.trim(),
          createdAt: new Date().toISOString(),
          aspectRatio,
          width: actualSize.width,
          height: actualSize.height,
          seed,
          modelName: checkpoint,
          dataUrl: output.dataUrl,
          source: 'comfyui',
        };
        onAssetCreated(asset);
        if (index === 0) setActiveImage(output.dataUrl);
      }
      setStage('Completed · ' + result.images.length + ' image(s) saved to Gallery.');
    } catch (error) {
      setConnectionError(error instanceof Error ? error.message : 'ComfyUI generation failed.');
      setStage('');
    } finally {
      setIsGenerating(false);
      abortRef.current = null;
    }
  };

  const size = dimensionsFor(resolution, aspectRatio);
  const device = status?.systemStats?.devices?.[0];
  const deviceLabel = device?.name || device?.type || status?.systemStats?.system?.os || 'ComfyUI server';
  const vramFreeGiB = typeof device?.vram_free === 'number' ? (device.vram_free / (1024 ** 3)).toFixed(1) : null;
  const vramTotalGiB = typeof device?.vram_total === 'number' ? (device.vram_total / (1024 ** 3)).toFixed(1) : null;

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-8">
      <div className="flex flex-col gap-4 border-b border-[#2A303B] pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <WandSparkles className="h-5 w-5 text-[#E59A2B]" aria-hidden="true" />
            <h1 className="text-2xl font-semibold tracking-tight text-[#F2F4F7]">AI Render · ComfyUI</h1>
          </div>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#9CA6B4]">
            Real checkpoint-based generation through the ComfyUI execution API. Text-to-image and image-to-image outputs are saved to your local Gallery.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={isChecking || isGenerating}
          className="inline-flex items-center justify-center gap-2 rounded-md border border-[#39414F] bg-[#1D2129] px-4 py-2 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] disabled:opacity-60"
        >
          <RefreshCw className={'h-3.5 w-3.5 ' + (isChecking ? 'animate-spin' : '')} />
          {isChecking ? 'Checking...' : 'Refresh ComfyUI'}
        </button>
      </div>

      {runtime.isDesktop && runtime.state && !runtime.state.ready && (
        <section className="space-y-3 rounded-lg border border-[#39414F] bg-[#16191F] p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-[#F2F4F7]">
                {runtime.state.phase === 'error' ? 'AI Engine setup needs attention' : 'Preparing your AI Engine'}
              </div>
              <p className="mt-1 text-xs text-[#9CA6B4]">{runtime.state.message}</p>
            </div>
            {runtime.state.phase !== 'error' && <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-[#E59A2B]" />}
          </div>
          {runtime.state.phase !== 'error' && (
            <div className="h-2 overflow-hidden rounded-full bg-[#0F1115]">
              <div className="h-full rounded-full bg-[#E59A2B] transition-all" style={{ width: runtime.state.progress + '%' }} />
            </div>
          )}
          {runtime.state.phase === 'error' && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void runtime.retry()} className="rounded-md bg-[#E59A2B] px-3 py-2 text-xs font-semibold text-[#121212]">Retry setup</button>
              <button type="button" onClick={() => void runtime.chooseFolder()} className="rounded-md border border-[#39414F] px-3 py-2 text-xs font-medium text-[#F2F4F7]">Choose AI storage</button>
            </div>
          )}
          <p className="text-[11px] text-[#788291]">ComfyUI and the SD 1.5 model are installed automatically. This first-time setup needs an internet connection and about 9 GB of free storage.</p>
        </section>
      )}

      <div className="flex flex-col gap-3 rounded-lg border border-[#2A303B] bg-[#16191F] p-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3">
          <Server className="h-5 w-5 text-[#E59A2B]" />
          <div>
            <div className="text-sm font-semibold text-[#F2F4F7]">
              {status?.connected ? 'ComfyUI connected' : 'ComfyUI not connected'}
            </div>
            <div className="mt-0.5 text-xs text-[#9CA6B4]">
              {runtime.isDesktop ? 'Managed automatically by KalaNode' : bridgeConfig.endpointUrl + ' · ' + (status?.connected ? deviceLabel : 'Configure the endpoint in Model Hub')}
            </div>
          </div>
        </div>
        {status?.connected && (
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#9CA6B4]">
            <span className="inline-flex items-center gap-1.5 text-[#7BD3A8]"><CheckCircle2 className="h-3.5 w-3.5" /> API ready</span>
            {runtime.isDesktop && <span>KalaNode managed · {runtime.state?.deviceMode || 'CPU'}</span>}
            <span>{status.checkpoints.length} checkpoint(s)</span>
            <span>{status.samplers.length} sampler(s)</span>
            {vramFreeGiB && vramTotalGiB && <span>{vramFreeGiB} / {vramTotalGiB} GiB VRAM free</span>}
          </div>
        )}
      </div>

      {connectionError && (
        <div className="rounded-md border border-[#8A4D45] bg-[#2A1A1A] px-4 py-3 text-sm text-[#F2B6AC]">
          {connectionError}
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[410px_1fr]">
        <section className="space-y-5 rounded-lg border border-[#2A303B] bg-[#16191F] p-5">
          <div>
            <label htmlFor="comfy-checkpoint" className="block text-xs font-medium text-[#9CA6B4]">Checkpoint</label>
            {status?.checkpoints.length ? (
              <select
                id="comfy-checkpoint"
                value={checkpoint}
                onChange={(event) => setCheckpoint(event.target.value)}
                className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-3 py-2.5 text-sm text-[#F2F4F7]"
              >
                {status.checkpoints.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            ) : (
              <input
                id="comfy-checkpoint"
                value={checkpoint}
                onChange={(event) => setCheckpoint(event.target.value)}
                placeholder="e.g. sd_xl_base_1.0.safetensors"
                className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-3 py-2.5 text-sm text-[#F2F4F7]"
              />
            )}
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#788291]">Choose an installed SD 1.5 or SDXL checkpoint. This app does not pretend to download model weights.</p>
          </div>

          <div className="space-y-2">
            <label htmlFor="comfy-prompt" className="block text-xs font-medium text-[#9CA6B4]">Positive prompt</label>
            <textarea
              id="comfy-prompt"
              rows={5}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              className="w-full rounded-md border border-[#2A303B] bg-[#0F1115] p-3 text-sm leading-relaxed text-[#F2F4F7]"
            />
          </div>

          <div>
            <label htmlFor="comfy-negative" className="block text-xs font-medium text-[#9CA6B4]">Negative prompt</label>
            <textarea
              id="comfy-negative"
              rows={2}
              value={negativePrompt}
              onChange={(event) => setNegativePrompt(event.target.value)}
              className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] p-3 text-xs leading-relaxed text-[#F2F4F7]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="comfy-ratio" className="block text-xs font-medium text-[#9CA6B4]">Aspect ratio</label>
              <select id="comfy-ratio" value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value as AspectRatio)} className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-3 py-2 text-sm text-[#F2F4F7]">
                {RATIOS.map((ratio) => <option key={ratio} value={ratio}>{ratio}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="comfy-resolution" className="block text-xs font-medium text-[#9CA6B4]">Longest edge</label>
              <select id="comfy-resolution" value={resolution} onChange={(event) => setResolution(Number(event.target.value))} className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-3 py-2 text-sm text-[#F2F4F7]">
                {[512, 768, 1024, 1280].map((value) => <option key={value} value={value}>{value}px</option>)}
              </select>
              <p className="mt-1 text-[10px] text-[#788291]">{size.width} × {size.height}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="comfy-steps" className="flex justify-between text-xs text-[#9CA6B4]"><span>Sampling steps</span><span className="font-mono">{steps}</span></label>
              <input id="comfy-steps" type="range" min={10} max={50} value={steps} onChange={(event) => setSteps(Number(event.target.value))} className="mt-2 w-full accent-[#E59A2B]" />
            </div>
            <div>
              <label htmlFor="comfy-cfg" className="flex justify-between text-xs text-[#9CA6B4]"><span>CFG scale</span><span className="font-mono">{cfg.toFixed(1)}</span></label>
              <input id="comfy-cfg" type="range" min={1} max={14} step={0.5} value={cfg} onChange={(event) => setCfg(Number(event.target.value))} className="mt-2 w-full accent-[#E59A2B]" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="comfy-sampler" className="block text-xs font-medium text-[#9CA6B4]">Sampler</label>
              <select id="comfy-sampler" value={sampler} onChange={(event) => setSampler(event.target.value)} className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2 py-2 text-xs text-[#F2F4F7]">
                {(status?.samplers.length ? status.samplers : ['euler', 'dpmpp_2m']).map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="comfy-scheduler" className="block text-xs font-medium text-[#9CA6B4]">Scheduler</label>
              <select id="comfy-scheduler" value={scheduler} onChange={(event) => setScheduler(event.target.value)} className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2 py-2 text-xs text-[#F2F4F7]">
                {(status?.schedulers.length ? status.schedulers : ['normal', 'karras']).map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="comfy-seed" className="block text-xs font-medium text-[#9CA6B4]">Seed</label>
            <div className="mt-1.5 flex gap-2">
              <input id="comfy-seed" type="number" min={0} value={seed} onChange={(event) => setSeed(Math.max(0, Number(event.target.value) || 1))} className="min-w-0 flex-1 rounded-md border border-[#2A303B] bg-[#0F1115] px-3 py-2 font-mono text-sm text-[#F2F4F7]" />
              <button type="button" onClick={() => setSeed(Math.floor(Math.random() * 4294967295))} className="rounded-md border border-[#39414F] bg-[#1D2129] px-3 text-[#9CA6B4] hover:text-[#F2F4F7]" aria-label="Randomize seed"><Dices className="h-4 w-4" /></button>
            </div>
          </div>

          <div className="space-y-2 border-t border-[#2A303B] pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#9CA6B4]">Image-to-image reference</span>
              {referenceImage && <button type="button" onClick={() => setReferenceImage(undefined)} className="text-xs text-[#E59A2B]">Remove</button>}
            </div>
            <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleReferenceUpload} />
            <button type="button" onClick={() => fileInputRef.current?.click()} className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-[#39414F] bg-[#0F1115] px-3 py-2.5 text-xs text-[#9CA6B4] hover:border-[#E59A2B] hover:text-[#F2F4F7]">
              <Upload className="h-3.5 w-3.5" /> {referenceImage ? 'Replace reference image' : 'Upload reference image'}
            </button>
            {referenceImage && (
              <>
                <img src={referenceImage} alt="Image-to-image reference" className="max-h-32 w-full rounded border border-[#2A303B] object-contain" />
                <label htmlFor="comfy-denoise" className="flex justify-between text-xs text-[#9CA6B4]"><span>Change strength (denoise)</span><span className="font-mono">{Math.round(denoise * 100)}%</span></label>
                <input id="comfy-denoise" type="range" min={0.1} max={1} step={0.05} value={denoise} onChange={(event) => setDenoise(Number(event.target.value))} className="w-full accent-[#E59A2B]" />
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={isGenerating || !status?.connected || !checkpoint.trim()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#E59A2B] px-4 py-3 text-sm font-semibold text-[#121212] transition-colors hover:bg-[#F0AB42] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isGenerating ? <RefreshCw className="h-4 w-4 animate-spin" /> : <WandSparkles className="h-4 w-4" />}
            {isGenerating ? 'Generating with ComfyUI...' : referenceImage ? 'Generate Image-to-Image' : 'Generate with ComfyUI'}
          </button>
          {stage && <p className="text-xs text-[#9CA6B4]">{stage}</p>}
          <div className="flex items-center justify-between gap-3">
            <p className="text-[11px] leading-relaxed text-[#788291]">{runtime.isDesktop ? 'This PC is running the AI engine automatically. CPU-only image generation is slow; 512px is recommended. Some 8 GB systems may run out of memory during generation.' : 'The model runs on the ComfyUI machine. Large SDXL renders can need substantial GPU memory; begin at 512px or 768px on a low-memory device.'}</p>
            {isGenerating && <button type="button" onClick={() => abortRef.current?.abort()} className="shrink-0 rounded-md border border-[#8A4D45] px-3 py-2 text-xs font-medium text-[#F2B6AC] hover:bg-[#2A1A1A]">Cancel</button>}
          </div>
        </section>

        <section className="min-w-0 space-y-5">
          <div className="overflow-hidden rounded-lg border border-[#2A303B] bg-[#16191F]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2A303B] px-5 py-3">
              <div>
                <h2 className="text-sm font-semibold text-[#F2F4F7]">Generation output</h2>
                <p className="mt-0.5 text-xs text-[#9CA6B4]">{latestImages.length ? latestImages.length + ' ComfyUI image(s)' : 'Your generated image appears here'}</p>
              </div>
              {activeImage && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const savedPath = await saveMediaToDisk(activeImage, 'kalanode-comfyui-' + Date.now() + '.png');
                      setStage(savedPath ? 'Saved to ' + savedPath : 'Download canceled.');
                    } catch (error) {
                      setConnectionError(error instanceof Error ? error.message : 'Could not download image.');
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-2 text-xs text-[#F2F4F7] hover:border-[#E59A2B] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> Download PNG
                </button>
              )}
              )}
            </div>
            <div className="flex min-h-[460px] items-center justify-center bg-[#0B0D11] p-5">
              {activeImage ? (
                <img src={activeImage} alt="ComfyUI generated output" className="max-h-[720px] max-w-full rounded border border-[#2A303B] object-contain" />
              ) : (
                <div className="flex flex-col items-center gap-3 text-center text-[#788291]">
                  <ImageIcon className="h-10 w-10" />
                  <p className="text-sm">No ComfyUI output yet</p>
                  <p className="max-w-sm text-xs">{runtime.isDesktop ? 'KalaNode is preparing its local AI engine. The generation controls become active when setup completes.' : 'Connect your ComfyUI server, select an installed checkpoint, and start a generation.'}</p>
                </div>
              )}
            </div>
          </div>

          {latestImages.length > 1 && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {latestImages.map((image, index) => (
                <button key={image.filename + index} type="button" onClick={() => setActiveImage(image.dataUrl)} className={'overflow-hidden rounded-md border ' + (activeImage === image.dataUrl ? 'border-[#E59A2B]' : 'border-[#2A303B]')}>
                  <img src={image.dataUrl} alt={'ComfyUI output ' + (index + 1)} className="aspect-square w-full object-contain bg-[#0B0D11]" />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
