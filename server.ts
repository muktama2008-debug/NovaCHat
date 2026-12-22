import 'dotenv/config';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { StreamClient } from '@stream-io/node-sdk';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  BLOCKED_EXTENSIONS,
  DEFAULT_QUOTA_BYTES,
  MAX_DOCUMENT_BYTES,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  type InitialSyncPayload,
} from './src/shared/types.ts';
import {
  BACKUPS_DIR,
  BLOBS_DIR,
  buildConversationSummary,
  createSystemMessage,
  db,
  generateId,
  getBlockedUserIds,
  getConversationMessages,
  getConversationParticipants,
  getLatestPublicKey,
  getUserBackups,
  getUserById,
  getUserCalls,
  getUserConversations,
  getUserDevices,
  getUserStarredIds,
  getVisibleUpdates,
  hashToken,
  isBlockedBetween,
  mapUserRow,
  pickAvatarColor,
  pruneExpiredRecords,
  recalculateUserQuota,
  resolveSafeFile,
} from './server/db.ts';
import {
  attachWebSocketServer,
  broadcastToUsers,
  disconnectDeviceSessions,
  getActiveCallsForUser,
  getOnlineUserIds,
  sendToUser,
} from './server/ws.ts';

interface AuthContext {
  userId: string;
  deviceId: string;
  tokenHash: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

const PORT = Number(process.env.PORT ?? 3000);
const OTP_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LINK_CODE_TTL_MS = 10 * 60 * 1000;

const otpRateBuckets = new Map<string, number[]>();

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const history = (otpRateBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (history.length >= maxRequests) return false;
  history.push(now);
  otpRateBuckets.set(key, history);
  return true;
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT s.user_id, s.device_id, s.expires_at, s.revoked_at, d.revoked_at AS dev_revoked
       FROM sessions s
       INNER JOIN devices d ON d.id = s.device_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash);

  if (
    !row ||
    row.revoked_at ||
    row.dev_revoked ||
    Number(row.expires_at) <= Date.now()
  ) {
    res.status(401).json({ error: 'Session expired or revoked' });
    return;
  }

  req.auth = {
    userId: String(row.user_id),
    deviceId: String(row.device_id),
    tokenHash,
  };
  next();
}

function normalizeIdentifier(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.includes('@')) return trimmed;
  return trimmed.replace(/[\s()-]/g, '');
}

function hasUnsafeExtension(fileName: string): boolean {
  const ext = path.extname(fileName).toLowerCase();
  return BLOCKED_EXTENSIONS.has(ext);
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, serverTime: Date.now() });
});

// ─── Auth & Device Linking ───

const requestOtpSchema = z.object({
  identifier: z.string().min(4).max(120),
});

app.post('/api/auth/request-otp', (req, res) => {
  const parsed = requestOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email address or phone number' });
    return;
  }

  const identifier = normalizeIdentifier(parsed.data.identifier);
  const emailLike = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
  const phoneLike = /^\+?\d{7,15}$/.test(identifier);
  if (!emailLike && !phoneLike) {
    res.status(400).json({ error: 'Enter a valid email address or phone number (7–15 digits)' });
    return;
  }

  const ip = req.ip ?? 'local';
  if (!checkRateLimit(`otp:${ip}:${identifier}`, 6, 60_000)) {
    res.status(429).json({ error: 'Too many code requests. Please wait a minute.' });
    return;
  }

  const code = String(crypto.randomInt(100000, 999999));
  const now = Date.now();
  db.prepare(
    `INSERT INTO otp_challenges (identifier, code_hash, expires_at, attempts, created_at)
     VALUES (?, ?, ?, 0, ?)
     ON CONFLICT(identifier) DO UPDATE SET
       code_hash = excluded.code_hash,
       expires_at = excluded.expires_at,
       attempts = 0,
       created_at = excluded.created_at`
  ).run(identifier, hashToken(code), now + OTP_TTL_MS, now);

  const existingUser = db
    .prepare('SELECT display_name FROM users WHERE identifier = ?')
    .get(identifier);

  res.json({
    ok: true,
    identifier,
    isExistingUser: Boolean(existingUser),
    expiresInSec: OTP_TTL_MS / 1000,
    previewCode: code,
  });
});

const verifyOtpSchema = z.object({
  identifier: z.string().min(4).max(120),
  code: z.string().regex(/^\d{6}$/),
  displayName: z.string().min(1).max(60).optional(),
  deviceLabel: z.string().min(1).max(60).default('Web Browser'),
  platform: z.enum(['windows', 'android', 'web']).default('web'),
  publicKey: z.string().min(20).max(4096),
});

app.post('/api/auth/verify-otp', (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Check your verification code and try again' });
    return;
  }

  const identifier = normalizeIdentifier(parsed.data.identifier);
  const challenge = db
    .prepare('SELECT * FROM otp_challenges WHERE identifier = ?')
    .get(identifier);

  if (!challenge || Number(challenge.expires_at) <= Date.now()) {
    res.status(400).json({ error: 'Verification code expired. Request a new code.' });
    return;
  }

  if (Number(challenge.attempts) >= 5) {
    res.status(429).json({ error: 'Too many failed attempts. Request a new code.' });
    return;
  }

  const expectedHash = String(challenge.code_hash);
  const providedHash = hashToken(parsed.data.code);
  const valid =
    expectedHash.length === providedHash.length &&
    crypto.timingSafeEqual(Buffer.from(expectedHash), Buffer.from(providedHash));

  if (!valid) {
    db.prepare('UPDATE otp_challenges SET attempts = attempts + 1 WHERE identifier = ?').run(
      identifier
    );
    res.status(401).json({ error: 'Incorrect verification code' });
    return;
  }

  db.prepare('DELETE FROM otp_challenges WHERE identifier = ?').run(identifier);

  const now = Date.now();
  let userRow = db.prepare('SELECT * FROM users WHERE identifier = ?').get(identifier);
  let userId: string;
  if (!userRow) {
    userId = generateId('usr');
    const fallbackName = identifier.includes('@')
      ? identifier.split('@')[0].replace(/[._-]+/g, ' ')
      : `User ${identifier.slice(-4)}`;
    const displayName = (parsed.data.displayName?.trim() || fallbackName).slice(0, 60);
    db.prepare(
      `INSERT INTO users (id, identifier, display_name, avatar_color, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(userId, identifier, displayName, pickAvatarColor(userId), now, now);
    userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  } else {
    userId = String(userRow.id);
    if (parsed.data.displayName?.trim()) {
      db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(
        parsed.data.displayName.trim().slice(0, 60),
        userId
      );
    }
  }

  const deviceId = generateId('dev');
  db.prepare(
    `INSERT INTO devices (id, user_id, label, platform, public_key, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    deviceId,
    userId,
    parsed.data.deviceLabel,
    parsed.data.platform,
    parsed.data.publicKey,
    now,
    now
  );

  const rawToken = crypto.randomBytes(32).toString('base64url');
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, device_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(hashToken(rawToken), userId, deviceId, now, now + SESSION_TTL_MS);

  res.json({
    token: rawToken,
    user: getUserById(userId, getOnlineUserIds()),
    deviceId,
  });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  const now = Date.now();
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').run(
    now,
    req.auth!.tokenHash
  );
  res.json({ ok: true });
});

app.post('/api/devices/link-code', requireAuth, (req, res) => {
  const code = String(crypto.randomInt(100000, 999999));
  const now = Date.now();
  db.prepare(
    `INSERT INTO link_codes (code, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`
  ).run(code, req.auth!.userId, now + LINK_CODE_TTL_MS, now);
  res.json({ code, expiresAt: now + LINK_CODE_TTL_MS });
});

const redeemLinkSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
  deviceLabel: z.string().min(1).max(60).default('Linked Browser'),
  platform: z.enum(['windows', 'android', 'web']).default('web'),
  publicKey: z.string().min(20).max(4096),
});

app.post('/api/devices/link-redeem', (req, res) => {
  const parsed = redeemLinkSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid 6-digit linking code' });
    return;
  }

  const row = db
    .prepare('SELECT * FROM link_codes WHERE code = ? AND used_at IS NULL')
    .get(parsed.data.code);
  if (!row || Number(row.expires_at) <= Date.now()) {
    res.status(400).json({ error: 'Linking code is invalid or expired' });
    return;
  }

  const now = Date.now();
  const userId = String(row.user_id);
  db.prepare('UPDATE link_codes SET used_at = ? WHERE code = ?').run(now, parsed.data.code);

  const deviceId = generateId('dev');
  db.prepare(
    `INSERT INTO devices (id, user_id, label, platform, public_key, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(deviceId, userId, parsed.data.deviceLabel, parsed.data.platform, parsed.data.publicKey, now, now);

  const rawToken = crypto.randomBytes(32).toString('base64url');
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, device_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(hashToken(rawToken), userId, deviceId, now, now + SESSION_TTL_MS);

  sendToUser(userId, { type: 'devices:updated' });

  res.json({
    token: rawToken,
    user: getUserById(userId, getOnlineUserIds()),
    deviceId,
  });
});

// ─── Initial & Delta Sync ───

app.get('/api/sync/initial', requireAuth, (req, res) => {
  pruneExpiredRecords();
  const userId = req.auth!.userId;
  const deviceId = req.auth!.deviceId;
  const onlineSet = getOnlineUserIds();
  const user = getUserById(userId, onlineSet);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const devices = getUserDevices(userId, deviceId);
  const currentDevice = devices.find((d) => d.id === deviceId) ?? devices[0];

  const allUserRows = db
    .prepare('SELECT * FROM users WHERE id != ? ORDER BY display_name ASC')
    .all(userId);
  const contacts = allUserRows.map((r) =>
    mapUserRow(r, onlineSet, getLatestPublicKey(String(r.id)))
  );

  const conversations = getUserConversations(userId, onlineSet);
  const messagesByConversation: Record<string, ReturnType<typeof getConversationMessages>> = {};
  for (const conv of conversations) {
    messagesByConversation[conv.id] = getConversationMessages(conv.id, userId, 0, 250);
  }

  const payload: InitialSyncPayload = {
    user,
    device: currentDevice,
    devices,
    contacts,
    blockedUserIds: getBlockedUserIds(userId),
    conversations,
    messagesByConversation,
    starredMessageIds: getUserStarredIds(userId),
    calls: getUserCalls(userId, onlineSet),
    updates: getVisibleUpdates(userId, onlineSet),
    backups: getUserBackups(userId),
    serverTime: Date.now(),
    activeCalls: getActiveCallsForUser(userId),
  };

  res.json(payload);
});

app.get('/api/sync/delta', requireAuth, (req, res) => {
  const userId = req.auth!.userId;
  const conversationId = String(req.query.conversationId ?? '');
  const sinceSeq = Math.max(0, Number(req.query.sinceSeq ?? 0));
  if (!conversationId) {
    res.status(400).json({ error: 'conversationId is required' });
    return;
  }
  const part = db
    .prepare(
      'SELECT 1 FROM participants WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL'
    )
    .get(conversationId, userId);
  if (!part) {
    res.status(403).json({ error: 'Not a member of this conversation' });
    return;
  }
  const messages = getConversationMessages(conversationId, userId, sinceSeq, 300);
  res.json({ messages, serverTime: Date.now() });
});

// ─── Profile, Devices & Account ───

const profilePatchSchema = z.object({
  displayName: z.string().min(1).max(60).optional(),
  bio: z.string().max(180).optional(),
  avatarColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  lastSeenVisibility: z.enum(['everybody', 'contacts', 'nobody']).optional(),
  readReceiptsEnabled: z.boolean().optional(),
  defaultDisappearing: z.union([z.literal(0), z.literal(86400), z.literal(604800), z.literal(7776000)]).optional(),
});

app.patch('/api/profile', requireAuth, (req, res) => {
  const parsed = profilePatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update' });
    return;
  }
  const userId = req.auth!.userId;
  const p = parsed.data;
  if (p.displayName !== undefined) {
    db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(p.displayName.trim(), userId);
  }
  if (p.bio !== undefined) {
    db.prepare('UPDATE users SET bio = ? WHERE id = ?').run(p.bio.trim(), userId);
  }
  if (p.avatarColor !== undefined) {
    db.prepare('UPDATE users SET avatar_color = ? WHERE id = ?').run(p.avatarColor, userId);
  }
  if (p.lastSeenVisibility !== undefined) {
    db.prepare('UPDATE users SET last_seen_visibility = ? WHERE id = ?').run(
      p.lastSeenVisibility,
      userId
    );
  }
  if (p.readReceiptsEnabled !== undefined) {
    db.prepare('UPDATE users SET read_receipts_enabled = ? WHERE id = ?').run(
      p.readReceiptsEnabled ? 1 : 0,
      userId
    );
  }
  if (p.defaultDisappearing !== undefined) {
    db.prepare('UPDATE users SET default_disappearing = ? WHERE id = ?').run(
      p.defaultDisappearing,
      userId
    );
  }

  const updated = getUserById(userId, getOnlineUserIds());
  res.json({ user: updated });
});

app.get('/api/devices', requireAuth, (req, res) => {
  res.json({ devices: getUserDevices(req.auth!.userId, req.auth!.deviceId) });
});

app.patch('/api/devices/:id', requireAuth, (req, res) => {
  const label = String(req.body?.label ?? '').trim().slice(0, 60);
  if (!label) {
    res.status(400).json({ error: 'Device name is required' });
    return;
  }
  db.prepare('UPDATE devices SET label = ? WHERE id = ? AND user_id = ?').run(
    label,
    req.params.id,
    req.auth!.userId
  );
  res.json({ devices: getUserDevices(req.auth!.userId, req.auth!.deviceId) });
});

app.delete('/api/devices/:id', requireAuth, (req, res) => {
  const deviceId = String(req.params.id);
  const userId = req.auth!.userId;
  const now = Date.now();
  const result = db
    .prepare('UPDATE devices SET revoked_at = ? WHERE id = ? AND user_id = ?')
    .run(now, deviceId, userId);
  if (Number(result.changes) === 0) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE device_id = ? AND user_id = ?').run(
    now,
    deviceId,
    userId
  );
  disconnectDeviceSessions(userId, deviceId);
  res.json({ ok: true, devices: getUserDevices(userId, req.auth!.deviceId) });
});

app.delete('/api/account', requireAuth, (req, res) => {
  const userId = req.auth!.userId;
  const devices = getUserDevices(userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  for (const d of devices) {
    disconnectDeviceSessions(userId, d.id);
  }
  res.json({ ok: true });
});

// ─── Contacts & Blocking ───

app.get('/api/contacts', requireAuth, (req, res) => {
  const onlineSet = getOnlineUserIds();
  const rows = db
    .prepare('SELECT * FROM users WHERE id != ? ORDER BY display_name ASC')
    .all(req.auth!.userId);
  res.json({
    contacts: rows.map((r) => mapUserRow(r, onlineSet, getLatestPublicKey(String(r.id)))),
  });
});

app.post('/api/contacts/lookup', requireAuth, (req, res) => {
  const identifier = normalizeIdentifier(String(req.body?.identifier ?? ''));
  if (!identifier) {
    res.status(400).json({ error: 'Enter an email or phone number' });
    return;
  }
  const row = db.prepare('SELECT * FROM users WHERE identifier = ?').get(identifier);
  if (!row) {
    res.status(404).json({ error: 'No NOVA account found with that identifier' });
    return;
  }
  res.json({ user: mapUserRow(row, getOnlineUserIds(), getLatestPublicKey(String(row.id))) });
});

app.post('/api/blocks', requireAuth, (req, res) => {
  const blockedId = String(req.body?.userId ?? '');
  if (!blockedId || blockedId === req.auth!.userId) {
    res.status(400).json({ error: 'Invalid user to block' });
    return;
  }
  db.prepare(
    'INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)'
  ).run(req.auth!.userId, blockedId, Date.now());
  res.json({ blockedUserIds: getBlockedUserIds(req.auth!.userId) });
});

app.delete('/api/blocks/:userId', requireAuth, (req, res) => {
  db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(
    req.auth!.userId,
    req.params.userId
  );
  res.json({ blockedUserIds: getBlockedUserIds(req.auth!.userId) });
});

// ─── Conversations & Groups ───

app.post('/api/conversations/direct', requireAuth, (req, res) => {
  const userId = req.auth!.userId;
  const peerId = String(req.body?.peerId ?? '');
  if (!peerId) {
    res.status(400).json({ error: 'peerId required' });
    return;
  }
  const peer = getUserById(peerId);
  if (!peer) {
    res.status(404).json({ error: 'Contact not found' });
    return;
  }

  // Find existing direct conversation between these two users
  let convId: string | null = null;
  if (peerId === userId) {
    const existingSelf = db
      .prepare(
        `SELECT c.id FROM conversations c
         INNER JOIN participants p ON p.conversation_id = c.id
         WHERE c.type = 'direct' AND p.user_id = ?
         GROUP BY c.id HAVING COUNT(*) = 1`
      )
      .get(userId);
    if (existingSelf) convId = String(existingSelf.id);
  } else {
    const existing = db
      .prepare(
        `SELECT c.id FROM conversations c
         INNER JOIN participants p1 ON p1.conversation_id = c.id AND p1.user_id = ? AND p1.left_at IS NULL
         INNER JOIN participants p2 ON p2.conversation_id = c.id AND p2.user_id = ? AND p2.left_at IS NULL
         WHERE c.type = 'direct'
         LIMIT 1`
      )
      .get(userId, peerId);
    if (existing) convId = String(existing.id);
  }

  if (!convId) {
    convId = generateId('conv');
    const now = Date.now();
    const me = getUserById(userId);
    const defaultDis = me?.defaultDisappearing ?? 0;

    db.prepare(
      `INSERT INTO conversations (id, type, title, description, avatar_color, disappearing_seconds, last_seq, created_by, created_at, updated_at)
       VALUES (?, 'direct', '', '', ?, ?, 0, ?, ?, ?)`
    ).run(convId, peer.avatarColor, defaultDis, userId, now, now);

    db.prepare(
      `INSERT INTO participants (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`
    ).run(convId, userId, now);
    if (peerId !== userId) {
      db.prepare(
        `INSERT INTO participants (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`
      ).run(convId, peerId, now);
    }
  }

  const onlineSet = getOnlineUserIds();
  const summary = buildConversationSummary(convId, userId, onlineSet);
  const peerSummary = peerId !== userId ? buildConversationSummary(convId, peerId, onlineSet) : null;
  if (peerSummary) {
    sendToUser(peerId, { type: 'conversation:updated', conversation: peerSummary });
  }
  res.json({ conversation: summary });
});

const createGroupSchema = z.object({
  title: z.string().min(1).max(80),
  description: z.string().max(240).optional(),
  memberIds: z.array(z.string()).default([]),
  disappearingSeconds: z.union([z.literal(0), z.literal(86400), z.literal(604800), z.literal(7776000)]).default(0),
});

app.post('/api/conversations/group', requireAuth, (req, res) => {
  const parsed = createGroupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid group name' });
    return;
  }

  const userId = req.auth!.userId;
  const now = Date.now();
  const convId = generateId('grp');
  const memberIds = Array.from(new Set(parsed.data.memberIds)).filter((id) => id !== userId);

  db.prepare(
    `INSERT INTO conversations (id, type, title, description, avatar_color, disappearing_seconds, last_seq, created_by, created_at, updated_at)
     VALUES (?, 'group', ?, ?, ?, ?, 0, ?, ?, ?)`
  ).run(
    convId,
    parsed.data.title.trim(),
    (parsed.data.description ?? '').trim(),
    pickAvatarColor(convId),
    parsed.data.disappearingSeconds,
    userId,
    now,
    now
  );

  db.prepare(
    `INSERT INTO participants (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`
  ).run(convId, userId, now);

  for (const mid of memberIds) {
    if (!getUserById(mid)) continue;
    db.prepare(
      `INSERT OR IGNORE INTO participants (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`
    ).run(convId, mid, now);
  }

  const creator = getUserById(userId);
  const sysMsg = createSystemMessage(
    convId,
    userId,
    `${creator?.displayName ?? 'Someone'} created group "${parsed.data.title.trim()}"`
  );

  const onlineSet = getOnlineUserIds();
  const allMemberIds = [userId, ...memberIds];
  for (const uid of allMemberIds) {
    const convSum = buildConversationSummary(convId, uid, onlineSet);
    if (convSum) {
      sendToUser(uid, { type: 'conversation:updated', conversation: convSum });
      sendToUser(uid, { type: 'message:new', message: sysMsg });
    }
  }

  res.json({ conversation: buildConversationSummary(convId, userId, onlineSet) });
});

app.patch('/api/conversations/:id', requireAuth, (req, res) => {
  const convId = String(req.params.id);
  const userId = req.auth!.userId;
  const part = db
    .prepare(
      'SELECT role FROM participants WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL'
    )
    .get(convId, userId);
  if (!part) {
    res.status(403).json({ error: 'Not a member' });
    return;
  }

  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(convId);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }

  if (conv.type === 'group' && req.body.title !== undefined && part.role === 'member') {
    res.status(403).json({ error: 'Only admins can edit group info' });
    return;
  }

  const actor = getUserById(userId);
  let sysMsg = null;

  if (conv.type === 'group' && typeof req.body.title === 'string' && req.body.title.trim()) {
    db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?').run(
      req.body.title.trim().slice(0, 80),
      Date.now(),
      convId
    );
    sysMsg = createSystemMessage(
      convId,
      userId,
      `${actor?.displayName ?? 'Someone'} renamed the group to "${req.body.title.trim().slice(0, 80)}"`
    );
  }
  if (conv.type === 'group' && typeof req.body.description === 'string') {
    db.prepare('UPDATE conversations SET description = ?, updated_at = ? WHERE id = ?').run(
      req.body.description.trim().slice(0, 240),
      Date.now(),
      convId
    );
  }
  if ([0, 86400, 604800, 7776000].includes(Number(req.body.disappearingSeconds))) {
    const dis = Number(req.body.disappearingSeconds);
    db.prepare('UPDATE conversations SET disappearing_seconds = ?, updated_at = ? WHERE id = ?').run(
      dis,
      Date.now(),
      convId
    );
    const label =
      dis === 0 ? 'off' : dis === 86400 ? '24 hours' : dis === 604800 ? '7 days' : '90 days';
    sysMsg = createSystemMessage(
      convId,
      userId,
      `${actor?.displayName ?? 'Someone'} turned disappearing messages ${label}`
    );
  }

  const onlineSet = getOnlineUserIds();
  const participants = getConversationParticipants(convId, onlineSet);
  for (const p of participants) {
    const summary = buildConversationSummary(convId, p.userId, onlineSet);
    if (summary) sendToUser(p.userId, { type: 'conversation:updated', conversation: summary });
    if (sysMsg) sendToUser(p.userId, { type: 'message:new', message: sysMsg });
  }

  res.json({ conversation: buildConversationSummary(convId, userId, onlineSet) });
});

app.post('/api/conversations/:id/mute', requireAuth, (req, res) => {
  const convId = String(req.params.id);
  const durationMs = Number(req.body?.durationMs ?? 0);
  const mutedUntil = durationMs > 0 ? (durationMs === -1 ? 4102444800000 : Date.now() + durationMs) : null;
  db.prepare(
    'UPDATE participants SET muted_until = ? WHERE conversation_id = ? AND user_id = ?'
  ).run(mutedUntil, convId, req.auth!.userId);
  res.json({ conversation: buildConversationSummary(convId, req.auth!.userId, getOnlineUserIds()) });
});

app.post('/api/conversations/:id/pin', requireAuth, (req, res) => {
  const convId = String(req.params.id);
  const pinned = Boolean(req.body?.pinned);
  const pinnedAt = pinned ? Date.now() : null;
  db.prepare(
    'UPDATE participants SET pinned_at = ? WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL'
  ).run(pinnedAt, convId, req.auth!.userId);
  sendToUser(req.auth!.userId, { type: 'conversation:pinned', conversationId: convId, pinnedAt });
  res.json({ conversation: buildConversationSummary(convId, req.auth!.userId, getOnlineUserIds()) });
});

app.post('/api/conversations/:id/archive', requireAuth, (req, res) => {
  const convId = String(req.params.id);
  const archived = Boolean(req.body?.archived);
  const archivedAt = archived ? Date.now() : null;
  db.prepare(
    'UPDATE participants SET archived_at = ? WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL'
  ).run(archivedAt, convId, req.auth!.userId);
  sendToUser(req.auth!.userId, { type: 'conversation:archived', conversationId: convId, archivedAt });
  res.json({ conversation: buildConversationSummary(convId, req.auth!.userId, getOnlineUserIds()) });
});

app.post('/api/conversations/:id/mark-read', requireAuth, (req, res) => {
  const convId = String(req.params.id);
  const conv = db.prepare('SELECT last_seq FROM conversations WHERE id = ?').get(convId);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO read_state (conversation_id, user_id, last_delivered_seq, last_read_seq, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET
       last_delivered_seq = MAX(last_delivered_seq, excluded.last_delivered_seq),
       last_read_seq = MAX(last_read_seq, excluded.last_read_seq),
       updated_at = excluded.updated_at`
  ).run(convId, req.auth!.userId, Number(conv.last_seq), Number(conv.last_seq), now);
  res.json({ conversation: buildConversationSummary(convId, req.auth!.userId, getOnlineUserIds()) });
});

app.post('/api/conversations/:id/mark-unread', requireAuth, (req, res) => {
  const convId = String(req.params.id);
  const lastOther = db
    .prepare(
      'SELECT server_seq FROM messages WHERE conversation_id = ? AND sender_id != ? ORDER BY server_seq DESC LIMIT 1'
    )
    .get(convId, req.auth!.userId);
  const newSeq = lastOther ? Math.max(0, Number(lastOther.server_seq) - 1) : 0;
  db.prepare(
    `INSERT INTO read_state (conversation_id, user_id, last_delivered_seq, last_read_seq, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET
       last_read_seq = excluded.last_read_seq,
       updated_at = excluded.updated_at`
  ).run(convId, req.auth!.userId, newSeq, newSeq, Date.now());
  res.json({ conversation: buildConversationSummary(convId, req.auth!.userId, getOnlineUserIds()) });
});

app.post('/api/conversations/:id/participants', requireAuth, (req, res) => {
  const convId = String(req.params.id);
  const userId = req.auth!.userId;
  const targetUserId = String(req.body?.userId ?? '');

  const actorPart = db
    .prepare('SELECT role FROM participants WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL')
    .get(convId, userId);
  if (!actorPart || (actorPart.role !== 'owner' && actorPart.role !== 'admin')) {
    res.status(403).json({ error: 'Only admins can add members' });
    return;
  }
  const targetUser = getUserById(targetUserId);
  if (!targetUser) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO participants (conversation_id, user_id, role, joined_at, left_at)
     VALUES (?, ?, 'member', ?, NULL)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET left_at = NULL, joined_at = excluded.joined_at`
  ).run(convId, targetUserId, now);

  const actor = getUserById(userId);
  const sysMsg = createSystemMessage(
    convId,
    userId,
    `${actor?.displayName ?? 'Admin'} added ${targetUser.displayName}`
  );
  const onlineSet = getOnlineUserIds();
  const participants = getConversationParticipants(convId, onlineSet);
  for (const p of participants) {
    sendToUser(p.userId, {
      type: 'conversation:updated',
      conversation: buildConversationSummary(convId, p.userId, onlineSet),
    });
    sendToUser(p.userId, { type: 'message:new', message: sysMsg });
  }
  res.json({ conversation: buildConversationSummary(convId, userId, onlineSet) });
});

app.patch('/api/conversations/:id/participants/:targetId', requireAuth, (req, res) => {
  const convId = String(req.params.id);
  const targetId = String(req.params.targetId);
  const role = req.body?.role === 'admin' ? 'admin' : 'member';

  const actorPart = db
    .prepare('SELECT role FROM participants WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL')
    .get(convId, req.auth!.userId);
  if (!actorPart || actorPart.role !== 'owner') {
    res.status(403).json({ error: 'Only the group owner can change admin roles' });
    return;
  }
  db.prepare(
    `UPDATE participants SET role = ? WHERE conversation_id = ? AND user_id = ? AND role != 'owner'`
  ).run(role, convId, targetId);

  const onlineSet = getOnlineUserIds();
  for (const p of getConversationParticipants(convId, onlineSet)) {
    sendToUser(p.userId, {
      type: 'conversation:updated',
      conversation: buildConversationSummary(convId, p.userId, onlineSet),
    });
  }
  res.json({ conversation: buildConversationSummary(convId, req.auth!.userId, onlineSet) });
});

app.delete('/api/conversations/:id/participants/:targetId', requireAuth, (req, res) => {
  const convId = String(req.params.id);
  const targetId = String(req.params.targetId);
  const userId = req.auth!.userId;

  const actorPart = db
    .prepare('SELECT role FROM participants WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL')
    .get(convId, userId);
  if (!actorPart) {
    res.status(403).json({ error: 'Not a member' });
    return;
  }
  const isSelf = targetId === userId;
  if (!isSelf && actorPart.role !== 'owner' && actorPart.role !== 'admin') {
    res.status(403).json({ error: 'Only admins can remove members' });
    return;
  }

  db.prepare('UPDATE participants SET left_at = ? WHERE conversation_id = ? AND user_id = ?').run(
    Date.now(),
    convId,
    targetId
  );

  const targetUser = getUserById(targetId);
  const sysMsg = createSystemMessage(
    convId,
    userId,
    isSelf
      ? `${targetUser?.displayName ?? 'Member'} left the group`
      : `${targetUser?.displayName ?? 'Member'} was removed from the group`
  );

  const onlineSet = getOnlineUserIds();
  sendToUser(targetId, { type: 'conversation:removed', conversationId: convId });
  for (const p of getConversationParticipants(convId, onlineSet)) {
    sendToUser(p.userId, {
      type: 'conversation:updated',
      conversation: buildConversationSummary(convId, p.userId, onlineSet),
    });
    sendToUser(p.userId, { type: 'message:new', message: sysMsg });
  }
  res.json({ ok: true });
});

app.post('/api/conversations/:id/invites', requireAuth, (req, res) => {
  const convId = String(req.params.id);
  const userId = req.auth!.userId;
  const part = db
    .prepare('SELECT role FROM participants WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL')
    .get(convId, userId);
  if (!part || (part.role !== 'owner' && part.role !== 'admin')) {
    res.status(403).json({ error: 'Only admins can manage invite links' });
    return;
  }
  const code = crypto.randomBytes(6).toString('base64url');
  const maxUses = req.body?.maxUses ? Number(req.body.maxUses) : null;
  const expiresHours = req.body?.expiresHours ? Number(req.body.expiresHours) : 168;
  const expiresAt = expiresHours > 0 ? Date.now() + expiresHours * 3600_000 : null;
  db.prepare(
    `INSERT INTO invite_links (code, conversation_id, created_by, expires_at, max_uses, uses, revoked, created_at)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?)`
  ).run(code, convId, userId, expiresAt, maxUses, Date.now());
  res.json({ conversation: buildConversationSummary(convId, userId, getOnlineUserIds()) });
});

app.delete('/api/invites/:code', requireAuth, (req, res) => {
  const row = db
    .prepare('SELECT conversation_id FROM invite_links WHERE code = ?')
    .get(String(req.params.code));
  if (!row) {
    res.status(404).json({ error: 'Invite not found' });
    return;
  }
  const convId = String(row.conversation_id);
  const part = db
    .prepare('SELECT role FROM participants WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL')
    .get(convId, req.auth!.userId);
  if (!part || (part.role !== 'owner' && part.role !== 'admin')) {
    res.status(403).json({ error: 'Not authorized' });
    return;
  }
  db.prepare('UPDATE invite_links SET revoked = 1 WHERE code = ?').run(String(req.params.code));
  res.json({ conversation: buildConversationSummary(convId, req.auth!.userId, getOnlineUserIds()) });
});

app.post('/api/invites/:code/join', requireAuth, (req, res) => {
  const code = String(req.params.code).trim();
  const inv = db.prepare('SELECT * FROM invite_links WHERE code = ?').get(code);
  if (!inv || inv.revoked) {
    res.status(404).json({ error: 'Invite link is invalid or revoked' });
    return;
  }
  if (inv.expires_at && Number(inv.expires_at) <= Date.now()) {
    res.status(400).json({ error: 'Invite link has expired' });
    return;
  }
  if (inv.max_uses && Number(inv.uses) >= Number(inv.max_uses)) {
    res.status(400).json({ error: 'Invite link usage limit reached' });
    return;
  }
  const convId = String(inv.conversation_id);
  const userId = req.auth!.userId;
  const now = Date.now();
  db.prepare(
    `INSERT INTO participants (conversation_id, user_id, role, joined_at, left_at)
     VALUES (?, ?, 'member', ?, NULL)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET left_at = NULL, joined_at = excluded.joined_at`
  ).run(convId, userId, now);
  db.prepare('UPDATE invite_links SET uses = uses + 1 WHERE code = ?').run(code);

  const actor = getUserById(userId);
  const sysMsg = createSystemMessage(convId, userId, `${actor?.displayName ?? 'Member'} joined via invite link`);
  const onlineSet = getOnlineUserIds();
  for (const p of getConversationParticipants(convId, onlineSet)) {
    sendToUser(p.userId, {
      type: 'conversation:updated',
      conversation: buildConversationSummary(convId, p.userId, onlineSet),
    });
    sendToUser(p.userId, { type: 'message:new', message: sysMsg });
  }
  res.json({ conversation: buildConversationSummary(convId, userId, onlineSet) });
});

app.post('/api/conversations/:id/clear', requireAuth, (req, res) => {
  const convId = String(req.params.id);
  const userId = req.auth!.userId;
  const msgs = db.prepare('SELECT id FROM messages WHERE conversation_id = ?').all(convId);
  const now = Date.now();
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO deleted_for_me (user_id, message_id, created_at) VALUES (?, ?, ?)'
  );
  for (const m of msgs) {
    stmt.run(userId, String(m.id), now);
  }
  res.json({ ok: true });
});

// ─── Stars & Delete for me ───

app.post('/api/stars/:messageId', requireAuth, (req, res) => {
  db.prepare('INSERT OR IGNORE INTO stars (user_id, message_id, created_at) VALUES (?, ?, ?)').run(
    req.auth!.userId,
    String(req.params.messageId),
    Date.now()
  );
  res.json({ starredMessageIds: getUserStarredIds(req.auth!.userId) });
});

app.delete('/api/stars/:messageId', requireAuth, (req, res) => {
  db.prepare('DELETE FROM stars WHERE user_id = ? AND message_id = ?').run(
    req.auth!.userId,
    String(req.params.messageId)
  );
  res.json({ starredMessageIds: getUserStarredIds(req.auth!.userId) });
});

app.post('/api/messages/:messageId/delete-for-me', requireAuth, (req, res) => {
  db.prepare(
    'INSERT OR IGNORE INTO deleted_for_me (user_id, message_id, created_at) VALUES (?, ?, ?)'
  ).run(req.auth!.userId, String(req.params.messageId), Date.now());
  res.json({ ok: true });
});

// ─── Chunked Resumable Encrypted Media Uploads ───

const initUploadSchema = z.object({
  fileName: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(120),
  totalSize: z.number().int().positive(),
  kind: z.enum(['image', 'video', 'voice', 'document']),
});

app.post('/api/uploads/init', requireAuth, (req, res) => {
  const parsed = initUploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid upload metadata' });
    return;
  }

  const { fileName, mimeType, totalSize, kind } = parsed.data;
  if (fileName.includes('\0')) {
    res.status(400).json({ error: 'Invalid file name' });
    return;
  }

  const maxLimit =
    kind === 'image'
      ? MAX_IMAGE_BYTES
      : kind === 'video'
        ? MAX_VIDEO_BYTES
        : MAX_DOCUMENT_BYTES;
  if (totalSize > maxLimit) {
    res.status(400).json({ error: `File exceeds the ${Math.round(maxLimit / 1024 / 1024)} MB limit` });
    return;
  }

  const user = getUserById(req.auth!.userId);
  const limit = user?.quotaLimitBytes ?? DEFAULT_QUOTA_BYTES;
  const used = user?.quotaUsedBytes ?? 0;
  if (used + totalSize > limit) {
    res.status(413).json({
      error: 'Storage quota exceeded. Free up space in Settings > Storage & Data. Text messages still work.',
    });
    return;
  }

  const uploadId = generateId('upl');
  const storageKey = `${uploadId}.enc`;
  const target = resolveSafeFile(BLOBS_DIR, storageKey);
  if (!target) {
    res.status(500).json({ error: 'Invalid storage path' });
    return;
  }
  fs.writeFileSync(target, Buffer.alloc(0));

  db.prepare(
    `INSERT INTO upload_sessions (id, uploader_id, file_name, mime_type, total_size, received_bytes, storage_key, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
  ).run(uploadId, req.auth!.userId, fileName, mimeType, totalSize, storageKey, Date.now());

  res.json({ uploadId, storageKey });
});

app.get('/api/uploads/:id/status', requireAuth, (req, res) => {
  const uploadId = String(req.params.id);
  const session = db
    .prepare('SELECT received_bytes, total_size, storage_key FROM upload_sessions WHERE id = ? AND uploader_id = ?')
    .get(uploadId, req.auth!.userId);
  if (!session) {
    res.status(404).json({ error: 'Upload session not found' });
    return;
  }
  const target = resolveSafeFile(BLOBS_DIR, String(session.storage_key));
  const diskSize = target && fs.existsSync(target) ? fs.statSync(target).size : 0;
  res.json({
    receivedBytes: Math.max(Number(session.received_bytes), diskSize),
    totalSize: Number(session.total_size),
  });
});

app.put(
  '/api/uploads/:id/chunk',
  requireAuth,
  express.raw({ type: 'application/octet-stream', limit: '8mb' }),
  (req, res) => {
    const uploadId = String(req.params.id);
    const session = db
      .prepare('SELECT * FROM upload_sessions WHERE id = ? AND uploader_id = ?')
      .get(uploadId, req.auth!.userId);
    if (!session) {
      res.status(404).json({ error: 'Upload session not found' });
      return;
    }

    const target = resolveSafeFile(BLOBS_DIR, String(session.storage_key));
    if (!target) {
      res.status(500).json({ error: 'Storage path error' });
      return;
    }

    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length === 0) {
      res.status(400).json({ error: 'Empty chunk' });
      return;
    }

    const offsetHeader = req.headers['x-chunk-offset'];
    const currentReceived = Number(session.received_bytes);
    const offset =
      typeof offsetHeader === 'string' && /^\d+$/.test(offsetHeader)
        ? Number(offsetHeader)
        : currentReceived;

    if (offset < 0 || offset + buf.length > Number(session.total_size) + 1024 * 1024) {
      res.status(400).json({ error: 'Chunk exceeds declared upload size' });
      return;
    }

    const fd = fs.openSync(target, fs.existsSync(target) ? 'r+' : 'w+');
    try {
      fs.writeSync(fd, buf, 0, buf.length, offset);
    } finally {
      fs.closeSync(fd);
    }

    const newReceived = Math.max(currentReceived, offset + buf.length);
    db.prepare('UPDATE upload_sessions SET received_bytes = ? WHERE id = ?').run(
      newReceived,
      uploadId
    );
    res.json({ receivedBytes: newReceived });
  }
);

function hashFileStream(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

app.post('/api/uploads/:id/complete', requireAuth, async (req, res) => {
  const uploadId = String(req.params.id);
  const session = db
    .prepare('SELECT * FROM upload_sessions WHERE id = ? AND uploader_id = ?')
    .get(uploadId, req.auth!.userId);
  if (!session) {
    res.status(404).json({ error: 'Upload session not found' });
    return;
  }

  const target = resolveSafeFile(BLOBS_DIR, String(session.storage_key));
  if (!target || !fs.existsSync(target)) {
    res.status(400).json({ error: 'Uploaded file data missing' });
    return;
  }

  const stat = fs.statSync(target);
  const checksum = await hashFileStream(target);
  const attId = generateId('att');
  const waveformJson = Array.isArray(req.body?.waveform)
    ? JSON.stringify(req.body.waveform.slice(0, 64))
    : null;

  db.prepare(
    `INSERT INTO attachments (
      id, message_id, uploader_id, storage_key, file_name, mime_type, size_bytes,
      checksum, width, height, duration_sec, waveform_json, iv, encrypted_key, thumbnail_data_url, created_at
    ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    attId,
    req.auth!.userId,
    String(session.storage_key),
    String(session.file_name),
    String(session.mime_type),
    stat.size,
    checksum,
    req.body?.width ? Number(req.body.width) : null,
    req.body?.height ? Number(req.body.height) : null,
    req.body?.durationSec ? Number(req.body.durationSec) : null,
    waveformJson,
    req.body?.iv ? String(req.body.iv) : null,
    req.body?.encryptedKey ? String(req.body.encryptedKey) : null,
    typeof req.body?.thumbnailDataUrl === 'string' &&
      req.body.thumbnailDataUrl.startsWith('data:image/')
      ? req.body.thumbnailDataUrl.slice(0, 120000)
      : null,
    Date.now()
  );

  db.prepare('DELETE FROM upload_sessions WHERE id = ?').run(uploadId);
  const quotaUsedBytes = recalculateUserQuota(req.auth!.userId);

  res.json({
    attachment: {
      id: attId,
      storageKey: String(session.storage_key),
      fileName: String(session.file_name),
      mimeType: String(session.mime_type),
      sizeBytes: stat.size,
      checksum,
    },
    quotaUsedBytes,
  });
});

app.get('/api/blobs/:storageKey', requireAuth, (req, res) => {
  const storageKey = String(req.params.storageKey);
  const safePath = resolveSafeFile(BLOBS_DIR, storageKey);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Blob not found' });
    return;
  }

  // Verify user has access to this attachment or status update
  const att = db
    .prepare(
      `SELECT a.uploader_id, a.mime_type, a.file_name, m.conversation_id
       FROM attachments a
       LEFT JOIN messages m ON m.id = a.message_id
       WHERE a.storage_key = ? LIMIT 1`
    )
    .get(storageKey);

  if (att) {
    const isOwner = String(att.uploader_id) === req.auth!.userId;
    if (!isOwner && att.conversation_id) {
      const part = db
        .prepare(
          'SELECT 1 FROM participants WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL'
        )
        .get(String(att.conversation_id), req.auth!.userId);
      if (!part) {
        res.status(403).json({ error: 'Access denied' });
        return;
      }
    }
  }

  const stat = fs.statSync(safePath);
  const totalSize = stat.size;
  const declaredMime = att?.mime_type ? String(att.mime_type).toLowerCase() : '';
  const isSafeInlineMedia =
    (declaredMime.startsWith('image/') && !declaredMime.includes('svg')) ||
    declaredMime.startsWith('video/') ||
    declaredMime.startsWith('audio/');
  const contentType =
    req.query.raw === '1' && isSafeInlineMedia
      ? declaredMime
      : 'application/octet-stream';
  const rangeHeader = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', contentType);
  if (att?.file_name && (req.query.download === '1' || !isSafeInlineMedia)) {
    const safeName = String(att.file_name).replace(/["\r\n]/g, '_');
    const encodedName = encodeURIComponent(String(att.file_name));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeName}"; filename*=UTF-8''${encodedName}`
    );
  }

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(safePath, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(totalSize));
  fs.createReadStream(safePath).pipe(res);
});

app.post('/api/storage/cleanup', requireAuth, (req, res) => {
  const userId = req.auth!.userId;
  const scope = String(req.body?.scope ?? 'backups');
  if (scope === 'backups') {
    const bks = db.prepare('SELECT id, storage_key FROM backups WHERE user_id = ?').all(userId);
    for (const b of bks) {
      const fp = resolveSafeFile(BACKUPS_DIR, String(b.storage_key));
      if (fp && fs.existsSync(fp)) fs.unlinkSync(fp);
    }
    db.prepare('DELETE FROM backups WHERE user_id = ?').run(userId);
  }
  const quotaUsedBytes = recalculateUserQuota(userId);
  res.json({ quotaUsedBytes, backups: getUserBackups(userId) });
});

// ─── Encrypted Cloud Backups ───

app.get('/api/backups', requireAuth, (req, res) => {
  res.json({ backups: getUserBackups(req.auth!.userId) });
});

app.post('/api/backups', requireAuth, (req, res) => {
  const userId = req.auth!.userId;
  const { ciphertextBase64, salt, iv, messageCount } = req.body ?? {};
  if (
    typeof ciphertextBase64 !== 'string' ||
    typeof salt !== 'string' ||
    typeof iv !== 'string'
  ) {
    res.status(400).json({ error: 'Invalid encrypted backup payload' });
    return;
  }

  const buf = Buffer.from(ciphertextBase64, 'base64');
  const user = getUserById(userId);
  if ((user?.quotaUsedBytes ?? 0) + buf.length > (user?.quotaLimitBytes ?? DEFAULT_QUOTA_BYTES)) {
    res.status(413).json({ error: 'Storage quota exceeded for cloud backup' });
    return;
  }

  const id = generateId('bak');
  const storageKey = `${id}.bak`;
  const target = resolveSafeFile(BACKUPS_DIR, storageKey);
  if (!target) {
    res.status(500).json({ error: 'Storage error' });
    return;
  }
  fs.writeFileSync(target, buf);
  const checksum = crypto.createHash('sha256').update(buf).digest('hex');

  db.prepare(
    `INSERT INTO backups (id, user_id, scope, storage_key, size_bytes, checksum, message_count, salt, iv, created_at)
     VALUES (?, ?, 'cloud', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    userId,
    storageKey,
    buf.length,
    checksum,
    Number(messageCount ?? 0),
    salt,
    iv,
    Date.now()
  );

  const quotaUsedBytes = recalculateUserQuota(userId);
  res.json({ backups: getUserBackups(userId), quotaUsedBytes });
});

app.get('/api/backups/:id/download', requireAuth, (req, res) => {
  const row = db
    .prepare('SELECT * FROM backups WHERE id = ? AND user_id = ?')
    .get(String(req.params.id), req.auth!.userId);
  if (!row) {
    res.status(404).json({ error: 'Backup not found' });
    return;
  }
  const target = resolveSafeFile(BACKUPS_DIR, String(row.storage_key));
  if (!target || !fs.existsSync(target)) {
    res.status(404).json({ error: 'Backup file missing' });
    return;
  }
  const ciphertextBase64 = fs.readFileSync(target).toString('base64');
  res.json({
    id: String(row.id),
    salt: String(row.salt),
    iv: String(row.iv),
    checksum: String(row.checksum),
    messageCount: Number(row.message_count ?? 0),
    ciphertextBase64,
    createdAt: Number(row.created_at),
  });
});

app.delete('/api/backups/:id', requireAuth, (req, res) => {
  const row = db
    .prepare('SELECT storage_key FROM backups WHERE id = ? AND user_id = ?')
    .get(String(req.params.id), req.auth!.userId);
  if (!row) {
    res.status(404).json({ error: 'Backup not found' });
    return;
  }
  const target = resolveSafeFile(BACKUPS_DIR, String(row.storage_key));
  if (target && fs.existsSync(target)) fs.unlinkSync(target);
  db.prepare('DELETE FROM backups WHERE id = ? AND user_id = ?').run(
    String(req.params.id),
    req.auth!.userId
  );
  const quotaUsedBytes = recalculateUserQuota(req.auth!.userId);
  res.json({ backups: getUserBackups(req.auth!.userId), quotaUsedBytes });
});

// ─── Updates (Status) ───

app.get('/api/updates', requireAuth, (req, res) => {
  res.json({ updates: getVisibleUpdates(req.auth!.userId, getOnlineUserIds()) });
});

app.post('/api/updates', requireAuth, (req, res) => {
  const userId = req.auth!.userId;
  const content = String(req.body?.content ?? '').trim().slice(0, 500);
  const type = req.body?.type === 'image' ? 'image' : 'text';
  const bgTone = String(req.body?.bgTone ?? '#111827').slice(0, 20);
  const imageStorageKey =
    typeof req.body?.imageStorageKey === 'string' &&
    req.body.imageStorageKey.startsWith('data:image/')
      ? req.body.imageStorageKey.slice(0, 2_000_000)
      : null;

  if (!content && !imageStorageKey) {
    res.status(400).json({ error: 'Add text or an image to share an update' });
    return;
  }
  const now = Date.now();
  const id = generateId('upd');
  db.prepare(
    `INSERT INTO status_updates (id, user_id, type, content, bg_tone, image_storage_key, audience, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, 'everybody', ?, ?)`
  ).run(id, userId, type, content, bgTone, imageStorageKey, now, now + 24 * 3600_000);

  const onlineIds = Array.from(getOnlineUserIds());
  broadcastToUsers(onlineIds, { type: 'updates:changed' });
  res.json({ updates: getVisibleUpdates(userId, getOnlineUserIds()) });
});

app.post('/api/updates/:id/view', requireAuth, (req, res) => {
  db.prepare(
    'INSERT OR IGNORE INTO status_views (status_id, viewer_id, viewed_at) VALUES (?, ?, ?)'
  ).run(String(req.params.id), req.auth!.userId, Date.now());
  res.json({ updates: getVisibleUpdates(req.auth!.userId, getOnlineUserIds()) });
});

app.delete('/api/updates/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM status_updates WHERE id = ? AND user_id = ?').run(
    String(req.params.id),
    req.auth!.userId
  );
  broadcastToUsers(Array.from(getOnlineUserIds()), { type: 'updates:changed' });
  res.json({ updates: getVisibleUpdates(req.auth!.userId, getOnlineUserIds()) });
});

// ─── Calls History ───

app.get('/api/calls', requireAuth, (req, res) => {
  res.json({ calls: getUserCalls(req.auth!.userId, getOnlineUserIds()) });
});

// ─── Official GetStream Video / Audio / Chat Token Integration ───

let cachedStreamClient: StreamClient | null = null;
function getStreamServerClient(): { client: StreamClient; apiKey: string } | null {
  const apiKey = (process.env.STREAM_API_KEY ?? '').trim();
  const apiSecret = (process.env.STREAM_API_SECRET ?? '').trim();
  if (!apiKey || !apiSecret) return null;
  if (!cachedStreamClient) {
    cachedStreamClient = new StreamClient(apiKey, apiSecret);
  }
  return { client: cachedStreamClient, apiKey };
}

function getExternalStreamTokenUrl(): URL | null {
  const raw = (process.env.STREAM_TOKEN_SERVER_URL ?? '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      if (parsed.pathname === '/' || parsed.pathname === '') {
        parsed.pathname = '/token';
      }
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

app.get('/api/stream/status', requireAuth, (_req, res) => {
  const stream = getStreamServerClient();
  const externalUrl = getExternalStreamTokenUrl();
  res.json({ configured: Boolean(stream || externalUrl) });
});

app.post('/api/stream/token', requireAuth, async (req, res) => {
  const stream = getStreamServerClient();
  const externalUrl = getExternalStreamTokenUrl();
  if (!stream && !externalUrl) {
    res.json({ configured: false });
    return;
  }

  const user = getUserById(req.auth!.userId);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const validityInSeconds = 60 * 60 * 24;

  if (stream) {
    try {
      await stream.client.upsertUsers([
        {
          id: user.id,
          name: user.displayName,
          role: 'user',
          ...(user.avatarUrl ? { image: user.avatarUrl } : {}),
        },
      ]);
      const token = stream.client.generateUserToken({
        user_id: user.id,
        validity_in_seconds: validityInSeconds,
      });
      res.json({
        configured: true,
        apiKey: stream.apiKey,
        token,
        user: {
          id: user.id,
          name: user.displayName,
          ...(user.avatarUrl ? { image: user.avatarUrl } : {}),
        },
        expiresAt: Date.now() + validityInSeconds * 1000,
      });
      return;
    } catch (err) {
      console.error('Stream token error:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Unable to connect to Stream right now' });
      return;
    }
  }

  if (externalUrl) {
    try {
      const records = await dns.lookup(externalUrl.hostname, { all: true });
      if (!records.length || records.some((r) => isPrivateIp(r.address))) {
        res.status(403).json({ error: 'External Stream token host is not permitted' });
        return;
      }

      const secret = (process.env.STREAM_TOKEN_SERVER_SECRET ?? '').trim();
      const firebaseIdToken =
        typeof req.body?.firebaseIdToken === 'string'
          ? req.body.firebaseIdToken.trim().slice(0, 8192)
          : '';
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (secret) {
        headers.Authorization = `Bearer ${secret}`;
        headers['x-api-key'] = secret;
      } else if (firebaseIdToken) {
        headers.Authorization = `Bearer ${firebaseIdToken}`;
        headers['x-firebase-token'] = firebaseIdToken;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const upstream = await fetch(externalUrl.toString(), {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          userId: user.id,
          user_id: user.id,
          id: user.id,
          name: user.displayName,
          ...(user.avatarUrl ? { image: user.avatarUrl } : {}),
        }),
      }).finally(() => clearTimeout(timer));

      if (!upstream.ok) {
        res.status(502).json({ error: `External Stream token server returned HTTP ${upstream.status}` });
        return;
      }

      const payload = (await upstream.json()) as {
        token?: string;
        apiKey?: string;
        api_key?: string;
      };
      const resolvedApiKey =
        payload.apiKey?.trim() ||
        payload.api_key?.trim() ||
        (process.env.STREAM_API_KEY ?? '').trim();

      if (!payload.token || !resolvedApiKey) {
        res.json({ configured: false });
        return;
      }

      res.json({
        configured: true,
        apiKey: resolvedApiKey,
        token: payload.token,
        user: {
          id: user.id,
          name: user.displayName,
          ...(user.avatarUrl ? { image: user.avatarUrl } : {}),
        },
        expiresAt: Date.now() + validityInSeconds * 1000,
      });
    } catch (err) {
      console.error('External Stream token error:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Unable to reach external Stream token server' });
    }
  }
});

// ─── SSRF-Safe Link Preview Endpoint ───

const linkPreviewCache = new Map<string, { expiresAt: number; data: Record<string, unknown> }>();

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.') ||
      lower.startsWith('::ffff:169.254.')
    );
  }
  return true;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim();
}

function extractMetaContent(html: string, keys: string[]): string {
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r1 = new RegExp(
      `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']{1,400})["']`,
      'i'
    );
    const m1 = r1.exec(html);
    if (m1?.[1]) return decodeHtmlEntities(m1[1]);
    const r2 = new RegExp(
      `<meta[^>]+content=["']([^"']{1,400})["'][^>]+(?:property|name)=["']${escaped}["']`,
      'i'
    );
    const m2 = r2.exec(html);
    if (m2?.[1]) return decodeHtmlEntities(m2[1]);
  }
  return '';
}

app.get('/api/link-preview', requireAuth, async (req, res) => {
  const rawUrl = String(req.query.url ?? '').trim();
  if (!rawUrl || rawUrl.length > 1000) {
    res.status(400).json({ error: 'Invalid URL' });
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    res.status(400).json({ error: 'Invalid URL' });
    return;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    res.status(400).json({ error: 'Unsupported URL scheme' });
    return;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    (net.isIP(host) && isPrivateIp(host))
  ) {
    res.status(403).json({ error: 'Host not permitted' });
    return;
  }

  const cacheKey = parsed.toString();
  const cached = linkPreviewCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.json(cached.data);
    return;
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length || records.some((r) => isPrivateIp(r.address))) {
      res.status(403).json({ error: 'Host not permitted' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const response = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'NOVA-Messenger-Preview/1.0',
        Accept: 'text/html,application/xhtml+xml',
      },
    }).finally(() => clearTimeout(timer));

    if (!response.ok || response.status >= 300) {
      const fallback = {
        url: cacheKey,
        title: parsed.hostname.replace(/^www\./, ''),
        description: parsed.pathname === '/' ? parsed.hostname : parsed.pathname,
        siteName: parsed.hostname.replace(/^www\./, ''),
        imageUrl: null,
      };
      res.json(fallback);
      return;
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html')) {
      res.json({
        url: cacheKey,
        title: parsed.hostname.replace(/^www\./, ''),
        description: '',
        siteName: parsed.hostname.replace(/^www\./, ''),
        imageUrl: null,
      });
      return;
    }

    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    const maxBytes = 256 * 1024;
    if (reader) {
      while (total < maxBytes) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        chunks.push(value);
        total += value.length;
      }
      await reader.cancel().catch(() => {});
    }
    const html = Buffer.concat(chunks).toString('utf8');
    const titleMatch = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html);
    const title =
      extractMetaContent(html, ['og:title', 'twitter:title']) ||
      (titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1]) : parsed.hostname.replace(/^www\./, ''));
    const description = extractMetaContent(html, ['og:description', 'twitter:description', 'description']);
    const siteName =
      extractMetaContent(html, ['og:site_name']) || parsed.hostname.replace(/^www\./, '');
    const rawImg = extractMetaContent(html, ['og:image', 'twitter:image']);
    let imageUrl: string | null = null;
    if (rawImg) {
      try {
        const imgParsed = new URL(rawImg, parsed);
        if (imgParsed.protocol === 'https:' || imgParsed.protocol === 'http:') {
          imageUrl = imgParsed.toString();
        }
      } catch {
        imageUrl = null;
      }
    }

    const data = {
      url: cacheKey,
      title: title.slice(0, 140),
      description: description.slice(0, 220),
      siteName: siteName.slice(0, 80),
      imageUrl,
    };
    if (linkPreviewCache.size > 300) {
      linkPreviewCache.clear();
    }
    linkPreviewCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data });
    res.json(data);
  } catch {
    res.json({
      url: cacheKey,
      title: parsed.hostname.replace(/^www\./, ''),
      description: '',
      siteName: parsed.hostname.replace(/^www\./, ''),
      imageUrl: null,
    });
  }
});

// ─── Real-Time Native Installer Downloads (Android APK / Windows EXE) ───

const RELEASES_DIR = path.resolve(process.cwd(), 'releases');

type ReleaseUnavailableReason = 'not_configured' | 'misconfigured_url' | 'corrupted_binary';

interface ValidatedReleaseInfo {
  available: boolean;
  source: 'url' | 'local' | null;
  fileName: string;
  sizeBytes: number | null;
  downloadUrl: string | null;
  externalUrl?: string;
  localPath?: string;
  reason?: ReleaseUnavailableReason;
  detail?: string;
}

const releaseProbeCache = new Map<string, { expiresAt: number; info: ValidatedReleaseInfo }>();

function parseValidDownloadUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function isSameAppWebRoot(candidateUrl: string, reqHost?: string): boolean {
  try {
    const parsed = new URL(candidateUrl);
    const appOrigin = process.env.APP_URL ? new URL(process.env.APP_URL) : null;
    const isRootOrHtml = parsed.pathname === '/' || parsed.pathname === '/index.html';
    if (appOrigin && parsed.origin === appOrigin.origin && isRootOrHtml) {
      return true;
    }
    if (reqHost && parsed.host === reqHost && isRootOrHtml) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function hasValidBinaryHeader(platform: 'android' | 'windows', bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  if (platform === 'windows') {
    // Windows PE executables must start with DOS MZ signature (0x4D 0x5A)
    return bytes[0] === 0x4d && bytes[1] === 0x5a;
  }
  // Android APKs are ZIP archives starting with PK\x03\x04
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

function looksLikeTextOrHtml(contentType: string, bytes: Uint8Array): boolean {
  const ct = contentType.toLowerCase();
  if (
    ct.includes('text/html') ||
    ct.includes('text/plain') ||
    ct.includes('application/json') ||
    ct.includes('application/javascript') ||
    ct.includes('text/css')
  ) {
    return true;
  }
  const head = Buffer.from(bytes.slice(0, 32)).toString('utf8').trimStart().toLowerCase();
  return head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('{');
}

async function validateRemoteReleaseUrl(
  platform: 'android' | 'windows',
  externalUrl: string,
  downloadName: string,
  reqHost?: string,
  bypassCache = false
): Promise<ValidatedReleaseInfo> {
  const cacheKey = `${platform}:${externalUrl}`;
  const cached = releaseProbeCache.get(cacheKey);
  if (!bypassCache && cached && cached.expiresAt > Date.now()) {
    return cached.info;
  }

  const cacheResult = (info: ValidatedReleaseInfo, ttlMs = 60_000): ValidatedReleaseInfo => {
    releaseProbeCache.set(cacheKey, { expiresAt: Date.now() + ttlMs, info });
    return info;
  };

  if (isSameAppWebRoot(externalUrl, reqHost)) {
    return cacheResult({
      available: false,
      source: null,
      fileName: downloadName,
      sizeBytes: null,
      downloadUrl: null,
      reason: 'misconfigured_url',
      detail: `${platform === 'android' ? 'ANDROID_APK_URL' : 'WINDOWS_EXE_URL'} points to the web app URL rather than a compiled ${platform === 'android' ? '.apk' : '.exe'} binary.`,
    });
  }

  try {
    const parsed = new URL(externalUrl);
    const records = await dns.lookup(parsed.hostname, { all: true });
    if (!records.length || records.some((r) => isPrivateIp(r.address))) {
      return cacheResult({
        available: false,
        source: null,
        fileName: downloadName,
        sizeBytes: null,
        downloadUrl: null,
        reason: 'misconfigured_url',
        detail: 'Installer URL host is not permitted.',
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(externalUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        Range: 'bytes=0-127',
        'User-Agent': 'NOVA-Messenger-Release-Verifier/1.0',
      },
    }).finally(() => clearTimeout(timer));

    if (!response.ok && response.status !== 206) {
      await response.body?.cancel().catch(() => {});
      return cacheResult(
        {
          available: false,
          source: null,
          fileName: downloadName,
          sizeBytes: null,
          downloadUrl: null,
          reason: 'misconfigured_url',
          detail: `Remote installer URL responded with HTTP ${response.status}.`,
        },
        20_000
      );
    }

    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let readTotal = 0;
    if (reader) {
      while (readTotal < 128) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        chunks.push(value);
        readTotal += value.length;
      }
      await reader.cancel().catch(() => {});
    }

    const headBytes = Buffer.concat(chunks);
    const contentType = response.headers.get('content-type') ?? '';
    const contentRange = response.headers.get('content-range');
    const contentLengthHeader = response.headers.get('content-length');
    let totalSize: number | null = null;
    if (contentRange && /\/(\d+)$/.test(contentRange)) {
      totalSize = Number(/\/(\d+)$/.exec(contentRange)![1]);
    } else if (contentLengthHeader && response.status === 200) {
      totalSize = Number(contentLengthHeader);
    }

    if (looksLikeTextOrHtml(contentType, headBytes) || !hasValidBinaryHeader(platform, headBytes)) {
      return cacheResult({
        available: false,
        source: null,
        fileName: downloadName,
        sizeBytes: null,
        downloadUrl: null,
        reason: 'misconfigured_url',
        detail: `${platform === 'android' ? 'ANDROID_APK_URL' : 'WINDOWS_EXE_URL'} does not serve a valid ${platform === 'android' ? 'Android .apk package' : 'Windows .exe executable'} (returned ${contentType || 'non-binary data'}).`,
      });
    }

    if (totalSize !== null && totalSize < 4096) {
      return cacheResult({
        available: false,
        source: null,
        fileName: downloadName,
        sizeBytes: null,
        downloadUrl: null,
        reason: 'corrupted_binary',
        detail: 'Installer binary is unexpectedly small or truncated.',
      });
    }

    return cacheResult({
      available: true,
      source: 'url',
      fileName: downloadName,
      sizeBytes: Number.isFinite(totalSize) ? totalSize : null,
      downloadUrl: `/api/downloads/${platform}`,
      externalUrl,
    });
  } catch {
    return cacheResult(
      {
        available: false,
        source: null,
        fileName: downloadName,
        sizeBytes: null,
        downloadUrl: null,
        reason: 'misconfigured_url',
        detail: 'Could not reach or verify the configured installer URL.',
      },
      20_000
    );
  }
}

function parseGithubReleaseRepo(raw: string | undefined): string | null {
  if (!raw) return null;
  let cleaned = raw.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  if (/^https?:\/\/github\.com\//i.test(cleaned)) {
    cleaned = cleaned.replace(/^https?:\/\/github\.com\//i, '');
  }
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const candidate = `${parts[0]}/${parts[1]}`;
  return /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(candidate) ? candidate : null;
}

async function getReleaseInfo(
  platform: 'android' | 'windows',
  reqHost?: string,
  bypassCache = false
): Promise<ValidatedReleaseInfo> {
  const isAndroid = platform === 'android';
  const envUrl = parseValidDownloadUrl(
    isAndroid ? process.env.ANDROID_APK_URL : process.env.WINDOWS_EXE_URL
  );
  const fileName = isAndroid ? 'nova-messenger.apk' : 'NOVA-Messenger-Setup.exe';
  const downloadName = isAndroid ? 'NOVA-Messenger.apk' : 'NOVA-Messenger-Setup.exe';
  const githubRepo = parseGithubReleaseRepo(process.env.GITHUB_RELEASE_REPO);
  const githubUrl = githubRepo
    ? `https://github.com/${githubRepo}/releases/latest/download/${downloadName}`
    : null;
  const validExplicitUrl = envUrl && !isSameAppWebRoot(envUrl, reqHost) ? envUrl : null;
  const resolvedRemoteUrl = validExplicitUrl ?? githubUrl ?? envUrl;
  const localPath = path.join(RELEASES_DIR, fileName);

  try {
    if (fs.existsSync(localPath)) {
      const stat = fs.statSync(localPath);
      if (stat.isFile() && stat.size >= 4096) {
        const fd = fs.openSync(localPath, 'r');
        try {
          const buf = Buffer.alloc(64);
          const bytesRead = fs.readSync(fd, buf, 0, 64, 0);
          const slice = buf.subarray(0, bytesRead);
          if (!looksLikeTextOrHtml('', slice) && hasValidBinaryHeader(platform, slice)) {
            return {
              available: true,
              source: 'local',
              fileName: downloadName,
              sizeBytes: stat.size,
              downloadUrl: `/api/downloads/${platform}`,
              localPath,
            };
          }
        } finally {
          fs.closeSync(fd);
        }
        return {
          available: false,
          source: null,
          fileName: downloadName,
          sizeBytes: null,
          downloadUrl: null,
          reason: 'corrupted_binary',
          detail: `Local file releases/${fileName} is not a valid ${isAndroid ? '.apk' : '.exe'} binary.`,
        };
      }
    }
  } catch {
    // ignore stat/read error
  }

  if (resolvedRemoteUrl) {
    return validateRemoteReleaseUrl(platform, resolvedRemoteUrl, downloadName, reqHost, bypassCache);
  }

  return {
    available: false,
    source: null,
    fileName: downloadName,
    sizeBytes: null,
    downloadUrl: null,
    reason: 'not_configured',
  };
}

app.get('/api/downloads/status', async (req, res) => {
  const bypassCache = req.query.refresh === '1';
  const reqHost = req.get('host');
  const [android, windows] = await Promise.all([
    getReleaseInfo('android', reqHost, bypassCache),
    getReleaseInfo('windows', reqHost, bypassCache),
  ]);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    android: {
      available: android.available,
      fileName: android.fileName,
      sizeBytes: android.sizeBytes,
      downloadUrl: android.downloadUrl,
      reason: android.reason ?? null,
      detail: android.detail ?? null,
    },
    windows: {
      available: windows.available,
      fileName: windows.fileName,
      sizeBytes: windows.sizeBytes,
      downloadUrl: windows.downloadUrl,
      reason: windows.reason ?? null,
      detail: windows.detail ?? null,
    },
    checkedAt: Date.now(),
  });
});

app.get('/api/downloads/android', async (req, res) => {
  const info = await getReleaseInfo('android', req.get('host'), false);
  if (!info.available) {
    res.status(info.reason === 'misconfigured_url' || info.reason === 'corrupted_binary' ? 422 : 404).json({
      error:
        info.detail ??
        'No verified Android .apk package is configured yet. Use Install Android App in the browser or provide a valid signed .apk at releases/nova-messenger.apk or ANDROID_APK_URL.',
    });
    return;
  }
  if (info.source === 'url' && info.externalUrl) {
    res.redirect(302, info.externalUrl);
    return;
  }
  if (info.source === 'local' && info.localPath) {
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${info.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(info.localPath).pipe(res);
    return;
  }
  res.status(404).json({ error: 'APK unavailable' });
});

app.get('/api/downloads/windows', async (req, res) => {
  const info = await getReleaseInfo('windows', req.get('host'), false);
  if (!info.available) {
    res.status(info.reason === 'misconfigured_url' || info.reason === 'corrupted_binary' ? 422 : 404).json({
      error:
        info.detail ??
        'No verified Windows .exe installer is configured yet. Use Install Windows App or the Windows Shortcut (.url), or provide a valid signed .exe at releases/NOVA-Messenger-Setup.exe or WINDOWS_EXE_URL.',
    });
    return;
  }
  if (info.source === 'url' && info.externalUrl) {
    res.redirect(302, info.externalUrl);
    return;
  }
  if (info.source === 'local' && info.localPath) {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${info.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(info.localPath).pipe(res);
    return;
  }
  res.status(404).json({ error: 'EXE unavailable' });
});

// ─── Vite Dev / Static Prod Server ───

async function start() {
  const server = http.createServer(app);
  attachWebSocketServer(server);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // Keep Vite's client transport in a connected no-op state when HMR is disabled so neither
    // WebSocket connection errors nor SendBeforeConnectError (e.g. from dev PWA) are thrown.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const noopTransport =
          'const createWebSocketModuleRunnerTransport = () => ({ async connect() {}, disconnect() {}, send() {} });';
        const patched = result.code.replace(
          /const createWebSocketModuleRunnerTransport = \(options\) => \{[\s\S]*?^\};/m,
          noopTransport
        );
        res
          .status(200)
          .setHeader('Content-Type', 'application/javascript; charset=utf-8')
          .send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NOVA Messenger server listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
