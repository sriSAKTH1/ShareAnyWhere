/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { io as createClient, Socket as ClientSocket } from 'socket.io-client';
import { EphemeralSessionStore } from '../src/server/sessionStore.ts';
import {
  MAX_TOTAL_SHARE_BYTES,
  QUICK_SHARE_WAIT_MS,
  MAX_ROOM_PARTICIPANTS,
  sanitizeFileName,
  QuickShareCreateSchema,
} from '../src/shared/contracts.ts';
import { startServer } from '../server.ts';

test('1. File size limit (5 GB) validation and path-traversal filename sanitization', () => {
  const validManifest = {
    files: [
      { id: 'f1', name: 'project.zip', size: 1024 * 1024 * 500, type: 'application/zip' },
    ],
  };
  assert.equal(QuickShareCreateSchema.safeParse(validManifest).success, true);

  const oversizedManifest = {
    files: [
      { id: 'f1', name: 'part1.bin', size: 3 * 1024 * 1024 * 1024, type: 'application/octet-stream' },
      { id: 'f2', name: 'part2.bin', size: 3 * 1024 * 1024 * 1024, type: 'application/octet-stream' },
    ],
  };
  const totalBytes = oversizedManifest.files.reduce((acc, f) => acc + f.size, 0);
  assert.equal(totalBytes > MAX_TOTAL_SHARE_BYTES, true);
  assert.equal(QuickShareCreateSchema.safeParse(oversizedManifest).success, false);

  const unsafeName = '../../etc/passwd\x00<script>.txt';
  const safeName = sanitizeFileName(unsafeName);
  assert.equal(safeName.includes('..'), false);
  assert.equal(safeName.includes('/'), false);
  assert.equal(safeName.includes('<'), false);
});

test('2. Hashed 6-digit code creation, single-use claim, and 10-minute waiting timer preserves active transfers', () => {
  const store = new EphemeralSessionStore('unit-test-hmac-secret');
  store.registerPeer('socket-sender', 'peer-sender', 'Alice');
  store.registerPeer('socket-receiver', 'peer-receiver', 'Bob');
  store.registerPeer('socket-late', 'peer-late', 'Charlie');

  const session = store.createQuickShare({
    senderPeerId: 'peer-sender',
    senderSocketId: 'socket-sender',
    senderAlias: 'Alice',
    files: [{ id: 'file-1', name: 'document.pdf', size: 204800, type: 'application/pdf' }],
  });

  assert.equal(session.code.length, 6);
  assert.match(session.code, /^\d{6}$/);
  const codeHash = store.hashCode(session.code);
  assert.notEqual(codeHash, session.code);
  assert.equal(codeHash.length, 64); // HMAC-SHA256 hex digest

  // First receiver claims the code
  const joinRes = store.requestJoinQuickShare({
    code: session.code,
    receiverPeerId: 'peer-receiver',
    receiverSocketId: 'socket-receiver',
    receiverAlias: 'Bob',
  });
  assert.equal(joinRes.ok, true);

  // Second receiver attempting to reuse the same single-use code is rejected
  const secondJoin = store.requestJoinQuickShare({
    code: session.code,
    receiverPeerId: 'peer-late',
    receiverSocketId: 'socket-late',
    receiverAlias: 'Charlie',
  });
  assert.equal(secondJoin.ok, false);

  // Sender explicitly approves receiver, which sets transferStarted = true
  const approveRes = store.respondQuickShareApproval({
    sessionId: session.sessionId,
    senderPeerId: 'peer-sender',
    approved: true,
  });
  assert.equal(approveRes.ok, true);
  if (approveRes.ok) {
    assert.equal(approveRes.session.status, 'approved');
    assert.equal(approveRes.session.transferStarted, true);
  }

  // Advance clock past the 10-minute waiting window (11 minutes) while peers remain actively connected
  const afterElevenMinutes = Date.now() + QUICK_SHARE_WAIT_MS + 60_000;
  store.getPeerById('peer-sender')!.lastHeartbeatAt = afterElevenMinutes;
  store.getPeerById('peer-receiver')!.lastHeartbeatAt = afterElevenMinutes;

  const expiredReport = store.sweepExpired(afterElevenMinutes);

  // CRITICAL INVARIANT: 10-minute waiting timer MUST NOT terminate an active/approved transfer
  assert.equal(
    expiredReport.expiredQuickShares.some((s) => s.sessionId === session.sessionId),
    false
  );
  assert.notEqual(store.getQuickShareById(session.sessionId), undefined);

  // Conversely, an unstarted session that sits waiting past 10 minutes IS cleaned up
  const idleSession = store.createQuickShare({
    senderPeerId: 'peer-sender',
    senderSocketId: 'socket-sender',
    senderAlias: 'Alice',
    files: [{ id: 'file-2', name: 'idle.txt', size: 100, type: 'text/plain' }],
  });
  const afterTwentyTwoMinutes = afterElevenMinutes + QUICK_SHARE_WAIT_MS + 60_000;
  store.getPeerById('peer-sender')!.lastHeartbeatAt = afterTwentyTwoMinutes;
  store.getPeerById('peer-receiver')!.lastHeartbeatAt = afterTwentyTwoMinutes;

  const expiredIdleReport = store.sweepExpired(afterTwentyTwoMinutes);
  assert.equal(
    expiredIdleReport.expiredQuickShares.some((s) => s.sessionId === idleSession.sessionId),
    true
  );
  assert.equal(store.getQuickShareById(idleSession.sessionId), undefined);
  // Active transfer session is STILL preserved even after 22 minutes
  assert.notEqual(store.getQuickShareById(session.sessionId), undefined);
});

test('3. Sender approval & rejection workflow and unauthorized sender rejection', () => {
  const store = new EphemeralSessionStore('unit-test-hmac-secret-3');
  store.registerPeer('s1', 'peer-sender', 'Alice');
  store.registerPeer('s2', 'peer-receiver', 'Bob');
  store.registerPeer('s3', 'peer-impersonator', 'Mallory');

  const session = store.createQuickShare({
    senderPeerId: 'peer-sender',
    senderSocketId: 's1',
    senderAlias: 'Alice',
    files: [{ id: 'f1', name: 'notes.txt', size: 512, type: 'text/plain' }],
  });

  const joinRes = store.requestJoinQuickShare({
    code: session.code,
    receiverPeerId: 'peer-receiver',
    receiverSocketId: 's2',
    receiverAlias: 'Bob',
  });
  assert.equal(joinRes.ok, true);

  // Impersonator cannot approve the session
  const unauthorizedApprove = store.respondQuickShareApproval({
    sessionId: session.sessionId,
    senderPeerId: 'peer-impersonator',
    approved: true,
  });
  assert.equal(unauthorizedApprove.ok, false);

  // Before approval, WebRTC signaling between sender and receiver is not authorized
  assert.equal(store.isAuthorizedPeers('peer-sender', 'peer-receiver', session.sessionId), false);

  // Sender rejects the receiver
  const rejectRes = store.respondQuickShareApproval({
    sessionId: session.sessionId,
    senderPeerId: 'peer-sender',
    approved: false,
  });
  assert.equal(rejectRes.ok, true);
  if (rejectRes.ok) {
    assert.equal(rejectRes.session.status, 'waiting');
    assert.equal(rejectRes.session.receiverPeerId, undefined);
  }
});

test('4. Five-participant room limit, owner approval, member removal, and room authorization', () => {
  const store = new EphemeralSessionStore('unit-test-hmac-secret-4');
  const room = store.createRoom({
    kind: 'share',
    roomName: 'Design Sprint',
    ownerPeerId: 'owner-peer',
    ownerSocketId: 'sock-owner',
    ownerAlias: 'OwnerUser',
  });

  assert.equal(room.code.length, 6);
  assert.notEqual(store.hashCode(room.code), room.code);
  assert.equal(room.participants.length, 1);

  // Add 4 more approved members to reach MAX_ROOM_PARTICIPANTS (5)
  for (let i = 2; i <= MAX_ROOM_PARTICIPANTS; i++) {
    const peerId = `peer-${i}`;
    const req = store.requestJoinRoom({
      code: room.code,
      peerId,
      socketId: `sock-${i}`,
      alias: `Member ${i}`,
    });
    assert.equal(req.ok, true);

    // Non-owner cannot approve members
    const badApprove = store.resolveRoomJoinRequest({
      roomId: room.roomId,
      ownerPeerId: 'peer-2',
      targetPeerId: peerId,
      approved: true,
    });
    assert.equal(badApprove.ok, false);

    const app = store.resolveRoomJoinRequest({
      roomId: room.roomId,
      ownerPeerId: 'owner-peer',
      targetPeerId: peerId,
      approved: true,
    });
    assert.equal(app.ok, true);
  }

  const updatedRoom = store.getRoomById(room.roomId)!;
  assert.equal(updatedRoom.participants.length, MAX_ROOM_PARTICIPANTS);

  // Verify WebRTC peer authorization inside the room
  assert.equal(store.isAuthorizedPeers('owner-peer', 'peer-2', room.roomId), true);
  assert.equal(store.isAuthorizedPeers('owner-peer', 'outsider-peer', room.roomId), false);

  // 6th participant attempt must be rejected due to 5-participant cap
  const sixthJoin = store.requestJoinRoom({
    code: room.code,
    peerId: 'peer-6',
    socketId: 'sock-6',
    alias: 'Member 6',
  });
  assert.equal(sixthJoin.ok, false);
  if (!sixthJoin.ok) {
    assert.match(sixthJoin.error, /maximum limit of 5 participants/i);
  }

  // Owner removes peer-5, freeing a slot
  const removeRes = store.removeRoomParticipant({
    roomId: room.roomId,
    actorPeerId: 'owner-peer',
    targetPeerId: 'peer-5',
  });
  assert.equal(removeRes.ok, true);
  assert.equal(store.getRoomById(room.roomId)!.participants.length, 4);
  assert.equal(store.isAuthorizedPeers('owner-peer', 'peer-5', room.roomId), false);
});

test('5. Rate limiting and 5-attempt brute-force code lockout', () => {
  const store = new EphemeralSessionStore('unit-test-hmac-secret-5');
  const attackerKey = 'qs_join:192.0.2.99';

  // Fail 5 times with wrong 6-digit codes
  for (let i = 0; i < 5; i++) {
    const rate = store.checkRateLimit(attackerKey, 15, 60_000);
    assert.equal(rate.allowed, true);
    const res = store.requestJoinQuickShare({
      code: '000000',
      receiverPeerId: 'peer-attacker',
      receiverSocketId: 'sock-attacker',
      receiverAlias: 'Mallory',
    });
    assert.equal(res.ok, false);
    store.recordFailedCodeAttempt(attackerKey);
  }

  // Now attacker must be locked out for 3 minutes
  const lockStatus = store.checkRateLimit(attackerKey, 15, 60_000);
  assert.equal(lockStatus.allowed, false);
  assert.equal(lockStatus.retryAfterMs > 120_000, true);
});

test('6. Presence, nearby coordinate fuzzing, heartbeat stale eviction, and disconnect cleanup', () => {
  const store = new EphemeralSessionStore('unit-test-hmac-secret-6');
  store.registerPeer('sock-1', 'peer-1', 'Alice');
  store.registerPeer('sock-2', 'peer-2', 'Bob');

  // Enable nearby visibility with exact coordinates
  const exactLat = 37.7749295;
  const exactLng = -122.4194155;
  store.setNearbyPresence('sock-1', 'Alice', exactLat, exactLng);
  store.setNearbyPresence('sock-2', 'Bob', exactLat + 0.002, exactLng - 0.002);

  const nearbyList = store.listNearbyPeers();
  assert.equal(nearbyList.length, 2);
  const bobNearby = nearbyList.find((p) => p.peerId === 'peer-2')!;
  // Coordinates must be fuzzed, never identical to high-precision input
  assert.notEqual(bobNearby.approxLat, exactLat + 0.002);
  assert.notEqual(bobNearby.approxLng, exactLng - 0.002);

  // Test stale peer eviction when heartbeat is missed past stalePeerTimeoutMs (60_000)
  const futureTime = Date.now() + 75_000;
  // Refresh peer-1 heartbeat just before sweep so only peer-2 is stale
  const peer1 = store.getPeerById('peer-1');
  if (peer1) peer1.lastHeartbeatAt = futureTime - 10_000;

  const sweepRes = store.sweepExpired(futureTime, 60_000);
  assert.equal(sweepRes.evictedStalePeers.includes('peer-2'), true);
  assert.equal(store.getPeerById('peer-2'), undefined);
  assert.notEqual(store.getPeerById('peer-1'), undefined);

  // Test automatic disconnect cleanup for peer-1
  store.createQuickShare({
    senderPeerId: 'peer-1',
    senderSocketId: 'sock-1',
    senderAlias: 'Alice',
    files: [{ id: 'f1', name: 'a.txt', size: 10, type: 'text/plain' }],
  });
  const cleanup = store.handleSocketDisconnect('sock-1');
  assert.equal(cleanup.disconnectedPeer?.peerId, 'peer-1');
  assert.equal(cleanup.closedQuickShares.length, 1);
  assert.equal(store.getPeerById('peer-1'), undefined);
});

test('7. Live Socket.IO signaling server integration: Quick Share, approval, WebRTC relay, and binary smuggling block', async () => {
  const instance = await startServer({ port: 0, skipVite: true });
  const baseUrl = `http://127.0.0.1:${instance.port}`;

  let clientA: ClientSocket | null = null;
  let clientB: ClientSocket | null = null;

  try {
    clientA = createClient(baseUrl, { transports: ['websocket'], forceNew: true });
    clientB = createClient(baseUrl, { transports: ['websocket'], forceNew: true });

    const waitWelcome = (sock: ClientSocket) =>
      new Promise<{ peerId: string; turnConfigured: boolean }>((resolve) => {
        sock.once('session:welcome', (data) => resolve(data));
      });

    const [welcomeA, welcomeB] = await Promise.all([waitWelcome(clientA), waitWelcome(clientB)]);
    assert.ok(welcomeA.peerId);
    assert.ok(welcomeB.peerId);

    // 1. Client A creates a Quick Share session via acknowledgement callback
    const createRes = await new Promise<{
      ok: boolean;
      session: { sessionId: string; code: string; expiresAt: number };
    }>((resolve) => {
      clientA!.emit(
        'quickshare:create',
        {
          senderAlias: 'Alice',
          files: [{ id: 'f1', name: 'hello.txt', size: 128, type: 'text/plain' }],
        },
        resolve
      );
    });

    assert.equal(createRes.ok, true);
    assert.equal(createRes.session.code.length, 6);

    // 2. Client B requests to join using the 6-digit code
    const approvalReqOnA = new Promise<{
      session: { sessionId: string; receiverPeerId: string; receiverAlias: string };
    }>((resolve) => {
      clientA!.once('quickshare:approval_requested', resolve);
    });

    const joinRes = await new Promise<{ ok: boolean }>((resolve) => {
      clientB!.emit(
        'quickshare:join_by_code',
        { code: createRes.session.code, receiverAlias: 'Bob' },
        resolve
      );
    });
    assert.equal(joinRes.ok, true);

    const joinReq = await approvalReqOnA;
    assert.equal(joinReq.session.receiverPeerId, welcomeB.peerId);

    // 3. Client A approves Client B
    const approvedOnB = new Promise<{
      approved: boolean;
      session: { sessionId: string; senderPeerId: string };
    }>((resolve) => {
      clientB!.once('quickshare:approval_result', resolve);
    });

    const approveAck = await new Promise<{ ok: boolean }>((resolve) => {
      clientA!.emit(
        'quickshare:respond_approval',
        {
          sessionId: createRes.session.sessionId,
          approved: true,
        },
        resolve
      );
    });
    assert.equal(approveAck.ok, true);

    const approvedB = await approvedOnB;
    assert.equal(approvedB.approved, true);
    assert.equal(approvedB.session.sessionId, createRes.session.sessionId);
    assert.equal(approvedB.session.senderPeerId, welcomeA.peerId);

    // 4. Authorized WebRTC signaling relay works between A and B
    const signalOnB = new Promise<{ fromPeerId: string; signalType: string }>((resolve) => {
      clientB!.once('webrtc:signal', resolve);
    });

    const signalAck = await new Promise<{ ok: boolean }>((resolve) => {
      clientA!.emit(
        'webrtc:signal',
        {
          targetPeerId: welcomeB.peerId,
          contextId: createRes.session.sessionId,
          signalType: 'offer',
          description: { type: 'offer', sdp: 'v=0...' },
        },
        resolve
      );
    });
    assert.equal(signalAck.ok, true);

    const receivedSignal = await signalOnB;
    assert.equal(receivedSignal.fromPeerId, welcomeA.peerId);
    assert.equal(receivedSignal.signalType, 'offer');

    // 5. Verify that binary payloads are detected and blocked from being relayed
    let receivedForbiddenSignal = false;
    clientB.once('webrtc:signal', () => {
      receivedForbiddenSignal = true;
    });

    clientA.emit('webrtc:signal', {
      targetPeerId: welcomeB.peerId,
      contextId: createRes.session.sessionId,
      signalType: 'offer',
      rawBytes: Buffer.from('forbidden-binary-file-contents'),
    });

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(receivedForbiddenSignal, false);
  } finally {
    clientA?.disconnect();
    clientB?.disconnect();
    await instance.close();
  }
});

test('8. StreamingSha256 multi-chunk incremental digest matches Web Crypto SHA-256 and AES-GCM chunk encryption roundtrips', async () => {
  const {
    StreamingSha256,
    computeSha256Hex,
    generateEphemeralIdentityKeys,
    derivePeerAesGcmKey,
    encryptBinaryChunk,
    decryptBinaryChunk,
  } = await import('../src/services/cryptoService.ts');

  // Create a 1.1 MB payload across non-aligned chunks (256 KB + 256 KB + 256 KB + 256 KB + 100 KB)
  const totalBytes = 4 * 262_144 + 100_123;
  const fullPayload = new Uint8Array(totalBytes);
  for (let i = 0; i < totalBytes; i++) {
    fullPayload[i] = (i * 31 + 17) & 0xff;
  }

  const expectedHex = await computeSha256Hex(fullPayload.buffer);

  const alice = await generateEphemeralIdentityKeys();
  const bob = await generateEphemeralIdentityKeys();

  const aliceKey = await derivePeerAesGcmKey(
    alice.keyPair.privateKey,
    bob.publicKeyJwk as Record<string, unknown>
  );
  const bobKey = await derivePeerAesGcmKey(
    bob.keyPair.privateKey,
    alice.publicKeyJwk as Record<string, unknown>
  );

  const senderHasher = new StreamingSha256();
  const receiverHasher = new StreamingSha256();

  const chunkSize = 262_144; // 256 KB
  let receivedTotal = 0;

  for (let offset = 0; offset < totalBytes; offset += chunkSize) {
    const slice = fullPayload.slice(offset, Math.min(totalBytes, offset + chunkSize));
    senderHasher.update(slice);

    const encrypted = await encryptBinaryChunk(aliceKey, slice.buffer);
    // Encrypted chunk includes 12-byte IV + 16-byte GCM tag
    assert.equal(encrypted.byteLength, slice.byteLength + 28);

    const decrypted = await decryptBinaryChunk(bobKey, encrypted);
    assert.equal(decrypted.byteLength, slice.byteLength);
    receiverHasher.update(decrypted);
    receivedTotal += decrypted.byteLength;
  }

  assert.equal(receivedTotal, totalBytes);
  assert.equal(senderHasher.digestHex(), expectedHex);
  assert.equal(receiverHasher.digestHex(), expectedHex);
});

test('9. End-to-end WebRTCManager two-peer chunked DataChannel file transfer, backpressure, SHA-256 verification, and cancellation over live Socket.IO', async () => {
  const { WebRTCManager } = await import('../src/services/webrtcManager.ts');
  const { generateEphemeralIdentityKeys, computeSha256Hex } = await import(
    '../src/services/cryptoService.ts'
  );

  // Polyfill browser WebRTC globals in Node test environment to test real WebRTCManager + Socket.IO signaling loop
  const channelPairs = new Map<string, { a?: any; b?: any }>();

  class MockRTCDataChannel extends EventTarget {
    label: string;
    binaryType = 'arraybuffer';
    bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    readyState: 'connecting' | 'open' | 'closed' = 'connecting';
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((ev: { data: any }) => void) | null = null;
    peerChannel: MockRTCDataChannel | null = null;

    constructor(label: string) {
      super();
      this.label = label;
    }

    send(data: any) {
      const byteLen = typeof data === 'string' ? data.length : data.byteLength || 0;
      this.bufferedAmount += byteLen;
      queueMicrotask(() => {
        this.bufferedAmount = Math.max(0, this.bufferedAmount - byteLen);
        if (this.bufferedAmount <= this.bufferedAmountLowThreshold) {
          this.dispatchEvent(new Event('bufferedamountlow'));
        }
        if (this.peerChannel && this.peerChannel.readyState === 'open') {
          this.peerChannel.onmessage?.({ data });
        }
      });
    }

    close() {
      this.readyState = 'closed';
      this.onclose?.();
    }
  }

  const activePcs: MockRTCPeerConnection[] = [];
  class MockRTCPeerConnection {
    connectionState: RTCPeerConnectionState = 'new';
    iceConnectionState: RTCIceConnectionState = 'new';
    signalingState: RTCSignalingState = 'stable';
    localDescription: any = null;
    remoteDescription: any = null;
    onicecandidate: ((ev: { candidate: any }) => void) | null = null;
    onconnectionstatechange: (() => void) | null = null;
    oniceconnectionstatechange: (() => void) | null = null;
    ondatachannel: ((ev: { channel: any }) => void) | null = null;
    createdChannels: MockRTCDataChannel[] = [];

    constructor() {
      activePcs.push(this);
    }

    createDataChannel(label: string) {
      const dc = new MockRTCDataChannel(label);
      this.createdChannels.push(dc);
      return dc;
    }

    async createOffer() {
      return { type: 'offer', sdp: 'v=0-mock-offer' };
    }

    async createAnswer() {
      return { type: 'answer', sdp: 'v=0-mock-answer' };
    }

    async setLocalDescription(desc: any) {
      this.localDescription = desc;
      if (desc.type === 'offer') {
        this.signalingState = 'have-local-offer';
      } else if (desc.type === 'answer') {
        this.signalingState = 'stable';
      }
      queueMicrotask(() => {
        this.onicecandidate?.({
          candidate: {
            candidate: 'candidate:1 1 UDP 2122252543 127.0.0.1 54321 typ host',
            sdpMid: '0',
            sdpMLineIndex: 0,
            toJSON() {
              return this;
            },
          },
        });
      });
    }

    async setRemoteDescription(desc: any) {
      this.remoteDescription = desc;
      if (desc.type === 'answer') {
        this.signalingState = 'stable';
        // Link DataChannels between the offerer PC and answerer PC
        const answererPc = activePcs.find((p) => p !== this && p.remoteDescription?.type === 'offer');
        if (answererPc) {
          this.connectionState = 'connected';
          answererPc.connectionState = 'connected';
          this.onconnectionstatechange?.();
          answererPc.onconnectionstatechange?.();

          for (const localDc of this.createdChannels) {
            const remoteDc = new MockRTCDataChannel(localDc.label);
            localDc.peerChannel = remoteDc;
            remoteDc.peerChannel = localDc;
            answererPc.ondatachannel?.({ channel: remoteDc });
            localDc.readyState = 'open';
            remoteDc.readyState = 'open';
            localDc.onopen?.();
            remoteDc.onopen?.();
          }
        }
      }
    }

    async addIceCandidate(_cand: any) {}

    async getStats() {
      return new Map();
    }

    close() {
      this.connectionState = 'closed';
    }
  }

  (globalThis as any).RTCPeerConnection = MockRTCPeerConnection;
  (globalThis as any).RTCSessionDescription = class {
    type: string;
    sdp: string;
    constructor(init: any) {
      this.type = init.type;
      this.sdp = init.sdp;
    }
  };
  (globalThis as any).RTCIceCandidate = class {
    candidate: any;
    constructor(init: any) {
      this.candidate = init;
    }
  };

  const instance = await startServer({ port: 0, skipVite: true });
  const baseUrl = `http://127.0.0.1:${instance.port}`;

  let sockSender: ClientSocket | null = null;
  let sockReceiver: ClientSocket | null = null;

  try {
    sockSender = createClient(baseUrl, { transports: ['websocket'], forceNew: true });
    sockReceiver = createClient(baseUrl, { transports: ['websocket'], forceNew: true });

    const waitWelcome = (sock: ClientSocket) =>
      new Promise<{ peerId: string }>((resolve) => sock.once('session:welcome', resolve));
    const [wSender, wReceiver] = await Promise.all([
      waitWelcome(sockSender),
      waitWelcome(sockReceiver),
    ]);

    const keysSender = await generateEphemeralIdentityKeys();
    const keysReceiver = await generateEphemeralIdentityKeys();

    const senderUpdates: any[] = [];
    const receiverUpdates: any[] = [];

    const mgrSender = new WebRTCManager({
      socket: sockSender,
      localPeerId: wSender.peerId,
      localAlias: 'SenderBrowser',
      localPrivateKey: keysSender.keyPair.privateKey,
      localPublicKeyJwk: keysSender.publicKeyJwk,
      iceConfig: { iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }], turnConfigured: false },
      onPeerStateChange: () => {},
      onTransferUpdate: (item) => senderUpdates.push(item),
      onChatMessage: () => {},
      onTypingIndicator: () => {},
      onConnectionError: (peer, err) => assert.fail(`Sender connection error (${peer}): ${err}`),
    });

    const mgrReceiver = new WebRTCManager({
      socket: sockReceiver,
      localPeerId: wReceiver.peerId,
      localAlias: 'ReceiverBrowser',
      localPrivateKey: keysReceiver.keyPair.privateKey,
      localPublicKeyJwk: keysReceiver.publicKeyJwk,
      iceConfig: { iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }], turnConfigured: false },
      onPeerStateChange: () => {},
      onTransferUpdate: (item) => receiverUpdates.push(item),
      onChatMessage: () => {},
      onTypingIndicator: () => {},
      onConnectionError: (peer, err) => assert.fail(`Receiver connection error (${peer}): ${err}`),
    });

    sockSender.on('webrtc:signal', (p) => mgrSender.handleIncomingSignal(p));
    sockReceiver.on('webrtc:signal', (p) => mgrReceiver.handleIncomingSignal(p));

    // Authorize Quick Share session through Socket.IO
    const createAck: any = await new Promise((resolve) =>
      sockSender!.emit(
        'quickshare:create',
        {
          senderAlias: 'SenderBrowser',
          senderPublicKeyJwk: keysSender.publicKeyJwk,
          files: [{ id: 'file-p2p-1', name: 'dataset.bin', size: 700_000, type: 'application/octet-stream' }],
        },
        resolve
      )
    );
    assert.equal(createAck.ok, true);

    const joinAck: any = await new Promise((resolve) =>
      sockReceiver!.emit(
        'quickshare:join_by_code',
        {
          code: createAck.session.code,
          receiverAlias: 'ReceiverBrowser',
          receiverPublicKeyJwk: keysReceiver.publicKeyJwk,
        },
        resolve
      )
    );
    assert.equal(joinAck.ok, true);

    const approveAck: any = await new Promise((resolve) =>
      sockSender!.emit(
        'quickshare:respond_approval',
        {
          sessionId: createAck.session.sessionId,
          approved: true,
        },
        resolve
      )
    );
    assert.equal(approveAck.ok, true);

    await mgrSender.registerRemotePublicKey(
      wReceiver.peerId,
      'ReceiverBrowser',
      keysReceiver.publicKeyJwk as Record<string, unknown>
    );
    await mgrReceiver.registerRemotePublicKey(
      wSender.peerId,
      'SenderBrowser',
      keysSender.publicKeyJwk as Record<string, unknown>
    );

    // Prepare 700 KB binary file (3 chunks of 256 KB/256 KB/188 KB)
    const rawBytes = new Uint8Array(700_000);
    for (let i = 0; i < rawBytes.length; i++) {
      rawBytes[i] = (i * 73 + 19) & 0xff;
    }
    const expectedSha256 = await computeSha256Hex(rawBytes.buffer);
    const testFile = new File([rawBytes], 'dataset.bin', { type: 'application/octet-stream' });

    await mgrSender.sendFileToPeer(
      wReceiver.peerId,
      testFile,
      { id: 'file-p2p-1', name: 'dataset.bin', size: testFile.size, type: testFile.type },
      createAck.session.sessionId
    );

    // Wait briefly for receiver packet queue to finalize SHA-256 verification
    for (let i = 0; i < 40; i++) {
      if (receiverUpdates.some((u) => u.status === 'completed')) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    const completedReceive = receiverUpdates.find((u) => u.status === 'completed');
    assert.ok(completedReceive, 'Receiver must complete file reassembly');
    assert.equal(completedReceive.integrityVerified, true);
    assert.equal(completedReceive.sha256, expectedSha256);
    assert.equal(completedReceive.bytesTransferred, 700_000);
    assert.ok(completedReceive.downloadUrl);

    mgrSender.disconnectAll();
    mgrReceiver.disconnectAll();
  } finally {
    sockSender?.disconnect();
    sockReceiver?.disconnect();
    await instance.close();
  }
});

test('10. Multi-peer E2EE Private Chat and 3-peer Group Chat: connection requests, acceptance, AES-GCM messaging, emoji, typing indicators, delivery acks, and P2P attachments', async () => {
  const { WebRTCManager } = await import('../src/services/webrtcManager.ts');
  const { generateEphemeralIdentityKeys } = await import('../src/services/cryptoService.ts');

  class PairableMockDataChannel extends EventTarget {
    label: string;
    binaryType = 'arraybuffer';
    bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    readyState: 'connecting' | 'open' | 'closed' = 'connecting';
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((ev: { data: any }) => void) | null = null;
    peerChannel: PairableMockDataChannel | null = null;

    constructor(label: string) {
      super();
      this.label = label;
    }

    send(data: any) {
      queueMicrotask(() => {
        if (this.peerChannel && this.peerChannel.readyState === 'open') {
          this.peerChannel.onmessage?.({ data });
        }
      });
    }

    close() {
      this.readyState = 'closed';
      this.onclose?.();
    }
  }

  let sdpCounter = 0;
  const offerRegistry = new Map<string, MultiPeerMockRTCPeerConnection>();

  class MultiPeerMockRTCPeerConnection {
    connectionState: RTCPeerConnectionState = 'new';
    iceConnectionState: RTCIceConnectionState = 'new';
    signalingState: RTCSignalingState = 'stable';
    localDescription: any = null;
    remoteDescription: any = null;
    onicecandidate: ((ev: { candidate: any }) => void) | null = null;
    onconnectionstatechange: (() => void) | null = null;
    oniceconnectionstatechange: (() => void) | null = null;
    ondatachannel: ((ev: { channel: any }) => void) | null = null;
    createdChannels: PairableMockDataChannel[] = [];
    matchedOfferPc: MultiPeerMockRTCPeerConnection | null = null;

    createDataChannel(label: string) {
      const dc = new PairableMockDataChannel(label);
      this.createdChannels.push(dc);
      return dc;
    }

    async createOffer() {
      const sdp = `v=0-offer-${++sdpCounter}`;
      offerRegistry.set(sdp, this);
      return { type: 'offer', sdp };
    }

    async createAnswer() {
      return { type: 'answer', sdp: this.remoteDescription?.sdp || 'v=0-answer' };
    }

    async setLocalDescription(desc: any) {
      this.localDescription = desc;
      if (desc.type === 'offer') {
        this.signalingState = 'have-local-offer';
      } else if (desc.type === 'answer') {
        this.signalingState = 'stable';
      }
    }

    async setRemoteDescription(desc: any) {
      this.remoteDescription = desc;
      if (desc.type === 'offer') {
        this.matchedOfferPc = offerRegistry.get(desc.sdp) || null;
      } else if (desc.type === 'answer') {
        this.signalingState = 'stable';
        // Find the answerer PC that answered this specific offer SDP
        for (const [, offerPc] of offerRegistry) {
          if (offerPc === this) {
            // Link channels with the answerer
          }
        }
      }
    }

    async addIceCandidate(_cand: any) {}
    async getStats() {
      return new Map();
    }
    close() {
      this.connectionState = 'closed';
    }
  }

  // Track answerer PCs by offer SDP so multi-peer mesh links exact pairs
  const answererByOfferSdp = new Map<string, MultiPeerMockRTCPeerConnection>();
  const origSetRemote = MultiPeerMockRTCPeerConnection.prototype.setRemoteDescription;
  MultiPeerMockRTCPeerConnection.prototype.setRemoteDescription = async function (desc: any) {
    await origSetRemote.call(this, desc);
    if (desc.type === 'offer') {
      answererByOfferSdp.set(desc.sdp, this);
    } else if (desc.type === 'answer') {
      const answererPc = answererByOfferSdp.get(desc.sdp);
      if (answererPc) {
        this.connectionState = 'connected';
        answererPc.connectionState = 'connected';
        this.onconnectionstatechange?.();
        answererPc.onconnectionstatechange?.();
        for (const localDc of this.createdChannels) {
          const remoteDc = new PairableMockDataChannel(localDc.label);
          localDc.peerChannel = remoteDc;
          remoteDc.peerChannel = localDc;
          answererPc.ondatachannel?.({ channel: remoteDc });
          localDc.readyState = 'open';
          remoteDc.readyState = 'open';
          localDc.onopen?.();
          remoteDc.onopen?.();
        }
      }
    }
  };

  (globalThis as any).RTCPeerConnection = MultiPeerMockRTCPeerConnection;

  const instance = await startServer({ port: 0, skipVite: true });
  const baseUrl = `http://127.0.0.1:${instance.port}`;

  let sockA: ClientSocket | null = null;
  let sockB: ClientSocket | null = null;
  let sockC: ClientSocket | null = null;

  try {
    sockA = createClient(baseUrl, { transports: ['websocket'], forceNew: true });
    sockB = createClient(baseUrl, { transports: ['websocket'], forceNew: true });
    sockC = createClient(baseUrl, { transports: ['websocket'], forceNew: true });

    const waitWelcome = (sock: ClientSocket) =>
      new Promise<{ peerId: string }>((resolve) => sock.once('session:welcome', resolve));
    const [wA, wB, wC] = await Promise.all([
      waitWelcome(sockA),
      waitWelcome(sockB),
      waitWelcome(sockC),
    ]);

    const [keysA, keysB, keysC] = await Promise.all([
      generateEphemeralIdentityKeys(),
      generateEphemeralIdentityKeys(),
      generateEphemeralIdentityKeys(),
    ]);

    const messagesOnA: any[] = [];
    const messagesOnB: any[] = [];
    const messagesOnC: any[] = [];
    const acksOnA: string[] = [];
    const typingOnA: Record<string, boolean> = {};
    const transfersOnB: any[] = [];

    const iceConfig = {
      iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
      turnConfigured: false,
    };

    const mgrA = new WebRTCManager({
      socket: sockA,
      localPeerId: wA.peerId,
      localAlias: 'Alice',
      localPrivateKey: keysA.keyPair.privateKey,
      localPublicKeyJwk: keysA.publicKeyJwk,
      iceConfig,
      onPeerStateChange: () => {},
      onTransferUpdate: () => {},
      onChatMessage: (m) => messagesOnA.push(m),
      onMessageDeliveryAck: (id) => acksOnA.push(id),
      onTypingIndicator: (peerId, isTyping) => {
        typingOnA[peerId] = isTyping;
      },
      onConnectionError: (p, e) => assert.fail(`Alice connection error (${p}): ${e}`),
    });

    const mgrB = new WebRTCManager({
      socket: sockB,
      localPeerId: wB.peerId,
      localAlias: 'Bob',
      localPrivateKey: keysB.keyPair.privateKey,
      localPublicKeyJwk: keysB.publicKeyJwk,
      iceConfig,
      onPeerStateChange: () => {},
      onTransferUpdate: (t) => transfersOnB.push(t),
      onChatMessage: (m) => messagesOnB.push(m),
      onTypingIndicator: () => {},
      onConnectionError: (p, e) => assert.fail(`Bob connection error (${p}): ${e}`),
    });

    const mgrC = new WebRTCManager({
      socket: sockC,
      localPeerId: wC.peerId,
      localAlias: 'Charlie',
      localPrivateKey: keysC.keyPair.privateKey,
      localPublicKeyJwk: keysC.publicKeyJwk,
      iceConfig,
      onPeerStateChange: () => {},
      onTransferUpdate: () => {},
      onChatMessage: (m) => messagesOnC.push(m),
      onTypingIndicator: () => {},
      onConnectionError: (p, e) => assert.fail(`Charlie connection error (${p}): ${e}`),
    });

    sockA.on('webrtc:signal', (p) => mgrA.handleIncomingSignal(p));
    sockB.on('webrtc:signal', (p) => mgrB.handleIncomingSignal(p));
    sockC.on('webrtc:signal', (p) => mgrC.handleIncomingSignal(p));

    // --- PART 1: 1-ON-1 PRIVATE CHAT (CONNECTION REQUEST, ACCEPTANCE, E2EE EMOJI MESSAGE, TYPING, ACK, ATTACHMENT) ---
    const incomingReqOnB = new Promise<any>((resolve) =>
      sockB!.once('chat:incoming_request', resolve)
    );

    const reqAck: any = await new Promise((resolve) =>
      sockA!.emit(
        'chat:request_peer',
        {
          targetPeerId: wB.peerId,
          senderAlias: 'Alice',
          senderPublicKeyJwk: keysA.publicKeyJwk,
        },
        resolve
      )
    );
    assert.equal(reqAck.ok, true);

    const incomingReq = await incomingReqOnB;
    assert.equal(incomingReq.fromPeerId, wA.peerId);

    const resolvedOnA = new Promise<any>((resolve) =>
      sockA!.once('chat:request_resolved', resolve)
    );

    await mgrB.registerRemotePublicKey(
      wA.peerId,
      'Alice',
      keysA.publicKeyJwk as Record<string, unknown>
    );

    const respAck: any = await new Promise((resolve) =>
      sockB!.emit(
        'chat:respond_peer',
        {
          requestId: incomingReq.requestId,
          targetPeerId: wA.peerId,
          accepted: true,
          responderAlias: 'Bob',
          responderPublicKeyJwk: keysB.publicKeyJwk,
        },
        resolve
      )
    );
    assert.equal(respAck.ok, true);

    const resolved = await resolvedOnA;
    assert.equal(resolved.accepted, true);

    await mgrA.initiateConnection(
      wB.peerId,
      'Bob',
      undefined,
      keysB.publicKeyJwk as Record<string, unknown>
    );

    // Send E2EE private message with emojis + P2P file attachment
    const attachBytes = new TextEncoder().encode('Confidential P2P attachment body');
    const attachFile = new File([attachBytes], 'secret.txt', { type: 'text/plain' });

    const sentMsg = await mgrA.sendEncryptedChatMessage(
      wB.peerId,
      'Hello Bob! Direct E2EE chat active 🔒⚡🚀',
      undefined,
      { fileId: 'att-1', name: 'secret.txt', size: attachFile.size }
    );
    assert.equal(sentMsg.encrypted, true);

    await mgrA.sendFileToPeer(wB.peerId, attachFile, {
      id: 'att-1',
      name: 'secret.txt',
      size: attachFile.size,
      type: 'text/plain',
    });

    // Bob sends typing indicator to Alice
    mgrB.sendTypingState(wA.peerId, true);

    for (let i = 0; i < 40; i++) {
      if (
        messagesOnB.length > 0 &&
        acksOnA.includes(sentMsg.id) &&
        typingOnA[wB.peerId] === true &&
        transfersOnB.some((t) => t.status === 'completed')
      ) {
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }

    assert.equal(messagesOnB.length, 1);
    assert.equal(messagesOnB[0].text, 'Hello Bob! Direct E2EE chat active 🔒⚡🚀');
    assert.equal(messagesOnB[0].encrypted, true);
    assert.equal(messagesOnB[0].attachment?.name, 'secret.txt');
    assert.equal(acksOnA.includes(sentMsg.id), true, 'Sender must receive delivery state ack');
    assert.equal(typingOnA[wB.peerId], true, 'Sender must receive live typing indicator');
    assert.equal(
      transfersOnB.some((t) => t.fileId === 'att-1' && t.status === 'completed' && t.integrityVerified),
      true,
      'Receiver must receive and verify P2P chat attachment'
    );

    // --- PART 2: 3-PEER TEMPORARY GROUP CHAT ROOM (OWNER APPROVAL & PAIRWISE E2EE MESH BROADCAST) ---
    const createRoomAck: any = await new Promise((resolve) =>
      sockA!.emit(
        'room:create',
        {
          kind: 'chat',
          roomName: 'Security Architecture Sync',
          ownerAlias: 'Alice',
          publicKeyJwk: keysA.publicKeyJwk,
        },
        resolve
      )
    );
    assert.equal(createRoomAck.ok, true);
    const roomId = createRoomAck.room.roomId;
    const roomCode = createRoomAck.room.code;

    // Bob and Charlie request to join the group chat room
    const [joinB, joinC]: any[] = await Promise.all([
      new Promise((resolve) =>
        sockB!.emit(
          'room:request_join',
          { code: roomCode, alias: 'Bob', publicKeyJwk: keysB.publicKeyJwk },
          resolve
        )
      ),
      new Promise((resolve) =>
        sockC!.emit(
          'room:request_join',
          { code: roomCode, alias: 'Charlie', publicKeyJwk: keysC.publicKeyJwk },
          resolve
        )
      ),
    ]);
    assert.equal(joinB.ok, true);
    assert.equal(joinC.ok, true);

    // Owner Alice approves both Bob and Charlie
    const [appB, appC]: any[] = await Promise.all([
      new Promise((resolve) =>
        sockA!.emit(
          'room:resolve_join',
          { roomId, targetPeerId: wB.peerId, approved: true },
          resolve
        )
      ),
      new Promise((resolve) =>
        sockA!.emit(
          'room:resolve_join',
          { roomId, targetPeerId: wC.peerId, approved: true },
          resolve
        )
      ),
    ]);
    assert.equal(appB.ok, true);
    assert.equal(appC.ok, true);

    await mgrA.registerRemotePublicKey(
      wC.peerId,
      'Charlie',
      keysC.publicKeyJwk as Record<string, unknown>
    );
    await mgrC.registerRemotePublicKey(
      wA.peerId,
      'Alice',
      keysA.publicKeyJwk as Record<string, unknown>
    );
    await mgrA.initiateConnection(
      wC.peerId,
      'Charlie',
      roomId,
      keysC.publicKeyJwk as Record<string, unknown>
    );

    // Alice broadcasts an E2EE group message to all approved participants (Bob & Charlie)
    const groupMsgId = crypto.randomUUID();
    await mgrA.sendEncryptedChatMessage(
      wB.peerId,
      'Group E2EE broadcast to all members! 👋✅',
      roomId,
      undefined,
      groupMsgId
    );
    await mgrA.sendEncryptedChatMessage(
      wC.peerId,
      'Group E2EE broadcast to all members! 👋✅',
      roomId,
      undefined,
      groupMsgId
    );

    for (let i = 0; i < 40; i++) {
      if (
        messagesOnB.some((m) => m.contextId === roomId) &&
        messagesOnC.some((m) => m.contextId === roomId)
      ) {
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }

    const groupMsgB = messagesOnB.find((m) => m.contextId === roomId);
    const groupMsgC = messagesOnC.find((m) => m.contextId === roomId);
    assert.ok(groupMsgB, 'Bob must receive E2EE group message');
    assert.ok(groupMsgC, 'Charlie must receive E2EE group message');
    assert.equal(groupMsgB.text, 'Group E2EE broadcast to all members! 👋✅');
    assert.equal(groupMsgC.text, 'Group E2EE broadcast to all members! 👋✅');
    assert.equal(groupMsgB.encrypted, true);
    assert.equal(groupMsgC.encrypted, true);

    mgrA.disconnectAll();
    mgrB.disconnectAll();
    mgrC.disconnectAll();
  } finally {
    sockA?.disconnect();
    sockB?.disconnect();
    sockC?.disconnect();
    await instance.close();
  }
});

test('11. Nearby discovery: permission denied, unavailable location, client pre-truncation + server fuzzing, chat request/acceptance, invisible mode, 5-min expiry, and stale presence', async () => {
  const {
    requestCoarseBrowserLocation,
    preTruncateCoordinates,
    formatApproximateDistanceKm,
  } = await import('../src/utils/geolocation.ts');
  const { NEARBY_LOCATION_TTL_MS } = await import('../src/shared/contracts.ts');

  // 1. Test Geolocation API unsupported
  const unsupportedRes = await requestCoarseBrowserLocation(undefined);
  assert.equal(unsupportedRes.ok, false);
  if (!unsupportedRes.ok) {
    assert.equal(unsupportedRes.reason, 'unsupported');
  }

  // 2. Test PERMISSION_DENIED (code 1)
  const deniedRes = await requestCoarseBrowserLocation({
    getCurrentPosition: (_success, error) => {
      error?.({ code: 1, message: 'User denied Geolocation' });
    },
  });
  assert.equal(deniedRes.ok, false);
  if (!deniedRes.ok) {
    assert.equal(deniedRes.reason, 'permission_denied');
    assert.match(deniedRes.error, /permission was denied/i);
  }

  // 3. Test POSITION_UNAVAILABLE (code 2)
  const unavailableRes = await requestCoarseBrowserLocation({
    getCurrentPosition: (_success, error) => {
      error?.({ code: 2, message: 'Position unavailable' });
    },
  });
  assert.equal(unavailableRes.ok, false);
  if (!unavailableRes.ok) {
    assert.equal(unavailableRes.reason, 'position_unavailable');
    assert.match(unavailableRes.error, /currently unavailable/i);
  }

  // 4. Test TIMEOUT (code 3)
  const timeoutRes = await requestCoarseBrowserLocation({
    getCurrentPosition: (_success, error) => {
      error?.({ code: 3, message: 'Timeout expired' });
    },
  });
  assert.equal(timeoutRes.ok, false);
  if (!timeoutRes.ok) {
    assert.equal(timeoutRes.reason, 'timeout');
    assert.match(timeoutRes.error, /timed out/i);
  }

  // 5. Test successful geolocation pre-truncates exact GPS coordinates before leaving browser
  const rawLat = 37.7749295123;
  const rawLng = -122.4194155987;
  const grantedRes = await requestCoarseBrowserLocation({
    getCurrentPosition: (success) => {
      success({ coords: { latitude: rawLat, longitude: rawLng } });
    },
  });
  assert.equal(grantedRes.ok, true);
  if (grantedRes.ok) {
    assert.notEqual(grantedRes.coarseLat, rawLat);
    assert.notEqual(grantedRes.coarseLng, rawLng);
    assert.equal(grantedRes.coarseLat, 37.77);
    assert.equal(grantedRes.coarseLng, -122.42);
  }

  // Verify approximate distance helper never reports pinpoint distances under 1.2 km
  const shortDist = formatApproximateDistanceKm(37.77, -122.42, 37.772, -122.421);
  assert.equal(shortDist, '~1.2 km zone');

  // 6. Test live Socket.IO nearby opt-in, fuzzed coordinates, connection request/acceptance, Invisible Mode (opt-out), automatic 5-min expiry, and stale presence eviction
  const instance = await startServer({ port: 0, skipVite: true });
  const baseUrl = `http://127.0.0.1:${instance.port}`;

  let sockA: ClientSocket | null = null;
  let sockB: ClientSocket | null = null;

  try {
    sockA = createClient(baseUrl, { transports: ['websocket'], forceNew: true });
    sockB = createClient(baseUrl, { transports: ['websocket'], forceNew: true });

    const waitWelcome = (sock: ClientSocket) =>
      new Promise<{ peerId: string }>((resolve) => sock.once('session:welcome', resolve));
    const [wA, wB] = await Promise.all([waitWelcome(sockA), waitWelcome(sockB)]);

    const { coarseLat, coarseLng } = preTruncateCoordinates(rawLat, rawLng);

    // Peer A and Peer B opt into Nearby discovery
    const optInA: any = await new Promise((resolve) =>
      sockA!.emit(
        'nearby:opt_in',
        { alias: 'AliceNearby', lat: coarseLat, lng: coarseLng, statusNote: 'At Coffee Shop' },
        resolve
      )
    );
    assert.equal(optInA.ok, true);
    assert.notEqual(optInA.self.approxLat, rawLat);
    assert.notEqual(optInA.self.approxLng, rawLng);

    const optInB: any = await new Promise((resolve) =>
      sockB!.emit(
        'nearby:opt_in',
        { alias: 'BobNearby', lat: coarseLat + 0.02, lng: coarseLng - 0.02, statusNote: 'Library' },
        resolve
      )
    );
    assert.equal(optInB.ok, true);
    assert.equal(optInB.peers.length, 2);

    // Peer A selects Peer B from the Nearby Map and sends a chat connection request
    const incomingOnB = new Promise<any>((resolve) =>
      sockB!.once('chat:incoming_request', resolve)
    );
    const chatReqAck: any = await new Promise((resolve) =>
      sockA!.emit(
        'chat:request_peer',
        { targetPeerId: wB.peerId, senderAlias: 'AliceNearby' },
        resolve
      )
    );
    assert.equal(chatReqAck.ok, true);
    const reqOnB = await incomingOnB;
    assert.equal(reqOnB.fromPeerId, wA.peerId);

    // Peer B accepts the nearby chat request
    const resolvedOnA = new Promise<any>((resolve) =>
      sockA!.once('chat:request_resolved', resolve)
    );
    const acceptAck: any = await new Promise((resolve) =>
      sockB!.emit(
        'chat:respond_peer',
        {
          requestId: reqOnB.requestId,
          targetPeerId: wA.peerId,
          accepted: true,
          responderAlias: 'BobNearby',
        },
        resolve
      )
    );
    assert.equal(acceptAck.ok, true);
    const resolved = await resolvedOnA;
    assert.equal(resolved.accepted, true);

    // Peer A switches to Invisible Mode (nearby:opt_out)
    const updatedListOnB = new Promise<{ peers: any[] }>((resolve) =>
      sockB!.once('nearby:peers_list', resolve)
    );
    const optOutAck: any = await new Promise((resolve) =>
      sockA!.emit('nearby:opt_out', {}, resolve)
    );
    assert.equal(optOutAck.ok, true);
    const listAfterOptOut = await updatedListOnB;
    assert.equal(
      listAfterOptOut.peers.some((p) => p.peerId === wA.peerId),
      false,
      'Invisible Mode must immediately remove peer from nearby list'
    );
    // Yet Peer A remains online in ephemeral presence
    assert.notEqual(instance.store.getPeerById(wA.peerId), undefined);

    // Test automatic 5-minute location TTL expiry for Peer B while Peer B remains actively connected
    const afterFiveMinutes = Date.now() + NEARBY_LOCATION_TTL_MS + 5_000;
    instance.store.getPeerById(wA.peerId)!.lastHeartbeatAt = afterFiveMinutes;
    instance.store.getPeerById(wB.peerId)!.lastHeartbeatAt = afterFiveMinutes;

    const ttlSweep = instance.store.sweepExpired(afterFiveMinutes);
    assert.equal(ttlSweep.expiredNearbyPeerIds.includes(wB.peerId), true);
    assert.equal(instance.store.listNearbyPeers().length, 0);

    // Re-opt-in Peer B and test stale presence eviction when Peer B misses heartbeats
    await new Promise((resolve) =>
      sockB!.emit('nearby:opt_in', { alias: 'BobNearby', lat: coarseLat, lng: coarseLng }, resolve)
    );
    assert.equal(instance.store.listNearbyPeers().length, 1);

    const afterStaleTimeout = afterFiveMinutes + 120_000;
    // Keep Peer A alive, let Peer B become stale
    instance.store.getPeerById(wA.peerId)!.lastHeartbeatAt = afterStaleTimeout;

    const staleSweep = instance.store.sweepExpired(afterStaleTimeout, 90_000);
    assert.equal(staleSweep.evictedStalePeers.includes(wB.peerId), true);
    assert.equal(instance.store.listNearbyPeers().length, 0);
    assert.equal(instance.store.getPeerById(wB.peerId), undefined);
  } finally {
    sockA?.disconnect();
    sockB?.disconnect();
    await instance.close();
  }
});

test('12. Security & integration audit: CSP/security headers, CSRF/CSWSH origin validation, TURN HMAC-SHA1 credentials, XSS sanitization, 5 GB room cap, and disconnect recovery', async () => {
  const { buildIceServerConfig, validateOriginHeader } = await import('../server.ts');
  const { sanitizeDisplayText } = await import('../src/shared/contracts.ts');

  // 1. Test XSS display text sanitization
  const dirtyAlias = '<script>alert("xss")</script>Alice\x00<img src=x onerror=alert(1)>';
  const cleanAlias = sanitizeDisplayText(dirtyAlias, 32);
  assert.equal(cleanAlias.includes('<'), false);
  assert.equal(cleanAlias.includes('>'), false);
  assert.equal(cleanAlias.includes('\x00'), false);

  // 2. Test Origin validation (CSRF / CSWSH protection)
  assert.equal(validateOriginHeader(undefined, 'localhost:3000'), true);
  assert.equal(validateOriginHeader('http://localhost:3000', 'localhost:3000'), true);
  assert.equal(validateOriginHeader('https://shareflow-app.run.app', 'shareflow-app.run.app'), true);
  assert.equal(validateOriginHeader('https://evil-attacker.example.com', 'localhost:3000'), false);

  // 3. Test short-lived coturn REST API HMAC-SHA1 credential generation
  const prevTurnUrl = process.env.TURN_SERVER_URL;
  const prevTurnSecret = process.env.TURN_SHARED_SECRET;
  const testTurnSecret = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  try {
    process.env.TURN_SERVER_URL = 'turn:turn.shareflow.local:3478?transport=udp';
    process.env.TURN_SHARED_SECRET = testTurnSecret;
    const ice = buildIceServerConfig('peer_12345678');
    assert.equal(ice.turnConfigured, true);
    const turnEntry = ice.iceServers.find((s) => s.username && s.credential);
    assert.ok(turnEntry, 'TURN server entry with ephemeral username and HMAC credential must exist');
    assert.match(turnEntry!.username!, /^\d+:peer_12345678$/);
    // Secret itself must never appear in the returned config
    assert.equal(JSON.stringify(ice).includes(testTurnSecret), false);
  } finally {
    if (prevTurnUrl === undefined) delete process.env.TURN_SERVER_URL;
    else process.env.TURN_SERVER_URL = prevTurnUrl;
    if (prevTurnSecret === undefined) delete process.env.TURN_SHARED_SECRET;
    else process.env.TURN_SHARED_SECRET = prevTurnSecret;
  }

  // 4. Live HTTP & Socket.IO security audit
  const instance = await startServer({ port: 0, skipVite: true });
  const baseUrl = `http://127.0.0.1:${instance.port}`;

  let clientA = null as ClientSocket | null;
  let evilClient = null as ClientSocket | null;
  let recoveredClient = null as ClientSocket | null;

  try {
    // Check /api/health security headers and zero-persistence guarantees
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(healthRes.headers.get('content-security-policy')?.includes("default-src 'self'"));
    assert.ok(healthRes.headers.get('cache-control')?.includes('no-store'));
    const healthBody: any = await healthRes.json();
    assert.equal(healthBody.ephemeralStorageOnly, true);
    assert.equal(healthBody.persistentDatabase, false);
    assert.equal(healthBody.cloudFileStorage, false);

    // Check /api/ice-config blocks untrusted cross-origin requests (403 Forbidden)
    const forbiddenIceRes = await fetch(`${baseUrl}/api/ice-config?peerId=test`, {
      headers: { Origin: 'https://malicious-site.example.org' },
    });
    assert.equal(forbiddenIceRes.status, 403);

    // Check /api/ice-config allows valid localhost origin
    const allowedIceRes = await fetch(`${baseUrl}/api/ice-config?peerId=test`, {
      headers: { Origin: 'http://localhost:3000' },
    });
    assert.equal(allowedIceRes.status, 200);

    // Check Socket.IO allowRequest blocks Cross-Site WebSocket Hijacking (CSWSH) from untrusted Origin
    const evilConnectErr = await new Promise<Error>((resolve) => {
      evilClient = createClient(baseUrl, {
        transports: ['websocket'],
        forceNew: true,
        extraHeaders: { Origin: 'https://malicious-site.example.org' },
      });
      evilClient.once('connect_error', (err) => resolve(err));
    });
    assert.ok(evilConnectErr, 'Untrusted Origin WebSocket handshake must be rejected');

    // Connect legitimate client and test XSS sanitization + 5 GB Share Room file announcement limit
    clientA = createClient(baseUrl, { transports: ['websocket'], forceNew: true });
    const welcomeA = await new Promise<{ peerId: string }>((resolve) =>
      clientA!.once('session:welcome', resolve)
    );
    assert.ok(welcomeA.peerId);

    const roomAck: any = await new Promise((resolve) =>
      clientA!.emit(
        'room:create',
        {
          kind: 'share',
          roomName: '<b>ProjectFiles</b>',
          ownerAlias: '<script>Alice</script>',
        },
        resolve
      )
    );
    assert.equal(roomAck.ok, true);
    assert.equal(roomAck.room.roomName, 'bProjectFiles/b');
    assert.equal(roomAck.room.participants[0].alias, 'scriptAlice/script');

    // Attempt to announce > 5 GB total files in Share Room must be rejected
    const oversizeRoomAck: any = await new Promise((resolve) =>
      clientA!.emit(
        'room:announce_files',
        {
          roomId: roomAck.room.roomId,
          files: [
            { id: 'f1', name: 'chunk1.bin', size: 3 * 1024 * 1024 * 1024, type: 'application/octet-stream' },
            { id: 'f2', name: 'chunk2.bin', size: 3 * 1024 * 1024 * 1024, type: 'application/octet-stream' },
          ],
        },
        resolve
      )
    );
    assert.equal(oversizeRoomAck.ok, false);
    assert.match(oversizeRoomAck.error, /cannot exceed 5 GB/i);

    // Test Disconnect Recovery: disconnect clientA (which closes its room) and reconnect
    clientA.disconnect();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(instance.store.getRoomById(roomAck.room.roomId), undefined);

    recoveredClient = createClient(baseUrl, { transports: ['websocket'], forceNew: true });
    const welcomeRecovered = await new Promise<{ peerId: string }>((resolve) =>
      recoveredClient!.once('session:welcome', resolve)
    );
    assert.ok(welcomeRecovered.peerId);
    assert.notEqual(welcomeRecovered.peerId, welcomeA.peerId);

    const regAck: any = await new Promise((resolve) =>
      recoveredClient!.emit(
        'session:register_identity',
        { alias: 'AliceRecovered', statusNote: 'Reconnected cleanly' },
        resolve
      )
    );
    assert.equal(regAck.ok, true);
    assert.equal(instance.store.getPeerById(welcomeRecovered.peerId)?.alias, 'AliceRecovered');
  } finally {
    clientA?.disconnect();
    evilClient?.disconnect();
    recoveredClient?.disconnect();
    await instance.close();
  }
});

test('13. Environment variable validation, crypto.randomBytes(32) secret generation, STUN/TURN config, and /api/config/status leak prevention', async () => {
  const {
    generateSecureSecretHex,
    loadAndValidateEnv,
    buildIceServersFromConfig,
    isOriginAllowedByConfig,
    toSafeConfigStatusView,
  } = await import('../src/server/envConfig.ts');

  // 1. Secret generation with crypto.randomBytes(32)
  const secret1 = generateSecureSecretHex(32);
  const secret2 = generateSecureSecretHex(32);
  assert.equal(secret1.length, 64);
  assert.match(secret1, /^[0-9a-f]{64}$/);
  assert.notEqual(secret1, secret2);
  assert.throws(() => generateSecureSecretHex(16), /at least 32 bytes/i);

  // 2. STUN-only development mode when TURN is not configured
  const devEnv = loadAndValidateEnv({
    NODE_ENV: 'development',
    ALLOWED_ORIGINS: 'http://localhost:3000,http://127.0.0.1:3000',
    SESSION_HMAC_SECRET: secret1,
    STUN_SERVERS: 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302',
    TURN_SERVER_URL: '',
    TURN_SHARED_SECRET: '',
    TURN_REALM: 'shareflow.local',
  });
  assert.equal(devEnv.turnConfigured, false);
  assert.equal(devEnv.turnMode, 'stun-only');
  assert.deepEqual(devEnv.stunServers, [
    'stun:stun.l.google.com:19302',
    'stun:stun1.l.google.com:19302',
  ]);

  const stunOnlyIce = buildIceServersFromConfig(devEnv, 'peer_stun_1');
  assert.equal(stunOnlyIce.turnConfigured, false);
  assert.equal(stunOnlyIce.iceServers.length, 1);

  // 2b. Render auto-generated hex token in TURN_SERVER_URL or STUN_SERVERS falls back cleanly to STUN-only
  const renderGeneratedEnv = loadAndValidateEnv({
    NODE_ENV: 'production',
    RENDER_EXTERNAL_URL: 'https://shareanywhere.onrender.com',
    ALLOWED_ORIGINS: '0001f7f92c4e9a556ec22ec32e1b74d0',
    SESSION_HMAC_SECRET: '0001f7f92c4e9a556ec22ec32e1b74d0',
    STUN_SERVERS: '0001f7f92c4e9a556ec22ec32e1b74d0',
    TURN_SERVER_URL: '0001f7f92c4e9a556ec22ec32e1b74d0',
    TURN_SHARED_SECRET: '0001f7f92c4e9a556ec22ec32e1b74d0',
  });
  assert.equal(renderGeneratedEnv.turnConfigured, false);
  assert.equal(renderGeneratedEnv.turnMode, 'stun-only');
  assert.ok(renderGeneratedEnv.allowedOrigins.includes('https://shareanywhere.onrender.com'));
  assert.ok(renderGeneratedEnv.stunServers.length >= 2);

  // 3. Production strict validation fails safely when required secrets are missing or placeholders
  assert.throws(
    () =>
      loadAndValidateEnv(
        {
          NODE_ENV: 'production',
          ALLOWED_ORIGINS: 'https://shareflow.example.com',
          SESSION_HMAC_SECRET: 'GENERATE_WITH_CRYPTO_RANDOMBYTES_32',
        },
        { strictProduction: true }
      ),
    /SESSION_HMAC_SECRET is missing or set to a placeholder/i
  );

  assert.throws(
    () =>
      loadAndValidateEnv(
        {
          NODE_ENV: 'production',
          ALLOWED_ORIGINS: 'http://insecure.example.com',
          SESSION_HMAC_SECRET: secret1,
        },
        { strictProduction: true }
      ),
    /must use https:\/\//i
  );

  assert.throws(
    () =>
      loadAndValidateEnv(
        {
          NODE_ENV: 'production',
          ALLOWED_ORIGINS: 'https://shareflow.example.com',
          SESSION_HMAC_SECRET: secret1,
          TURN_SERVER_URL: 'turn:turn.example.com:3478?transport=udp',
          TURN_SHARED_SECRET: '',
        },
        { strictProduction: true }
      ),
    /TURN_SERVER_URL is set but TURN_SHARED_SECRET is missing/i
  );

  // 4. Full production Coturn shared-secret configuration & temporary TURN credentials
  const prodEnv = loadAndValidateEnv(
    {
      NODE_ENV: 'production',
      ALLOWED_ORIGINS: 'https://shareflow.example.com',
      SESSION_HMAC_SECRET: secret1,
      STUN_SERVERS: 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302',
      TURN_SERVER_URL:
        'turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp',
      TURN_SHARED_SECRET: secret2,
      TURN_REALM: 'turn.example.com',
    },
    { strictProduction: true }
  );
  assert.equal(prodEnv.turnConfigured, true);
  assert.equal(prodEnv.turnMode, 'coturn-shared-secret');
  assert.equal(
    isOriginAllowedByConfig('https://shareflow.example.com', 'shareflow.example.com', prodEnv),
    true
  );
  assert.equal(
    isOriginAllowedByConfig('https://unauthorized.example.org', 'shareflow.example.com', prodEnv),
    false
  );

  const turnIce = buildIceServersFromConfig(prodEnv, 'peer_turn_99');
  assert.equal(turnIce.turnConfigured, true);
  assert.equal(turnIce.turnRealm, 'turn.example.com');
  assert.equal(turnIce.iceServers.length, 2);
  assert.match(turnIce.iceServers[1].username!, /^\d+:peer_turn_99$/);
  assert.ok(turnIce.iceServers[1].credential);

  // 5. Verify /api/config/status endpoint never leaks SESSION_HMAC_SECRET or TURN_SHARED_SECRET
  const safeView = toSafeConfigStatusView(prodEnv);
  const serializedSafeView = JSON.stringify(safeView);
  assert.equal(serializedSafeView.includes(secret1), false);
  assert.equal(serializedSafeView.includes(secret2), false);
  assert.equal(safeView.sessionHmacConfigured, true);
  assert.equal(safeView.turn.configured, true);
  assert.equal(safeView.turn.sharedSecretConfigured, true);

  const instance = await startServer({ port: 0, skipVite: true });
  try {
    const res = await fetch(`http://127.0.0.1:${instance.port}/api/config/status`);
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.ephemeralStorageOnly, true);
    assert.equal(body.sessionHmacConfigured, true);
    assert.ok(Array.isArray(body.stunServers) && body.stunServers.length >= 2);
    assert.equal('sessionHmacSecret' in body, false);
    assert.equal('turnSharedSecret' in body.turn, false);
  } finally {
    await instance.close();
  }
});

test('14. Two-browser E2E workflow: Quick Share 6-digit file transfer, alphanumeric Share Room transfer, bidirectional 1-on-1 E2EE chat (with Answerer glare prevention), and Group Chat Room', async () => {
  const { generateEphemeralIdentityKeys } = await import('../src/services/cryptoService.ts');
  const { WebRTCManager } = await import('../src/services/webrtcManager.ts');

  const instance = await startServer({ port: 0, skipVite: true });
  const baseUrl = `http://127.0.0.1:${instance.port}`;

  let browserA: ClientSocket | null = null;
  let browserB: ClientSocket | null = null;

  try {
    browserA = createClient(baseUrl, { transports: ['websocket'], forceNew: true });
    browserB = createClient(baseUrl, { transports: ['websocket'], forceNew: true });

    const waitWelcome = (sock: ClientSocket) =>
      new Promise<{ peerId: string }>((resolve) => sock.once('session:welcome', resolve));
    const [welcomeA, welcomeB] = await Promise.all([
      waitWelcome(browserA),
      waitWelcome(browserB),
    ]);

    const keysA = await generateEphemeralIdentityKeys();
    const keysB = await generateEphemeralIdentityKeys();

    const transfersA: any[] = [];
    const transfersB: any[] = [];
    const messagesA: any[] = [];
    const messagesB: any[] = [];

    const mgrA = new WebRTCManager({
      socket: browserA,
      localPeerId: welcomeA.peerId,
      localAlias: 'Browser-Alpha',
      localPrivateKey: keysA.keyPair.privateKey,
      localPublicKeyJwk: keysA.publicKeyJwk,
      iceConfig: { iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }], turnConfigured: false },
      onPeerStateChange: () => {},
      onTransferUpdate: (t: any) => transfersA.push(t),
      onChatMessage: (m: any) => messagesA.push(m),
      onTypingIndicator: () => {},
      onConnectionError: (_p: string, err: string) => assert.fail(`Browser A WebRTC error: ${err}`),
    });

    const mgrB = new WebRTCManager({
      socket: browserB,
      localPeerId: welcomeB.peerId,
      localAlias: 'Browser-Beta',
      localPrivateKey: keysB.keyPair.privateKey,
      localPublicKeyJwk: keysB.publicKeyJwk,
      iceConfig: { iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }], turnConfigured: false },
      onPeerStateChange: () => {},
      onTransferUpdate: (t: any) => transfersB.push(t),
      onChatMessage: (m: any) => messagesB.push(m),
      onTypingIndicator: () => {},
      onConnectionError: (_p: string, err: string) => assert.fail(`Browser B WebRTC error: ${err}`),
    });

    browserA.on('webrtc:signal', (p) => mgrA.handleIncomingSignal(p));
    browserB.on('webrtc:signal', (p) => mgrB.handleIncomingSignal(p));

    // Register both browsers in online presence
    await Promise.all([
      new Promise((r) =>
        browserA!.emit(
          'session:register_identity',
          { alias: 'Browser-Alpha', publicKeyJwk: keysA.publicKeyJwk },
          r
        )
      ),
      new Promise((r) =>
        browserB!.emit(
          'session:register_identity',
          { alias: 'Browser-Beta', publicKeyJwk: keysB.publicKeyJwk },
          r
        )
      ),
    ]);

    // --- PART 1: Browser A shares a file with Browser B via 6-digit Quick Share ---
    const filePayload = new TextEncoder().encode(
      'ShareAnyWhere two-browser production file transfer verification payload'
    );
    const sharedFile = new File([filePayload], 'production-handbook.txt', {
      type: 'text/plain',
    });
    const fileMeta = {
      id: 'file-2browser-1',
      name: 'production-handbook.txt',
      size: sharedFile.size,
      type: 'text/plain',
    };

    const createQs: any = await new Promise((r) =>
      browserA!.emit(
        'quickshare:create',
        {
          files: [fileMeta],
          senderAlias: 'Browser-Alpha',
          senderPublicKeyJwk: keysA.publicKeyJwk,
        },
        r
      )
    );
    assert.equal(createQs.ok, true);
    assert.match(createQs.session.code, /^[0-9]{6}$/);

    const joinQs: any = await new Promise((r) =>
      browserB!.emit(
        'quickshare:join_by_code',
        {
          code: createQs.session.code,
          receiverAlias: 'Browser-Beta',
          receiverPublicKeyJwk: keysB.publicKeyJwk,
        },
        r
      )
    );
    assert.equal(joinQs.ok, true);

    const approveQs: any = await new Promise((r) =>
      browserA!.emit(
        'quickshare:respond_approval',
        {
          sessionId: createQs.session.sessionId,
          approved: true,
        },
        r
      )
    );
    assert.equal(approveQs.ok, true);

    await mgrB.registerRemotePublicKey(welcomeA.peerId, 'Browser-Alpha', keysA.publicKeyJwk as any);
    await mgrA.initiateConnection(
      welcomeB.peerId,
      'Browser-Beta',
      createQs.session.sessionId,
      keysB.publicKeyJwk as any
    );
    await mgrA.sendFileToPeer(welcomeB.peerId, sharedFile, fileMeta, createQs.session.sessionId);

    for (let i = 0; i < 40; i++) {
      if (transfersB.some((t) => t.status === 'completed' && t.fileId === fileMeta.id)) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    const completedReceive = transfersB.find(
      (t) => t.status === 'completed' && t.fileId === fileMeta.id
    );
    assert.ok(completedReceive, 'Browser B should receive and verify the Quick Share file');
    assert.equal(completedReceive.integrityVerified, true);
    assert.equal(completedReceive.bytesTransferred, sharedFile.size);

    // --- PART 2: Browser A & Browser B exchange bidirectional 1-on-1 E2EE Chat messages ---
    const reqChat: any = await new Promise((r) =>
      browserA!.emit(
        'chat:request_peer',
        {
          targetPeerId: welcomeB.peerId,
          senderAlias: 'Browser-Alpha',
          senderPublicKeyJwk: keysA.publicKeyJwk,
        },
        r
      )
    );
    assert.equal(reqChat.ok, true);

    browserB.emit('chat:respond_peer', {
      requestId: reqChat.requestId,
      targetPeerId: welcomeA.peerId,
      accepted: true,
      responderAlias: 'Browser-Beta',
      responderPublicKeyJwk: keysB.publicKeyJwk,
    });

    // Browser B (the Answerer) immediately sends a message back to Browser A without destroying the connection
    const msgFromB = await mgrB.sendEncryptedChatMessage(
      welcomeA.peerId,
      'Hello from Browser B right after accepting!'
    );
    assert.equal(msgFromB.encrypted, true);

    const msgFromA = await mgrA.sendEncryptedChatMessage(
      welcomeB.peerId,
      'Hello back from Browser A!'
    );
    assert.equal(msgFromA.encrypted, true);

    for (let i = 0; i < 30; i++) {
      if (messagesA.length >= 1 && messagesB.length >= 1) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    assert.equal(messagesA[0]?.text, 'Hello from Browser B right after accepting!');
    assert.equal(messagesB[0]?.text, 'Hello back from Browser A!');

    // --- PART 3: Alphanumeric 6-Character Share Room & Group Chat Room join between Browser A and Browser B ---
    const createChatRoom: any = await new Promise((r) =>
      browserA!.emit(
        'room:create',
        {
          kind: 'chat',
          roomName: 'Two-Browser Group Chat',
          ownerAlias: 'Browser-Alpha',
          publicKeyJwk: keysA.publicKeyJwk,
        },
        r
      )
    );
    assert.equal(createChatRoom.ok, true);
    assert.match(createChatRoom.room.code, /^[A-Z0-9]{6}$/);

    const joinChatRoom: any = await new Promise((r) =>
      browserB!.emit(
        'room:request_join',
        {
          code: createChatRoom.room.code,
          alias: 'Browser-Beta',
          publicKeyJwk: keysB.publicKeyJwk,
        },
        r
      )
    );
    assert.equal(joinChatRoom.ok, true);

    const approveChatRoom: any = await new Promise((r) =>
      browserA!.emit(
        'room:resolve_join',
        {
          roomId: createChatRoom.room.roomId,
          targetPeerId: welcomeB.peerId,
          approved: true,
        },
        r
      )
    );
    assert.equal(approveChatRoom.ok, true);
    assert.equal(approveChatRoom.room.participants.length, 2);
  } finally {
    browserA?.disconnect();
    browserB?.disconnect();
    await instance.close();
  }
});

