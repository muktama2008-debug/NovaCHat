export type NavTab = 'chats' | 'updates' | 'calls' | 'settings';
export type LanguageCode = 'en' | 'bn';

export type WallpaperPatternId = 'none' | 'doodle' | 'geometric' | 'dots' | 'topographic';
export type WallpaperAngle = '135deg' | '180deg' | '45deg' | 'radial';

export interface WallpaperConfig {
  mode: 'preset' | 'custom';
  presetId: string;
  customStart: string;
  customEnd: string;
  customAngle: WallpaperAngle;
  pattern: WallpaperPatternId;
  patternOpacity: number;
}

export type DisappearingPolicy = 0 | 86400 | 604800 | 7776000; // off, 24h, 7d, 90d in seconds

export type PresenceVisibility = 'everybody' | 'contacts' | 'nobody';

export type MessageType =
  | 'text'
  | 'voice'
  | 'image'
  | 'video'
  | 'document'
  | 'system';

export type ParticipantRole = 'owner' | 'admin' | 'member';

export type CallType = 'audio' | 'video';

export type CallStatus =
  | 'ringing'
  | 'connecting'
  | 'active'
  | 'ended'
  | 'missed'
  | 'declined'
  | 'busy'
  | 'timeout'
  | 'reconnecting';

export interface UserProfile {
  id: string;
  identifier: string;
  displayName: string;
  bio: string;
  avatarColor: string;
  avatarUrl: string | null;
  lastSeenVisibility: PresenceVisibility;
  readReceiptsEnabled: boolean;
  defaultDisappearing: DisappearingPolicy;
  quotaLimitBytes: number;
  quotaUsedBytes: number;
  createdAt: number;
  isOnline?: boolean;
  lastSeenAt?: number | null;
  publicKey?: string | null;
}

export interface DeviceRecord {
  id: string;
  userId: string;
  label: string;
  platform: 'windows' | 'android' | 'web';
  publicKey: string;
  lastSeenAt: number;
  createdAt: number;
  revokedAt: number | null;
  isCurrent?: boolean;
}

export interface ParticipantRecord {
  conversationId: string;
  userId: string;
  role: ParticipantRole;
  joinedAt: number;
  leftAt: number | null;
  mutedUntil: number | null;
  pinnedAt?: number | null;
  archivedAt?: number | null;
  encryptedGroupKey: string | null;
  keyIv: string | null;
  keySenderPublicKey: string | null;
  user: UserProfile;
}

export interface AttachmentRecord {
  id: string;
  messageId: string;
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  waveform: number[] | null;
  iv: string | null;
  encryptedKey: string | null;
  thumbnailDataUrl: string | null;
}

export interface ReactionRecord {
  messageId: string;
  userId: string;
  emoji: string;
  createdAt: number;
}

export interface ReadStateRecord {
  conversationId: string;
  userId: string;
  lastDeliveredSeq: number;
  lastReadSeq: number;
  updatedAt: number;
}

export interface ServerMessage {
  id: string;
  conversationId: string;
  serverSeq: number;
  clientId: string;
  senderId: string;
  senderName?: string;
  type: MessageType;
  ciphertext: string;
  iv: string;
  senderPublicKey: string;
  isPlaintextSystem: boolean;
  replyToId: string | null;
  forwardedFrom: string | null;
  editVersion: number;
  editedAt: number | null;
  deletedForEveryoneAt: number | null;
  createdAt: number;
  expiresAt: number | null;
  attachment: AttachmentRecord | null;
  reactions: ReactionRecord[];
}

export interface LocalMessage extends ServerMessage {
  plaintext: string;
  deliveryStatus: 'pending' | 'sent' | 'delivered' | 'read' | 'failed';
  deletedForMe?: boolean;
  starred?: boolean;
  errorMessage?: string;
  replyPreview?: {
    id: string;
    senderName: string;
    text: string;
    type: MessageType;
  } | null;
}

export interface InviteLinkRecord {
  code: string;
  conversationId: string;
  createdBy: string;
  expiresAt: number | null;
  maxUses: number | null;
  uses: number;
  revoked: boolean;
  createdAt: number;
}

export interface ConversationSummary {
  id: string;
  type: 'direct' | 'group';
  title: string;
  description: string;
  avatarColor: string;
  disappearingSeconds: DisappearingPolicy;
  createdAt: number;
  updatedAt: number;
  lastSeq: number;
  lastMessage: ServerMessage | null;
  unreadCount: number;
  participants: ParticipantRecord[];
  readStates: ReadStateRecord[];
  mutedUntil: number | null;
  pinnedAt?: number | null;
  archivedAt?: number | null;
  isBlocked?: boolean;
  isBlockedByPeer?: boolean;
  inviteLinks?: InviteLinkRecord[];
}

export interface LinkPreviewData {
  url: string;
  title: string;
  description: string;
  siteName: string;
  imageUrl: string | null;
}

export interface StreamStatusPayload {
  configured: boolean;
  apiKey?: string;
  token?: string;
  user?: {
    id: string;
    name: string;
    image?: string;
  };
  expiresAt?: number;
}

export interface P2PTransferItem {
  id: string;
  conversationId: string;
  peerId: string;
  peerName: string;
  direction: 'outgoing' | 'incoming';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  transferredBytes: number;
  speedBytesPerSec: number;
  status: 'offering' | 'transferring' | 'completed' | 'failed' | 'canceled' | 'rejected';
  mode: 'p2p' | 'cloud';
  downloadUrl?: string;
  errorMessage?: string;
}

export interface CallParticipantRecord {
  callId: string;
  userId: string;
  joinedAt: number;
  leftAt: number | null;
  muted: boolean;
  videoEnabled: boolean;
  user?: UserProfile;
}

export interface CallRecord {
  id: string;
  conversationId: string | null;
  initiatorId: string;
  type: CallType;
  status: CallStatus;
  startedAt: number;
  answeredAt: number | null;
  endedAt: number | null;
  durationSec: number;
  endReason: string | null;
  participants: CallParticipantRecord[];
}

export interface StatusUpdateRecord {
  id: string;
  userId: string;
  user: UserProfile;
  type: 'text' | 'image';
  content: string;
  bgTone: string;
  imageStorageKey: string | null;
  audience: 'everybody' | 'contacts';
  createdAt: number;
  expiresAt: number;
  viewerIds: string[];
  viewedByMe: boolean;
}

export interface BackupRecord {
  id: string;
  userId: string;
  scope: 'cloud' | 'local';
  sizeBytes: number;
  checksum: string;
  messageCount: number;
  salt: string;
  iv: string;
  createdAt: number;
}

export interface OutboxItem {
  clientId: string;
  conversationId: string;
  type: MessageType;
  plaintext: string;
  ciphertext: string;
  iv: string;
  senderPublicKey: string;
  replyToId: string | null;
  forwardedFrom: string | null;
  attachmentId: string | null;
  state: 'queued' | 'sending' | 'failed';
  attempts: number;
  nextRetryAt: number;
  createdAt: number;
  errorMessage?: string;
}

export interface InitialSyncPayload {
  user: UserProfile;
  device: DeviceRecord;
  devices: DeviceRecord[];
  contacts: UserProfile[];
  blockedUserIds: string[];
  conversations: ConversationSummary[];
  messagesByConversation: Record<string, ServerMessage[]>;
  starredMessageIds: string[];
  calls: CallRecord[];
  updates: StatusUpdateRecord[];
  backups: BackupRecord[];
  serverTime: number;
  activeCalls: CallRecord[];
}

// Kept empty so users can send any file type up to 2 GB. Downloads always enforce safe attachment headers.
export const BLOCKED_EXTENSIONS = new Set<string>();

export const EXECUTABLE_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.com',
  '.msi',
  '.scr',
  '.pif',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.wsf',
  '.wsh',
  '.ps1',
  '.sh',
  '.bash',
  '.zsh',
  '.dll',
  '.sys',
  '.app',
  '.dmg',
  '.pkg',
  '.apk',
  '.jar',
]);

export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export const MAX_IMAGE_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export const MAX_VOICE_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_CLOUD_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export const STREAM_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB sliced disk upload chunks
export const P2P_CHUNK_SIZE = 64 * 1024; // 64 KB WebRTC DataChannel chunks
export const EDIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const DELETE_FOR_EVERYONE_WINDOW_MS = 60 * 60 * 1000; // 60 minutes
export const DEFAULT_QUOTA_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB per account
export const MAX_GROUP_CALL_PARTICIPANTS = 8;
export const CALL_RING_TIMEOUT_MS = 35_000;

export const DISAPPEARING_OPTIONS: Array<{ value: DisappearingPolicy; label: string }> = [
  { value: 0, label: 'Off' },
  { value: 86400, label: '24 hours' },
  { value: 604800, label: '7 days' },
  { value: 7776000, label: '90 days' },
];

export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 10 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`;
}

export function isValidExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
