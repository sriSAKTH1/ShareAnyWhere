import crypto from 'crypto';
import {
  FileMetadata,
  MAX_ROOM_PARTICIPANTS,
  MAX_TOTAL_SHARE_BYTES,
  NEARBY_LOCATION_TTL_MS,
  NearbyPeerView,
  OnlinePeerView,
  PendingJoinRequest,
  QUICK_SHARE_WAIT_MS,
  QuickShareSessionView,
  ROOM_IDLE_EXPIRY_MS,
  RoomParticipant,
  RoomSessionView,
  sanitizeDisplayText,
} from '../shared/contracts.ts';

interface InternalQuickShareSession extends QuickShareSessionView {
  codeHash: string;
  senderSocketId: string;
  receiverSocketId?: string;
}

interface InternalRoomSession extends RoomSessionView {
  codeHash: string;
  socketByPeerId: Map<string, string>;
}

interface InternalPeerPresence {
  peerId: string;
  socketId: string;
  alias: string;
  statusNote?: string;
  connectedAt: number;
  lastHeartbeatAt: number;
  publicKeyJwk?: Record<string, unknown>;
  nearby?: {
    approxLat: number;
    approxLng: number;
    updatedAt: number;
    expiresAt: number;
  };
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
  failedAttempts: number;
  lockedUntil: number;
}

/**
 * Ephemeral In-Memory Signaling Store
 * Never writes files, messages, location history, or codes to disk or database.
 * Hashes join codes with HMAC-SHA256 in memory for lookup verification.
 */
export class EphemeralSessionStore {
  private readonly hmacSecret: Buffer;
  private quickSharesByHash = new Map<string, InternalQuickShareSession>();
  private quickSharesById = new Map<string, InternalQuickShareSession>();
  private roomsByHash = new Map<string, InternalRoomSession>();
  private roomsById = new Map<string, InternalRoomSession>();
  private peersBySocketId = new Map<string, InternalPeerPresence>();
  private peersByPeerId = new Map<string, InternalPeerPresence>();
  private rateLimits = new Map<string, RateLimitBucket>();

  constructor(secretSeed?: string) {
    this.hmacSecret = secretSeed
      ? Buffer.from(secretSeed, 'utf-8')
      : crypto.randomBytes(32);
  }

  public hashCode(code: string): string {
    return crypto
      .createHmac('sha256', this.hmacSecret)
      .update(code.trim().toUpperCase())
      .digest('hex');
  }

  public generateSixDigitCode(): string {
    for (let attempt = 0; attempt < 25; attempt++) {
      const num = crypto.randomInt(100000, 1000000);
      const code = String(num);
      const hash = this.hashCode(code);
      if (!this.quickSharesByHash.has(hash) && !this.roomsByHash.has(hash)) {
        return code;
      }
    }
    throw new Error('Unable to allocate unique join code');
  }

  public generateRoomCode(): string {
    const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    for (let attempt = 0; attempt < 25; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += alphabet[crypto.randomInt(0, alphabet.length)];
      }
      const hash = this.hashCode(code);
      if (!this.roomsByHash.has(hash) && !this.quickSharesByHash.has(hash)) {
        return code;
      }
    }
    throw new Error('Unable to allocate unique room code');
  }

  /**
   * Approximate coordinates to ~1.2 km grid cell + slight deterministic jitter per session
   * so exact home/office coordinates are never stored or broadcast.
   */
  public fuzzCoordinates(lat: number, lng: number): { approxLat: number; approxLng: number } {
    // Round to 2 decimal places (~1.1 km resolution) plus tiny random offset
    const jitterLat = (crypto.randomInt(-35, 36) / 10000);
    const jitterLng = (crypto.randomInt(-35, 36) / 10000);
    const approxLat = Math.max(-89.9, Math.min(89.9, Number((Math.round(lat * 100) / 100 + jitterLat).toFixed(4))));
    const approxLng = Math.max(-179.9, Math.min(179.9, Number((Math.round(lng * 100) / 100 + jitterLng).toFixed(4))));
    return { approxLat, approxLng };
  }

  public checkRateLimit(key: string, maxRequests = 20, windowMs = 60_000): { allowed: boolean; retryAfterMs: number } {
    const now = Date.now();
    let bucket = this.rateLimits.get(key);
    if (!bucket || now > bucket.resetAt) {
      bucket = {
        count: 0,
        resetAt: now + windowMs,
        failedAttempts: bucket ? bucket.failedAttempts : 0,
        lockedUntil: bucket && now < bucket.lockedUntil ? bucket.lockedUntil : 0,
      };
      this.rateLimits.set(key, bucket);
    }

    if (now < bucket.lockedUntil) {
      return { allowed: false, retryAfterMs: bucket.lockedUntil - now };
    }

    bucket.count += 1;
    if (bucket.count > maxRequests) {
      return { allowed: false, retryAfterMs: bucket.resetAt - now };
    }
    return { allowed: true, retryAfterMs: 0 };
  }

  public recordFailedCodeAttempt(key: string): void {
    const now = Date.now();
    let bucket = this.rateLimits.get(key);
    if (!bucket) {
      bucket = { count: 1, resetAt: now + 60_000, failedAttempts: 0, lockedUntil: 0 };
      this.rateLimits.set(key, bucket);
    }
    bucket.failedAttempts += 1;
    if (bucket.failedAttempts >= 5) {
      // Lock out brute-force attempts for 3 minutes
      bucket.lockedUntil = now + 3 * 60 * 1000;
    }
  }

  public registerPeer(
    socketId: string,
    peerId: string,
    alias: string,
    publicKeyJwk?: Record<string, unknown>,
    statusNote?: string
  ): InternalPeerPresence {
    const now = Date.now();
    const existing = this.peersByPeerId.get(peerId);
    const presence: InternalPeerPresence = {
      peerId,
      socketId,
      alias: sanitizeDisplayText(alias, 32),
      statusNote: statusNote ? sanitizeDisplayText(statusNote, 60) : undefined,
      connectedAt: existing?.connectedAt ?? now,
      lastHeartbeatAt: now,
      publicKeyJwk: publicKeyJwk ?? existing?.publicKeyJwk,
      nearby: existing?.nearby,
    };
    this.peersBySocketId.set(socketId, presence);
    this.peersByPeerId.set(peerId, presence);
    return presence;
  }

  public getPeerBySocket(socketId: string): InternalPeerPresence | undefined {
    return this.peersBySocketId.get(socketId);
  }

  public getPeerById(peerId: string): InternalPeerPresence | undefined {
    return this.peersByPeerId.get(peerId);
  }

  public heartbeat(socketId: string): void {
    const peer = this.peersBySocketId.get(socketId);
    if (peer) {
      peer.lastHeartbeatAt = Date.now();
    }
  }

  public setNearbyPresence(
    socketId: string,
    alias: string,
    lat: number,
    lng: number,
    statusNote?: string,
    publicKeyJwk?: Record<string, unknown>
  ): NearbyPeerView | null {
    const peer = this.peersBySocketId.get(socketId);
    if (!peer) return null;
    const now = Date.now();
    const { approxLat, approxLng } = this.fuzzCoordinates(lat, lng);
    peer.alias = alias.slice(0, 32);
    if (statusNote !== undefined) peer.statusNote = statusNote.slice(0, 60);
    if (publicKeyJwk) peer.publicKeyJwk = publicKeyJwk;
    peer.nearby = {
      approxLat,
      approxLng,
      updatedAt: now,
      expiresAt: now + NEARBY_LOCATION_TTL_MS,
    };
    return {
      peerId: peer.peerId,
      alias: peer.alias,
      approxLat,
      approxLng,
      statusNote: peer.statusNote,
      publicKeyJwk: peer.publicKeyJwk,
      expiresAt: peer.nearby.expiresAt,
    };
  }

  public clearNearbyPresence(socketId: string): void {
    const peer = this.peersBySocketId.get(socketId);
    if (peer) {
      delete peer.nearby;
    }
  }

  public listNearbyPeers(): NearbyPeerView[] {
    const now = Date.now();
    const results: NearbyPeerView[] = [];
    for (const peer of this.peersByPeerId.values()) {
      if (peer.nearby && peer.nearby.expiresAt > now) {
        results.push({
          peerId: peer.peerId,
          alias: peer.alias,
          approxLat: peer.nearby.approxLat,
          approxLng: peer.nearby.approxLng,
          statusNote: peer.statusNote,
          publicKeyJwk: peer.publicKeyJwk,
          expiresAt: peer.nearby.expiresAt,
        });
      }
    }
    return results;
  }

  public listOnlinePeers(): OnlinePeerView[] {
    const now = Date.now();
    const list: OnlinePeerView[] = [];
    for (const peer of this.peersByPeerId.values()) {
      list.push({
        peerId: peer.peerId,
        alias: peer.alias,
        statusNote: peer.statusNote,
        connectedAt: peer.connectedAt,
        publicKeyJwk: peer.publicKeyJwk,
        inNearbyMode: Boolean(peer.nearby && peer.nearby.expiresAt > now),
      });
    }
    return list;
  }

  // --- QUICK SHARE ---
  public createQuickShare(params: {
    senderPeerId: string;
    senderSocketId: string;
    senderAlias: string;
    senderPublicKeyJwk?: Record<string, unknown>;
    files: FileMetadata[];
    customTtlMs?: number;
  }): QuickShareSessionView {
    const code = this.generateSixDigitCode();
    const codeHash = this.hashCode(code);
    const sessionId = crypto.randomUUID();
    const now = Date.now();
    const ttl = params.customTtlMs ?? QUICK_SHARE_WAIT_MS;
    const totalBytes = params.files.reduce((sum, f) => sum + f.size, 0);

    const session: InternalQuickShareSession = {
      sessionId,
      code,
      codeHash,
      senderPeerId: params.senderPeerId,
      senderSocketId: params.senderSocketId,
      senderAlias: params.senderAlias,
      senderPublicKeyJwk: params.senderPublicKeyJwk,
      files: params.files,
      totalBytes,
      createdAt: now,
      expiresAt: now + ttl,
      transferStarted: false,
      status: 'waiting',
    };

    this.quickSharesByHash.set(codeHash, session);
    this.quickSharesById.set(sessionId, session);
    return this.toQuickShareView(session);
  }

  public requestJoinQuickShare(params: {
    code: string;
    receiverPeerId: string;
    receiverSocketId: string;
    receiverAlias: string;
    receiverPublicKeyJwk?: Record<string, unknown>;
  }): { ok: true; session: InternalQuickShareSession } | { ok: false; error: string } {
    const hash = this.hashCode(params.code);
    const session = this.quickSharesByHash.get(hash);
    if (!session) {
      return { ok: false, error: 'Invalid or expired 6-digit transfer code.' };
    }

    const now = Date.now();
    if (!session.transferStarted && now > session.expiresAt) {
      this.deleteQuickShare(session.sessionId);
      return { ok: false, error: 'This 10-minute waiting window has expired.' };
    }

    if (session.status !== 'waiting') {
      return { ok: false, error: 'This one-time code has already been claimed or is awaiting approval.' };
    }

    if (session.senderPeerId === params.receiverPeerId) {
      return { ok: false, error: 'Cannot join your own Quick Share session from the same peer identity.' };
    }

    session.status = 'approval_pending';
    session.receiverPeerId = params.receiverPeerId;
    session.receiverSocketId = params.receiverSocketId;
    session.receiverAlias = params.receiverAlias;
    session.receiverPublicKeyJwk = params.receiverPublicKeyJwk;
    // Invalidate one-time code lookup immediately upon claim so no third party can reuse it
    this.quickSharesByHash.delete(hash);

    return { ok: true, session };
  }

  public respondQuickShareApproval(params: {
    sessionId: string;
    senderPeerId: string;
    approved: boolean;
  }): { ok: true; session: InternalQuickShareSession } | { ok: false; error: string } {
    const session = this.quickSharesById.get(params.sessionId);
    if (!session) {
      return { ok: false, error: 'Quick Share session not found.' };
    }
    if (session.senderPeerId !== params.senderPeerId) {
      return { ok: false, error: 'Only the session creator can approve or reject a receiver.' };
    }
    if (session.status !== 'approval_pending') {
      return { ok: false, error: 'Session is not awaiting receiver approval.' };
    }

    if (!params.approved) {
      // Reset to waiting with a fresh code or close
      session.status = 'waiting';
      session.receiverPeerId = undefined;
      session.receiverSocketId = undefined;
      session.receiverAlias = undefined;
      session.receiverPublicKeyJwk = undefined;
      this.quickSharesByHash.set(session.codeHash, session);
      return { ok: true, session };
    }

    session.status = 'approved';
    session.transferStarted = true; // Locks session so the 10-min waiting timer will NEVER kill an active transfer
    return { ok: true, session };
  }

  public markQuickShareTransferState(
    sessionId: string,
    peerId: string,
    status: 'transferring' | 'completed' | 'closed'
  ): InternalQuickShareSession | null {
    const session = this.quickSharesById.get(sessionId);
    if (!session) return null;
    if (session.senderPeerId !== peerId && session.receiverPeerId !== peerId) {
      return null;
    }
    if (status === 'transferring') {
      session.transferStarted = true;
      session.status = 'transferring';
    } else if (status === 'completed') {
      session.status = 'completed';
    } else if (status === 'closed') {
      session.status = 'closed';
      this.deleteQuickShare(sessionId);
    }
    return session;
  }

  public getQuickShareById(sessionId: string): InternalQuickShareSession | undefined {
    return this.quickSharesById.get(sessionId);
  }

  public deleteQuickShare(sessionId: string): void {
    const session = this.quickSharesById.get(sessionId);
    if (session) {
      this.quickSharesByHash.delete(session.codeHash);
      this.quickSharesById.delete(sessionId);
    }
  }

  // --- ROOMS (SHARE ROOMS & GROUP CHAT ROOMS) ---
  public createRoom(params: {
    kind: 'share' | 'chat';
    roomName: string;
    ownerPeerId: string;
    ownerSocketId: string;
    ownerAlias: string;
    publicKeyJwk?: Record<string, unknown>;
    customIdleMs?: number;
  }): RoomSessionView {
    const code = this.generateRoomCode();
    const codeHash = this.hashCode(code);
    const roomId = crypto.randomUUID();
    const now = Date.now();
    const idleMs = params.customIdleMs ?? ROOM_IDLE_EXPIRY_MS;

    const ownerParticipant: RoomParticipant = {
      peerId: params.ownerPeerId,
      alias: params.ownerAlias,
      role: 'owner',
      joinedAt: now,
      publicKeyJwk: params.publicKeyJwk,
    };

    const socketByPeerId = new Map<string, string>();
    socketByPeerId.set(params.ownerPeerId, params.ownerSocketId);

    const room: InternalRoomSession = {
      roomId,
      code,
      codeHash,
      kind: params.kind,
      roomName: params.roomName,
      ownerPeerId: params.ownerPeerId,
      createdAt: now,
      lastActivityAt: now,
      expiresAt: now + idleMs,
      maxParticipants: MAX_ROOM_PARTICIPANTS,
      participants: [ownerParticipant],
      pendingRequests: [],
      sharedFilesManifest: [],
      socketByPeerId,
    };

    this.roomsByHash.set(codeHash, room);
    this.roomsById.set(roomId, room);
    return this.toRoomView(room);
  }

  public requestJoinRoom(params: {
    code: string;
    peerId: string;
    socketId: string;
    alias: string;
    publicKeyJwk?: Record<string, unknown>;
  }): { ok: true; room: InternalRoomSession; request: PendingJoinRequest } | { ok: false; error: string } {
    const hash = this.hashCode(params.code);
    const room = this.roomsByHash.get(hash);
    if (!room) {
      return { ok: false, error: 'Room not found or has expired.' };
    }

    if (room.participants.some((p) => p.peerId === params.peerId)) {
      return { ok: false, error: 'You are already a member of this room.' };
    }

    if (room.participants.length >= room.maxParticipants) {
      return { ok: false, error: `Room has reached its maximum limit of ${room.maxParticipants} participants.` };
    }

    const existingReq = room.pendingRequests.find((r) => r.peerId === params.peerId);
    if (existingReq) {
      room.socketByPeerId.set(params.peerId, params.socketId);
      return { ok: true, room, request: existingReq };
    }

    const request: PendingJoinRequest = {
      requestId: crypto.randomUUID(),
      peerId: params.peerId,
      alias: params.alias,
      requestedAt: Date.now(),
      publicKeyJwk: params.publicKeyJwk,
    };

    room.pendingRequests.push(request);
    room.socketByPeerId.set(params.peerId, params.socketId);
    this.touchRoom(room);
    return { ok: true, room, request };
  }

  public resolveRoomJoinRequest(params: {
    roomId: string;
    ownerPeerId: string;
    targetPeerId: string;
    approved: boolean;
  }): { ok: true; room: InternalRoomSession; targetSocketId?: string } | { ok: false; error: string } {
    const room = this.roomsById.get(params.roomId);
    if (!room) {
      return { ok: false, error: 'Room no longer exists.' };
    }
    if (room.ownerPeerId !== params.ownerPeerId) {
      return { ok: false, error: 'Unauthorized: only the room owner can approve or deny requests.' };
    }

    const reqIndex = room.pendingRequests.findIndex((r) => r.peerId === params.targetPeerId);
    if (reqIndex === -1) {
      return { ok: false, error: 'Join request not found.' };
    }

    const [req] = room.pendingRequests.splice(reqIndex, 1);
    const targetSocketId = room.socketByPeerId.get(params.targetPeerId);

    if (!params.approved) {
      room.socketByPeerId.delete(params.targetPeerId);
      this.touchRoom(room);
      return { ok: true, room, targetSocketId };
    }

    if (room.participants.length >= room.maxParticipants) {
      room.socketByPeerId.delete(params.targetPeerId);
      return { ok: false, error: `Room is full (${room.maxParticipants} max).` };
    }

    room.participants.push({
      peerId: req.peerId,
      alias: req.alias,
      role: 'member',
      joinedAt: Date.now(),
      publicKeyJwk: req.publicKeyJwk,
    });
    this.touchRoom(room);

    return { ok: true, room, targetSocketId };
  }

  public removeRoomParticipant(params: {
    roomId: string;
    actorPeerId: string;
    targetPeerId: string;
  }): { ok: true; room: InternalRoomSession; removedSocketId?: string; roomClosed: boolean } | { ok: false; error: string } {
    const room = this.roomsById.get(params.roomId);
    if (!room) {
      return { ok: false, error: 'Room not found.' };
    }

    // Actor can either be the owner removing someone, or a member leaving themselves
    if (params.actorPeerId !== room.ownerPeerId && params.actorPeerId !== params.targetPeerId) {
      return { ok: false, error: 'Unauthorized: only the room owner can remove other participants.' };
    }

    const removedSocketId = room.socketByPeerId.get(params.targetPeerId);

    // If the owner leaves, close the room
    if (params.targetPeerId === room.ownerPeerId) {
      this.deleteRoom(room.roomId);
      return { ok: true, room, removedSocketId, roomClosed: true };
    }

    room.participants = room.participants.filter((p) => p.peerId !== params.targetPeerId);
    room.sharedFilesManifest = room.sharedFilesManifest.filter((m) => m.ownerPeerId !== params.targetPeerId);
    room.socketByPeerId.delete(params.targetPeerId);
    this.touchRoom(room);

    return { ok: true, room, removedSocketId, roomClosed: false };
  }

  public closeRoom(roomId: string, actorPeerId: string): { ok: true; room: InternalRoomSession } | { ok: false; error: string } {
    const room = this.roomsById.get(roomId);
    if (!room) {
      return { ok: false, error: 'Room not found.' };
    }
    if (room.ownerPeerId !== actorPeerId) {
      return { ok: false, error: 'Only the room owner can close the room.' };
    }
    this.deleteRoom(roomId);
    return { ok: true, room };
  }

  public announceRoomFiles(
    roomId: string,
    peerId: string,
    files: FileMetadata[]
  ): { ok: true; room: InternalRoomSession } | { ok: false; error: string } {
    const room = this.roomsById.get(roomId);
    if (!room) return { ok: false, error: 'Room not found.' };
    const participant = room.participants.find((p) => p.peerId === peerId);
    if (!participant) return { ok: false, error: 'Unauthorized: not a room participant.' };

    const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
    if (totalBytes > MAX_TOTAL_SHARE_BYTES) {
      return { ok: false, error: 'Total announced file size cannot exceed 5 GB.' };
    }

    room.sharedFilesManifest = room.sharedFilesManifest.filter((m) => m.ownerPeerId !== peerId);
    if (files.length > 0) {
      room.sharedFilesManifest.push({
        ownerPeerId: peerId,
        ownerAlias: participant.alias,
        files,
        announcedAt: Date.now(),
      });
    }
    this.touchRoom(room);
    return { ok: true, room };
  }

  private authorizedChatPairs = new Set<string>();

  private makePairKey(peerA: string, peerB: string): string {
    return peerA < peerB ? `${peerA}:${peerB}` : `${peerB}:${peerA}`;
  }

  public authorizeDirectChatPair(peerA: string, peerB: string): void {
    this.authorizedChatPairs.add(this.makePairKey(peerA, peerB));
  }

  public isAuthorizedPeers(peerA: string, peerB: string, contextId?: string): boolean {
    if (peerA === peerB) return false;

    if (contextId) {
      const qs = this.quickSharesById.get(contextId);
      if (qs) {
        if (qs.status !== 'approved' && qs.status !== 'transferring' && qs.status !== 'completed') {
          return false;
        }
        return (
          (qs.senderPeerId === peerA && qs.receiverPeerId === peerB) ||
          (qs.senderPeerId === peerB && qs.receiverPeerId === peerA)
        );
      }
      const room = this.roomsById.get(contextId);
      if (room) {
        const hasA = room.participants.some((p) => p.peerId === peerA);
        const hasB = room.participants.some((p) => p.peerId === peerB);
        return hasA && hasB;
      }
      return false;
    }

    // Check if both peers have an explicitly accepted 1-on-1 chat request
    if (this.authorizedChatPairs.has(this.makePairKey(peerA, peerB))) {
      return true;
    }

    // Check if both peers share any active approved QuickShare or Room
    for (const qs of this.quickSharesById.values()) {
      if (qs.status === 'approved' || qs.status === 'transferring' || qs.status === 'completed') {
        if (
          (qs.senderPeerId === peerA && qs.receiverPeerId === peerB) ||
          (qs.senderPeerId === peerB && qs.receiverPeerId === peerA)
        ) {
          return true;
        }
      }
    }
    for (const room of this.roomsById.values()) {
      const hasA = room.participants.some((p) => p.peerId === peerA);
      const hasB = room.participants.some((p) => p.peerId === peerB);
      if (hasA && hasB) return true;
    }

    return false;
  }

  public getRoomById(roomId: string): InternalRoomSession | undefined {
    return this.roomsById.get(roomId);
  }

  public getRoomByCode(code: string): InternalRoomSession | undefined {
    return this.roomsByHash.get(this.hashCode(code));
  }

  public deleteRoom(roomId: string): void {
    const room = this.roomsById.get(roomId);
    if (room) {
      this.roomsByHash.delete(room.codeHash);
      this.roomsById.delete(roomId);
    }
  }

  private touchRoom(room: InternalRoomSession): void {
    const now = Date.now();
    room.lastActivityAt = now;
    room.expiresAt = now + ROOM_IDLE_EXPIRY_MS;
  }

  // --- DISCONNECT & STALE CLEANUP ---
  public handleSocketDisconnect(socketId: string): {
    closedQuickShares: InternalQuickShareSession[];
    updatedRooms: InternalRoomSession[];
    closedRooms: InternalRoomSession[];
    disconnectedPeer?: InternalPeerPresence;
  } {
    const peer = this.peersBySocketId.get(socketId);
    this.peersBySocketId.delete(socketId);
    if (peer) {
      this.peersByPeerId.delete(peer.peerId);
      for (const pairKey of Array.from(this.authorizedChatPairs)) {
        if (pairKey.startsWith(`${peer.peerId}:`) || pairKey.endsWith(`:${peer.peerId}`)) {
          this.authorizedChatPairs.delete(pairKey);
        }
      }
    }

    const closedQuickShares: InternalQuickShareSession[] = [];
    const updatedRooms: InternalRoomSession[] = [];
    const closedRooms: InternalRoomSession[] = [];

    if (!peer) {
      return { closedQuickShares, updatedRooms, closedRooms };
    }

    for (const qs of Array.from(this.quickSharesById.values())) {
      if (qs.senderPeerId === peer.peerId || qs.receiverPeerId === peer.peerId) {
        closedQuickShares.push(qs);
        this.deleteQuickShare(qs.sessionId);
      }
    }

    for (const room of Array.from(this.roomsById.values())) {
      if (room.ownerPeerId === peer.peerId) {
        closedRooms.push(room);
        this.deleteRoom(room.roomId);
      } else {
        const wasMember = room.participants.some((p) => p.peerId === peer.peerId);
        const wasPending = room.pendingRequests.some((r) => r.peerId === peer.peerId);
        if (wasMember || wasPending) {
          room.participants = room.participants.filter((p) => p.peerId !== peer.peerId);
          room.pendingRequests = room.pendingRequests.filter((r) => r.peerId !== peer.peerId);
          room.sharedFilesManifest = room.sharedFilesManifest.filter((m) => m.ownerPeerId !== peer.peerId);
          room.socketByPeerId.delete(peer.peerId);
          updatedRooms.push(room);
        }
      }
    }

    return {
      closedQuickShares,
      updatedRooms,
      closedRooms,
      disconnectedPeer: peer,
    };
  }

  /**
   * Periodic sweep that expires:
   * 1. Quick Share sessions whose 10-minute waiting window elapsed ONLY IF transferStarted === false
   * 2. Idle rooms past expiresAt
   * 3. Temporary nearby coordinates past 5-minute TTL
   * 4. Stale peers that missed heartbeats beyond stalePeerTimeoutMs (default 90s)
   */
  public sweepExpired(
    now = Date.now(),
    stalePeerTimeoutMs = 90_000
  ): {
    expiredQuickShares: InternalQuickShareSession[];
    expiredRooms: InternalRoomSession[];
    expiredNearbyPeerIds: string[];
    evictedStalePeers: string[];
  } {
    const expiredQuickShares: InternalQuickShareSession[] = [];
    const expiredRooms: InternalRoomSession[] = [];
    const expiredNearbyPeerIds: string[] = [];
    const evictedStalePeers: string[] = [];

    for (const qs of Array.from(this.quickSharesById.values())) {
      // CRITICAL INVARIANT: 10-minute waiting timer MUST NOT terminate an already-started transfer
      if (!qs.transferStarted && now > qs.expiresAt) {
        qs.status = 'expired';
        expiredQuickShares.push(qs);
        this.deleteQuickShare(qs.sessionId);
      }
    }

    for (const room of Array.from(this.roomsById.values())) {
      if (now > room.expiresAt) {
        expiredRooms.push(room);
        this.deleteRoom(room.roomId);
      }
    }

    for (const peer of Array.from(this.peersByPeerId.values())) {
      if (now - peer.lastHeartbeatAt > stalePeerTimeoutMs) {
        evictedStalePeers.push(peer.peerId);
        this.handleSocketDisconnect(peer.socketId);
        continue;
      }
      if (peer.nearby && now > peer.nearby.expiresAt) {
        delete peer.nearby;
        expiredNearbyPeerIds.push(peer.peerId);
      }
    }

    return {
      expiredQuickShares,
      expiredRooms,
      expiredNearbyPeerIds,
      evictedStalePeers,
    };
  }

  public toQuickShareView(session: InternalQuickShareSession): QuickShareSessionView {
    return {
      sessionId: session.sessionId,
      code: session.code,
      senderPeerId: session.senderPeerId,
      senderAlias: session.senderAlias,
      senderPublicKeyJwk: session.senderPublicKeyJwk,
      files: session.files,
      totalBytes: session.totalBytes,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      transferStarted: session.transferStarted,
      status: session.status,
      receiverPeerId: session.receiverPeerId,
      receiverAlias: session.receiverAlias,
      receiverPublicKeyJwk: session.receiverPublicKeyJwk,
    };
  }

  public toRoomView(room: InternalRoomSession): RoomSessionView {
    return {
      roomId: room.roomId,
      code: room.code,
      kind: room.kind,
      roomName: room.roomName,
      ownerPeerId: room.ownerPeerId,
      createdAt: room.createdAt,
      lastActivityAt: room.lastActivityAt,
      expiresAt: room.expiresAt,
      maxParticipants: room.maxParticipants,
      participants: room.participants,
      pendingRequests: room.pendingRequests,
      sharedFilesManifest: room.sharedFilesManifest,
    };
  }

  public getStats(): {
    activePeers: number;
    nearbyPeers: number;
    activeQuickShares: number;
    activeRooms: number;
  } {
    return {
      activePeers: this.peersByPeerId.size,
      nearbyPeers: this.listNearbyPeers().length,
      activeQuickShares: this.quickSharesById.size,
      activeRooms: this.roomsById.size,
    };
  }
}
