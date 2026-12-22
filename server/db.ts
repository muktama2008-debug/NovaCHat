import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_QUOTA_BYTES,
  type AttachmentRecord,
  type BackupRecord,
  type CallParticipantRecord,
  type CallRecord,
  type ConversationSummary,
  type DeviceRecord,
  type DisappearingPolicy,
  type InviteLinkRecord,
  type ParticipantRecord,
  type PresenceVisibility,
  type ReactionRecord,
  type ReadStateRecord,
  type ServerMessage,
  type StatusUpdateRecord,
  type UserProfile,
} from '../src/shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const BLOBS_DIR = path.resolve(DATA_DIR, 'blobs');
export const BACKUPS_DIR = path.resolve(DATA_DIR, 'backups');
const DB_PATH = path.resolve(DATA_DIR, 'nova.sqlite');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BLOBS_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });

export function resolveSafeFile(baseDir: string, storageKey: string): string | null {
  if (!storageKey || !/^[a-zA-Z0-9._-]+$/.test(storageKey)) return null;
  const resolved = path.resolve(baseDir, storageKey);
  const normalizedBase = path.resolve(baseDir);
  if (!resolved.startsWith(normalizedBase + path.sep)) return null;
  return resolved;
}

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

function runMigrations(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  const applied = new Set<number>(
    db
      .prepare('SELECT version FROM schema_migrations')
      .all()
      .map((r) => Number(r.version))
  );

  if (!applied.has(1)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        identifier TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        bio TEXT NOT NULL DEFAULT '',
        avatar_color TEXT NOT NULL DEFAULT '#2563EB',
        avatar_url TEXT,
        last_seen_visibility TEXT NOT NULL DEFAULT 'everybody',
        read_receipts_enabled INTEGER NOT NULL DEFAULT 1,
        default_disappearing INTEGER NOT NULL DEFAULT 0,
        quota_limit_bytes INTEGER NOT NULL DEFAULT ${DEFAULT_QUOTA_BYTES},
        quota_used_bytes INTEGER NOT NULL DEFAULT 0,
        last_seen_at INTEGER,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS otp_challenges (
        identifier TEXT PRIMARY KEY,
        code_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        label TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'web',
        public_key TEXT NOT NULL,
        last_seen_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        revoked_at INTEGER,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        revoked_at INTEGER,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS link_codes (
        code TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS blocks (
        blocker_id TEXT NOT NULL,
        blocked_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (blocker_id, blocked_id),
        FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK(type IN ('direct', 'group')),
        title TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        avatar_color TEXT NOT NULL DEFAULT '#1E3A8A',
        disappearing_seconds INTEGER NOT NULL DEFAULT 0,
        last_seq INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS participants (
        conversation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner', 'admin', 'member')),
        joined_at INTEGER NOT NULL,
        left_at INTEGER,
        muted_until INTEGER,
        encrypted_group_key TEXT,
        key_iv TEXT,
        key_sender_public_key TEXT,
        PRIMARY KEY (conversation_id, user_id),
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS invite_links (
        code TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        created_by TEXT NOT NULL,
        expires_at INTEGER,
        max_uses INTEGER,
        uses INTEGER NOT NULL DEFAULT 0,
        revoked INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        server_seq INTEGER NOT NULL,
        client_id TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        type TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        iv TEXT NOT NULL,
        sender_public_key TEXT NOT NULL,
        is_plaintext_system INTEGER NOT NULL DEFAULT 0,
        reply_to_id TEXT,
        forwarded_from TEXT,
        edit_version INTEGER NOT NULL DEFAULT 0,
        edited_at INTEGER,
        deleted_for_everyone_at INTEGER,
        created_at INTEGER NOT NULL,
        expires_at INTEGER,
        UNIQUE (conversation_id, client_id),
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
        FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conv_seq ON messages(conversation_id, server_seq);
      CREATE INDEX IF NOT EXISTS idx_messages_expires ON messages(expires_at) WHERE expires_at IS NOT NULL;

      CREATE TABLE IF NOT EXISTS attachments (
        id TEXT PRIMARY KEY,
        message_id TEXT,
        uploader_id TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        checksum TEXT NOT NULL,
        width INTEGER,
        height INTEGER,
        duration_sec REAL,
        waveform_json TEXT,
        iv TEXT,
        encrypted_key TEXT,
        thumbnail_data_url TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS reactions (
        message_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        emoji TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (message_id, user_id),
        FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS read_state (
        conversation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        last_delivered_seq INTEGER NOT NULL DEFAULT 0,
        last_read_seq INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (conversation_id, user_id),
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS stars (
        user_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, message_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS deleted_for_me (
        user_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, message_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS calls (
        id TEXT PRIMARY KEY,
        conversation_id TEXT,
        initiator_id TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('audio', 'video')),
        status TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        answered_at INTEGER,
        ended_at INTEGER,
        duration_sec INTEGER NOT NULL DEFAULT 0,
        end_reason TEXT,
        FOREIGN KEY (initiator_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS call_participants (
        call_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        joined_at INTEGER NOT NULL,
        left_at INTEGER,
        muted INTEGER NOT NULL DEFAULT 0,
        video_enabled INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (call_id, user_id),
        FOREIGN KEY (call_id) REFERENCES calls(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS status_updates (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('text', 'image')),
        content TEXT NOT NULL,
        bg_tone TEXT NOT NULL DEFAULT '#111827',
        image_storage_key TEXT,
        audience TEXT NOT NULL DEFAULT 'everybody',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS status_views (
        status_id TEXT NOT NULL,
        viewer_id TEXT NOT NULL,
        viewed_at INTEGER NOT NULL,
        PRIMARY KEY (status_id, viewer_id),
        FOREIGN KEY (status_id) REFERENCES status_updates(id) ON DELETE CASCADE,
        FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS backups (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        scope TEXT NOT NULL CHECK(scope IN ('cloud', 'local')),
        storage_key TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        checksum TEXT NOT NULL,
        message_count INTEGER NOT NULL DEFAULT 0,
        salt TEXT NOT NULL,
        iv TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS upload_sessions (
        id TEXT PRIMARY KEY,
        uploader_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        total_size INTEGER NOT NULL,
        received_bytes INTEGER NOT NULL DEFAULT 0,
        storage_key TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);

    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      1,
      Date.now()
    );
  }

  if (!applied.has(2)) {
    const partCols = db
      .prepare('PRAGMA table_info(participants)')
      .all()
      .map((c) => String(c.name));
    if (!partCols.includes('pinned_at')) {
      db.exec('ALTER TABLE participants ADD COLUMN pinned_at INTEGER;');
    }
    if (!partCols.includes('archived_at')) {
      db.exec('ALTER TABLE participants ADD COLUMN archived_at INTEGER;');
    }
    db.prepare('UPDATE users SET quota_limit_bytes = ? WHERE quota_limit_bytes < ?').run(
      DEFAULT_QUOTA_BYTES,
      DEFAULT_QUOTA_BYTES
    );
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      2,
      Date.now()
    );
  }
}

runMigrations();

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateId(prefix = ''): string {
  const id = crypto.randomUUID();
  return prefix ? `${prefix}_${id}` : id;
}

export function pickAvatarColor(seed: string): string {
  const palette = [
    '#1D4ED8',
    '#2563EB',
    '#334155',
    '#374151',
    '#1E40AF',
    '#0F766E',
    '#4338CA',
    '#475569',
    '#1E3A5F',
    '#3F3F46',
  ];
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

export function mapUserRow(
  row: Record<string, unknown>,
  onlineSet?: Set<string>,
  latestPubKey?: string | null
): UserProfile {
  const id = String(row.id);
  const visibility = (row.last_seen_visibility as PresenceVisibility) || 'everybody';
  return {
    id,
    identifier: String(row.identifier),
    displayName: String(row.display_name),
    bio: String(row.bio ?? ''),
    avatarColor: String(row.avatar_color ?? '#2563EB'),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    lastSeenVisibility: visibility,
    readReceiptsEnabled: Boolean(row.read_receipts_enabled),
    defaultDisappearing: Number(row.default_disappearing ?? 0) as DisappearingPolicy,
    quotaLimitBytes: Number(row.quota_limit_bytes ?? DEFAULT_QUOTA_BYTES),
    quotaUsedBytes: Number(row.quota_used_bytes ?? 0),
    createdAt: Number(row.created_at),
    isOnline: onlineSet ? onlineSet.has(id) : false,
    lastSeenAt: row.last_seen_at ? Number(row.last_seen_at) : null,
    publicKey: latestPubKey ?? null,
  };
}

export function getLatestPublicKey(userId: string): string | null {
  const row = db
    .prepare(
      `SELECT public_key FROM devices
       WHERE user_id = ? AND revoked_at IS NULL
       ORDER BY last_seen_at DESC LIMIT 1`
    )
    .get(userId);
  return row ? String(row.public_key) : null;
}

export function getUserById(userId: string, onlineSet?: Set<string>): UserProfile | null {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!row) return null;
  return mapUserRow(row, onlineSet, getLatestPublicKey(userId));
}

export function getUserDevices(userId: string, currentDeviceId?: string): DeviceRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY last_seen_at DESC`
    )
    .all(userId);
  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    label: String(r.label),
    platform: String(r.platform) as 'windows' | 'android' | 'web',
    publicKey: String(r.public_key),
    lastSeenAt: Number(r.last_seen_at),
    createdAt: Number(r.created_at),
    revokedAt: r.revoked_at ? Number(r.revoked_at) : null,
    isCurrent: currentDeviceId ? String(r.id) === currentDeviceId : false,
  }));
}

export function getBlockedUserIds(userId: string): string[] {
  return db
    .prepare('SELECT blocked_id FROM blocks WHERE blocker_id = ?')
    .all(userId)
    .map((r) => String(r.blocked_id));
}

export function isBlockedBetween(userA: string, userB: string): {
  aBlockedB: boolean;
  bBlockedA: boolean;
} {
  const ab = db
    .prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?')
    .get(userA, userB);
  const ba = db
    .prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?')
    .get(userB, userA);
  return { aBlockedB: Boolean(ab), bBlockedA: Boolean(ba) };
}

export function hydrateAttachment(messageId: string): AttachmentRecord | null {
  const row = db.prepare('SELECT * FROM attachments WHERE message_id = ? LIMIT 1').get(messageId);
  if (!row) return null;
  let waveform: number[] | null = null;
  if (row.waveform_json) {
    try {
      waveform = JSON.parse(String(row.waveform_json));
    } catch {
      waveform = null;
    }
  }
  return {
    id: String(row.id),
    messageId: String(row.message_id),
    storageKey: String(row.storage_key),
    fileName: String(row.file_name),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes),
    checksum: String(row.checksum),
    width: row.width !== null && row.width !== undefined ? Number(row.width) : null,
    height: row.height !== null && row.height !== undefined ? Number(row.height) : null,
    durationSec:
      row.duration_sec !== null && row.duration_sec !== undefined ? Number(row.duration_sec) : null,
    waveform,
    iv: row.iv ? String(row.iv) : null,
    encryptedKey: row.encrypted_key ? String(row.encrypted_key) : null,
    thumbnailDataUrl: row.thumbnail_data_url ? String(row.thumbnail_data_url) : null,
  };
}

export function hydrateReactions(messageId: string): ReactionRecord[] {
  return db
    .prepare('SELECT message_id, user_id, emoji, created_at FROM reactions WHERE message_id = ?')
    .all(messageId)
    .map((r) => ({
      messageId: String(r.message_id),
      userId: String(r.user_id),
      emoji: String(r.emoji),
      createdAt: Number(r.created_at),
    }));
}

export function mapMessageRow(row: Record<string, unknown>): ServerMessage {
  const id = String(row.id);
  const senderRow = db
    .prepare('SELECT display_name FROM users WHERE id = ?')
    .get(String(row.sender_id));
  return {
    id,
    conversationId: String(row.conversation_id),
    serverSeq: Number(row.server_seq),
    clientId: String(row.client_id),
    senderId: String(row.sender_id),
    senderName: senderRow ? String(senderRow.display_name) : 'Unknown',
    type: String(row.type) as ServerMessage['type'],
    ciphertext: String(row.ciphertext),
    iv: String(row.iv),
    senderPublicKey: String(row.sender_public_key),
    isPlaintextSystem: Boolean(row.is_plaintext_system),
    replyToId: row.reply_to_id ? String(row.reply_to_id) : null,
    forwardedFrom: row.forwarded_from ? String(row.forwarded_from) : null,
    editVersion: Number(row.edit_version ?? 0),
    editedAt: row.edited_at ? Number(row.edited_at) : null,
    deletedForEveryoneAt: row.deleted_for_everyone_at
      ? Number(row.deleted_for_everyone_at)
      : null,
    createdAt: Number(row.created_at),
    expiresAt: row.expires_at ? Number(row.expires_at) : null,
    attachment: hydrateAttachment(id),
    reactions: hydrateReactions(id),
  };
}

export function pruneExpiredRecords(): string[] {
  const now = Date.now();
  const expiredMsgs = db
    .prepare('SELECT id, conversation_id FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?')
    .all(now);

  for (const m of expiredMsgs) {
    const att = db
      .prepare('SELECT storage_key, size_bytes, uploader_id FROM attachments WHERE message_id = ?')
      .get(String(m.id));
    if (att) {
      const p = resolveSafeFile(BLOBS_DIR, String(att.storage_key));
      if (p && fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore unlink errors
        }
      }
      db.prepare(
        'UPDATE users SET quota_used_bytes = MAX(0, quota_used_bytes - ?) WHERE id = ?'
      ).run(Number(att.size_bytes), String(att.uploader_id));
    }
    db.prepare('DELETE FROM messages WHERE id = ?').run(String(m.id));
  }

  db.prepare('DELETE FROM status_updates WHERE expires_at <= ?').run(now);
  db.prepare('DELETE FROM otp_challenges WHERE expires_at <= ?').run(now);
  return expiredMsgs.map((m) => String(m.id));
}

export function getConversationParticipants(
  conversationId: string,
  onlineSet?: Set<string>
): ParticipantRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM participants WHERE conversation_id = ? AND left_at IS NULL ORDER BY joined_at ASC`
    )
    .all(conversationId);

  const list: ParticipantRecord[] = [];
  for (const r of rows) {
    const user = getUserById(String(r.user_id), onlineSet);
    if (!user) continue;
    list.push({
      conversationId: String(r.conversation_id),
      userId: String(r.user_id),
      role: String(r.role) as ParticipantRecord['role'],
      joinedAt: Number(r.joined_at),
      leftAt: r.left_at ? Number(r.left_at) : null,
      mutedUntil: r.muted_until ? Number(r.muted_until) : null,
      pinnedAt: r.pinned_at ? Number(r.pinned_at) : null,
      archivedAt: r.archived_at ? Number(r.archived_at) : null,
      encryptedGroupKey: r.encrypted_group_key ? String(r.encrypted_group_key) : null,
      keyIv: r.key_iv ? String(r.key_iv) : null,
      keySenderPublicKey: r.key_sender_public_key ? String(r.key_sender_public_key) : null,
      user,
    });
  }
  return list;
}

export function getConversationReadStates(conversationId: string): ReadStateRecord[] {
  return db
    .prepare('SELECT * FROM read_state WHERE conversation_id = ?')
    .all(conversationId)
    .map((r) => ({
      conversationId: String(r.conversation_id),
      userId: String(r.user_id),
      lastDeliveredSeq: Number(r.last_delivered_seq ?? 0),
      lastReadSeq: Number(r.last_read_seq ?? 0),
      updatedAt: Number(r.updated_at),
    }));
}

export function getConversationInvites(conversationId: string): InviteLinkRecord[] {
  return db
    .prepare('SELECT * FROM invite_links WHERE conversation_id = ? ORDER BY created_at DESC')
    .all(conversationId)
    .map((r) => ({
      code: String(r.code),
      conversationId: String(r.conversation_id),
      createdBy: String(r.created_by),
      expiresAt: r.expires_at ? Number(r.expires_at) : null,
      maxUses: r.max_uses !== null && r.max_uses !== undefined ? Number(r.max_uses) : null,
      uses: Number(r.uses ?? 0),
      revoked: Boolean(r.revoked),
      createdAt: Number(r.created_at),
    }));
}

export function buildConversationSummary(
  conversationId: string,
  viewerUserId: string,
  onlineSet?: Set<string>
): ConversationSummary | null {
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversationId);
  if (!conv) return null;

  const participants = getConversationParticipants(conversationId, onlineSet);
  const viewerPart = participants.find((p) => p.userId === viewerUserId);
  if (!viewerPart) return null;

  const readStates = getConversationReadStates(conversationId);
  const viewerRead = readStates.find((rs) => rs.userId === viewerUserId);
  const lastReadSeq = viewerRead ? viewerRead.lastReadSeq : 0;

  const lastMsgRow = db
    .prepare(
      `SELECT m.* FROM messages m
       LEFT JOIN deleted_for_me d ON d.message_id = m.id AND d.user_id = ?
       WHERE m.conversation_id = ? AND d.message_id IS NULL
       ORDER BY m.server_seq DESC LIMIT 1`
    )
    .get(viewerUserId, conversationId);

  const unreadRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM messages m
       LEFT JOIN deleted_for_me d ON d.message_id = m.id AND d.user_id = ?
       WHERE m.conversation_id = ?
         AND m.server_seq > ?
         AND m.sender_id != ?
         AND m.deleted_for_everyone_at IS NULL
         AND d.message_id IS NULL`
    )
    .get(viewerUserId, conversationId, lastReadSeq, viewerUserId);

  let title = String(conv.title ?? '');
  let avatarColor = String(conv.avatar_color ?? '#1E3A8A');
  let isBlocked = false;
  let isBlockedByPeer = false;

  if (conv.type === 'direct') {
    const peer = participants.find((p) => p.userId !== viewerUserId);
    if (peer) {
      title = peer.user.displayName;
      avatarColor = peer.user.avatarColor;
      const blockStatus = isBlockedBetween(viewerUserId, peer.userId);
      isBlocked = blockStatus.aBlockedB;
      isBlockedByPeer = blockStatus.bBlockedA;
    } else {
      title = 'Saved Messages';
    }
  }

  return {
    id: conversationId,
    type: String(conv.type) as 'direct' | 'group',
    title,
    description: String(conv.description ?? ''),
    avatarColor,
    disappearingSeconds: Number(conv.disappearing_seconds ?? 0) as DisappearingPolicy,
    createdAt: Number(conv.created_at),
    updatedAt: Number(conv.updated_at),
    lastSeq: Number(conv.last_seq ?? 0),
    lastMessage: lastMsgRow ? mapMessageRow(lastMsgRow) : null,
    unreadCount: Number(unreadRow?.cnt ?? 0),
    participants,
    readStates,
    mutedUntil: viewerPart.mutedUntil,
    pinnedAt: viewerPart.pinnedAt ?? null,
    archivedAt: viewerPart.archivedAt ?? null,
    isBlocked,
    isBlockedByPeer,
    inviteLinks:
      conv.type === 'group' && (viewerPart.role === 'owner' || viewerPart.role === 'admin')
        ? getConversationInvites(conversationId)
        : [],
  };
}

export function getUserConversations(
  userId: string,
  onlineSet?: Set<string>
): ConversationSummary[] {
  const rows = db
    .prepare(
      `SELECT c.id FROM conversations c
       INNER JOIN participants p ON p.conversation_id = c.id
       WHERE p.user_id = ? AND p.left_at IS NULL
       ORDER BY COALESCE(p.pinned_at, 0) DESC, c.updated_at DESC`
    )
    .all(userId);

  const result: ConversationSummary[] = [];
  for (const r of rows) {
    const summary = buildConversationSummary(String(r.id), userId, onlineSet);
    if (summary) result.push(summary);
  }
  return result;
}

export function getConversationMessages(
  conversationId: string,
  viewerUserId: string,
  sinceSeq = 0,
  limit = 200
): ServerMessage[] {
  const rows = db
    .prepare(
      `SELECT m.* FROM messages m
       LEFT JOIN deleted_for_me d ON d.message_id = m.id AND d.user_id = ?
       WHERE m.conversation_id = ?
         AND m.server_seq > ?
         AND d.message_id IS NULL
       ORDER BY m.server_seq ASC
       LIMIT ?`
    )
    .all(viewerUserId, conversationId, sinceSeq, limit);
  return rows.map(mapMessageRow);
}

export function getUserStarredIds(userId: string): string[] {
  return db
    .prepare('SELECT message_id FROM stars WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId)
    .map((r) => String(r.message_id));
}

export function hydrateCall(callId: string, onlineSet?: Set<string>): CallRecord | null {
  const row = db.prepare('SELECT * FROM calls WHERE id = ?').get(callId);
  if (!row) return null;
  const pRows = db
    .prepare('SELECT * FROM call_participants WHERE call_id = ? ORDER BY joined_at ASC')
    .all(callId);
  const participants: CallParticipantRecord[] = pRows.map((p) => ({
    callId: String(p.call_id),
    userId: String(p.user_id),
    joinedAt: Number(p.joined_at),
    leftAt: p.left_at ? Number(p.left_at) : null,
    muted: Boolean(p.muted),
    videoEnabled: Boolean(p.video_enabled),
    user: getUserById(String(p.user_id), onlineSet) ?? undefined,
  }));
  return {
    id: String(row.id),
    conversationId: row.conversation_id ? String(row.conversation_id) : null,
    initiatorId: String(row.initiator_id),
    type: String(row.type) as CallRecord['type'],
    status: String(row.status) as CallRecord['status'],
    startedAt: Number(row.started_at),
    answeredAt: row.answered_at ? Number(row.answered_at) : null,
    endedAt: row.ended_at ? Number(row.ended_at) : null,
    durationSec: Number(row.duration_sec ?? 0),
    endReason: row.end_reason ? String(row.end_reason) : null,
    participants,
  };
}

export function getUserCalls(userId: string, onlineSet?: Set<string>): CallRecord[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT c.id FROM calls c
       INNER JOIN call_participants cp ON cp.call_id = c.id
       WHERE cp.user_id = ? OR c.initiator_id = ?
       ORDER BY c.started_at DESC
       LIMIT 60`
    )
    .all(userId, userId);
  const result: CallRecord[] = [];
  for (const r of rows) {
    const hydrated = hydrateCall(String(r.id), onlineSet);
    if (hydrated) result.push(hydrated);
  }
  return result;
}

export function getVisibleUpdates(
  viewerUserId: string,
  onlineSet?: Set<string>
): StatusUpdateRecord[] {
  const now = Date.now();
  const blocked = new Set(getBlockedUserIds(viewerUserId));
  const rows = db
    .prepare(
      `SELECT * FROM status_updates WHERE expires_at > ? ORDER BY created_at DESC LIMIT 100`
    )
    .all(now);
  const result: StatusUpdateRecord[] = [];
  for (const r of rows) {
    const uid = String(r.user_id);
    if (uid !== viewerUserId && blocked.has(uid)) continue;
    const user = getUserById(uid, onlineSet);
    if (!user) continue;
    const viewerIds = db
      .prepare('SELECT viewer_id FROM status_views WHERE status_id = ?')
      .all(String(r.id))
      .map((v) => String(v.viewer_id));
    result.push({
      id: String(r.id),
      userId: uid,
      user,
      type: String(r.type) as 'text' | 'image',
      content: String(r.content),
      bgTone: String(r.bg_tone),
      imageStorageKey: r.image_storage_key ? String(r.image_storage_key) : null,
      audience: String(r.audience) as 'everybody' | 'contacts',
      createdAt: Number(r.created_at),
      expiresAt: Number(r.expires_at),
      viewerIds,
      viewedByMe: viewerIds.includes(viewerUserId),
    });
  }
  return result;
}

export function getUserBackups(userId: string): BackupRecord[] {
  return db
    .prepare('SELECT * FROM backups WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId)
    .map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      scope: String(r.scope) as 'cloud' | 'local',
      sizeBytes: Number(r.size_bytes),
      checksum: String(r.checksum),
      messageCount: Number(r.message_count ?? 0),
      salt: String(r.salt),
      iv: String(r.iv),
      createdAt: Number(r.created_at),
    }));
}

export function recalculateUserQuota(userId: string): number {
  const att = db
    .prepare('SELECT COALESCE(SUM(size_bytes), 0) AS total FROM attachments WHERE uploader_id = ?')
    .get(userId);
  const bk = db
    .prepare('SELECT COALESCE(SUM(size_bytes), 0) AS total FROM backups WHERE user_id = ?')
    .get(userId);
  const total = Number(att?.total ?? 0) + Number(bk?.total ?? 0);
  db.prepare('UPDATE users SET quota_used_bytes = ? WHERE id = ?').run(total, userId);
  return total;
}

export function createSystemMessage(
  conversationId: string,
  senderId: string,
  text: string
): ServerMessage {
  const now = Date.now();
  const conv = db
    .prepare('SELECT last_seq, disappearing_seconds FROM conversations WHERE id = ?')
    .get(conversationId);
  const nextSeq = Number(conv?.last_seq ?? 0) + 1;
  const disSec = Number(conv?.disappearing_seconds ?? 0);
  const expiresAt = disSec > 0 ? now + disSec * 1000 : null;
  const msgId = generateId('msg');
  const clientId = generateId('sys');

  db.prepare(
    `INSERT INTO messages (
      id, conversation_id, server_seq, client_id, sender_id, type,
      ciphertext, iv, sender_public_key, is_plaintext_system, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, 'system', ?, '', '', 1, ?, ?)`
  ).run(msgId, conversationId, nextSeq, clientId, senderId, text, now, expiresAt);

  db.prepare('UPDATE conversations SET last_seq = ?, updated_at = ? WHERE id = ?').run(
    nextSeq,
    now,
    conversationId
  );

  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
  return mapMessageRow(row!);
}
