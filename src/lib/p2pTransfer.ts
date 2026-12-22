import { P2P_CHUNK_SIZE } from '../shared/types.ts';

interface SendSignalFn {
  (payload: Record<string, unknown>): void;
}

interface TransferCallbacks {
  onProgress: (transferId: string, bytes: number, speedBytesPerSec: number) => void;
  onComplete: (transferId: string, downloadUrl?: string) => void;
  onError: (transferId: string, message: string) => void;
}

interface ActivePeerTransfer {
  transferId: string;
  peerId: string;
  conversationId: string;
  direction: 'outgoing' | 'incoming';
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  file?: File;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  receivedChunks: Uint8Array[];
  transferredBytes: number;
  startedAt: number;
  canceled: boolean;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export class P2PFileTransferManager {
  private transfers = new Map<string, ActivePeerTransfer>();
  private sendSignal: SendSignalFn;
  private callbacks: TransferCallbacks;

  constructor(sendSignal: SendSignalFn, callbacks: TransferCallbacks) {
    this.sendSignal = sendSignal;
    this.callbacks = callbacks;
  }

  updateSendSignal(fn: SendSignalFn) {
    this.sendSignal = fn;
  }

  startOutgoing(params: {
    transferId: string;
    conversationId: string;
    peerId: string;
    file: File;
  }): void {
    const { transferId, conversationId, peerId, file } = params;
    const pc = new RTCPeerConnection(ICE_SERVERS);
    const entry: ActivePeerTransfer = {
      transferId,
      peerId,
      conversationId,
      direction: 'outgoing',
      pc,
      dc: null,
      file,
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      receivedChunks: [],
      transferredBytes: 0,
      startedAt: performance.now(),
      canceled: false,
    };
    this.transfers.set(transferId, entry);

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.sendSignal({
          type: 'file:signal',
          transferId,
          conversationId,
          targetUserId: peerId,
          signal: { candidate: e.candidate },
        });
      }
    };

    const dc = pc.createDataChannel('nova-file', { ordered: true });
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = 512 * 1024;
    entry.dc = dc;

    dc.onopen = () => {
      void this.streamFileOverChannel(entry);
    };
    dc.onerror = () => {
      if (!entry.canceled) {
        this.callbacks.onError(transferId, 'Peer connection interrupted');
        this.cleanup(transferId);
      }
    };

    this.sendSignal({
      type: 'file:offer',
      transferId,
      conversationId,
      targetUserId: peerId,
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
    });
  }

  async acceptIncoming(params: {
    transferId: string;
    conversationId: string;
    peerId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  }): Promise<void> {
    const { transferId, conversationId, peerId, fileName, mimeType, sizeBytes } = params;
    const pc = new RTCPeerConnection(ICE_SERVERS);
    const entry: ActivePeerTransfer = {
      transferId,
      peerId,
      conversationId,
      direction: 'incoming',
      pc,
      dc: null,
      fileName,
      mimeType,
      sizeBytes,
      receivedChunks: [],
      transferredBytes: 0,
      startedAt: performance.now(),
      canceled: false,
    };
    this.transfers.set(transferId, entry);

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.sendSignal({
          type: 'file:signal',
          transferId,
          conversationId,
          targetUserId: peerId,
          signal: { candidate: e.candidate },
        });
      }
    };

    pc.ondatachannel = (event) => {
      const dc = event.channel;
      dc.binaryType = 'arraybuffer';
      entry.dc = dc;
      dc.onmessage = (msg) => {
        if (entry.canceled) return;
        if (typeof msg.data === 'string') {
          if (msg.data === '__EOF__') {
            const parts = entry.receivedChunks.map((chunk) => {
              const copy = new Uint8Array(chunk.byteLength);
              copy.set(chunk);
              return copy;
            });
            const blob = new Blob(parts, { type: entry.mimeType });
            const url = URL.createObjectURL(blob);
            this.callbacks.onComplete(transferId, url);
            this.sendSignal({
              type: 'file:complete',
              transferId,
              conversationId,
              targetUserId: peerId,
            });
            this.cleanup(transferId);
          }
          return;
        }
        const chunk = new Uint8Array(msg.data as ArrayBuffer);
        entry.receivedChunks.push(chunk);
        entry.transferredBytes += chunk.byteLength;
        const elapsed = Math.max(0.1, (performance.now() - entry.startedAt) / 1000);
        this.callbacks.onProgress(transferId, entry.transferredBytes, entry.transferredBytes / elapsed);
      };
      dc.onerror = () => {
        if (!entry.canceled) {
          this.callbacks.onError(transferId, 'Peer transfer failed');
          this.cleanup(transferId);
        }
      };
    };

    this.sendSignal({
      type: 'file:accept',
      transferId,
      conversationId,
      targetUserId: peerId,
    });
  }

  async handleAccepted(transferId: string): Promise<void> {
    const entry = this.transfers.get(transferId);
    if (!entry || entry.direction !== 'outgoing') return;
    const offer = await entry.pc.createOffer();
    await entry.pc.setLocalDescription(offer);
    this.sendSignal({
      type: 'file:signal',
      transferId,
      conversationId: entry.conversationId,
      targetUserId: entry.peerId,
      signal: { sdp: offer },
    });
  }

  async handleSignal(transferId: string, signal: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }): Promise<void> {
    const entry = this.transfers.get(transferId);
    if (!entry) return;
    if (signal.sdp) {
      await entry.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      if (signal.sdp.type === 'offer') {
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        this.sendSignal({
          type: 'file:signal',
          transferId,
          conversationId: entry.conversationId,
          targetUserId: entry.peerId,
          signal: { sdp: answer },
        });
      }
    } else if (signal.candidate) {
      await entry.pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
    }
  }

  cancel(transferId: string, notifyPeer = true): void {
    const entry = this.transfers.get(transferId);
    if (!entry) return;
    entry.canceled = true;
    if (notifyPeer) {
      this.sendSignal({
        type: 'file:cancel',
        transferId,
        conversationId: entry.conversationId,
        targetUserId: entry.peerId,
      });
    }
    this.cleanup(transferId);
  }

  private async streamFileOverChannel(entry: ActivePeerTransfer): Promise<void> {
    const file = entry.file;
    const dc = entry.dc;
    if (!file || !dc) return;

    let offset = 0;
    entry.startedAt = performance.now();
    try {
      while (offset < file.size) {
        if (entry.canceled || dc.readyState !== 'open') return;
        if (dc.bufferedAmount > 2 * 1024 * 1024) {
          await new Promise<void>((resolve) => {
            dc.onbufferedamountlow = () => {
              dc.onbufferedamountlow = null;
              resolve();
            };
            window.setTimeout(resolve, 60);
          });
        }
        const end = Math.min(offset + P2P_CHUNK_SIZE, file.size);
        const buf = await file.slice(offset, end).arrayBuffer();
        dc.send(buf);
        offset = end;
        entry.transferredBytes = offset;
        const elapsed = Math.max(0.1, (performance.now() - entry.startedAt) / 1000);
        this.callbacks.onProgress(entry.transferId, offset, offset / elapsed);
      }
      if (!entry.canceled && dc.readyState === 'open') {
        dc.send('__EOF__');
        this.callbacks.onComplete(entry.transferId);
      }
    } catch {
      if (!entry.canceled) {
        this.callbacks.onError(entry.transferId, 'Direct transfer failed');
      }
      this.cleanup(entry.transferId);
    }
  }

  private cleanup(transferId: string): void {
    const entry = this.transfers.get(transferId);
    if (!entry) return;
    try {
      entry.dc?.close();
      entry.pc.close();
    } catch {
      // ignore close errors
    }
    this.transfers.delete(transferId);
  }

  disposeAll(): void {
    for (const id of Array.from(this.transfers.keys())) {
      this.cancel(id, false);
    }
  }
}
