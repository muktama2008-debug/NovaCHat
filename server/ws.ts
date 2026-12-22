import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  CALL_RING_TIMEOUT_MS,
  DELETE_FOR_EVERYONE_WINDOW_MS,
  EDIT_WINDOW_MS,
  MAX_GROUP_CALL_PARTICIPANTS,
  type CallRecord,
  type CallType,
  type MessageType,
} from '../src/shared/types.ts';
import {
  db,
  generateId,
  getConversationParticipants,
  hashToken,
  hydrateCall,
  isBlockedBetween,
  mapMessageRow,
  pruneExpiredRecords,
} from './db.ts';

interface ClientConn {
  ws: WebSocket;
  userId: string;
  deviceId: string;
  isAlive: boolean;
}

interface ActiveCallState {
  id: string;
  conversationId: string | null;
  initiatorId: string;
  type: CallType;
  ringTimeout: NodeJS.Timeout | null;
  invitedUserIds: Set<string>;
  joinedUserIds: Set<string>;
  acceptedByDeviceId: Map<string, string>;
}

const clientsByUser = new Map<string, Set<ClientConn>>();
const activeCalls = new Map<string, ActiveCallState>();
const typingTimers = new Map<string, NodeJS.Timeout>();

export function getOnlineUserIds(): Set<string> {
  return new Set(clientsByUser.keys());
}

export function sendToUser(userId: string, payload: unknown): void {
  const conns = clientsByUser.get(userId);
  if (!conns) return;
  const serialized = JSON.stringify(payload);
  for (const c of conns) {
    if (c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(serialized);
    }
  }
}

export function sendToDevice(userId: string, deviceId: string, payload: unknown): void {
  const conns = clientsByUser.get(userId);
  if (!conns) return;
  const serialized = JSON.stringify(payload);
  for (const c of conns) {
    if (c.deviceId === deviceId && c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(serialized);
    }
  }
}

export function broadcastToUsers(userIds: Iterable<string>, payload: unknown, excludeUserId?: string): void {
  const serialized = JSON.stringify(payload);
  const visited = new Set<string>();
  for (const uid of userIds) {
    if (visited.has(uid)) continue;
    visited.add(uid);
    if (excludeUserId && uid === excludeUserId) continue;
    const conns = clientsByUser.get(uid);
    if (!conns) continue;
    for (const c of conns) {
      if (c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(serialized);
      }
    }
  }
}

export function broadcastConversationParticipants(conversationId: string, payload: unknown): void {
  const rows = db
    .prepare('SELECT user_id FROM participants WHERE conversation_id = ? AND left_at IS NULL')
    .all(conversationId);
  broadcastToUsers(
    rows.map((r) => String(r.user_id)),
    payload
  );
}

export function getActiveCallsForUser(userId: string): CallRecord[] {
  const list: CallRecord[] = [];
  for (const state of activeCalls.values()) {
    if (state.invitedUserIds.has(userId) || state.joinedUserIds.has(userId)) {
      const hydrated = hydrateCall(state.id, getOnlineUserIds());
      if (hydrated) list.push(hydrated);
    }
  }
  return list;
}

export function disconnectDeviceSessions(userId: string, deviceId: string): void {
  const conns = clientsByUser.get(userId);
  if (!conns) return;
  for (const c of Array.from(conns)) {
    if (c.deviceId === deviceId) {
      try {
        c.ws.send(JSON.stringify({ type: 'session:revoked' }));
        c.ws.close(4001, 'Device revoked');
      } catch {
        // ignore
      }
      conns.delete(c);
    }
  }
  if (conns.size === 0) {
    clientsByUser.delete(userId);
    broadcastPresence(userId, false);
  }
}

function broadcastPresence(userId: string, isOnline: boolean): void {
  const now = Date.now();
  if (!isOnline) {
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, userId);
  }
  const userRow = db
    .prepare('SELECT last_seen_visibility FROM users WHERE id = ?')
    .get(userId);
  if (!userRow || String(userRow.last_seen_visibility) === 'nobody') return;

  const event = JSON.stringify({
    type: 'presence:update',
    userId,
    isOnline,
    lastSeenAt: isOnline ? null : now,
  });

  for (const [otherUid, conns] of clientsByUser.entries()) {
    if (otherUid === userId) continue;
    for (const c of conns) {
      if (c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(event);
      }
    }
  }
}

function isParticipant(conversationId: string, userId: string): {
  ok: boolean;
  role?: string;
} {
  const row = db
    .prepare(
      'SELECT role FROM participants WHERE conversation_id = ? AND user_id = ? AND left_at IS NULL'
    )
    .get(conversationId, userId);
  if (!row) return { ok: false };
  return { ok: true, role: String(row.role) };
}

function clearTyping(conversationId: string, userId: string): void {
  const key = `${conversationId}:${userId}`;
  const existing = typingTimers.get(key);
  if (existing) {
    clearTimeout(existing);
    typingTimers.delete(key);
  }
  broadcastConversationParticipants(conversationId, {
    type: 'typing:update',
    conversationId,
    userId,
    isTyping: false,
  });
}

function finalizeCall(callId: string, status: CallRecord['status'], endReason: string): void {
  const state = activeCalls.get(callId);
  if (state?.ringTimeout) {
    clearTimeout(state.ringTimeout);
    state.ringTimeout = null;
  }

  const row = db.prepare('SELECT * FROM calls WHERE id = ?').get(callId);
  if (!row) {
    activeCalls.delete(callId);
    return;
  }

  const now = Date.now();
  const answeredAt = row.answered_at ? Number(row.answered_at) : null;
  const durationSec = answeredAt ? Math.max(0, Math.round((now - answeredAt) / 1000)) : 0;

  db.prepare(
    `UPDATE calls SET status = ?, ended_at = ?, duration_sec = ?, end_reason = ? WHERE id = ?`
  ).run(status, now, durationSec, endReason, callId);

  db.prepare(
    `UPDATE call_participants SET left_at = COALESCE(left_at, ?) WHERE call_id = ?`
  ).run(now, callId);

  const callRecord = hydrateCall(callId, getOnlineUserIds());
  const notifyUsers = new Set<string>();
  if (state) {
    state.invitedUserIds.forEach((u) => notifyUsers.add(u));
    state.joinedUserIds.forEach((u) => notifyUsers.add(u));
  }
  callRecord?.participants.forEach((p) => notifyUsers.add(p.userId));

  activeCalls.delete(callId);

  broadcastToUsers(notifyUsers, {
    type: 'call:ended',
    callId,
    status,
    endReason,
    call: callRecord,
  });
}

export function attachWebSocketServer(httpServer: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  // Heartbeat keep-alive
  const heartbeat = setInterval(() => {
    for (const [uid, conns] of clientsByUser.entries()) {
      for (const c of Array.from(conns)) {
        if (!c.isAlive) {
          c.ws.terminate();
          conns.delete(c);
          continue;
        }
        c.isAlive = false;
        try {
          c.ws.ping();
        } catch {
          conns.delete(c);
        }
      }
      if (conns.size === 0) {
        clientsByUser.delete(uid);
        broadcastPresence(uid, false);
      }
    }
  }, 25_000);

  // Disappearing messages & updates expiry sweep
  const expirySweep = setInterval(() => {
    const expiredIds = pruneExpiredRecords();
    if (expiredIds.length > 0) {
      for (const conns of clientsByUser.values()) {
        const msg = JSON.stringify({ type: 'messages:expired', messageIds: expiredIds });
        for (const c of conns) {
          if (c.ws.readyState === WebSocket.OPEN) c.ws.send(msg);
        }
      }
    }
  }, 30_000);

  wss.on('close', () => {
    clearInterval(heartbeat);
    clearInterval(expirySweep);
  });

  wss.on('connection', (ws) => {
    let conn: ClientConn | null = null;
    const authTimer = setTimeout(() => {
      if (!conn && ws.readyState === WebSocket.OPEN) {
        ws.close(4000, 'Auth timeout');
      }
    }, 10_000);

    ws.on('pong', () => {
      if (conn) conn.isAlive = true;
    });

    ws.on('message', (raw) => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(String(raw));
      } catch {
        return;
      }

      const type = String(data.type ?? '');

      if (!conn) {
        if (type !== 'auth' || typeof data.token !== 'string') {
          ws.send(JSON.stringify({ type: 'auth:error', error: 'Authentication required' }));
          return;
        }
        const tokenHash = hashToken(data.token);
        const session = db
          .prepare(
            `SELECT s.user_id, s.device_id, s.expires_at, s.revoked_at, d.revoked_at AS dev_revoked
             FROM sessions s
             INNER JOIN devices d ON d.id = s.device_id
             WHERE s.token_hash = ?`
          )
          .get(tokenHash);

        if (
          !session ||
          session.revoked_at ||
          session.dev_revoked ||
          Number(session.expires_at) <= Date.now()
        ) {
          ws.send(JSON.stringify({ type: 'auth:error', error: 'Invalid or expired session' }));
          ws.close(4001, 'Unauthorized');
          return;
        }

        clearTimeout(authTimer);
        const userId = String(session.user_id);
        const deviceId = String(session.device_id);
        conn = { ws, userId, deviceId, isAlive: true };

        const wasOffline = !clientsByUser.has(userId);
        if (!clientsByUser.has(userId)) {
          clientsByUser.set(userId, new Set());
        }
        clientsByUser.get(userId)!.add(conn);

        db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(Date.now(), deviceId);
        db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(Date.now(), userId);

        ws.send(
          JSON.stringify({
            type: 'auth:ok',
            userId,
            deviceId,
            onlineUserIds: Array.from(getOnlineUserIds()),
            serverTime: Date.now(),
          })
        );

        if (wasOffline) {
          broadcastPresence(userId, true);
        }
        return;
      }

      handleAuthenticatedEvent(conn, type, data);
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (!conn) return;
      const conns = clientsByUser.get(conn.userId);
      if (conns) {
        conns.delete(conn);
        if (conns.size === 0) {
          clientsByUser.delete(conn.userId);
          broadcastPresence(conn.userId, false);
        }
      }
      // Clear typing indicators for this user across active conversations
      for (const key of Array.from(typingTimers.keys())) {
        if (key.endsWith(`:${conn.userId}`)) {
          const convId = key.slice(0, key.indexOf(':'));
          clearTyping(convId, conn.userId);
        }
      }
    });
  });

  return wss;
}

function handleAuthenticatedEvent(
  conn: ClientConn,
  type: string,
  data: Record<string, unknown>
): void {
  const { userId, deviceId, ws } = conn;

  switch (type) {
    case 'ping': {
      ws.send(JSON.stringify({ type: 'pong', serverTime: Date.now() }));
      return;
    }

    case 'typing:start': {
      const conversationId = String(data.conversationId ?? '');
      if (!isParticipant(conversationId, userId).ok) return;
      const key = `${conversationId}:${userId}`;
      const existing = typingTimers.get(key);
      if (existing) clearTimeout(existing);
      typingTimers.set(
        key,
        setTimeout(() => clearTyping(conversationId, userId), 5000)
      );
      broadcastConversationParticipants(conversationId, {
        type: 'typing:update',
        conversationId,
        userId,
        isTyping: true,
      });
      return;
    }

    case 'typing:stop': {
      const conversationId = String(data.conversationId ?? '');
      if (!isParticipant(conversationId, userId).ok) return;
      clearTyping(conversationId, userId);
      return;
    }

    case 'message:send': {
      const conversationId = String(data.conversationId ?? '');
      const clientId = String(data.clientId ?? '').trim();
      const msgType = String(data.msgType ?? 'text') as MessageType;
      const ciphertext = String(data.ciphertext ?? '');
      const iv = String(data.iv ?? '');
      const senderPublicKey = String(data.senderPublicKey ?? '');
      const replyToId = data.replyToId ? String(data.replyToId) : null;
      const forwardedFrom = data.forwardedFrom ? String(data.forwardedFrom) : null;
      const attachmentId = data.attachmentId ? String(data.attachmentId) : null;

      if (!conversationId || !clientId || !ciphertext) {
        ws.send(
          JSON.stringify({
            type: 'message:error',
            clientId,
            conversationId,
            error: 'Invalid message payload',
          })
        );
        return;
      }

      if (!isParticipant(conversationId, userId).ok) {
        ws.send(
          JSON.stringify({
            type: 'message:error',
            clientId,
            conversationId,
            error: 'You are not a member of this conversation',
          })
        );
        return;
      }

      const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversationId);
      if (!conv) return;

      // Block check on direct conversations
      if (conv.type === 'direct') {
        const parts = getConversationParticipants(conversationId);
        const peer = parts.find((p) => p.userId !== userId);
        if (peer) {
          const blk = isBlockedBetween(userId, peer.userId);
          if (blk.aBlockedB || blk.bBlockedA) {
            ws.send(
              JSON.stringify({
                type: 'message:error',
                clientId,
                conversationId,
                error: blk.aBlockedB
                  ? 'Unblock this contact to send messages'
                  : 'Message could not be delivered',
              })
            );
            return;
          }
        }
      }

      // Idempotency check
      const existing = db
        .prepare('SELECT * FROM messages WHERE conversation_id = ? AND client_id = ?')
        .get(conversationId, clientId);
      if (existing) {
        const hydrated = mapMessageRow(existing);
        ws.send(
          JSON.stringify({
            type: 'message:ack',
            clientId,
            message: hydrated,
            serverTime: Date.now(),
          })
        );
        return;
      }

      const now = Date.now();
      const nextSeq = Number(conv.last_seq ?? 0) + 1;
      const disSec = Number(conv.disappearing_seconds ?? 0);
      const expiresAt = disSec > 0 ? now + disSec * 1000 : null;
      const msgId = generateId('msg');

      db.prepare(
        `INSERT INTO messages (
          id, conversation_id, server_seq, client_id, sender_id, type,
          ciphertext, iv, sender_public_key, is_plaintext_system,
          reply_to_id, forwarded_from, created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
      ).run(
        msgId,
        conversationId,
        nextSeq,
        clientId,
        userId,
        msgType,
        ciphertext,
        iv,
        senderPublicKey,
        replyToId,
        forwardedFrom,
        now,
        expiresAt
      );

      if (attachmentId) {
        db.prepare('UPDATE attachments SET message_id = ? WHERE id = ? AND uploader_id = ?').run(
          msgId,
          attachmentId,
          userId
        );
      }

      db.prepare('UPDATE conversations SET last_seq = ?, updated_at = ? WHERE id = ?').run(
        nextSeq,
        now,
        conversationId
      );

      // Sender has implicitly delivered & read up to their own message
      db.prepare(
        `INSERT INTO read_state (conversation_id, user_id, last_delivered_seq, last_read_seq, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(conversation_id, user_id) DO UPDATE SET
           last_delivered_seq = MAX(last_delivered_seq, excluded.last_delivered_seq),
           last_read_seq = MAX(last_read_seq, excluded.last_read_seq),
           updated_at = excluded.updated_at`
      ).run(conversationId, userId, nextSeq, nextSeq, now);

      clearTyping(conversationId, userId);

      const savedRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
      const hydrated = mapMessageRow(savedRow!);

      // Acknowledge sender
      sendToUser(userId, {
        type: 'message:ack',
        clientId,
        message: hydrated,
        serverTime: now,
      });

      // Broadcast to other participants
      const participants = getConversationParticipants(conversationId);
      const otherIds = participants.filter((p) => p.userId !== userId).map((p) => p.userId);
      broadcastToUsers(otherIds, {
        type: 'message:new',
        message: hydrated,
        serverTime: now,
      });

      // Mark delivered immediately for online recipient users
      for (const oid of otherIds) {
        if (clientsByUser.has(oid)) {
          db.prepare(
            `INSERT INTO read_state (conversation_id, user_id, last_delivered_seq, last_read_seq, updated_at)
             VALUES (?, ?, ?, 0, ?)
             ON CONFLICT(conversation_id, user_id) DO UPDATE SET
               last_delivered_seq = MAX(last_delivered_seq, excluded.last_delivered_seq),
               updated_at = excluded.updated_at`
          ).run(conversationId, oid, nextSeq, now);
          broadcastConversationParticipants(conversationId, {
            type: 'receipt:update',
            conversationId,
            userId: oid,
            lastDeliveredSeq: nextSeq,
            updatedAt: now,
          });
        }
      }
      return;
    }

    case 'message:edit': {
      const messageId = String(data.messageId ?? '');
      const ciphertext = String(data.ciphertext ?? '');
      const iv = String(data.iv ?? '');
      const senderPublicKey = String(data.senderPublicKey ?? '');

      const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
      if (!row || String(row.sender_id) !== userId) return;
      if (row.deleted_for_everyone_at) return;

      const createdAt = Number(row.created_at);
      if (Date.now() - createdAt > EDIT_WINDOW_MS) {
        ws.send(
          JSON.stringify({
            type: 'toast:error',
            error: 'Messages can only be edited within 15 minutes',
          })
        );
        return;
      }

      const now = Date.now();
      const nextVersion = Number(row.edit_version ?? 0) + 1;
      db.prepare(
        `UPDATE messages SET ciphertext = ?, iv = ?, sender_public_key = ?, edit_version = ?, edited_at = ?
         WHERE id = ?`
      ).run(ciphertext, iv, senderPublicKey, nextVersion, now, messageId);

      const updated = mapMessageRow(db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId)!);
      broadcastConversationParticipants(String(row.conversation_id), {
        type: 'message:updated',
        message: updated,
      });
      return;
    }

    case 'message:delete_everyone': {
      const messageId = String(data.messageId ?? '');
      const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
      if (!row) return;

      const convId = String(row.conversation_id);
      const mem = isParticipant(convId, userId);
      if (!mem.ok) return;

      const isSender = String(row.sender_id) === userId;
      const isAdmin = mem.role === 'owner' || mem.role === 'admin';
      if (!isSender && !isAdmin) {
        ws.send(JSON.stringify({ type: 'toast:error', error: 'Not allowed to delete this message' }));
        return;
      }
      if (isSender && !isAdmin && Date.now() - Number(row.created_at) > DELETE_FOR_EVERYONE_WINDOW_MS) {
        ws.send(
          JSON.stringify({
            type: 'toast:error',
            error: 'Delete for everyone window (60 min) has passed',
          })
        );
        return;
      }

      const now = Date.now();
      db.prepare(
        `UPDATE messages SET ciphertext = '', iv = '', deleted_for_everyone_at = ? WHERE id = ?`
      ).run(now, messageId);

      const updated = mapMessageRow(db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId)!);
      broadcastConversationParticipants(convId, {
        type: 'message:updated',
        message: updated,
      });
      return;
    }

    case 'reaction:toggle': {
      const messageId = String(data.messageId ?? '');
      const emoji = String(data.emoji ?? '').slice(0, 12);
      if (!messageId || !emoji) return;

      const row = db.prepare('SELECT conversation_id FROM messages WHERE id = ?').get(messageId);
      if (!row) return;
      const convId = String(row.conversation_id);
      if (!isParticipant(convId, userId).ok) return;

      const existing = db
        .prepare('SELECT emoji FROM reactions WHERE message_id = ? AND user_id = ?')
        .get(messageId, userId);

      if (existing && String(existing.emoji) === emoji) {
        db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ?').run(
          messageId,
          userId
        );
      } else {
        db.prepare(
          `INSERT INTO reactions (message_id, user_id, emoji, created_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`
        ).run(messageId, userId, emoji, Date.now());
      }

      const reactions = db
        .prepare('SELECT message_id, user_id, emoji, created_at FROM reactions WHERE message_id = ?')
        .all(messageId)
        .map((r) => ({
          messageId: String(r.message_id),
          userId: String(r.user_id),
          emoji: String(r.emoji),
          createdAt: Number(r.created_at),
        }));

      broadcastConversationParticipants(convId, {
        type: 'reaction:updated',
        conversationId: convId,
        messageId,
        reactions,
      });
      return;
    }

    case 'receipt:delivered': {
      const conversationId = String(data.conversationId ?? '');
      const seq = Number(data.seq ?? 0);
      if (!conversationId || seq <= 0 || !isParticipant(conversationId, userId).ok) return;

      const now = Date.now();
      db.prepare(
        `INSERT INTO read_state (conversation_id, user_id, last_delivered_seq, last_read_seq, updated_at)
         VALUES (?, ?, ?, 0, ?)
         ON CONFLICT(conversation_id, user_id) DO UPDATE SET
           last_delivered_seq = MAX(last_delivered_seq, excluded.last_delivered_seq),
           updated_at = excluded.updated_at`
      ).run(conversationId, userId, seq, now);

      broadcastConversationParticipants(conversationId, {
        type: 'receipt:update',
        conversationId,
        userId,
        lastDeliveredSeq: seq,
        updatedAt: now,
      });
      return;
    }

    case 'receipt:read': {
      const conversationId = String(data.conversationId ?? '');
      const seq = Number(data.seq ?? 0);
      if (!conversationId || seq <= 0 || !isParticipant(conversationId, userId).ok) return;

      const userRow = db
        .prepare('SELECT read_receipts_enabled FROM users WHERE id = ?')
        .get(userId);
      const receiptsEnabled = Boolean(userRow?.read_receipts_enabled ?? 1);
      const now = Date.now();

      db.prepare(
        `INSERT INTO read_state (conversation_id, user_id, last_delivered_seq, last_read_seq, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(conversation_id, user_id) DO UPDATE SET
           last_delivered_seq = MAX(last_delivered_seq, excluded.last_delivered_seq),
           last_read_seq = MAX(last_read_seq, excluded.last_read_seq),
           updated_at = excluded.updated_at`
      ).run(conversationId, userId, seq, seq, now);

      if (receiptsEnabled) {
        broadcastConversationParticipants(conversationId, {
          type: 'receipt:update',
          conversationId,
          userId,
          lastDeliveredSeq: seq,
          lastReadSeq: seq,
          updatedAt: now,
        });
      } else {
        // Still update the user's own devices for unread count sync
        sendToUser(userId, {
          type: 'receipt:update',
          conversationId,
          userId,
          lastDeliveredSeq: seq,
          lastReadSeq: seq,
          updatedAt: now,
        });
        broadcastConversationParticipants(conversationId, {
          type: 'receipt:update',
          conversationId,
          userId,
          lastDeliveredSeq: seq,
          updatedAt: now,
        });
      }
      return;
    }

    // ─── WebRTC Calling Signaling & State Machine ───

    case 'call:create': {
      const callType = (data.callType === 'video' ? 'video' : 'audio') as CallType;
      const conversationId = data.conversationId ? String(data.conversationId) : null;
      const rawTargets = Array.isArray(data.targetUserIds)
        ? data.targetUserIds.map(String)
        : [];
      const targets = Array.from(new Set(rawTargets)).filter((id) => id !== userId);

      if (targets.length === 0) {
        ws.send(JSON.stringify({ type: 'call:error', error: 'No recipients specified' }));
        return;
      }

      if (targets.length + 1 > MAX_GROUP_CALL_PARTICIPANTS) {
        ws.send(
          JSON.stringify({
            type: 'call:error',
            error: `Group calls support up to ${MAX_GROUP_CALL_PARTICIPANTS} participants`,
          })
        );
        return;
      }

      if (targets.length === 1) {
        const blk = isBlockedBetween(userId, targets[0]);
        if (blk.aBlockedB || blk.bBlockedA) {
          ws.send(
            JSON.stringify({
              type: 'call:error',
              error: blk.aBlockedB ? 'Unblock this contact before calling' : 'Unable to place call',
            })
          );
          return;
        }
      }

      const callId = generateId('call');
      const now = Date.now();
      db.prepare(
        `INSERT INTO calls (id, conversation_id, initiator_id, type, status, started_at)
         VALUES (?, ?, ?, ?, 'ringing', ?)`
      ).run(callId, conversationId, userId, callType, now);

      db.prepare(
        `INSERT INTO call_participants (call_id, user_id, joined_at, muted, video_enabled)
         VALUES (?, ?, ?, 0, ?)`
      ).run(callId, userId, now, callType === 'video' ? 1 : 0);

      for (const tid of targets) {
        db.prepare(
          `INSERT INTO call_participants (call_id, user_id, joined_at, left_at, muted, video_enabled)
           VALUES (?, ?, ?, ?, 0, ?)`
        ).run(callId, tid, now, now, callType === 'video' ? 1 : 0);
      }

      const state: ActiveCallState = {
        id: callId,
        conversationId,
        initiatorId: userId,
        type: callType,
        ringTimeout: null,
        invitedUserIds: new Set(targets),
        joinedUserIds: new Set([userId]),
        acceptedByDeviceId: new Map([[userId, deviceId]]),
      };

      state.ringTimeout = setTimeout(() => {
        const cur = activeCalls.get(callId);
        if (cur && cur.joinedUserIds.size <= 1) {
          finalizeCall(callId, 'timeout', 'No answer');
        }
      }, CALL_RING_TIMEOUT_MS);

      activeCalls.set(callId, state);
      const callRecord = hydrateCall(callId, getOnlineUserIds());

      sendToUser(userId, {
        type: 'call:created',
        call: callRecord,
      });

      broadcastToUsers(targets, {
        type: 'call:incoming',
        call: callRecord,
      });
      return;
    }

    case 'call:accept': {
      const callId = String(data.callId ?? '');
      const state = activeCalls.get(callId);
      if (!state) {
        ws.send(JSON.stringify({ type: 'call:error', error: 'Call is no longer active' }));
        return;
      }

      if (state.ringTimeout) {
        clearTimeout(state.ringTimeout);
        state.ringTimeout = null;
      }

      const now = Date.now();
      state.joinedUserIds.add(userId);
      state.acceptedByDeviceId.set(userId, deviceId);

      db.prepare(
        `UPDATE calls SET status = 'active', answered_at = COALESCE(answered_at, ?) WHERE id = ?`
      ).run(now, callId);

      db.prepare(
        `UPDATE call_participants SET joined_at = ?, left_at = NULL WHERE call_id = ? AND user_id = ?`
      ).run(now, callId, userId);

      const callRecord = hydrateCall(callId, getOnlineUserIds());
      const otherJoined = Array.from(state.joinedUserIds).filter((id) => id !== userId);

      // Stop ringing on other devices belonging to the accepting user
      const myConns = clientsByUser.get(userId);
      if (myConns) {
        for (const c of myConns) {
          if (c.deviceId !== deviceId && c.ws.readyState === WebSocket.OPEN) {
            c.ws.send(JSON.stringify({ type: 'call:answered_elsewhere', callId }));
          }
        }
      }

      // Inform accepter of existing peers so WebRTC offers can be initiated
      sendToDevice(userId, deviceId, {
        type: 'call:joined',
        call: callRecord,
        existingPeerIds: otherJoined,
      });

      broadcastToUsers(otherJoined, {
        type: 'call:peer_joined',
        callId,
        userId,
        call: callRecord,
      });
      return;
    }

    case 'call:decline': {
      const callId = String(data.callId ?? '');
      const state = activeCalls.get(callId);
      if (!state) return;

      state.invitedUserIds.delete(userId);
      // Stop ringing on user's other devices
      sendToUser(userId, { type: 'call:answered_elsewhere', callId });

      if (state.joinedUserIds.size <= 1 && state.invitedUserIds.size === 0) {
        finalizeCall(callId, 'declined', 'Call declined');
      } else {
        broadcastToUsers(state.joinedUserIds, {
          type: 'call:peer_declined',
          callId,
          userId,
        });
      }
      return;
    }

    case 'call:leave': {
      const callId = String(data.callId ?? '');
      const state = activeCalls.get(callId);
      if (!state) return;

      state.joinedUserIds.delete(userId);
      state.acceptedByDeviceId.delete(userId);
      db.prepare(
        `UPDATE call_participants SET left_at = ? WHERE call_id = ? AND user_id = ?`
      ).run(Date.now(), callId, userId);

      if (state.joinedUserIds.size === 0) {
        finalizeCall(callId, 'ended', 'Call ended');
      } else if (state.joinedUserIds.size === 1 && state.invitedUserIds.size <= 1) {
        const callRecord = hydrateCall(callId, getOnlineUserIds());
        const finalStatus = callRecord?.answeredAt ? 'ended' : 'missed';
        finalizeCall(callId, finalStatus, finalStatus === 'ended' ? 'Call ended' : 'Canceled');
      } else {
        broadcastToUsers(state.joinedUserIds, {
          type: 'call:peer_left',
          callId,
          userId,
          call: hydrateCall(callId, getOnlineUserIds()),
        });
      }
      return;
    }

    case 'call:signal': {
      const callId = String(data.callId ?? '');
      const targetUserId = String(data.targetUserId ?? '');
      const signalType = String(data.signalType ?? '');
      const state = activeCalls.get(callId);
      if (!state || !targetUserId) return;
      if (!state.joinedUserIds.has(userId) && userId !== state.initiatorId) return;

      const targetDeviceId = state.acceptedByDeviceId.get(targetUserId);
      const envelope = {
        type: 'call:signal',
        callId,
        fromUserId: userId,
        signalType,
        payload: data.payload,
      };
      if (targetDeviceId) {
        sendToDevice(targetUserId, targetDeviceId, envelope);
      } else {
        sendToUser(targetUserId, envelope);
      }
      return;
    }

    case 'call:media_state': {
      const callId = String(data.callId ?? '');
      const state = activeCalls.get(callId);
      if (!state) return;

      const muted = Boolean(data.muted);
      const videoEnabled = Boolean(data.videoEnabled);
      db.prepare(
        `UPDATE call_participants SET muted = ?, video_enabled = ? WHERE call_id = ? AND user_id = ?`
      ).run(muted ? 1 : 0, videoEnabled ? 1 : 0, callId, userId);

      broadcastToUsers(
        state.joinedUserIds,
        {
          type: 'call:media_state',
          callId,
          userId,
          muted,
          videoEnabled,
        },
        userId
      );
      return;
    }

    case 'file:offer':
    case 'file:accept':
    case 'file:reject':
    case 'file:signal':
    case 'file:cancel':
    case 'file:complete': {
      const targetUserId = String(data.targetUserId ?? '');
      const transferId = String(data.transferId ?? '');
      const conversationId = String(data.conversationId ?? '');
      if (!targetUserId || !transferId || !conversationId) return;
      if (!isParticipant(conversationId, userId).ok) return;
      if (!isParticipant(conversationId, targetUserId).ok) return;
      if (isBlockedBetween(userId, targetUserId).bBlockedA) return;

      const envelope = {
        type: data.type,
        transferId,
        conversationId,
        fromUserId: userId,
        fromDeviceId: deviceId,
        fileName: typeof data.fileName === 'string' ? data.fileName.slice(0, 200) : undefined,
        mimeType: typeof data.mimeType === 'string' ? data.mimeType.slice(0, 120) : undefined,
        sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : undefined,
        signal: data.signal,
      };
      const targetDeviceId = typeof data.targetDeviceId === 'string' ? data.targetDeviceId : '';
      if (targetDeviceId) {
        sendToDevice(targetUserId, targetDeviceId, envelope);
      } else {
        sendToUser(targetUserId, envelope);
      }
      return;
    }
  }
}
