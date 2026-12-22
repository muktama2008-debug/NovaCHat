import type { CSSProperties } from 'react';
import type {
  LanguageCode,
  WallpaperAngle,
  WallpaperConfig,
  WallpaperPatternId,
} from '../shared/types.ts';

export interface WallpaperPreset {
  id: string;
  nameEn: string;
  nameBn: string;
  gradient: string;
  previewStart: string;
  previewEnd: string;
}

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  {
    id: 'obsidian',
    nameEn: 'Classic Obsidian',
    nameBn: 'ক্লাসিক অবসিডিয়ান',
    gradient: 'linear-gradient(180deg, #000000 0%, #07070a 100%)',
    previewStart: '#000000',
    previewEnd: '#09090d',
  },
  {
    id: 'indigo',
    nameEn: 'Midnight Indigo',
    nameBn: 'মিডনাইট ইন্ডিগো',
    gradient: 'radial-gradient(circle at 20% 15%, rgba(79, 142, 247, 0.20) 0%, transparent 55%), linear-gradient(145deg, #050814 0%, #0d1633 100%)',
    previewStart: '#070b1d',
    previewEnd: '#101d42',
  },
  {
    id: 'aurora',
    nameEn: 'Northern Aurora',
    nameBn: 'নর্দার্ন অরোরা',
    gradient: 'radial-gradient(circle at 80% 12%, rgba(34, 197, 94, 0.14) 0%, transparent 48%), radial-gradient(circle at 18% 85%, rgba(56, 189, 248, 0.16) 0%, transparent 52%), linear-gradient(160deg, #041117 0%, #0b2229 100%)',
    previewStart: '#061920',
    previewEnd: '#0e2d34',
  },
  {
    id: 'emerald',
    nameEn: 'Deep Emerald',
    nameBn: 'ডিপ পান্না',
    gradient: 'radial-gradient(circle at 50% 0%, rgba(16, 185, 129, 0.16) 0%, transparent 60%), linear-gradient(155deg, #03110b 0%, #092418 100%)',
    previewStart: '#04140d',
    previewEnd: '#0d2e1f',
  },
  {
    id: 'crimson',
    nameEn: 'Crimson Dusk',
    nameBn: 'ক্রিমসন ডাস্ক',
    gradient: 'radial-gradient(circle at 85% 20%, rgba(244, 63, 94, 0.15) 0%, transparent 52%), linear-gradient(145deg, #13060a 0%, #240c14 100%)',
    previewStart: '#16070c',
    previewEnd: '#2b0f19',
  },
  {
    id: 'sapphire',
    nameEn: 'Cosmic Sapphire',
    nameBn: 'কসমিক স্যাফায়ার',
    gradient: 'radial-gradient(circle at 15% 20%, rgba(99, 102, 241, 0.18) 0%, transparent 52%), linear-gradient(135deg, #060d1f 0%, #102344 100%)',
    previewStart: '#071026',
    previewEnd: '#132a52',
  },
  {
    id: 'graphite',
    nameEn: 'Warm Graphite',
    nameBn: 'ওয়ার্ম গ্রাফাইট',
    gradient: 'linear-gradient(150deg, #0b0b0e 0%, #18171d 55%, #111116 100%)',
    previewStart: '#0d0d11',
    previewEnd: '#1d1c23',
  },
  {
    id: 'slate',
    nameEn: 'Starlit Slate',
    nameBn: 'স্টারলিট স্লেট',
    gradient: 'radial-gradient(circle at 75% 80%, rgba(148, 163, 184, 0.12) 0%, transparent 50%), linear-gradient(165deg, #070b11 0%, #131c29 100%)',
    previewStart: '#090e16',
    previewEnd: '#172334',
  },
];

export const DEFAULT_WALLPAPER: WallpaperConfig = {
  mode: 'preset',
  presetId: 'obsidian',
  customStart: '#081024',
  customEnd: '#150d26',
  customAngle: '135deg',
  pattern: 'none',
  patternOpacity: 0.16,
};

const PATTERN_SVGS: Record<Exclude<WallpaperPatternId, 'none'>, { svg: string; size: string }> = {
  doodle: {
    size: '140px 140px',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140" viewBox="0 0 140 140" fill="none" stroke="rgba(255,255,255,0.9)" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M22 20h18a5 5 0 0 1 5 5v9a5 5 0 0 1-5 5H30l-6 5v-5h-2a5 5 0 0 1-5-5v-9a5 5 0 0 1 5-5z"/><path d="M98 18l3.2 6.5 7.1 1-5.1 5 1.2 7.1-6.4-3.4-6.4 3.4 1.2-7.1-5.1-5 7.1-1z"/><circle cx="32" cy="86" r="9"/><path d="M28 84h.01M36 84h.01M28.5 89a4.5 4.5 0 0 0 7 0"/><path d="M88 78c4-5 12-5 16 0-3 6-7 10-8 14-1-4-5-8-8-14z"/><path d="M114 114a10 10 0 0 1-14-14 8 8 0 0 0 14 14z"/><path d="M56 54l4 4m4-4l-4 4"/><path d="M62 114v-9m4 9v-12m4 12v-7"/></svg>`,
  },
  geometric: {
    size: '48px 48px',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="1"><path d="M24 0L48 24L24 48L0 24Z"/><circle cx="24" cy="24" r="4"/><path d="M0 0L12 12M48 0L36 12M0 48L12 36M48 48L36 36"/></svg>`,
  },
  dots: {
    size: '24px 24px',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><circle cx="4" cy="4" r="1.4" fill="rgba(255,255,255,0.88)"/><circle cx="16" cy="16" r="1.1" fill="rgba(255,255,255,0.55)"/></svg>`,
  },
  topographic: {
    size: '160px 160px',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="1.2"><path d="M0 32c28-14 52 16 80 4s52-18 80 0"/><path d="M0 72c32-18 48 20 84 6s46-22 76-4"/><path d="M0 112c24 14 54-16 86-2s48 18 74 2"/><path d="M0 148c30-12 58 14 88 2s42-14 72 0"/><circle cx="52" cy="52" r="14"/><circle cx="118" cy="96" r="18"/></svg>`,
  },
};

export function sanitizeHexColor(hex: string, fallback: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : fallback;
}

export function sanitizeWallpaperConfig(raw: unknown): WallpaperConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_WALLPAPER;
  const obj = raw as Partial<WallpaperConfig>;
  const mode = obj.mode === 'custom' ? 'custom' : 'preset';
  const presetExists = WALLPAPER_PRESETS.some((p) => p.id === obj.presetId);
  const presetId = presetExists ? obj.presetId! : DEFAULT_WALLPAPER.presetId;
  const customAngle: WallpaperAngle =
    obj.customAngle === '180deg' || obj.customAngle === '45deg' || obj.customAngle === 'radial'
      ? obj.customAngle
      : '135deg';
  const pattern: WallpaperPatternId =
    obj.pattern === 'doodle' ||
    obj.pattern === 'geometric' ||
    obj.pattern === 'dots' ||
    obj.pattern === 'topographic'
      ? obj.pattern
      : 'none';
  const opacityNum = typeof obj.patternOpacity === 'number' ? obj.patternOpacity : DEFAULT_WALLPAPER.patternOpacity;
  const patternOpacity = Math.max(0, Math.min(0.4, opacityNum));

  return {
    mode,
    presetId,
    customStart: sanitizeHexColor(obj.customStart ?? '', DEFAULT_WALLPAPER.customStart),
    customEnd: sanitizeHexColor(obj.customEnd ?? '', DEFAULT_WALLPAPER.customEnd),
    customAngle,
    pattern,
    patternOpacity,
  };
}

export function buildGradientCss(config: WallpaperConfig): string {
  if (config.mode === 'custom') {
    const start = sanitizeHexColor(config.customStart, DEFAULT_WALLPAPER.customStart);
    const end = sanitizeHexColor(config.customEnd, DEFAULT_WALLPAPER.customEnd);
    if (config.customAngle === 'radial') {
      return `radial-gradient(circle at 25% 20%, ${start} 0%, ${end} 90%)`;
    }
    return `linear-gradient(${config.customAngle}, ${start} 0%, ${end} 100%)`;
  }
  const preset =
    WALLPAPER_PRESETS.find((p) => p.id === config.presetId) ?? WALLPAPER_PRESETS[0];
  return preset.gradient;
}

export function getPatternStyle(
  pattern: WallpaperPatternId,
  opacity: number
): CSSProperties | null {
  if (pattern === 'none' || opacity <= 0) return null;
  const def = PATTERN_SVGS[pattern];
  const dataUrl = `url("data:image/svg+xml,${encodeURIComponent(def.svg)}")`;
  return {
    backgroundImage: dataUrl,
    backgroundRepeat: 'repeat',
    backgroundSize: def.size,
    opacity: Math.max(0, Math.min(0.4, opacity)),
  };
}

export function getPresetLabel(preset: WallpaperPreset, lang: LanguageCode): string {
  return lang === 'bn' ? preset.nameBn : preset.nameEn;
}
