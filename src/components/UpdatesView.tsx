import { Eye, Image as ImageIcon, Plus, Send, Trash2, Type } from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { formatConversationTimestamp } from '../lib/format.ts';
import type { StatusUpdateRecord, UserProfile } from '../shared/types.ts';
import { AdaptivePanel } from './AdaptivePanel.tsx';
import { Avatar } from './Avatar.tsx';

interface UpdatesViewProps {
  updates: StatusUpdateRecord[];
  currentUser: UserProfile;
  onCreateUpdate: (payload: {
    type: 'text' | 'image';
    content: string;
    bgTone: string;
    imageStorageKey?: string;
  }) => Promise<void>;
  onMarkViewed: (updateId: string) => void;
  onDeleteUpdate: (updateId: string) => void;
  onReplyToUser: (userId: string, text: string) => void;
}

const BG_TONES = ['#111827', '#172554', '#0f172a', '#18181b', '#1e293b', '#134e4a'];

export function UpdatesView({
  updates,
  currentUser,
  onCreateUpdate,
  onMarkViewed,
  onDeleteUpdate,
  onReplyToUser,
}: UpdatesViewProps) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [mode, setMode] = useState<'text' | 'image'>('text');
  const [content, setContent] = useState('');
  const [bgTone, setBgTone] = useState(BG_TONES[1]);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<StatusUpdateRecord | null>(null);
  const [replyText, setReplyText] = useState('');

  const myUpdates = updates.filter((u) => u.userId === currentUser.id);
  const otherUpdates = updates.filter((u) => u.userId !== currentUser.id);

  function handlePickImage(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageDataUrl(reader.result);
        setMode('image');
      }
    };
    reader.readAsDataURL(file);
  }

  async function handlePublish(e: FormEvent) {
    e.preventDefault();
    if (!content.trim() && !imageDataUrl) return;
    setSaving(true);
    try {
      await onCreateUpdate({
        type: mode,
        content: content.trim(),
        bgTone,
        imageStorageKey: mode === 'image' ? imageDataUrl ?? undefined : undefined,
      });
      setContent('');
      setImageDataUrl(null);
      setComposerOpen(false);
    } finally {
      setSaving(false);
    }
  }

  function openViewer(u: StatusUpdateRecord) {
    setViewing(u);
    setReplyText('');
    if (!u.viewedByMe) onMarkViewed(u.id);
  }

  return (
    <div className="flex h-full flex-col bg-black">
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#09090b] px-5">
        <div>
          <h1 className="text-lg font-semibold text-white">Updates</h1>
          <p className="text-xs text-[#9ca3af]">Short status notes that expire after 24 hours</p>
        </div>
        <button
          type="button"
          onClick={() => setComposerOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#4f8ef7] px-3.5 text-xs font-semibold text-black transition-colors hover:bg-[#659cf8] whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          <span>New update</span>
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-5 py-6">
        <div className="mx-auto max-w-2xl space-y-8">
          {/* My status section */}
          <section>
            <h2 className="mb-3 text-xs font-medium text-[#9ca3af]">My updates</h2>
            {myUpdates.length === 0 ? (
              <button
                type="button"
                onClick={() => setComposerOpen(true)}
                className="flex w-full items-center gap-3.5 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-4 text-left transition-colors hover:bg-[#141418]"
              >
                <div className="relative">
                  <Avatar name={currentUser.displayName} color={currentUser.avatarColor} size="lg" />
                  <span className="absolute right-0 bottom-0 flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#0d0d11] bg-[#4f8ef7] text-black">
                    <Plus className="h-3 w-3" />
                  </span>
                </div>
                <div>
                  <p className="text-sm font-medium text-white">Share an update</p>
                  <p className="mt-0.5 text-xs text-[#9ca3af]">Post a text note or photo visible for 24 hours</p>
                </div>
              </button>
            ) : (
              <div className="space-y-2">
                {myUpdates.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-3.5"
                  >
                    <button
                      type="button"
                      onClick={() => openViewer(u)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <div
                        className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full ring-2 ring-[#4f8ef7]"
                        style={{ backgroundColor: u.bgTone }}
                      >
                        {u.imageStorageKey ? (
                          <img
                            src={u.imageStorageKey}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span className="px-1 text-center text-[9px] text-white line-clamp-2">
                            {u.content}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-white">
                          {u.content || 'Photo update'}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#9ca3af]">
                          <span>{formatConversationTimestamp(u.createdAt)}</span>
                          <span>·</span>
                          <Eye className="h-3 w-3" />
                          <span className="tabular-nums">{u.viewerIds.length} viewed</span>
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteUpdate(u.id)}
                      aria-label="Delete update"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-[#ef4444]/15 hover:text-[#ef4444]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Contacts updates */}
          <section>
            <h2 className="mb-3 text-xs font-medium text-[#9ca3af]">Recent from contacts</h2>
            {otherUpdates.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.06] bg-[#0b0b0e] px-6 py-12 text-center">
                <p className="text-sm font-medium text-white">No recent updates</p>
                <p className="mt-1 text-xs text-[#9ca3af]">
                  When contacts share a 24-hour status update, it will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {otherUpdates.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => openViewer(u)}
                    className="flex w-full items-center gap-3.5 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-3.5 text-left transition-colors hover:bg-[#141418]"
                  >
                    <div
                      className={`rounded-full p-[2px] ${
                        u.viewedByMe ? 'bg-white/20' : 'bg-[#4f8ef7]'
                      }`}
                    >
                      <Avatar name={u.user.displayName} color={u.user.avatarColor} size="md" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">{u.user.displayName}</p>
                      <p className="mt-0.5 truncate text-xs text-[#9ca3af]">
                        {u.content || 'Photo update'} · {formatConversationTimestamp(u.createdAt)}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Create update panel (slide-over / bottom sheet) */}
      <AdaptivePanel
        open={composerOpen}
        title="New status update"
        subtitle="Visible for 24 hours"
        onClose={() => setComposerOpen(false)}
      >
        <form onSubmit={handlePublish} className="space-y-4">
          <div className="flex gap-1 rounded-xl bg-white/[0.04] p-1">
            <button
              type="button"
              onClick={() => setMode('text')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium ${
                mode === 'text' ? 'bg-[#1a1a22] text-white' : 'text-[#9ca3af]'
              }`}
            >
              <Type className="h-3.5 w-3.5" />
              Text
            </button>
            <button
              type="button"
              onClick={() => setMode('image')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium ${
                mode === 'image' ? 'bg-[#1a1a22] text-white' : 'text-[#9ca3af]'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Photo
            </button>
          </div>

          <div
            className="flex min-h-[200px] items-center justify-center overflow-hidden rounded-2xl border border-white/[0.08] p-5 text-center"
            style={{ backgroundColor: bgTone }}
          >
            {mode === 'image' && imageDataUrl ? (
              <img
                src={imageDataUrl}
                alt="Update preview"
                referrerPolicy="no-referrer"
                className="max-h-60 rounded-xl object-contain"
              />
            ) : (
              <p className="text-base font-medium leading-relaxed text-white">
                {content || 'Your update preview'}
              </p>
            )}
          </div>

          {mode === 'image' && (
            <label className="block cursor-pointer rounded-xl border border-dashed border-white/[0.16] px-4 py-3 text-center text-xs text-[#d1d5db] hover:border-[#4f8ef7]">
              <span>{imageDataUrl ? 'Choose another image' : 'Select an image'}</span>
              <input type="file" accept="image/*" className="hidden" onChange={handlePickImage} />
            </label>
          )}

          {mode === 'text' && (
            <div className="flex items-center gap-2">
              {BG_TONES.map((tone) => (
                <button
                  key={tone}
                  type="button"
                  onClick={() => setBgTone(tone)}
                  aria-label={`Color ${tone}`}
                  className={`h-7 w-7 rounded-full border-2 transition-transform ${
                    bgTone === tone ? 'scale-110 border-[#4f8ef7]' : 'border-white/20'
                  }`}
                  style={{ backgroundColor: tone }}
                />
              ))}
            </div>
          )}

          <textarea
            rows={3}
            maxLength={500}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={mode === 'image' ? 'Add a caption…' : 'Write something for your contacts…'}
            className="w-full resize-none rounded-xl border border-white/[0.1] bg-[#141418] px-3.5 py-2.5 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
          />

          <button
            type="submit"
            disabled={saving || (!content.trim() && !imageDataUrl)}
            className="w-full rounded-xl bg-[#4f8ef7] py-2.5 text-sm font-semibold text-black hover:bg-[#659cf8] disabled:opacity-50"
          >
            {saving ? 'Publishing…' : 'Publish update'}
          </button>
        </form>
      </AdaptivePanel>

      {/* Status viewer panel */}
      <AdaptivePanel
        open={Boolean(viewing)}
        title={viewing?.user.displayName ?? 'Update'}
        subtitle={viewing ? formatConversationTimestamp(viewing.createdAt) : undefined}
        onClose={() => setViewing(null)}
        footer={
          viewing && viewing.userId !== currentUser.id ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!replyText.trim() || !viewing) return;
                onReplyToUser(viewing.userId, `Replied to update: ${replyText.trim()}`);
                setViewing(null);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="Reply in chat…"
                className="flex-1 rounded-xl border border-white/[0.1] bg-[#141418] px-3 py-2 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!replyText.trim()}
                aria-label="Send reply"
                className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#4f8ef7] text-black disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          ) : undefined
        }
      >
        {viewing && (
          <div className="space-y-4">
            <div
              className="flex min-h-[280px] flex-col items-center justify-center rounded-2xl p-6 text-center"
              style={{ backgroundColor: viewing.bgTone }}
            >
              {viewing.imageStorageKey && (
                <img
                  src={viewing.imageStorageKey}
                  alt="Status"
                  referrerPolicy="no-referrer"
                  className="mb-4 max-h-72 rounded-xl object-contain"
                />
              )}
              {viewing.content && (
                <p className="text-lg font-medium leading-relaxed text-white">{viewing.content}</p>
              )}
            </div>
            {viewing.userId === currentUser.id && (
              <p className="flex items-center gap-1.5 text-xs text-[#9ca3af]">
                <Eye className="h-3.5 w-3.5" />
                <span className="tabular-nums">{viewing.viewerIds.length} contacts viewed</span>
              </p>
            )}
          </div>
        )}
      </AdaptivePanel>
    </div>
  );
}
