import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Film, Play, Square, Upload } from 'lucide-react';
import type {
  AspectRatio,
  AtmosphereEffect,
  CameraMotion,
  ColorGrade,
  ImageStyle,
  MediaAsset,
  VideoRenderOptions,
} from '../types/studio';
import { buildLocalEnhancedPrompt, parsePromptScene } from '../utils/promptParser';
import {
  drawMotionFrame,
  loadImageElement,
  renderOfflineVideo,
} from '../utils/synthRenderer';
import { MediaThumb } from './MediaThumb';
import { saveMediaToDisk } from '../utils/mediaDownload';
import { generateWanVideo } from '../utils/wanClient';

interface VideoStudioProps {
  galleryAssets: MediaAsset[];
  initialImageUrl?: string;
  initialPrompt?: string;
  onAssetCreated: (asset: MediaAsset) => void;
  wanRemoteUrl: string;
  wanRemoteToken: string;
}

export const VideoStudio: React.FC<VideoStudioProps> = ({
  galleryAssets,
  initialImageUrl,
  initialPrompt,
  onAssetCreated,
  wanRemoteUrl,
  wanRemoteToken,
}) => {
  const imageAssets = useMemo(
    () => galleryAssets.filter((a) => a.type === 'image'),
    [galleryAssets]
  );

  const [engine, setEngine] = useState<'wan21' | 'offline'>('wan21');
  const [mode, setMode] = useState<'image-to-video' | 'text-to-video'>(
    initialImageUrl ? 'image-to-video' : 'text-to-video'
  );
  const [prompt, setPrompt] = useState(
    initialPrompt ||
      'Misty alpine peaks reflected in still water, gentle twilight breeze and warm horizon light'
  );
  const [sourceImageUrl, setSourceImageUrl] = useState<string>(
    initialImageUrl || imageAssets[0]?.dataUrl || '/src/assets/images/sample_alpine_lake_1798347131071.jpg'
  );
  const [motion, setMotion] = useState<CameraMotion>('zoom_in');
  const [atmosphere, setAtmosphere] = useState<AtmosphereEffect>('mist');
  const [grade, setGrade] = useState<ColorGrade>('amber_film');
  const [style, setStyle] = useState<ImageStyle>('atmospheric');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [durationSec, setDurationSec] = useState(4);
  const [fps, setFps] = useState<24 | 30 | 60>(30);
  const [resolution, setResolution] = useState<'720p' | '1080p'>('1080p');
  const [intensity, setIntensity] = useState(0.65);
  const [grain, setGrain] = useState(0.18);
  const [seed, setSeed] = useState(51024);

  const [isPlayingPreview, setIsPlayingPreview] = useState(true);
  const [isRendering, setIsRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [renderedVideo, setRenderedVideo] = useState<MediaAsset | null>(
    galleryAssets.find((a) => a.type === 'video') ?? null
  );
  const [showRenderedVideo, setShowRenderedVideo] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const loadedImgRef = useRef<HTMLImageElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialImageUrl) {
      setSourceImageUrl(initialImageUrl);
      setMode('image-to-video');
      setShowRenderedVideo(false);
    }
    if (initialPrompt) {
      setPrompt(initialPrompt);
    }
  }, [initialImageUrl, initialPrompt]);

  useEffect(() => {
    let active = true;
    if (mode === 'image-to-video' && sourceImageUrl) {
      loadImageElement(sourceImageUrl)
        .then((img) => {
          if (active) loadedImgRef.current = img;
        })
        .catch(() => {
          if (active) loadedImgRef.current = null;
        });
    } else {
      loadedImgRef.current = null;
    }
    return () => {
      active = false;
    };
  }, [mode, sourceImageUrl]);

  const previewScene = useMemo(() => parsePromptScene(prompt, style), [prompt, style]);

  // Live animated preview canvas
  useEffect(() => {
    if (showRenderedVideo || engine === 'wan21') return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dims =
      aspectRatio === '9:16'
        ? { w: 405, h: 720 }
        : aspectRatio === '1:1'
        ? { w: 540, h: 540 }
        : aspectRatio === '4:3'
        ? { w: 640, h: 480 }
        : { w: 720, h: 405 };

    canvas.width = dims.w;
    canvas.height = dims.h;

    const opts: VideoRenderOptions = {
      mode,
      prompt,
      sourceImageUrl,
      motion,
      atmosphere,
      grade,
      style,
      aspectRatio,
      durationSec,
      fps,
      resolution,
      seed,
      intensity,
      grain,
    };

    let rafId = 0;
    const start = performance.now();
    const durationMs = Math.max(2500, durationSec * 1000);

    const drawLoop = (now: number) => {
      const t = isPlayingPreview ? ((now - start) % durationMs) / durationMs : 0.25;
      drawMotionFrame(ctx, dims.w, dims.h, t, opts, loadedImgRef.current, previewScene);
      if (isPlayingPreview) {
        rafId = requestAnimationFrame(drawLoop);
      }
    };

    rafId = requestAnimationFrame(drawLoop);
    return () => cancelAnimationFrame(rafId);
  }, [
    engine,
    mode,
    prompt,
    sourceImageUrl,
    motion,
    atmosphere,
    grade,
    style,
    aspectRatio,
    durationSec,
    fps,
    resolution,
    seed,
    intensity,
    grain,
    isPlayingPreview,
    showRenderedVideo,
    previewScene,
  ]);

  const handleUploadImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSourceImageUrl(reader.result);
        setMode('image-to-video');
        setShowRenderedVideo(false);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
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
        body: JSON.stringify({ prompt: clean, style, mode: 'video' }),
      });
      if (res.ok) {
        const data = (await res.json()) as { enhancedPrompt?: string; cameraSuggestion?: string };
        if (data.enhancedPrompt) {
          setPrompt(data.enhancedPrompt);
          setNotice(data.cameraSuggestion ? `Camera tip · ${data.cameraSuggestion}` : 'Prompt refined.');
          return;
        }
      }
      setPrompt(buildLocalEnhancedPrompt(clean, style));
      setNotice('Refined using offline motion direction template.');
    } catch {
      setPrompt(buildLocalEnhancedPrompt(clean, style));
      setNotice('Offline mode · Refined using local motion template.');
    } finally {
      setIsEnhancing(false);
    }
  };

  const handleRenderVideo = async () => {
    setIsRendering(true);
    setProgress(0);
    setNotice(engine === 'wan21' ? 'Connecting to the Remote GPU...' : 'Rendering fixed-timestamp frames and encoding a high-quality video...');
    try {
      if (engine === 'wan21') {
        if (!wanRemoteUrl.trim()) {
          throw new Error('Remote GPU is not configured. Open Model Hub and add your Remote ComfyUI HTTPS URL.');
        }
        let width = 832;
        let height = 480;
        if (aspectRatio === '9:16') { width = 480; height = 832; }
        else if (aspectRatio === '1:1') { width = 640; height = 640; }
        else if (aspectRatio === '4:3') { width = 640; height = 480; }
        const frames = Math.min(97, Math.ceil((durationSec * 16 - 1) / 4) * 4 + 1);
        if (mode === 'image-to-video' && !sourceImageUrl.startsWith('data:image/')) {
          throw new Error('Upload a source photo or choose an image from Gallery before using Wan Image-to-Video.');
        }
        const result = await generateWanVideo({
          endpointUrl: wanRemoteUrl,
          authToken: wanRemoteToken,
          mode,
          prompt,
          negativePrompt: 'low quality, blurry, flicker, distorted anatomy, warped face, deformed hands, duplicate objects, static frame, watermark, subtitles',
          width,
          height,
          frames,
          seed: Math.max(1, Math.floor(seed)),
          sourceImageDataUrl: mode === 'image-to-video' ? sourceImageUrl : undefined,
        }, (stage) => setNotice(stage));
        const blob = await (await fetch(result.dataUrl)).blob();
        const title = prompt.trim().split(',')[0].slice(0, 34) || 'Wan 2.1 Video';
        const asset: MediaAsset = {
          id: 'wan_' + Date.now(),
          title,
          type: 'video',
          prompt,
          createdAt: new Date().toISOString(),
          aspectRatio,
          width: result.width,
          height: result.height,
          durationSec: result.durationSec || frames / 16,
          seed,
          modelName: mode === 'text-to-video' ? 'Wan 2.1 T2V · 1.3B' : 'Wan 2.1 I2V · 14B',
          style,
          grade,
          motion,
          dataUrl: result.dataUrl,
          blob,
          posterUrl: mode === 'image-to-video' ? sourceImageUrl : undefined,
          source: 'comfyui',
        };
        onAssetCreated(asset);
        setRenderedVideo(asset);
        setShowRenderedVideo(true);
        setProgress(100);
        setNotice('Wan 2.1 AI video generated on Remote GPU and saved to Gallery.');
        return;
      }

      const result = await renderOfflineVideo(
        {
          mode,
          prompt,
          sourceImageUrl: mode === 'image-to-video' ? sourceImageUrl : undefined,
          motion,
          atmosphere,
          grade,
          style,
          aspectRatio,
          durationSec,
          fps,
          resolution,
          seed,
          intensity,
          grain,
        },
        (pct) => setProgress(pct)
      );
      const title =
        prompt.trim().split(',')[0].slice(0, 34) ||
        (mode === 'image-to-video' ? 'I2V Clip' : 'T2V Clip');
      const asset: MediaAsset = {
        id: 'vid_' + Date.now(),
        title,
        type: 'video',
        prompt,
        createdAt: new Date().toISOString(),
        aspectRatio,
        width: result.width,
        height: result.height,
        durationSec: result.durationSec,
        seed,
        modelName: 'KalaMotion Offline Renderer',
        style,
        grade,
        motion,
        dataUrl: result.dataUrl,
        blob: result.blob,
        posterUrl: result.posterUrl,
        source: 'offline-synth',
      };
      onAssetCreated(asset);
      setRenderedVideo(asset);
      setShowRenderedVideo(true);
      setNotice('Offline motion render saved to Gallery.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Video rendering failed.');
    } finally {
      setIsRendering(false);
    }
  };

  return (
    <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-8 px-6 py-8 lg:grid-cols-[380px_1fr] items-start">
      {/* Left Video Controls */}
      <section className="space-y-5 rounded-lg border border-[#2A303B] bg-[#16191F] p-5">
        <div className="flex items-baseline justify-between gap-4 border-b border-[#2A303B] pb-4">
          <h1 className="text-lg font-semibold text-[#F2F4F7]">Video Studio</h1>
          <span className="text-xs text-[#9CA6B4]">{engine === "wan21" ? "Wan 2.1 AI · Remote GPU" : "Offline Motion Renderer"}</span>
        </div>

        <div className="space-y-2">
          <span className="text-xs font-medium text-[#9CA6B4]">Video Engine</span>
          <div className="grid grid-cols-2 gap-1 rounded-md border border-[#2A303B] bg-[#0F1115] p-1">
            <button type="button" onClick={() => { setEngine('wan21'); setShowRenderedVideo(false); }}
              className={'rounded px-3 py-1.5 text-xs font-medium ' + (engine === 'wan21' ? 'bg-[#1D2129] text-[#F2F4F7]' : 'text-[#9CA6B4]')}>
              Wan 2.1 AI
            </button>
            <button type="button" onClick={() => { setEngine('offline'); setShowRenderedVideo(false); }}
              className={'rounded px-3 py-1.5 text-xs font-medium ' + (engine === 'offline' ? 'bg-[#1D2129] text-[#F2F4F7]' : 'text-[#9CA6B4]')}>
              Offline Motion
            </button>
          </div>
          {engine === 'wan21' && (
            <p className="text-[11px] leading-relaxed text-[#9CA6B4]">
              Real diffusion video is generated on your connected Remote GPU. Text-to-Video uses Wan 2.1 1.3B; Image-to-Video uses Wan 2.1 14B. Native output is 16 FPS.
            </p>
          )}
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-1 rounded-md border border-[#2A303B] bg-[#0F1115] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('image-to-video');
              setShowRenderedVideo(false);
            }}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'image-to-video'
                ? 'bg-[#1D2129] text-[#F2F4F7]'
                : 'text-[#9CA6B4] hover:text-[#F2F4F7]'
            }`}
          >
            Image to Video
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('text-to-video');
              setShowRenderedVideo(false);
            }}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'text-to-video'
                ? 'bg-[#1D2129] text-[#F2F4F7]'
                : 'text-[#9CA6B4] hover:text-[#F2F4F7]'
            }`}
          >
            Text to Video
          </button>
        </div>

        {mode === 'image-to-video' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#9CA6B4]">Source Frame</span>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#E59A2B] hover:text-[#F0AB42] cursor-pointer"
              >
                <Upload className="h-3 w-3" aria-hidden="true" />
                Upload Photo
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleUploadImage}
              />
            </div>
            <div className="grid grid-cols-4 gap-2">
              {imageAssets.slice(0, 4).map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => {
                    setSourceImageUrl(asset.dataUrl);
                    setShowRenderedVideo(false);
                  }}
                  className={`overflow-hidden rounded border transition-colors cursor-pointer ${
                    sourceImageUrl === asset.dataUrl
                      ? 'border-[#E59A2B]'
                      : 'border-[#2A303B] hover:border-[#39414F]'
                  }`}
                >
                  <MediaThumb
                    src={asset.dataUrl}
                    alt={asset.title}
                    type="image"
                    className="aspect-square w-full"
                  />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="vid-prompt" className="text-xs font-medium text-[#9CA6B4]">
              {mode === 'text-to-video' ? 'Scene Prompt' : 'Motion Direction'}
            </label>
            <button
              type="button"
              onClick={handleEnhancePrompt}
              disabled={isEnhancing}
              className="text-xs font-medium text-[#E59A2B] hover:text-[#F0AB42] cursor-pointer"
            >
              {isEnhancing ? 'Refining...' : 'Refine Prompt'}
            </button>
          </div>
          <textarea
            id="vid-prompt"
            rows={3}
            value={prompt}
            onChange={(e) => {
              setPrompt(e.target.value);
              setShowRenderedVideo(false);
            }}
            className="w-full rounded-md border border-[#2A303B] bg-[#0F1115] p-2.5 text-sm text-[#F2F4F7] focus:border-[#E59A2B]"
          />
        </div>

        {engine === 'offline' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="vid-motion" className="block text-xs font-medium text-[#9CA6B4]">Camera Motion</label>
                <select id="vid-motion" value={motion} onChange={(e) => setMotion(e.target.value as CameraMotion)}
                  className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]">
                  <option value="zoom_in">Slow Zoom In</option><option value="zoom_out">Slow Zoom Out</option>
                  <option value="pan_right">Pan Right</option><option value="pan_left">Pan Left</option>
                  <option value="tilt_up">Tilt Up</option><option value="dolly_orbit">Dolly Orbit</option>
                </select>
              </div>
              <div>
                <label htmlFor="vid-atmo" className="block text-xs font-medium text-[#9CA6B4]">Atmosphere</label>
                <select id="vid-atmo" value={atmosphere} onChange={(e) => setAtmosphere(e.target.value as AtmosphereEffect)}
                  className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]">
                  <option value="mist">Drifting Mist</option><option value="rays">Sun Rays</option><option value="dust">Dust Motes</option>
                  <option value="rain">Fine Rain</option><option value="snow">Snowfall</option><option value="none">Clean</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="vid-grade" className="block text-xs font-medium text-[#9CA6B4]">Film Grade</label>
                <select id="vid-grade" value={grade} onChange={(e) => setGrade(e.target.value as ColorGrade)}
                  className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]">
                  <option value="amber_film">Amber Film</option><option value="golden_hour">Golden Hour</option>
                  <option value="cool_slate">Cool Slate</option><option value="velvia">Velvia Rich</option>
                  <option value="silver_noir">Silver Noir</option><option value="neutral">Neutral</option>
                </select>
              </div>
              <div>
                <label htmlFor="vid-fps" className="block text-xs font-medium text-[#9CA6B4]">FPS</label>
                <select id="vid-fps" value={fps} onChange={(e) => setFps(Number(e.target.value) === 24 ? 24 : Number(e.target.value) === 60 ? 60 : 30)}
                  className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 font-mono text-sm text-[#F2F4F7]">
                  <option value={24}>24</option><option value={30}>30</option><option value={60}>60</option>
                </select>
              </div>
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="vid-aspect" className="block text-xs font-medium text-[#9CA6B4]">Aspect Ratio</label>
            <select id="vid-aspect" value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
              className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 font-mono text-sm text-[#F2F4F7]">
              <option value="16:9">16:9</option><option value="9:16">9:16</option><option value="1:1">1:1</option><option value="4:3">4:3</option>
            </select>
          </div>
          <div>
            <label htmlFor="vid-dur" className="block text-xs font-medium text-[#9CA6B4]">Duration</label>
            <select id="vid-dur" value={durationSec} onChange={(e) => setDurationSec(Number(e.target.value))}
              className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2 py-2 font-mono tabular-nums text-sm text-[#F2F4F7]">
              <option value={3}>3s</option><option value={4}>4s</option><option value={5}>5s</option><option value={6}>6s</option>
            </select>
          </div>
        </div>

        {engine === 'wan21' && (
          <div>
            <label htmlFor="wan-seed" className="block text-xs font-medium text-[#9CA6B4]">Seed</label>
            <input id="wan-seed" type="number" value={seed} onChange={(e) => setSeed(Math.max(1, Number(e.target.value) || 1))}
              className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 font-mono text-sm text-[#F2F4F7]" />
          </div>
        )}

        {engine === 'offline' && (
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="vid-intensity" className="flex justify-between text-xs text-[#9CA6B4]">
                <span>Motion Depth</span><span className="font-mono tabular-nums">{Math.round(intensity * 100)}%</span>
              </label>
              <input id="vid-intensity" type="range" min={0.2} max={1} step={0.05} value={intensity}
                onChange={(e) => setIntensity(Number(e.target.value))} className="mt-1.5 w-full accent-[#E59A2B]" />
            </div>
            <div>
              <label htmlFor="vid-grain" className="flex justify-between text-xs text-[#9CA6B4]">
                <span>Film Grain</span><span className="font-mono tabular-nums">{Math.round(grain * 100)}%</span>
              </label>
              <input id="vid-grain" type="range" min={0} max={0.6} step={0.02} value={grain}
                onChange={(e) => setGrain(Number(e.target.value))} className="mt-1.5 w-full accent-[#E59A2B]" />
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={handleRenderVideo}
          disabled={isRendering}
          className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#E59A2B] px-4 py-2.5 text-sm font-semibold text-[#121212] transition-colors hover:bg-[#F0AB42] disabled:opacity-70 cursor-pointer"
        >
          <Film className="h-4 w-4" aria-hidden="true" />
          {isRendering ? (engine === 'wan21' ? 'Wan 2.1 · Generating...' : `Rendering WebM · ${progress}%`) : (engine === 'wan21' ? 'Generate Real AI Video' : 'Render & Save Video')}
        </button>

        {isRendering && engine === 'offline' && (
          <div className="h-1.5 w-full overflow-hidden rounded bg-[#0F1115]">
            <div
              className="h-full bg-[#E59A2B] transition-all duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
        )}

        {notice && <p className="text-xs text-[#9CA6B4]">{notice}</p>}
      </section>

      {/* Right Live Preview / Video Stage */}
      <section className="space-y-6 min-w-0">
        <div className="overflow-hidden rounded-lg border border-[#2A303B] bg-[#16191F]">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2A303B] px-5 py-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowRenderedVideo(false)}
                className={`text-xs font-medium cursor-pointer ${
                  !showRenderedVideo ? 'text-[#F2F4F7]' : 'text-[#9CA6B4] hover:text-[#F2F4F7]'
                }`}
              >
                Live Preview
              </button>
              <span className="text-[#39414F]" aria-hidden="true">/</span>
              <button
                type="button"
                disabled={!renderedVideo}
                onClick={() => renderedVideo && setShowRenderedVideo(true)}
                className={`text-xs font-medium cursor-pointer disabled:opacity-40 ${
                  showRenderedVideo ? 'text-[#F2F4F7]' : 'text-[#9CA6B4] hover:text-[#F2F4F7]'
                }`}
              >
                {renderedVideo?.dataUrl.startsWith('data:video/mp4') ? 'Encoded MP4' : 'Encoded Video'}
              </button>
            </div>

            <div className="flex items-center gap-2">
              {!showRenderedVideo && (
                <button
                  type="button"
                  onClick={() => setIsPlayingPreview((p) => !p)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2A303B] bg-[#1D2129] px-3 py-1.5 text-xs font-medium text-[#F2F4F7] cursor-pointer"
                >
                  {isPlayingPreview ? (
                    <>
                      <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                      Pause
                    </>
                  ) : (
                    <>
                      <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                      Play
                    </>
                  )}
                </button>
              )}
              {renderedVideo && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const safeTitle = renderedVideo.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'kalanode-video';
                      const extension = renderedVideo.dataUrl.startsWith('data:video/mp4') ? 'mp4' : 'webm';
          const savedPath = await saveMediaToDisk(renderedVideo.dataUrl, safeTitle + '.' + extension);
                      setNotice(savedPath ? 'Saved to ' + savedPath : 'Download canceled.');
                    } catch (error) {
                      setNotice(error instanceof Error ? error.message : 'Could not download video.');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#39414F] bg-[#0F1115] px-3 py-1.5 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Download {renderedVideo.dataUrl.startsWith('data:video/mp4') ? 'MP4' : 'WebM'}
                </button>
              )}
            </div>
          </div>

          <div className="flex min-h-[430px] items-center justify-center bg-[#0B0D11] p-6">
            {showRenderedVideo && renderedVideo ? (
              <video
                src={renderedVideo.dataUrl}
                poster={renderedVideo.posterUrl}
                controls
                loop
                autoPlay
                playsInline
                className="max-h-[560px] w-auto rounded border border-[#2A303B]"
              />
            ) : engine === 'wan21' ? (
              <div className="max-w-md space-y-3 text-center">
                <Film className="mx-auto h-10 w-10 text-[#E59A2B]" aria-hidden="true" />
                <p className="text-sm font-semibold text-[#F2F4F7]">Wan 2.1 Remote AI Preview</p>
                <p className="text-xs leading-relaxed text-[#9CA6B4]">The actual generated video will appear here after the Remote GPU job completes. The procedural preview is available in Offline Motion mode.</p>
              </div>
            ) : (
              <canvas
                ref={previewCanvasRef}
                data-testid="video-preview-canvas"
                className="max-h-[560px] w-auto rounded border border-[#2A303B]"
              />
            )}
          </div>
        </div>

        {/* Scene beats */}
        {engine === 'offline' && mode === 'text-to-video' && (
          <div className="rounded-lg border border-[#2A303B] bg-[#16191F] p-5">
            <h2 className="text-xs font-medium text-[#9CA6B4]">Planned Motion Sequence</h2>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
              {previewScene.sceneBeats.map((beat, idx) => (
                <div key={idx} className="space-y-1">
                  <div className="font-mono text-xs tabular-nums text-[#E59A2B]">
                    0{idx + 1}. Beat
                  </div>
                  <p className="text-sm text-[#D8DEE7]">{beat}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
