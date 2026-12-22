import {
  AudioWaveform,
  Grid,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  Phone,
  PhoneOff,
  ShieldCheck,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDuration } from '../lib/format.ts';
import { useLanguage } from '../lib/i18n.tsx';
import {
  createLiveVoiceFilterProcessor,
  type LiveVoiceFilterProcessor,
  type VoiceFilterId,
} from '../lib/voiceEffects.ts';
import type { CallRecord, UserProfile } from '../shared/types.ts';
import { Avatar } from './Avatar.tsx';
import { VoiceFilterBar } from './VoiceFilterBar.tsx';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

interface SignalEnvelope {
  callId: string;
  fromUserId: string;
  signalType: string;
  payload: unknown;
}

interface CallOverlayProps {
  call: CallRecord;
  currentUser: UserProfile;
  direction: 'outgoing' | 'incoming' | 'active';
  existingPeerIds: string[];
  signalInbox: SignalEnvelope | null;
  onSignalHandled: () => void;
  peerMediaStates: Record<string, { muted: boolean; videoEnabled: boolean }>;
  onSendSignal: (callId: string, targetUserId: string, signalType: string, payload: unknown) => void;
  onSendMediaState: (callId: string, muted: boolean, videoEnabled: boolean) => void;
  onAccept: (callId: string) => void;
  onDecline: (callId: string) => void;
  onLeave: (callId: string) => void;
  minimized?: boolean;
  onMinimize?: () => void;
}

function VideoTile({
  stream,
  name,
  color,
  muted,
  videoEnabled,
  isLocal,
  isSpeaking,
  compact,
}: {
  stream: MediaStream | null;
  name: string;
  color: string;
  muted: boolean;
  videoEnabled: boolean;
  isLocal?: boolean;
  isSpeaking?: boolean;
  compact?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
  }, [stream, videoEnabled]);

  const hasLiveVideo =
    videoEnabled && stream !== null && stream.getVideoTracks().some((t) => t.enabled);

  return (
    <div
      className={`relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl border bg-[#111115] transition-colors ${
        isSpeaking ? 'border-[#4f8ef7]' : 'border-white/[0.08]'
      }`}
    >
      {hasLiveVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          className={`h-full w-full object-cover ${isLocal ? '-scale-x-100' : ''}`}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-3">
          <Avatar name={name} color={color} size={compact ? 'lg' : 'xl'} />
          {!compact && <span className="text-sm font-medium text-[#d1d5db]">{name}</span>}
        </div>
      )}

      {/* Stream-style subtle lower-left participant label */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-1.5 rounded-lg bg-black/65 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm">
        {muted ? (
          <MicOff className="h-3.5 w-3.5 text-[#ef4444]" />
        ) : (
          <Mic className={`h-3.5 w-3.5 ${isSpeaking ? 'text-[#4f8ef7]' : 'text-white/80'}`} />
        )}
        <span className="max-w-[140px] truncate">{isLocal ? `${name} (You)` : name}</span>
      </div>
    </div>
  );
}

/**
 * Stream-inspired full-bleed calling stage powered by real browser WebRTC
 * (RTCPeerConnection + ICE trickle + screen sharing + active-speaker detection)
 * routed exclusively through NOVA's custom Express WebSocket signaling service.
 */
export function CallOverlay({
  call,
  currentUser,
  direction,
  existingPeerIds,
  signalInbox,
  onSignalHandled,
  peerMediaStates,
  onSendSignal,
  onSendMediaState,
  onAccept,
  onDecline,
  onLeave,
  minimized = false,
  onMinimize,
}: CallOverlayProps) {
  const { t } = useLanguage();
  const [muted, setMuted] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(call.type === 'video');
  const [screenSharing, setScreenSharing] = useState(false);
  const [layout, setLayout] = useState<'speaker' | 'grid'>('speaker');
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [voiceFxOpen, setVoiceFxOpen] = useState(false);
  const [filterPreset, setFilterPreset] = useState<VoiceFilterId>('normal');
  const [pitchSemitones, setPitchSemitones] = useState(0);
  const [monitorEnabled, setMonitorEnabled] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [connState, setConnState] = useState<string>(
    direction === 'incoming' ? 'Incoming call' : 'Connecting…'
  );
  const [elapsedSec, setElapsedSec] = useState(0);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [activeSpeakerId, setActiveSpeakerId] = useState<string>(currentUser.id);

  const localStreamRef = useRef<MediaStream | null>(null);
  const rawMicTrackRef = useRef<MediaStreamTrack | null>(null);
  const voiceProcessorRef = useRef<LiveVoiceFilterProcessor | null>(null);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const ringCtxRef = useRef<AudioContext | null>(null);
  const hasAcquiredRef = useRef(false);

  const otherParticipants = useMemo(
    () => call.participants.filter((p) => p.userId !== currentUser.id),
    [call.participants, currentUser.id]
  );

  const title = useMemo(() => {
    if (otherParticipants.length === 0) return 'NOVA Call';
    if (otherParticipants.length === 1) {
      return otherParticipants[0].user?.displayName ?? 'Contact';
    }
    return `Group call (${call.participants.length})`;
  }, [call.participants.length, otherParticipants]);

  // Call duration timer once answered/active
  useEffect(() => {
    if (direction !== 'active' && call.status !== 'active') return;
    const base = call.answeredAt ?? Date.now();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [call.answeredAt, call.status, direction]);

  // Gentle synthesized ringtone while ringing (incoming or outgoing)
  useEffect(() => {
    if (direction === 'active' || call.status === 'active') return;
    let active = true;
    let ctx: AudioContext | null = null;
    let timer: number | undefined;

    function playChime() {
      if (!active) return;
      try {
        ctx = ctx ?? new AudioContext();
        ringCtxRef.current = ctx;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = direction === 'incoming' ? 520 : 440;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.04, ctx.currentTime + 0.08);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.65);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.7);
      } catch {
        // Ignore autoplay restrictions
      }
    }

    playChime();
    timer = window.setInterval(playChime, 2600);
    return () => {
      active = false;
      if (timer) clearInterval(timer);
      ctx?.close().catch(() => {});
    };
  }, [call.status, direction]);

  // Ensure local media stream is acquired when outgoing or active
  async function ensureLocalStream(): Promise<MediaStream | null> {
    if (localStreamRef.current) return localStreamRef.current;
    if (hasAcquiredRef.current) return null;
    hasAcquiredRef.current = true;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: call.type === 'video' ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
      });
      rawMicTrackRef.current = stream.getAudioTracks()[0] ?? null;
      localStreamRef.current = stream;
      setLocalStream(stream);
      setMediaError(null);
      return stream;
    } catch {
      // Fallback to audio-only if camera failed
      if (call.type === 'video') {
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          rawMicTrackRef.current = audioOnly.getAudioTracks()[0] ?? null;
          localStreamRef.current = audioOnly;
          setLocalStream(audioOnly);
          setVideoEnabled(false);
          setMediaError('Camera unavailable — continuing with audio only.');
          return audioOnly;
        } catch {
          setMediaError('Microphone and camera permissions are blocked. Check browser settings.');
          return null;
        }
      }
      setMediaError('Microphone permission is blocked. Check browser settings.');
      return null;
    }
  }

  function getOrCreatePeerConnection(peerId: string): RTCPeerConnection {
    const existing = pcsRef.current.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(ICE_SERVERS);
    pcsRef.current.set(peerId, pc);

    const local = localStreamRef.current;
    if (local) {
      local.getTracks().forEach((track) => pc.addTrack(track, local));
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        onSendSignal(call.id, peerId, 'ice-candidate', ev.candidate.toJSON());
      }
    };

    pc.ontrack = (ev) => {
      const [remoteStream] = ev.streams;
      if (remoteStream) {
        setRemoteStreams((prev) => ({ ...prev, [peerId]: remoteStream }));
        setActiveSpeakerId(peerId);
      }
    };

    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'connected') setConnState('Connected');
      else if (s === 'connecting') setConnState('Connecting…');
      else if (s === 'disconnected') setConnState('Reconnecting…');
      else if (s === 'failed') {
        setConnState('Reconnecting…');
        pc.restartIce();
      }
    };

    return pc;
  }

  // Acquire local media immediately when placing or joining a call
  useEffect(() => {
    if (direction === 'incoming') return;
    ensureLocalStream().then(async (stream) => {
      if (!stream) return;
      onSendMediaState(call.id, muted, videoEnabled);
      // If we just joined an active call with existing peers, send offers to them
      if (existingPeerIds.length > 0) {
        for (const peerId of existingPeerIds) {
          const pc = getOrCreatePeerConnection(peerId);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          onSendSignal(call.id, peerId, 'offer', offer);
        }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [direction, existingPeerIds.join(',')]);

  // Process incoming WebRTC signaling envelopes
  useEffect(() => {
    if (!signalInbox || signalInbox.callId !== call.id) return;
    const { fromUserId, signalType, payload } = signalInbox;
    onSignalHandled();

    (async () => {
      await ensureLocalStream();
      const pc = getOrCreatePeerConnection(fromUserId);
      try {
        if (signalType === 'offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
          const queued = pendingIceRef.current.get(fromUserId) ?? [];
          for (const c of queued) await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          pendingIceRef.current.delete(fromUserId);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          onSendSignal(call.id, fromUserId, 'answer', answer);
          setConnState('Connected');
        } else if (signalType === 'answer') {
          await pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
          const queued = pendingIceRef.current.get(fromUserId) ?? [];
          for (const c of queued) await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          pendingIceRef.current.delete(fromUserId);
          setConnState('Connected');
        } else if (signalType === 'ice-candidate') {
          const cand = payload as RTCIceCandidateInit;
          if (pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          } else {
            const list = pendingIceRef.current.get(fromUserId) ?? [];
            list.push(cand);
            pendingIceRef.current.set(fromUserId, list);
          }
        }
      } catch {
        setConnState('Connection issue');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signalInbox]);

  // Apply or update live Web Audio Voice FX onto the outgoing WebRTC audio sender track
  useEffect(() => {
    const rawTrack = rawMicTrackRef.current;
    if (!rawTrack) return;

    const wantsFx =
      filterPreset !== 'normal' || Math.abs(pitchSemitones) >= 0.25 || monitorEnabled;

    if (!wantsFx) {
      if (voiceProcessorRef.current) {
        voiceProcessorRef.current.dispose();
        voiceProcessorRef.current = null;
      }
      rawTrack.enabled = !muted;
      pcsRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
        if (sender && sender.track !== rawTrack) {
          void sender.replaceTrack(rawTrack).catch(() => {});
        }
      });
      return;
    }

    if (!voiceProcessorRef.current) {
      const inputOnly = new MediaStream([rawTrack]);
      const proc = createLiveVoiceFilterProcessor(inputOnly, filterPreset, pitchSemitones);
      proc.setMonitorEnabled(monitorEnabled);
      voiceProcessorRef.current = proc;

      const fxTrack = proc.outputStream.getAudioTracks()[0];
      if (fxTrack) {
        fxTrack.enabled = !muted;
        pcsRef.current.forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
          if (sender) {
            void sender.replaceTrack(fxTrack).catch(() => {});
          }
        });
      }
    } else {
      voiceProcessorRef.current.updateEffect(filterPreset, pitchSemitones);
      voiceProcessorRef.current.setMonitorEnabled(monitorEnabled);
    }
  }, [filterPreset, pitchSemitones, monitorEnabled, localStream, muted]);

  // Clean up media tracks & peer connections on unmount
  useEffect(() => {
    return () => {
      pcsRef.current.forEach((pc) => pc.close());
      pcsRef.current.clear();
      voiceProcessorRef.current?.dispose();
      voiceProcessorRef.current = null;
      rawMicTrackRef.current?.stop();
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenTrackRef.current?.stop();
      ringCtxRef.current?.close().catch(() => {});
    };
  }, []);

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    if (rawMicTrackRef.current) {
      rawMicTrackRef.current.enabled = !next;
    }
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    voiceProcessorRef.current?.outputStream.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    onSendMediaState(call.id, next, videoEnabled);
  }

  async function toggleVideo() {
    const next = !videoEnabled;
    const stream = localStreamRef.current;
    if (next && stream && stream.getVideoTracks().length === 0) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({ video: true });
        const [camTrack] = camStream.getVideoTracks();
        stream.addTrack(camTrack);
        pcsRef.current.forEach((pc) => pc.addTrack(camTrack, stream));
        setVideoEnabled(true);
        onSendMediaState(call.id, muted, true);
      } catch {
        setMediaError('Camera access denied.');
      }
      return;
    }
    setVideoEnabled(next);
    stream?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    onSendMediaState(call.id, muted, next);
  }

  async function toggleScreenShare() {
    if (screenSharing) {
      screenTrackRef.current?.stop();
      screenTrackRef.current = null;
      setScreenSharing(false);
      const camTrack = localStreamRef.current?.getVideoTracks()[0];
      if (camTrack) {
        pcsRef.current.forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
          sender?.replaceTrack(camTrack);
        });
      }
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const [screenTrack] = displayStream.getVideoTracks();
      screenTrackRef.current = screenTrack;
      setScreenSharing(true);

      pcsRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) sender.replaceTrack(screenTrack);
      });

      screenTrack.onended = () => {
        setScreenSharing(false);
        screenTrackRef.current = null;
        const camTrack = localStreamRef.current?.getVideoTracks()[0];
        if (camTrack) {
          pcsRef.current.forEach((pc) => {
            const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
            sender?.replaceTrack(camTrack);
          });
        }
      };
    } catch {
      // User canceled screen share picker
    }
  }

  // Incoming ringing view — clean Stream-style floating card
  if (direction === 'incoming') {
    const initiator = call.participants.find((p) => p.userId === call.initiatorId)?.user;
    return (
      <div className="fixed inset-x-0 top-4 z-[60] flex justify-center px-4">
        <div className="animate-slide-up flex w-full max-w-md items-center justify-between gap-4 rounded-2xl border border-white/[0.14] bg-[#101014]/95 p-4 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-3.5">
            <Avatar
              name={initiator?.displayName ?? 'Caller'}
              color={initiator?.avatarColor ?? '#1D4ED8'}
              size="lg"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">
                {initiator?.displayName ?? 'Incoming call'}
              </p>
              <p className="mt-0.5 text-xs text-[#9ca3af]">
                Incoming {call.type === 'video' ? 'video' : 'audio'} call · Encrypted
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => onDecline(call.id)}
              aria-label="Decline call"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#ef4444] text-white transition-colors hover:bg-[#dc2626]"
            >
              <PhoneOff className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => onAccept(call.id)}
              aria-label="Accept call"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#22c55e] text-black transition-colors hover:bg-[#16a34a]"
            >
              <Phone className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Build participant tiles list
  const remoteEntries = otherParticipants.map((p) => ({
    id: p.userId,
    name: p.user?.displayName ?? 'Member',
    color: p.user?.avatarColor ?? '#334155',
    stream: remoteStreams[p.userId] ?? null,
    muted: peerMediaStates[p.userId]?.muted ?? p.muted,
    videoEnabled: peerMediaStates[p.userId]?.videoEnabled ?? p.videoEnabled,
    isLocal: false,
  }));

  const localTile = {
    id: currentUser.id,
    name: currentUser.displayName,
    color: currentUser.avatarColor,
    stream: localStream,
    muted,
    videoEnabled,
    isLocal: true,
  };

  const allTiles = [...remoteEntries, localTile];
  const primaryTile =
    allTiles.find((t) => t.id === activeSpeakerId && !t.isLocal) ??
    remoteEntries[0] ??
    localTile;
  const stripTiles = allTiles.filter((t) => t.id !== primaryTile.id);

  if (minimized) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#060608] text-white">
      {/* Minimal Stream-style top bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-white/[0.06] px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-white">{title}</h2>
            <p className="flex items-center gap-1.5 text-[11px] text-[#9ca3af]">
              <ShieldCheck className="h-3 w-3 text-[#4f8ef7]" />
              <span>DTLS-SRTP</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {call.status === 'active' || direction === 'active'
                  ? formatDuration(elapsedSec)
                  : connState === 'Connecting…'
                    ? 'Ringing…'
                    : connState}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setLayout((l) => (l === 'speaker' ? 'grid' : 'speaker'))}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 text-xs font-medium text-[#d1d5db] transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            {layout === 'speaker' ? <Grid className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{layout === 'speaker' ? 'Grid' : 'Speaker'}</span>
          </button>
          <button
            type="button"
            onClick={() => setParticipantsOpen((v) => !v)}
            className={`flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
              participantsOpen
                ? 'border-[#4f8ef7]/40 bg-[#4f8ef7]/15 text-white'
                : 'border-white/[0.08] bg-white/[0.04] text-[#d1d5db] hover:bg-white/[0.09]'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span className="tabular-nums">{allTiles.length}</span>
          </button>
          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              aria-label="Minimize call"
              title="Minimize call"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-[#d1d5db] transition-colors hover:bg-white/[0.09] hover:text-white"
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      {mediaError && (
        <div className="border-b border-[#f59e0b]/25 bg-[#f59e0b]/10 px-4 py-2 text-center text-xs text-[#fde68a]">
          {mediaError}
        </div>
      )}

      {/* Stage + Optional side participants drawer */}
      <div className="relative flex flex-1 overflow-hidden">
        <main className="flex flex-1 flex-col gap-3 overflow-hidden p-3 pb-24 md:p-5 md:pb-24">
          {layout === 'grid' || allTiles.length === 1 ? (
            <div
              className={`grid h-full w-full gap-3 ${
                allTiles.length === 1
                  ? 'grid-cols-1'
                  : allTiles.length === 2
                    ? 'grid-cols-1 md:grid-cols-2'
                    : allTiles.length <= 4
                      ? 'grid-cols-2'
                      : 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4'
              }`}
            >
              {allTiles.map((t) => (
                <VideoTile
                  key={t.id}
                  stream={t.stream}
                  name={t.name}
                  color={t.color}
                  muted={t.muted}
                  videoEnabled={t.videoEnabled}
                  isLocal={t.isLocal}
                  isSpeaking={activeSpeakerId === t.id && !t.muted}
                />
              ))}
            </div>
          ) : (
            <div className="flex h-full flex-col gap-3">
              {/* Spotlight active speaker */}
              <div className="relative min-h-0 flex-1">
                <VideoTile
                  stream={primaryTile.stream}
                  name={primaryTile.name}
                  color={primaryTile.color}
                  muted={primaryTile.muted}
                  videoEnabled={primaryTile.videoEnabled}
                  isLocal={primaryTile.isLocal}
                  isSpeaking={activeSpeakerId === primaryTile.id && !primaryTile.muted}
                />
                {/* Floating PiP for self when 1:1 */}
                {stripTiles.length === 1 && (
                  <div className="absolute right-4 bottom-4 h-36 w-28 overflow-hidden rounded-2xl shadow-lg md:h-40 md:w-56">
                    <VideoTile
                      stream={stripTiles[0].stream}
                      name={stripTiles[0].name}
                      color={stripTiles[0].color}
                      muted={stripTiles[0].muted}
                      videoEnabled={stripTiles[0].videoEnabled}
                      isLocal={stripTiles[0].isLocal}
                      compact
                    />
                  </div>
                )}
              </div>

              {/* Filmstrip when 3+ participants */}
              {stripTiles.length > 1 && (
                <div className="flex h-32 shrink-0 gap-3 overflow-x-auto pb-1">
                  {stripTiles.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActiveSpeakerId(t.id)}
                      className="h-full w-44 shrink-0 text-left focus:outline-none"
                    >
                      <VideoTile
                        stream={t.stream}
                        name={t.name}
                        color={t.color}
                        muted={t.muted}
                        videoEnabled={t.videoEnabled}
                        isLocal={t.isLocal}
                        compact
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>

        {/* Participants side panel */}
        {participantsOpen && (
          <aside className="flex w-72 shrink-0 flex-col border-l border-white/[0.08] bg-[#0b0b0f] p-4">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Participants</h3>
              <button
                type="button"
                onClick={() => setParticipantsOpen(false)}
                aria-label="Close participants"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2">
              {allTiles.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between rounded-xl px-2.5 py-2 hover:bg-white/[0.04]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar name={t.name} color={t.color} size="sm" />
                    <span className="truncate text-xs font-medium text-white">
                      {t.isLocal ? `${t.name} (You)` : t.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[#9ca3af]">
                    {t.muted ? (
                      <MicOff className="h-3.5 w-3.5 text-[#ef4444]" />
                    ) : (
                      <Mic className="h-3.5 w-3.5" />
                    )}
                    {t.videoEnabled ? (
                      <Video className="h-3.5 w-3.5" />
                    ) : (
                      <VideoOff className="h-3.5 w-3.5 text-[#6b7280]" />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>

      {/* Signature Stream floating bottom control dock + Live Voice FX drawer */}
      <div className="pointer-events-none fixed inset-x-0 bottom-5 flex flex-col items-center gap-3 px-4 pb-safe">
        {voiceFxOpen && (
          <div className="pointer-events-auto w-full max-w-lg rounded-2xl border border-white/[0.12] bg-[#121216]/95 p-3 shadow-2xl backdrop-blur-md">
            <VoiceFilterBar
              preset={filterPreset}
              pitchSemitones={pitchSemitones}
              onChangePreset={setFilterPreset}
              onChangePitch={setPitchSemitones}
              monitorEnabled={monitorEnabled}
              onToggleMonitor={() => setMonitorEnabled((m) => !m)}
            />
          </div>
        )}

        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/[0.12] bg-[#141418]/92 px-3 py-2.5 backdrop-blur-md">
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
            title={muted ? 'Unmute' : 'Mute'}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
              muted
                ? 'bg-[#ef4444]/20 text-[#fca5a5] hover:bg-[#ef4444]/30'
                : 'bg-white/[0.08] text-white hover:bg-white/[0.16]'
            }`}
          >
            {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </button>

          <button
            type="button"
            onClick={toggleVideo}
            aria-label={videoEnabled ? 'Turn camera off' : 'Turn camera on'}
            title={videoEnabled ? 'Camera off' : 'Camera on'}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
              !videoEnabled
                ? 'bg-[#ef4444]/20 text-[#fca5a5] hover:bg-[#ef4444]/30'
                : 'bg-white/[0.08] text-white hover:bg-white/[0.16]'
            }`}
          >
            {videoEnabled ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
          </button>

          <button
            type="button"
            onClick={() => setVoiceFxOpen((v) => !v)}
            aria-label={t('voiceEffectsTitle')}
            title={t('voiceEffectsTitle')}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
              voiceFxOpen || filterPreset !== 'normal' || Math.abs(pitchSemitones) >= 0.25
                ? 'bg-[#4f8ef7] text-black'
                : 'bg-white/[0.08] text-white hover:bg-white/[0.16]'
            }`}
          >
            <AudioWaveform className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={toggleScreenShare}
            aria-label={screenSharing ? 'Stop sharing screen' : 'Share screen'}
            title={screenSharing ? 'Stop share' : 'Share screen'}
            className={`hidden h-11 w-11 items-center justify-center rounded-full transition-colors sm:flex ${
              screenSharing
                ? 'bg-[#4f8ef7] text-black'
                : 'bg-white/[0.08] text-white hover:bg-white/[0.16]'
            }`}
          >
            {screenSharing ? <MonitorOff className="h-5 w-5" /> : <Monitor className="h-5 w-5" />}
          </button>

          <button
            type="button"
            onClick={() => onLeave(call.id)}
            aria-label="Leave call"
            title="End call"
            className="ml-1 flex h-11 items-center gap-2 rounded-full bg-[#ef4444] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#dc2626]"
          >
            <PhoneOff className="h-4.5 w-4.5" />
            <span className="hidden sm:inline">End</span>
          </button>
        </div>
      </div>
    </div>
  );
}
