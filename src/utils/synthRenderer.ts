import type {
  AspectRatio,
  AtmosphereEffect,
  CameraMotion,
  ColorGrade,
  ImageSynthOptions,
  VideoRenderOptions,
} from '../types/studio';
import { createRng, parsePromptScene, type ParsedPromptScene } from './promptParser';
import {
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
  canEncodeVideo,
} from 'mediabunny';

export function getDimensionsForAspect(
  aspectRatio: AspectRatio,
  baseSize: number
): { width: number; height: number } {
  switch (aspectRatio) {
    case '16:9':
      return { width: Math.round(baseSize), height: Math.round((baseSize * 9) / 16) };
    case '9:16':
      return { width: Math.round((baseSize * 9) / 16), height: Math.round(baseSize) };
    case '4:3':
      return { width: Math.round(baseSize), height: Math.round((baseSize * 3) / 4) };
    case '1:1':
    default:
      return { width: Math.round(baseSize), height: Math.round(baseSize) };
  }
}

export function getVideoDimensions(
  aspectRatio: AspectRatio,
  resolution: '720p' | '1080p'
): { width: number; height: number } {
  const shortSide = resolution === '1080p' ? 1080 : 720;
  const longSide = resolution === '1080p' ? 1920 : 1280;
  switch (aspectRatio) {
    case '16:9':
      return { width: longSide, height: shortSide };
    case '9:16':
      return { width: shortSide, height: longSide };
    case '4:3':
      return { width: Math.round((shortSide * 4) / 3), height: shortSide };
    case '1:1':
    default:
      return { width: shortSide, height: shortSide };
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return `rgb(${r}, ${g}, ${bl})`;
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function getGradeFilter(grade: ColorGrade, contrast = 1.05): string {
  switch (grade) {
    case 'amber_film':
      return `contrast(${(contrast * 1.04).toFixed(2)}) saturate(1.06) sepia(0.14) brightness(0.99)`;
    case 'cool_slate':
      return `contrast(${(contrast * 1.06).toFixed(2)}) saturate(0.84) hue-rotate(8deg) brightness(0.97)`;
    case 'silver_noir':
      return `grayscale(1) contrast(${(contrast * 1.24).toFixed(2)}) brightness(0.96)`;
    case 'velvia':
      return `contrast(${(contrast * 1.14).toFixed(2)}) saturate(1.26) brightness(0.98)`;
    case 'golden_hour':
      return `contrast(${(contrast * 1.05).toFixed(2)}) saturate(1.12) sepia(0.22) brightness(1.02)`;
    case 'neutral':
    default:
      return `contrast(${contrast.toFixed(2)}) saturate(1.0)`;
  }
}

export async function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load source image.'));
    img.src = src;
  });
}

const grainTileCache = new Map<string, HTMLCanvasElement>();

function drawFilmGrain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  amount: number,
  seed: number
) {
  if (amount <= 0.01) return;
  const tile = 160;
  const alpha = Math.floor(amount * 34);
  const cacheKey = seed + ':' + alpha;
  let off = grainTileCache.get(cacheKey);

  if (!off) {
    off = document.createElement('canvas');
    off.width = tile;
    off.height = tile;
    const octx = off.getContext('2d');
    if (!octx) return;
    const img = octx.createImageData(tile, tile);
    const rng = createRng(seed + 7919);
    for (let i = 0; i < img.data.length; i += 4) {
      const value = Math.floor(rng() * 255);
      img.data[i] = value;
      img.data[i + 1] = value;
      img.data[i + 2] = value;
      img.data[i + 3] = alpha;
    }
    octx.putImageData(img, 0, 0);
    grainTileCache.set(cacheKey, off);
    if (grainTileCache.size > 16) {
      const oldestKey = grainTileCache.keys().next().value;
      if (oldestKey) grainTileCache.delete(oldestKey);
    }
  }

  const pattern = ctx.createPattern(off, 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

function drawVignette(ctx: CanvasRenderingContext2D, width: number, height: number, strength = 0.42) {
  const grad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.48,
    Math.min(width, height) * 0.25,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.72
  );
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(6,7,10,${strength})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
}

export function drawProceduralSceneFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scene: ParsedPromptScene,
  seed: number,
  detailSteps: number,
  time = 0, // 0..1 normalized animation progress
  atmosphere: AtmosphereEffect = 'none'
) {
  const rng = createRng(seed);
  const [c0, c1, c2, c3, c4] = scene.palette;
  const horizonY = height * scene.horizonY;
  const drift = Math.sin(time * Math.PI * 2) * 0.015;

  // 1. Rich multi-stop sky
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY * 1.15);
  sky.addColorStop(0, c0);
  sky.addColorStop(0.38, c1);
  sky.addColorStop(0.76, c2);
  sky.addColorStop(1, mixHex(c3, c4, 0.45));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  // 2. Soft volumetric clouds / atmospheric bands
  const cloudCount = Math.max(4, Math.min(12, Math.round(detailSteps / 3)));
  for (let i = 0; i < cloudCount; i++) {
    const cx = (rng() * 1.3 - 0.15 + time * (0.04 + rng() * 0.04)) % 1.3 - 0.15;
    const cy = 0.08 + rng() * (scene.horizonY - 0.12);
    const rx = width * (0.18 + rng() * 0.25);
    const ry = height * (0.04 + rng() * 0.09);
    const g = ctx.createRadialGradient(cx * width, cy * height, 0, cx * width, cy * height, rx);
    g.addColorStop(0, rgba(c4, 0.16 + rng() * 0.1));
    g.addColorStop(0.55, rgba(c3, 0.08));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save();
    ctx.translate(cx * width, cy * height);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 3. Celestial glow (sun/moon/alpenglow)
  if (scene.hasSunOrMoon) {
    const sx = width * (0.28 + rng() * 0.44 + drift * 1.4);
    const sy = horizonY * (0.48 + rng() * 0.34);
    const r = Math.min(width, height) * (0.065 + rng() * 0.05);
    const halo = ctx.createRadialGradient(sx, sy, r * 0.2, sx, sy, r * 5.2);
    halo.addColorStop(0, rgba(c4, 0.82));
    halo.addColorStop(0.22, rgba(c3, 0.34));
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, horizonY * 1.35);

    ctx.fillStyle = rgba(c4, 0.92);
    ctx.beginPath();
    ctx.arc(sx, sy, r * 0.65, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Layered mountain ridges
  const layerCount = scene.hasMountains ? 4 : 2;
  for (let layer = 0; layer < layerCount; layer++) {
    const ratio = layer / Math.max(1, layerCount - 1);
    const baseY = horizonY - (layerCount - layer - 1) * height * 0.06;
    const amp = height * (scene.hasMountains ? 0.16 - ratio * 0.075 : 0.05 - ratio * 0.02);
    const freq = 2.6 + layer * 1.7;
    const phase = rng() * Math.PI * 2;
    const parallax = (time - 0.5) * width * (0.012 + layer * 0.016);

    ctx.beginPath();
    ctx.moveTo(-40, height);
    const segments = Math.max(48, Math.round(detailSteps * 3));
    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const x = t * (width + 80) - 40 + parallax;
      const n1 = Math.sin(t * Math.PI * freq + phase);
      const n2 = Math.sin(t * Math.PI * freq * 2.3 + phase * 1.7) * 0.45;
      const n3 = Math.cos(t * Math.PI * freq * 4.7 + phase * 0.6) * 0.2;
      const peakShape = scene.hasMountains ? Math.abs(n1 + n2 * 0.5) : (n1 + n2 + n3) * 0.35;
      const y = baseY - peakShape * amp + n3 * amp * 0.22;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width + 40, height);
    ctx.closePath();

    const fillGrad = ctx.createLinearGradient(0, baseY - amp, 0, horizonY + height * 0.12);
    const topTint = mixHex(c3, c1, 0.35 + ratio * 0.42);
    const botTint = mixHex(c1, c0, 0.28 + ratio * 0.5);
    fillGrad.addColorStop(0, topTint);
    fillGrad.addColorStop(1, botTint);
    ctx.fillStyle = fillGrad;
    ctx.fill();

    // Rim highlight on mountain crests
    if (scene.hasMountains && layer < layerCount - 1) {
      ctx.strokeStyle = rgba(c4, 0.18 * (1 - ratio * 0.5));
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Soft mist seam between ridges
    const mist = ctx.createLinearGradient(0, baseY - height * 0.04, 0, baseY + height * 0.05);
    mist.addColorStop(0, 'rgba(0,0,0,0)');
    mist.addColorStop(0.55, rgba(c4, 0.14 - ratio * 0.04));
    mist.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, baseY - height * 0.04, width, height * 0.09);
  }

  // 5. Architectural monoliths / pavilions when prompt implies architecture
  if (scene.hasArchitecture) {
    const blocks = 3 + Math.floor(rng() * 3);
    const base = horizonY + height * 0.04;
    for (let i = 0; i < blocks; i++) {
      const bw = width * (0.09 + rng() * 0.16);
      const bh = height * (0.14 + rng() * 0.24);
      const bx = width * (0.12 + i * 0.18 + (rng() - 0.5) * 0.06) + (time - 0.5) * 18;
      const by = base - bh;

      const body = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
      body.addColorStop(0, mixHex(c2, c1, 0.55));
      body.addColorStop(1, mixHex(c0, c1, 0.35));
      ctx.fillStyle = body;
      ctx.fillRect(bx, by, bw, bh);

      // Sunlit edge
      ctx.fillStyle = rgba(c4, 0.42);
      ctx.fillRect(bx, by, Math.max(2, bw * 0.05), bh);
      // Deep architectural overhang
      ctx.fillStyle = rgba(c0, 0.65);
      ctx.fillRect(bx - bw * 0.06, by, bw * 1.12, Math.max(4, bh * 0.08));
      // Warm interior window slit
      if (rng() > 0.3) {
        ctx.fillStyle = rgba(c4, 0.68);
        ctx.fillRect(bx + bw * 0.24, by + bh * 0.34, bw * 0.2, bh * 0.28);
      }
    }
  }

  // 6. Foliage / foreground silhouettes
  if (scene.hasFoliage) {
    const treeCount = 26 + Math.floor(detailSteps * 0.8);
    for (let i = 0; i < treeCount; i++) {
      const tx = rng() * width + (time - 0.5) * 32;
      const edgeWeight = Math.abs(tx / width - 0.5) * 2;
      const h = height * (0.045 + rng() * 0.11) * (0.55 + edgeWeight * 0.75);
      const base = horizonY + height * 0.02 + rng() * height * 0.03;
      ctx.fillStyle = rgba(c0, 0.78 + rng() * 0.18);
      ctx.beginPath();
      ctx.moveTo(tx, base - h);
      ctx.lineTo(tx - h * 0.26, base);
      ctx.lineTo(tx + h * 0.26, base);
      ctx.closePath();
      ctx.fill();
    }
  }

  // 7. Ground or true mirrored reflective water plane
  if (scene.hasWater) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, horizonY, width, height - horizonY);
    ctx.clip();
    // Flip and mirror the upper sky/mountain canvas into the water band
    ctx.translate(0, horizonY * 2);
    ctx.scale(1, -0.78);
    ctx.globalAlpha = 0.68;
    ctx.drawImage(ctx.canvas, 0, 0, width, horizonY, 0, 0, width, horizonY);
    ctx.restore();

    const waterTint = ctx.createLinearGradient(0, horizonY, 0, height);
    waterTint.addColorStop(0, rgba(c3, 0.14));
    waterTint.addColorStop(0.32, rgba(c1, 0.42));
    waterTint.addColorStop(1, rgba(c0, 0.88));
    ctx.fillStyle = waterTint;
    ctx.fillRect(0, horizonY, width, height - horizonY);

    const rippleCount = 38;
    for (let i = 0; i < rippleCount; i++) {
      const ry = horizonY + Math.pow(rng(), 1.35) * (height - horizonY);
      const depth = (ry - horizonY) / (height - horizonY);
      const rw = width * (0.05 + depth * 0.22) * (0.5 + rng() * 0.6);
      const rx = width * (0.12 + rng() * 0.76) + Math.sin(time * Math.PI * 2 + i) * 12 * depth;
      ctx.fillStyle = rgba(c4, 0.04 + (1 - depth) * 0.11);
      ctx.fillRect(rx - rw * 0.5, ry, rw, 1 + depth * 1.4);
    }
  } else {
    const groundGrad = ctx.createLinearGradient(0, horizonY, 0, height);
    groundGrad.addColorStop(0, mixHex(c2, c1, 0.45));
    groundGrad.addColorStop(0.5, c1);
    groundGrad.addColorStop(1, c0);
    ctx.fillStyle = groundGrad;
    ctx.fillRect(0, horizonY, width, height - horizonY);
  }

  // 8. Soft warm architectural/lantern bokeh only when explicitly requested
  if (scene.hasLanternsOrLights) {
    const count = 6 + Math.floor(rng() * 5);
    for (let i = 0; i < count; i++) {
      const lx = width * (0.12 + (i / count) * 0.76 + (rng() - 0.5) * 0.05);
      const ly = horizonY - height * (0.01 + rng() * 0.05);
      const lr = 7 + rng() * 10;
      const flicker = 0.88 + Math.sin(time * Math.PI * 4 + i * 2.1) * 0.12;
      const glow = ctx.createRadialGradient(lx, ly, 0.5, lx, ly, lr * 3.0);
      glow.addColorStop(0, rgba(c4, 0.78 * flicker));
      glow.addColorStop(0.3, rgba(c3, 0.28 * flicker));
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(lx, ly, lr * 3.0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 9. Atmospheric overlay particles
  drawAtmosphereOverlay(ctx, width, height, atmosphere, time, seed, c4);
}

export function drawAtmosphereOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: AtmosphereEffect,
  time: number,
  seed: number,
  tintHex = '#F5D096'
) {
  if (effect === 'none') return;
  const rng = createRng(seed + 1337);

  ctx.save();
  if (effect === 'dust') {
    const count = 48;
    for (let i = 0; i < count; i++) {
      const bx = rng();
      const by = rng();
      const size = 1 + rng() * 2.6;
      const x = ((bx + Math.sin(time * Math.PI * 2 + i) * 0.03) % 1 + 1) % 1 * width;
      const y = ((by - time * (0.08 + rng() * 0.09)) % 1 + 1) % 1 * height;
      const a = 0.16 + 0.32 * Math.abs(Math.sin(time * Math.PI * 2 + i * 1.7));
      ctx.fillStyle = rgba(tintHex, a);
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (effect === 'rain') {
    ctx.strokeStyle = 'rgba(218, 228, 240, 0.32)';
    ctx.lineWidth = 1.2;
    const drops = 95;
    for (let i = 0; i < drops; i++) {
      const bx = rng();
      const by = rng();
      const len = 18 + rng() * 26;
      const speed = 1.4 + rng() * 0.8;
      const x = ((bx - time * 0.18) % 1 + 1) % 1 * width;
      const y = ((by + time * speed) % 1 + 1) % 1 * height;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - len * 0.18, y + len);
      ctx.stroke();
    }
  } else if (effect === 'snow') {
    const flakes = 72;
    for (let i = 0; i < flakes; i++) {
      const bx = rng();
      const by = rng();
      const r = 1.2 + rng() * 3.1;
      const x = ((bx + Math.sin(time * Math.PI * 2 + i) * 0.04) % 1 + 1) % 1 * width;
      const y = ((by + time * (0.35 + rng() * 0.25)) % 1 + 1) % 1 * height;
      ctx.fillStyle = `rgba(240, 245, 250, ${0.35 + rng() * 0.45})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (effect === 'mist') {
    for (let i = 0; i < 4; i++) {
      const cx = ((0.15 + i * 0.26 + time * 0.12) % 1.3 - 0.15) * width;
      const cy = height * (0.62 + (i % 2) * 0.12);
      const r = width * 0.34;
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, 'rgba(220, 228, 238, 0.16)');
      grad.addColorStop(1, 'rgba(220, 228, 238, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }
  } else if (effect === 'rays') {
    ctx.globalCompositeOperation = 'screen';
    const rays = 5;
    for (let i = 0; i < rays; i++) {
      const rx = width * (0.12 + i * 0.19) + Math.sin(time * Math.PI * 2 + i) * 28;
      const grad = ctx.createLinearGradient(rx, 0, rx + width * 0.14, height);
      grad.addColorStop(0, rgba(tintHex, 0.16));
      grad.addColorStop(0.55, rgba(tintHex, 0.05));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(rx - 24, 0);
      ctx.lineTo(rx + 68, 0);
      ctx.lineTo(rx + width * 0.22, height);
      ctx.lineTo(rx + width * 0.06, height);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

export async function synthesizeOfflineImage(options: ImageSynthOptions): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  const { width, height } = getDimensionsForAspect(options.aspectRatio, options.resolution);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const scene = parsePromptScene(options.prompt, options.style);
  ctx.filter = getGradeFilter(options.grade, options.contrast);

  if (options.sourceImageUrl) {
    const img = await loadImageElement(options.sourceImageUrl);
    drawImageCover(ctx, img, 0, 0, width, height);
    const strength = options.img2imgStrength ?? 0.45;
    if (strength > 0.05) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.68, strength * 0.7);
      ctx.globalCompositeOperation = 'soft-light';
      drawProceduralSceneFrame(ctx, width, height, scene, options.seed, options.steps, 0.15, scene.suggestedAtmosphere);
      ctx.restore();
    }
  } else {
    drawProceduralSceneFrame(ctx, width, height, scene, options.seed, options.steps, 0, scene.suggestedAtmosphere);
  }

  ctx.filter = 'none';
  drawFilmGrain(ctx, width, height, options.grain, options.seed);
  drawVignette(ctx, width, height, 0.36);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width,
    height,
  };
}

export async function applyColorGradeToImage(
  sourceImageUrl: string,
  grade: ColorGrade,
  contrast = 1.08,
  grain = 0.22,
  seed = 101
): Promise<string> {
  const img = await loadImageElement(sourceImageUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || 1024;
  canvas.height = img.naturalHeight || 1024;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.filter = getGradeFilter(grade, contrast);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  ctx.filter = 'none';
  drawFilmGrain(ctx, canvas.width, canvas.height, grain, seed);
  drawVignette(ctx, canvas.width, canvas.height, 0.32);
  return canvas.toDataURL('image/png');
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  const ir = img.naturalWidth / Math.max(1, img.naturalHeight);
  const tr = dw / Math.max(1, dh);
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (ir > tr) {
    sw = img.naturalHeight * tr;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / tr;
    sy = (img.naturalHeight - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

export function drawMotionFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  t: number, // 0..1
  options: VideoRenderOptions,
  sourceImg: HTMLImageElement | null,
  scene: ParsedPromptScene
) {
  // Smooth ease-in-out curve
  const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  const amp = 0.08 + options.intensity * 0.14;

  let scale = 1.04;
  let ox = 0;
  let oy = 0;

  switch (options.motion as CameraMotion) {
    case 'zoom_in':
      scale = 1.0 + ease * amp;
      break;
    case 'zoom_out':
      scale = 1.0 + amp - ease * amp;
      break;
    case 'pan_left':
      scale = 1.08 + amp * 0.4;
      ox = (0.5 - ease) * width * amp * 0.65;
      break;
    case 'pan_right':
      scale = 1.08 + amp * 0.4;
      ox = (ease - 0.5) * width * amp * 0.65;
      break;
    case 'tilt_up':
      scale = 1.08 + amp * 0.4;
      oy = (0.5 - ease) * height * amp * 0.65;
      break;
    case 'dolly_orbit':
      scale = 1.08 + Math.sin(t * Math.PI) * amp * 0.55;
      ox = Math.sin(t * Math.PI * 2) * width * amp * 0.28;
      oy = Math.cos(t * Math.PI * 2) * height * amp * 0.14;
      break;
  }

  ctx.save();
  ctx.filter = getGradeFilter(options.grade, 1.05);
  ctx.translate(width / 2 + ox, height / 2 + oy);
  ctx.scale(scale, scale);
  ctx.translate(-width / 2, -height / 2);

  if (options.mode === 'image-to-video' && sourceImg) {
    drawImageCover(ctx, sourceImg, 0, 0, width, height);
  } else {
    drawProceduralSceneFrame(
      ctx,
      width,
      height,
      scene,
      options.seed,
      36,
      t,
      'none'
    );
  }
  ctx.restore();

  ctx.filter = 'none';
  drawAtmosphereOverlay(ctx, width, height, options.atmosphere, t, options.seed, scene.palette[4]);
  drawFilmGrain(ctx, width, height, options.grain * 0.55, options.seed);
  drawVignette(ctx, width, height, 0.34);
}

export async function renderOfflineVideo(
  options: VideoRenderOptions,
  onProgress?: (pct: number) => void
): Promise<{
  blob: Blob;
  dataUrl: string;
  posterUrl: string;
  width: number;
  height: number;
  durationSec: number;
  mimeType: string;
  codec: 'avc' | 'vp9' | 'vp8';
}> {
  const { width, height } = getVideoDimensions(options.aspectRatio, options.resolution);
  const fps = Math.max(24, Math.min(60, Math.round(options.fps)));
  const durationSec = Math.max(2, Math.min(8, Number(options.durationSec) || 4));
  const frameCount = Math.round(durationSec * fps);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const scene = parsePromptScene(options.prompt, options.style);
  let sourceImg: HTMLImageElement | null = null;
  if (options.mode === 'image-to-video' && options.sourceImageUrl) {
    sourceImg = await loadImageElement(options.sourceImageUrl);
  }

  drawMotionFrame(ctx, width, height, 0, options, sourceImg, scene);
  const posterUrl = canvas.toDataURL('image/jpeg', 0.96);

  // Encode each rendered frame with an exact timeline timestamp. Unlike MediaRecorder
  // real-time capture, this does not drop frames when scene drawing takes longer than
  // a display refresh on lower-end CPUs.
  const bitrate = Math.round(Math.max(5_500_000, width * height * fps * 0.18));
  const quality = new Quality({ bitrate });
  const encoderOptions = {
    width,
    height,
    frameRate: fps,
    quality,
    latencyMode: 'quality' as const,
    hardwareAcceleration: 'prefer-hardware' as const,
    contentHint: 'motion' as const,
    keyFrameInterval: fps * 2,
  };

  let codec: 'avc' | 'vp9' | 'vp8' | null = null;
  let outputFormat: Mp4OutputFormat | WebMOutputFormat | null = null;

  if (await canEncodeVideo('avc', encoderOptions)) {
    codec = 'avc';
    outputFormat = new Mp4OutputFormat({ fastStart: false });
  } else if (await canEncodeVideo('vp9', encoderOptions)) {
    codec = 'vp9';
    outputFormat = new WebMOutputFormat();
  } else if (await canEncodeVideo('vp8', encoderOptions)) {
    codec = 'vp8';
    outputFormat = new WebMOutputFormat();
  }

  if (!codec || !outputFormat) {
    throw new Error('This PC does not expose a supported MP4 or WebM video encoder. Update the graphics driver and try again.');
  }

  const target = new BufferTarget();
  const output = new Output({ format: outputFormat, target });
  const videoSource = new CanvasSource(canvas, {
    codec,
    quality,
    latencyMode: 'quality',
    hardwareAcceleration: 'prefer-hardware',
    contentHint: 'motion',
    keyFrameInterval: fps * 2,
  });
  output.addVideoTrack(videoSource, { frameRate: fps });

  try {
    await output.start();
    for (let frame = 0; frame < frameCount; frame += 1) {
      const progress = frameCount <= 1 ? 1 : frame / (frameCount - 1);
      drawMotionFrame(ctx, width, height, progress, options, sourceImg, scene);
      await videoSource.add(frame / fps, 1 / fps, { keyFrame: frame === 0 });

      if (frame % 3 === 0) {
        onProgress?.(Math.min(99, Math.round(((frame + 1) / frameCount) * 100)));
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }

    await output.finalize();
  } catch (error) {
    if (output.state !== 'finalized' && output.state !== 'canceled') {
      await output.cancel().catch(() => undefined);
    }
    throw error;
  }

  const buffer = target.buffer;
  if (!buffer || buffer.byteLength === 0) {
    throw new Error('The video encoder returned an empty file. Please try a lower resolution or frame rate.');
  }

  const mimeType = codec === 'avc' ? 'video/mp4' : 'video/webm';
  const blob = new Blob([buffer], { type: mimeType });
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not prepare the rendered video for Gallery storage.'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the rendered video.'));
    reader.readAsDataURL(blob);
  });

  onProgress?.(100);
  return {
    blob,
    dataUrl,
    posterUrl,
    width,
    height,
    durationSec: frameCount / fps,
    mimeType,
    codec,
  };
}
