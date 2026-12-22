# NOVA Messenger — Product Requirements Document (PRD)

**Version:** 1.0 — draft for engineering review
**Date:** 22 December 2026
**Platforms:** Windows 10/11 (x64 and ARM64), Android phones and tablets
**Codebase:** One Flutter/Dart application with native platform integrations
**Backend:** Fully in-house real-time messaging, sync, media storage, and WebRTC calling infrastructure. No commercial CPaaS or vendor-managed calling backend.

---

## 1. Summary

NOVA is a real-time, end-to-end-encrypted messaging and calling app for Windows and Android. It supports one-on-one and group text, voice notes, images, video, and documents; presence, typing, and delivery/read receipts; rich message actions; group management; disappearing messages; encrypted local and cloud backups; and WebRTC audio/video calls. The experience is built around a restrained black, white, and subtle-blue visual system, with an adaptive layout: a bottom navigation bar and single-pane flow on Android, and a collapsible navigation rail with a split-pane master-detail workspace on Windows.

The product must be offline-first, resilient to flaky networks, and synchronised seamlessly across a user's devices. Messaging is end-to-end encrypted (E2EE). Calls use a custom real-time backend with self-hosted signaling, media routing, and NAT traversal.

This document is the implementation baseline. It defines users, scope, functional requirements, architecture, data and sync behaviour, the custom calling system, edge cases, security, performance targets, testing, and phased delivery.

---

## 2. Goals and non-goals

### Goals

1. Give users a fast, reliable messaging experience that works offline and recovers cleanly when connectivity returns.
2. Protect message content with end-to-end encryption while keeping metadata and operational requirements practical.
3. Support rich media (voice notes, images, video, documents) without compromising speed, storage, or battery.
4. Provide high-quality audio/video calling across Windows and Android, including group calls, with a self-hosted real-time backend.
5. Deliver a calm, readable interface with consistent spacing, typography, motion, and platform-appropriate navigation.
6. Support multi-device use with linked sessions, shared history, and coherent read/delivery state.
7. Handle failures explicitly: retries, duplicates, partial uploads, blocked users, quota limits, clock changes, and app termination.

### Non-goals for this phase

- iOS and web browser clients (evaluate after Windows/Android validation).
- Channels, broadcast, or public communities (a future "Updates" extension, not MVP).
- Business/API messaging, bots, or payment flows.
- Server-side transcription, translation, or content moderation of message text (E2EE prevents server-side content processing).
- Server-side media transcoding (incompatible with E2EE media unless the sender transcodes first).
- Guaranteed protection against jailbroken/rooted devices or determined local attackers with the device unlocked.

---

## 3. Users and core scenarios

- **Individual communicator:** personal messaging, voice notes, photos, documents, and calls with family, friends, or colleagues.
- **Small group collaborator:** project or social groups with multiple participants, admin controls, and shared media.
- **Multi-device user:** uses Windows at work/home and Android on the go, expects conversations, media, and read state to stay consistent.
- **Power user:** searches large histories, stars important messages, uses disappearing messages, and manages storage and backups.

Key scenarios: send a message offline and have it deliver when online; receive a message while the app is backgrounded; join a group and catch up on missed messages; start a call from Windows and answer on Android; upload a large video on weak mobile data and resume after a network change; restore history from an encrypted backup on a new device.

---

## 4. Platform and technical direction

### 4.1 Client

- **Flutter** with Dart, targeting Windows and Android from one codebase. Rationale: one UI/rendering/model layer, consistent adaptive layout primitives, mature desktop and mobile support, and access to platform channels for biometrics, secure storage, camera, microphone, notifications, and WebRTC.
- Flutter version: current stable at build time, pinned in CI. Kotlin/Swift only behind platform channels or platform-specific feature code.
- Android: minimum SDK 24 (Android 7), target the latest supported API, phones and tablets; adaptive layouts, large touch targets, and responsive media players.
- Windows: Windows 10 21H2+ and Windows 11, x64 and ARM64 where tooling supports it; min window size supporting the split-pane layout; DPI-aware scaling; window state restoration.
- State management: a single predictable dependency (e.g., Riverpod or Bloc), with isolates for heavy media work and a testable sync core separate from Flutter widgets.
- Local database: SQLite via Drift (or equivalent), with schema versioning, migrations, FTS5 for local message search, and SQLCipher for encryption at rest. Database keys protected by Android Keystore/Keychain-equivalent and Windows DPAPI/Credential Locker.
- Real-time transport: WebSocket for messaging events and call signaling; HTTPS/REST for authentication, contact, and upload operations; resumable chunked uploads over HTTPS.
- WebRTC: a maintained Flutter WebRTC plugin plus native WebRTC stacks. A small WebRTC/media prototype is a mandatory early spike to validate platform camera, audio routing, and encoded-transform/E2EE options before committing to the calling design.
- Encryption: use a vetted, correctly licensed Signal Protocol implementation (X3DH + Double Ratchet) via a trusted library/FFI. Do not implement the protocol in-house. Legal/security review of library licensing is mandatory.
- Push: Android Firebase Cloud Messaging data-only messages for background delivery (no message content in the payload). Windows uses a persistent connection while the app or its background service is running, with OS notifications when needed.
- Secure storage: OS keystore/keychain/DPAPI for tokens, database keys, and biometric-bound material. No secrets in source or logs.

### 4.2 Backend

- In-house services for authentication, contacts, conversations, message delivery, receipts, presence, typing, call signaling, call orchestration, media upload/storage, backups, and device management.
- Stateless-ish application services behind a load balancer; PostgreSQL or a similar durable store for metadata; Redis-compatible ephemeral state for presence/routing where appropriate; object storage for encrypted media and backups.
- End-to-end encryption means the server stores and forwards ciphertext. It cannot read message bodies, and therefore cannot provide server-side full-text search, server-side transcription, or server-side media transcoding.
- Server stores encrypted message blobs for a bounded sync window (default 30 days, configurable) so new linked devices can catch up. Older history is available from an encrypted user backup. If no backup exists and the sync window has passed, older history is intentionally unrecoverable.
- Deployment: reproducible CI/CD, environment separation, automated migrations, backups, monitoring, and rollback plans.

### 4.3 Design and UX direction

- Visual system: black canvas, white primary text, subtle blue accent. No neon, no glow, no decorative gradients, no unnecessary shadows. Surfaces differ by tone, not by ornament.
- Typography: one clean family (platform-sanctioned sans or a bundled typeface with consistent metrics), a small scale (e.g., 12/14/16/20/24/32), generous line height, and clear hierarchy. Platform DPI scaling on Windows; system font scaling on Android.
- Spacing: 4/8-point rhythm, base 16, list rows 56–72 dp/px, section gaps 16/24/32. Consistent alignment and breathing room; no clutter.
- Motion: short and purposeful (150 ms for micro-states, 220–280 ms for screens/sheets), ease-out, respect reduced-motion settings. No bouncy overload.
- Icons: simple, consistent line/filled set; labels for primary actions; no icon-only ambiguity in critical places.
- **No modal popup dialogs.** Confirmations, forms, picker actions, and secondary panels use Android bottom sheets or Windows non-intrusive slide-over panels/drawers. Inline validation, contextual menus, and transient toasts/undo banners are used instead. OS permission prompts are system dialogs and are outside this rule.
- Accessibility: WCAG 2.2 AA target, screen-reader labels, keyboard and switch access on Windows, high contrast, scalable text, focus indicators, and captions/transcripts where applicable (call captions are later).

### 4.4 Adaptive layout

**Android (phones and tablets):**

- Bottom navigation: Chats, Updates, Calls, Settings.
- Single-pane screen transitions: list → conversation → back; no permanent side panel.
- Secondary actions: bottom sheets (attachment menu, chat/group info, search filters, permission confirmations).
- Tablets: larger row density, wider reading measure, improved media grids, and larger touch targets; still bottom navigation and single-pane navigation per product direction.

**Windows:**

- Collapsible navigation rail: Chats, Updates, Calls, Settings. Icon-only collapsed state, expanded labels on demand; preference persisted.
- Split-pane master-detail workspace: conversation/list pane (approx. 320–380 px) plus conversation/detail pane. At ≥1100 px window width the split-pane workspace is active; smaller windows use a single-pane fallback with the rail and back navigation.
- Secondary actions: right-side slide-over panels (chat info, group members, search results, settings sections) with Escape/outside dismissal; no modal dialogs.
- Keyboard shortcuts for common actions; window minimise/restore and multi-monitor placement handled sensibly.

---

## 5. Information architecture

### Android

- **Chats:** conversation list, new chat/search, conversation screen, in-chat search, starred messages, group/chat info (bottom sheet).
- **Updates:** status entry, status viewer (text/photo/video), status replies, viewer list (privacy-aware), capture/create status (later).
- **Calls:** call history, incoming call UI, active call screen, call details, re-call.
- **Settings:** account, privacy, chats (including disappearing messages), storage and data, security/app lock, notifications, linked devices, help/about.
- Conversation screen: header (name/online, call/video actions), message list, date dividers, system notices, reply/quote preview, composer (text, attach, voice, send), encryption reassurance.

### Windows

- Same top-level sections, but Chats opens the split-pane workspace with the last active conversation selected.
- Conversation screen mirrors Android content, with additional desktop affordances: keyboard reply, file drag-and-drop, larger media, and side panels.
- Calls: call history plus active/incoming call views; call controls remain simple and non-intrusive.
- Settings: grouped navigation within the right pane or a settings view; destructive actions use slide-over confirmation.

---

## 6. Functional requirements

Priority: **P0** = MVP must ship; **P1** = fast-follow; **P2** = later.

### 6.1 Accounts, authentication, and devices

- **FR-001 (P0):** Register/sign in with phone number or email plus one-time code. Support optional passkey-style sign-in later. Session tokens are short-lived with refresh; sessions are revocable.
- **FR-002 (P0):** Device registration and linked-device support. A new Windows or Android device can link via QR/code and receive recent encrypted history from the sync window or a backup.
- **FR-003 (P0):** User profile: display name, avatar, phone/email privacy, and basic presence preference. Profile edits propagate to contacts.
- **FR-004 (P0):** Multi-session management: list active devices, name them, and remotely sign out. Logging out on one device must not invalidate other devices unexpectedly.
- **FR-005 (P1):** Account deletion with a clear data-retention explanation and a grace period where operationally required.

### 6.2 Contacts and addressing

- **FR-006 (P0):** Access the device address book only with permission; sync minimal contact data for discovery. Support manual contact addition by phone number and invite links.
- **FR-007 (P0):** Contact discovery must not leak the full address book to the server. Use privacy-preserving/hashed lookup where technically feasible; otherwise obtain explicit consent and minimise data.
- **FR-008 (P0):** Add, edit, remove local contacts; see which contacts use NOVA; invite non-users via a shareable link/code.
- **FR-009 (P0):** Block a user: block private messages, calls, and (where product decides) group invitations. Show clear state and an unblocked path. Define group behaviour precisely (MVP: blocking affects private messaging/calls; group removal is an admin action).
- **FR-010 (P1):** Report/block flows, contact privacy controls, and a "contacts not synced" state.

### 6.3 Messaging

- **FR-011 (P0):** Send and receive one-on-one and group text messages in real time when online; queue offline and deliver when connectivity returns.
- **FR-012 (P0):** Send and receive voice notes: record, pause, stop, play, waveform, playback speed controls (where practical), and send. Enforce duration/size limits.
- **FR-013 (P0):** Send and receive images with client-side compression/downscale, thumbnail generation, and EXIF location removal by default (user option).
- **FR-014 (P0):** Send and receive videos with capture/selection, thumbnail, duration/size limits, and in-app playback. Compatibility encoding is handled on the sender side when needed because the server cannot transcode encrypted media.
- **FR-015 (P0):** Send and receive documents with strict type/size validation. In-app preview where feasible (images, PDF); otherwise open with the OS/default application after download. Block dangerous executable types.
- **FR-016 (P0):** Reply/quote: quote a message snippet (text, sender, and type; media reference where practical) and reply in the same conversation.
- **FR-017 (P0):** React with emojis: one reaction per user per message (tap to add/remove), aggregated display, and reaction updates in real time.
- **FR-018 (P0):** Forward: send a message or forwarded media to one or more chats, with clear forwarded context. Respect any conversation-level restrictions where defined.
- **FR-019 (P0):** Star/unstar messages for later; starred list accessible from Chats; stars synchronise with the account across devices where feasible.
- **FR-020 (P0):** Edit messages within a defined window (default 15 minutes) with an "edited" indicator; edits propagate to other devices and recipients. Editing does not alter the original message identity.
- **FR-021 (P0):** Delete for me (local removal/tombstone for this device) and delete for everyone (within a defined window, with server-side tombstone and sync to recipients). Destructive actions use bottom sheets/slide-over confirmation, not modal dialogs.
- **FR-022 (P0):** Search: global and per-conversation, local full-text search (because the server cannot decrypt), filters for messages/media/links/voice notes, result opening at the exact message, and highlighting. Empty and no-results states.
- **FR-023 (P1):** Message history export (user-initiated, encrypted or as chosen), and clear-chat actions with explicit scope.
- **FR-024 (P1):** Pin/bookmark? Not required for MVP; defer unless a cheap, useful addition is proposed.

### 6.4 Groups and permissions

- **FR-025 (P0):** Create groups (name, avatar, participants), join via invite link, and leave. Group identity and membership are server-authoritative.
- **FR-026 (P0):** Roles: owner/admin/member. Admins can add/remove members (subject to rules), change group info, and manage invites. Members can send messages (unless a future "admin-only" mode is enabled).
- **FR-027 (P0):** Invite links with configurable expiry/use limits; join requests where appropriate. Revoke links.
- **FR-028 (P0):** Group permissions for admins: remove/kick, invite, change info, and delete-for-everyone where permitted. Non-admins see clear restrictions.
- **FR-029 (P0):** Mute notifications per conversation/group with duration options; notification preferences respected.
- **FR-030 (P1):** Group disappearing messages, admin approval for joins, and membership audit events (who joined/left, when).
- **FR-031 (P1):** Large-group behaviour: optimistic membership updates, paginated member lists, and clear errors when limits are hit.

### 6.5 Presence, typing, and receipts

- **FR-032 (P0):** Online/offline presence and last-seen, subject to user privacy settings (everybody, contacts, or nobody). Presence is ephemeral and rate-limited.
- **FR-033 (P0):** Live typing indicators in one-on-one and group conversations; ephemeral, disappears after inactivity or when the message is sent; group summaries ("X and Y are typing…"). Never persisted as content.
- **FR-034 (P0):** Delivery and read receipts: one tick = sent/accepted by server; double ticks = delivered to recipient device(s); blue ticks = read. Group receipts aggregate per product rules. Users can disable read receipts; when disabled, the sender does not see read state (delivery state remains).
- **FR-035 (P0):** Receipts respect E2EE: the server forwards receipt events, not message content. Receipt privacy is configurable and documented.

### 6.6 Disappearing messages, backups, and storage

- **FR-036 (P0):** Disappearing messages per conversation (off, 24 hours, 7 days, 90 days). Messages and media expire and are removed from devices and server storage; notifications/previews handled according to policy. Disappearing mode is explicit in the chat info and composer.
- **FR-037 (P0):** Local encrypted backup: export/backup to a user-chosen local location with a user-held passphrase/key; scheduled/manual; restore flow on a new device or after reinstall.
- **FR-038 (P0):** Cloud encrypted backup to the user's own account on the in-house backend: client-side encryption with a key derived from a user passphrase (memory-hard KDF), server stores only ciphertext. Backup status, last successful run, size, and warnings.
- **FR-039 (P0):** Storage quota management: per-account cloud storage/backup quota and device-local storage awareness. Warn at thresholds, block new backup/media uploads when exceeded, allow text messages, and provide cleanup/management screens. Handle device storage full gracefully.
- **FR-040 (P1):** Incremental/delta backups where technically feasible; backup encryption key recovery/escrow policy must be explicit and safe (default: no server escrow; loss means loss).

### 6.7 Calls

See Section 8 for the detailed calling system. Summary requirements:

- **FR-041 (P0):** Place and receive one-on-one audio and video calls from a conversation, contact, or Calls tab.
- **FR-042 (P0):** Group audio/video calls (MVP: up to 8 participants; expansion path to 25/50), including ring, join, mute, video off, speaker/earpiece, camera switch, and end.
- **FR-043 (P0):** Call state handling: ringing, answered, active, ended, missed, declined, busy, timed out, reconnected. Call history and re-call.
- **FR-044 (P0):** Background/foreground behaviour: Android ongoing-call foreground service and high-priority incoming-call notification; Windows keeps a connection when the app is running/minimised and shows OS notifications when appropriate.
- **FR-045 (P1):** Screen sharing, call recording (local, with explicit consent), and live captions/transcripts (later).

---

## 7. Real-time sync, storage, and resilience

### 7.1 Client architecture

- **Local SQLite** is the source of truth for the UI: messages, conversations, participants, receipts, attachments metadata, outbox, sync cursors, stars, and call history.
- **Optimistic UI:** a message appears immediately with a local pending state ("sending"), then progresses to sent/delivered/read. Failure shows a retryable error; the outbox persists across restarts.
- **Outbox:** durable queue with client-generated UUIDs, conversation-scoped ordering, retry with exponential backoff and jitter, attempt limits, and user-visible retry/cancel. Media uploads use a separate resumable queue so messaging is not blocked by a large file.
- **Sync:** on connect/authenticated start, the client registers its device and sends per-conversation cursors. The server returns ordered deltas (new messages, edits, deletes, receipts, membership changes) and the client applies them idempotently by message ID. Large gaps trigger a snapshot/resync. Cursors are persisted per conversation.
- **Ordering:** the server assigns a monotonic per-conversation sequence number. Clients display by sequence, not device clock. Pending local messages use temporary IDs and are replaced by the server-confirmed message when the ack arrives.
- **Encryption:** sender-side E2EE using the Signal Protocol; per-recipient-device sessions for 1:1 and sender keys for groups. The server stores/forwards ciphertext. Media is encrypted before upload; object storage keys are independent of message content where possible.
- **Receipts:** client-to-server acknowledgments when a recipient device receives a message; read receipts when a recipient opens/marks read (with privacy controls). The server aggregates for display; it cannot verify content.
- **Presence/typing:** ephemeral WebSocket events with TTLs, rate limits, and privacy filters. Typing state is cleared on disconnect/send/idle.
- **Multi-device:** linked devices receive the same sync stream; message encryption supports multiple recipient devices. Read state can be device-specific or account-level per product rule; define and document. Incoming calls can ring on linked devices per call policy; answering on one device should transfer/stop ringing on others.
- **Search:** local FTS5 index over decrypted messages. Rebuild after migration, restore, or index loss. The server cannot perform content search.
- **Media:** strict client and server validation (type sniffing, size, dimensions, duration, checksum), chunked/resumable uploads with retries and network-change handling, thumbnail generation, and safe previews. Storage quota is checked before upload; failed uploads leave no partial message.
- **Schema migrations:** versioned, forward-only migrations with backup before migration, migration tests on realistic fixtures, and an app-downgrade guard (data from a newer schema is not opened by an older build). Migrations must preserve outbox state and cursors where applicable.
- **Duplicate prevention:** client UUID + server unique constraint on (conversation, client message ID). Retries return the existing ack. UI dedupes by ID. Multi-device sync dedupes by message ID.
- **Conflict resolution:** messages are immutable after send; edits use base versions and are rejected/applied per rule (stale edit shows current state); deletes create tombstones that win; read state advances monotonically; membership events are event-sourced. Last-write-wins is used only for explicit user preferences, never for message content ordering.

### 7.2 Data model sketch

- `users(id, identifier, display_name, avatar_ref, created_at)`
- `devices(id, user_id, platform, push_target, last_seen, public_key, created_at)`
- `conversations(id, type, created_at, last_message_id, disappearing_policy, updated_at)`
- `participants(conversation_id, user_id, role, joined_at, left_at, muted_until)`
- `messages(id, conversation_id, server_seq, client_id, sender_id, type, body_ciphertext, media_ref, reply_to_id, edit_version, deleted_at, created_at, expires_at)`
- `attachments(id, message_id, storage_key, mime, size, checksum, width, height, duration, blurhash)`
- `reactions(message_id, user_id, emoji, created_at)`
- `read_state(conversation_id, user_id, last_read_seq, updated_at)`
- `outbox(client_id, conversation_id, state, attempts, next_retry_at, payload_json, updated_at)`
- `calls(id, initiator_id, type, status, started_at, ended_at, duration)`
- `call_participants(call_id, user_id, joined_at, left_at, muted, video_enabled)`
- `sync_cursors(device_id, conversation_id, last_seq)`
- `backups(id, user_id, scope, key_ref, created_at, size_bytes, checksum, status)`

### 7.3 Time and timezone

- Store UTC timestamps (epoch milliseconds) and server sequence numbers. Display in the device's local timezone; update on timezone/clock changes without resending data.
- Handle DST, timezone changes, and clock skew: use server time for ordering and recent-message timestamps; detect large device clock errors and show a non-blocking warning or rely on server timestamps. Day dividers and "오늘/Yesterday/date" labels derive from UTC instants converted to local time.
- Disappearing-message timers use server-relative expiry and local display; offline devices catch up on sync and apply expiry correctly.

### 7.4 Edge cases (required behaviours)

| Scenario | Required behaviour |
|---|---|
| Offline send | Optimistic row, durable outbox, automatic retry with backoff, visible status; no loss on app kill |
| Flaky connection | Heartbeat, reconnect with jitter, resume by cursor, gap resync, duplicate suppression |
| Large media upload | Chunked/resumable upload, progress, pause/cancel, retry after network change, quota check, no partial message |
| Blocked contact | No delivery/calls; clear UI; unblock restores future delivery only |
| Empty states | Helpful empty states for no chats, statuses, calls, search results, contacts, and permissions; primary actions present |
| Storage quota | Warnings, block non-critical uploads/backups, allow messaging, cleanup guidance, full-storage error states |
| Clock/timezone shift | UTC storage, local display, monotonic ordering, DST-safe dates, no duplicate resync |
| Duplicate submission | Idempotent client/server IDs; one logical message |
| Corrupt/unsupported media | Clear error, no crash, safe fallback, do not silently corrupt message |
| Permission denied (camera/mic/contacts/notifications) | Explain, guide to settings, preserve app functionality where possible |
| App killed/restarted | Outbox and cursors persisted; resume on next launch |
| Server restart/upgrade | Durable metadata, idempotent events, no duplicate or lost messages; clients resync as needed |
| Group membership change | Membership events apply consistently; removed users lose future delivery per policy; existing history remains local per policy |
| Disappearing message expires while offline | Sync/expiry applies on receipt/launch; no resurrection |
| Biometric unavailable/enrolled changes | Fallback to device PIN/password or app passcode; clear messaging; re-enroll guidance |
| Windows Hello unavailable | Fallback to local PIN/password; never trap the user |
| Call network loss | ICE restart/reconnect; if unrecoverable, audio fallback/prompt and clean ended state; call history updated |
| TURN/firewall required | TURN relay fallback; clear failure state and retry; support TCP/443 where needed |

---

## 8. Video calling system (custom backend, no ready-made CPaaS)

### 8.1 Goals and constraints

- Real-time audio and video calling between Windows and Android, 1:1 and group, with low latency, stable quality under adverse networks, and a self-hosted backend.
- No Agora/Twilio/Stream/LiveKit Cloud or equivalent vendor-managed calling backend. Signaling, call orchestration, media routing, and TURN are operated/controlled by the product team. Open-source, self-hostable WebRTC/SFU components may be used as building blocks after license review, or a custom SFU may be built; the decision is explicit and documented.
- Messaging is E2EE. Calls use DTLS-SRTP for transport encryption. The design target is end-to-end encrypted media (e.g., WebRTC Encoded Transform/SFrame) so the relay does not access plaintext media. This requires an early prototype; if platform constraints make it infeasible for a given topology, the fallback must be a documented product/security decision, not a silent downgrade.
- Calls must work across firewalls, corporate networks, VPNs, and mobile networks, with TURN relay fallback.

### 8.2 Architecture

```
Clients (Windows / Android)
   │ HTTPS/WSS (TLS)
   ├── Auth & call control API ── Call service (state machine, roster, timers)
   ├── Messaging sync WebSocket
   ├── Signaling WebSocket ── Signaling service (SDP/ICE, participant events)
   └── Media
        ├── SFU (group calls; selective forwarding, simulcast/SVC, layer selection)
        ├── 1:1 P2P preferred, SFU/TURN fallback
        ├── STUN (NAT discovery)
        └── TURN servers (self-hosted, ephemeral credentials, TLS/443 fallback)
   └── Object storage / monitoring / metrics
```

- **Signaling service:** authenticated WebSocket per user/device; call creation, invitation/ring, SDP offer/answer exchange, trickled ICE candidates, participant join/leave, mute/video state, call timers, and error codes. It does not carry media.
- **Call service:** authoritative call state machine (ringing → active → ended; plus declined/busy/timeout/reconnecting), participant roster, permission checks, link/invite handling, duration and history recording, and event fan-out to devices. It coordinates signaling and SFU admission.
- **SFU:** media server for group calls (and 1:1 fallback). Clients publish one or more tracks; the SFU forwards encrypted frames to other participants. Supports simulcast/SVC, bandwidth estimation, layer selection, keyframe requests, active-speaker detection for UI, and server-side health/metrics. For E2EE media, the SFU must forward encrypted frames without plaintext access (encoded transform/SFrame).
- **1:1 media:** P2P when ICE succeeds without relay and both endpoints support it; SFU/TURN otherwise. A `MediaTopology` decision is made per call and logged for debugging, not shown to users.
- **NAT/TURN:** STUN for discovery; self-hosted TURN with short-lived credentials, UDP preferred, TCP/TLS fallback on port 443 for restrictive networks. Capacity planning for relay bandwidth is mandatory.
- **Notifications:** high-priority data-only push for incoming calls when the app is backgrounded; Android ongoing-call foreground service during a call; Windows notifications/tray behaviour when minimised. Push payloads contain no message content and minimal call metadata (privacy review required).
- **Recording:** local client-side recording only with explicit participant consent; no server-side recording of E2EE media. Recording UI and consent flow are required where supported.

### 8.3 Call lifecycle

1. Caller selects audio/video and creates a call; call service validates recipients, blocks, and availability.
2. Server creates a call ID, notifies recipients (WebSocket + push), and begins ringing with a timeout (e.g., 30–40 s).
3. Callee accepts/declines/busy/timeout; answers include SDP offer/answer and ICE candidates through signaling.
4. Media connectivity is established (ICE/DTLS/SRT P); call transitions to active. UI shows connection quality and a brief "connecting" state.
5. Active call: mute, camera on/off, speaker/earpiece, camera switch, network adaptation, and (group) participant view. State changes sync to other devices.
6. End: all participants get ended state; duration/history recorded; resources released; retry/recreate options.
7. Failure: clear reason (no route, declined, timeout, network loss, permission denied), retry guidance, and history entry.

### 8.4 Media and quality

- **Audio:** Opus, adaptive bitrate, echo/noise suppression, automatic gain control where appropriate, and robust handling of Bluetooth/USB audio devices. Audio bitrate roughly 24–64 kbps depending on quality/constraints.
- **Video:** H.264/VP8 baseline for compatibility, with AV1/VP9 where supported; adaptive resolution/framerate and simulcast/SVC for groups. Typical 1:1 range 300–1.5 Mbps depending on network; group participants receive scaled layers. Low-bandwidth mode prioritises audio and a low-resolution video tile.
- **Adaptation:** client-side bandwidth estimation, congestion control, layer switching, graceful degradation (high → medium → low → audio-only), and ICE restart on network changes. Automatic audio fallback only with user visibility/control; avoid surprising behaviour.
- **Group calls:** MVP up to 8 participants; active-speaker layout plus grid view; mute-all/host controls; join/leave events; capacity and egress planning. Later 25/50 with stronger simulcast and selective forwarding.
- **Performance targets:** call setup (answer to media flowing) p95 under ~1.5–2 s on typical networks; stable audio with low packet loss; visible freeze/blur degradation under controlled impairment; no call drop on brief network transitions where ICE restart succeeds.
- **Device handling:** camera/microphone/speaker enumeration and switching, permission states, Bluetooth headsets, USB devices, multiple monitors (call window behaviour), and Windows/Android audio routing quirks. Screen lock/background behaviour must keep the call alive where the OS permits.

### 8.5 Calling security and privacy

- Signaling and control over authenticated TLS/WSS. TURN credentials are short-lived and scoped.
- DTLS-SRTP mandatory for media; certificate/key validation handled by the WebRTC stack.
- E2EE media target via encoded transform/SFrame with keys distributed through the authenticated call control path; the relay must not receive plaintext. Prototype gate before full launch.
- Call metadata (who called whom, when, duration) is necessarily visible to the service; minimise retention and disclose it. No message content in call signaling.
- Incoming-call notifications must not leak sensitive content; use minimal previews or no previews per user settings.
- Recording requires explicit consent and clear indicators; local only.

### 8.6 Calling tests and acceptance

- 1:1 Windows↔Android audio and video; group calls up to 8; multiple Windows/Android clients; background/foreground; screen lock; device audio routing; Bluetooth/USB; camera/mic permissions denied/granted.
- Network impairment: latency 50–500 ms, jitter, packet loss 1–20%, bandwidth throttling, Wi-Fi↔LTE transitions, VPN/firewall, TURN forced, TCP/443 fallback.
- Reliability: 2-hour calls, repeated reconnects, app kill/restore, server/SFU restart, TURN outage (clear failure/retry), high concurrent call load.
- Quality metrics: setup time, packet loss, jitter, freeze/blur, MOS/quality score where measurable, drop rate, TURN usage, and audio/video sync.
- Acceptance: p95 setup within target on good networks; no uncontrolled media plaintext exposure; clear failure states; call history correct; no duplicate calls/ringing across devices.

---

## 9. Security, privacy, and compliance

- E2EE messaging with a vetted protocol library; key verification (safety numbers/QR) where practical; no server key escrow for message content.
- App lock: Windows Hello (with PIN/password fallback) and Android BiometricPrompt, with configurable re-lock timeout. Bind unlock to OS secure storage; handle enrollment changes and unavailable biometrics gracefully.
- Encryption at rest: SQLCipher for local DB; encrypted backups; encrypted media at rest in object storage; TLS in transit.
- Auth: OTP/passkey options, secure token storage, refresh rotation, device/session revocation, rate limiting, and brute-force protection.
- Abuse: block/report, rate limits, spam signals from metadata, and a clear policy. Server-side content scanning is not possible for E2EE messages; mitigate with file restrictions, client warnings, and user education. URLs/links may be scanned client-side or via a separate safe-browsing service.
- Privacy: data minimisation, clear retention, no message content in logs/analytics, privacy-preserving telemetry, and user-accessible data deletion/export. Comply with applicable privacy laws and any data-residency requirements; the product team must confirm regional requirements before launch.
- Platform security: optional screenshot protection on Android where appropriate, secure clipboard handling, no sensitive data in notifications, and dependency/license review. Root/jailbreak detection can raise warnings but cannot guarantee security.
- Security activities: threat model, penetration test before launch, dependency scanning, fuzzing of parsers/uploads, and secure SDLC.

---

## 10. Performance, reliability, and accessibility targets

- App cold start: target < 2 s on reference hardware; warm start < 1 s.
- Message send: optimistic appearance immediate; server ack p95 within a tight target on good networks (set in engineering, e.g., < 800 ms including server processing).
- Sync convergence: after reconnect, catch-up within a target based on backlog (define load-based thresholds); no visible duplicates or ordering jumps.
- UI: 60 fps for typical scrolling/message lists; media decoding within memory budgets; no jank from encryption/DB work on the main thread.
- Reliability: crash-free sessions target (e.g., ≥ 99.5% at launch horizon), durable outbox, graceful degradation, and observable error budgets.
- Accessibility: WCAG 2.2 AA, screen reader support, keyboard navigation on Windows, scalable text, contrast, reduced motion, and clear focus states.
- Localisation: externalised strings, right-to-left readiness, locale-aware dates/numbers, and at least English plus a second locale in the first release if feasible (Bangladesh-facing English/Bengali is a reasonable starting point, subject to user need).

---

## 11. Testing and quality assurance

Automated tests are mandatory for core logic and integration paths; manual/device testing covers platform and call experience.

- **Unit:** encryption round trips and key handling (with test vectors), validation limits, formatting, pagination, queue/retry logic, conflict rules, cursor logic, schema migrations, and state machines (call states, message states).
- **Integration:** SQLite + sync engine + WebSocket with a controllable test server; offline send/receive, reconnect catch-up, edits/deletes, reactions, receipts, multi-device, duplicate submissions, and app restart mid-outbox.
- **WebSocket/sync:** load and soak tests (many connections, high message fan-out), chaos testing (network partitions, server restarts, latency/loss, clock skew), idempotency under retries, and resync after gaps.
- **Cross-platform UI:** widget/golden tests for Android phone/tablet and Windows layouts; integration UI tests for navigation, bottom sheets/slide-overs, composer, attachments, search, and settings. Verify breakpoints, rail collapse, split-pane behaviour, and no modal dialogs for secondary actions.
- **Storage:** migrations up/down where supported, crash during write/migration, corrupted DB recovery, FTS accuracy, encryption key loss/unavailable biometrics, quota enforcement, and backup/restore round trips (including a corrupted backup).
- **Media:** upload/resume, oversized/unsupported files, corrupt files, image/video decode, EXIF stripping, thumbnails, permissions, and storage-full behaviour.
- **Calls:** WebRTC/SFU/TURN integration tests, network emulation, device matrix, group calls, background/foreground, audio routing, reconnects, load, and failure injection. A dedicated call test harness with simulated network conditions is required.
- **Security:** dependency/secret scanning, penetration test, threat-model review, and key-management review.
- **CI gates:** tests must pass on Android emulator/device and Windows runners before merge/release; golden tests must be reviewed on both platforms; coverage targets for the sync/security core (e.g., ≥ 80% for critical modules, not a vanity metric).

---

## 12. Release phases and exit criteria

**Phase 0 — Discovery and spikes (short)**
- Architecture decision record for Flutter, sync engine, storage, encryption library/licensing, and calling topology/SFU/E2EE media.
- WebRTC platform spike: camera/mic, audio routing, group call, encoded-transform/E2EE feasibility on Windows and Android.
- Exit: approved architecture and risk plan; call prototype demonstrates 1:1 audio/video and a group call under constrained network.

**Phase 1 — Messaging foundation (P0 core)**
- Auth, contacts, conversations, local SQLite/migrations/FTS, WebSocket sync, outbox/retry, optimistic UI, text messages, receipts, presence/typing, basic search, Android bottom-nav layout, Windows rail/split-pane shell.
- Exit: two devices exchange text offline/online with correct receipts and no duplicates; reconnect catch-up works; Windows and Android remain consistent; core tests pass.

**Phase 2 — Rich media, groups, and personal management**
- Voice notes, images, video, documents, reply/quote, reactions, forward, star, edit, delete (me/everyone), disappearing messages, groups/permissions, backups (local/cloud), storage quotas, blocked contacts, empty states, media validation/uploads.
- Exit: media uploads/resume work under weak network; group management and permissions behave; backup/restore round trips pass; storage limits degrade gracefully; search covers local history.

**Phase 3 — Calling**
- Custom signaling/call service, 1:1 audio/video, group calls (MVP 8), call UI, notifications/foreground service, TURN/STUN, reconnect/audio fallback, call history.
- Exit: 1:1 and group calls pass the device/network matrix; setup/quality targets met; E2EE-media prototype decision implemented or an approved documented fallback; reliability/load tests pass.

**Phase 4 — Hardening and launch**
- Security/pen test, accessibility, localisation, performance/soak/chaos, analytics/observability, store/desktop distribution, beta, iterative fixes.
- Exit: launch criteria met across both platforms, no open P0 issues, documented support/runbook, rollback plan.

Indicative sequencing is deliberate; durations depend on team size and the call E2EE decision.

---

## 13. Analytics and observability

- Privacy-preserving product analytics: funnel events (message sent/delivered/read at aggregate level), app health, sync latency, queue depth, backup success, call setup/quality, and crash/ANR signals. No message bodies, media content, or contact details in analytics.
- Server-side observability: connection counts, message throughput, fan-out latency, WebSocket reconnects, storage/upload failures, TURN/SFU capacity, call quality, and error rates. Audit logs for administrative actions only, with strict access controls.

---

## 14. Open questions and decisions required

1. Confirm Flutter as the single codebase vs. Kotlin Multiplatform; Flutter is recommended here for shared UI/layout and faster Windows/Android parity.
2. Confirm maximum group size and MVP group-call size (proposed: 256-message/group size comfortable, 8 live call participants; expansion later).
3. Decide E2EE media for calls: full SFrame/encoded-transform E2EE in MVP vs. DTLS-SRTP hop-by-hop with a documented risk decision. This drives architecture and timeline.
4. Confirm server-side encrypted message retention window (proposed 30 days) and backup/restore guarantees.
5. Confirm cloud storage quotas and backup frequency/limits.
6. Confirm push strategy for Android and Windows background behaviour, and whether a Windows background service is required.
7. Confirm light mode support (default dark/black) and accessibility/contrast requirements.
8. Confirm launch locales and whether channels/broadcasts are in scope after MVP.
9. Confirm legal/licensing review for the Signal Protocol implementation and any open-source SFU components.
10. Confirm data-residency and privacy requirements for target markets.

---

## 15. Definition of MVP (summary)

A user can sign in on Windows and Android, manage contacts, and exchange text, voice notes, images, video, and documents in 1:1 and group conversations; see presence/typing and accurate sent/delivered/read state; reply, react, forward, star, edit, and delete (me/everyone); search locally; use disappearing messages; create/moderator groups with permissions; back up and restore encrypted data; manage storage and blocked users; place and receive 1:1 and up to 8-person group audio/video calls through the custom backend; and rely on offline-first persistence, retries, multi-device sync, and a consistent black/white/subtle-blue adaptive interface with bottom sheets (Android) and slide-over panels (Windows) and no app-level modal dialogs.
