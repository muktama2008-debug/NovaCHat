# Security Specification — NOVA Messenger Firestore Rules

## 1. Data Invariants
1. Public profile data (`/users/{userId}`) never stores emails or private preferences; PII lives strictly inside `/users/{userId}/private/info` readable only by the owning user.
2. Conversation access for `/conversations/{conversationId}/messages/{messageId}` requires active membership verified via `exists(/databases/$(database)/documents/conversations/$(conversationId)/participants/$(request.auth.uid))`.
3. Every document ID passes `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars) on single-document reads and writes.
4. Every write requires an authenticated user with `email_verified == true`.
5. Every `create` enforces `hasAll` and `hasOnly` with exact types, size bounds, identity integrity (`ownerId`/`senderId`/`uid == request.auth.uid`), and `request.time` server timestamps.
6. Every `update` wraps logic inside `isValid[Entity](incoming())`, uses explicit action branches with `affectedKeys().hasOnly(...)`, and protects immutable fields (`createdAt`, `ownerId`, `senderId`, `uid`).
7. Every `allow list` validates `resource.data` directly against `request.auth.uid` (no blanket `isSignedIn()` list access).

## 2. Adversarial "Dirty Dozen" Payloads (All Must Return PERMISSION_DENIED)
1. Unauthenticated write to `/users/alice`: `{ "uid": "alice", "displayName": "Alice" }`
2. Identity spoof on `/users/bob` as `alice`: `{ "uid": "bob", "displayName": "Evil" }`
3. Shadow/ghost field on `/users/alice`: `{ "uid": "alice", "displayName": "Alice", "avatarColor": "#4f8ef7", "updatedAt": "now", "isAdmin": true }`
4. Cross-user read of `/users/bob/private/info` by `alice`.
5. Unverified email (`email_verified: false`) writing to `/backups/b1`.
6. Oversized ID poisoning on `/conversations/<200-char-junk>`.
7. Non-member creating `/conversations/c1/messages/m1`.
8. Impersonated `senderId` on `/conversations/c1/messages/m1` (`senderId != request.auth.uid`).
9. Type/size poisoning on `ciphertext` (> 16384 chars or integer type).
10. Client-forged `createdAt` timestamp not matching `request.time`.
11. Unauthorized update of another user's `/backups/b1` or changing `ownerId`.
12. Unscoped `list` query on `/backups` or `/users/{userId}/private`.
