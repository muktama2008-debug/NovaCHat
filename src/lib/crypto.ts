// Client-side Web Crypto E2EE Engine (ECDH P-256 + AES-256-GCM + PBKDF2 backups)

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export interface StoredDeviceKeypair {
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  publicKeyString: string;
}

export async function generateDeviceKeypair(): Promise<StoredDeviceKeypair> {
  const keypair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', keypair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', keypair.privateKey);
  return {
    publicKeyJwk,
    privateKeyJwk,
    publicKeyString: JSON.stringify(publicKeyJwk),
  };
}

export async function importPrivateKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey', 'deriveBits']
  );
}

export async function importPublicKey(rawOrJwk: string | JsonWebKey): Promise<CryptoKey> {
  const jwk: JsonWebKey = typeof rawOrJwk === 'string' ? JSON.parse(rawOrJwk) : rawOrJwk;
  return crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
}

async function derivePairAesKey(
  myPrivateKey: CryptoKey,
  peerPublicKeyStr: string
): Promise<CryptoKey> {
  const peerPub = await importPublicKey(peerPublicKeyStr);
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerPub },
    myPrivateKey,
    256
  );
  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      salt: encoder.encode('NOVA-MESSENGER-E2EE-V1'),
      info: encoder.encode('message-encryption'),
      hash: 'SHA-256',
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export interface EncryptedEnvelope {
  v: 1;
  ct: string; // base64 AES-GCM ciphertext of plaintext body
  iv: string; // base64 IV for content
  keys: Record<string, { w: string; iv: string; ek: string }>; // userId -> wrapped content key using ephemeral ECDH
}

/**
 * Encrypts a message for one or more recipients (including self) using an ephemeral
 * ECDH key agreement per recipient wrapping a single random AES-256-GCM content key.
 * Server never sees plaintext content or the content key.
 */
export async function encryptForRecipients(
  plaintext: string,
  recipients: Array<{ userId: string; publicKey: string }>,
  myUserId: string,
  myPublicKeyStr: string
): Promise<{ ciphertext: string; iv: string; senderPublicKey: string }> {
  const contentKey = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const rawContentKey = new Uint8Array(await crypto.subtle.exportKey('raw', contentKey));
  const contentIv = crypto.getRandomValues(new Uint8Array(12));
  const contentCipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: contentIv },
      contentKey,
      encoder.encode(plaintext)
    )
  );

  // Deduplicate recipients and ensure self is always included so sender can read history
  const map = new Map<string, string>();
  map.set(myUserId, myPublicKeyStr);
  for (const r of recipients) {
    if (r.userId && r.publicKey) {
      map.set(r.userId, r.publicKey);
    }
  }

  const keys: EncryptedEnvelope['keys'] = {};
  for (const [uid, pubStr] of map.entries()) {
    try {
      const eph = await crypto.subtle.generateKey(
        { name: 'ECDH', namedCurve: 'P-256' },
        true,
        ['deriveBits']
      );
      const ephPubJwk = await crypto.subtle.exportKey('jwk', eph.publicKey);
      const wrapKey = await derivePairAesKey(eph.privateKey, pubStr);
      const wrapIv = crypto.getRandomValues(new Uint8Array(12));
      const wrapped = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv: wrapIv },
          wrapKey,
          rawContentKey
        )
      );
      keys[uid] = {
        w: bytesToBase64(wrapped),
        iv: bytesToBase64(wrapIv),
        ek: JSON.stringify(ephPubJwk),
      };
    } catch {
      // Skip malformed recipient key
    }
  }

  const envelope: EncryptedEnvelope = {
    v: 1,
    ct: bytesToBase64(contentCipher),
    iv: bytesToBase64(contentIv),
    keys,
  };

  return {
    ciphertext: JSON.stringify(envelope),
    iv: bytesToBase64(contentIv),
    senderPublicKey: myPublicKeyStr,
  };
}

export async function decryptEnvelope(
  ciphertext: string,
  myUserId: string,
  myPrivateKey: CryptoKey | null
): Promise<string> {
  if (!ciphertext) return '';
  if (!myPrivateKey) return '[Locked — key unavailable on this device]';

  let parsed: EncryptedEnvelope;
  try {
    parsed = JSON.parse(ciphertext) as EncryptedEnvelope;
  } catch {
    return ciphertext;
  }

  if (!parsed || parsed.v !== 1 || !parsed.keys) {
    return ciphertext;
  }

  const entry = parsed.keys[myUserId];
  if (!entry) {
    return '[Encrypted for another device session]';
  }

  try {
    const wrapKey = await derivePairAesKey(myPrivateKey, entry.ek);
    const rawContentKey = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(entry.iv) as BufferSource },
      wrapKey,
      base64ToBytes(entry.w) as BufferSource
    );
    const contentKey = await crypto.subtle.importKey(
      'raw',
      rawContentKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(parsed.iv) as BufferSource },
      contentKey,
      base64ToBytes(parsed.ct) as BufferSource
    );
    return decoder.decode(plainBuf);
  } catch {
    return '[Unable to decrypt with this device key]';
  }
}

export async function computeSafetyNumber(
  pubKeyA: string | null | undefined,
  pubKeyB: string | null | undefined
): Promise<string> {
  if (!pubKeyA || !pubKeyB) return 'Key verification unavailable';
  const sorted = [pubKeyA, pubKeyB].sort().join('|');
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', encoder.encode(sorted))
  );
  const groups: string[] = [];
  for (let i = 0; i < 30; i += 2) {
    const num = ((digest[i] << 8) | digest[i + 1]) % 100000;
    groups.push(String(num).padStart(5, '0'));
  }
  return groups.join(' ');
}

// Binary media encryption (random AES-256-GCM key per attachment)
export async function encryptMediaBytes(plainBytes: Uint8Array): Promise<{
  encryptedBytes: Uint8Array;
  rawKeyBase64: string;
  ivBase64: string;
}> {
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      plainBytes as BufferSource
    )
  );
  const rawKey = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  return {
    encryptedBytes: encrypted,
    rawKeyBase64: bytesToBase64(rawKey),
    ivBase64: bytesToBase64(iv),
  };
}

export async function decryptMediaBytes(
  encryptedBytes: Uint8Array,
  rawKeyBase64: string,
  ivBase64: string
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    base64ToBytes(rawKeyBase64) as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(ivBase64) as BufferSource },
    key,
    encryptedBytes as BufferSource
  );
  return new Uint8Array(plain);
}

// Passphrase-based backup encryption (PBKDF2 SHA-256 120k iterations + AES-256-GCM)
export async function encryptBackupWithPassphrase(
  jsonPayload: string,
  passphrase: string
): Promise<{ ciphertextBase64: string; salt: string; iv: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 120_000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(jsonPayload))
  );
  return {
    ciphertextBase64: bytesToBase64(cipher),
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
  };
}

export async function decryptBackupWithPassphrase(
  ciphertextBase64: string,
  saltBase64: string,
  ivBase64: string,
  passphrase: string
): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: base64ToBytes(saltBase64) as BufferSource,
      iterations: 120_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(ivBase64) as BufferSource },
    key,
    base64ToBytes(ciphertextBase64) as BufferSource
  );
  return decoder.decode(plain);
}

export async function hashPasscode(passcode: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', encoder.encode(`NOVA-LOCK:${passcode}`))
  );
  return bytesToBase64(digest);
}

// Client-side image compression + EXIF removal via Canvas
export async function processImageForUpload(
  file: File,
  maxDimension = 1600
): Promise<{
  bytes: Uint8Array;
  width: number;
  height: number;
  thumbnailDataUrl: string;
  mimeType: string;
}> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0, width, height);

  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Image encoding failed'))),
      'image/jpeg',
      0.84
    );
  });

  // Thumbnail (max 320px)
  const thumbScale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = Math.max(1, Math.round(bitmap.width * thumbScale));
  thumbCanvas.height = Math.max(1, Math.round(bitmap.height * thumbScale));
  thumbCanvas.getContext('2d')!.drawImage(bitmap, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.65);

  bitmap.close();
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    width,
    height,
    thumbnailDataUrl,
    mimeType: 'image/jpeg',
  };
}
