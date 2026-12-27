import React, { useRef, useState } from 'react';
import { Dices, Download, Film, RefreshCw, Upload, Workflow } from 'lucide-react';
import type { AspectRatio, ColorGrade, ImageStyle, MediaAsset } from '../types/studio';
import { buildLocalEnhancedPrompt, hashStringToSeed } from '../utils/promptParser';
import { synthesizeOfflineImage } from '../utils/synthRenderer';
import { MediaThumb } from './MediaThumb';
import { saveMediaToDisk } from '../utils/mediaDownload';

interface ImageStudioProps {
  galleryAssets: MediaAsset[];
  onAssetCreated: (asset: MediaAsset) => void;
  onAnimateImage: (imageUrl: string, prompt: string) => void;
  onSendToWorkflow: (imageUrl: string, prompt: string) => void;
}

const STYLES: { value: ImageStyle; label: string }[] = [
  { value: 'atmospheric', label: 'Atmospheric' },
  { value: 'editorial', label: 'Editorial 35mm' },
  { value: 'architectural', label: 'Architectural' },
  { value: 'botanical', label: 'Botanical' },
  { value: 'minimal', label: 'Minimal Studio' },
  { value: 'noir', label: 'Silver Noir' },
];

const GRADES: { value: ColorGrade; label: string }[] = [
  { value: 'amber_film', label: 'Amber Film' },
  { value: 'golden_hour', label: 'Golden Hour' },
  { value: 'cool_slate', label: 'Cool Slate' },
  { value: 'velvia', label: 'Velvia Rich' },
  { value: 'silver_noir', label: 'Silver Noir' },
  { value: 'neutral', label: 'Neutral' },
];

export const ImageStudio: React.FC<ImageStudioProps> = ({
  galleryAssets,
  onAssetCreated,
  onAnimateImage,
  onSendToWorkflow,
}) => {
  const [prompt, setPrompt] = useState(
    'Quiet alpine ridge over a mirror lake at dusk, soft amber alpenglow and drifting mist'
  );
  const [negativePrompt, setNegativePrompt] = useState('text, watermark, oversaturated');
  const [style, setStyle] = useState<ImageStyle>('atmospheric');
  const [grade, setGrade] = useState<ColorGrade>('amber_film');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [resolution, setResolution] = useState<768 | 1024 | 1536 | 2048>(1536);
  const [steps, setSteps] = useState(32);
  const [grain, setGrain] = useState(0.12);
  const [contrast, setContrast] = useState(1.08);
  const [seed, setSeed] = useState(48291);
  const [sourceImageUrl, setSourceImageUrl] = useState<string | undefined>(undefined);
  const [img2imgStrength, setImg2imgStrength] = useState(0.5);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeAsset, setActiveAsset] = useState<MediaAsset | null>(
    galleryAssets.find((a) => a.type === 'image') ?? null
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const recentImages = galleryAssets.filter((a) => a.type === 'image').slice(0, 6);

  const handleGenerate = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setNotice('Enter a prompt to synthesize an image.');
      return;
    }
    setIsGenerating(true);
    setNotice(null);
    try {
      const result = await synthesizeOfflineImage({
        prompt: cleanPrompt,
        negativePrompt,
        style,
        grade,
        aspectRatio,
        seed,
        steps,
        resolution,
        grain,
        contrast,
        sourceImageUrl,
        img2imgStrength,
      });

      const firstClause = cleanPrompt.split(',')[0].trim();
      const title =
        firstClause.length <= 36
          ? firstClause
          : firstClause.slice(0, 36).replace(/\s+\S*$/, '').trim() || 'Offline Render';
      const asset: MediaAsset = {
        id: `img_${Date.now()}`,
        title,
        type: 'image',
        prompt: cleanPrompt,
        createdAt: new Date().toISOString(),
        aspectRatio,
        width: result.width,
        height: result.height,
        seed,
        modelName: sourceImageUrl ? 'KalaSynth Img2Img Offline' : 'KalaSynth Editorial XL',
        style,
        grade,
        dataUrl: result.dataUrl,
        source: 'offline-synth',
      };
      onAssetCreated(asset);
      setActiveAsset(asset);
      setNotice(`Rendered ${result.width}×${result.height} PNG offline and saved to Gallery.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Image synthesis failed.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleEnhancePrompt = async () => {
    const clean = prompt.trim();
    if (!clean) return;
    setIsEnhancing(true);
    setNotice(null);
    try {
      const res = await fetch('/api/prompt/enhance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: clean, style, mode: 'image' }),
      });
      if (res.ok) {
        const data = (await res.json()) as { enhancedPrompt?: string; lightingNote?: string };
        if (data.enhancedPrompt) {
          setPrompt(data.enhancedPrompt);
          setNotice(data.lightingNote ? `Enhanced · ${data.lightingNote}` : 'Prompt enhanced.');
          return;
        }
      }
      // Graceful offline prompt refinement fallback
      setPrompt(buildLocalEnhancedPrompt(clean, style));
      setNotice('Refined using offline style template.');
    } catch {
      setPrompt(buildLocalEnhancedPrompt(clean, style));
      setNotice('Offline mode · Refined using local style template.');
    } finally {
      setIsEnhancing(false);
    }
  };

  const handleUploadSource = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setSourceImageUrl(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-8 px-6 py-8 lg:grid-cols-[380px_1fr] items-start">
      {/* Left Controls Panel */}
      <section className="space-y-6 rounded-lg border border-[#2A303B] bg-[#16191F] p-5">
        <div className="flex items-baseline justify-between gap-4 border-b border-[#2A303B] pb-4">
          <h1 className="text-lg font-semibold text-[#F2F4F7]">Image Studio</h1>
          <span className="text-xs text-[#9CA6B4]">Offline Scene Renderer · PNG</span>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="img-prompt" className="text-xs font-medium text-[#9CA6B4]">
              Prompt
            </label>
            <button
              type="button"
              onClick={handleEnhancePrompt}
              disabled={isEnhancing}
              className="text-xs font-medium text-[#E59A2B] hover:text-[#F0AB42] cursor-pointer disabled:opacity-60"
            >
              {isEnhancing ? 'Refining...' : 'Refine Prompt'}
            </button>
          </div>
          <textarea
            id="img-prompt"
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe landscape, light, architecture, atmosphere..."
            className="w-full rounded-md border border-[#2A303B] bg-[#0F1115] p-3 text-sm leading-relaxed text-[#F2F4F7] placeholder:text-[#788291] focus:border-[#E59A2B]"
          />
        </div>

        <div>
          <label htmlFor="img-neg" className="block text-xs font-medium text-[#9CA6B4]">
            Negative Direction
          </label>
          <input
            id="img-neg"
            type="text"
            value={negativePrompt}
            onChange={(e) => setNegativePrompt(e.target.value)}
            className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-3 py-2 text-sm text-[#F2F4F7] focus:border-[#E59A2B]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="img-style" className="block text-xs font-medium text-[#9CA6B4]">
              Style Model
            </label>
            <select
              id="img-style"
              value={style}
              onChange={(e) => setStyle(e.target.value as ImageStyle)}
              className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]"
            >
              {STYLES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="img-grade" className="block text-xs font-medium text-[#9CA6B4]">
              Film Grade
            </label>
            <select
              id="img-grade"
              value={grade}
              onChange={(e) => setGrade(e.target.value as ColorGrade)}
              className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]"
            >
              {GRADES.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <span className="block text-xs font-medium text-[#9CA6B4]">Aspect Ratio</span>
          <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-md bg-[#0F1115] p-1 border border-[#2A303B]">
            {(['16:9', '1:1', '4:3', '9:16'] as AspectRatio[]).map((ar) => (
              <button
                key={ar}
                type="button"
                onClick={() => setAspectRatio(ar)}
                className={`rounded px-2 py-1.5 font-mono text-xs tabular-nums transition-colors cursor-pointer ${
                  aspectRatio === ar
                    ? 'bg-[#1D2129] text-[#F2F4F7] font-medium'
                    : 'text-[#9CA6B4] hover:text-[#F2F4F7]'
                }`}
              >
                {ar}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="img-res" className="block text-xs font-medium text-[#9CA6B4]">
              Resolution
            </label>
            <select
              id="img-res"
              value={resolution}
              onChange={(e) => setResolution(Number(e.target.value) as 768 | 1024 | 1536 | 2048)}
              className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 font-mono text-sm text-[#F2F4F7]"
            >
              <option value={768}>768px</option>
              <option value={1024}>1024px</option>
              <option value={1536}>1536px (HD)</option>
              <option value={2048}>2048px (2K)</option>
            </select>
          </div>
          <div>
            <label htmlFor="img-seed" className="block text-xs font-medium text-[#9CA6B4]">
              Seed
            </label>
            <div className="mt-1.5 flex items-center gap-1.5">
              <input
                id="img-seed"
                type="number"
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value) || 1)}
                className="w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 font-mono tabular-nums text-sm text-[#F2F4F7]"
              />
              <button
                type="button"
                aria-label="Randomize seed"
                onClick={() => setSeed(hashStringToSeed(`${prompt}_${Date.now()}`))}
                className="rounded-md border border-[#2A303B] bg-[#0F1115] p-2 text-[#9CA6B4] hover:text-[#F2F4F7] cursor-pointer"
              >
                <Dices className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label htmlFor="img-steps" className="flex justify-between text-xs font-medium text-[#9CA6B4]">
              <span>Layer Detail Steps</span>
              <span className="font-mono tabular-nums">{steps}</span>
            </label>
            <input
              id="img-steps"
              type="range"
              min={10}
              max={40}
              value={steps}
              onChange={(e) => setSteps(Number(e.target.value))}
              className="mt-1.5 w-full accent-[#E59A2B]"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="img-grain" className="flex justify-between text-xs font-medium text-[#9CA6B4]">
                <span>Grain</span>
                <span className="font-mono tabular-nums">{Math.round(grain * 100)}%</span>
              </label>
              <input
                id="img-grain"
                type="range"
                min={0}
                max={0.65}
                step={0.02}
                value={grain}
                onChange={(e) => setGrain(Number(e.target.value))}
                className="mt-1.5 w-full accent-[#E59A2B]"
              />
            </div>
            <div>
              <label htmlFor="img-contrast" className="flex justify-between text-xs font-medium text-[#9CA6B4]">
                <span>Contrast</span>
                <span className="font-mono tabular-nums">{contrast.toFixed(2)}</span>
              </label>
              <input
                id="img-contrast"
                type="range"
                min={0.8}
                max={1.4}
                step={0.02}
                value={contrast}
                onChange={(e) => setContrast(Number(e.target.value))}
                className="mt-1.5 w-full accent-[#E59A2B]"
              />
            </div>
          </div>
        </div>

        {/* Optional Img2Img reference */}
        <div className="border-t border-[#2A303B] pt-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#9CA6B4]">Image-to-Image Reference</span>
            {sourceImageUrl && (
              <button
                type="button"
                onClick={() => setSourceImageUrl(undefined)}
                className="text-xs text-[#9CA6B4] hover:text-[#F2F4F7] cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-[#39414F] bg-[#0F1115] px-4 py-2.5 text-xs text-[#9CA6B4] hover:border-[#E59A2B] hover:text-[#F2F4F7] cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            {sourceImageUrl ? 'Replace reference photo' : 'Upload local photo for img2img'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleUploadSource}
          />
          {sourceImageUrl && (
            <div className="space-y-2">
              <MediaThumb
                src={sourceImageUrl}
                alt="Img2Img Reference"
                type="image"
                className="h-20 w-full rounded border border-[#2A303B]"
              />
              <label htmlFor="img2img-str" className="flex justify-between text-xs text-[#9CA6B4]">
                <span>Blend Strength</span>
                <span className="font-mono tabular-nums">{Math.round(img2imgStrength * 100)}%</span>
              </label>
              <input
                id="img2img-str"
                type="range"
                min={0.1}
                max={0.95}
                step={0.05}
                value={img2imgStrength}
                onChange={(e) => setImg2imgStrength(Number(e.target.value))}
                className="w-full accent-[#E59A2B]"
              />
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleGenerate}
          disabled={isGenerating}
          className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#E59A2B] px-4 py-2.5 text-sm font-semibold text-[#121212] transition-colors hover:bg-[#F0AB42] disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${isGenerating ? 'animate-spin' : ''}`} aria-hidden="true" />
          {isGenerating ? 'Synthesizing...' : 'Generate Image'}
        </button>

        {notice && <p className="text-xs text-[#9CA6B4]">{notice}</p>}
      </section>

      {/* Right Stage Viewport */}
      <section className="flex flex-col gap-6 min-w-0">
        <div className="overflow-hidden rounded-lg border border-[#2A303B] bg-[#16191F]">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2A303B] px-5 py-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-[#F2F4F7] truncate">
                {activeAsset?.title ?? 'Studio Output'}
              </div>
              {activeAsset && (
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#9CA6B4] font-mono tabular-nums">
                  <span>{activeAsset.width}×{activeAsset.height}</span>
                  <span aria-hidden="true">·</span>
                  <span>Seed {activeAsset.seed}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeAsset.modelName}</span>
                </div>
              )}
            </div>

            {activeAsset && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onAnimateImage(activeAsset.dataUrl, activeAsset.prompt)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2A303B] bg-[#1D2129] px-3 py-1.5 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] whitespace-nowrap cursor-pointer"
                >
                  <Film className="h-3.5 w-3.5" aria-hidden="true" />
                  Animate
                </button>
                <button
                  type="button"
                  onClick={() => onSendToWorkflow(activeAsset.dataUrl, activeAsset.prompt)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2A303B] bg-[#1D2129] px-3 py-1.5 text-xs font-medium text-[#F2F4F7] hover:border-[#39414F] whitespace-nowrap cursor-pointer"
                >
                  <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
                  Open in Graph
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const safeTitle = activeAsset.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'kalanode-image';
                      const savedPath = await saveMediaToDisk(activeAsset.dataUrl, safeTitle + '.png');
                      setNotice(savedPath ? 'Saved to ' + savedPath : 'Download canceled.');
                    } catch (error) {
                      setNotice(error instanceof Error ? error.message : 'Could not download image.');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-1.5 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] whitespace-nowrap cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Download PNG
                </button>
              </div>
            )}
          </div>

          <div className="flex min-h-[420px] items-center justify-center bg-[#0B0D11] p-6">
            {activeAsset ? (
              <MediaThumb
                src={activeAsset.dataUrl}
                alt={activeAsset.title}
                type="image"
                className="max-h-[600px] w-auto rounded border border-[#2A303B] object-contain"
              />
            ) : (
              <p className="text-sm text-[#788291]">Generate your first offline image to preview it here.</p>
            )}
          </div>
        </div>

        {/* Recent Filmstrip */}
        <div>
          <h2 className="mb-3 text-xs font-medium text-[#9CA6B4]">Recent Image Renders</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
            {recentImages.map((img) => (
              <button
                key={img.id}
                type="button"
                onClick={() => setActiveAsset(img)}
                className={`group overflow-hidden rounded-md border text-left transition-colors cursor-pointer ${
                  activeAsset?.id === img.id
                    ? 'border-[#E59A2B]'
                    : 'border-[#2A303B] hover:border-[#39414F]'
                }`}
              >
                <MediaThumb
                  src={img.dataUrl}
                  alt={img.title}
                  type="image"
                  className="aspect-[4/3] w-full"
                />
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
