import {
  Bell,
  BellOff,
  CheckCheck,
  ChevronUp,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../lib/i18n.tsx';
import { formatMuteRemaining } from '../lib/tray.ts';
import type { ConversationSummary, UserProfile } from '../shared/types.ts';
import { Avatar } from './Avatar.tsx';

interface SystemTrayMenuProps {
  currentUser: UserProfile;
  wsConnected: boolean;
  totalUnread: number;
  unreadConversations: ConversationSummary[];
  mutedUntil: number;
  isMuted: boolean;
  minimizedToTray: boolean;
  collapsed?: boolean;
  onSetMutedUntil: (nextMutedUntil: number) => void;
  onMinimizeToTray: () => void;
  onRestoreWindow: () => void;
  onOpenConversation: (conversationId: string) => void;
  onMarkAllRead: () => void;
}

function formatBadgeCount(count: number): string {
  return count > 99 ? '99+' : String(count);
}

export function SystemTrayControl({
  currentUser,
  wsConnected,
  totalUnread,
  unreadConversations,
  mutedUntil,
  isMuted,
  minimizedToTray,
  collapsed = false,
  onSetMutedUntil,
  onMinimizeToTray,
  onRestoreWindow,
  onOpenConversation,
  onMarkAllRead,
}: SystemTrayMenuProps) {
  const { lang, t } = useLanguage();
  const [menuOpen, setMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const muteRemaining = isMuted ? formatMuteRemaining(mutedUntil, lang) : null;
  const topUnread = unreadConversations.slice(0, 3);

  const renderTrayPopover = (placement: 'rail' | 'dock') => (
    <div
      role="dialog"
      aria-label={t('systemTray')}
      className={`z-[60] w-80 rounded-2xl border border-white/[0.1] bg-[#0d0d11] p-4 text-left shadow-2xl ${
        placement === 'dock'
          ? 'absolute right-0 bottom-14'
          : 'absolute bottom-12 left-0'
      }`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#4f8ef7]/15 text-[#4f8ef7]">
            <svg viewBox="0 0 24 24" className="h-4.5 w-4.5 fill-current" aria-hidden="true">
              <path d="M12 2L3 7v10l9 5 9-5V7l-9-5zm0 2.3L18.7 8 12 11.7 5.3 8 12 4.3zm-7 5.3l6 3.3v6.5l-6-3.3V9.6zm14 6.5l-6 3.3v-6.5l6-3.3v6.5z" />
            </svg>
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">
              {currentUser.displayName}
            </p>
            <div className="flex items-center gap-1.5 text-[11px] text-[#9ca3af] tabular-nums">
              <span>{wsConnected ? t('connected') : t('reconnecting')}</span>
              <span aria-hidden="true">·</span>
              <span>
                {totalUnread > 0
                  ? `${totalUnread} ${t('unreadMessagesCount')}`
                  : t('noUnreadMessages')}
              </span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMenuOpen(false)}
          aria-label="Close tray menu"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#9ca3af] transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Unread Conversations Summary */}
      <div className="space-y-2 border-b border-white/[0.08] py-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-[#d1d5db]">
            {t('unread')} ({<span className="tabular-nums">{totalUnread}</span>})
          </span>
          {totalUnread > 0 && (
            <button
              type="button"
              onClick={() => {
                onMarkAllRead();
                setMenuOpen(false);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4f8ef7] hover:underline whitespace-nowrap"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              <span>{t('markAllRead')}</span>
            </button>
          )}
        </div>

        {topUnread.length > 0 ? (
          <div className="space-y-1">
            {topUnread.map((conv) => (
              <button
                key={conv.id}
                type="button"
                onClick={() => {
                  onOpenConversation(conv.id);
                  setMenuOpen(false);
                }}
                className="flex min-h-[40px] w-full items-center justify-between gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-white/[0.06]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={conv.title} color={conv.avatarColor} size="sm" />
                  <span className="truncate text-xs font-medium text-white">
                    {conv.title}
                  </span>
                </div>
                <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#4f8ef7] px-1.5 text-[10px] font-semibold tabular-nums text-black">
                  {formatBadgeCount(conv.unreadCount)}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="py-1 text-xs text-[#6b7280]">{t('noUnreadMessages')}</p>
        )}
      </div>

      {/* Quick Mute Toggle & Timed Presets */}
      <div className="space-y-2.5 border-b border-white/[0.08] py-3">
        <button
          type="button"
          onClick={() => onSetMutedUntil(isMuted ? 0 : -1)}
          className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs font-medium transition-colors ${
            isMuted
              ? 'border-amber-400/35 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20'
              : 'border-white/[0.08] bg-white/[0.04] text-[#f5f5f7] hover:bg-white/[0.08]'
          }`}
        >
          <span className="flex items-center gap-2.5 truncate">
            {isMuted ? (
              <BellOff className="h-4 w-4 shrink-0 text-amber-400" />
            ) : (
              <Bell className="h-4 w-4 shrink-0 text-[#4f8ef7]" />
            )}
            <span className="truncate">
              {isMuted ? t('unmuteNotifications') : t('muteNotifications')}
            </span>
          </span>
          <span className="shrink-0 text-[11px] tabular-nums text-[#9ca3af]">
            {isMuted ? muteRemaining ?? t('notificationsMuted') : t('notificationsActive')}
          </span>
        </button>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => onSetMutedUntil(Date.now() + 60 * 60 * 1000)}
            className="min-h-[34px] rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 text-[11px] font-medium text-[#d1d5db] whitespace-nowrap transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            {t('mute1Hour')}
          </button>
          <button
            type="button"
            onClick={() => onSetMutedUntil(Date.now() + 8 * 60 * 60 * 1000)}
            className="min-h-[34px] rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 text-[11px] font-medium text-[#d1d5db] whitespace-nowrap transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            {t('mute8Hours')}
          </button>
          <button
            type="button"
            onClick={() => onSetMutedUntil(-1)}
            className={`min-h-[34px] rounded-lg border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              mutedUntil === -1
                ? 'border-[#4f8ef7]/45 bg-[#4f8ef7]/15 text-[#cfe0ff]'
                : 'border-white/[0.08] bg-white/[0.03] text-[#d1d5db] hover:bg-white/[0.08] hover:text-white'
            }`}
          >
            {t('muteAlways')}
          </button>
        </div>
      </div>

      {/* Minimize / Restore Window Action */}
      <div className="space-y-1.5 pt-3">
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            if (minimizedToTray) {
              onRestoreWindow();
            } else {
              onMinimizeToTray();
            }
          }}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] px-4 text-xs font-semibold text-black whitespace-nowrap transition-colors hover:bg-[#659cf8]"
        >
          {minimizedToTray ? (
            <>
              <Maximize2 className="h-4 w-4" />
              <span>{t('restoreWindow')}</span>
            </>
          ) : (
            <>
              <Minimize2 className="h-4 w-4" />
              <span>{t('minimizeToTray')}</span>
            </>
          )}
        </button>
        <p className="text-center text-[10px] text-[#6b7280]">{t('trayShortcutHint')}</p>
      </div>
    </div>
  );

  // When minimized to tray: render desktop resting screen + bottom-right OS-style tray dock
  if (minimizedToTray) {
    return (
      <>
        {/* Calm Obsidian Minimized Backdrop (desktop only) */}
        <div className="hidden h-full w-full flex-col items-center justify-center bg-[#050507] px-6 text-center md:flex">
          <div className="max-w-sm space-y-5">
            <div className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-white/[0.1] bg-[#0d0d11] text-[#4f8ef7]">
              <svg viewBox="0 0 24 24" className="h-8 w-8 fill-current" aria-hidden="true">
                <path d="M12 2L3 7v10l9 5 9-5V7l-9-5zm0 2.3L18.7 8 12 11.7 5.3 8 12 4.3zm-7 5.3l6 3.3v6.5l-6-3.3V9.6zm14 6.5l-6 3.3v-6.5l6-3.3v6.5z" />
              </svg>
              {totalUnread > 0 && (
                <span
                  className={`absolute -top-2 -right-2 flex h-6 min-w-[24px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold tabular-nums ${
                    isMuted ? 'bg-[#71717a] text-white' : 'bg-[#ef4444] text-white'
                  }`}
                >
                  {formatBadgeCount(totalUnread)}
                </span>
              )}
            </div>

            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold text-white">{t('runningInTrayTitle')}</h1>
              <p className="text-xs leading-relaxed text-[#9ca3af]">{t('runningInTrayDesc')}</p>
            </div>

            <div className="flex items-center justify-center gap-2 text-xs text-[#9ca3af] tabular-nums">
              <span>
                {totalUnread > 0
                  ? `${totalUnread} ${t('unreadMessagesCount')}`
                  : t('noUnreadMessages')}
              </span>
              <span aria-hidden="true">·</span>
              <span>{isMuted ? t('notificationsMuted') : t('notificationsActive')}</span>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onRestoreWindow}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] px-5 text-xs font-semibold text-black whitespace-nowrap transition-colors hover:bg-[#659cf8]"
              >
                <Maximize2 className="h-4 w-4" />
                <span>{t('restoreWindow')}</span>
              </button>
              <button
                type="button"
                onClick={() => onSetMutedUntil(isMuted ? 0 : -1)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-white/[0.09]"
              >
                {isMuted ? (
                  <>
                    <Bell className="h-4 w-4 text-[#4f8ef7]" />
                    <span>{t('unmuteNotifications')}</span>
                  </>
                ) : (
                  <>
                    <BellOff className="h-4 w-4 text-[#9ca3af]" />
                    <span>{t('muteNotifications')}</span>
                  </>
                )}
              </button>
            </div>

            <p className="text-[11px] text-[#6b7280]">{t('trayShortcutHint')}</p>
          </div>
        </div>

        {/* Bottom-right Desktop System Tray Dock */}
        <div ref={containerRef} className="fixed right-4 bottom-4 z-50 hidden md:block">
          {menuOpen && renderTrayPopover('dock')}
          <div className="flex items-center gap-1 rounded-2xl border border-white/[0.12] bg-[#0d0d11]/95 p-1.5 shadow-2xl backdrop-blur-md">
            {/* Tray Icon + Live Unread Badge (opens tray menu) */}
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label={t('systemTray')}
              aria-expanded={menuOpen}
              className="relative flex h-10 items-center gap-2 rounded-xl px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/[0.08]"
            >
              <div className="relative flex h-6 w-6 items-center justify-center rounded-lg bg-[#4f8ef7] text-black">
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden="true">
                  <path d="M12 2L3 7v10l9 5 9-5V7l-9-5zm0 2.3L18.7 8 12 11.7 5.3 8 12 4.3zm-7 5.3l6 3.3v6.5l-6-3.3V9.6zm14 6.5l-6 3.3v-6.5l6-3.3v6.5z" />
                </svg>
                {totalUnread > 0 && (
                  <span
                    className={`absolute -top-1.5 -right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold tabular-nums ${
                      isMuted ? 'bg-[#71717a] text-white' : 'bg-[#ef4444] text-white'
                    }`}
                  >
                    {formatBadgeCount(totalUnread)}
                  </span>
                )}
              </div>
              <span className="whitespace-nowrap">NOVA</span>
              <ChevronUp
                className={`h-3.5 w-3.5 text-[#9ca3af] transition-transform ${
                  menuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            <div className="h-5 w-px bg-white/[0.08]" aria-hidden="true" />

            {/* Quick Mute Toggle */}
            <button
              type="button"
              onClick={() => onSetMutedUntil(isMuted ? 0 : -1)}
              title={isMuted ? t('unmuteNotifications') : t('muteNotifications')}
              aria-label={isMuted ? t('unmuteNotifications') : t('muteNotifications')}
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
                isMuted
                  ? 'bg-amber-500/15 text-amber-400 hover:bg-amber-500/25'
                  : 'text-[#d1d5db] hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              {isMuted ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
            </button>

            {/* Restore Window */}
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onRestoreWindow();
              }}
              title={t('restoreWindow')}
              aria-label={t('restoreWindow')}
              className="flex h-10 items-center gap-1.5 rounded-xl bg-[#4f8ef7] px-3 text-xs font-semibold text-black whitespace-nowrap transition-colors hover:bg-[#659cf8]"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>{t('restoreWindow')}</span>
            </button>
          </div>
        </div>
      </>
    );
  }

  // Normal Desktop Rail Tray Menu Control
  return (
    <div ref={containerRef} className="relative">
      {menuOpen && renderTrayPopover('rail')}
      <div className={`flex items-center gap-1 ${collapsed ? 'flex-col' : ''}`}>
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          aria-label={t('systemTray')}
          aria-expanded={menuOpen}
          title={t('systemTray')}
          className={`relative flex min-h-[38px] flex-1 items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 text-xs font-medium text-[#d1d5db] transition-colors hover:bg-white/[0.08] hover:text-white ${
            collapsed ? 'w-full justify-center px-0' : ''
          }`}
        >
          <span className="relative flex h-5 w-5 shrink-0 items-center justify-center">
            {isMuted ? (
              <BellOff className="h-4 w-4 text-amber-400" />
            ) : (
              <Bell className="h-4 w-4 text-[#4f8ef7]" />
            )}
            {collapsed && totalUnread > 0 && (
              <span
                className={`absolute -top-1.5 -right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold tabular-nums ${
                  isMuted ? 'bg-[#71717a] text-white' : 'bg-[#ef4444] text-white'
                }`}
              >
                {formatBadgeCount(totalUnread)}
              </span>
            )}
          </span>
          {!collapsed && (
            <>
              <span className="truncate whitespace-nowrap">{t('systemTray')}</span>
              {totalUnread > 0 && (
                <span
                  className={`ml-auto flex h-4.5 min-w-[18px] shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ${
                    isMuted ? 'bg-[#71717a] text-white' : 'bg-[#4f8ef7] text-black'
                  }`}
                >
                  {formatBadgeCount(totalUnread)}
                </span>
              )}
            </>
          )}
        </button>

        {/* Quick Minimize-to-Tray Icon Button */}
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onMinimizeToTray();
          }}
          title={`${t('minimizeToTray')} (Ctrl+Shift+M)`}
          aria-label={t('minimizeToTray')}
          className={`flex min-h-[38px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-[#9ca3af] transition-colors hover:bg-white/[0.08] hover:text-white ${
            collapsed ? 'w-full' : 'w-9'
          }`}
        >
          <Minimize2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
