import { Check, CheckCheck, Lock, Palette, RotateCcw, Sliders } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLanguage } from '../lib/i18n.tsx';
import {
  WALLPAPER_PRESETS,
  buildGradientCss,
  getPatternStyle,
  getPresetLabel,
} from '../lib/wallpaper.ts';
import type {
  WallpaperAngle,
  WallpaperConfig,
  WallpaperPatternId,
} from '../shared/types.ts';

interface WallpaperPickerProps {
  effectiveWallpaper: WallpaperConfig;
  scope: 'global' | 'chat';
  chatTitle?: string;
  hasChatOverride?: boolean;
  compact?: boolean;
  onApply: (config: WallpaperConfig) => void;
  onReset: () => void;
}

const DARK_SWATCH_HINTS = [
  '#050814',
  '#0d1b38',
  '#072227',
  '#062116',
  '#230913',
  '#1a112b',
  '#1c1917',
  '#0f172a',
];

export function WallpaperCanvasLayers({ wallpaper }: { wallpaper: WallpaperConfig }) {
  const gradient = buildGradientCss(wallpaper);
  const patternStyle = getPatternStyle(wallpaper.pattern, wallpaper.patternOpacity);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <div className="absolute inset-0 transition-all duration-200" style={{ background: gradient }} />
      {wallpaper.mode === 'custom' && (
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at center, rgba(0,0,0,0.18) 0%, rgba(0,0,0,0.46) 100%)',
          }}
        />
      )}
      {patternStyle && <div className="absolute inset-0" style={patternStyle} />}
    </div>
  );
}

export function WallpaperPicker({
  effectiveWallpaper,
  scope,
  chatTitle,
  hasChatOverride = false,
  compact = false,
  onApply,
  onReset,
}: WallpaperPickerProps) {
  const { lang, t } = useLanguage();
  const [draft, setDraft] = useState<WallpaperConfig>(effectiveWallpaper);

  useEffect(() => {
    setDraft(effectiveWallpaper);
  }, [effectiveWallpaper]);

  const patterns: Array<{ id: WallpaperPatternId; label: string }> = [
    { id: 'none', label: t('patternNone') },
    { id: 'doodle', label: t('patternDoodle') },
    { id: 'geometric', label: t('patternGeometric') },
    { id: 'dots', label: t('patternDots') },
    { id: 'topographic', label: t('patternTopographic') },
  ];

  const angles: Array<{ id: WallpaperAngle; label: string }> = [
    { id: '135deg', label: t('angleDiagonal') },
    { id: '180deg', label: t('angleVertical') },
    { id: '45deg', label: t('angleReverse') },
    { id: 'radial', label: t('angleRadial') },
  ];

  const opacityPercent = Math.round(draft.patternOpacity * 100);

  return (
    <div className="space-y-4">
      {/* Live Mini Message Bubble Preview */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-[#9ca3af]">
          <span className="font-medium text-white">
            {t('wallpaperPreview')}
            {scope === 'chat' && chatTitle ? ` · ${chatTitle}` : ''}
          </span>
          <span className="text-[11px] tabular-nums">
            {opacityPercent > 0 && draft.pattern !== 'none'
              ? `${patterns.find((p) => p.id === draft.pattern)?.label ?? ''} · ${opacityPercent}%`
              : draft.mode === 'custom'
                ? t('customGradient')
                : getPresetLabel(
                    WALLPAPER_PRESETS.find((p) => p.id === draft.presetId) ?? WALLPAPER_PRESETS[0],
                    lang
                  )}
          </span>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-white/[0.12] p-3.5">
          <WallpaperCanvasLayers wallpaper={draft} />
          <div className="relative z-10 space-y-2.5">
            <div className="mx-auto flex w-fit items-center gap-1.5 rounded-lg bg-black/45 px-2.5 py-1 text-[10px] text-[#d1d5db] backdrop-blur-sm">
              <Lock className="h-2.5 w-2.5 text-[#4f8ef7]" />
              <span>E2EE</span>
            </div>

            {/* Sample Incoming Bubble */}
            <div className="flex justify-start">
              <div className="max-w-[82%] rounded-2xl rounded-bl-sm border border-white/[0.08] bg-[#16161b]/95 px-3 py-2 text-xs text-[#f5f5f7] shadow-sm backdrop-blur-[2px]">
                <p className="leading-relaxed">{t('sampleIncomingMsg')}</p>
                <span className="mt-1 block text-right text-[10px] tabular-nums text-[#9ca3af]">
                  10:41
                </span>
              </div>
            </div>

            {/* Sample Outgoing Bubble */}
            <div className="flex justify-end">
              <div className="max-w-[82%] rounded-2xl rounded-br-sm border border-[#4f8ef7]/25 bg-[#1c2e4a]/95 px-3 py-2 text-xs text-white shadow-sm backdrop-blur-[2px]">
                <p className="leading-relaxed">{t('sampleOutgoingMsg')}</p>
                <div className="mt-1 flex items-center justify-end gap-1 text-[10px] tabular-nums text-[#cfe0ff]">
                  <span>10:42</span>
                  <CheckCheck className="h-3 w-3 text-[#4f8ef7]" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Mode Switcher: Curated Themes vs Custom Gradient Builder */}
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-[#141418] p-1">
        <button
          type="button"
          onClick={() => setDraft((cur) => ({ ...cur, mode: 'preset' }))}
          className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors ${
            draft.mode === 'preset'
              ? 'bg-[#4f8ef7] text-black'
              : 'text-[#9ca3af] hover:text-white'
          }`}
        >
          <Palette className="h-3.5 w-3.5 shrink-0" />
          <span>{t('curatedThemes')}</span>
        </button>
        <button
          type="button"
          onClick={() => setDraft((cur) => ({ ...cur, mode: 'custom' }))}
          className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors ${
            draft.mode === 'custom'
              ? 'bg-[#4f8ef7] text-black'
              : 'text-[#9ca3af] hover:text-white'
          }`}
        >
          <Sliders className="h-3.5 w-3.5 shrink-0" />
          <span>{t('customGradient')}</span>
        </button>
      </div>

      {/* Curated Dark Gradient Swatches */}
      {draft.mode === 'preset' ? (
        <div className={`grid gap-2 ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`}>
          {WALLPAPER_PRESETS.map((preset) => {
            const active = draft.presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  setDraft((cur) => ({ ...cur, mode: 'preset', presetId: preset.id }))
                }
                className={`group relative flex min-h-[60px] flex-col justify-between overflow-hidden rounded-xl border p-2.5 text-left transition-all ${
                  active
                    ? 'border-[#4f8ef7] ring-2 ring-[#4f8ef7]/40'
                    : 'border-white/[0.1] hover:border-white/[0.25]'
                }`}
                style={{ background: preset.gradient }}
              >
                <div className="flex w-full items-center justify-between">
                  <span className="flex items-center gap-1">
                    <span
                      className="h-2.5 w-2.5 rounded-full border border-white/20"
                      style={{ backgroundColor: preset.previewStart }}
                    />
                    <span
                      className="h-2.5 w-2.5 rounded-full border border-white/20"
                      style={{ backgroundColor: preset.previewEnd }}
                    />
                  </span>
                  {active && (
                    <span className="flex h-4.5 w-4.5 items-center justify-center rounded-full bg-[#4f8ef7] text-black">
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                </div>
                <span className="mt-2 truncate text-[11px] font-medium text-[#f5f5f7]">
                  {getPresetLabel(preset, lang)}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        /* Custom Two-Color Gradient Builder */
        <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#111114] p-3.5">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5">
              <span className="block text-[11px] font-medium text-[#d1d5db]">
                {t('startColor')}
              </span>
              <div className="flex min-h-[44px] items-center gap-2 rounded-xl border border-white/[0.1] bg-[#18181d] px-2.5">
                <input
                  type="color"
                  value={draft.customStart}
                  onChange={(e) =>
                    setDraft((cur) => ({ ...cur, mode: 'custom', customStart: e.target.value }))
                  }
                  className="h-7 w-7 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                />
                <span className="font-mono text-xs uppercase text-[#f5f5f7]">
                  {draft.customStart}
                </span>
              </div>
            </label>
            <label className="space-y-1.5">
              <span className="block text-[11px] font-medium text-[#d1d5db]">
                {t('endColor')}
              </span>
              <div className="flex min-h-[44px] items-center gap-2 rounded-xl border border-white/[0.1] bg-[#18181d] px-2.5">
                <input
                  type="color"
                  value={draft.customEnd}
                  onChange={(e) =>
                    setDraft((cur) => ({ ...cur, mode: 'custom', customEnd: e.target.value }))
                  }
                  className="h-7 w-7 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                />
                <span className="font-mono text-xs uppercase text-[#f5f5f7]">
                  {draft.customEnd}
                </span>
              </div>
            </label>
          </div>

          {/* Quick dark color chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            {DARK_SWATCH_HINTS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() =>
                  setDraft((cur) => ({ ...cur, mode: 'custom', customEnd: hex }))
                }
                aria-label={`Use dark tone ${hex}`}
                className="h-6 w-6 rounded-full border border-white/20 transition-transform hover:scale-110"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-[#d1d5db]">
              {t('gradientAngle')}
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {angles.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() =>
                    setDraft((cur) => ({ ...cur, mode: 'custom', customAngle: a.id }))
                  }
                  className={`min-h-[38px] rounded-lg px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                    draft.customAngle === a.id
                      ? 'bg-[#4f8ef7] text-black'
                      : 'bg-white/[0.06] text-[#d1d5db] hover:bg-white/[0.12]'
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Pattern Overlay Picker + Opacity Slider */}
      <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#111114] p-3.5">
        <span className="block text-xs font-medium text-white">{t('patternOverlay')}</span>
        <div className={`grid gap-1.5 ${compact ? 'grid-cols-3' : 'grid-cols-5'}`}>
          {patterns.map((p) => {
            const active = draft.pattern === p.id;
            const previewStyle = getPatternStyle(p.id, 0.35);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setDraft((cur) => ({ ...cur, pattern: p.id }))}
                className={`relative flex min-h-[48px] flex-col items-center justify-center overflow-hidden rounded-xl border px-2 py-2 text-[11px] font-medium transition-all ${
                  active
                    ? 'border-[#4f8ef7] bg-[#4f8ef7]/15 text-white'
                    : 'border-white/[0.08] bg-[#18181d] text-[#d1d5db] hover:border-white/[0.2]'
                }`}
              >
                {previewStyle && (
                  <span
                    className="pointer-events-none absolute inset-0"
                    style={previewStyle}
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 truncate whitespace-nowrap">{p.label}</span>
              </button>
            );
          })}
        </div>

        {draft.pattern !== 'none' && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#9ca3af]">{t('patternOpacity')}</span>
              <span className="font-mono font-medium tabular-nums text-white">
                {opacityPercent}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={40}
              step={2}
              value={opacityPercent}
              onChange={(e) =>
                setDraft((cur) => ({
                  ...cur,
                  patternOpacity: Number(e.target.value) / 100,
                }))
              }
              className="h-2 w-full cursor-pointer accent-[#4f8ef7]"
            />
          </div>
        )}
      </div>

      {/* Action Footer */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onApply(draft)}
          className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] px-4 text-xs font-semibold text-black whitespace-nowrap transition-colors hover:bg-[#659cf8]"
        >
          <Check className="h-4 w-4" />
          <span>{scope === 'chat' ? t('applyToThisChat') : t('applyWallpaper')}</span>
        </button>
        {(scope === 'global' || hasChatOverride) && (
          <button
            type="button"
            onClick={onReset}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3.5 text-xs font-medium text-[#d1d5db] whitespace-nowrap transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{scope === 'chat' ? t('useGlobalDefault') : t('resetDefault')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
