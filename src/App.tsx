import {
  Archive,
  ArchiveRestore,
  BellOff,
  CircleDashed,
  Lock,
  MailOpen,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Phone,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  WifiOff,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { AuthScreen } from './components/AuthScreen.tsx';
import { Avatar } from './components/Avatar.tsx';
import { CallOverlay } from './components/CallOverlay.tsx';
import { CallsView } from './components/CallsView.tsx';
import { ConversationView } from './components/ConversationView.tsx';
import { FloatingCallBar } from './components/FloatingCallBar.tsx';
import { InstallAppButton, InstallAppPanel } from './components/InstallAppPanel.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import {
  ChatInfoPanel,
  DeleteMessagePanel,
  ForwardPanel,
  MessageActionsSheet,
  NewChatPanel,
  SearchPanel,
} from './components/SidePanels.tsx';
import { StreamChatPanel, StreamVideoCallOverlay } from './components/StreamPanel.tsx';
import { SystemTrayControl } from './components/SystemTrayMenu.tsx';
import { UpdatesView } from './components/UpdatesView.tsx';
import {
  apiFetch,
  fetchStreamToken,
  setAuthToken,
  uploadEncryptedMediaChunked,
  uploadFileStreamed,
} from './lib/api.ts';
import {
  decryptBackupWithPassphrase,
  decryptEnvelope,
  encryptBackupWithPassphrase,
  encryptForRecipients,
  encryptMediaBytes,
  hashPasscode,
  importPrivateKey,
  processImageForUpload,
  type StoredDeviceKeypair,
} from './lib/crypto.ts';
import {
  deleteBackupMetadataFromFirestore,
  deleteUpdateFromFirestore,
  loadUserBackupsFromFirestore,
  publishUpdateToFirestore,
  recordBackupMetadataToFirestore,
  signOutFirebase,
  subscribeToAuth,
  syncUserToFirestore,
} from './lib/firebase.ts';
import { formatConversationTimestamp } from './lib/format.ts';
import { useLanguage } from './lib/i18n.tsx';
import { P2PFileTransferManager } from './lib/p2pTransfer.ts';
import {
  loadPref,
  removeOutboxItem,
  saveCachedMessages,
  saveOutboxItem,
  savePref,
  saveSyncCursor,
} from './lib/storage.ts';
import {
  isGlobalMuted,
  playIncomingMessageChime,
  syncDocumentAndAppBadge,
} from './lib/tray.ts';
import {
  DEFAULT_WALLPAPER,
  sanitizeWallpaperConfig,
} from './lib/wallpaper.ts';
import {
  MAX_CLOUD_UPLOAD_BYTES,
  formatBytes,
  type BackupRecord,
  type CallRecord,
  type ConversationSummary,
  type DeviceRecord,
  type DisappearingPolicy,
  type InitialSyncPayload,
  type LocalMessage,
  type MessageType,
  type NavTab,
  type OutboxItem,
  type P2PTransferItem,
  type PresenceVisibility,
  type ReactionRecord,
  type ServerMessage,
  type StatusUpdateRecord,
  type StreamStatusPayload,
  type UserProfile,
  type WallpaperConfig,
} from './shared/types.ts';

function sortConversations(list: ConversationSummary[]): ConversationSummary[] {
  return [...list].sort((a, b) => {
    const pinDiff = (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0);
    if (pinDiff !== 0) return pinDiff;
    return b.updatedAt - a.updatedAt;
  });
}

interface ToastState {
  id: number;
  text: string;
  tone: 'info' | 'error' | 'success';
}

interface ActiveCallSession {
  call: CallRecord;
  direction: 'outgoing' | 'incoming' | 'active';
  existingPeerIds: string[];
  startedAt: number;
  provider: 'webrtc' | 'stream';
}

export default function App() {
  const { t } = useLanguage();
  // Auth & key state
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [keypair, setKeypair] = useState<StoredDeviceKeypair | null>(null);
  const privateKeyRef = useRef<CryptoKey | null>(null);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [firebaseUid, setFirebaseUid] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeToAuth((fbUser) => {
      setFirebaseUid(fbUser && fbUser.emailVerified ? fbUser.uid : null);
      setFirebaseAuthReady(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!firebaseAuthReady || !firebaseUid) return;
    void loadUserBackupsFromFirestore().catch(() => {
      // Structured Firestore error already logged in handleFirestoreError
    });
  }, [firebaseAuthReady, firebaseUid]);

  // Domain state
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [contacts, setContacts] = useState<UserProfile[]>([]);
  const [blockedUserIds, setBlockedUserIds] = useState<string[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [messagesByConv, setMessagesByConv] = useState<Record<string, LocalMessage[]>>({});
  const [starredIds, setStarredIds] = useState<Set<string>>(new Set());
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [updates, setUpdates] = useState<StatusUpdateRecord[]>([]);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [typingByConv, setTypingByConv] = useState<Record<string, string[]>>({});
  const [wsConnected, setWsConnected] = useState(false);
  const [booting, setBooting] = useState(false);

  // Layout & navigation (supports Windows/Android PWA ?tab= shortcuts)
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    if (typeof window !== 'undefined') {
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab === 'chats' || tab === 'updates' || tab === 'calls' || tab === 'settings') {
        return tab;
      }
    }
    return 'chats';
  });
  const [installOpen, setInstallOpen] = useState(false);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [isSplitDesktop, setIsSplitDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1100 : true
  );
  const [chatFilter, setChatFilter] = useState<'all' | 'unread' | 'groups' | 'starred' | 'archived'>('all');
  const [chatSearch, setChatSearch] = useState('');

  // Stream SDK integration
  const [streamSession, setStreamSession] = useState<StreamStatusPayload | null>(null);
  const [engineMode, setEngineMode] = useState<'builtin' | 'stream'>('builtin');
  const [streamViewOpen, setStreamViewOpen] = useState(false);

  // Wallpapers (global default + per-conversation overrides)
  const [globalWallpaper, setGlobalWallpaper] = useState<WallpaperConfig>(DEFAULT_WALLPAPER);
  const [chatWallpapers, setChatWallpapers] = useState<Record<string, WallpaperConfig>>({});

  // Slide-over / bottom sheet states
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchScopeConvId, setSearchScopeConvId] = useState<string | null>(null);
  const [highlightMsgId, setHighlightMsgId] = useState<string | null>(null);
  const [forwardMsg, setForwardMsg] = useState<LocalMessage | null>(null);
  const [deleteMsg, setDeleteMsg] = useState<LocalMessage | null>(null);
  const [actionSheetMsg, setActionSheetMsg] = useState<LocalMessage | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    fileName: string;
    fraction: number;
    speedBytesPerSec?: number;
    mode?: 'p2p' | 'cloud';
    cancel: () => void;
  } | null>(null);
  const [p2pTransfers, setP2pTransfers] = useState<P2PTransferItem[]>([]);

  // App lock
  const [appLockHash, setAppLockHash] = useState<string | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [unlockInput, setUnlockInput] = useState('');

  // Calling
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [callMinimized, setCallMinimized] = useState(false);
  const [signalInbox, setSignalInbox] = useState<{
    callId: string;
    fromUserId: string;
    signalType: string;
    payload: unknown;
  } | null>(null);
  const [peerMediaStates, setPeerMediaStates] = useState<
    Record<string, { muted: boolean; videoEnabled: boolean }>
  >({});

  // System tray (mute & minimize-to-tray)
  const [mutedUntil, setMutedUntil] = useState<number>(0);
  const [minimizedToTray, setMinimizedToTray] = useState(false);
  const [, setMuteTick] = useState(0);

  // Toasts
  const [toast, setToast] = useState<ToastState | null>(null);
  const p2pManagerRef = useRef<P2PFileTransferManager | null>(null);
  const engineModeRef = useRef<'builtin' | 'stream'>('builtin');
  const streamConfiguredRef = useRef(false);
  engineModeRef.current = engineMode;
  streamConfiguredRef.current = Boolean(streamSession?.configured);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const activeConvIdRef = useRef<string | null>(null);
  const currentUserRef = useRef<UserProfile | null>(null);
  const conversationsRef = useRef<ConversationSummary[]>([]);
  const starredIdsRef = useRef<Set<string>>(new Set());
  const isMutedRef = useRef(false);
  const minimizedToTrayRef = useRef(false);

  const isGloballyMuted = isGlobalMuted(mutedUntil);
  isMutedRef.current = isGloballyMuted;
  minimizedToTrayRef.current = minimizedToTray;

  activeConvIdRef.current = activeConvId;
  currentUserRef.current = currentUser;
  conversationsRef.current = conversations;
  starredIdsRef.current = starredIds;

  const showToast = useCallback((text: string, tone: ToastState['tone'] = 'info') => {
    const id = Date.now();
    setToast({ id, text, tone });
    window.setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 3400);
  }, []);

  // Responsive split-pane listener (PRD: >=1100px split-pane, below single-pane fallback)
  useEffect(() => {
    const onResize = () => setIsSplitDesktop(window.innerWidth >= 1100);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Load saved UI preferences (rail collapsed, app lock hash, engine mode)
  useEffect(() => {
    loadPref<boolean>('rail_collapsed').then((v) => {
      if (typeof v === 'boolean') setRailCollapsed(v);
    });
    loadPref<string>('app_lock_hash').then((h) => {
      if (h) {
        setAppLockHash(h);
        setIsLocked(true);
      }
    });
    loadPref<string>('engine_mode').then((m) => {
      if (m === 'stream' || m === 'builtin') setEngineMode(m);
    });
    loadPref<unknown>('global_wallpaper').then((w) => {
      if (w) setGlobalWallpaper(sanitizeWallpaperConfig(w));
    });
    loadPref<Record<string, unknown>>('chat_wallpapers').then((map) => {
      if (map && typeof map === 'object') {
        const sanitized: Record<string, WallpaperConfig> = {};
        for (const [cid, val] of Object.entries(map)) {
          sanitized[cid] = sanitizeWallpaperConfig(val);
        }
        setChatWallpapers(sanitized);
      }
    });
    loadPref<number>('tray_muted_until').then((val) => {
      if (typeof val === 'number') {
        if (val === -1 || val > Date.now()) {
          setMutedUntil(val);
        } else {
          void savePref('tray_muted_until', 0);
        }
      }
    });
  }, []);

  // Auto-expire timed tray mute + keyboard shortcut Ctrl/Cmd + Shift + M
  useEffect(() => {
    if (mutedUntil <= 0) return;
    const remaining = mutedUntil - Date.now();
    if (remaining <= 0) {
      setMutedUntil(0);
      void savePref('tray_muted_until', 0);
      return;
    }
    const tickTimer = window.setInterval(() => setMuteTick((x) => x + 1), 30_000);
    const expireTimer = window.setTimeout(() => {
      setMutedUntil(0);
      void savePref('tray_muted_until', 0);
    }, Math.min(remaining, 2_147_483_647));
    return () => {
      window.clearInterval(tickTimer);
      window.clearTimeout(expireTimer);
    };
  }, [mutedUntil]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        if (window.innerWidth >= 768) {
          e.preventDefault();
          setMinimizedToTray((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Fetch Stream SDK session token when signed in
  useEffect(() => {
    if (!token || !currentUser?.id) {
      setStreamSession(null);
      setStreamViewOpen(false);
      return;
    }
    let cancelled = false;
    fetchStreamToken()
      .then((res) => {
        if (!cancelled) setStreamSession(res);
      })
      .catch(() => {
        if (!cancelled) setStreamSession({ configured: false });
      });
    return () => {
      cancelled = true;
    };
  }, [token, currentUser?.id]);

  // Subtle synthesized incoming call ringtone + gentle mobile vibration
  useEffect(() => {
    if (activeCall?.direction !== 'incoming' || isGloballyMuted) return;
    let closed = false;
    let ctx: AudioContext | null = null;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        ctx = new AudioCtx();
      }
    } catch {
      ctx = null;
    }

    const playChime = () => {
      if (closed) return;
      try {
        navigator.vibrate?.([220, 120, 220]);
      } catch {
        // ignore vibration restriction
      }
      if (!ctx) return;
      try {
        if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(659.25, now + 0.16);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.08, now + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.48);
      } catch {
        // ignore autoplay restrictions
      }
    };

    playChime();
    const timer = window.setInterval(playChime, 2600);
    return () => {
      closed = true;
      window.clearInterval(timer);
      try {
        navigator.vibrate?.(0);
      } catch {
        // ignore
      }
      if (ctx) void ctx.close().catch(() => {});
    };
  }, [activeCall?.direction, activeCall?.call.id, isGloballyMuted]);

  const toggleRail = () => {
    setRailCollapsed((prev) => {
      const next = !prev;
      savePref('rail_collapsed', next);
      return next;
    });
  };

  // Compute delivery status for a message based on conversation read states
  const computeDeliveryStatus = useCallback(
    (
      msg: ServerMessage,
      conv: ConversationSummary | undefined,
      myId: string
    ): LocalMessage['deliveryStatus'] => {
      if (msg.senderId !== myId) return 'read';
      if (!conv) return 'sent';
      const others = conv.readStates.filter((rs) => rs.userId !== myId);
      if (others.some((rs) => rs.lastReadSeq >= msg.serverSeq)) return 'read';
      if (others.some((rs) => rs.lastDeliveredSeq >= msg.serverSeq)) return 'delivered';
      return 'sent';
    },
    []
  );

  const decryptServerMessage = useCallback(
    async (
      msg: ServerMessage,
      conv: ConversationSummary | undefined,
      myId: string,
      starred: Set<string>
    ): Promise<LocalMessage> => {
      let plaintext = '';
      if (msg.deletedForEveryoneAt) {
        plaintext = '';
      } else if (msg.isPlaintextSystem || msg.type === 'system') {
        plaintext = msg.ciphertext;
      } else {
        plaintext = await decryptEnvelope(msg.ciphertext, myId, privateKeyRef.current);
      }
      return {
        ...msg,
        plaintext,
        deliveryStatus: computeDeliveryStatus(msg, conv, myId),
        starred: starred.has(msg.id),
      };
    },
    [computeDeliveryStatus]
  );

  const sendWs = useCallback((payload: unknown): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  // Initialize P2P DataChannel manager for direct up-to-2 GB file transfers
  useEffect(() => {
    const mgr = new P2PFileTransferManager(
      (payload) => {
        sendWs(payload);
      },
      {
        onProgress: (transferId, bytes, speedBytesPerSec) => {
          setP2pTransfers((prev) =>
            prev.map((tr) =>
              tr.id === transferId
                ? { ...tr, status: 'transferring', transferredBytes: bytes, speedBytesPerSec }
                : tr
            )
          );
        },
        onComplete: (transferId, downloadUrl) => {
          setP2pTransfers((prev) =>
            prev.map((tr) =>
              tr.id === transferId
                ? {
                    ...tr,
                    status: 'completed',
                    transferredBytes: tr.sizeBytes,
                    downloadUrl: downloadUrl ?? tr.downloadUrl,
                  }
                : tr
            )
          );
          showToast(t('transferComplete'), 'success');
        },
        onError: (transferId, message) => {
          setP2pTransfers((prev) =>
            prev.map((tr) => (tr.id === transferId ? { ...tr, status: 'failed' } : tr))
          );
          showToast(message, 'error');
        },
      }
    );
    p2pManagerRef.current = mgr;
    return () => {
      mgr.disposeAll();
      p2pManagerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendWs, showToast]);

  const runInitialSync = useCallback(
    async (userId: string) => {
      const data = await apiFetch<InitialSyncPayload>('/api/sync/initial');
      setCurrentUser(data.user);
      setDevices(data.devices);
      setContacts(data.contacts);
      setBlockedUserIds(data.blockedUserIds);
      setConversations(data.conversations);
      setCalls(data.calls);
      setUpdates(data.updates);
      setBackups(data.backups);

      const starSet = new Set(data.starredMessageIds);
      setStarredIds(starSet);

      const decryptedMap: Record<string, LocalMessage[]> = {};
      const allToCache: LocalMessage[] = [];
      for (const conv of data.conversations) {
        const rawList = data.messagesByConversation[conv.id] ?? [];
        const decList: LocalMessage[] = [];
        for (const rm of rawList) {
          const lm = await decryptServerMessage(rm, conv, userId, starSet);
          decList.push(lm);
          allToCache.push(lm);
        }
        decryptedMap[conv.id] = decList;
        if (conv.lastSeq > 0) saveSyncCursor(conv.id, conv.lastSeq);
      }
      setMessagesByConv(decryptedMap);
      if (allToCache.length > 0) saveCachedMessages(allToCache);

      if (!activeConvIdRef.current && data.conversations.length > 0 && window.innerWidth >= 1100) {
        setActiveConvId(data.conversations[0].id);
      }
    },
    [decryptServerMessage]
  );

  // Connect WebSocket with first-frame auth and auto-reconnect backoff
  useEffect(() => {
    if (!token || !currentUser?.id) return;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'auth', token }));
      };

      ws.onmessage = async (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }
        const type = String(msg.type ?? '');
        const me = currentUserRef.current;
        if (!me) return;

        switch (type) {
          case 'auth:ok': {
            reconnectAttemptRef.current = 0;
            setWsConnected(true);
            const onlineIds = new Set<string>((msg.onlineUserIds as string[]) ?? []);
            setContacts((prev) =>
              prev.map((c) => ({ ...c, isOnline: onlineIds.has(c.id) }))
            );
            setConversations((prev) =>
              prev.map((conv) => ({
                ...conv,
                participants: conv.participants.map((p) => ({
                  ...p,
                  user: { ...p.user, isOnline: onlineIds.has(p.userId) },
                })),
              }))
            );
            break;
          }

          case 'session:revoked': {
            showToast('This device session was signed out remotely.', 'error');
            handleForceReset();
            break;
          }

          case 'presence:update': {
            const uid = String(msg.userId);
            const isOnline = Boolean(msg.isOnline);
            const lastSeenAt = msg.lastSeenAt ? Number(msg.lastSeenAt) : null;
            setContacts((prev) =>
              prev.map((c) => (c.id === uid ? { ...c, isOnline, lastSeenAt } : c))
            );
            setConversations((prev) =>
              prev.map((conv) => ({
                ...conv,
                participants: conv.participants.map((p) =>
                  p.userId === uid ? { ...p, user: { ...p.user, isOnline, lastSeenAt } } : p
                ),
              }))
            );
            break;
          }

          case 'typing:update': {
            const cid = String(msg.conversationId);
            const uid = String(msg.userId);
            const isTyping = Boolean(msg.isTyping);
            setTypingByConv((prev) => {
              const set = new Set(prev[cid] ?? []);
              if (isTyping) set.add(uid);
              else set.delete(uid);
              return { ...prev, [cid]: Array.from(set) };
            });
            break;
          }

          case 'message:ack':
          case 'message:new': {
            const raw = msg.message as ServerMessage;
            const clientId = String(msg.clientId ?? raw.clientId);
            const conv = conversationsRef.current.find((c) => c.id === raw.conversationId);
            const dec = await decryptServerMessage(raw, conv, me.id, starredIdsRef.current);

            setMessagesByConv((prev) => {
              const list = [...(prev[raw.conversationId] ?? [])];
              const existingIdx = list.findIndex(
                (m) => m.id === raw.id || m.clientId === clientId
              );
              if (existingIdx >= 0) {
                list[existingIdx] = dec;
              } else {
                list.push(dec);
              }
              list.sort((a, b) => a.serverSeq - b.serverSeq);
              return { ...prev, [raw.conversationId]: list };
            });

            if (type === 'message:ack') {
              removeOutboxItem(clientId);
            }
            saveCachedMessages([dec]);
            saveSyncCursor(raw.conversationId, raw.serverSeq);

            // Update conversation summary & unread counter
            setConversations((prev) => {
              const exists = prev.some((c) => c.id === raw.conversationId);
              if (!exists) {
                runInitialSync(me.id);
                return prev;
              }
              return sortConversations(
                prev.map((c) => {
                  if (c.id !== raw.conversationId) return c;
                  const isActive = activeConvIdRef.current === c.id && !minimizedToTrayRef.current;
                  const isIncoming = raw.senderId !== me.id;
                  return {
                    ...c,
                    lastSeq: Math.max(c.lastSeq, raw.serverSeq),
                    updatedAt: Math.max(c.updatedAt, raw.createdAt),
                    lastMessage: raw,
                    unreadCount:
                      isIncoming && !isActive && type === 'message:new'
                        ? c.unreadCount + 1
                        : isActive
                          ? 0
                          : c.unreadCount,
                  };
                })
              );
            });

            // Acknowledge delivery/read & trigger soft message chime if unmuted
            if (raw.senderId !== me.id && type === 'message:new') {
              const convMuted =
                conv?.mutedUntil !== null &&
                conv?.mutedUntil !== undefined &&
                (conv.mutedUntil === -1 || conv.mutedUntil > Date.now());
              const shouldChime =
                !isMutedRef.current &&
                !convMuted &&
                (activeConvIdRef.current !== raw.conversationId ||
                  minimizedToTrayRef.current ||
                  document.hidden);
              if (shouldChime) {
                playIncomingMessageChime();
              }

              if (activeConvIdRef.current === raw.conversationId && !minimizedToTrayRef.current) {
                sendWs({
                  type: 'receipt:read',
                  conversationId: raw.conversationId,
                  seq: raw.serverSeq,
                });
              } else {
                sendWs({
                  type: 'receipt:delivered',
                  conversationId: raw.conversationId,
                  seq: raw.serverSeq,
                });
              }
            }
            break;
          }

          case 'message:updated': {
            const raw = msg.message as ServerMessage;
            const conv = conversationsRef.current.find((c) => c.id === raw.conversationId);
            const dec = await decryptServerMessage(raw, conv, me.id, starredIdsRef.current);
            setMessagesByConv((prev) => ({
              ...prev,
              [raw.conversationId]: (prev[raw.conversationId] ?? []).map((m) =>
                m.id === raw.id ? dec : m
              ),
            }));
            break;
          }

          case 'message:error': {
            const cid = String(msg.conversationId);
            const clientId = String(msg.clientId);
            const errText = String(msg.error ?? 'Failed to send');
            setMessagesByConv((prev) => ({
              ...prev,
              [cid]: (prev[cid] ?? []).map((m) =>
                m.clientId === clientId
                  ? { ...m, deliveryStatus: 'failed', errorMessage: errText }
                  : m
              ),
            }));
            showToast(errText, 'error');
            break;
          }

          case 'messages:expired': {
            const expired = new Set<string>((msg.messageIds as string[]) ?? []);
            if (expired.size === 0) break;
            setMessagesByConv((prev) => {
              const next: Record<string, LocalMessage[]> = {};
              for (const [cid, list] of Object.entries(prev)) {
                next[cid] = list.filter((m) => !expired.has(m.id));
              }
              return next;
            });
            break;
          }

          case 'reaction:updated': {
            const cid = String(msg.conversationId);
            const mid = String(msg.messageId);
            const reactions = msg.reactions as ReactionRecord[];
            setMessagesByConv((prev) => ({
              ...prev,
              [cid]: (prev[cid] ?? []).map((m) =>
                m.id === mid ? { ...m, reactions } : m
              ),
            }));
            break;
          }

          case 'receipt:update': {
            const cid = String(msg.conversationId);
            const uid = String(msg.userId);
            const deliv = Number(msg.lastDeliveredSeq ?? 0);
            const read = msg.lastReadSeq !== undefined ? Number(msg.lastReadSeq) : undefined;
            setConversations((prev) =>
              prev.map((c) => {
                if (c.id !== cid) return c;
                const nextStates = [...c.readStates];
                const idx = nextStates.findIndex((rs) => rs.userId === uid);
                if (idx >= 0) {
                  nextStates[idx] = {
                    ...nextStates[idx],
                    lastDeliveredSeq: Math.max(nextStates[idx].lastDeliveredSeq, deliv),
                    lastReadSeq:
                      read !== undefined
                        ? Math.max(nextStates[idx].lastReadSeq, read)
                        : nextStates[idx].lastReadSeq,
                    updatedAt: Number(msg.updatedAt ?? Date.now()),
                  };
                } else {
                  nextStates.push({
                    conversationId: cid,
                    userId: uid,
                    lastDeliveredSeq: deliv,
                    lastReadSeq: read ?? 0,
                    updatedAt: Number(msg.updatedAt ?? Date.now()),
                  });
                }
                return {
                  ...c,
                  unreadCount: uid === me.id && read !== undefined ? 0 : c.unreadCount,
                  readStates: nextStates,
                };
              })
            );
            setMessagesByConv((prev) => {
              const list = prev[cid];
              if (!list || uid === me.id) return prev;
              return {
                ...prev,
                [cid]: list.map((m) => {
                  if (m.senderId !== me.id) return m;
                  if (read !== undefined && read >= m.serverSeq) {
                    return { ...m, deliveryStatus: 'read' };
                  }
                  if (deliv >= m.serverSeq && m.deliveryStatus === 'sent') {
                    return { ...m, deliveryStatus: 'delivered' };
                  }
                  return m;
                }),
              };
            });
            break;
          }

          case 'conversation:updated': {
            const conv = msg.conversation as ConversationSummary;
            setConversations((prev) => {
              const exists = prev.some((c) => c.id === conv.id);
              const next = exists
                ? prev.map((c) => (c.id === conv.id ? conv : c))
                : [conv, ...prev];
              return sortConversations(next);
            });
            break;
          }

          case 'conversation:pinned': {
            const cid = String(msg.conversationId);
            const pinnedAt = msg.pinnedAt ? Number(msg.pinnedAt) : null;
            setConversations((prev) =>
              sortConversations(
                prev.map((c) => (c.id === cid ? { ...c, pinnedAt } : c))
              )
            );
            break;
          }

          case 'conversation:archived': {
            const cid = String(msg.conversationId);
            const archivedAt = msg.archivedAt ? Number(msg.archivedAt) : null;
            setConversations((prev) =>
              prev.map((c) => (c.id === cid ? { ...c, archivedAt } : c))
            );
            break;
          }

          case 'conversation:removed': {
            const cid = String(msg.conversationId);
            setConversations((prev) => prev.filter((c) => c.id !== cid));
            if (activeConvIdRef.current === cid) setActiveConvId(null);
            break;
          }

          // ─── Direct P2P 2 GB File Transfer Signaling ───
          case 'file:offer': {
            const transferId = String(msg.transferId);
            const conversationId = String(msg.conversationId);
            const peerId = String(msg.fromUserId);
            const fileName = String(msg.fileName ?? 'file');
            const mimeType = String(msg.mimeType ?? 'application/octet-stream');
            const sizeBytes = Number(msg.sizeBytes ?? 0);
            const peerConv = conversationsRef.current.find((c) => c.id === conversationId);
            const peerName =
              peerConv?.participants.find((p) => p.userId === peerId)?.user.displayName ?? 'Contact';
            setP2pTransfers((prev) => [
              ...prev.filter((tr) => tr.id !== transferId),
              {
                id: transferId,
                conversationId,
                peerId,
                peerName,
                fileName,
                mimeType,
                sizeBytes,
                transferredBytes: 0,
                speedBytesPerSec: 0,
                direction: 'incoming',
                mode: 'p2p',
                status: 'offering',
              },
            ]);
            showToast(`${t('incomingFile')}: ${fileName}`, 'info');
            break;
          }

          case 'file:accept': {
            const transferId = String(msg.transferId);
            setP2pTransfers((prev) =>
              prev.map((tr) => (tr.id === transferId ? { ...tr, status: 'transferring' } : tr))
            );
            void p2pManagerRef.current?.handleAccepted(transferId);
            break;
          }

          case 'file:reject': {
            const transferId = String(msg.transferId);
            p2pManagerRef.current?.cancel(transferId, false);
            setP2pTransfers((prev) =>
              prev.map((tr) => (tr.id === transferId ? { ...tr, status: 'rejected' } : tr))
            );
            showToast(t('transferRejected'), 'info');
            break;
          }

          case 'file:signal': {
            const transferId = String(msg.transferId);
            const signal = msg.signal as {
              sdp?: RTCSessionDescriptionInit;
              candidate?: RTCIceCandidateInit;
            };
            void p2pManagerRef.current?.handleSignal(transferId, signal);
            break;
          }

          case 'file:cancel': {
            const transferId = String(msg.transferId);
            p2pManagerRef.current?.cancel(transferId, false);
            setP2pTransfers((prev) =>
              prev.map((tr) => (tr.id === transferId ? { ...tr, status: 'canceled' } : tr))
            );
            showToast(t('transferCanceled'), 'info');
            break;
          }

          case 'file:complete': {
            const transferId = String(msg.transferId);
            setP2pTransfers((prev) =>
              prev.map((tr) =>
                tr.id === transferId
                  ? { ...tr, status: 'completed', transferredBytes: tr.sizeBytes }
                  : tr
              )
            );
            break;
          }

          case 'devices:updated': {
            apiFetch<{ devices: DeviceRecord[] }>('/api/devices')
              .then((r) => setDevices(r.devices))
              .catch(() => {});
            break;
          }

          case 'updates:changed': {
            apiFetch<{ updates: StatusUpdateRecord[] }>('/api/updates')
              .then((r) => setUpdates(r.updates))
              .catch(() => {});
            break;
          }

          case 'toast:error': {
            showToast(String(msg.error ?? 'Action failed'), 'error');
            break;
          }

          // ─── WebRTC / Stream Calling Events ───
          case 'call:created': {
            const call = msg.call as CallRecord;
            const useStream = engineModeRef.current === 'stream' && streamConfiguredRef.current;
            setCallMinimized(false);
            setActiveCall({
              call,
              direction: 'outgoing',
              existingPeerIds: [],
              startedAt: Date.now(),
              provider: useStream ? 'stream' : 'webrtc',
            });
            break;
          }

          case 'call:incoming': {
            const call = msg.call as CallRecord;
            const useStream = engineModeRef.current === 'stream' && streamConfiguredRef.current;
            setCallMinimized(false);
            setActiveCall(
              (cur) =>
                cur ?? {
                  call,
                  direction: 'incoming',
                  existingPeerIds: [],
                  startedAt: Date.now(),
                  provider: useStream ? 'stream' : 'webrtc',
                }
            );
            break;
          }

          case 'call:joined': {
            const call = msg.call as CallRecord;
            const existingPeerIds = (msg.existingPeerIds as string[]) ?? [];
            setActiveCall((cur) => ({
              call,
              direction: 'active',
              existingPeerIds,
              startedAt: cur?.call.id === call.id ? cur.startedAt : Date.now(),
              provider: cur?.provider ?? (engineModeRef.current === 'stream' && streamConfiguredRef.current ? 'stream' : 'webrtc'),
            }));
            break;
          }

          case 'call:peer_joined': {
            const call = msg.call as CallRecord;
            setActiveCall((cur) =>
              cur && cur.call.id === call.id
                ? { ...cur, call, direction: 'active' }
                : cur
            );
            break;
          }

          case 'call:peer_left': {
            const call = msg.call as CallRecord;
            setActiveCall((cur) => (cur && cur.call.id === call.id ? { ...cur, call } : cur));
            break;
          }

          case 'call:answered_elsewhere': {
            const cid = String(msg.callId);
            setActiveCall((cur) =>
              cur && cur.call.id === cid && cur.direction === 'incoming' ? null : cur
            );
            break;
          }

          case 'call:ended': {
            const cid = String(msg.callId);
            const reason = String(msg.endReason ?? 'Call ended');
            const endedCall = msg.call as CallRecord | null;
            setActiveCall((cur) => {
              if (cur && cur.call.id === cid) {
                showToast(reason, 'info');
                setCallMinimized(false);
                return null;
              }
              return cur;
            });
            setPeerMediaStates({});
            if (endedCall) {
              setCalls((prev) => [endedCall, ...prev.filter((x) => x.id !== endedCall.id)]);
            }
            break;
          }

          case 'call:signal': {
            setSignalInbox({
              callId: String(msg.callId),
              fromUserId: String(msg.fromUserId),
              signalType: String(msg.signalType),
              payload: msg.payload,
            });
            break;
          }

          case 'call:media_state': {
            const uid = String(msg.userId);
            setPeerMediaStates((prev) => ({
              ...prev,
              [uid]: {
                muted: Boolean(msg.muted),
                videoEnabled: Boolean(msg.videoEnabled),
              },
            }));
            break;
          }

          case 'call:error': {
            showToast(String(msg.error ?? 'Call failed'), 'error');
            break;
          }
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (disposed) return;
        const attempt = reconnectAttemptRef.current++;
        const delay = Math.min(10_000, 800 * Math.pow(1.6, attempt)) + Math.random() * 400;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, currentUser?.id]);

  // Mark conversation read when opened (and not minimized to tray)
  useEffect(() => {
    if (!activeConvId || !wsConnected || minimizedToTray) return;
    const conv = conversations.find((c) => c.id === activeConvId);
    if (!conv || conv.lastSeq <= 0) return;
    if (conv.unreadCount > 0) {
      sendWs({ type: 'receipt:read', conversationId: activeConvId, seq: conv.lastSeq });
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConvId ? { ...c, unreadCount: 0 } : c))
      );
    }
  }, [activeConvId, conversations, minimizedToTray, sendWs, wsConnected]);

  function handleForceReset() {
    setAuthToken(null);
    setToken(null);
    setCurrentUser(null);
    setDeviceId(null);
    setKeypair(null);
    privateKeyRef.current = null;
    setConversations([]);
    setMessagesByConv({});
    setActiveConvId(null);
    setActiveCall(null);
    setCallMinimized(false);
    setStreamSession(null);
    setStreamViewOpen(false);
    p2pManagerRef.current?.disposeAll();
    setP2pTransfers([]);
    wsRef.current?.close();
  }

  async function handleAuthenticated(res: {
    token: string;
    user: UserProfile;
    deviceId: string;
    keypair: StoredDeviceKeypair;
  }) {
    setAuthToken(res.token);
    setBooting(true);
    try {
      privateKeyRef.current = await importPrivateKey(res.keypair.privateKeyJwk);
      setKeypair(res.keypair);
      setDeviceId(res.deviceId);
      setCurrentUser(res.user);
      setToken(res.token);
      await runInitialSync(res.user.id);
      void syncUserToFirestore(res.user, res.keypair.publicKeyString).catch(() => {});
    } finally {
      setBooting(false);
    }
  }

  // Encrypt and optimistically send a message (persists in durable outbox)
  async function sendEncryptedMessage(params: {
    conversationId: string;
    type: MessageType;
    plaintext: string;
    replyToId?: string | null;
    forwardedFrom?: string | null;
    attachmentId?: string | null;
    localAttachment?: LocalMessage['attachment'];
  }) {
    if (!currentUser || !keypair) return;
    const conv = conversations.find((c) => c.id === params.conversationId);
    if (!conv) return;

    const recipients = conv.participants
      .filter((p) => p.user.publicKey)
      .map((p) => ({ userId: p.userId, publicKey: p.user.publicKey! }));

    const env = await encryptForRecipients(
      params.plaintext,
      recipients,
      currentUser.id,
      keypair.publicKeyString
    );

    const clientId = `cli_${crypto.randomUUID()}`;
    const now = Date.now();
    const tempSeq = (conv.lastSeq || 0) + 1000 + Math.floor(Math.random() * 100);

    const optimistic: LocalMessage = {
      id: clientId,
      conversationId: params.conversationId,
      serverSeq: tempSeq,
      clientId,
      senderId: currentUser.id,
      senderName: currentUser.displayName,
      type: params.type,
      ciphertext: env.ciphertext,
      iv: env.iv,
      senderPublicKey: env.senderPublicKey,
      isPlaintextSystem: false,
      replyToId: params.replyToId ?? null,
      forwardedFrom: params.forwardedFrom ?? null,
      editVersion: 0,
      editedAt: null,
      deletedForEveryoneAt: null,
      createdAt: now,
      expiresAt: conv.disappearingSeconds > 0 ? now + conv.disappearingSeconds * 1000 : null,
      attachment: params.localAttachment ?? null,
      reactions: [],
      plaintext: params.plaintext,
      deliveryStatus: 'pending',
    };

    const outboxItem: OutboxItem = {
      clientId,
      conversationId: params.conversationId,
      type: params.type,
      plaintext: params.plaintext,
      ciphertext: env.ciphertext,
      iv: env.iv,
      senderPublicKey: env.senderPublicKey,
      replyToId: params.replyToId ?? null,
      forwardedFrom: params.forwardedFrom ?? null,
      attachmentId: params.attachmentId ?? null,
      state: 'sending',
      attempts: 1,
      nextRetryAt: now,
      createdAt: now,
    };

    setMessagesByConv((prev) => ({
      ...prev,
      [params.conversationId]: [...(prev[params.conversationId] ?? []), optimistic],
    }));
    await saveOutboxItem(outboxItem);

    const sent = sendWs({
      type: 'message:send',
      conversationId: params.conversationId,
      clientId,
      msgType: params.type,
      ciphertext: env.ciphertext,
      iv: env.iv,
      senderPublicKey: env.senderPublicKey,
      replyToId: params.replyToId ?? null,
      forwardedFrom: params.forwardedFrom ?? null,
      attachmentId: params.attachmentId ?? null,
    });

    if (!sent) {
      setMessagesByConv((prev) => ({
        ...prev,
        [params.conversationId]: (prev[params.conversationId] ?? []).map((m) =>
          m.clientId === clientId
            ? { ...m, deliveryStatus: 'failed', errorMessage: 'Offline — queued to retry' }
            : m
        ),
      }));
      showToast('Queued offline. Tap retry once reconnected.', 'info');
    }
  }

  async function handleEditMessage(messageId: string, newText: string) {
    if (!activeConvId || !currentUser || !keypair) return;
    const conv = conversations.find((c) => c.id === activeConvId);
    if (!conv) return;
    const recipients = conv.participants
      .filter((p) => p.user.publicKey)
      .map((p) => ({ userId: p.userId, publicKey: p.user.publicKey! }));
    const env = await encryptForRecipients(
      newText,
      recipients,
      currentUser.id,
      keypair.publicKeyString
    );
    sendWs({
      type: 'message:edit',
      messageId,
      ciphertext: env.ciphertext,
      iv: env.iv,
      senderPublicKey: env.senderPublicKey,
    });
  }

  async function handleUploadFile(
    file: File,
    kind: 'image' | 'video' | 'document',
    stripExif: boolean
  ) {
    if (!activeConvId || !currentUser) return;

    if (file.size > MAX_CLOUD_UPLOAD_BYTES) {
      showToast(t('fileTooLarge'), 'error');
      return;
    }

    const LARGE_FILE_THRESHOLD = 20 * 1024 * 1024; // 20 MB
    const conv = conversations.find((c) => c.id === activeConvId);
    const peer =
      conv?.type === 'direct'
        ? conv.participants.find((p) => p.userId !== currentUser.id)?.user
        : undefined;

    // For large files (> 20 MB up to 2 GB): prefer direct WebRTC P2P when peer is online
    if (file.size > LARGE_FILE_THRESHOLD) {
      if (conv?.type === 'direct' && peer?.isOnline && p2pManagerRef.current && wsConnected) {
        const transferId = `p2p_${crypto.randomUUID()}`;
        setP2pTransfers((prev) => [
          ...prev,
          {
            id: transferId,
            conversationId: activeConvId,
            peerId: peer.id,
            peerName: peer.displayName,
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: file.size,
            transferredBytes: 0,
            speedBytesPerSec: 0,
            direction: 'outgoing',
            mode: 'p2p',
            status: 'offering',
          },
        ]);
        p2pManagerRef.current.startOutgoing({
          transferId,
          conversationId: activeConvId,
          peerId: peer.id,
          file,
        });
        showToast(`${t('directP2P')}: ${file.name}`, 'info');
        return;
      }

      // Memory-safe 4 MB chunked disk stream upload (up to 2 GB)
      const controller = new AbortController();
      setUploadProgress({
        fileName: file.name,
        fraction: 0.01,
        mode: 'cloud',
        cancel: () => controller.abort(),
      });
      try {
        const uploaded = await uploadFileStreamed({
          file,
          kind,
          signal: controller.signal,
          onProgress: ({ fraction, speedBytesPerSec }) =>
            setUploadProgress((cur) =>
              cur ? { ...cur, fraction, speedBytesPerSec, mode: 'cloud' } : null
            ),
        });
        setCurrentUser((u) => (u ? { ...u, quotaUsedBytes: uploaded.quotaUsedBytes } : u));
        await sendEncryptedMessage({
          conversationId: activeConvId,
          type: kind,
          plaintext: file.name,
          attachmentId: uploaded.attachment.id,
          localAttachment: {
            id: uploaded.attachment.id,
            messageId: '',
            storageKey: uploaded.attachment.storageKey,
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: uploaded.attachment.sizeBytes,
            checksum: uploaded.attachment.checksum,
            width: null,
            height: null,
            durationSec: null,
            waveform: null,
            iv: '',
            encryptedKey: '',
            thumbnailDataUrl: null,
          },
        });
        showToast(t('transferComplete'), 'success');
      } catch (err) {
        if (!controller.signal.aborted) {
          showToast(err instanceof Error ? err.message : 'Upload failed', 'error');
        }
      } finally {
        setUploadProgress(null);
      }
      return;
    }

    // Standard client-side E2EE upload (<= 20 MB, with optional EXIF strip for images)
    const controller = new AbortController();
    setUploadProgress({
      fileName: file.name,
      fraction: 0.05,
      mode: 'cloud',
      cancel: () => controller.abort(),
    });

    try {
      let plainBytes: Uint8Array;
      let width: number | undefined;
      let height: number | undefined;
      let thumbnailDataUrl: string | undefined;
      let mimeType = file.type || 'application/octet-stream';

      if (kind === 'image' && stripExif) {
        const processed = await processImageForUpload(file);
        plainBytes = processed.bytes;
        width = processed.width;
        height = processed.height;
        thumbnailDataUrl = processed.thumbnailDataUrl;
        mimeType = processed.mimeType;
      } else {
        plainBytes = new Uint8Array(await file.arrayBuffer());
      }

      const encrypted = await encryptMediaBytes(plainBytes);
      const uploaded = await uploadEncryptedMediaChunked({
        encryptedBytes: encrypted.encryptedBytes,
        fileName: file.name,
        mimeType,
        kind,
        width,
        height,
        iv: encrypted.ivBase64,
        encryptedKey: encrypted.rawKeyBase64,
        thumbnailDataUrl,
        signal: controller.signal,
        onProgress: (f) =>
          setUploadProgress((cur) => (cur ? { ...cur, fraction: f } : null)),
      });

      setCurrentUser((u) => (u ? { ...u, quotaUsedBytes: uploaded.quotaUsedBytes } : u));

      await sendEncryptedMessage({
        conversationId: activeConvId,
        type: kind,
        plaintext: file.name,
        attachmentId: uploaded.attachment.id,
        localAttachment: {
          id: uploaded.attachment.id,
          messageId: '',
          storageKey: uploaded.attachment.storageKey,
          fileName: file.name,
          mimeType,
          sizeBytes: uploaded.attachment.sizeBytes,
          checksum: uploaded.attachment.checksum,
          width: width ?? null,
          height: height ?? null,
          durationSec: null,
          waveform: null,
          iv: encrypted.ivBase64,
          encryptedKey: encrypted.rawKeyBase64,
          thumbnailDataUrl: thumbnailDataUrl ?? null,
        },
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        showToast(err instanceof Error ? err.message : 'Upload failed', 'error');
      }
    } finally {
      setUploadProgress(null);
    }
  }

  async function handleSendVoice(res: {
    bytes: Uint8Array;
    mimeType: string;
    durationSec: number;
    waveform: number[];
  }) {
    if (!activeConvId) return;
    setUploadProgress({ fileName: 'Voice note', fraction: 0.2, cancel: () => {} });
    try {
      const encrypted = await encryptMediaBytes(res.bytes);
      const voiceExt = res.mimeType.includes('wav')
        ? 'wav'
        : res.mimeType.includes('mp4')
          ? 'm4a'
          : res.mimeType.includes('ogg')
            ? 'ogg'
            : 'webm';
      const fileName = `voice-${Date.now()}.${voiceExt}`;
      const uploaded = await uploadEncryptedMediaChunked({
        encryptedBytes: encrypted.encryptedBytes,
        fileName,
        mimeType: res.mimeType,
        kind: 'voice',
        durationSec: res.durationSec,
        waveform: res.waveform,
        iv: encrypted.ivBase64,
        encryptedKey: encrypted.rawKeyBase64,
        onProgress: (f) => setUploadProgress((cur) => (cur ? { ...cur, fraction: f } : null)),
      });
      setCurrentUser((u) => (u ? { ...u, quotaUsedBytes: uploaded.quotaUsedBytes } : u));
      await sendEncryptedMessage({
        conversationId: activeConvId,
        type: 'voice',
        plaintext: 'Voice note',
        attachmentId: uploaded.attachment.id,
        localAttachment: {
          id: uploaded.attachment.id,
          messageId: '',
          storageKey: uploaded.attachment.storageKey,
          fileName,
          mimeType: res.mimeType,
          sizeBytes: uploaded.attachment.sizeBytes,
          checksum: uploaded.attachment.checksum,
          width: null,
          height: null,
          durationSec: res.durationSec,
          waveform: res.waveform,
          iv: encrypted.ivBase64,
          encryptedKey: encrypted.rawKeyBase64,
          thumbnailDataUrl: null,
        },
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Voice upload failed', 'error');
    } finally {
      setUploadProgress(null);
    }
  }

  // Backup helpers
  function buildBackupPayload(): string {
    return JSON.stringify({
      version: 1,
      exportedAt: Date.now(),
      userId: currentUser?.id,
      conversations: conversations.map((c) => ({ id: c.id, title: c.title, type: c.type })),
      messages: messagesByConv,
    });
  }

  async function applyRestoredPayload(rawJson: string) {
    const parsed = JSON.parse(rawJson) as {
      messages?: Record<string, LocalMessage[]>;
    };
    if (!parsed.messages) throw new Error('Invalid backup format');
    setMessagesByConv((prev) => {
      const next = { ...prev };
      for (const [cid, list] of Object.entries(parsed.messages!)) {
        const merged = new Map<string, LocalMessage>();
        for (const m of prev[cid] ?? []) merged.set(m.id, m);
        for (const m of list) merged.set(m.id, m);
        next[cid] = Array.from(merged.values()).sort((a, b) => a.serverSeq - b.serverSeq);
      }
      return next;
    });
  }

  // Filtered conversations list (pinned first, archived isolated)
  const filteredConversations = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    const list = conversations.filter((c) => {
      const isArchived = Boolean(c.archivedAt);
      if (chatFilter === 'archived') {
        if (!isArchived) return false;
      } else if (isArchived) {
        return false;
      }
      if (chatFilter === 'unread' && c.unreadCount === 0) return false;
      if (chatFilter === 'groups' && c.type !== 'group') return false;
      if (chatFilter === 'starred') {
        const hasStar = (messagesByConv[c.id] ?? []).some((m) => m.starred);
        if (!hasStar) return false;
      }
      if (q) {
        return c.title.toLowerCase().includes(q);
      }
      return true;
    });
    return sortConversations(list);
  }, [chatFilter, chatSearch, conversations, messagesByConv]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? null,
    [activeConvId, conversations]
  );

  const streamMemberIds = useMemo(
    () => (activeConversation ? activeConversation.participants.map((p) => p.userId) : []),
    [activeConversation]
  );

  const totalUnread = useMemo(
    () => conversations.filter((c) => !c.archivedAt).reduce((sum, c) => sum + c.unreadCount, 0),
    [conversations]
  );

  const unreadConversations = useMemo(
    () => conversations.filter((c) => !c.archivedAt && c.unreadCount > 0),
    [conversations]
  );

  useEffect(() => {
    syncDocumentAndAppBadge(totalUnread, isGloballyMuted);
  }, [totalUnread, isGloballyMuted]);

  const handleSetMutedUntil = useCallback(
    (next: number) => {
      setMutedUntil(next);
      void savePref('tray_muted_until', next);
      showToast(isGlobalMuted(next) ? t('notificationsMuted') : t('notificationsActive'), 'info');
    },
    [showToast, t]
  );

  const handleMarkAllRead = useCallback(async () => {
    const targets = conversations.filter((c) => !c.archivedAt && c.unreadCount > 0);
    if (targets.length === 0) return;
    setConversations((prev) =>
      prev.map((c) => (!c.archivedAt && c.unreadCount > 0 ? { ...c, unreadCount: 0 } : c))
    );
    await Promise.all(
      targets.map((c) =>
        apiFetch(`/api/conversations/${encodeURIComponent(c.id)}/mark-read`, {
          method: 'POST',
        }).catch(() => null)
      )
    );
  }, [conversations]);

  const archivedCount = useMemo(
    () => conversations.filter((c) => Boolean(c.archivedAt)).length,
    [conversations]
  );

  // Unlock app lock screen
  async function handleUnlock(e: FormEvent) {
    e.preventDefault();
    if (!appLockHash) return;
    const h = await hashPasscode(unlockInput);
    if (h === appLockHash) {
      setIsLocked(false);
      setUnlockInput('');
    } else {
      showToast('Incorrect passcode', 'error');
    }
  }

  if (isLocked && appLockHash) {
    return (
      <div className="flex min-h-full items-center justify-center bg-black px-4 text-white">
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-xs space-y-4 rounded-2xl border border-white/[0.1] bg-[#0d0d11] p-6 text-center"
        >
          <Lock className="mx-auto h-7 w-7 text-[#4f8ef7]" />
          <h1 className="text-base font-semibold">NOVA is locked</h1>
          <input
            type="password"
            autoFocus
            value={unlockInput}
            onChange={(e) => setUnlockInput(e.target.value)}
            placeholder="Enter passcode"
            className="w-full rounded-xl border border-white/[0.1] bg-[#141418] px-3.5 py-2.5 text-center text-sm text-white focus:border-[#4f8ef7] focus:outline-none"
          />
          <button
            type="submit"
            className="w-full rounded-xl bg-[#4f8ef7] py-2.5 text-sm font-semibold text-black hover:bg-[#659cf8]"
          >
            Unlock
          </button>
        </form>
      </div>
    );
  }

  if (!token || !currentUser) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  if (booting) {
    return (
      <div className="flex min-h-full items-center justify-center bg-black text-sm text-[#9ca3af]">
        Decrypting workspace…
      </div>
    );
  }

  const navItems: Array<{ key: NavTab; label: string; icon: typeof MessageSquare; badge?: number }> = [
    { key: 'chats', label: t('chats'), icon: MessageSquare, badge: totalUnread },
    { key: 'updates', label: t('updates'), icon: CircleDashed },
    { key: 'calls', label: t('calls'), icon: Phone },
    { key: 'settings', label: t('settings'), icon: Settings },
  ];

  const showMobileThread = !isSplitDesktop && activeTab === 'chats' && activeConversation !== null;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-black text-[#f5f5f7] md:flex-row">
      {/* Desktop / Tablet Collapsible Navigation Rail */}
      <aside
        className={`shrink-0 flex-col justify-between border-r border-white/[0.08] bg-[#09090b] py-3 transition-all duration-200 ${
          minimizedToTray ? 'hidden' : 'hidden md:flex'
        } ${railCollapsed ? 'w-16 items-center px-2' : 'w-52 px-3'}`}
      >
        <div className="space-y-4">
          {/* Brand row */}
          <div className={`flex items-center ${railCollapsed ? 'justify-center' : 'justify-between px-1.5'}`}>
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#4f8ef7] text-black">
                <svg viewBox="0 0 24 24" className="h-4.5 w-4.5 fill-current" aria-hidden="true">
                  <path d="M12 2L3 7v10l9 5 9-5V7l-9-5zm0 2.3L18.7 8 12 11.7 5.3 8 12 4.3zm-7 5.3l6 3.3v6.5l-6-3.3V9.6zm14 6.5l-6 3.3v-6.5l6-3.3v6.5z" />
                </svg>
              </div>
              {!railCollapsed && (
                <span className="font-display text-base font-bold tracking-tight text-white">
                  NOVA
                </span>
              )}
            </div>
            {!railCollapsed && (
              <button
                type="button"
                onClick={toggleRail}
                aria-label="Collapse sidebar"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/[0.08] hover:text-white"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )}
          </div>

          {railCollapsed && (
            <button
              type="button"
              onClick={toggleRail}
              aria-label="Expand sidebar"
              className="mx-auto flex h-8 w-8 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/[0.08] hover:text-white"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}

          {/* Nav items */}
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  title={railCollapsed ? item.label : undefined}
                  className={`relative flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-sm font-medium transition-colors ${
                    railCollapsed ? 'justify-center' : ''
                  } ${
                    active
                      ? 'bg-[#4f8ef7]/14 text-white'
                      : 'text-[#9ca3af] hover:bg-white/[0.05] hover:text-white'
                  }`}
                >
                  <Icon className={`h-5 w-5 shrink-0 ${active ? 'text-[#4f8ef7]' : ''}`} />
                  {!railCollapsed && <span className="truncate">{item.label}</span>}
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#4f8ef7] px-1.5 text-[10px] font-semibold tabular-nums text-black ${
                        railCollapsed ? 'absolute top-1 right-1 h-4 min-w-[16px] px-1' : 'ml-auto'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* System Tray + User footer + Install App trigger */}
        <div className="space-y-2">
          {!minimizedToTray && (
            <SystemTrayControl
              currentUser={currentUser}
              wsConnected={wsConnected}
              totalUnread={totalUnread}
              unreadConversations={unreadConversations}
              mutedUntil={mutedUntil}
              isMuted={isGloballyMuted}
              minimizedToTray={false}
              collapsed={railCollapsed}
              onSetMutedUntil={handleSetMutedUntil}
              onMinimizeToTray={() => setMinimizedToTray(true)}
              onRestoreWindow={() => setMinimizedToTray(false)}
              onOpenConversation={(cid) => {
                setMinimizedToTray(false);
                setActiveTab('chats');
                setActiveConvId(cid);
              }}
              onMarkAllRead={handleMarkAllRead}
            />
          )}
          <InstallAppButton
            collapsed={railCollapsed}
            onOpenGuide={() => setInstallOpen(true)}
            className="w-full"
          />
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`flex w-full items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors hover:bg-white/[0.05] ${
              railCollapsed ? 'justify-center' : ''
            }`}
          >
            <Avatar
              name={currentUser.displayName}
              color={currentUser.avatarColor}
              size="sm"
              isOnline={wsConnected}
              showPresence
            />
            {!railCollapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-white">{currentUser.displayName}</p>
                <p className="truncate text-[11px] text-[#6b7280]">
                  {wsConnected ? t('connected') : t('reconnecting')}
                </p>
              </div>
            )}
          </button>
        </div>
      </aside>

      {/* Minimized-to-Tray Desktop Backdrop + Bottom-Right System Tray Dock */}
      {minimizedToTray && (
        <SystemTrayControl
          currentUser={currentUser}
          wsConnected={wsConnected}
          totalUnread={totalUnread}
          unreadConversations={unreadConversations}
          mutedUntil={mutedUntil}
          isMuted={isGloballyMuted}
          minimizedToTray
          onSetMutedUntil={handleSetMutedUntil}
          onMinimizeToTray={() => setMinimizedToTray(true)}
          onRestoreWindow={() => setMinimizedToTray(false)}
          onOpenConversation={(cid) => {
            setMinimizedToTray(false);
            setActiveTab('chats');
            setActiveConvId(cid);
          }}
          onMarkAllRead={handleMarkAllRead}
        />
      )}

      {/* Main Content Region */}
      <div
        className={`relative min-h-0 flex-1 flex-col overflow-hidden ${
          minimizedToTray ? 'flex md:hidden' : 'flex'
        }`}
      >
        {/* Reconnect Banner */}
        {!wsConnected && (
          <div className="flex shrink-0 items-center justify-center gap-2 border-b border-[#f59e0b]/25 bg-[#f59e0b]/10 px-4 py-1.5 text-xs text-[#fde68a]">
            <WifiOff className="h-3.5 w-3.5" />
            <span>{t('connectionInterrupted')}</span>
          </div>
        )}

        {/* Active Tab Workspace */}
        <div className={`flex min-h-0 flex-1 overflow-hidden ${showMobileThread ? '' : 'pb-16 md:pb-0'}`}>
          {activeTab === 'chats' && (
            <>
              {/* Conversation list pane (always visible on split desktop >=1100px; single-pane fallback below) */}
              {(isSplitDesktop || !activeConversation) && (
                <section
                  className={`flex h-full shrink-0 flex-col border-r border-white/[0.08] bg-[#09090b] ${
                    isSplitDesktop ? 'w-[340px]' : 'w-full'
                  }`}
                >
                  <header className="flex h-16 shrink-0 items-center justify-between gap-2 px-4">
                    <h1 className="text-lg font-semibold text-white">{t('chats')}</h1>
                    <div className="flex items-center gap-1.5">
                      <InstallAppButton
                        onOpenGuide={() => setInstallOpen(true)}
                        className="h-9 px-2.5 md:hidden"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setSearchScopeConvId(null);
                          setSearchOpen(true);
                        }}
                        aria-label="Global search"
                        title="Search encrypted history"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9ca3af] transition-colors hover:bg-white/[0.08] hover:text-white"
                      >
                        <Search className="h-4.5 w-4.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewChatOpen(true)}
                        aria-label="New chat"
                        title="New chat or group"
                        className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#4f8ef7] text-black transition-colors hover:bg-[#659cf8]"
                      >
                        <Plus className="h-4.5 w-4.5" />
                      </button>
                    </div>
                  </header>

                  {/* Search & Filter Controls */}
                  <div className="space-y-2.5 px-4 pb-3">
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#6b7280]" />
                      <input
                        type="text"
                        value={chatSearch}
                        onChange={(e) => setChatSearch(e.target.value)}
                        placeholder={t('searchChats')}
                        className="w-full rounded-xl border border-white/[0.08] bg-[#121216] py-2 pr-3 pl-9 text-xs text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-white/[0.03] p-1">
                      {(['all', 'unread', 'groups', 'starred', 'archived'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setChatFilter(f)}
                          className={`flex-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                            chatFilter === f
                              ? 'bg-[#1a1a22] text-white'
                              : 'text-[#9ca3af] hover:text-white'
                          }`}
                        >
                          {t(f)}
                          {f === 'archived' && archivedCount > 0 ? ` (${archivedCount})` : ''}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Conversation rows */}
                  <div className="flex-1 overflow-y-auto px-2 pb-3">
                    {filteredConversations.length === 0 ? (
                      <div className="flex h-64 flex-col items-center justify-center px-6 text-center">
                        <MessageSquare className="h-7 w-7 text-[#6b7280]" />
                        <p className="mt-3 text-sm font-medium text-white">
                          {chatFilter === 'archived' ? t('noArchived') : t('noConversations')}
                        </p>
                        <p className="mt-1 text-xs text-[#9ca3af]">
                          {chatFilter === 'archived'
                            ? ''
                            : t('noConversationsDesc')}
                        </p>
                        {chatFilter !== 'archived' && (
                          <button
                            type="button"
                            onClick={() => setNewChatOpen(true)}
                            className="mt-4 rounded-xl bg-[#4f8ef7] px-4 py-2 text-xs font-semibold text-black hover:bg-[#659cf8]"
                          >
                            {t('newConversation')}
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        {filteredConversations.map((conv) => {
                          const isSelected = activeConvId === conv.id;
                          const peer =
                            conv.type === 'direct'
                              ? conv.participants.find((p) => p.userId !== currentUser.id)?.user
                              : undefined;
                          const msgs = messagesByConv[conv.id] ?? [];
                          const lastLocal = msgs[msgs.length - 1];
                          const isTyping = (typingByConv[conv.id] ?? []).some(
                            (uid) => uid !== currentUser.id
                          );
                          const isMuted = Boolean(conv.mutedUntil && conv.mutedUntil > Date.now());
                          const previewText = isTyping
                            ? 'Typing…'
                            : lastLocal?.deletedForEveryoneAt
                              ? 'Message deleted'
                              : lastLocal?.plaintext ||
                                (lastLocal?.type === 'voice'
                                  ? 'Voice note'
                                  : lastLocal?.type === 'image'
                                    ? 'Photo'
                                    : lastLocal?.type === 'video'
                                      ? 'Video'
                                      : lastLocal?.type === 'document'
                                        ? lastLocal.attachment?.fileName ?? 'Document'
                                        : 'Encrypted conversation');

                          return (
                            <div
                              key={conv.id}
                              className={`group relative flex w-full items-center gap-3 rounded-xl px-3 py-3 transition-colors ${
                                isSelected ? 'bg-[#1a1a22]' : 'hover:bg-white/[0.04]'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setStreamViewOpen(false);
                                  setActiveConvId(conv.id);
                                }}
                                className="flex min-w-0 flex-1 items-center gap-3 text-left"
                              >
                                <Avatar
                                  name={conv.title}
                                  color={conv.avatarColor}
                                  size="md"
                                  isGroup={conv.type === 'group'}
                                  isOnline={Boolean(peer?.isOnline)}
                                  showPresence={conv.type === 'direct' && !conv.isBlocked}
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate text-[14px] font-medium text-white">
                                      {conv.title}
                                    </span>
                                    <span className="shrink-0 text-[11px] tabular-nums text-[#6b7280]">
                                      {formatConversationTimestamp(
                                        lastLocal?.createdAt ?? conv.updatedAt
                                      )}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 flex items-center justify-between gap-2">
                                    <span
                                      className={`truncate text-xs ${
                                        isTyping ? 'text-[#4f8ef7]' : 'text-[#9ca3af]'
                                      }`}
                                    >
                                      {previewText}
                                    </span>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      {conv.pinnedAt && (
                                        <Pin className="h-3 w-3 text-[#4f8ef7]" aria-label={t('pinned')} />
                                      )}
                                      {isMuted && <BellOff className="h-3.5 w-3.5 text-[#6b7280]" />}
                                      {conv.unreadCount > 0 && (
                                        <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#4f8ef7] px-1.5 text-[10px] font-semibold tabular-nums text-black">
                                          {conv.unreadCount}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </button>

                              {/* Subtle hover quick actions (pin, archive, mark unread/read) */}
                              <div className="hidden shrink-0 items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[#0e0e13]/95 p-0.5 group-hover:flex">
                                <button
                                  type="button"
                                  title={conv.pinnedAt ? t('unpinChat') : t('pinChat')}
                                  aria-label={conv.pinnedAt ? t('unpinChat') : t('pinChat')}
                                  onClick={async () => {
                                    const nextPin = !conv.pinnedAt;
                                    try {
                                      const res = await apiFetch<{ pinnedAt: number | null }>(
                                        `/api/conversations/${encodeURIComponent(conv.id)}/pin`,
                                        { method: 'POST', body: JSON.stringify({ pinned: nextPin }) }
                                      );
                                      setConversations((prev) =>
                                        sortConversations(
                                          prev.map((c) =>
                                            c.id === conv.id ? { ...c, pinnedAt: res.pinnedAt } : c
                                          )
                                        )
                                      );
                                    } catch (err) {
                                      showToast(err instanceof Error ? err.message : 'Failed', 'error');
                                    }
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-md text-[#9ca3af] hover:bg-white/10 hover:text-white"
                                >
                                  {conv.pinnedAt ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                                </button>
                                <button
                                  type="button"
                                  title={conv.archivedAt ? t('unarchiveChat') : t('archiveChat')}
                                  aria-label={conv.archivedAt ? t('unarchiveChat') : t('archiveChat')}
                                  onClick={async () => {
                                    const nextArchive = !conv.archivedAt;
                                    try {
                                      const res = await apiFetch<{ archivedAt: number | null }>(
                                        `/api/conversations/${encodeURIComponent(conv.id)}/archive`,
                                        { method: 'POST', body: JSON.stringify({ archived: nextArchive }) }
                                      );
                                      setConversations((prev) =>
                                        prev.map((c) =>
                                          c.id === conv.id ? { ...c, archivedAt: res.archivedAt } : c
                                        )
                                      );
                                    } catch (err) {
                                      showToast(err instanceof Error ? err.message : 'Failed', 'error');
                                    }
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-md text-[#9ca3af] hover:bg-white/10 hover:text-white"
                                >
                                  {conv.archivedAt ? (
                                    <ArchiveRestore className="h-3.5 w-3.5" />
                                  ) : (
                                    <Archive className="h-3.5 w-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  title={conv.unreadCount > 0 ? t('markRead') : t('markUnread')}
                                  aria-label={conv.unreadCount > 0 ? t('markRead') : t('markUnread')}
                                  onClick={async () => {
                                    const markUnread = conv.unreadCount === 0;
                                    try {
                                      await apiFetch(
                                        `/api/conversations/${encodeURIComponent(conv.id)}/${markUnread ? 'mark-unread' : 'mark-read'}`,
                                        { method: 'POST' }
                                      );
                                      setConversations((prev) =>
                                        prev.map((c) =>
                                          c.id === conv.id
                                            ? { ...c, unreadCount: markUnread ? Math.max(1, c.unreadCount) : 0 }
                                            : c
                                        )
                                      );
                                    } catch (err) {
                                      showToast(err instanceof Error ? err.message : 'Failed', 'error');
                                    }
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-md text-[#9ca3af] hover:bg-white/10 hover:text-white"
                                >
                                  <MailOpen className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Detail / Conversation pane */}
              {activeConversation ? (
                <div className="min-w-0 flex-1">
                  {streamViewOpen && streamSession?.configured ? (
                    <StreamChatPanel
                      session={streamSession}
                      channelId={activeConversation.id}
                      channelName={activeConversation.title}
                      memberIds={streamMemberIds}
                      onStartAudioCall={() => {
                        const targets = activeConversation.participants
                          .filter((p) => p.userId !== currentUser.id)
                          .map((p) => p.userId);
                        if (targets.length === 0) return;
                        sendWs({
                          type: 'call:create',
                          callType: 'audio',
                          conversationId: activeConversation.id,
                          targetUserIds: targets,
                        });
                      }}
                      onStartVideoCall={() => {
                        const targets = activeConversation.participants
                          .filter((p) => p.userId !== currentUser.id)
                          .map((p) => p.userId);
                        if (targets.length === 0) return;
                        sendWs({
                          type: 'call:create',
                          callType: 'video',
                          conversationId: activeConversation.id,
                          targetUserIds: targets,
                        });
                      }}
                      onClose={() => setStreamViewOpen(false)}
                    />
                  ) : (
                  <ConversationView
                    conversation={activeConversation}
                    messages={messagesByConv[activeConversation.id] ?? []}
                    currentUser={currentUser}
                    typingUserIds={typingByConv[activeConversation.id] ?? []}
                    highlightMessageId={highlightMsgId}
                    onClearHighlight={() => setHighlightMsgId(null)}
                    showBackButton={!isSplitDesktop}
                    onBack={() => setActiveConvId(null)}
                    streamConfigured={Boolean(streamSession?.configured)}
                    onOpenStreamView={() => setStreamViewOpen(true)}
                    p2pTransfers={p2pTransfers}
                    onAcceptP2P={(item) => {
                      setP2pTransfers((prev) =>
                        prev.map((tr) =>
                          tr.id === item.id ? { ...tr, status: 'transferring' } : tr
                        )
                      );
                      void p2pManagerRef.current?.acceptIncoming({
                        transferId: item.id,
                        conversationId: item.conversationId,
                        peerId: item.peerId,
                        fileName: item.fileName,
                        mimeType: item.mimeType,
                        sizeBytes: item.sizeBytes,
                      });
                    }}
                    onRejectP2P={(item) => {
                      sendWs({
                        type: 'file:reject',
                        transferId: item.id,
                        conversationId: item.conversationId,
                        targetUserId: item.peerId,
                      });
                      setP2pTransfers((prev) =>
                        prev.map((tr) =>
                          tr.id === item.id ? { ...tr, status: 'rejected' } : tr
                        )
                      );
                    }}
                    onCancelP2P={(transferId) => {
                      p2pManagerRef.current?.cancel(transferId, true);
                      setP2pTransfers((prev) =>
                        prev.map((tr) =>
                          tr.id === transferId ? { ...tr, status: 'canceled' } : tr
                        )
                      );
                    }}
                    onSendText={(text, replyToId) =>
                      sendEncryptedMessage({
                        conversationId: activeConversation.id,
                        type: 'text',
                        plaintext: text,
                        replyToId,
                      })
                    }
                    onEditMessage={handleEditMessage}
                    onSendVoice={handleSendVoice}
                    onUploadFile={handleUploadFile}
                    uploadProgress={uploadProgress}
                    wallpaper={chatWallpapers[activeConversation.id] ?? globalWallpaper}
                    onRetryMessage={(m) => {
                      sendWs({
                        type: 'message:send',
                        conversationId: m.conversationId,
                        clientId: m.clientId,
                        msgType: m.type,
                        ciphertext: m.ciphertext,
                        iv: m.iv,
                        senderPublicKey: m.senderPublicKey,
                        replyToId: m.replyToId,
                        forwardedFrom: m.forwardedFrom,
                        attachmentId: m.attachment?.id ?? null,
                      });
                    }}
                    onTyping={(isTyping) =>
                      sendWs({
                        type: isTyping ? 'typing:start' : 'typing:stop',
                        conversationId: activeConversation.id,
                      })
                    }
                    onReact={(messageId, emoji) =>
                      sendWs({ type: 'reaction:toggle', messageId, emoji })
                    }
                    onToggleStar={async (messageId) => {
                      const isStarred = starredIds.has(messageId);
                      const res = await apiFetch<{ starredMessageIds: string[] }>(
                        `/api/stars/${encodeURIComponent(messageId)}`,
                        { method: isStarred ? 'DELETE' : 'POST' }
                      );
                      const nextSet = new Set(res.starredMessageIds);
                      setStarredIds(nextSet);
                      setMessagesByConv((prev) => {
                        const out: Record<string, LocalMessage[]> = {};
                        for (const [cid, list] of Object.entries(prev)) {
                          out[cid] = list.map((m) => ({ ...m, starred: nextSet.has(m.id) }));
                        }
                        return out;
                      });
                      showToast(isStarred ? 'Removed from starred' : 'Message starred', 'success');
                    }}
                    onForward={(msg) => setForwardMsg(msg)}
                    onDeleteRequest={(msg) => setDeleteMsg(msg)}
                    onOpenMessageSheet={(msg) => setActionSheetMsg(msg)}
                    onOpenInfo={() => setInfoOpen(true)}
                    onOpenSearch={() => {
                      setSearchScopeConvId(activeConversation.id);
                      setSearchOpen(true);
                    }}
                    onStartCall={(type) => {
                      const targets = activeConversation.participants
                        .filter((p) => p.userId !== currentUser.id)
                        .map((p) => p.userId);
                      if (targets.length === 0) {
                        showToast('Add a contact to start a call', 'info');
                        return;
                      }
                      sendWs({
                        type: 'call:create',
                        callType: type,
                        conversationId: activeConversation.id,
                        targetUserIds: targets,
                      });
                    }}
                    onUnblock={async (uid) => {
                      const res = await apiFetch<{ blockedUserIds: string[] }>(
                        `/api/blocks/${encodeURIComponent(uid)}`,
                        { method: 'DELETE' }
                      );
                      setBlockedUserIds(res.blockedUserIds);
                      await runInitialSync(currentUser.id);
                      showToast('Contact unblocked', 'success');
                    }}
                  />
                  )}
                </div>
              ) : (
                isSplitDesktop && (
                  <div className="flex flex-1 flex-col items-center justify-center bg-black px-8 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#111114] text-[#4f8ef7]">
                      <Lock className="h-5 w-5" />
                    </div>
                    <h2 className="mt-4 text-lg font-semibold text-white">{t('selectConversation')}</h2>
                    <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[#9ca3af]">
                      {t('selectConversationDesc')}
                    </p>
                    <button
                      type="button"
                      onClick={() => setNewChatOpen(true)}
                      className="mt-5 rounded-xl bg-[#4f8ef7] px-4 py-2.5 text-xs font-semibold text-black hover:bg-[#659cf8]"
                    >
                      {t('startConversation')}
                    </button>
                  </div>
                )
              )}
            </>
          )}

          {activeTab === 'updates' && (
            <div className="flex-1">
              <UpdatesView
                updates={updates}
                currentUser={currentUser}
                onCreateUpdate={async (payload) => {
                  const res = await apiFetch<{ updates: StatusUpdateRecord[] }>('/api/updates', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  setUpdates(res.updates);
                  const created = res.updates
                    .filter((u) => u.userId === currentUser.id)
                    .sort((a, b) => b.createdAt - a.createdAt)[0];
                  if (created) {
                    void publishUpdateToFirestore(created).catch(() => {});
                  }
                  showToast('Status update published', 'success');
                }}
                onMarkViewed={async (id) => {
                  const res = await apiFetch<{ updates: StatusUpdateRecord[] }>(
                    `/api/updates/${encodeURIComponent(id)}/view`,
                    { method: 'POST' }
                  );
                  setUpdates(res.updates);
                }}
                onDeleteUpdate={async (id) => {
                  const res = await apiFetch<{ updates: StatusUpdateRecord[] }>(
                    `/api/updates/${encodeURIComponent(id)}`,
                    { method: 'DELETE' }
                  );
                  setUpdates(res.updates);
                  void deleteUpdateFromFirestore(id).catch(() => {});
                  showToast('Update deleted', 'info');
                }}
                onReplyToUser={async (peerId, text) => {
                  const res = await apiFetch<{ conversation: ConversationSummary }>(
                    '/api/conversations/direct',
                    { method: 'POST', body: JSON.stringify({ peerId }) }
                  );
                  setConversations((prev) =>
                    prev.some((c) => c.id === res.conversation.id)
                      ? prev
                      : [res.conversation, ...prev]
                  );
                  setActiveTab('chats');
                  setActiveConvId(res.conversation.id);
                  setTimeout(() => {
                    sendEncryptedMessage({
                      conversationId: res.conversation.id,
                      type: 'text',
                      plaintext: text,
                    });
                  }, 120);
                }}
              />
            </div>
          )}

          {activeTab === 'calls' && (
            <div className="flex-1">
              <CallsView
                calls={calls}
                contacts={contacts}
                currentUser={currentUser}
                onStartCall={(targetUserIds, callType) => {
                  sendWs({
                    type: 'call:create',
                    callType,
                    conversationId: null,
                    targetUserIds,
                  });
                }}
              />
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="flex-1">
              <SettingsView
                user={currentUser}
                devices={devices}
                contacts={contacts}
                blockedUserIds={blockedUserIds}
                backups={backups}
                appLockEnabled={Boolean(appLockHash)}
                streamConfigured={Boolean(streamSession?.configured)}
                engineMode={engineMode}
                onChangeEngineMode={(mode) => {
                  setEngineMode(mode);
                  void savePref('engine_mode', mode);
                }}
                globalWallpaper={globalWallpaper}
                onSaveGlobalWallpaper={(cfg) => {
                  const clean = sanitizeWallpaperConfig(cfg);
                  setGlobalWallpaper(clean);
                  void savePref('global_wallpaper', clean);
                  showToast(t('wallpaperSaved'), 'success');
                }}
                onResetGlobalWallpaper={() => {
                  setGlobalWallpaper(DEFAULT_WALLPAPER);
                  void savePref('global_wallpaper', DEFAULT_WALLPAPER);
                  showToast(t('wallpaperReset'), 'info');
                }}
                onUpdateProfile={async (patch: {
                  displayName?: string;
                  bio?: string;
                  lastSeenVisibility?: PresenceVisibility;
                  readReceiptsEnabled?: boolean;
                  defaultDisappearing?: DisappearingPolicy;
                }) => {
                  const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
                    method: 'PATCH',
                    body: JSON.stringify(patch),
                  });
                  setCurrentUser(res.user);
                  void syncUserToFirestore(res.user, keypair?.publicKeyString).catch(() => {});
                  showToast('Profile saved', 'success');
                }}
                onUnblock={async (uid) => {
                  const res = await apiFetch<{ blockedUserIds: string[] }>(
                    `/api/blocks/${encodeURIComponent(uid)}`,
                    { method: 'DELETE' }
                  );
                  setBlockedUserIds(res.blockedUserIds);
                  await runInitialSync(currentUser.id);
                  showToast('Contact unblocked', 'success');
                }}
                onGenerateLinkCode={async () =>
                  apiFetch<{ code: string; expiresAt: number }>('/api/devices/link-code', {
                    method: 'POST',
                  })
                }
                onRenameDevice={async (id, label) => {
                  const res = await apiFetch<{ devices: DeviceRecord[] }>(
                    `/api/devices/${encodeURIComponent(id)}`,
                    { method: 'PATCH', body: JSON.stringify({ label }) }
                  );
                  setDevices(res.devices);
                }}
                onRevokeDevice={async (id) => {
                  const res = await apiFetch<{ devices: DeviceRecord[] }>(
                    `/api/devices/${encodeURIComponent(id)}`,
                    { method: 'DELETE' }
                  );
                  setDevices(res.devices);
                  showToast('Device signed out', 'info');
                }}
                onCreateCloudBackup={async (passphrase) => {
                  try {
                    const payload = buildBackupPayload();
                    const msgCount = Object.values(messagesByConv).reduce(
                      (s, arr) => s + arr.length,
                      0
                    );
                    const enc = await encryptBackupWithPassphrase(payload, passphrase);
                    const res = await apiFetch<{
                      backups: BackupRecord[];
                      quotaUsedBytes: number;
                    }>('/api/backups', {
                      method: 'POST',
                      body: JSON.stringify({ ...enc, messageCount: msgCount }),
                    });
                    setBackups(res.backups);
                    setCurrentUser((u) =>
                      u ? { ...u, quotaUsedBytes: res.quotaUsedBytes } : u
                    );
                    if (res.backups[0]) {
                      void recordBackupMetadataToFirestore(res.backups[0]).catch(() => {});
                    }
                    showToast('Encrypted cloud backup saved', 'success');
                  } catch (err) {
                    showToast(
                      err instanceof Error ? err.message : 'Backup failed',
                      'error'
                    );
                  }
                }}
                onRestoreCloudBackup={async (backupId, passphrase) => {
                  try {
                    const data = await apiFetch<{
                      ciphertextBase64: string;
                      salt: string;
                      iv: string;
                    }>(`/api/backups/${encodeURIComponent(backupId)}/download`);
                    const plain = await decryptBackupWithPassphrase(
                      data.ciphertextBase64,
                      data.salt,
                      data.iv,
                      passphrase
                    );
                    await applyRestoredPayload(plain);
                    showToast('Cloud backup restored', 'success');
                  } catch {
                    showToast('Wrong passphrase or corrupted backup', 'error');
                  }
                }}
                onDeleteCloudBackup={async (backupId) => {
                  const res = await apiFetch<{
                    backups: BackupRecord[];
                    quotaUsedBytes: number;
                  }>(`/api/backups/${encodeURIComponent(backupId)}`, { method: 'DELETE' });
                  setBackups(res.backups);
                  setCurrentUser((u) =>
                    u ? { ...u, quotaUsedBytes: res.quotaUsedBytes } : u
                  );
                  void deleteBackupMetadataFromFirestore(backupId).catch(() => {});
                  showToast('Backup removed', 'info');
                }}
                onExportLocalBackup={async (passphrase) => {
                  const enc = await encryptBackupWithPassphrase(buildBackupPayload(), passphrase);
                  const blob = new Blob([JSON.stringify(enc, null, 2)], {
                    type: 'application/json',
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `nova-backup-${new Date().toISOString().slice(0, 10)}.novabak`;
                  a.click();
                  URL.revokeObjectURL(url);
                  showToast(`Exported ${formatBytes(blob.size)} encrypted backup`, 'success');
                }}
                onImportLocalBackup={async (file, passphrase) => {
                  try {
                    const parsed = JSON.parse(await file.text()) as {
                      ciphertextBase64: string;
                      salt: string;
                      iv: string;
                    };
                    const plain = await decryptBackupWithPassphrase(
                      parsed.ciphertextBase64,
                      parsed.salt,
                      parsed.iv,
                      passphrase
                    );
                    await applyRestoredPayload(plain);
                    showToast('Local backup restored', 'success');
                  } catch {
                    showToast('Unable to decrypt backup file', 'error');
                  }
                }}
                onCleanupStorage={async () => {
                  const res = await apiFetch<{ quotaUsedBytes: number; backups: BackupRecord[] }>(
                    '/api/storage/cleanup',
                    { method: 'POST', body: JSON.stringify({ scope: 'backups' }) }
                  );
                  setBackups(res.backups);
                  setCurrentUser((u) =>
                    u ? { ...u, quotaUsedBytes: res.quotaUsedBytes } : u
                  );
                  showToast('Cloud backups cleared', 'success');
                }}
                onSetAppLock={async (pin) => {
                  if (!pin) {
                    setAppLockHash(null);
                    await savePref('app_lock_hash', null);
                    showToast('App lock disabled', 'info');
                  } else {
                    const h = await hashPasscode(pin);
                    setAppLockHash(h);
                    await savePref('app_lock_hash', h);
                    showToast('App lock enabled', 'success');
                  }
                }}
                onLogout={async () => {
                  await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
                  await signOutFirebase().catch(() => {});
                  handleForceReset();
                }}
                onDeleteAccount={async () => {
                  await apiFetch('/api/account', { method: 'DELETE' }).catch(() => {});
                  await signOutFirebase().catch(() => {});
                  handleForceReset();
                  showToast('Account deleted', 'info');
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar (hidden inside active thread on mobile) */}
      {!showMobileThread && (
        <nav className="fixed right-0 bottom-0 left-0 z-40 grid h-16 grid-cols-4 items-center border-t border-white/[0.08] bg-[#09090b]/95 backdrop-blur-md pb-safe md:hidden">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className="relative flex min-h-[44px] flex-col items-center justify-center gap-1"
              >
                <Icon className={`h-5 w-5 ${active ? 'text-[#4f8ef7]' : 'text-[#9ca3af]'}`} />
                <span
                  className={`text-[10px] font-medium ${
                    active ? 'text-[#4f8ef7]' : 'text-[#9ca3af]'
                  }`}
                >
                  {item.label}
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute top-1.5 right-[28%] flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#4f8ef7] px-1 text-[9px] font-semibold tabular-nums text-black">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      )}

      {/* Slide-Over / Bottom-Sheet Workflows */}
      <NewChatPanel
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        contacts={contacts}
        onLookupIdentifier={async (identifier) => {
          try {
            const res = await apiFetch<{ user: UserProfile }>('/api/contacts/lookup', {
              method: 'POST',
              body: JSON.stringify({ identifier }),
            });
            return res.user;
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Not found', 'error');
            return null;
          }
        }}
        onStartDirect={async (peerId) => {
          const res = await apiFetch<{ conversation: ConversationSummary }>(
            '/api/conversations/direct',
            { method: 'POST', body: JSON.stringify({ peerId }) }
          );
          setConversations((prev) =>
            prev.some((c) => c.id === res.conversation.id)
              ? prev
              : [res.conversation, ...prev]
          );
          setActiveTab('chats');
          setActiveConvId(res.conversation.id);
        }}
        onCreateGroup={async (title, description, memberIds) => {
          const res = await apiFetch<{ conversation: ConversationSummary }>(
            '/api/conversations/group',
            { method: 'POST', body: JSON.stringify({ title, description, memberIds }) }
          );
          setConversations((prev) => [res.conversation, ...prev]);
          setActiveTab('chats');
          setActiveConvId(res.conversation.id);
          showToast('Group created', 'success');
        }}
        onJoinInvite={async (code) => {
          try {
            const res = await apiFetch<{ conversation: ConversationSummary }>(
              `/api/invites/${encodeURIComponent(code)}/join`,
              { method: 'POST' }
            );
            setConversations((prev) =>
              prev.some((c) => c.id === res.conversation.id)
                ? prev
                : [res.conversation, ...prev]
            );
            setActiveTab('chats');
            setActiveConvId(res.conversation.id);
            showToast('Joined group', 'success');
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Invalid invite code', 'error');
          }
        }}
      />

      <ChatInfoPanel
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        conversation={activeConversation}
        currentUser={currentUser}
        myPublicKey={keypair?.publicKeyString ?? ''}
        contacts={contacts}
        effectiveWallpaper={
          activeConversation
            ? (chatWallpapers[activeConversation.id] ?? globalWallpaper)
            : globalWallpaper
        }
        hasWallpaperOverride={Boolean(
          activeConversation && chatWallpapers[activeConversation.id]
        )}
        onSaveChatWallpaper={(cfg) => {
          if (!activeConversation) return;
          const clean = sanitizeWallpaperConfig(cfg);
          setChatWallpapers((prev) => {
            const next = { ...prev, [activeConversation.id]: clean };
            void savePref('chat_wallpapers', next);
            return next;
          });
          showToast(t('wallpaperSaved'), 'success');
        }}
        onResetChatWallpaper={() => {
          if (!activeConversation) return;
          setChatWallpapers((prev) => {
            const next = { ...prev };
            delete next[activeConversation.id];
            void savePref('chat_wallpapers', next);
            return next;
          });
          showToast(t('wallpaperReset'), 'info');
        }}
        onUpdateDisappearing={async (seconds) => {
          if (!activeConversation) return;
          const res = await apiFetch<{ conversation: ConversationSummary }>(
            `/api/conversations/${encodeURIComponent(activeConversation.id)}`,
            { method: 'PATCH', body: JSON.stringify({ disappearingSeconds: seconds }) }
          );
          setConversations((prev) =>
            prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
          );
        }}
        onMute={async (durationMs) => {
          if (!activeConversation) return;
          const res = await apiFetch<{ conversation: ConversationSummary }>(
            `/api/conversations/${encodeURIComponent(activeConversation.id)}/mute`,
            { method: 'POST', body: JSON.stringify({ durationMs }) }
          );
          setConversations((prev) =>
            prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
          );
        }}
        onAddMember={async (uid) => {
          if (!activeConversation) return;
          const res = await apiFetch<{ conversation: ConversationSummary }>(
            `/api/conversations/${encodeURIComponent(activeConversation.id)}/participants`,
            { method: 'POST', body: JSON.stringify({ userId: uid }) }
          );
          setConversations((prev) =>
            prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
          );
        }}
        onRemoveMember={async (uid) => {
          if (!activeConversation) return;
          await apiFetch(
            `/api/conversations/${encodeURIComponent(activeConversation.id)}/participants/${encodeURIComponent(uid)}`,
            { method: 'DELETE' }
          );
        }}
        onSetRole={async (uid, role) => {
          if (!activeConversation) return;
          const res = await apiFetch<{ conversation: ConversationSummary }>(
            `/api/conversations/${encodeURIComponent(activeConversation.id)}/participants/${encodeURIComponent(uid)}`,
            { method: 'PATCH', body: JSON.stringify({ role }) }
          );
          setConversations((prev) =>
            prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
          );
        }}
        onCreateInvite={async () => {
          if (!activeConversation) return;
          const res = await apiFetch<{ conversation: ConversationSummary }>(
            `/api/conversations/${encodeURIComponent(activeConversation.id)}/invites`,
            { method: 'POST', body: JSON.stringify({ expiresHours: 168 }) }
          );
          setConversations((prev) =>
            prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
          );
        }}
        onRevokeInvite={async (code) => {
          const res = await apiFetch<{ conversation: ConversationSummary }>(
            `/api/invites/${encodeURIComponent(code)}`,
            { method: 'DELETE' }
          );
          setConversations((prev) =>
            prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
          );
        }}
        onBlock={async (uid) => {
          const res = await apiFetch<{ blockedUserIds: string[] }>('/api/blocks', {
            method: 'POST',
            body: JSON.stringify({ userId: uid }),
          });
          setBlockedUserIds(res.blockedUserIds);
          await runInitialSync(currentUser.id);
          showToast('Contact blocked', 'info');
        }}
        onUnblock={async (uid) => {
          const res = await apiFetch<{ blockedUserIds: string[] }>(
            `/api/blocks/${encodeURIComponent(uid)}`,
            { method: 'DELETE' }
          );
          setBlockedUserIds(res.blockedUserIds);
          await runInitialSync(currentUser.id);
          showToast('Contact unblocked', 'success');
        }}
        onClearChat={async () => {
          if (!activeConversation) return;
          await apiFetch(`/api/conversations/${encodeURIComponent(activeConversation.id)}/clear`, {
            method: 'POST',
          });
          setMessagesByConv((prev) => ({ ...prev, [activeConversation.id]: [] }));
          showToast('Chat cleared locally', 'info');
        }}
        onCopyToast={(m) => showToast(m, 'success')}
      />

      <SearchPanel
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        scopeConversation={
          searchScopeConvId ? conversations.find((c) => c.id === searchScopeConvId) ?? null : null
        }
        conversations={conversations}
        messagesByConversation={messagesByConv}
        onJumpToMessage={(cid, mid) => {
          setActiveTab('chats');
          setActiveConvId(cid);
          setHighlightMsgId(mid);
        }}
      />

      <ForwardPanel
        open={Boolean(forwardMsg)}
        message={forwardMsg}
        conversations={conversations}
        onClose={() => setForwardMsg(null)}
        onForward={async (targetIds) => {
          if (!forwardMsg) return;
          for (const cid of targetIds) {
            await sendEncryptedMessage({
              conversationId: cid,
              type: forwardMsg.type === 'system' ? 'text' : forwardMsg.type,
              plaintext: forwardMsg.plaintext || forwardMsg.attachment?.fileName || '',
              forwardedFrom: forwardMsg.senderName ?? 'Contact',
              attachmentId: forwardMsg.attachment?.id ?? null,
              localAttachment: forwardMsg.attachment,
            });
          }
          showToast(`Forwarded to ${targetIds.length} chat${targetIds.length === 1 ? '' : 's'}`, 'success');
        }}
      />

      <DeleteMessagePanel
        message={deleteMsg}
        currentUserId={currentUser.id}
        onClose={() => setDeleteMsg(null)}
        onDeleteForMe={async (m) => {
          await apiFetch(`/api/messages/${encodeURIComponent(m.id)}/delete-for-me`, {
            method: 'POST',
          });
          setMessagesByConv((prev) => ({
            ...prev,
            [m.conversationId]: (prev[m.conversationId] ?? []).filter((x) => x.id !== m.id),
          }));
        }}
        onDeleteForEveryone={(m) => {
          sendWs({ type: 'message:delete_everyone', messageId: m.id });
        }}
      />

      <MessageActionsSheet
        message={actionSheetMsg}
        onClose={() => setActionSheetMsg(null)}
        onReact={(mid, emoji) => sendWs({ type: 'reaction:toggle', messageId: mid, emoji })}
        onToggleStar={async (mid) => {
          const isStarred = starredIds.has(mid);
          const res = await apiFetch<{ starredMessageIds: string[] }>(
            `/api/stars/${encodeURIComponent(mid)}`,
            { method: isStarred ? 'DELETE' : 'POST' }
          );
          const nextSet = new Set(res.starredMessageIds);
          setStarredIds(nextSet);
          setMessagesByConv((prev) => {
            const out: Record<string, LocalMessage[]> = {};
            for (const [cid, list] of Object.entries(prev)) {
              out[cid] = list.map((m) => ({ ...m, starred: nextSet.has(m.id) }));
            }
            return out;
          });
        }}
        onForward={(m) => setForwardMsg(m)}
        onDelete={(m) => setDeleteMsg(m)}
      />

      {/* Active Call Overlay (Official Stream SDK when enabled & configured, otherwise Built-in WebRTC) */}
      {activeCall && activeCall.provider === 'stream' && streamSession?.configured ? (
        <StreamVideoCallOverlay
          session={streamSession}
          callId={activeCall.call.id}
          callType={activeCall.call.type}
          title={
            activeCall.call.participants
              .filter((p) => p.userId !== currentUser.id)
              .map((p) => p.user?.displayName ?? 'Member')
              .join(', ') || 'Call'
          }
          minimized={callMinimized}
          onMinimize={() => setCallMinimized(true)}
          onLeave={() => {
            sendWs({ type: 'call:leave', callId: activeCall.call.id });
            setActiveCall(null);
            setCallMinimized(false);
            setPeerMediaStates({});
          }}
        />
      ) : (
        activeCall && (
          <CallOverlay
            call={activeCall.call}
            currentUser={currentUser}
            direction={activeCall.direction}
            existingPeerIds={activeCall.existingPeerIds}
            signalInbox={signalInbox}
            onSignalHandled={() => setSignalInbox(null)}
            peerMediaStates={peerMediaStates}
            minimized={callMinimized}
            onMinimize={() => setCallMinimized(true)}
            onSendSignal={(callId, targetUserId, signalType, payload) =>
              sendWs({ type: 'call:signal', callId, targetUserId, signalType, payload })
            }
            onSendMediaState={(callId, muted, videoEnabled) =>
              sendWs({ type: 'call:media_state', callId, muted, videoEnabled })
            }
            onAccept={(callId) => sendWs({ type: 'call:accept', callId })}
            onDecline={(callId) => {
              sendWs({ type: 'call:decline', callId });
              setActiveCall(null);
              setCallMinimized(false);
            }}
            onLeave={(callId) => {
              sendWs({ type: 'call:leave', callId });
              setActiveCall(null);
              setCallMinimized(false);
              setPeerMediaStates({});
            }}
          />
        )
      )}

      {/* Docked Floating Call Bar when minimized */}
      {activeCall && callMinimized && (
        <FloatingCallBar
          title={
            activeCall.call.participants
              .filter((p) => p.userId !== currentUser.id)
              .map((p) => p.user?.displayName ?? 'Member')
              .join(', ') || 'Call'
          }
          callType={activeCall.call.type}
          startedAt={activeCall.startedAt}
          provider={activeCall.provider}
          onExpand={() => setCallMinimized(false)}
          onEnd={() => {
            sendWs({ type: 'call:leave', callId: activeCall.call.id });
            setActiveCall(null);
            setCallMinimized(false);
            setPeerMediaStates({});
          }}
        />
      )}

      {/* Subtle transient toast */}
      {toast && (
        <div
          role="status"
          className={`pointer-events-none fixed bottom-20 left-1/2 z-[70] -translate-x-1/2 rounded-xl border px-4 py-2 text-xs font-medium backdrop-blur-md md:bottom-6 ${
            toast.tone === 'error'
              ? 'border-[#ef4444]/40 bg-[#1a0f11]/95 text-[#fca5a5]'
              : toast.tone === 'success'
                ? 'border-[#22c55e]/35 bg-[#0f1912]/95 text-[#bbf7d0]'
                : 'border-white/[0.12] bg-[#141418]/95 text-white'
          }`}
        >
          {toast.text}
        </div>
      )}
      <InstallAppPanel open={installOpen} onClose={() => setInstallOpen(false)} />
      <OfflineIndicator />
    </div>
  );
}
