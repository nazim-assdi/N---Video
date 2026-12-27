import type {
  ImageStyle,
  ColorGrade,
  CameraMotion,
  AtmosphereEffect,
} from '../types/studio';

export interface ParsedPromptScene {
  palette: [string, string, string, string, string];
  horizonY: number; // 0.35..0.72
  hasMountains: boolean;
  hasWater: boolean;
  hasArchitecture: boolean;
  hasFoliage: boolean;
  hasLanternsOrLights: boolean;
  hasSunOrMoon: boolean;
  mood: 'warm' | 'cool' | 'misty' | 'dramatic' | 'serene' | 'noir';
  suggestedMotion: CameraMotion;
  suggestedAtmosphere: AtmosphereEffect;
  suggestedGrade: ColorGrade;
  sceneBeats: string[];
}

const PALETTES: Record<string, [string, string, string, string, string]> = {
  sunset: ['#1C1A26', '#4E313D', '#9B5A42', '#D9944E', '#F5D096'],
  desert: ['#201714', '#5A3122', '#9D5538', '#C87C4D', '#E8C59B'],
  alpine: ['#121A24', '#26394A', '#4D6679', '#B98C62', '#DCE5EA'],
  ocean: ['#0D1821', '#163245', '#2A556B', '#6A93A4', '#DCE7EC'],
  forest: ['#0F1915', '#1F3328', '#3B5842', '#7C936E', '#D5DAC7'],
  kyoto: ['#111319', '#25242B', '#5E4229', '#CC8836', '#F2CFA0'],
  noir: ['#0C0D10', '#202328', '#464C56', '#8B939E', '#E3E7ED'],
  studio: ['#121417', '#26292E', '#4A4E54', '#9A8C78', '#E4DDD2'],
  aurora: ['#0D131D', '#182C38', '#2E5B5A', '#6FA894', '#D7E8DF'],
};

export const STYLE_DEFAULT_PALETTE: Record<ImageStyle, keyof typeof PALETTES> = {
  editorial: 'sunset',
  architectural: 'desert',
  atmospheric: 'alpine',
  botanical: 'forest',
  minimal: 'studio',
  noir: 'noir',
};

export function hashStringToSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 999999999;
}

export function createRng(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function parsePromptScene(prompt: string, style: ImageStyle): ParsedPromptScene {
  const lower = prompt.toLowerCase();

  let paletteKey: keyof typeof PALETTES = STYLE_DEFAULT_PALETTE[style];
  if (/\b(desert|sand|dune|dunes|canyon|terracotta|concrete|brutalist)\b/.test(lower)) paletteKey = 'desert';
  else if (/\b(ocean|sea|coast|coastal|wave|waves|harbor|arctic)\b/.test(lower)) paletteKey = 'ocean';
  else if (/\b(forest|trees?|pines?|moss|jungle|garden|botanical|meadow)\b/.test(lower)) paletteKey = 'forest';
  else if (/\b(kyoto|lanterns?|alley|tokyo|street|streets)\b/.test(lower)) paletteKey = 'kyoto';
  else if (/\b(alpine|mountains?|peaks?|glacier|fjord)\b/.test(lower)) paletteKey = 'alpine';
  else if (/\b(aurora|northern|cosmos|stars?|nebula)\b/.test(lower)) paletteKey = 'aurora';
  else if (/\b(sunset|golden|dusk|dawn|amber|alpenglow|horizon)\b/.test(lower)) paletteKey = 'sunset';
  else if (/\b(noir|monochrome|black and white|silver|minimal)\b/.test(lower)) paletteKey = 'noir';

  const hasMountains = /\b(mountains?|peaks?|alpine|ridge|ridges|cliff|cliffs|valley|canyon|volcano|hills|landscape)\b/.test(lower) ||
    style === 'atmospheric';
  const hasWater = /\b(lake|lakes|ocean|sea|river|water|reflection|reflections|pool|infinity|harbor|coast)\b/.test(lower);
  const hasArchitecture = /\b(pavilion|building|concrete|tower|bridge|temple|alley|city|room|window|arch|monolith|architecture|brutalist)\b/.test(lower) ||
    style === 'architectural';
  const hasFoliage = /\b(tree|trees|pine|pines|forest|branch|eucalyptus|leaf|leaves|plant|meadow|moss|garden|botanical)\b/.test(lower) ||
    style === 'botanical';
  const hasLanternsOrLights = /\b(lantern|lanterns|lamp|lamps|candle|candles|window|windows|city|street|streets|fire|ember|embers)\b/.test(lower);
  const hasSunOrMoon = /\b(sun|moon|eclipse|twilight|golden|dawn|dusk|morning|sunset|sunrise|alpenglow|sky)\b/.test(lower) ||
    !hasArchitecture;

  let mood: ParsedPromptScene['mood'] = 'serene';
  if (style === 'noir' || /\b(noir|monochrome|shadow|shadows)\b/.test(lower)) mood = 'noir';
  else if (/\b(rain|fog|mist|cloud|clouds|storm|overcast)\b/.test(lower)) mood = 'misty';
  else if (/\b(dramatic|epic|towering|brutalist|storm)\b/.test(lower)) mood = 'dramatic';
  else if (/\b(sunset|golden|warm|amber|desert|lantern|lanterns|alpenglow|dusk)\b/.test(lower)) mood = 'warm';
  else if (/\b(ocean|ice|alpine|night|blue|snow)\b/.test(lower)) mood = 'cool';

  let suggestedMotion: CameraMotion = 'zoom_in';
  if (/\b(pan|horizon|desert|coast|wide)\b/.test(lower)) suggestedMotion = 'pan_right';
  else if (/\b(tower|tall|alley|peak|peaks|ascend|sky)\b/.test(lower)) suggestedMotion = 'tilt_up';
  else if (/\b(orbit|pavilion|vessel|studio|product|sculpture)\b/.test(lower)) suggestedMotion = 'dolly_orbit';
  else if (/\b(pull|reveal|valley|vast)\b/.test(lower)) suggestedMotion = 'zoom_out';

  let suggestedAtmosphere: AtmosphereEffect = 'dust';
  if (/\b(rain|rainy|wet|storm|drizzle|monsoon)\b/.test(lower)) suggestedAtmosphere = 'rain';
  else if (/\b(snow|winter|frost|blizzard|ice)\b/.test(lower)) suggestedAtmosphere = 'snow';
  else if (/\b(mist|misty|fog|cloud|clouds|alpine|lake|morning)\b/.test(lower)) suggestedAtmosphere = 'mist';
  else if (/\b(golden|ray|rays|beam|window|sunset|sun)\b/.test(lower)) suggestedAtmosphere = 'rays';
  else if (/\b(minimal|clean|product)\b/.test(lower)) suggestedAtmosphere = 'none';

  const suggestedGrade: ColorGrade =
    mood === 'noir'
      ? 'silver_noir'
      : mood === 'warm'
      ? 'amber_film'
      : mood === 'cool'
      ? 'cool_slate'
      : 'neutral';

  const cleanPrompt = prompt.trim() || 'Quiet atmospheric landscape at twilight';
  const clauses = cleanPrompt
    .split(/[,.;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);

  const sceneBeats =
    clauses.length >= 3
      ? clauses.slice(0, 3)
      : [
          `Establishing frame · ${clauses[0] || cleanPrompt}`,
          `Mid-motion drift · ${suggestedAtmosphere === 'none' ? 'balanced tonal contrast' : `layered ${suggestedAtmosphere} depth`}`,
          `Final settle · ${mood} lighting hold`,
        ];

  return {
    palette: PALETTES[paletteKey],
    horizonY: hasWater ? 0.56 : hasArchitecture ? 0.63 : 0.58,
    hasMountains,
    hasWater,
    hasArchitecture,
    hasFoliage,
    hasLanternsOrLights,
    hasSunOrMoon,
    mood,
    suggestedMotion,
    suggestedAtmosphere,
    suggestedGrade,
    sceneBeats,
  };
}

export function buildLocalEnhancedPrompt(basePrompt: string, style: ImageStyle): string {
  const cleaned = basePrompt.trim() || 'Minimalist architectural courtyard at golden hour';
  const styleSuffix: Record<ImageStyle, string> = {
    editorial: 'medium-format documentary lighting, natural film grain, balanced dynamic range, quiet depth of field',
    architectural: 'crisp geometric shadows, honest raw concrete and stone textures, calm wide composition, Hasselblad clarity',
    atmospheric: 'layered volumetric mist, soft twilight alpenglow, expansive horizon scale, subtle aerial perspective',
    botanical: 'directional soft window light, delicate organic silhouettes, matte tactile surfaces, calm tonal separation',
    minimal: 'refined negative space, sculpted directional light, restrained muted palette, clean gallery framing',
    noir: 'high-contrast silver gelatin tonality, deep velvety shadows, glistening specular highlights, 35mm grain',
  };
  return `${cleaned}, ${styleSuffix[style]}`;
}
