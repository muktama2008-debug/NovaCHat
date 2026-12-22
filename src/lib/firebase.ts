import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { BackupRecord, StatusUpdateRecord, UserProfile } from '../shared/types.ts';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// ─── Blueprint validation constants (verbatim from firebase-blueprint.json) ───
const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const ALLOWED_DISAPPEARING = new Set([0, 86400, 604800, 7776000]);
const ALLOWED_PRESENCE = new Set(['everybody', 'contacts', 'nobody']);
const MAX_DISPLAY_NAME = 60;
const MAX_BIO = 180;
const MAX_EMAIL = 120;
const MAX_PUBLIC_KEY = 2048;
const MAX_CONTENT = 500;
const MAX_BG_TONE = 20;
const MAX_CHECKSUM = 128;
const MAX_SALT_OR_IV = 128;
const MAX_BACKUP_SIZE = 104_857_600;
const MAX_MESSAGE_COUNT = 1_000_000;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup connectivity validation (single one-time check on boot)
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function subscribeToAuth(callback: (user: FirebaseUser | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogle(): Promise<FirebaseUser> {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

function getVerifiedUser(): FirebaseUser | null {
  const u = auth.currentUser;
  if (!u || !u.emailVerified || !SAFE_ID_PATTERN.test(u.uid)) return null;
  return u;
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length > 0 ? cleaned : 'doc_item';
}

function sanitizeColor(raw: string | undefined): string {
  if (raw && HEX_COLOR_PATTERN.test(raw)) return raw;
  return '#4f8ef7';
}

function sanitizeDisappearing(raw: number | undefined): number {
  return typeof raw === 'number' && ALLOWED_DISAPPEARING.has(raw) ? raw : 0;
}

/**
 * Syncs public profile metadata (/users/{uid}) and strictly isolated private
 * PII/settings (/users/{uid}/private/info) when a verified Google session is active.
 */
export async function syncUserToFirestore(
  user: UserProfile,
  publicKeyString?: string
): Promise<void> {
  const fbUser = getVerifiedUser();
  if (!fbUser) return;

  const uid = fbUser.uid;
  const displayName = (user.displayName || fbUser.displayName || 'NOVA User')
    .trim()
    .slice(0, MAX_DISPLAY_NAME);
  const bio = (user.bio || '').trim().slice(0, MAX_BIO);
  const avatarColor = sanitizeColor(user.avatarColor);
  const pubKey = (publicKeyString ?? user.publicKey ?? '').slice(0, MAX_PUBLIC_KEY);
  const email = (fbUser.email || user.identifier || '').trim().slice(0, MAX_EMAIL);
  const lastSeenVisibility = ALLOWED_PRESENCE.has(user.lastSeenVisibility)
    ? user.lastSeenVisibility
    : 'everybody';
  const readReceiptsEnabled = Boolean(user.readReceiptsEnabled);
  const defaultDisappearing = sanitizeDisappearing(user.defaultDisappearing);

  const publicPath = `users/${uid}`;
  const publicRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(publicRef);
    const payload: Record<string, unknown> = {
      uid,
      displayName: displayName || 'NOVA User',
      avatarColor,
      bio,
      updatedAt: serverTimestamp(),
    };
    if (pubKey) {
      payload.publicKey = pubKey;
    }
    if (snap.exists()) {
      const updatePayload: Record<string, unknown> = {
        displayName: displayName || 'NOVA User',
        avatarColor,
        bio,
        updatedAt: serverTimestamp(),
      };
      if (pubKey) {
        updatePayload.publicKey = pubKey;
      }
      await updateDoc(publicRef, updatePayload);
    } else {
      await setDoc(publicRef, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, publicPath);
  }

  if (email.length < 3) return;
  const privatePath = `users/${uid}/private/info`;
  const privateRef = doc(db, 'users', uid, 'private', 'info');
  try {
    const snap = await getDoc(privateRef);
    const payload = {
      uid,
      email,
      lastSeenVisibility,
      readReceiptsEnabled,
      defaultDisappearing,
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(privateRef, {
        email,
        lastSeenVisibility,
        readReceiptsEnabled,
        defaultDisappearing,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(privateRef, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
}

/**
 * Persists encrypted backup metadata ONLY (no raw ciphertext blobs) in /backups/{id}.
 */
export async function recordBackupMetadataToFirestore(backup: BackupRecord): Promise<void> {
  const fbUser = getVerifiedUser();
  if (!fbUser) return;

  const id = sanitizeId(backup.id);
  const checksum = (backup.checksum || '').trim().slice(0, MAX_CHECKSUM);
  if (checksum.length < 16) return;

  const path = `backups/${id}`;
  try {
    await setDoc(doc(db, 'backups', id), {
      id,
      ownerId: fbUser.uid,
      sizeBytes: Math.min(Math.max(0, Math.floor(backup.sizeBytes || 0)), MAX_BACKUP_SIZE),
      checksum,
      messageCount: Math.min(Math.max(0, Math.floor(backup.messageCount || 0)), MAX_MESSAGE_COUNT),
      salt: (backup.salt || '').slice(0, MAX_SALT_OR_IV),
      iv: (backup.iv || '').slice(0, MAX_SALT_OR_IV),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Fetches owner-scoped encrypted backup metadata with an explicit limit bound.
 */
export async function loadUserBackupsFromFirestore(): Promise<
  Array<{
    id: string;
    ownerId: string;
    sizeBytes: number;
    checksum: string;
    messageCount: number;
  }>
> {
  const fbUser = getVerifiedUser();
  if (!fbUser) return [];

  const path = 'backups';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', fbUser.uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id ?? d.id),
        ownerId: String(data.ownerId ?? fbUser.uid),
        sizeBytes: Number(data.sizeBytes ?? 0),
        checksum: String(data.checksum ?? ''),
        messageCount: Number(data.messageCount ?? 0),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteBackupMetadataFromFirestore(backupId: string): Promise<void> {
  const fbUser = getVerifiedUser();
  if (!fbUser) return;

  const id = sanitizeId(backupId);
  const path = `backups/${id}`;
  try {
    await deleteDoc(doc(db, 'backups', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Publishes a 24-hour status update metadata record to /updates/{id}.
 */
export async function publishUpdateToFirestore(update: StatusUpdateRecord): Promise<void> {
  const fbUser = getVerifiedUser();
  if (!fbUser) return;

  const id = sanitizeId(update.id);
  const expiresAtMs =
    update.expiresAt > Date.now() + 60_000 ? update.expiresAt : Date.now() + 24 * 60 * 60 * 1000;
  const path = `updates/${id}`;
  try {
    await setDoc(doc(db, 'updates', id), {
      id,
      ownerId: fbUser.uid,
      type: update.type === 'image' ? 'image' : 'text',
      content: (update.content || '').slice(0, MAX_CONTENT),
      bgTone: (update.bgTone || '#111114').slice(0, MAX_BG_TONE),
      createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(expiresAtMs),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteUpdateFromFirestore(updateId: string): Promise<void> {
  const fbUser = getVerifiedUser();
  if (!fbUser) return;

  const id = sanitizeId(updateId);
  const path = `updates/${id}`;
  try {
    await deleteDoc(doc(db, 'updates', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
