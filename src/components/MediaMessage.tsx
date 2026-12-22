import { AlertTriangle, Download, FileText, Pause, Play } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { fetchEncryptedBlob, getAuthToken, getBlobDownloadUrl } from '../lib/api.ts';
import { decryptMediaBytes } from '../lib/crypto.ts';
import { formatDuration } from '../lib/format.ts';
import {
  EXECUTABLE_EXTENSIONS,
  formatBytes,
  type AttachmentRecord,
} from '../shared/types.ts';

interface MediaMessageProps {
  attachment: AttachmentRecord;
  isMine: boolean;
}

const blobUrlCache = new Map<string, string>();
const decodedWaveformCache = new Map<string, number[]>();
const SPEED_STORAGE_KEY = 'nova_voice_speed';
const WAVEFORM_BAR_COUNT = 36;
const DEFAULT_WAVEFORM = [
  0.24, 0.38, 0.56, 0.42, 0.78, 0.62, 0.9, 0.52, 0.7, 0.34, 0.6, 0.84,
  0.46, 0.58, 0.72, 0.4, 0.3, 0.64, 0.76, 0.5, 0.36, 0.68, 0.44, 0.3,
  0.54, 0.74, 0.48, 0.62, 0.32, 0.52, 0.66, 0.4, 0.28, 0.46, 0.34, 0.24,
];

function readSavedSpeed(): 1 | 1.5 | 2 {
  try {
    const raw = window.localStorage.getItem(SPEED_STORAGE_KEY);
    if (raw === '1.5') return 1.5;
    if (raw === '2') return 2;
  } catch {
    // ignore storage error
  }
  return 1;
}

function saveSpeed(speed: 1 | 1.5 | 2) {
  try {
    window.localStorage.setItem(SPEED_STORAGE_KEY, String(speed));
  } catch {
    // ignore storage error
  }
}

function resampleBars(source: number[], count: number): number[] {
  if (!source.length) return DEFAULT_WAVEFORM.slice(0, count);
  if (source.length === count) return source.map((v) => Math.max(0.16, Math.min(1, v)));
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i / count) * source.length);
    const end = Math.max(start + 1, Math.floor(((i + 1) / count) * source.length));
    let sum = 0;
    for (let j = start; j < end && j < source.length; j++) {
      sum += source[j] ?? 0.25;
    }
    const avg = sum / Math.max(1, Math.min(end, source.length) - start);
    out.push(Math.max(0.16, Math.min(1, avg)));
  }
  return out;
}

async function decodeWaveformFromUrl(url: string, cacheKey: string): Promise<number[] | null> {
  const cached = decodedWaveformCache.get(cacheKey);
  if (cached) return cached;
  try {
    const res = await fetch(url);
    const buf = await res.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    const ctx = new AudioCtx();
    try {
      const audioBuf = await ctx.decodeAudioData(buf);
      const channel = audioBuf.getChannelData(0);
      const blockSize = Math.max(1, Math.floor(channel.length / WAVEFORM_BAR_COUNT));
      const peaks: number[] = [];
      let maxPeak = 0.01;
      for (let i = 0; i < WAVEFORM_BAR_COUNT; i++) {
        let peak = 0;
        const offset = i * blockSize;
        for (let j = 0; j < blockSize && offset + j < channel.length; j++) {
          const val = Math.abs(channel[offset + j]);
          if (val > peak) peak = val;
        }
        peaks.push(peak);
        if (peak > maxPeak) maxPeak = peak;
      }
      const normalized = peaks.map((p) => Math.max(0.16, Math.min(1, p / maxPeak)));
      decodedWaveformCache.set(cacheKey, normalized);
      return normalized;
    } finally {
      await ctx.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

async function loadDecryptedObjectUrl(att: AttachmentRecord): Promise<string> {
  const cached = blobUrlCache.get(att.storageKey);
  if (cached) return cached;
  const encBytes = await fetchEncryptedBlob(att.storageKey);
  let plainBytes = encBytes;
  if (att.encryptedKey && att.iv) {
    plainBytes = await decryptMediaBytes(encBytes, att.encryptedKey, att.iv);
  }
  const blob = new Blob([plainBytes as BlobPart], { type: att.mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(att.storageKey, url);
  return url;
}

function getFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot).toLowerCase();
}

export function MediaMessage({ attachment, isMine }: MediaMessageProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(
    () => blobUrlCache.get(attachment.storageKey) ?? null
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  // Audio player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [speed, setSpeed] = useState<1 | 1.5 | 2>(() => readSavedSpeed());
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(attachment.durationSec ?? 0);
  const [hoverFrac, setHoverFrac] = useState<number | null>(null);
  const [decodedBars, setDecodedBars] = useState<number[] | null>(
    () => decodedWaveformCache.get(attachment.storageKey) ?? null
  );

  const isImage = attachment.mimeType.startsWith('image/');
  const isVideo = attachment.mimeType.startsWith('video/');
  const isAudio = attachment.mimeType.startsWith('audio/');
  const fileExt = getFileExtension(attachment.fileName);
  const isExecutable = EXECUTABLE_EXTENSIONS.has(fileExt);

  useEffect(() => {
    if (objectUrl || (!isImage && !isAudio)) return;
    let active = true;
    setLoading(true);
    loadDecryptedObjectUrl(attachment)
      .then((url) => {
        if (active) setObjectUrl(url);
      })
      .catch(() => {
        if (active) setError('Media unavailable');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attachment, isAudio, isImage, objectUrl]);

  // Decode real waveform automatically for audio files that lack precomputed waveform peaks
  useEffect(() => {
    if (!isAudio || !objectUrl) return;
    if (attachment.waveform && attachment.waveform.length > 0) return;
    if (decodedBars) return;
    let active = true;
    void decodeWaveformFromUrl(objectUrl, attachment.storageKey).then((bars) => {
      if (active && bars) setDecodedBars(bars);
    });
    return () => {
      active = false;
    };
  }, [isAudio, objectUrl, attachment.waveform, attachment.storageKey, decodedBars]);

  const bars = useMemo(() => {
    if (attachment.waveform && attachment.waveform.length > 0) {
      return resampleBars(attachment.waveform, WAVEFORM_BAR_COUNT);
    }
    if (decodedBars && decodedBars.length > 0) {
      return decodedBars;
    }
    return DEFAULT_WAVEFORM;
  }, [attachment.waveform, decodedBars]);

  async function ensureLoaded(): Promise<string | null> {
    if (objectUrl) return objectUrl;
    setLoading(true);
    setError(null);
    try {
      const url = await loadDecryptedObjectUrl(attachment);
      setObjectUrl(url);
      return url;
    } catch {
      setError('Failed to decrypt attachment');
      return null;
    } finally {
      setLoading(false);
    }
  }

  async function handleDownload() {
    if (!attachment.encryptedKey && !attachment.iv) {
      const token = getAuthToken();
      const res = await fetch(getBlobDownloadUrl(attachment.storageKey, true), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        setError('Download failed');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = attachment.fileName;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return;
    }
    const url = await ensureLoaded();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = attachment.fileName;
    a.click();
  }

  function applyPlaybackRate(el: HTMLAudioElement, rate: 1 | 1.5 | 2) {
    el.playbackRate = rate;
    if ('preservesPitch' in el) {
      el.preservesPitch = true;
    }
  }

  async function seekToFraction(frac: number) {
    const clamped = Math.max(0, Math.min(1, frac));
    setProgress(clamped);
    const url = await ensureLoaded();
    if (!url) return;
    const el = audioRef.current;
    if (!el) return;
    if (el.src !== url) el.src = url;
    const dur =
      el.duration && Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : audioDuration;
    if (dur > 0) {
      const target = clamped * dur;
      el.currentTime = target;
      setCurrentTime(target);
    }
  }

  function calcFrac(clientX: number): number {
    const rect = waveRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }

  function handleWavePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    scrubbingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const frac = calcFrac(e.clientX);
    setHoverFrac(frac);
    void seekToFraction(frac);
  }

  function handleWavePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const frac = calcFrac(e.clientX);
    setHoverFrac(frac);
    if (scrubbingRef.current) {
      void seekToFraction(frac);
    }
  }

  function handleWavePointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (scrubbingRef.current) {
      scrubbingRef.current = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if not captured
      }
    }
  }

  function handleWaveKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const dur = audioDuration || 1;
    const step = 5 / dur;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      void seekToFraction(progress + step);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      void seekToFraction(progress - step);
    }
  }

  async function toggleAudio() {
    const url = await ensureLoaded();
    if (!url) return;
    const el = audioRef.current;
    if (!el) return;
    if (el.src !== url) el.src = url;
    applyPlaybackRate(el, speed);
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      await el.play().catch(() => setError('Playback blocked'));
      setPlaying(true);
    }
  }

  function cycleSpeed() {
    const next: 1 | 1.5 | 2 = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    setSpeed(next);
    saveSpeed(next);
    if (audioRef.current) applyPlaybackRate(audioRef.current, next);
  }

  if (isAudio) {
    const totalDur = audioDuration || attachment.durationSec || 0;
    const displayTime =
      hoverFrac !== null && totalDur > 0
        ? hoverFrac * totalDur
        : playing || progress > 0
          ? currentTime
          : totalDur;

    return (
      <div className="flex min-w-[248px] max-w-[320px] items-center gap-3 py-1">
        <audio
          ref={audioRef}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration;
            if (dur && Number.isFinite(dur) && dur > 0) {
              setAudioDuration(dur);
            }
          }}
          onTimeUpdate={(e) => {
            if (scrubbingRef.current) return;
            const el = e.currentTarget;
            setCurrentTime(el.currentTime);
            const dur =
              el.duration && Number.isFinite(el.duration) && el.duration > 0
                ? el.duration
                : totalDur || 1;
            setProgress(Math.min(1, el.currentTime / dur));
          }}
          onEnded={() => {
            setPlaying(false);
            setProgress(0);
            setCurrentTime(0);
          }}
        />
        <button
          type="button"
          onClick={toggleAudio}
          aria-label={playing ? 'Pause voice note' : 'Play voice note'}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${
            isMine
              ? 'bg-[#4f8ef7] text-black hover:bg-[#659cf8]'
              : 'bg-white/14 text-white hover:bg-white/22'
          }`}
        >
          {playing ? (
            <Pause className="h-4.5 w-4.5 fill-current" />
          ) : (
            <Play className="h-4.5 w-4.5 translate-x-[1px] fill-current" />
          )}
        </button>

        <div className="min-w-0 flex-1 space-y-1.5">
          {/* Interactive scrubbable visual waveform */}
          <div
            ref={waveRef}
            role="slider"
            tabIndex={0}
            aria-label="Seek audio waveform"
            aria-valuemin={0}
            aria-valuemax={Math.round(totalDur)}
            aria-valuenow={Math.round(currentTime)}
            onPointerDown={handleWavePointerDown}
            onPointerMove={handleWavePointerMove}
            onPointerUp={handleWavePointerUp}
            onPointerCancel={handleWavePointerUp}
            onPointerLeave={() => {
              if (!scrubbingRef.current) setHoverFrac(null);
            }}
            onKeyDown={handleWaveKeyDown}
            className="group relative flex h-8 cursor-pointer touch-none select-none items-center gap-[2px] rounded-md px-0.5 focus:outline-none focus:ring-1 focus:ring-[#4f8ef7]"
          >
            {bars.map((val, idx) => {
              const frac = idx / Math.max(1, bars.length - 1);
              const filled = frac <= progress;
              const previewed = hoverFrac !== null && frac <= hoverFrac && !filled;
              return (
                <span
                  key={idx}
                  className={`flex-1 rounded-full transition-colors ${
                    filled
                      ? 'bg-[#4f8ef7]'
                      : previewed
                        ? 'bg-[#4f8ef7]/45'
                        : 'bg-white/24 group-hover:bg-white/32'
                  }`}
                  style={{ height: `${Math.max(20, Math.min(100, Math.round(val * 100)))}%` }}
                />
              );
            })}
            {/* Active playhead knob */}
            <span
              className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow ring-2 ring-[#4f8ef7] transition-opacity"
              style={{
                left: `${Math.max(2, Math.min(98, progress * 100))}%`,
                opacity: playing || progress > 0 || hoverFrac !== null ? 1 : 0,
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-[#9ca3af]">
            <span>
              {formatDuration(displayTime)}
              {hoverFrac === null && totalDur > 0 && (playing || progress > 0) ? (
                <span className="text-[#6b7280]"> / {formatDuration(totalDur)}</span>
              ) : null}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={cycleSpeed}
                aria-label={`Playback speed ${speed}x`}
                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                  speed > 1
                    ? 'bg-[#4f8ef7]/20 text-[#9ec3ff] hover:bg-[#4f8ef7]/30'
                    : 'bg-white/[0.08] text-[#d1d5db] hover:bg-white/[0.14]'
                }`}
              >
                {speed}x
              </button>
              <button
                type="button"
                onClick={handleDownload}
                title="Download audio"
                aria-label="Download audio"
                className="flex h-5 w-5 items-center justify-center rounded text-[#9ca3af] hover:bg-white/10 hover:text-white"
              >
                <Download className="h-3 w-3" />
              </button>
            </div>
          </div>
          {error && <p className="text-[11px] text-[#ef4444]">{error}</p>}
        </div>
      </div>
    );
  }

  if (isImage) {
    const src = objectUrl ?? attachment.thumbnailDataUrl;
    return (
      <div className="space-y-1.5">
        {src ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="block overflow-hidden rounded-xl border border-white/[0.08] bg-black/40 text-left focus:outline-none focus:ring-2 focus:ring-[#4f8ef7]"
          >
            <img
              src={src}
              alt={attachment.fileName}
              referrerPolicy="no-referrer"
              className={`max-w-full object-cover transition-transform ${
                expanded ? 'max-h-[480px] w-full' : 'max-h-[260px] min-w-[180px]'
              }`}
            />
          </button>
        ) : (
          <div className="flex h-36 w-56 items-center justify-center rounded-xl bg-white/[0.04] text-xs text-[#9ca3af]">
            {loading ? 'Decrypting image…' : error ?? 'Image attachment'}
          </div>
        )}
        <div className="flex items-center justify-between gap-3 text-[11px] text-[#9ca3af]">
          <span className="truncate">{attachment.fileName}</span>
          <span className="shrink-0 tabular-nums">{formatBytes(attachment.sizeBytes)}</span>
        </div>
      </div>
    );
  }

  if (isVideo) {
    const isLargeStream =
      !attachment.encryptedKey && !attachment.iv && attachment.sizeBytes > 50 * 1024 * 1024;
    if (isLargeStream) {
      return (
        <button
          type="button"
          onClick={handleDownload}
          className="flex min-w-[220px] max-w-[300px] items-center gap-3 rounded-xl border border-white/[0.08] bg-black/35 p-3 text-left transition-colors hover:bg-white/[0.06]"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#4f8ef7]/15 text-[#4f8ef7]">
            <Play className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-white">{attachment.fileName}</p>
            <p className="mt-0.5 text-[11px] tabular-nums text-[#9ca3af]">
              {formatBytes(attachment.sizeBytes)} · Cloud Stream
            </p>
          </div>
          <Download className="h-4 w-4 shrink-0 text-[#9ca3af]" />
        </button>
      );
    }
    return (
      <div className="space-y-1.5">
        {objectUrl ? (
          <video
            src={objectUrl}
            controls
            className="max-h-[260px] max-w-[300px] rounded-xl border border-white/[0.08] bg-black"
          />
        ) : (
          <button
            type="button"
            onClick={ensureLoaded}
            className="flex h-36 w-60 flex-col items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-black/50 text-xs text-[#d1d5db] transition-colors hover:bg-white/[0.06]"
          >
            <Play className="h-6 w-6 text-[#4f8ef7]" />
            <span>{loading ? 'Loading video…' : `Play ${attachment.fileName}`}</span>
            <span className="text-[11px] tabular-nums text-[#6b7280]">
              {formatBytes(attachment.sizeBytes)}
            </span>
          </button>
        )}
        {error && <p className="text-[11px] text-[#ef4444]">{error}</p>}
      </div>
    );
  }

  // Any-type file / document attachment with extension badge and executable warning
  const extLabel = fileExt ? fileExt.slice(1).toUpperCase().slice(0, 5) : 'FILE';

  return (
    <div className="min-w-[228px] max-w-[308px] space-y-1.5">
      <button
        type="button"
        onClick={handleDownload}
        className="flex w-full items-center gap-3 rounded-xl border border-white/[0.08] bg-black/30 p-3 text-left transition-colors hover:bg-white/[0.06]"
      >
        <div
          className={`flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-lg ${
            isExecutable
              ? 'bg-[#f59e0b]/15 text-[#fbbf24]'
              : 'bg-[#4f8ef7]/15 text-[#4f8ef7]'
          }`}
        >
          <FileText className="h-4 w-4" />
          <span className="mt-0.5 text-[8px] font-bold tracking-wide">{extLabel}</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium text-white">{attachment.fileName}</p>
          <p className="mt-0.5 text-[11px] tabular-nums text-[#9ca3af]">
            {formatBytes(attachment.sizeBytes)} ·{' '}
            {attachment.encryptedKey ? 'Encrypted' : 'Cloud Stream'}
          </p>
        </div>
        <Download className="h-4 w-4 shrink-0 text-[#9ca3af]" />
      </button>
      {isExecutable && (
        <p className="flex items-center gap-1.5 px-1 text-[10px] text-[#fbbf24]">
          <AlertTriangle className="h-3 w-3 shrink-0" />
          <span>Executable/installer file — only open from trusted senders.</span>
        </p>
      )}
      {error && <p className="px-1 text-[11px] text-[#ef4444]">{error}</p>}
    </div>
  );
}
