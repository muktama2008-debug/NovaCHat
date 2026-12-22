import {
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  CornerUpLeft,
  FileText,
  Forward,
  Image as ImageIcon,
  Info,
  Lock,
  Mic,
  MoreHorizontal,
  Music,
  Paperclip,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Search,
  Send,
  Smile,
  Star,
  Timer,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  formatDayDivider,
  formatExpiryRemaining,
  formatLastSeen,
  formatTime,
  isSameLocalDay,
} from '../lib/format.ts';
import { useLanguage } from '../lib/i18n.tsx';
import {
  EDIT_WINDOW_MS,
  REACTION_EMOJIS,
  formatBytes,
  type CallType,
  type ConversationSummary,
  type LocalMessage,
  type MessageType,
  type P2PTransferItem,
  type UserProfile,
  type WallpaperConfig,
} from '../shared/types.ts';
import { DEFAULT_WALLPAPER } from '../lib/wallpaper.ts';
import { Avatar } from './Avatar.tsx';
import { EmojiPicker } from './EmojiPicker.tsx';
import { LinkPreviewCard } from './LinkPreviewCard.tsx';
import { MediaMessage } from './MediaMessage.tsx';
import { VoiceRecorder } from './VoiceRecorder.tsx';
import { WallpaperCanvasLayers } from './WallpaperPicker.tsx';

interface UploadProgressState {
  fileName: string;
  fraction: number;
  speedBytesPerSec?: number;
  mode?: 'p2p' | 'cloud';
  cancel: () => void;
}

interface ConversationViewProps {
  conversation: ConversationSummary;
  messages: LocalMessage[];
  currentUser: UserProfile;
  typingUserIds: string[];
  highlightMessageId: string | null;
  onClearHighlight: () => void;
  showBackButton: boolean;
  onBack: () => void;
  onSendText: (text: string, replyToId: string | null) => void;
  onEditMessage: (messageId: string, newText: string) => void;
  onSendVoice: (result: {
    bytes: Uint8Array;
    mimeType: string;
    durationSec: number;
    waveform: number[];
  }) => void;
  onUploadFile: (file: File, kind: 'image' | 'video' | 'document', stripExif: boolean) => void;
  uploadProgress: UploadProgressState | null;
  onRetryMessage: (msg: LocalMessage) => void;
  onTyping: (isTyping: boolean) => void;
  onReact: (messageId: string, emoji: string) => void;
  onToggleStar: (messageId: string) => void;
  onForward: (msg: LocalMessage) => void;
  onDeleteRequest: (msg: LocalMessage) => void;
  onOpenMessageSheet: (msg: LocalMessage) => void;
  onOpenInfo: () => void;
  onOpenSearch: () => void;
  onStartCall: (type: CallType) => void;
  onUnblock: (userId: string) => void;
  streamConfigured?: boolean;
  onOpenStreamView?: () => void;
  p2pTransfers?: P2PTransferItem[];
  onAcceptP2P?: (item: P2PTransferItem) => void;
  onRejectP2P?: (item: P2PTransferItem) => void;
  onCancelP2P?: (transferId: string) => void;
  wallpaper?: WallpaperConfig;
}

export function ConversationView({
  conversation,
  messages,
  currentUser,
  typingUserIds,
  highlightMessageId,
  onClearHighlight,
  showBackButton,
  onBack,
  onSendText,
  onEditMessage,
  onSendVoice,
  onUploadFile,
  uploadProgress,
  onRetryMessage,
  onTyping,
  onReact,
  onToggleStar,
  onForward,
  onDeleteRequest,
  onOpenMessageSheet,
  onOpenInfo,
  onOpenSearch,
  onStartCall,
  onUnblock,
  streamConfigured = false,
  onOpenStreamView,
  p2pTransfers = [],
  onAcceptP2P,
  onRejectP2P,
  onCancelP2P,
  wallpaper,
}: ConversationViewProps) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<LocalMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<LocalMessage | null>(null);
  const [recording, setRecording] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [stripExif, setStripExif] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [reactionMenuId, setReactionMenuId] = useState<string | null>(null);
  const [fullReactionPicker, setFullReactionPicker] = useState<{
    msgId: string;
    openBelow: boolean;
  } | null>(null);
  const [swipeState, setSwipeState] = useState<{ id: string; dx: number } | null>(null);
  const touchStartRef = useRef<{ id: string; x: number; y: number } | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileKindRef = useRef<'image' | 'video' | 'document'>('document');
  const typingTimeoutRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const emojiBtnRef = useRef<HTMLButtonElement | null>(null);
  const caretRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });

  const peer = useMemo(
    () =>
      conversation.type === 'direct'
        ? conversation.participants.find((p) => p.userId !== currentUser.id)?.user
        : undefined,
    [conversation, currentUser.id]
  );

  // Subtitle showing typing / online presence / member count
  const subtitle = useMemo(() => {
    const activeTypers = typingUserIds.filter((uid) => uid !== currentUser.id);
    if (activeTypers.length > 0) {
      const names = activeTypers.map((uid) => {
        const p = conversation.participants.find((x) => x.userId === uid);
        return p?.user.displayName.split(' ')[0] ?? 'Someone';
      });
      if (names.length === 1) return `${names[0]} is typing…`;
      if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
      return `${names[0]} and ${names.length - 1} others are typing…`;
    }
    if (conversation.type === 'group') {
      const onlineCount = conversation.participants.filter((p) => p.user.isOnline).length;
      return `${conversation.participants.length} members · ${onlineCount} online`;
    }
    if (peer) {
      if (conversation.isBlocked) return 'Blocked';
      if (peer.isOnline) return 'Online';
      if (peer.lastSeenVisibility === 'nobody') return 'End-to-end encrypted';
      return formatLastSeen(peer.lastSeenAt);
    }
    return 'Saved messages on your devices';
  }, [conversation, currentUser.id, peer, typingUserIds]);

  const messageMap = useMemo(() => {
    const map = new Map<string, LocalMessage>();
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages]);

  // Reset composer state when switching conversations
  useEffect(() => {
    setReplyTo(null);
    setEditingMsg(null);
    setRecording(false);
    setAttachOpen(false);
    setEmojiOpen(false);
    setReactionMenuId(null);
    setFullReactionPicker(null);
  }, [conversation.id]);

  // Auto-scroll to bottom on new messages (unless highlighting a search result)
  useEffect(() => {
    if (highlightMessageId) {
      const el = document.getElementById(`msg-${highlightMessageId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const t = window.setTimeout(onClearHighlight, 2400);
        return () => clearTimeout(t);
      }
    }
    endRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [conversation.id, messages.length, highlightMessageId, onClearHighlight]);

  function syncCaret() {
    const el = textareaRef.current;
    if (!el) return;
    caretRef.current = {
      start: el.selectionStart ?? el.value.length,
      end: el.selectionEnd ?? el.value.length,
    };
  }

  function insertEmojiAtCursor(emoji: string) {
    const el = textareaRef.current;
    setDraft((cur) => {
      const maxLen = cur.length;
      const rawStart =
        el && document.activeElement === el
          ? (el.selectionStart ?? caretRef.current.start)
          : caretRef.current.start;
      const rawEnd =
        el && document.activeElement === el
          ? (el.selectionEnd ?? caretRef.current.end)
          : caretRef.current.end;
      const start = Math.max(0, Math.min(rawStart, maxLen));
      const end = Math.max(start, Math.min(rawEnd, maxLen));
      const next = cur.slice(0, start) + emoji + cur.slice(end);
      const nextPos = start + emoji.length;
      caretRef.current = { start: nextPos, end: nextPos };

      onTyping(next.trim().length > 0);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (next.trim().length > 0) {
        typingTimeoutRef.current = window.setTimeout(() => onTyping(false), 3200);
      }

      window.requestAnimationFrame(() => {
        if (textareaRef.current && document.activeElement === textareaRef.current) {
          textareaRef.current.setSelectionRange(nextPos, nextPos);
        }
      });
      return next;
    });
  }

  function handleDraftChange(val: string) {
    setDraft(val);
    syncCaret();
    onTyping(val.trim().length > 0);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    if (val.trim().length > 0) {
      typingTimeoutRef.current = window.setTimeout(() => onTyping(false), 3200);
    }
  }

  function handleSubmit() {
    const trimmed = draft.trim();
    if (!trimmed) return;
    if (editingMsg) {
      onEditMessage(editingMsg.id, trimmed);
      setEditingMsg(null);
    } else {
      onSendText(trimmed, replyTo?.id ?? null);
      setReplyTo(null);
    }
    setDraft('');
    caretRef.current = { start: 0, end: 0 };
    onTyping(false);
    textareaRef.current?.focus();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  }

  function openPicker(kind: 'image' | 'video' | 'audio' | 'document') {
    fileKindRef.current = kind === 'audio' ? 'document' : kind;
    setAttachOpen(false);
    if (fileInputRef.current) {
      fileInputRef.current.accept =
        kind === 'image'
          ? 'image/*'
          : kind === 'video'
            ? 'video/*'
            : kind === 'audio'
              ? 'audio/*'
              : '*/*';
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  }

  function handleFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    onUploadFile(file, fileKindRef.current, stripExif);
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (!file) continue;
        e.preventDefault();
        const kind: 'image' | 'video' | 'document' = file.type.startsWith('image/')
          ? 'image'
          : file.type.startsWith('video/')
            ? 'video'
            : 'document';
        onUploadFile(file, kind, stripExif);
        break;
      }
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const kind: 'image' | 'video' | 'document' = file.type.startsWith('image/')
      ? 'image'
      : file.type.startsWith('video/')
        ? 'video'
        : 'document';
    onUploadFile(file, kind, stripExif);
  }

  function getDeliveryIcon(msg: LocalMessage) {
    if (msg.senderId !== currentUser.id) return null;
    if (msg.deliveryStatus === 'pending') {
      return <Clock className="h-3.5 w-3.5 text-[#9ca3af]" aria-label="Sending" />;
    }
    if (msg.deliveryStatus === 'failed') {
      return (
        <button
          type="button"
          onClick={() => onRetryMessage(msg)}
          className="inline-flex items-center gap-0.5 text-[#ef4444] hover:underline"
          title={msg.errorMessage ?? 'Retry send'}
        >
          <RotateCcw className="h-3 w-3" />
          <span className="text-[10px]">Retry</span>
        </button>
      );
    }
    if (msg.deliveryStatus === 'read') {
      return <CheckCheck className="h-3.5 w-3.5 text-[#4f8ef7]" aria-label="Read" />;
    }
    if (msg.deliveryStatus === 'delivered') {
      return <CheckCheck className="h-3.5 w-3.5 text-[#9ca3af]" aria-label="Delivered" />;
    }
    return <Check className="h-3.5 w-3.5 text-[#9ca3af]" aria-label="Sent" />;
  }

  function startEdit(msg: LocalMessage) {
    setReplyTo(null);
    setEditingMsg(msg);
    setDraft(msg.plaintext);
    textareaRef.current?.focus();
  }

  const expiringLabel =
    conversation.disappearingSeconds === 86400
      ? '24h'
      : conversation.disappearingSeconds === 604800
        ? '7d'
        : conversation.disappearingSeconds === 7776000
          ? '90d'
          : null;

  return (
    <div
      className="relative flex h-full w-full flex-col bg-black"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      {/* Drag overlay */}
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center border-2 border-dashed border-[#4f8ef7] bg-black/80">
          <div className="text-center">
            <Paperclip className="mx-auto h-8 w-8 text-[#4f8ef7]" />
            <p className="mt-2 text-sm font-medium text-white">
              Drop file to encrypt and send
            </p>
          </div>
        </div>
      )}

      {/* Stream-style crisp single-row header */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-[#09090b] px-4">
        <div className="flex min-w-0 items-center gap-3">
          {showBackButton && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to chats"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#d1d5db] transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenInfo}
            className="flex min-w-0 items-center gap-3 rounded-xl py-1 pr-2 text-left transition-colors hover:bg-white/[0.04]"
          >
            <Avatar
              name={conversation.title}
              color={conversation.avatarColor}
              size="md"
              isGroup={conversation.type === 'group'}
              isOnline={Boolean(peer?.isOnline)}
              showPresence={conversation.type === 'direct' && !conversation.isBlocked}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-[15px] font-semibold text-white">
                  {conversation.title}
                </h2>
                {expiringLabel && (
                  <span
                    className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#4f8ef7]"
                    title="Disappearing messages active"
                  >
                    <Timer className="h-3 w-3" />
                    {expiringLabel}
                  </span>
                )}
              </div>
              <p
                className={`truncate text-xs ${
                  typingUserIds.some((u) => u !== currentUser.id)
                    ? 'text-[#4f8ef7]'
                    : 'text-[#9ca3af]'
                }`}
              >
                {subtitle}
              </p>
            </div>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {streamConfigured && onOpenStreamView && (
            <button
              type="button"
              onClick={onOpenStreamView}
              className="hidden h-8 items-center rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 text-[11px] font-medium text-[#cfe0ff] whitespace-nowrap transition-colors hover:bg-white/[0.1] sm:inline-flex"
            >
              {t('streamModeLabel')}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Search conversation"
            title="Search in chat"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9ca3af] transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <Search className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            onClick={() => onStartCall('audio')}
            aria-label={t('audioCall')}
            title={t('audioCall')}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9ca3af] transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <Phone className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            onClick={() => onStartCall('video')}
            aria-label={t('videoCall')}
            title={t('videoCall')}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9ca3af] transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <Video className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            onClick={onOpenInfo}
            aria-label="Conversation info"
            title="Info"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9ca3af] transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <Info className="h-4.5 w-4.5" />
          </button>
        </div>
      </header>

      {/* Message stream over non-scrolling wallpaper canvas */}
      <div className="relative flex-1 overflow-hidden">
        <WallpaperCanvasLayers wallpaper={wallpaper ?? DEFAULT_WALLPAPER} />
        <div
          ref={listRef}
          className="relative z-10 h-full overflow-y-auto px-4 py-5 md:px-6"
          onClick={() => {
            setReactionMenuId(null);
            setFullReactionPicker(null);
          }}
        >
        {/* Quiet E2EE reassurance */}
        <div className="mx-auto mb-6 flex max-w-md items-center justify-center gap-2 rounded-xl border border-white/[0.06] bg-[#0b0b0e] px-3.5 py-2 text-center text-[11px] leading-snug text-[#9ca3af]">
          <Lock className="h-3.5 w-3.5 shrink-0 text-[#4f8ef7]" />
          <span>
            Messages and attachments are end-to-end encrypted on your device before sync.
          </span>
        </div>

        {messages.length === 0 ? (
          <div className="flex h-[50%] flex-col items-center justify-center text-center">
            <Avatar
              name={conversation.title}
              color={conversation.avatarColor}
              size="xl"
              isGroup={conversation.type === 'group'}
            />
            <p className="mt-4 text-sm font-semibold text-white">{conversation.title}</p>
            <p className="mt-1 max-w-xs text-xs text-[#9ca3af]">
              No messages yet. Say hello to start this encrypted conversation.
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-1">
            {messages.map((msg, idx) => {
              const prev = idx > 0 ? messages[idx - 1] : null;
              const showDay =
                !prev || !isSameLocalDay(new Date(prev.createdAt), new Date(msg.createdAt));

              const isMine = msg.senderId === currentUser.id;
              const isGrouped =
                !showDay &&
                prev !== null &&
                prev.type !== 'system' &&
                msg.type !== 'system' &&
                prev.senderId === msg.senderId &&
                msg.createdAt - prev.createdAt < 5 * 60_000;

              const isHighlighted = highlightMessageId === msg.id;

              if (msg.type === 'system') {
                return (
                  <div key={msg.id}>
                    {showDay && (
                      <div className="my-5 flex items-center justify-center">
                        <span className="text-[11px] font-medium text-[#6b7280]">
                          {formatDayDivider(msg.createdAt)}
                        </span>
                      </div>
                    )}
                    <div className="my-3 text-center">
                      <span className="inline-block rounded-lg bg-white/[0.04] px-3 py-1 text-[11px] text-[#9ca3af]">
                        {msg.plaintext || msg.ciphertext}
                      </span>
                    </div>
                  </div>
                );
              }

              const isDeleted = Boolean(msg.deletedForEveryoneAt);
              const canEdit =
                isMine &&
                !isDeleted &&
                msg.type === 'text' &&
                Date.now() - msg.createdAt <= EDIT_WINDOW_MS;

              const replyTarget = msg.replyToId ? messageMap.get(msg.replyToId) : null;
              const senderColor =
                conversation.participants.find((p) => p.userId === msg.senderId)?.user
                  .avatarColor ?? '#334155';

              // Aggregate reactions by emoji
              const reactionGroups = new Map<string, { count: number; mine: boolean }>();
              for (const r of msg.reactions) {
                const cur = reactionGroups.get(r.emoji) ?? { count: 0, mine: false };
                cur.count += 1;
                if (r.userId === currentUser.id) cur.mine = true;
                reactionGroups.set(r.emoji, cur);
              }

              return (
                <div key={msg.id}>
                  {showDay && (
                    <div className="my-5 flex items-center justify-center gap-3">
                      <span className="h-px flex-1 bg-white/[0.06]" />
                      <span className="text-[11px] font-medium text-[#6b7280]">
                        {formatDayDivider(msg.createdAt)}
                      </span>
                      <span className="h-px flex-1 bg-white/[0.06]" />
                    </div>
                  )}

                  <div
                    id={`msg-${msg.id}`}
                    className={`group relative flex items-end gap-2.5 rounded-xl px-1 transition-colors ${
                      isGrouped ? 'mt-0.5' : 'mt-3.5'
                    } ${isMine ? 'justify-end' : 'justify-start'} ${
                      isHighlighted ? 'bg-[#4f8ef7]/12 py-1' : ''
                    }`}
                  >
                    {/* Left avatar for incoming messages */}
                    {!isMine && (
                      <div className="w-8 shrink-0">
                        {!isGrouped && (
                          <Avatar
                            name={msg.senderName ?? 'User'}
                            color={senderColor}
                            size="sm"
                          />
                        )}
                      </div>
                    )}

                    <div
                      className={`relative flex max-w-[82%] flex-col md:max-w-[68%] ${
                        isMine ? 'items-end' : 'items-start'
                      }`}
                    >
                      {/* Stream-style floating action bar on hover */}
                      {!isDeleted && (
                        <div
                          className={`absolute -top-8 z-20 hidden items-center gap-0.5 rounded-xl border border-white/[0.1] bg-[#141418] p-1 opacity-0 transition-opacity group-hover:opacity-100 md:flex ${
                            isMine ? 'right-0' : 'left-0'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setFullReactionPicker(null);
                              setReactionMenuId((cur) => (cur === msg.id ? null : msg.id));
                            }}
                            title="React"
                            aria-label="React"
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/10 hover:text-white"
                          >
                            <Smile className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMsg(null);
                              setReplyTo(msg);
                              textareaRef.current?.focus();
                            }}
                            title="Reply"
                            aria-label="Reply"
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/10 hover:text-white"
                          >
                            <CornerUpLeft className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onForward(msg)}
                            title="Forward"
                            aria-label="Forward"
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/10 hover:text-white"
                          >
                            <Forward className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleStar(msg.id)}
                            title={msg.starred ? 'Unstar' : 'Star'}
                            aria-label={msg.starred ? 'Unstar' : 'Star'}
                            className={`flex h-7 w-7 items-center justify-center rounded-lg hover:bg-white/10 ${
                              msg.starred ? 'text-[#f59e0b]' : 'text-[#9ca3af] hover:text-white'
                            }`}
                          >
                            <Star className={`h-3.5 w-3.5 ${msg.starred ? 'fill-current' : ''}`} />
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => startEdit(msg)}
                              title="Edit"
                              aria-label="Edit"
                              className="flex h-7 w-7 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/10 hover:text-white"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteRequest(msg)}
                            title="Delete"
                            aria-label="Delete"
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-[#ef4444]/15 hover:text-[#ef4444]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}

                      {/* Quick reaction picker popover */}
                      {reactionMenuId === msg.id && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute -top-11 z-30 flex items-center gap-1 rounded-full border border-white/[0.12] bg-[#18181d] px-2 py-1 shadow-xl ${
                            isMine ? 'right-0' : 'left-0'
                          }`}
                        >
                          {REACTION_EMOJIS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => {
                                onReact(msg.id, emoji);
                                setReactionMenuId(null);
                                setFullReactionPicker(null);
                              }}
                              className="flex h-7 w-7 items-center justify-center rounded-full text-base transition-transform hover:scale-125 hover:bg-white/10"
                            >
                              {emoji}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rowRect = e.currentTarget.getBoundingClientRect();
                              const listTop = listRef.current?.getBoundingClientRect().top ?? 0;
                              const spaceAbove = rowRect.top - listTop;
                              setReactionMenuId(null);
                              setFullReactionPicker({
                                msgId: msg.id,
                                openBelow: spaceAbove < 430,
                              });
                            }}
                            title={t('moreReactions')}
                            aria-label={t('moreReactions')}
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.08] text-[#f5f5f7] transition-all hover:scale-110 hover:bg-[#4f8ef7]/25 hover:text-[#4f8ef7]"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                      )}

                      {/* Expanded full emoji picker for message reactions */}
                      {fullReactionPicker?.msgId === msg.id && (
                        <EmojiPicker
                          closeOnSelect
                          onSelect={(emoji) => onReact(msg.id, emoji)}
                          onClose={() => setFullReactionPicker(null)}
                          className={`${isMine ? 'right-0' : 'left-0'} ${
                            fullReactionPicker.openBelow ? 'top-full mt-2' : 'bottom-full mb-2'
                          }`}
                        />
                      )}

                      {/* Sender name in groups */}
                      {!isMine && !isGrouped && conversation.type === 'group' && (
                        <span className="mb-1 ml-1 text-[11px] font-medium text-[#9ca3af]">
                          {msg.senderName}
                        </span>
                      )}

                      {/* Message Bubble (with WhatsApp touch swipe-right-to-reply) */}
                      <div
                        onDoubleClick={() => {
                          if (!isDeleted) onOpenMessageSheet(msg);
                        }}
                        onTouchStart={(e) => {
                          if (isDeleted) return;
                          const touch = e.touches[0];
                          if (!touch) return;
                          touchStartRef.current = { id: msg.id, x: touch.clientX, y: touch.clientY };
                        }}
                        onTouchMove={(e) => {
                          const start = touchStartRef.current;
                          if (!start || start.id !== msg.id) return;
                          const touch = e.touches[0];
                          if (!touch) return;
                          const dx = touch.clientX - start.x;
                          const dy = Math.abs(touch.clientY - start.y);
                          if (dx > 8 && dy < 32) {
                            setSwipeState({ id: msg.id, dx: Math.min(64, dx) });
                          }
                        }}
                        onTouchEnd={() => {
                          if (swipeState && swipeState.id === msg.id && swipeState.dx >= 48) {
                            setEditingMsg(null);
                            setReplyTo(msg);
                            textareaRef.current?.focus();
                          }
                          touchStartRef.current = null;
                          setSwipeState(null);
                        }}
                        style={
                          swipeState && swipeState.id === msg.id
                            ? { transform: `translateX(${swipeState.dx}px)` }
                            : undefined
                        }
                        className={`relative rounded-2xl px-3.5 py-2 text-[15px] leading-relaxed transition-transform ${
                          isDeleted
                            ? 'border border-white/[0.08] bg-transparent italic text-[#6b7280]'
                            : isMine
                              ? 'bg-[#172842] text-[#f5f5f7]'
                              : 'bg-[#16161b] text-[#f5f5f7]'
                        } ${isMine && !isGrouped ? 'rounded-br-md' : ''} ${
                          !isMine && !isGrouped ? 'rounded-bl-md' : ''
                        }`}
                      >
                        {msg.forwardedFrom && !isDeleted && (
                          <p className="mb-1 flex items-center gap-1 text-[11px] text-[#9ca3af]">
                            <Forward className="h-3 w-3" />
                            <span>Forwarded from {msg.forwardedFrom}</span>
                          </p>
                        )}

                        {replyTarget && !isDeleted && (
                          <button
                            type="button"
                            onClick={() => {
                              const el = document.getElementById(`msg-${replyTarget.id}`);
                              el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            }}
                            className="mb-2 block w-full rounded-xl bg-black/30 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-black/45"
                          >
                            <span className="block font-medium text-[#4f8ef7]">
                              {replyTarget.senderId === currentUser.id
                                ? 'You'
                                : replyTarget.senderName ?? 'Member'}
                            </span>
                            <span className="block truncate text-[#9ca3af]">
                              {replyTarget.deletedForEveryoneAt
                                ? 'Message deleted'
                                : replyTarget.plaintext ||
                                  labelForMessageType(replyTarget.type)}
                            </span>
                          </button>
                        )}

                        {isDeleted ? (
                          <span className="text-xs">This message was deleted</span>
                        ) : (
                          <>
                            {msg.attachment && (
                              <div className={msg.plaintext ? 'mb-1.5' : ''}>
                                <MediaMessage attachment={msg.attachment} isMine={isMine} />
                              </div>
                            )}
                            {msg.plaintext &&
                              (!msg.attachment ||
                                (msg.plaintext !== msg.attachment.fileName &&
                                  msg.plaintext !== 'Voice note')) && (
                                <>
                                  <p className="whitespace-pre-wrap break-words">{msg.plaintext}</p>
                                  <LinkPreviewCard text={msg.plaintext} />
                                </>
                              )}
                          </>
                        )}

                        {/* Inline metadata row */}
                        <div
                          className={`mt-1 flex items-center justify-end gap-1.5 text-[11px] tabular-nums ${
                            isMine ? 'text-[#9cb8df]' : 'text-[#6b7280]'
                          }`}
                        >
                          {msg.starred && !isDeleted && (
                            <Star className="h-3 w-3 fill-[#f59e0b] text-[#f59e0b]" />
                          )}
                          {msg.expiresAt && !isDeleted && (
                            <span
                              className="inline-flex items-center gap-0.5"
                              title="Disappearing message"
                            >
                              <Timer className="h-3 w-3" />
                              {formatExpiryRemaining(msg.expiresAt)}
                            </span>
                          )}
                          {msg.editedAt && !isDeleted && <span>edited</span>}
                          <span>{formatTime(msg.createdAt)}</span>
                          {getDeliveryIcon(msg)}
                          {!isDeleted && (
                            <button
                              type="button"
                              onClick={() => onOpenMessageSheet(msg)}
                              aria-label="Message actions"
                              className="ml-0.5 inline-flex md:hidden"
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Aggregated reactions row */}
                      {reactionGroups.size > 0 && !isDeleted && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {Array.from(reactionGroups.entries()).map(([emoji, info]) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => onReact(msg.id, emoji)}
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs tabular-nums transition-colors ${
                                info.mine
                                  ? 'border-[#4f8ef7]/50 bg-[#4f8ef7]/15 text-white'
                                  : 'border-white/[0.08] bg-[#141418] text-[#d1d5db] hover:bg-white/10'
                              }`}
                            >
                              <span>{emoji}</span>
                              <span className="text-[11px]">{info.count}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {typingUserIds.some((u) => u !== currentUser.id) && (
              <div className="mt-3 flex items-center gap-2 px-1">
                <div className="flex items-center gap-1 rounded-2xl rounded-bl-md bg-[#16161b] px-3.5 py-2.5">
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#9ca3af] [animation-delay:-0.25s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#9ca3af] [animation-delay:-0.12s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#9ca3af]" />
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>
        )}
        </div>
      </div>

      {/* Active P2P / 2 GB file transfers & incoming offers */}
      {p2pTransfers.filter((tr) => tr.conversationId === conversation.id).map((tr) => (
        <div
          key={tr.id}
          className="border-t border-white/[0.08] bg-[#0d0d11] px-4 py-2.5"
        >
          <div className="mx-auto flex max-w-3xl items-center gap-3 text-xs">
            <Paperclip className="h-4 w-4 shrink-0 text-[#4f8ef7]" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-white">
                  {tr.status === 'offering' && tr.direction === 'incoming'
                    ? `${t('incomingFile')}: ${tr.fileName} (${formatBytes(tr.sizeBytes)})`
                    : `${tr.mode === 'p2p' ? t('directP2P') : t('cloudStream')} · ${tr.fileName}`}
                </span>
                <span className="shrink-0 font-mono tabular-nums text-[#9ca3af]">
                  {tr.status === 'completed'
                    ? t('transferComplete')
                    : tr.status === 'transferring'
                      ? `${Math.round((tr.transferredBytes / Math.max(1, tr.sizeBytes)) * 100)}% · ${formatBytes(tr.speedBytesPerSec)}/s`
                      : tr.status}
                </span>
              </div>
              {tr.status === 'transferring' && (
                <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full bg-[#4f8ef7] transition-all duration-150"
                    style={{
                      width: `${Math.min(100, Math.round((tr.transferredBytes / Math.max(1, tr.sizeBytes)) * 100))}%`,
                    }}
                  />
                </div>
              )}
            </div>
            {tr.status === 'offering' && tr.direction === 'incoming' && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onAcceptP2P?.(tr)}
                  className="rounded-lg bg-[#4f8ef7] px-2.5 py-1 font-semibold text-black hover:bg-[#659cf8]"
                >
                  {t('accept')}
                </button>
                <button
                  type="button"
                  onClick={() => onRejectP2P?.(tr)}
                  className="rounded-lg bg-white/10 px-2.5 py-1 text-white hover:bg-white/15"
                >
                  {t('decline')}
                </button>
              </div>
            )}
            {tr.status === 'completed' && tr.downloadUrl && (
              <a
                href={tr.downloadUrl}
                download={tr.fileName}
                className="rounded-lg bg-[#22c55e]/20 px-2.5 py-1 font-medium text-[#86efac] hover:bg-[#22c55e]/30"
              >
                {t('save')}
              </a>
            )}
            {(tr.status === 'transferring' || tr.status === 'offering') &&
              !(tr.status === 'offering' && tr.direction === 'incoming') && (
                <button
                  type="button"
                  onClick={() => onCancelP2P?.(tr.id)}
                  className="rounded-lg px-2 py-1 text-[#9ca3af] hover:bg-white/10 hover:text-white"
                >
                  {t('cancel')}
                </button>
              )}
          </div>
        </div>
      ))}

      {/* Upload progress strip */}
      {uploadProgress && (
        <div className="border-t border-white/[0.08] bg-[#0d0d11] px-4 py-2.5">
          <div className="mx-auto flex max-w-3xl items-center gap-3 text-xs">
            <Paperclip className="h-4 w-4 shrink-0 text-[#4f8ef7]" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-white">
                  {uploadProgress.mode === 'p2p' ? t('directP2P') : t('cloudStream')} ·{' '}
                  {uploadProgress.fileName}
                </span>
                <span className="shrink-0 font-mono tabular-nums text-[#9ca3af]">
                  {Math.round(uploadProgress.fraction * 100)}%
                  {uploadProgress.speedBytesPerSec
                    ? ` · ${formatBytes(uploadProgress.speedBytesPerSec)}/s`
                    : ''}
                </span>
              </div>
              <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-[#4f8ef7] transition-all duration-150"
                  style={{ width: `${Math.round(uploadProgress.fraction * 100)}%` }}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={uploadProgress.cancel}
              className="rounded-lg px-2 py-1 text-[#9ca3af] hover:bg-white/10 hover:text-white"
            >
              {t('cancel')}
            </button>
          </div>
        </div>
      )}

      {/* Blocked notice OR Composer */}
      {conversation.isBlocked && peer ? (
        <div className="border-t border-white/[0.08] bg-[#09090b] px-4 py-4 pb-safe">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#111114] px-4 py-3 text-xs text-[#9ca3af]">
            <span>You blocked {peer.displayName}. Unblock to send messages or place calls.</span>
            <button
              type="button"
              onClick={() => onUnblock(peer.id)}
              className="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 font-medium text-white hover:bg-white/15"
            >
              Unblock
            </button>
          </div>
        </div>
      ) : (
        <footer className="relative border-t border-white/[0.08] bg-[#09090b] px-3 py-3 pb-safe md:px-5">
          <div className="mx-auto max-w-3xl space-y-2">
            {/* Reply or Edit context strip */}
            {(replyTo || editingMsg) && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#121216] px-3 py-2 text-xs">
                <div className="min-w-0">
                  <span className="font-medium text-[#4f8ef7]">
                    {editingMsg
                      ? 'Editing message'
                      : `Replying to ${
                          replyTo?.senderId === currentUser.id
                            ? 'yourself'
                            : replyTo?.senderName ?? 'member'
                        }`}
                  </span>
                  <p className="truncate text-[#9ca3af]">
                    {editingMsg?.plaintext ??
                      replyTo?.plaintext ??
                      (replyTo ? labelForMessageType(replyTo.type) : '')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo(null);
                    setEditingMsg(null);
                    setDraft('');
                  }}
                  aria-label="Cancel"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Attachment menu popover */}
            {attachOpen && (
              <div className="rounded-2xl border border-white/[0.1] bg-[#141418] p-2">
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => openPicker('image')}
                    className="flex flex-col items-center gap-1.5 rounded-xl px-2 py-3 text-xs text-[#d1d5db] transition-colors hover:bg-white/[0.08] hover:text-white"
                  >
                    <ImageIcon className="h-5 w-5 text-[#4f8ef7]" />
                    <span>{t('photo')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openPicker('video')}
                    className="flex flex-col items-center gap-1.5 rounded-xl px-2 py-3 text-xs text-[#d1d5db] transition-colors hover:bg-white/[0.08] hover:text-white"
                  >
                    <Video className="h-5 w-5 text-[#4f8ef7]" />
                    <span>{t('video')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openPicker('audio')}
                    className="flex flex-col items-center gap-1.5 rounded-xl px-2 py-3 text-xs text-[#d1d5db] transition-colors hover:bg-white/[0.08] hover:text-white"
                  >
                    <Music className="h-5 w-5 text-[#4f8ef7]" />
                    <span>{t('audioFile')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openPicker('document')}
                    className="flex flex-col items-center gap-1.5 rounded-xl px-2 py-3 text-xs text-[#d1d5db] transition-colors hover:bg-white/[0.08] hover:text-white"
                  >
                    <FileText className="h-5 w-5 text-[#4f8ef7]" />
                    <span>{t('anyFile')}</span>
                  </button>
                </div>
                <label className="mt-1.5 flex cursor-pointer items-center justify-between border-t border-white/[0.06] px-3 pt-2 pb-1 text-[11px] text-[#9ca3af]">
                  <span>Strip image EXIF location metadata</span>
                  <input
                    type="checkbox"
                    checked={stripExif}
                    onChange={(e) => setStripExif(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#4f8ef7]"
                  />
                </label>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleFileSelected}
            />

            {recording ? (
              <VoiceRecorder
                onCancel={() => setRecording(false)}
                onSend={(res) => {
                  setRecording(false);
                  onSendVoice(res);
                }}
              />
            ) : (
              <div className="relative flex items-end gap-2 rounded-2xl border border-white/[0.09] bg-[#121216] px-2 py-1.5 focus-within:border-[#4f8ef7]/60">
                {emojiOpen && (
                  <EmojiPicker
                    closeOnSelect={false}
                    ignoreRef={emojiBtnRef}
                    onSelect={insertEmojiAtCursor}
                    onClose={() => {
                      setEmojiOpen(false);
                      window.requestAnimationFrame(() => {
                        const el = textareaRef.current;
                        if (!el) return;
                        el.focus();
                        const pos = Math.min(caretRef.current.end, el.value.length);
                        el.setSelectionRange(pos, pos);
                      });
                    }}
                    className="bottom-14 left-0"
                  />
                )}
                <button
                  ref={emojiBtnRef}
                  type="button"
                  onClick={() => {
                    syncCaret();
                    setAttachOpen(false);
                    setEmojiOpen((v) => !v);
                  }}
                  aria-label={t('emojiPicker')}
                  title={t('emojiPicker')}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
                    emojiOpen
                      ? 'bg-[#4f8ef7]/15 text-[#4f8ef7]'
                      : 'text-[#9ca3af] hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <Smile className="h-4.5 w-4.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmojiOpen(false);
                    setAttachOpen((v) => !v);
                  }}
                  aria-label={t('sendFileUpTo2GB')}
                  title={t('sendFileUpTo2GB')}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
                    attachOpen
                      ? 'bg-[#4f8ef7]/15 text-[#4f8ef7]'
                      : 'text-[#9ca3af] hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <Paperclip className="h-4.5 w-4.5" />
                </button>

                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={draft}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  onClick={syncCaret}
                  onKeyUp={syncCaret}
                  onSelect={syncCaret}
                  onBlur={syncCaret}
                  onPaste={handlePaste}
                  onKeyDown={handleKeyDown}
                  placeholder={editingMsg ? t('editingMessage') : t('messagePlaceholder')}
                  className="max-h-32 min-h-[36px] flex-1 resize-none bg-transparent py-2 text-[15px] leading-snug text-white placeholder-[#6b7280] focus:outline-none"
                />

                {draft.trim().length > 0 ? (
                  <button
                    type="button"
                    onClick={handleSubmit}
                    aria-label={editingMsg ? 'Save edit' : 'Send message'}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#4f8ef7] text-black transition-colors hover:bg-[#659cf8]"
                  >
                    {editingMsg ? (
                      <Check className="h-4.5 w-4.5" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setRecording(true)}
                    aria-label="Record voice note"
                    title="Record voice note"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#9ca3af] transition-colors hover:bg-white/[0.08] hover:text-white"
                  >
                    <Mic className="h-4.5 w-4.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}

function labelForMessageType(type: MessageType): string {
  switch (type) {
    case 'voice':
      return 'Voice note';
    case 'image':
      return 'Photo';
    case 'video':
      return 'Video';
    case 'document':
      return 'Document';
    default:
      return 'Message';
  }
}
