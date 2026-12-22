import {
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Plus,
  Video,
} from 'lucide-react';
import { useState } from 'react';
import { formatConversationTimestamp, formatDuration } from '../lib/format.ts';
import type { CallRecord, CallType, UserProfile } from '../shared/types.ts';
import { AdaptivePanel } from './AdaptivePanel.tsx';
import { Avatar } from './Avatar.tsx';

interface CallsViewProps {
  calls: CallRecord[];
  contacts: UserProfile[];
  currentUser: UserProfile;
  onStartCall: (targetUserIds: string[], type: CallType) => void;
}

export function CallsView({ calls, contacts, currentUser, onStartCall }: CallsViewProps) {
  const [filter, setFilter] = useState<'all' | 'missed'>('all');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const filtered = calls.filter((c) => {
    if (filter === 'missed') {
      return c.status === 'missed' || c.status === 'timeout' || c.status === 'declined';
    }
    return true;
  });

  function toggleSelected(uid: string) {
    setSelectedIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid].slice(0, 7)
    );
  }

  function startSelected(type: CallType) {
    if (selectedIds.length === 0) return;
    onStartCall(selectedIds, type);
    setSelectedIds([]);
    setPickerOpen(false);
  }

  return (
    <div className="flex h-full flex-col bg-black">
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#09090b] px-5">
        <div>
          <h1 className="text-lg font-semibold text-white">Calls</h1>
          <p className="text-xs text-[#9ca3af]">Direct WebRTC audio & video · up to 8 participants</p>
        </div>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#4f8ef7] px-3.5 text-xs font-semibold text-black transition-colors hover:bg-[#659cf8] whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          <span>New call</span>
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="mx-auto max-w-2xl space-y-5">
          {/* Segmented filter */}
          <div className="flex w-fit items-center gap-1 rounded-xl bg-white/[0.04] p-1">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded-lg px-4 py-1.5 text-xs font-medium transition-colors ${
                filter === 'all' ? 'bg-[#1a1a22] text-white' : 'text-[#9ca3af] hover:text-white'
              }`}
            >
              All calls
            </button>
            <button
              type="button"
              onClick={() => setFilter('missed')}
              className={`rounded-lg px-4 py-1.5 text-xs font-medium transition-colors ${
                filter === 'missed'
                  ? 'bg-[#1a1a22] text-white'
                  : 'text-[#9ca3af] hover:text-white'
              }`}
            >
              Missed
            </button>
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.06] bg-[#0b0b0e] px-6 py-16 text-center">
              <Phone className="mx-auto h-7 w-7 text-[#6b7280]" />
              <p className="mt-3 text-sm font-medium text-white">
                {filter === 'missed' ? 'No missed calls' : 'No call history yet'}
              </p>
              <p className="mt-1 text-xs text-[#9ca3af]">
                Start a 1:1 or group call directly from here or any conversation header.
              </p>
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="mt-4 rounded-xl bg-[#4f8ef7] px-4 py-2 text-xs font-semibold text-black hover:bg-[#659cf8]"
              >
                Start a call
              </button>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0d0d11]">
              {filtered.map((c) => {
                const others = c.participants.filter((p) => p.userId !== currentUser.id);
                const title =
                  others.length === 0
                    ? 'Unknown'
                    : others.length === 1
                      ? others[0].user?.displayName ?? 'Contact'
                      : others.map((o) => o.user?.displayName.split(' ')[0] ?? 'User').join(', ');
                const isMissed =
                  c.status === 'missed' || c.status === 'timeout' || c.status === 'declined';
                const isOutgoing = c.initiatorId === currentUser.id;
                const firstPeer = others[0]?.user;

                return (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-white/[0.03]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar
                        name={title}
                        color={firstPeer?.avatarColor ?? '#1E3A8A'}
                        size="md"
                        isGroup={others.length > 1}
                      />
                      <div className="min-w-0">
                        <p
                          className={`truncate text-sm font-medium ${
                            isMissed && !isOutgoing ? 'text-[#fca5a5]' : 'text-white'
                          }`}
                        >
                          {title}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#9ca3af]">
                          {isMissed ? (
                            <PhoneMissed className="h-3.5 w-3.5 text-[#ef4444]" />
                          ) : isOutgoing ? (
                            <PhoneOutgoing className="h-3.5 w-3.5 text-[#4f8ef7]" />
                          ) : (
                            <PhoneIncoming className="h-3.5 w-3.5 text-[#22c55e]" />
                          )}
                          <span>
                            {isMissed
                              ? c.endReason || 'Missed'
                              : isOutgoing
                                ? 'Outgoing'
                                : 'Incoming'}
                          </span>
                          {c.durationSec > 0 && (
                            <>
                              <span>·</span>
                              <span className="font-mono tabular-nums">
                                {formatDuration(c.durationSec)}
                              </span>
                            </>
                          )}
                          <span>·</span>
                          <span className="tabular-nums">
                            {formatConversationTimestamp(c.startedAt)}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onStartCall(
                            others.map((o) => o.userId),
                            'audio'
                          )
                        }
                        aria-label="Call again with audio"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/10 hover:text-white"
                      >
                        <Phone className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onStartCall(
                            others.map((o) => o.userId),
                            'video'
                          )
                        }
                        aria-label="Call again with video"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/10 hover:text-white"
                      >
                        <Video className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Start new call picker */}
      <AdaptivePanel
        open={pickerOpen}
        title="New call"
        subtitle="Select up to 7 contacts"
        onClose={() => {
          setPickerOpen(false);
          setSelectedIds([]);
        }}
        footer={
          <div className="flex gap-2">
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => startSelected('audio')}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.06] py-2.5 text-xs font-semibold text-white hover:bg-white/[0.12] disabled:opacity-40"
            >
              <Phone className="h-4 w-4" />
              Audio call
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => startSelected('video')}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] py-2.5 text-xs font-semibold text-black hover:bg-[#659cf8] disabled:opacity-40"
            >
              <Video className="h-4 w-4" />
              Video call
            </button>
          </div>
        }
      >
        {contacts.length === 0 ? (
          <p className="py-8 text-center text-xs text-[#9ca3af]">
            No other NOVA contacts registered yet. Sign in from a second browser tab to call between accounts.
          </p>
        ) : (
          <div className="space-y-1">
            {contacts.map((c) => {
              const checked = selectedIds.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => toggleSelected(c.id)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    checked ? 'bg-[#4f8ef7]/15' : 'hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar
                      name={c.displayName}
                      color={c.avatarColor}
                      size="sm"
                      isOnline={Boolean(c.isOnline)}
                      showPresence
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white">{c.displayName}</p>
                      <p className="truncate text-xs text-[#9ca3af]">{c.identifier}</p>
                    </div>
                  </div>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] ${
                      checked
                        ? 'border-[#4f8ef7] bg-[#4f8ef7] text-black'
                        : 'border-white/25'
                    }`}
                  >
                    {checked ? '✓' : ''}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </AdaptivePanel>
    </div>
  );
}
