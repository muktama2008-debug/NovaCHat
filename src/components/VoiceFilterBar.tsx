import { AudioWaveform, Headphones, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { useLanguage } from '../lib/i18n.tsx';
import {
  VOICE_FILTER_PRESETS,
  getVoiceFilterLabel,
  getVoiceFilterPreset,
  type VoiceFilterId,
} from '../lib/voiceEffects.ts';

interface VoiceFilterBarProps {
  preset: VoiceFilterId;
  pitchSemitones: number;
  onChangePreset: (preset: VoiceFilterId) => void;
  onChangePitch: (semitones: number) => void;
  monitorEnabled?: boolean;
  onToggleMonitor?: () => void;
  compact?: boolean;
  disabled?: boolean;
}

export function VoiceFilterBar({
  preset,
  pitchSemitones,
  onChangePreset,
  onChangePitch,
  monitorEnabled,
  onToggleMonitor,
  compact = false,
  disabled = false,
}: VoiceFilterBarProps) {
  const { lang, t } = useLanguage();
  const [pitchOpen, setPitchOpen] = useState(false);

  const formattedPitch =
    pitchSemitones > 0
      ? `+${pitchSemitones.toFixed(1)} st`
      : `${pitchSemitones.toFixed(1)} st`;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#d1d5db]">
          <AudioWaveform className="h-3.5 w-3.5 text-[#4f8ef7]" />
          <span>{t('voiceEffectsTitle')}</span>
          {(preset !== 'normal' || Math.abs(pitchSemitones) >= 0.25) && (
            <>
              <span aria-hidden="true" className="text-[#6b7280]">·</span>
              <span className="text-[#4f8ef7] tabular-nums">
                {getVoiceFilterLabel(preset, lang)}
                {Math.abs(pitchSemitones) >= 0.25 ? ` (${formattedPitch})` : ''}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1">
          {onToggleMonitor && (
            <button
              type="button"
              onClick={onToggleMonitor}
              disabled={disabled}
              title={t('liveMonitorTooltip')}
              aria-label={t('liveMonitorTooltip')}
              className={`flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                monitorEnabled
                  ? 'border-[#22c55e]/45 bg-[#22c55e]/15 text-[#bbf7d0]'
                  : 'border-white/[0.08] bg-white/[0.03] text-[#9ca3af] hover:text-white'
              }`}
            >
              <Headphones className="h-3 w-3" />
              {!compact && <span>{t('monitorLabel')}</span>}
            </button>
          )}
          <button
            type="button"
            onClick={() => setPitchOpen((o) => !o)}
            disabled={disabled}
            title={t('pitchAdjustLabel')}
            aria-label={t('pitchAdjustLabel')}
            className={`flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              pitchOpen || Math.abs(pitchSemitones) >= 0.25
                ? 'border-[#4f8ef7]/45 bg-[#4f8ef7]/15 text-[#cfe0ff]'
                : 'border-white/[0.08] bg-white/[0.03] text-[#9ca3af] hover:text-white'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span className="tabular-nums">{t('pitchShort')}</span>
          </button>
        </div>
      </div>

      {/* Horizontal Filter Preset Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {VOICE_FILTER_PRESETS.map((item) => {
          const active = preset === item.id;
          return (
            <button
              key={item.id}
              type="button"
              disabled={disabled}
              onClick={() => {
                onChangePreset(item.id);
                onChangePitch(item.defaultSemitones);
              }}
              className={`flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
                active
                  ? 'border-[#4f8ef7] bg-[#4f8ef7] text-black'
                  : 'border-white/[0.08] bg-white/[0.04] text-[#d1d5db] hover:border-white/[0.2] hover:text-white'
              }`}
            >
              <span>{lang === 'bn' ? item.labelBn : item.labelEn}</span>
            </button>
          );
        })}
      </div>

      {/* Fine-Tune Pitch Slider (-8 to +8 semitones) */}
      {pitchOpen && (
        <div className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0e0e12] px-3 py-2">
          <span className="shrink-0 text-[11px] font-medium text-[#9ca3af]">
            {t('pitchAdjustLabel')}
          </span>
          <input
            type="range"
            min={-8}
            max={8}
            step={0.5}
            disabled={disabled}
            value={pitchSemitones}
            onChange={(e) => onChangePitch(Number(e.target.value))}
            aria-label={t('pitchAdjustLabel')}
            className="h-1.5 flex-1 cursor-pointer accent-[#4f8ef7]"
          />
          <span className="w-14 shrink-0 text-right font-mono text-[11px] tabular-nums text-white">
            {formattedPitch}
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChangePitch(getVoiceFilterPreset(preset).defaultSemitones)}
            title="Reset pitch"
            aria-label="Reset pitch"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#9ca3af] hover:bg-white/10 hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}
