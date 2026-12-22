import { Maximize2, Phone, PhoneOff, Video } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLanguage } from '../lib/i18n.tsx';
import { formatDuration } from '../lib/format.ts';

interface FloatingCallBarProps {
  title: string;
  callType: 'audio' | 'video';
  startedAt: number;
  provider: 'webrtc' | 'stream';
  onExpand: () => void;
  onEnd: () => void;
}

export function FloatingCallBar({
  title,
  callType,
  startedAt,
  provider,
  onExpand,
  onEnd,
}: FloatingCallBarProps) {
  const { t } = useLanguage();
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  return (
    <div className="animate-fade-in fixed right-4 bottom-20 z-40 flex items-center gap-3 rounded-2xl border border-[#22c55e]/35 bg-[#0d1410]/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-md md:bottom-5">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#22c55e]/20 text-[#4ade80]">
        {callType === 'video' ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
      </div>
      <div className="min-w-0 max-w-[160px]">
        <p className="truncate text-xs font-semibold text-white">{title}</p>
        <p className="text-[11px] tabular-nums text-[#86efac]">
          {t('ongoingCall')} · {formatDuration(elapsed)}
          {provider === 'stream' ? ' · Stream' : ''}
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onExpand}
          aria-label={t('expandCall')}
          title={t('expandCall')}
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.1] text-white transition-colors hover:bg-white/[0.18]"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onEnd}
          aria-label={t('endCall')}
          title={t('endCall')}
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ef4444] text-white transition-colors hover:bg-[#dc2626]"
        >
          <PhoneOff className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
