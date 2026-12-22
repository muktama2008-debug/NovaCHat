import {
  ArrowLeft,
  Ban,
  BellOff,
  Copy,
  Forward,
  Link2,
  LogOut,
  Palette,
  Plus,
  Search,
  ShieldCheck,
  Star,
  Timer,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { computeSafetyNumber } from '../lib/crypto.ts';
import { formatTime } from '../lib/format.ts';
import { useLanguage } from '../lib/i18n.tsx';
import {
  DELETE_FOR_EVERYONE_WINDOW_MS,
  DISAPPEARING_OPTIONS,
  REACTION_EMOJIS,
  type ConversationSummary,
  type DisappearingPolicy,
  type LocalMessage,
  type UserProfile,
  type WallpaperConfig,
} from '../shared/types.ts';
import { AdaptivePanel } from './AdaptivePanel.tsx';
import { Avatar } from './Avatar.tsx';
import { EmojiPicker } from './EmojiPicker.tsx';
import { WallpaperCanvasLayers, WallpaperPicker } from './WallpaperPicker.tsx';

/* ─── New Chat / New Group / Join Invite Panel ─── */
export function NewChatPanel({
  open,
  onClose,
  contacts,
  onStartDirect,
  onCreateGroup,
  onJoinInvite,
  onLookupIdentifier,
}: {
  open: boolean;
  onClose: () => void;
  contacts: UserProfile[];
  onStartDirect: (peerId: string) => void;
  onCreateGroup: (title: string, description: string, memberIds: string[]) => Promise<void>;
  onJoinInvite: (code: string) => Promise<void>;
  onLookupIdentifier: (identifier: string) => Promise<UserProfile | null>;
}) {
  const [tab, setTab] = useState<'direct' | 'group' | 'invite'>('direct');
  const [query, setQuery] = useState('');
  const [lookupResult, setLookupResult] = useState<UserProfile | null>(null);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inviteCode, setInviteCode] = useState('');
  const [busy, setBusy] = useState(false);

  const filtered = contacts.filter(
    (c) =>
      c.displayName.toLowerCase().includes(query.toLowerCase()) ||
      c.identifier.toLowerCase().includes(query.toLowerCase())
  );

  async function handleLookup(e: FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    const found = await onLookupIdentifier(query.trim());
    setLookupResult(found);
  }

  return (
    <AdaptivePanel open={open} title="New conversation" onClose={onClose}>
      <div className="mb-4 flex gap-1 rounded-xl bg-white/[0.04] p-1">
        {(['direct', 'group', 'invite'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`flex-1 rounded-lg py-2 text-xs font-medium capitalize ${
              tab === t ? 'bg-[#1a1a22] text-white' : 'text-[#9ca3af] hover:text-white'
            }`}
          >
            {t === 'direct' ? 'Direct' : t === 'group' ? 'Group' : 'Join link'}
          </button>
        ))}
      </div>

      {tab === 'direct' && (
        <div className="space-y-4">
          <form onSubmit={handleLookup} className="flex gap-2">
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLookupResult(null);
              }}
              placeholder="Search name, email, or phone…"
              className="flex-1 rounded-xl border border-white/[0.1] bg-[#141418] px-3 py-2 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-xl bg-white/[0.08] px-3 text-xs font-medium text-white hover:bg-white/[0.14]"
            >
              Find
            </button>
          </form>

          {lookupResult && (
            <button
              type="button"
              onClick={() => {
                onStartDirect(lookupResult.id);
                onClose();
              }}
              className="flex w-full items-center gap-3 rounded-xl border border-[#4f8ef7]/35 bg-[#4f8ef7]/10 p-3 text-left"
            >
              <Avatar name={lookupResult.displayName} color={lookupResult.avatarColor} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-white">{lookupResult.displayName}</p>
                <p className="truncate text-xs text-[#9ca3af]">{lookupResult.identifier}</p>
              </div>
              <span className="text-xs font-medium text-[#4f8ef7]">Message</span>
            </button>
          )}

          <div className="space-y-1">
            {filtered.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#9ca3af]">
                No contacts found. Open a second browser tab and create another account to start chatting live.
              </p>
            ) : (
              filtered.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onStartDirect(c.id);
                    onClose();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-white/[0.05]"
                >
                  <Avatar
                    name={c.displayName}
                    color={c.avatarColor}
                    size="md"
                    isOnline={Boolean(c.isOnline)}
                    showPresence
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-white">{c.displayName}</p>
                    <p className="truncate text-xs text-[#9ca3af]">{c.identifier}</p>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'group' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!groupTitle.trim()) return;
            setBusy(true);
            try {
              await onCreateGroup(groupTitle.trim(), groupDesc.trim(), selectedIds);
              setGroupTitle('');
              setGroupDesc('');
              setSelectedIds([]);
              onClose();
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-4"
        >
          <input
            type="text"
            required
            value={groupTitle}
            onChange={(e) => setGroupTitle(e.target.value)}
            placeholder="Group name"
            className="w-full rounded-xl border border-white/[0.1] bg-[#141418] px-3.5 py-2.5 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
          />
          <input
            type="text"
            value={groupDesc}
            onChange={(e) => setGroupDesc(e.target.value)}
            placeholder="Optional description"
            className="w-full rounded-xl border border-white/[0.1] bg-[#141418] px-3.5 py-2.5 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
          />

          <div className="space-y-1">
            <p className="mb-1.5 text-xs font-medium text-[#9ca3af]">
              Add members ({selectedIds.length})
            </p>
            {contacts.map((c) => {
              const checked = selectedIds.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() =>
                    setSelectedIds((prev) =>
                      prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                    )
                  }
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left ${
                    checked ? 'bg-[#4f8ef7]/15' : 'hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Avatar name={c.displayName} color={c.avatarColor} size="sm" />
                    <span className="text-xs font-medium text-white">{c.displayName}</span>
                  </div>
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] ${
                      checked ? 'border-[#4f8ef7] bg-[#4f8ef7] text-black' : 'border-white/25'
                    }`}
                  >
                    {checked ? '✓' : ''}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="submit"
            disabled={busy || !groupTitle.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] py-2.5 text-sm font-semibold text-black hover:bg-[#659cf8] disabled:opacity-50"
          >
            <Users className="h-4 w-4" />
            {busy ? 'Creating…' : 'Create group'}
          </button>
        </form>
      )}

      {tab === 'invite' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!inviteCode.trim()) return;
            setBusy(true);
            try {
              await onJoinInvite(inviteCode.trim());
              setInviteCode('');
              onClose();
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-4"
        >
          <p className="text-xs text-[#9ca3af]">
            Paste a NOVA group invite code to join instantly.
          </p>
          <input
            type="text"
            required
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            placeholder="e.g. aBcDeFgH"
            className="w-full rounded-xl border border-white/[0.1] bg-[#141418] px-3.5 py-2.5 font-mono text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !inviteCode.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] py-2.5 text-sm font-semibold text-black hover:bg-[#659cf8] disabled:opacity-50"
          >
            <Link2 className="h-4 w-4" />
            Join group
          </button>
        </form>
      )}
    </AdaptivePanel>
  );
}

/* ─── Conversation Info / Group Management / Safety Number Panel ─── */
export function ChatInfoPanel({
  open,
  onClose,
  conversation,
  currentUser,
  myPublicKey,
  contacts,
  onUpdateDisappearing,
  onMute,
  onAddMember,
  onRemoveMember,
  onSetRole,
  onCreateInvite,
  onRevokeInvite,
  onBlock,
  onUnblock,
  onClearChat,
  onCopyToast,
  effectiveWallpaper,
  hasWallpaperOverride,
  onSaveChatWallpaper,
  onResetChatWallpaper,
}: {
  open: boolean;
  onClose: () => void;
  conversation: ConversationSummary | null;
  currentUser: UserProfile;
  myPublicKey: string;
  contacts: UserProfile[];
  onUpdateDisappearing: (seconds: DisappearingPolicy) => void;
  onMute: (durationMs: number) => void;
  onAddMember: (userId: string) => void;
  onRemoveMember: (userId: string) => void;
  onSetRole: (userId: string, role: 'admin' | 'member') => void;
  onCreateInvite: () => void;
  onRevokeInvite: (code: string) => void;
  onBlock: (userId: string) => void;
  onUnblock: (userId: string) => void;
  onClearChat: () => void;
  onCopyToast: (msg: string) => void;
  effectiveWallpaper: WallpaperConfig;
  hasWallpaperOverride: boolean;
  onSaveChatWallpaper: (config: WallpaperConfig) => void;
  onResetChatWallpaper: () => void;
}) {
  const { t } = useLanguage();
  const [safetyNumber, setSafetyNumber] = useState<string>('');
  const [addOpen, setAddOpen] = useState(false);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);

  const peer = conversation?.type === 'direct'
    ? conversation.participants.find((p) => p.userId !== currentUser.id)?.user
    : undefined;
  const myRole = conversation?.participants.find((p) => p.userId === currentUser.id)?.role;
  const isAdmin = myRole === 'owner' || myRole === 'admin';

  useEffect(() => {
    setWallpaperOpen(false);
  }, [conversation?.id, open]);

  useEffect(() => {
    if (!open || !peer) {
      setSafetyNumber('');
      return;
    }
    computeSafetyNumber(myPublicKey, peer.publicKey).then(setSafetyNumber);
  }, [myPublicKey, open, peer]);

  if (!conversation) return null;
  const isMuted = Boolean(conversation.mutedUntil && conversation.mutedUntil > Date.now());
  const nonMembers = contacts.filter(
    (c) => !conversation.participants.some((p) => p.userId === c.id)
  );

  return (
    <AdaptivePanel
      open={open}
      title={conversation.type === 'group' ? 'Group info' : 'Contact info'}
      onClose={onClose}
    >
      <div className="space-y-6">
        <div className="flex flex-col items-center text-center">
          <Avatar
            name={conversation.title}
            color={conversation.avatarColor}
            size="xl"
            isGroup={conversation.type === 'group'}
            isOnline={Boolean(peer?.isOnline)}
            showPresence={conversation.type === 'direct'}
          />
          <h3 className="mt-3 text-base font-semibold text-white">{conversation.title}</h3>
          <p className="mt-0.5 text-xs text-[#9ca3af]">
            {conversation.type === 'group'
              ? `${conversation.participants.length} members`
              : peer?.identifier ?? 'Private space'}
          </p>
          {conversation.description && (
            <p className="mt-2 text-xs text-[#d1d5db]">{conversation.description}</p>
          )}
        </div>

        {/* Chat Wallpaper override */}
        <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#141418] p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-xl border border-white/[0.15]">
                <WallpaperCanvasLayers wallpaper={effectiveWallpaper} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-medium text-white">
                  <Palette className="h-3.5 w-3.5 shrink-0 text-[#4f8ef7]" />
                  <span>{t('wallpaper')}</span>
                </div>
                <p className="truncate text-[11px] text-[#9ca3af]">
                  {hasWallpaperOverride ? t('customForThisChat') : t('usingGlobalDefault')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setWallpaperOpen((v) => !v)}
              className="min-h-[36px] shrink-0 rounded-xl bg-white/[0.07] px-3 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-white/[0.13]"
            >
              {wallpaperOpen ? t('cancel') : t('changeWallpaper')}
            </button>
          </div>

          {wallpaperOpen && (
            <div className="animate-fade-in border-t border-white/[0.08] pt-3">
              <WallpaperPicker
                effectiveWallpaper={effectiveWallpaper}
                scope="chat"
                chatTitle={conversation.title}
                hasChatOverride={hasWallpaperOverride}
                compact
                onApply={(cfg) => {
                  onSaveChatWallpaper(cfg);
                  setWallpaperOpen(false);
                }}
                onReset={() => {
                  onResetChatWallpaper();
                  setWallpaperOpen(false);
                }}
              />
            </div>
          )}
        </div>

        {/* Disappearing messages */}
        <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#141418] p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-white">
            <Timer className="h-4 w-4 text-[#4f8ef7]" />
            <span>Disappearing messages</span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {DISAPPEARING_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => onUpdateDisappearing(opt.value)}
                className={`rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
                  conversation.disappearingSeconds === opt.value
                    ? 'bg-[#4f8ef7] text-black'
                    : 'bg-white/[0.05] text-[#d1d5db] hover:bg-white/[0.1]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Mute notifications */}
        <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#141418] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-white">
            <span className="flex items-center gap-2">
              <BellOff className="h-4 w-4 text-[#9ca3af]" />
              Mute notifications
            </span>
            {isMuted && (
              <button
                type="button"
                onClick={() => onMute(0)}
                className="text-[#4f8ef7] hover:underline"
              >
                Unmute
              </button>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => onMute(8 * 3600_000)}
              className="rounded-lg bg-white/[0.05] py-1.5 text-[11px] text-[#d1d5db] hover:bg-white/[0.1]"
            >
              8 hours
            </button>
            <button
              type="button"
              onClick={() => onMute(7 * 86400_000)}
              className="rounded-lg bg-white/[0.05] py-1.5 text-[11px] text-[#d1d5db] hover:bg-white/[0.1]"
            >
              1 week
            </button>
            <button
              type="button"
              onClick={() => onMute(-1)}
              className="rounded-lg bg-white/[0.05] py-1.5 text-[11px] text-[#d1d5db] hover:bg-white/[0.1]"
            >
              Always
            </button>
          </div>
        </div>

        {/* Safety number verification for direct chats */}
        {peer && safetyNumber && (
          <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#141418] p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-white">
              <ShieldCheck className="h-4 w-4 text-[#22c55e]" />
              <span>Encryption safety number</span>
            </div>
            <p className="font-mono text-[11px] leading-relaxed tracking-wide tabular-nums text-[#d1d5db]">
              {safetyNumber}
            </p>
            <p className="text-[11px] text-[#6b7280]">
              Compare these digits with {peer.displayName} to verify your end-to-end encrypted session.
            </p>
          </div>
        )}

        {/* Group members & invites */}
        {conversation.type === 'group' && (
          <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#141418] p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                Members ({conversation.participants.length})
              </span>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setAddOpen((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#4f8ef7] hover:underline"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Add
                </button>
              )}
            </div>

            {addOpen && isAdmin && (
              <div className="space-y-1 rounded-xl bg-black/40 p-2">
                {nonMembers.length === 0 ? (
                  <p className="py-2 text-center text-[11px] text-[#6b7280]">
                    All contacts are already in this group
                  </p>
                ) : (
                  nonMembers.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onAddMember(c.id);
                        setAddOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs text-white hover:bg-white/10"
                    >
                      <span>{c.displayName}</span>
                      <Plus className="h-3.5 w-3.5 text-[#4f8ef7]" />
                    </button>
                  ))
                )}
              </div>
            )}

            <div className="space-y-2">
              {conversation.participants.map((p) => (
                <div key={p.userId} className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar name={p.user.displayName} color={p.user.avatarColor} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-white">
                        {p.userId === currentUser.id ? `${p.user.displayName} (You)` : p.user.displayName}
                      </p>
                      <p className="text-[11px] capitalize text-[#6b7280]">{p.role}</p>
                    </div>
                  </div>
                  {isAdmin && p.userId !== currentUser.id && p.role !== 'owner' && (
                    <div className="flex shrink-0 items-center gap-1">
                      {myRole === 'owner' && (
                        <button
                          type="button"
                          onClick={() =>
                            onSetRole(p.userId, p.role === 'admin' ? 'member' : 'admin')
                          }
                          className="rounded-lg bg-white/[0.06] px-2 py-1 text-[10px] text-[#d1d5db] hover:bg-white/[0.12]"
                        >
                          {p.role === 'admin' ? 'Demote' : 'Make admin'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveMember(p.userId)}
                        className="rounded-lg px-2 py-1 text-[10px] text-[#fca5a5] hover:bg-[#ef4444]/15"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {isAdmin && (
              <div className="border-t border-white/[0.06] pt-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-white">Invite links</span>
                  <button
                    type="button"
                    onClick={onCreateInvite}
                    className="text-xs font-medium text-[#4f8ef7] hover:underline"
                  >
                    Create link
                  </button>
                </div>
                {(conversation.inviteLinks ?? [])
                  .filter((i) => !i.revoked)
                  .map((inv) => (
                    <div
                      key={inv.code}
                      className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-black/40 px-2.5 py-2 text-xs"
                    >
                      <span className="font-mono text-[#d1d5db]">{inv.code}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(inv.code);
                            onCopyToast('Invite code copied');
                          }}
                          className="rounded p-1 text-[#9ca3af] hover:bg-white/10 hover:text-white"
                          title="Copy code"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRevokeInvite(inv.code)}
                          className="rounded px-1.5 py-0.5 text-[10px] text-[#fca5a5] hover:bg-[#ef4444]/15"
                        >
                          Revoke
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}

        {/* Destructive actions */}
        <div className="space-y-2 border-t border-white/[0.06] pt-4">
          <button
            type="button"
            onClick={onClearChat}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium text-[#d1d5db] hover:bg-white/[0.06]"
          >
            <Trash2 className="h-4 w-4 text-[#9ca3af]" />
            <span>Clear chat history on this device</span>
          </button>

          {peer && (
            <button
              type="button"
              onClick={() => (conversation.isBlocked ? onUnblock(peer.id) : onBlock(peer.id))}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium text-[#fca5a5] hover:bg-[#ef4444]/10"
            >
              <Ban className="h-4 w-4" />
              <span>{conversation.isBlocked ? `Unblock ${peer.displayName}` : `Block ${peer.displayName}`}</span>
            </button>
          )}

          {conversation.type === 'group' && (
            <button
              type="button"
              onClick={() => {
                onRemoveMember(currentUser.id);
                onClose();
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium text-[#fca5a5] hover:bg-[#ef4444]/10"
            >
              <LogOut className="h-4 w-4" />
              <span>Leave group</span>
            </button>
          )}
        </div>
      </div>
    </AdaptivePanel>
  );
}

/* ─── Search Panel (Global or In-Chat Local FTS) ─── */
export function SearchPanel({
  open,
  onClose,
  scopeConversation,
  conversations,
  messagesByConversation,
  onJumpToMessage,
}: {
  open: boolean;
  onClose: () => void;
  scopeConversation: ConversationSummary | null;
  conversations: ConversationSummary[];
  messagesByConversation: Record<string, LocalMessage[]>;
  onJumpToMessage: (conversationId: string, messageId: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'text' | 'media' | 'links' | 'voice'>('all');

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const convIds = scopeConversation
      ? [scopeConversation.id]
      : conversations.map((c) => c.id);
    const out: Array<{ conv: ConversationSummary; msg: LocalMessage }> = [];

    for (const cid of convIds) {
      const conv = conversations.find((c) => c.id === cid);
      if (!conv) continue;
      for (const m of messagesByConversation[cid] ?? []) {
        if (m.deletedForEveryoneAt || m.deletedForMe || m.type === 'system') continue;
        if (filter === 'text' && m.type !== 'text') continue;
        if (filter === 'media' && m.type !== 'image' && m.type !== 'video' && m.type !== 'document') continue;
        if (filter === 'voice' && m.type !== 'voice') continue;
        if (filter === 'links' && !/https?:\/\//i.test(m.plaintext)) continue;
        if (q) {
          const hay = `${m.plaintext} ${m.attachment?.fileName ?? ''}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        out.push({ conv, msg: m });
      }
    }
    return out.sort((a, b) => b.msg.createdAt - a.msg.createdAt).slice(0, 60);
  }, [conversations, filter, messagesByConversation, query, scopeConversation]);

  return (
    <AdaptivePanel
      open={open}
      title={scopeConversation ? `Search in ${scopeConversation.title}` : 'Search encrypted history'}
      subtitle="Local device search — server cannot read messages"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#6b7280]" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search messages or filenames…"
            className="w-full rounded-xl border border-white/[0.1] bg-[#141418] py-2.5 pr-3 pl-9 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(['all', 'text', 'media', 'links', 'voice'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium capitalize ${
                filter === f ? 'bg-[#4f8ef7] text-black' : 'bg-white/[0.05] text-[#9ca3af] hover:text-white'
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        {results.length === 0 ? (
          <p className="py-10 text-center text-xs text-[#9ca3af]">
            No matching messages found on this device.
          </p>
        ) : (
          <div className="space-y-2">
            {results.map(({ conv, msg }) => (
              <button
                key={msg.id}
                type="button"
                onClick={() => {
                  onJumpToMessage(conv.id, msg.id);
                  onClose();
                }}
                className="block w-full rounded-xl border border-white/[0.06] bg-[#141418] p-3 text-left transition-colors hover:border-[#4f8ef7]/40"
              >
                <div className="flex items-center justify-between text-[11px] text-[#9ca3af]">
                  <span className="font-medium text-white">{conv.title}</span>
                  <span className="tabular-nums">{formatTime(msg.createdAt)}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-xs text-[#d1d5db]">
                  {msg.plaintext || msg.attachment?.fileName || msg.type}
                </p>
              </button>
            ))}
          </div>
        )}
      </div>
    </AdaptivePanel>
  );
}

/* ─── Forward Message Panel ─── */
export function ForwardPanel({
  open,
  message,
  conversations,
  onClose,
  onForward,
}: {
  open: boolean;
  message: LocalMessage | null;
  conversations: ConversationSummary[];
  onClose: () => void;
  onForward: (targetConversationIds: string[]) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  if (!message) return null;

  return (
    <AdaptivePanel
      open={open}
      title="Forward message"
      onClose={() => {
        setSelected([]);
        onClose();
      }}
      footer={
        <button
          type="button"
          disabled={selected.length === 0}
          onClick={() => {
            onForward(selected);
            setSelected([]);
            onClose();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] py-2.5 text-xs font-semibold text-black disabled:opacity-40"
        >
          <Forward className="h-4 w-4" />
          Forward to {selected.length || ''} chat{selected.length === 1 ? '' : 's'}
        </button>
      }
    >
      <div className="space-y-1">
        {conversations.map((c) => {
          const checked = selected.includes(c.id);
          return (
            <button
              key={c.id}
              type="button"
              onClick={() =>
                setSelected((prev) =>
                  prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                )
              }
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left ${
                checked ? 'bg-[#4f8ef7]/15' : 'hover:bg-white/[0.05]'
              }`}
            >
              <div className="flex items-center gap-3">
                <Avatar name={c.title} color={c.avatarColor} size="sm" isGroup={c.type === 'group'} />
                <span className="text-sm font-medium text-white">{c.title}</span>
              </div>
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] ${
                  checked ? 'border-[#4f8ef7] bg-[#4f8ef7] text-black' : 'border-white/25'
                }`}
              >
                {checked ? '✓' : ''}
              </span>
            </button>
          );
        })}
      </div>
    </AdaptivePanel>
  );
}

/* ─── Delete Confirmation Panel (Me / Everyone) ─── */
export function DeleteMessagePanel({
  message,
  currentUserId,
  onClose,
  onDeleteForMe,
  onDeleteForEveryone,
}: {
  message: LocalMessage | null;
  currentUserId: string;
  onClose: () => void;
  onDeleteForMe: (msg: LocalMessage) => void;
  onDeleteForEveryone: (msg: LocalMessage) => void;
}) {
  if (!message) return null;
  const canDeleteEveryone =
    message.senderId === currentUserId &&
    Date.now() - message.createdAt <= DELETE_FOR_EVERYONE_WINDOW_MS &&
    !message.deletedForEveryoneAt;

  return (
    <AdaptivePanel open={Boolean(message)} title="Delete message" onClose={onClose}>
      <div className="space-y-2.5">
        <p className="mb-3 text-xs text-[#9ca3af]">
          Choose how you want to remove this message.
        </p>
        {canDeleteEveryone && (
          <button
            type="button"
            onClick={() => {
              onDeleteForEveryone(message);
              onClose();
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#ef4444] py-2.5 text-xs font-semibold text-white hover:bg-[#dc2626]"
          >
            Delete for everyone
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            onDeleteForMe(message);
            onClose();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.06] py-2.5 text-xs font-medium text-white hover:bg-white/[0.12]"
        >
          Delete for me
        </button>
        <button
          type="button"
          onClick={onClose}
          className="w-full rounded-xl py-2.5 text-xs text-[#9ca3af] hover:text-white"
        >
          Cancel
        </button>
      </div>
    </AdaptivePanel>
  );
}

/* ─── Mobile Message Action Sheet ─── */
export function MessageActionsSheet({
  message,
  onClose,
  onReact,
  onToggleStar,
  onForward,
  onDelete,
}: {
  message: LocalMessage | null;
  onClose: () => void;
  onReact: (msgId: string, emoji: string) => void;
  onToggleStar: (msgId: string) => void;
  onForward: (msg: LocalMessage) => void;
  onDelete: (msg: LocalMessage) => void;
}) {
  const { t } = useLanguage();
  const [showFullEmoji, setShowFullEmoji] = useState(false);

  useEffect(() => {
    setShowFullEmoji(false);
  }, [message?.id]);

  if (!message) return null;

  return (
    <AdaptivePanel
      open={Boolean(message)}
      title={showFullEmoji ? t('moreReactions') : t('messageOptions')}
      onClose={() => {
        setShowFullEmoji(false);
        onClose();
      }}
    >
      {showFullEmoji ? (
        <div className="animate-fade-in space-y-3">
          <button
            type="button"
            onClick={() => setShowFullEmoji(false)}
            className="flex min-h-[44px] items-center gap-2 rounded-xl px-2 text-sm font-medium text-[#9ca3af] transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t('backToOptions')}</span>
          </button>
          <EmojiPicker
            variant="inline"
            closeOnSelect
            onSelect={(emoji) => {
              onReact(message.id, emoji);
              setShowFullEmoji(false);
              onClose();
            }}
            onClose={() => setShowFullEmoji(false)}
          />
        </div>
      ) : (
        <div className="animate-fade-in space-y-4">
          <div className="flex items-center justify-between gap-1 overflow-x-auto rounded-2xl bg-white/[0.04] px-2 py-1.5">
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  onReact(message.id, emoji);
                  onClose();
                }}
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-xl transition-transform hover:bg-white/[0.08] active:scale-125"
              >
                {emoji}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowFullEmoji(true)}
              title={t('moreReactions')}
              aria-label={t('moreReactions')}
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[#f5f5f7] transition-all hover:bg-[#4f8ef7]/25 hover:text-[#4f8ef7] active:scale-110"
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-1">
            <button
              type="button"
              onClick={() => {
                onToggleStar(message.id);
                onClose();
              }}
              className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-3 text-sm text-white hover:bg-white/[0.06]"
            >
              <Star
                className={`h-4.5 w-4.5 ${message.starred ? 'fill-[#f59e0b] text-[#f59e0b]' : 'text-[#9ca3af]'}`}
              />
              <span>{message.starred ? t('unstarMessage') : t('starMessage')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onForward(message);
                onClose();
              }}
              className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-3 text-sm text-white hover:bg-white/[0.06]"
            >
              <Forward className="h-4.5 w-4.5 text-[#9ca3af]" />
              <span>{t('forwardMessage')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onDelete(message);
                onClose();
              }}
              className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-3 text-sm text-[#fca5a5] hover:bg-[#ef4444]/10"
            >
              <Trash2 className="h-4.5 w-4.5" />
              <span>{t('deleteMessage')}</span>
            </button>
          </div>
        </div>
      )}
    </AdaptivePanel>
  );
}
