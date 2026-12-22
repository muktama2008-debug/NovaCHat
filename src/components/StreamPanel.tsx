import {
  CallControls,
  CallingState,
  SpeakerLayout,
  StreamCall,
  StreamTheme,
  StreamVideo,
  StreamVideoClient,
  useCallStateHooks,
  type Call,
} from '@stream-io/video-react-sdk';
import { AudioWaveform, Minimize2, Phone, PhoneOff, Video, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { StreamChat, type Channel as StreamChannelType } from 'stream-chat';
import {
  Channel,
  ChannelHeader,
  Chat,
  MessageComposer,
  MessageList,
} from 'stream-chat-react';
import { useLanguage } from '../lib/i18n.tsx';
import {
  createLiveVoiceFilterProcessor,
  type LiveVoiceFilterProcessor,
  type VoiceFilterId,
} from '../lib/voiceEffects.ts';
import type { StreamStatusPayload } from '../shared/types.ts';
import { VoiceFilterBar } from './VoiceFilterBar.tsx';

interface StreamChatPanelProps {
  session: StreamStatusPayload;
  channelId: string;
  channelName: string;
  memberIds: string[];
  onStartVideoCall: () => void;
  onStartAudioCall: () => void;
  onClose: () => void;
}

export function StreamChatPanel({
  session,
  channelId,
  channelName,
  memberIds,
  onStartVideoCall,
  onStartAudioCall,
  onClose,
}: StreamChatPanelProps) {
  const { t } = useLanguage();
  const [client, setClient] = useState<StreamChat | null>(null);
  const [channel, setChannel] = useState<StreamChannelType | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session.configured || !session.apiKey || !session.token || !session.user) return;
    let disposed = false;
    const chatClient = StreamChat.getInstance(session.apiKey);

    async function connect() {
      try {
        if (chatClient.userID !== session.user!.id) {
          if (chatClient.userID) await chatClient.disconnectUser();
          await chatClient.connectUser(session.user!, session.token);
        }
        const safeId = channelId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
        const ch = chatClient.channel('messaging', safeId, {
          custom: { name: channelName },
          members: Array.from(new Set([session.user!.id, ...memberIds])).map((uid) => ({
            user_id: uid,
          })),
        });
        await ch.watch();
        if (!disposed) {
          setClient(chatClient);
          setChannel(ch);
        }
      } catch (err) {
        if (!disposed) {
          setError(err instanceof Error ? err.message : 'Unable to connect Stream Chat');
        }
      }
    }

    void connect();
    return () => {
      disposed = true;
    };
  }, [channelId, channelName, memberIds, session]);

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-black p-6 text-center">
        <p className="text-sm font-medium text-white">{error}</p>
        <button
          type="button"
          onClick={onClose}
          className="mt-4 rounded-xl bg-[#4f8ef7] px-4 py-2 text-xs font-semibold text-black"
        >
          {t('classicModeLabel')}
        </button>
      </div>
    );
  }

  if (!client || !channel) {
    return (
      <div className="flex h-full items-center justify-center bg-black text-sm text-[#9ca3af]">
        Connecting to Stream Chat…
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-black">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#09090b] px-4">
        <span className="text-xs font-medium text-[#9ca3af]">Stream Chat · {channelName}</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onStartAudioCall}
            title={t('audioCall')}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#d1d5db] hover:bg-white/[0.08] hover:text-white"
          >
            <Phone className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onStartVideoCall}
            title={t('videoCall')}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#d1d5db] hover:bg-white/[0.08] hover:text-white"
          >
            <Video className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={t('classicModeLabel')}
            className="flex h-8 items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 text-[11px] font-medium text-white hover:bg-white/[0.12]"
          >
            <X className="h-3.5 w-3.5" />
            {t('classicModeLabel')}
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        <Chat client={client} theme="str-chat__theme-dark">
          <Channel channel={channel}>
            <ChannelHeader />
            <MessageList />
            <MessageComposer focus />
          </Channel>
        </Chat>
      </div>
    </div>
  );
}

interface StreamCallStageProps {
  call: Call;
  callType: 'audio' | 'video';
  title: string;
  minimized: boolean;
  onMinimize: () => void;
  onLeave: () => void;
}

function StreamCallInner({ call, callType, title, minimized, onMinimize, onLeave }: StreamCallStageProps) {
  const { t } = useLanguage();
  const { useCallCallingState, useParticipantCount } = useCallStateHooks();
  const callingState = useCallCallingState();
  const participantCount = useParticipantCount();
  const [voiceFxOpen, setVoiceFxOpen] = useState(false);
  const [filterPreset, setFilterPreset] = useState<VoiceFilterId>('normal');
  const [pitchSemitones, setPitchSemitones] = useState(0);
  const [monitorEnabled, setMonitorEnabled] = useState(false);

  const processorRef = useRef<LiveVoiceFilterProcessor | null>(null);
  const presetRef = useRef<VoiceFilterId>(filterPreset);
  const pitchRef = useRef<number>(pitchSemitones);
  const monitorRef = useRef<boolean>(monitorEnabled);
  presetRef.current = filterPreset;
  pitchRef.current = pitchSemitones;
  monitorRef.current = monitorEnabled;

  useEffect(() => {
    if (callingState === CallingState.LEFT) {
      onLeave();
    }
  }, [callingState, onLeave]);

  const fxActive = filterPreset !== 'normal' || Math.abs(pitchSemitones) >= 0.25 || monitorEnabled;

  useEffect(() => {
    if (!fxActive) return;
    const reg = call.microphone.registerFilter((inputStream) => {
      const proc = createLiveVoiceFilterProcessor(
        inputStream,
        presetRef.current,
        pitchRef.current
      );
      proc.setMonitorEnabled(monitorRef.current);
      processorRef.current = proc;
      return {
        output: proc.outputStream,
        stop: () => {
          proc.dispose();
          if (processorRef.current === proc) processorRef.current = null;
        },
      };
    });
    return () => {
      void reg.unregister().catch(() => {});
    };
  }, [call, fxActive]);

  useEffect(() => {
    processorRef.current?.updateEffect(filterPreset, pitchSemitones);
    processorRef.current?.setMonitorEnabled(monitorEnabled);
  }, [filterPreset, pitchSemitones, monitorEnabled]);

  if (minimized) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#09090b] px-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{title}</p>
          <p className="text-[11px] tabular-nums text-[#9ca3af]">
            Stream {callType === 'video' ? 'Video' : 'Audio'} · {participantCount} connected
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setVoiceFxOpen((v) => !v)}
            className={`flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors ${
              voiceFxOpen || fxActive
                ? 'bg-[#4f8ef7] text-black'
                : 'bg-white/[0.08] text-white hover:bg-white/[0.14]'
            }`}
          >
            <AudioWaveform className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('voiceEffectsTitle')}</span>
          </button>
          <button
            type="button"
            onClick={onMinimize}
            className="flex h-9 items-center gap-1.5 rounded-xl bg-white/[0.08] px-3 text-xs font-medium text-white hover:bg-white/[0.14]"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            {t('minimizeCall')}
          </button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <StreamTheme className="h-full w-full">
          <SpeakerLayout />
          <div className="pointer-events-none absolute right-0 bottom-5 left-0 flex flex-col items-center gap-3 px-4">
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
            <div className="pointer-events-auto">
              <CallControls onLeave={onLeave} />
            </div>
          </div>
        </StreamTheme>
      </div>
    </div>
  );
}

interface StreamVideoCallOverlayProps {
  session: StreamStatusPayload;
  callId: string;
  callType: 'audio' | 'video';
  title: string;
  minimized: boolean;
  onMinimize: () => void;
  onLeave: () => void;
}

export function StreamVideoCallOverlay({
  session,
  callId,
  callType,
  title,
  minimized,
  onMinimize,
  onLeave,
}: StreamVideoCallOverlayProps) {
  const [videoClient, setVideoClient] = useState<StreamVideoClient | null>(null);
  const [call, setCall] = useState<Call | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session.configured || !session.apiKey || !session.token || !session.user) return;
    let disposed = false;
    const client = new StreamVideoClient({
      apiKey: session.apiKey,
      user: session.user,
      token: session.token,
    });
    const safeCallId = callId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    const activeCall = client.call(callType === 'audio' ? 'audio_room' : 'default', safeCallId);

    async function join() {
      try {
        await activeCall.join({ create: true });
        if (callType === 'audio') {
          await activeCall.camera.disable().catch(() => {});
        }
        if (!disposed) {
          setVideoClient(client);
          setCall(activeCall);
        }
      } catch (err) {
        if (!disposed) {
          setError(err instanceof Error ? err.message : 'Unable to join Stream call');
        }
      }
    }

    void join();
    return () => {
      disposed = true;
      void activeCall.leave().catch(() => {});
      void client.disconnectUser().catch(() => {});
    };
  }, [callId, callType, session]);

  if (error) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black p-6 text-center text-white">
        <p className="text-sm text-[#fca5a5]">{error}</p>
        <button
          type="button"
          onClick={onLeave}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#ef4444] px-4 py-2 text-xs font-semibold text-white"
        >
          <PhoneOff className="h-4 w-4" />
          Close
        </button>
      </div>
    );
  }

  if (!videoClient || !call) {
    if (minimized) return null;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black text-sm text-[#9ca3af]">
        Connecting to Stream {callType === 'video' ? 'Video' : 'Audio'}…
      </div>
    );
  }

  return (
    <StreamVideo client={videoClient}>
      <StreamCall call={call}>
        <StreamCallInner
          call={call}
          callType={callType}
          title={title}
          minimized={minimized}
          onMinimize={onMinimize}
          onLeave={onLeave}
        />
      </StreamCall>
    </StreamVideo>
  );
}
