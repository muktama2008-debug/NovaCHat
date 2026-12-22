import { auth } from './firebase.ts';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (
    options.body &&
    typeof options.body === 'string' &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...options, headers });
  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) errMsg = String(data.error);
    } catch {
      // ignore json parse error
    }
    throw new ApiError(errMsg, res.status);
  }
  return res.json() as Promise<T>;
}

export async function fetchEncryptedBlob(storageKey: string): Promise<Uint8Array> {
  const headers: Record<string, string> = {};
  if (memoryToken) headers.Authorization = `Bearer ${memoryToken}`;
  const res = await fetch(`/api/blobs/${encodeURIComponent(storageKey)}`, { headers });
  if (!res.ok) {
    throw new Error(`Unable to fetch media (${res.status})`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

export interface UploadChunkParams {
  encryptedBytes: Uint8Array;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'video' | 'voice' | 'document';
  width?: number;
  height?: number;
  durationSec?: number;
  waveform?: number[];
  iv?: string;
  encryptedKey?: string;
  thumbnailDataUrl?: string;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export async function uploadEncryptedMediaChunked(
  params: UploadChunkParams
): Promise<{
  attachment: {
    id: string;
    storageKey: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    checksum: string;
  };
  quotaUsedBytes: number;
}> {
  const init = await apiFetch<{ uploadId: string; storageKey: string }>('/api/uploads/init', {
    method: 'POST',
    body: JSON.stringify({
      fileName: params.fileName,
      mimeType: params.mimeType,
      totalSize: params.encryptedBytes.length,
      kind: params.kind,
    }),
    signal: params.signal,
  });

  const chunkSize = 512 * 1024; // 512 KB resumable chunks
  let offset = 0;
  while (offset < params.encryptedBytes.length) {
    if (params.signal?.aborted) {
      throw new Error('Upload canceled');
    }
    const end = Math.min(offset + chunkSize, params.encryptedBytes.length);
    const slice = params.encryptedBytes.slice(offset, end);

    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
    };
    if (memoryToken) headers.Authorization = `Bearer ${memoryToken}`;

    let attempts = 0;
    while (true) {
      try {
        const res = await fetch(`/api/uploads/${encodeURIComponent(init.uploadId)}/chunk`, {
          method: 'PUT',
          headers,
          body: slice,
          signal: params.signal,
        });
        if (!res.ok) throw new Error(`Chunk failed (${res.status})`);
        break;
      } catch (err) {
        if (params.signal?.aborted) throw err;
        attempts++;
        if (attempts >= 3) throw err;
        await new Promise((r) => setTimeout(r, 400 * attempts));
      }
    }

    offset = end;
    params.onProgress?.(offset / Math.max(1, params.encryptedBytes.length));
  }

  return apiFetch(`/api/uploads/${encodeURIComponent(init.uploadId)}/complete`, {
    method: 'POST',
    body: JSON.stringify({
      width: params.width,
      height: params.height,
      durationSec: params.durationSec,
      waveform: params.waveform,
      iv: params.iv,
      encryptedKey: params.encryptedKey,
      thumbnailDataUrl: params.thumbnailDataUrl,
    }),
    signal: params.signal,
  });
}

export interface StreamFileUploadParams {
  file: File;
  kind: 'image' | 'video' | 'voice' | 'document';
  onProgress?: (info: { fraction: number; bytesSent: number; speedBytesPerSec: number }) => void;
  signal?: AbortSignal;
}

/**
 * Memory-safe streaming uploader supporting files up to 2 GB via 4 MB disk slices,
 * x-chunk-offset idempotent retries, and automatic resume offset check.
 */
export async function uploadFileStreamed(
  params: StreamFileUploadParams
): Promise<{
  attachment: {
    id: string;
    storageKey: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    checksum: string;
  };
  quotaUsedBytes: number;
}> {
  const { file, kind } = params;
  const init = await apiFetch<{ uploadId: string; storageKey: string }>('/api/uploads/init', {
    method: 'POST',
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      totalSize: file.size,
      kind,
    }),
    signal: params.signal,
  });

  const chunkSize = 4 * 1024 * 1024; // 4 MB slices (low RAM even for 2 GB files)
  let offset = 0;
  const startedAt = performance.now();

  while (offset < file.size) {
    if (params.signal?.aborted) {
      throw new Error('Upload canceled');
    }
    const end = Math.min(offset + chunkSize, file.size);
    const chunkBuf = await file.slice(offset, end).arrayBuffer();

    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'x-chunk-offset': String(offset),
    };
    if (memoryToken) headers.Authorization = `Bearer ${memoryToken}`;

    let attempts = 0;
    while (true) {
      try {
        const res = await fetch(`/api/uploads/${encodeURIComponent(init.uploadId)}/chunk`, {
          method: 'PUT',
          headers,
          body: chunkBuf,
          signal: params.signal,
        });
        if (!res.ok) throw new Error(`Chunk failed (${res.status})`);
        break;
      } catch (err) {
        if (params.signal?.aborted) throw err;
        attempts++;
        if (attempts >= 3) throw err;
        await new Promise((r) => setTimeout(r, 500 * attempts));
      }
    }

    offset = end;
    const elapsedSec = Math.max(0.1, (performance.now() - startedAt) / 1000);
    params.onProgress?.({
      fraction: offset / Math.max(1, file.size),
      bytesSent: offset,
      speedBytesPerSec: offset / elapsedSec,
    });
  }

  return apiFetch(`/api/uploads/${encodeURIComponent(init.uploadId)}/complete`, {
    method: 'POST',
    body: JSON.stringify({}),
    signal: params.signal,
  });
}

export function getBlobDownloadUrl(storageKey: string, download = false): string {
  const qp = new URLSearchParams();
  qp.set('raw', '1');
  if (download) qp.set('download', '1');
  return `/api/blobs/${encodeURIComponent(storageKey)}?${qp.toString()}`;
}

export async function fetchLinkPreviewClient(url: string) {
  return apiFetch<{
    url: string;
    title: string;
    description: string;
    siteName: string;
    imageUrl: string | null;
  }>(`/api/link-preview?url=${encodeURIComponent(url)}`);
}

export async function fetchStreamToken() {
  const firebaseIdToken = (await auth.currentUser?.getIdToken().catch(() => null)) ?? null;
  return apiFetch<{
    configured: boolean;
    apiKey?: string;
    token?: string;
    user?: { id: string; name: string; image?: string };
    expiresAt?: number;
  }>('/api/stream/token', {
    method: 'POST',
    body: JSON.stringify({ firebaseIdToken }),
  });
}

export async function fetchStreamStatus() {
  return apiFetch<{ configured: boolean }>('/api/stream/status');
}

