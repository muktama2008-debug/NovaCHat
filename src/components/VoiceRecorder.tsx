import { Pause, Play, Send, Square, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDuration } from '../lib/format.ts';
import { useLanguage } from '../lib/i18n.tsx';

interface VoiceRecorderProps {
  onSend: (result: {
    bytes: Uint8Array;
    mimeType: string;
    durationSec: number;
    waveform: number[];
  }) => void;
  onCancel: () => void;
}

const MAX_RECORD_SEC = 300; // 5 minutes
const WAVEFORM_BUCKETS = 36;

export function VoiceRecorder({ onSend, onCancel }: VoiceRecorderProps) {
  const { lang } = useLanguage();
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [levels, setLevels] = useState<number[]>(Array(30).fill(0.18));
  const [preview, setPreview] = useState<{
    url: string;
    bytes: Uint8Array;
    mimeType: string;
    durationSec: number;
    waveform: number[];
  } | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewProgress, setPreviewProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const onSendRef = useRef(onSend);
  const sendAfterStopRef = useRef(false);
  const previewAfterStopRef = useRef(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const waveformHistoryRef = useRef<number[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const elapsedRef = useRef(0);
  const canceledRef = useRef(false);

  useEffect(() => {
    onSendRef.current = onSend;
  }, [onSend]);

  useEffect(() => {
    return () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    };
  }, [preview?.url]);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;

    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setError(
            lang === 'bn'
              ? 'এই ব্রাউজারে মাইক্রোফোন রেকর্ডিং সমর্থিত নয়'
              : 'Microphone recording is not supported in this browser'
          );
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
          },
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
            ? 'audio/ogg;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/mp4')
              ? 'audio/mp4'
              : '';

        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);

        mediaRecorderRef.current = recorder;
        chunksRef.current = [];
        waveformHistoryRef.current = [];

        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunksRef.current.push(ev.data);
        };

        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          audioCtxRef.current?.close().catch(() => {});
          if (canceledRef.current || chunksRef.current.length === 0) return;

          const finalMime = recorder.mimeType || 'audio/webm';
          const blob = new Blob(chunksRef.current, { type: finalMime });
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const rawHist = waveformHistoryRef.current;
          const sampled: number[] = [];
          for (let i = 0; i < WAVEFORM_BUCKETS; i++) {
            const idx = Math.floor((i / WAVEFORM_BUCKETS) * Math.max(1, rawHist.length));
            sampled.push(Number((rawHist[idx] ?? 0.25).toFixed(2)));
          }
          const result = {
            bytes,
            mimeType: finalMime,
            durationSec: Math.max(1, elapsedRef.current),
            waveform: sampled,
          };

          if (previewAfterStopRef.current && !sendAfterStopRef.current) {
            previewAfterStopRef.current = false;
            const url = URL.createObjectURL(blob);
            setPreview({ url, ...result });
          } else {
            onSendRef.current(result);
          }
        };

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);

        recorder.start(200);

        const dataArr = new Uint8Array(analyser.frequencyBinCount);
        timer = window.setInterval(() => {
          if (mediaRecorderRef.current?.state !== 'recording') return;
          elapsedRef.current += 0.15;
          setElapsed(elapsedRef.current);
          analyser.getByteFrequencyData(dataArr);
          const avg = dataArr.reduce((s, v) => s + v, 0) / dataArr.length / 255;
          const normalized = Math.max(0.14, Math.min(1, avg * 2.35));
          waveformHistoryRef.current.push(normalized);
          setLevels((prev) => [...prev.slice(1), normalized]);
          if (elapsedRef.current >= MAX_RECORD_SEC) {
            sendAfterStopRef.current = true;
            recorder.stop();
          }
        }, 150);
      } catch {
        setError(
          lang === 'bn'
            ? 'মাইক্রোফোন অনুমতি দেওয়া হয়নি। ব্রাউজার সেটিংস থেকে অনুমতি দিন।'
            : 'Microphone permission denied. Allow microphone access in your browser settings.'
        );
      }
    }

    void start();

    return () => {
      active = false;
      if (timer) clearInterval(timer);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        canceledRef.current = true;
        mediaRecorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      audioCtxRef.current?.close().catch(() => {});
    };
    // Intentionally mount-only so parent re-renders never cancel an active recording.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handlePauseToggle() {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      setPaused(true);
    } else if (rec.state === 'paused') {
      rec.resume();
      setPaused(false);
    }
  }

  function handleStopForPreview() {
    const rec = mediaRecorderRef.current;
    if (!rec || rec.state === 'inactive') return;
    canceledRef.current = false;
    sendAfterStopRef.current = false;
    previewAfterStopRef.current = true;
    rec.stop();
  }

  function handleCancel() {
    canceledRef.current = true;
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    onCancel();
  }

  function handleSend() {
    if (preview) {
      onSendRef.current({
        bytes: preview.bytes,
        mimeType: preview.mimeType,
        durationSec: preview.durationSec,
        waveform: preview.waveform,
      });
      return;
    }
    canceledRef.current = false;
    sendAfterStopRef.current = true;
    previewAfterStopRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }

  function togglePreviewPlay() {
    const el = previewAudioRef.current;
    if (!el || !preview) return;
    if (previewPlaying) {
      el.pause();
      setPreviewPlaying(false);
    } else {
      void el.play().catch(() => {});
      setPreviewPlaying(true);
    }
  }

  if (error) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#ef4444]/30 bg-[#18181d] px-4 py-2.5 text-xs text-[#fca5a5]">
        <span>{error}</span>
        <button
          type="button"
          onClick={onCancel}
          className="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 text-white hover:bg-white/15"
        >
          {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
        </button>
      </div>
    );
  }

  if (preview) {
    return (
      <div className="flex items-center gap-2.5 rounded-2xl border border-[#4f8ef7]/35 bg-[#141418] px-3 py-2">
        <audio
          ref={previewAudioRef}
          src={preview.url}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            const dur =
              el.duration && Number.isFinite(el.duration) && el.duration > 0
                ? el.duration
                : preview.durationSec;
            setPreviewProgress(Math.min(1, el.currentTime / Math.max(0.1, dur)));
          }}
          onEnded={() => {
            setPreviewPlaying(false);
            setPreviewProgress(0);
          }}
        />
        <button
          type="button"
          onClick={handleCancel}
          aria-label={lang === 'bn' ? 'মুছে ফেলুন' : 'Discard voice recording'}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#ef4444] transition-colors hover:bg-[#ef4444]/15"
        >
          <Trash2 className="h-4.5 w-4.5" />
        </button>
        <button
          type="button"
          onClick={togglePreviewPlay}
          aria-label={previewPlaying ? 'Pause preview' : 'Play preview'}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.1] text-white transition-colors hover:bg-white/[0.18]"
        >
          {previewPlaying ? (
            <Pause className="h-4 w-4 fill-current" />
          ) : (
            <Play className="h-4 w-4 translate-x-[1px] fill-current" />
          )}
        </button>
        <div className="flex h-7 flex-1 items-center gap-[2px] overflow-hidden">
          {preview.waveform.slice(0, 32).map((lv, i) => {
            const frac = i / 31;
            const filled = frac <= previewProgress;
            return (
              <span
                key={i}
                className={`flex-1 rounded-full transition-colors ${
                  filled ? 'bg-[#4f8ef7]' : 'bg-white/25'
                }`}
                style={{ height: `${Math.max(18, Math.round(lv * 100))}%` }}
              />
            );
          })}
        </div>
        <span className="w-10 shrink-0 text-right font-mono text-xs tabular-nums text-[#d1d5db]">
          {formatDuration(preview.durationSec)}
        </span>
        <button
          type="button"
          onClick={handleSend}
          aria-label={lang === 'bn' ? 'ভয়েস মেসেজ পাঠান' : 'Send voice note'}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#4f8ef7] text-black transition-colors hover:bg-[#659cf8]"
        >
          <Send className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 rounded-2xl border border-white/[0.1] bg-[#141418] px-3 py-2">
      <button
        type="button"
        onClick={handleCancel}
        aria-label={lang === 'bn' ? 'বাতিল করুন' : 'Cancel voice recording'}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#ef4444] transition-colors hover:bg-[#ef4444]/15"
      >
        <Trash2 className="h-4.5 w-4.5" />
      </button>

      <div className="flex flex-1 items-center gap-2.5 overflow-hidden">
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${
            paused ? 'bg-[#f59e0b]' : 'animate-pulse bg-[#ef4444]'
          }`}
        />
        <span className="w-11 shrink-0 font-mono text-xs tabular-nums text-white">
          {formatDuration(elapsed)}
        </span>
        <div className="flex h-6 flex-1 items-center gap-[2px] overflow-hidden">
          {levels.map((lv, i) => (
            <span
              key={i}
              className="flex-1 rounded-full bg-[#4f8ef7]/85 transition-all duration-150"
              style={{ height: `${Math.round(lv * 100)}%` }}
            />
          ))}
        </div>
      </div>

      <button
        type="button"
        onClick={handlePauseToggle}
        title={paused ? (lang === 'bn' ? 'চালিয়ে যান' : 'Resume') : lang === 'bn' ? 'বিরতি' : 'Pause'}
        aria-label={paused ? 'Resume recording' : 'Pause recording'}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-white transition-colors hover:bg-white/[0.14]"
      >
        {paused ? (
          <Play className="h-4 w-4 translate-x-[1px] fill-current" />
        ) : (
          <Pause className="h-4 w-4 fill-current" />
        )}
      </button>

      <button
        type="button"
        onClick={handleStopForPreview}
        title={lang === 'bn' ? 'শুনে দেখুন' : 'Stop & preview'}
        aria-label="Stop and preview voice note"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[#d1d5db] transition-colors hover:bg-white/[0.14] hover:text-white"
      >
        <Square className="h-3.5 w-3.5 fill-current" />
      </button>

      <button
        type="button"
        onClick={handleSend}
        aria-label={lang === 'bn' ? 'ভয়েস মেসেজ পাঠান' : 'Send voice note'}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#4f8ef7] text-black transition-colors hover:bg-[#659cf8]"
      >
        <Send className="h-4 w-4" />
      </button>
    </div>
  );
}
