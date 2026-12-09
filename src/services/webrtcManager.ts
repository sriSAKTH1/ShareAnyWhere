import { Socket } from 'socket.io-client';
import {
  FileMetadata,
  IceServerConfig,
  INITIAL_CHUNK_SIZE,
  sanitizeFileName,
} from '../shared/contracts';
import {
  decryptBinaryChunk,
  decryptTextPayload,
  derivePeerAesGcmKey,
  encryptBinaryChunk,
  encryptTextPayload,
  StreamingSha256,
} from './cryptoService';

export interface TransferProgressItem {
  transferId: string;
  fileId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  peerId: string;
  peerAlias: string;
  direction: 'sending' | 'receiving';
  bytesTransferred: number;
  speedBytesPerSec: number;
  status: 'queued' | 'transferring' | 'verifying' | 'completed' | 'cancelled' | 'failed';
  integrityVerified?: boolean;
  sha256?: string;
  downloadUrl?: string;
  savedToDisk?: boolean;
  error?: string;
  startedAt: number;
}

export interface DecryptedChatMessage {
  id: string;
  peerId: string;
  senderAlias: string;
  text: string;
  timestamp: number;
  direction: 'outgoing' | 'incoming';
  encrypted: boolean;
  deliveryState: 'sent' | 'delivered';
  contextId?: string;
  attachment?: {
    fileId: string;
    name: string;
    size: number;
    downloadUrl?: string;
  };
}

export interface PeerConnectionState {
  peerId: string;
  alias: string;
  connectionState: RTCPeerConnectionState;
  dataChannelOpen: boolean;
  usingTurnRelay: boolean;
  e2eeVerified: boolean;
}

export interface FileSystemWritableStreamLike {
  write: (data: BufferSource | Blob | string) => Promise<void>;
  close: () => Promise<void>;
  abort?: () => Promise<void>;
}

interface IncomingFileAccumulator {
  transferId: string;
  fileId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  remotePeerId: string;
  expectedChunks: number;
  receivedChunks: number;
  receivedBytes: number;
  blobParts: Blob[];
  hasher: StreamingSha256;
  writableStream?: FileSystemWritableStreamLike;
  startedAt: number;
  lastTickAt: number;
  encryptedChunks: boolean;
}

const HIGH_WATER_MARK = 4 * 1024 * 1024; // 4 MB bufferedAmount pause threshold
const LOW_WATER_MARK = 1 * 1024 * 1024;  // 1 MB resume threshold

export class WebRTCManager {
  private socket: Socket;
  private localPeerId: string;
  private localAlias: string;
  private localPrivateKey: CryptoKey;
  private localPublicKeyJwk: JsonWebKey;
  private iceConfig: IceServerConfig;

  private connections = new Map<string, RTCPeerConnection>();
  private pendingIceCandidates = new Map<string, RTCIceCandidateInit[]>();
  private chatChannels = new Map<string, RTCDataChannel>();
  private fileChannels = new Map<string, RTCDataChannel>();
  private peerAesKeys = new Map<string, CryptoKey>();
  private peerAliases = new Map<string, string>();
  private peerStates = new Map<string, PeerConnectionState>();

  private activeAbortControllers = new Map<string, AbortController>();
  private incomingAccumulators = new Map<string, IncomingFileAccumulator>();

  private onPeerStateChange: (states: PeerConnectionState[]) => void;
  private onTransferUpdate: (transfer: TransferProgressItem) => void;
  private onChatMessage: (msg: DecryptedChatMessage) => void;
  private onMessageDeliveryAck?: (messageId: string, remotePeerId: string) => void;
  private onTypingIndicator: (peerId: string, isTyping: boolean, contextId?: string) => void;
  private onConnectionError: (peerId: string, message: string) => void;

  constructor(params: {
    socket: Socket;
    localPeerId: string;
    localAlias: string;
    localPrivateKey: CryptoKey;
    localPublicKeyJwk: JsonWebKey;
    iceConfig: IceServerConfig;
    onPeerStateChange: (states: PeerConnectionState[]) => void;
    onTransferUpdate: (transfer: TransferProgressItem) => void;
    onChatMessage: (msg: DecryptedChatMessage) => void;
    onMessageDeliveryAck?: (messageId: string, remotePeerId: string) => void;
    onTypingIndicator: (peerId: string, isTyping: boolean, contextId?: string) => void;
    onConnectionError: (peerId: string, message: string) => void;
  }) {
    this.socket = params.socket;
    this.localPeerId = params.localPeerId;
    this.localAlias = params.localAlias;
    this.localPrivateKey = params.localPrivateKey;
    this.localPublicKeyJwk = params.localPublicKeyJwk;
    this.iceConfig = params.iceConfig;
    this.onPeerStateChange = params.onPeerStateChange;
    this.onTransferUpdate = params.onTransferUpdate;
    this.onChatMessage = params.onChatMessage;
    this.onMessageDeliveryAck = params.onMessageDeliveryAck;
    this.onTypingIndicator = params.onTypingIndicator;
    this.onConnectionError = params.onConnectionError;
  }

  public updateIdentity(localPeerId: string, localAlias: string, iceConfig?: IceServerConfig) {
    this.localPeerId = localPeerId;
    this.localAlias = localAlias;
    if (iceConfig) {
      this.iceConfig = iceConfig;
    }
  }

  public async registerRemotePublicKey(
    peerId: string,
    alias: string,
    remoteJwk?: Record<string, unknown>
  ): Promise<void> {
    this.peerAliases.set(peerId, alias);
    if (remoteJwk && !this.peerAesKeys.has(peerId)) {
      try {
        const aesKey = await derivePeerAesGcmKey(this.localPrivateKey, remoteJwk);
        this.peerAesKeys.set(peerId, aesKey);
        this.emitPeerState(peerId);
      } catch {
        // Fallback to WebRTC DTLS if JWK import fails
      }
    }
  }

  public async initiateConnection(
    remotePeerId: string,
    remoteAlias: string,
    contextId?: string,
    remoteJwk?: Record<string, unknown>
  ): Promise<RTCPeerConnection> {
    await this.registerRemotePublicKey(remotePeerId, remoteAlias, remoteJwk);

    const existing = this.connections.get(remotePeerId);
    const existingFileDc = this.fileChannels.get(remotePeerId);
    const existingChatDc = this.chatChannels.get(remotePeerId);
    const isHealthyConnection =
      existing &&
      existing.connectionState !== 'failed' &&
      existing.connectionState !== 'closed' &&
      existing.connectionState !== 'disconnected' &&
      existing.iceConnectionState !== 'failed' &&
      existing.iceConnectionState !== 'closed';

    if (
      isHealthyConnection &&
      ((existingFileDc &&
        (existingFileDc.readyState === 'open' || existingFileDc.readyState === 'connecting')) ||
        (existingChatDc &&
          (existingChatDc.readyState === 'open' || existingChatDc.readyState === 'connecting')) ||
        existing.remoteDescription !== null)
    ) {
      return existing;
    }

    const pc = this.createPeerConnection(remotePeerId, remoteAlias, contextId);

    const chatDc = pc.createDataChannel('shareflow-chat', { ordered: true });
    this.setupChatChannel(remotePeerId, chatDc);

    const fileDc = pc.createDataChannel('shareflow-files', { ordered: true });
    fileDc.binaryType = 'arraybuffer';
    fileDc.bufferedAmountLowThreshold = LOW_WATER_MARK;
    this.setupFileChannel(remotePeerId, fileDc);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    this.socket.emit('webrtc:signal', {
      targetPeerId: remotePeerId,
      contextId,
      signalType: 'offer',
      description: pc.localDescription,
      senderPublicKeyJwk: this.localPublicKeyJwk,
    });

    return pc;
  }

  private async flushQueuedCandidates(peerId: string, pc: RTCPeerConnection): Promise<void> {
    const queued = this.pendingIceCandidates.get(peerId);
    if (!queued || queued.length === 0) return;
    this.pendingIceCandidates.set(peerId, []);
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // ignore stale candidate
      }
    }
  }

  public async handleIncomingSignal(payload: {
    fromPeerId: string;
    fromAlias: string;
    contextId?: string;
    signalType: 'offer' | 'answer' | 'ice-candidate' | 'renegotiate';
    description?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
    senderPublicKeyJwk?: Record<string, unknown>;
  }): Promise<void> {
    const { fromPeerId, fromAlias, contextId, signalType, description, candidate, senderPublicKeyJwk } =
      payload;

    await this.registerRemotePublicKey(fromPeerId, fromAlias, senderPublicKeyJwk);

    let pc = this.connections.get(fromPeerId);
    if (!pc) {
      pc = this.createPeerConnection(fromPeerId, fromAlias, contextId);
    }

    try {
      if (signalType === 'offer' && description) {
        if (pc.signalingState !== 'stable') {
          // Resolve simultaneous offer glare deterministically
          const isPolite = this.localPeerId.localeCompare(fromPeerId) < 0;
          if (!isPolite) {
            return;
          }
          pc = this.createPeerConnection(fromPeerId, fromAlias, contextId);
        }
        await pc.setRemoteDescription(new RTCSessionDescription(description));
        await this.flushQueuedCandidates(fromPeerId, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.socket.emit('webrtc:signal', {
          targetPeerId: fromPeerId,
          contextId,
          signalType: 'answer',
          description: pc.localDescription,
          senderPublicKeyJwk: this.localPublicKeyJwk,
        });
      } else if (signalType === 'answer' && description) {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(description));
          await this.flushQueuedCandidates(fromPeerId, pc);
        }
      } else if (signalType === 'ice-candidate' && candidate) {
        if (pc.remoteDescription && pc.remoteDescription.type) {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } else {
          const list = this.pendingIceCandidates.get(fromPeerId) || [];
          list.push(candidate);
          this.pendingIceCandidates.set(fromPeerId, list);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WebRTC signaling error';
      this.onConnectionError(fromPeerId, msg);
    }
  }

  private createPeerConnection(
    remotePeerId: string,
    remoteAlias: string,
    contextId?: string
  ): RTCPeerConnection {
    const oldPc = this.connections.get(remotePeerId);
    if (oldPc) {
      try {
        oldPc.close();
      } catch {
        // ignore
      }
    }

    this.pendingIceCandidates.set(remotePeerId, []);

    const pc = new RTCPeerConnection({
      iceServers: this.iceConfig.iceServers,
    });

    this.connections.set(remotePeerId, pc);
    this.peerAliases.set(remotePeerId, remoteAlias);
    this.emitPeerState(remotePeerId);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.socket.emit('webrtc:signal', {
          targetPeerId: remotePeerId,
          contextId,
          signalType: 'ice-candidate',
          candidate: event.candidate.toJSON(),
        });
      }
    };

    const reportFailure = () => {
      const turnMsg = this.iceConfig.turnConfigured
        ? 'Direct P2P and TURN relay negotiation failed due to a restrictive firewall. ShareAnyWhere never uploads files to a fallback storage server.'
        : 'Direct WebRTC connection failed and no TURN relay is configured. ShareAnyWhere will never fall back to uploading files to cloud storage.';
      this.onConnectionError(remotePeerId, turnMsg);
    };

    pc.oniceconnectionstatechange = () => {
      this.emitPeerState(remotePeerId);
      if (pc.iceConnectionState === 'failed') {
        reportFailure();
      }
    };

    pc.onconnectionstatechange = async () => {
      this.emitPeerState(remotePeerId);

      if (pc.connectionState === 'connected') {
        await this.detectRelayTransport(remotePeerId, pc);
      } else if (pc.connectionState === 'failed') {
        reportFailure();
      }
    };

    pc.ondatachannel = (event) => {
      const dc = event.channel;
      if (dc.label === 'shareflow-chat') {
        this.setupChatChannel(remotePeerId, dc);
      } else if (dc.label === 'shareflow-files') {
        dc.binaryType = 'arraybuffer';
        dc.bufferedAmountLowThreshold = LOW_WATER_MARK;
        this.setupFileChannel(remotePeerId, dc);
      }
    };

    return pc;
  }

  private async detectRelayTransport(peerId: string, pc: RTCPeerConnection): Promise<void> {
    try {
      const stats = await pc.getStats();
      let usingRelay = false;
      stats.forEach((report) => {
        if (report.type === 'candidate-pair' && report.state === 'succeeded') {
          const localCandidate = stats.get(report.localCandidateId);
          const remoteCandidate = stats.get(report.remoteCandidateId);
          if (
            localCandidate?.candidateType === 'relay' ||
            remoteCandidate?.candidateType === 'relay'
          ) {
            usingRelay = true;
          }
        }
      });
      const current = this.peerStates.get(peerId);
      if (current) {
        current.usingTurnRelay = usingRelay;
        this.onPeerStateChange(Array.from(this.peerStates.values()));
      }
    } catch {
      // stats inspection is optional
    }
  }

  private setupChatChannel(remotePeerId: string, dc: RTCDataChannel): void {
    this.chatChannels.set(remotePeerId, dc);

    dc.onopen = () => {
      this.emitPeerState(remotePeerId);
    };

    dc.onclose = () => {
      this.emitPeerState(remotePeerId);
    };

    dc.onmessage = async (event) => {
      try {
        const packet = JSON.parse(event.data);
        if (packet.type === 'typing') {
          this.onTypingIndicator(remotePeerId, Boolean(packet.isTyping), packet.contextId);
          return;
        }
        if (packet.type === 'ack') {
          if (typeof packet.messageId === 'string') {
            this.onMessageDeliveryAck?.(packet.messageId, remotePeerId);
          }
          return;
        }
        if (packet.type === 'chat') {
          let plaintext = '';
          const aesKey = this.peerAesKeys.get(remotePeerId);
          if (packet.encrypted && aesKey && packet.iv && packet.ciphertext) {
            plaintext = await decryptTextPayload(aesKey, packet.iv, packet.ciphertext);
          } else if (!packet.encrypted && typeof packet.text === 'string') {
            plaintext = packet.text;
          } else {
            plaintext = '[Unable to decrypt message — key mismatch]';
          }

          const msg: DecryptedChatMessage = {
            id: packet.id || crypto.randomUUID(),
            peerId: remotePeerId,
            senderAlias: packet.senderAlias || this.peerAliases.get(remotePeerId) || 'Peer',
            text: plaintext,
            timestamp: packet.timestamp || Date.now(),
            direction: 'incoming',
            encrypted: Boolean(packet.encrypted),
            deliveryState: 'delivered',
            contextId: packet.contextId,
            attachment: packet.attachment,
          };
          this.onChatMessage(msg);

          if (dc.readyState === 'open') {
            dc.send(JSON.stringify({ type: 'ack', messageId: msg.id }));
          }
        }
      } catch {
        // Ignore malformed packet
      }
    };
  }

  private setupFileChannel(remotePeerId: string, dc: RTCDataChannel): void {
    this.fileChannels.set(remotePeerId, dc);

    dc.onopen = () => {
      this.emitPeerState(remotePeerId);
    };

    dc.onclose = () => {
      this.emitPeerState(remotePeerId);
    };

    let currentReceivingId: string | null = null;
    // Serialize all control and binary packets in strict arrival order
    let packetQueue: Promise<void> = Promise.resolve();

    const processPacket = async (data: string | ArrayBuffer | Blob) => {
      if (typeof data === 'string') {
        try {
          const control = JSON.parse(data);
          if (control.type === 'file-header') {
            const safeName = sanitizeFileName(control.fileName || 'shared_file');
            const transferId = control.transferId;
            currentReceivingId = transferId;

            const acc: IncomingFileAccumulator = {
              transferId,
              fileId: control.fileId,
              fileName: safeName,
              fileSize: Number(control.fileSize) || 0,
              mimeType: control.mimeType || 'application/octet-stream',
              remotePeerId,
              expectedChunks: Number(control.totalChunks) || 0,
              receivedChunks: 0,
              receivedBytes: 0,
              blobParts: [],
              hasher: new StreamingSha256(),
              startedAt: Date.now(),
              lastTickAt: Date.now(),
              encryptedChunks: Boolean(control.encryptedChunks),
            };
            this.incomingAccumulators.set(transferId, acc);

            this.onTransferUpdate({
              transferId,
              fileId: acc.fileId,
              fileName: acc.fileName,
              fileSize: acc.fileSize,
              mimeType: acc.mimeType,
              peerId: remotePeerId,
              peerAlias: this.peerAliases.get(remotePeerId) || 'Peer',
              direction: 'receiving',
              bytesTransferred: 0,
              speedBytesPerSec: 0,
              status: 'transferring',
              startedAt: acc.startedAt,
            });
          } else if (control.type === 'file-cancel') {
            // Can be received either by receiver (when sender cancels) or by sender (when receiver cancels)
            const senderAbort = this.activeAbortControllers.get(control.transferId);
            if (senderAbort) {
              senderAbort.abort();
            }

            const acc = this.incomingAccumulators.get(control.transferId);
            if (acc) {
              this.incomingAccumulators.delete(control.transferId);
              if (acc.writableStream?.abort) {
                await acc.writableStream.abort().catch(() => {});
              }
              this.onTransferUpdate({
                transferId: acc.transferId,
                fileId: acc.fileId,
                fileName: acc.fileName,
                fileSize: acc.fileSize,
                mimeType: acc.mimeType,
                peerId: remotePeerId,
                peerAlias: this.peerAliases.get(remotePeerId) || 'Peer',
                direction: 'receiving',
                bytesTransferred: acc.receivedBytes,
                speedBytesPerSec: 0,
                status: 'cancelled',
                error: 'Cancelled by remote peer',
                startedAt: acc.startedAt,
              });
            }
          } else if (control.type === 'file-complete') {
            const acc = this.incomingAccumulators.get(control.transferId);
            if (!acc) return;

            this.onTransferUpdate({
              transferId: acc.transferId,
              fileId: acc.fileId,
              fileName: acc.fileName,
              fileSize: acc.fileSize,
              mimeType: acc.mimeType,
              peerId: remotePeerId,
              peerAlias: this.peerAliases.get(remotePeerId) || 'Peer',
              direction: 'receiving',
              bytesTransferred: acc.receivedBytes,
              speedBytesPerSec: 0,
              status: 'verifying',
              startedAt: acc.startedAt,
            });

            // Finalize incremental SHA-256 hash across all received chunks (supports up to 5 GB with O(1) memory)
            const computedHash = acc.hasher.digestHex();
            const integrityVerified =
              !control.sha256 ||
              computedHash.toLowerCase() === String(control.sha256).toLowerCase();

            if (!integrityVerified) {
              if (acc.writableStream?.abort) {
                await acc.writableStream.abort().catch(() => {});
              }
              this.incomingAccumulators.delete(acc.transferId);
              this.onTransferUpdate({
                transferId: acc.transferId,
                fileId: acc.fileId,
                fileName: acc.fileName,
                fileSize: acc.fileSize,
                mimeType: acc.mimeType,
                peerId: remotePeerId,
                peerAlias: this.peerAliases.get(remotePeerId) || 'Peer',
                direction: 'receiving',
                bytesTransferred: acc.receivedBytes,
                speedBytesPerSec: 0,
                status: 'failed',
                integrityVerified: false,
                error: 'SHA-256 integrity check failed: file bytes did not match sender digest.',
                startedAt: acc.startedAt,
              });
              return;
            }

            let downloadUrl: string | undefined;
            let savedToDisk = false;

            if (acc.writableStream) {
              await acc.writableStream.close();
              savedToDisk = true;
            }

            if (acc.blobParts.length > 0 || acc.fileSize === 0) {
              const assembledBlob = new Blob(acc.blobParts, { type: acc.mimeType });
              downloadUrl = URL.createObjectURL(assembledBlob);
            }

            this.incomingAccumulators.delete(acc.transferId);

            this.onTransferUpdate({
              transferId: acc.transferId,
              fileId: acc.fileId,
              fileName: acc.fileName,
              fileSize: acc.fileSize,
              mimeType: acc.mimeType,
              peerId: remotePeerId,
              peerAlias: this.peerAliases.get(remotePeerId) || 'Peer',
              direction: 'receiving',
              bytesTransferred: acc.fileSize,
              speedBytesPerSec: 0,
              status: 'completed',
              integrityVerified: true,
              sha256: computedHash,
              downloadUrl,
              savedToDisk,
              startedAt: acc.startedAt,
            });
          }
        } catch {
          // ignore invalid control json
        }
        return;
      }

      // Convert Blob to ArrayBuffer if browser delivered binary frame as Blob
      let binaryBuffer: ArrayBuffer | null = null;
      if (data instanceof ArrayBuffer) {
        binaryBuffer = data;
      } else if (typeof Blob !== 'undefined' && data instanceof Blob) {
        binaryBuffer = await data.arrayBuffer();
      }

      if (binaryBuffer && currentReceivingId) {
        const acc = this.incomingAccumulators.get(currentReceivingId);
        if (!acc) return;

        try {
          const aesKey = acc.encryptedChunks ? this.peerAesKeys.get(remotePeerId) : undefined;
          const plainChunk = await decryptBinaryChunk(aesKey, binaryBuffer);

          // Update streaming SHA-256 digest immediately
          acc.hasher.update(plainChunk);

          if (acc.writableStream) {
            await acc.writableStream.write(plainChunk);
          } else {
            acc.blobParts.push(new Blob([plainChunk], { type: acc.mimeType }));
          }

          acc.receivedChunks += 1;
          acc.receivedBytes += plainChunk.byteLength;

          const now = Date.now();
          const elapsedSec = Math.max(0.1, (now - acc.startedAt) / 1000);
          const speed = Math.round(acc.receivedBytes / elapsedSec);

          if (now - acc.lastTickAt >= 100 || acc.receivedBytes >= acc.fileSize) {
            acc.lastTickAt = now;
            this.onTransferUpdate({
              transferId: acc.transferId,
              fileId: acc.fileId,
              fileName: acc.fileName,
              fileSize: acc.fileSize,
              mimeType: acc.mimeType,
              peerId: remotePeerId,
              peerAlias: this.peerAliases.get(remotePeerId) || 'Peer',
              direction: 'receiving',
              bytesTransferred: acc.receivedBytes,
              speedBytesPerSec: speed,
              status: 'transferring',
              startedAt: acc.startedAt,
            });
          }
        } catch {
          this.onTransferUpdate({
            transferId: acc.transferId,
            fileId: acc.fileId,
            fileName: acc.fileName,
            fileSize: acc.fileSize,
            mimeType: acc.mimeType,
            peerId: remotePeerId,
            peerAlias: this.peerAliases.get(remotePeerId) || 'Peer',
            direction: 'receiving',
            bytesTransferred: acc.receivedBytes,
            speedBytesPerSec: 0,
            status: 'failed',
            error: 'Chunk decryption failed.',
            startedAt: acc.startedAt,
          });
        }
      }
    };

    dc.onmessage = (event) => {
      packetQueue = packetQueue
        .then(() => processPacket(event.data))
        .catch(() => {});
    };
  }

  /**
   * Sends a file directly over WebRTC DataChannel in 256 KB chunks with bufferedAmount backpressure,
   * application-layer AES-GCM encryption, cancellation, and streaming SHA-256 verification up to 5 GB.
   */
  public async sendFileToPeer(
    remotePeerId: string,
    file: File,
    fileMeta: FileMetadata,
    contextId?: string
  ): Promise<void> {
    let dc = this.fileChannels.get(remotePeerId);
    if (!dc || dc.readyState !== 'open') {
      await this.initiateConnection(
        remotePeerId,
        this.peerAliases.get(remotePeerId) || 'Peer',
        contextId
      );
      // Wait up to 10 seconds for DataChannel to open
      for (let i = 0; i < 100; i++) {
        await new Promise((r) => setTimeout(r, 100));
        dc = this.fileChannels.get(remotePeerId);
        if (dc && dc.readyState === 'open') break;
      }
    }

    if (!dc || dc.readyState !== 'open') {
      throw new Error('WebRTC DataChannel is not open. Establish a direct peer connection first.');
    }

    const transferId = crypto.randomUUID();
    const abortController = new AbortController();
    this.activeAbortControllers.set(transferId, abortController);

    const chunkSize = INITIAL_CHUNK_SIZE; // 256 KB
    const totalChunks = Math.ceil(file.size / chunkSize) || 1;
    const startedAt = Date.now();
    const aesKey = this.peerAesKeys.get(remotePeerId);
    const useE2ee = Boolean(aesKey);
    const streamingHasher = new StreamingSha256();

    this.onTransferUpdate({
      transferId,
      fileId: fileMeta.id,
      fileName: fileMeta.name,
      fileSize: file.size,
      mimeType: file.type || 'application/octet-stream',
      peerId: remotePeerId,
      peerAlias: this.peerAliases.get(remotePeerId) || 'Peer',
      direction: 'sending',
      bytesTransferred: 0,
      speedBytesPerSec: 0,
      status: 'transferring',
      startedAt,
    });

    dc.send(
      JSON.stringify({
        type: 'file-header',
        transferId,
        fileId: fileMeta.id,
        fileName: fileMeta.name,
        fileSize: file.size,
        mimeType: file.type || 'application/octet-stream',
        totalChunks,
        encryptedChunks: useE2ee,
      })
    );

    let offset = 0;
    let lastReportAt = Date.now();

    try {
      while (offset < file.size) {
        if (abortController.signal.aborted) {
          if (dc.readyState === 'open') {
            dc.send(JSON.stringify({ type: 'file-cancel', transferId }));
          }
          this.onTransferUpdate({
            transferId,
            fileId: fileMeta.id,
            fileName: fileMeta.name,
            fileSize: file.size,
            mimeType: file.type,
            peerId: remotePeerId,
            peerAlias: this.peerAliases.get(remotePeerId) || 'Peer',
            direction: 'sending',
            bytesTransferred: offset,
            speedBytesPerSec: 0,
            status: 'cancelled',
            startedAt,
          });
          return;
        }

        // Apply DataChannel backpressure whenever bufferedAmount exceeds HIGH_WATER_MARK (4 MB)
        if (dc.bufferedAmount > HIGH_WATER_MARK) {
          await new Promise<void>((resolve) => {
            const onLow = () => {
              dc?.removeEventListener('bufferedamountlow', onLow);
              resolve();
            };
            dc?.addEventListener('bufferedamountlow', onLow);
            setTimeout(onLow, 1500);
          });
        }

        const slice = file.slice(offset, offset + chunkSize);
        const rawChunk = await slice.arrayBuffer();
        streamingHasher.update(rawChunk);

        const outgoingChunk = await encryptBinaryChunk(aesKey, rawChunk);

        dc.send(outgoingChunk);
        offset += rawChunk.byteLength;

        const now = Date.now();
        const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
        const speed = Math.round(offset / elapsedSec);

        if (now - lastReportAt >= 100 || offset >= file.size) {
          lastReportAt = now;
          this.onTransferUpdate({
            transferId,
            fileId: fileMeta.id,
            fileName: fileMeta.name,
            fileSize: file.size,
            mimeType: file.type,
            peerId: remotePeerId,
            peerAlias: this.peerAliases.get(remotePeerId) || 'Peer',
            direction: 'sending',
            bytesTransferred: offset,
            speedBytesPerSec: speed,
            status: 'transferring',
            startedAt,
          });
        }
      }

      const sha256 = streamingHasher.digestHex();

      dc.send(
        JSON.stringify({
          type: 'file-complete',
          transferId,
          fileId: fileMeta.id,
          sha256,
        })
      );

      this.onTransferUpdate({
        transferId,
        fileId: fileMeta.id,
        fileName: fileMeta.name,
        fileSize: file.size,
        mimeType: file.type,
        peerId: remotePeerId,
        peerAlias: this.peerAliases.get(remotePeerId) || 'Peer',
        direction: 'sending',
        bytesTransferred: file.size,
        speedBytesPerSec: 0,
        status: 'completed',
        integrityVerified: true,
        sha256,
        startedAt,
      });
    } finally {
      this.activeAbortControllers.delete(transferId);
    }
  }

  public cancelTransfer(transferId: string): void {
    const controller = this.activeAbortControllers.get(transferId);
    if (controller) {
      controller.abort();
    }
    const incoming = this.incomingAccumulators.get(transferId);
    if (incoming) {
      this.incomingAccumulators.delete(transferId);
      if (incoming.writableStream?.abort) {
        incoming.writableStream.abort().catch(() => {});
      }
      const dc = this.fileChannels.get(incoming.remotePeerId);
      if (dc && dc.readyState === 'open') {
        dc.send(JSON.stringify({ type: 'file-cancel', transferId }));
      }
      this.onTransferUpdate({
        transferId: incoming.transferId,
        fileId: incoming.fileId,
        fileName: incoming.fileName,
        fileSize: incoming.fileSize,
        mimeType: incoming.mimeType,
        peerId: incoming.remotePeerId,
        peerAlias: this.peerAliases.get(incoming.remotePeerId) || 'Peer',
        direction: 'receiving',
        bytesTransferred: incoming.receivedBytes,
        speedBytesPerSec: 0,
        status: 'cancelled',
        error: 'Cancelled by receiver',
        startedAt: incoming.startedAt,
      });
    }
  }

  public async sendEncryptedChatMessage(
    remotePeerId: string,
    plaintext: string,
    contextId?: string,
    attachment?: DecryptedChatMessage['attachment'],
    customMessageId?: string
  ): Promise<DecryptedChatMessage> {
    let dc = this.chatChannels.get(remotePeerId);
    if (!dc || dc.readyState !== 'open') {
      await this.initiateConnection(
        remotePeerId,
        this.peerAliases.get(remotePeerId) || 'Peer',
        contextId
      );
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 100));
        dc = this.chatChannels.get(remotePeerId);
        if (dc && dc.readyState === 'open') break;
      }
    }

    if (!dc || dc.readyState !== 'open') {
      throw new Error('Direct encrypted DataChannel is still negotiating. Please try again in a moment.');
    }

    const msgId = customMessageId || crypto.randomUUID();
    const timestamp = Date.now();
    const aesKey = this.peerAesKeys.get(remotePeerId);

    if (aesKey) {
      const { iv, ciphertext } = await encryptTextPayload(aesKey, plaintext);
      dc.send(
        JSON.stringify({
          type: 'chat',
          id: msgId,
          senderAlias: this.localAlias,
          timestamp,
          encrypted: true,
          iv,
          ciphertext,
          contextId,
          attachment,
        })
      );
    } else {
      dc.send(
        JSON.stringify({
          type: 'chat',
          id: msgId,
          senderAlias: this.localAlias,
          timestamp,
          encrypted: false,
          text: plaintext,
          contextId,
          attachment,
        })
      );
    }

    return {
      id: msgId,
      peerId: remotePeerId,
      senderAlias: this.localAlias,
      text: plaintext,
      timestamp,
      direction: 'outgoing',
      encrypted: Boolean(aesKey),
      deliveryState: 'sent',
      contextId,
      attachment,
    };
  }

  public sendTypingState(remotePeerId: string, isTyping: boolean, contextId?: string): void {
    const dc = this.chatChannels.get(remotePeerId);
    if (dc && dc.readyState === 'open') {
      dc.send(
        JSON.stringify({
          type: 'typing',
          isTyping,
          contextId,
        })
      );
    }
  }

  public disconnectPeer(peerId: string): void {
    const chatDc = this.chatChannels.get(peerId);
    chatDc?.close();
    this.chatChannels.delete(peerId);

    const fileDc = this.fileChannels.get(peerId);
    fileDc?.close();
    this.fileChannels.delete(peerId);

    const pc = this.connections.get(peerId);
    pc?.close();
    this.connections.delete(peerId);

    this.pendingIceCandidates.delete(peerId);
    this.peerStates.delete(peerId);
    this.onPeerStateChange(Array.from(this.peerStates.values()));
  }

  public disconnectAll(): void {
    for (const peerId of Array.from(this.connections.keys())) {
      this.disconnectPeer(peerId);
    }
  }

  private emitPeerState(peerId: string): void {
    const pc = this.connections.get(peerId);
    const chatDc = this.chatChannels.get(peerId);
    const fileDc = this.fileChannels.get(peerId);
    if (!pc) return;

    const prev = this.peerStates.get(peerId);
    const state: PeerConnectionState = {
      peerId,
      alias: this.peerAliases.get(peerId) || 'Peer',
      connectionState: pc.connectionState,
      dataChannelOpen:
        chatDc?.readyState === 'open' || fileDc?.readyState === 'open',
      usingTurnRelay: prev?.usingTurnRelay ?? false,
      e2eeVerified: this.peerAesKeys.has(peerId),
    };
    this.peerStates.set(peerId, state);
    this.onPeerStateChange(Array.from(this.peerStates.values()));
  }
}

/**
 * Helper to save received file using File System Access API (chunked stream writing) when supported,
 * with standard browser anchor download fallback.
 */
export async function saveReceivedFile(
  downloadUrl: string,
  suggestedName: string
): Promise<boolean> {
  const safeName = sanitizeFileName(suggestedName);
  const win = window as unknown as {
    showSaveFilePicker?: (opts: { suggestedName: string }) => Promise<{
      createWritable: () => Promise<FileSystemWritableStreamLike>;
    }>;
  };

  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const response = await fetch(downloadUrl);
      const blob = await response.blob();
      const handle = await win.showSaveFilePicker({ suggestedName: safeName });
      const writable = await handle.createWritable();

      // Stream in 1 MB slices to avoid large contiguous memory copies
      const sliceSize = 1024 * 1024;
      for (let offset = 0; offset < blob.size; offset += sliceSize) {
        const chunk = blob.slice(offset, offset + sliceSize);
        await writable.write(chunk);
      }
      await writable.close();
      return true;
    } catch {
      // Fallback to standard download if user cancelled or iframe restricted showSaveFilePicker
    }
  }

  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}
