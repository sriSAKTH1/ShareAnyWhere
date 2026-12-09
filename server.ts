import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import http from 'http';
import path from 'path';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import {
  CreateRoomSchema,
  FileMetaSchema,
  IceServerConfig,
  JoinCodeSchema,
  MAX_TOTAL_SHARE_BYTES,
  NearbyOptInSchema,
  OnlinePresenceSchema,
  QuickShareCreateSchema,
  RoomCodeSchema,
  sanitizeDisplayText,
} from './src/shared/contracts.ts';
import { EphemeralSessionStore } from './src/server/sessionStore.ts';
import {
  buildIceServersFromConfig,
  isOriginAllowedByConfig,
  loadAndValidateEnv,
  toSafeConfigStatusView,
} from './src/server/envConfig.ts';
import { z } from 'zod';

dotenv.config({ path: ['.env.local', '.env'] });

const startupEnv = loadAndValidateEnv(process.env);
const PORT = startupEnv.port;
const store = new EphemeralSessionStore(startupEnv.sessionHmacSecret);

/**
 * Generates short-lived coturn REST API credentials (HMAC-SHA1) if TURN_SERVER_URL and TURN_SHARED_SECRET
 * are configured on the server. Never exposes TURN_SHARED_SECRET to the browser.
 */
export function buildIceServerConfig(peerId: string): IceServerConfig {
  const currentConfig = loadAndValidateEnv(process.env);
  return buildIceServersFromConfig(currentConfig, peerId);
}

export function validateOriginHeader(origin: string | undefined, hostHeader: string | undefined): boolean {
  const currentConfig = loadAndValidateEnv(process.env);
  return isOriginAllowedByConfig(origin, hostHeader, currentConfig);
}

function containsBinaryPayload(value: unknown, depth = 0): boolean {
  if (depth > 5 || value === null || value === undefined) return false;
  if (
    Buffer.isBuffer(value) ||
    value instanceof ArrayBuffer ||
    ArrayBuffer.isView(value)
  ) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsBinaryPayload(item, depth + 1));
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      if (containsBinaryPayload(v, depth + 1)) return true;
    }
  }
  return false;
}

export async function startServer(options?: { port?: number; skipVite?: boolean }) {
  const listenPort = options?.port !== undefined ? options.port : PORT;
  const localStore = options?.skipVite
    ? new EphemeralSessionStore(process.env.SESSION_HMAC_SECRET || 'test-hmac-secret')
    : store;

  const app = express();
  const httpServer = http.createServer(app);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Secure HTTP headers & Content Security Policy
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(self), geolocation=(self), microphone=(), payment=()'
    );
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://unpkg.com",
        "connect-src 'self' ws: wss: https:",
        "media-src 'self' blob:",
        "worker-src 'self' blob:",
      ].join('; ')
    );
    next();
  });

  // Health & Ephemeral Status API (zero sensitive content logged or returned)
  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const currentConfig = loadAndValidateEnv(process.env);
    const stats = localStore.getStats();
    res.json({
      status: 'ok',
      ephemeralStorageOnly: true,
      persistentDatabase: false,
      cloudFileStorage: false,
      turnRelayConfigured: currentConfig.turnConfigured,
      turnMode: currentConfig.turnMode,
      stats,
      timestamp: Date.now(),
    });
  });

  // Safe Environment & ICE Configuration Validation Status API (never exposes secret values)
  app.get('/api/config/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const currentConfig = loadAndValidateEnv(process.env);
    res.json(toSafeConfigStatusView(currentConfig));
  });

  // Short-lived WebRTC ICE / TURN credentials endpoint
  app.get('/api/ice-config', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    if (!validateOriginHeader(origin, host)) {
      res.status(403).json({ error: 'Origin not permitted' });
      return;
    }
    const peerId = typeof req.query.peerId === 'string' ? req.query.peerId : 'anonymous';
    const config = buildIceServerConfig(peerId);
    res.json(config);
  });

  const io = new SocketIOServer(httpServer, {
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
      if (!validateOriginHeader(origin, host)) {
        callback('Origin not allowed by ShareAnyWhere signaling server', false);
        return;
      }
      callback(null, true);
    },
    cors: {
      origin: (origin, callback) => {
        if (!origin || validateOriginHeader(origin, undefined)) {
          callback(null, true);
        } else {
          callback(new Error('Origin not allowed by ShareAnyWhere signaling server'));
        }
      },
      methods: ['GET', 'POST'],
    },
    maxHttpBufferSize: 128 * 1024, // Enforce signaling-only limit (128 KB max message; blocks raw file uploads via Socket.IO)
  });

  function broadcastOnlinePresence() {
    io.emit('presence:online_list', {
      peers: localStore.listOnlinePeers(),
    });
  }

  function broadcastNearbyPresence() {
    io.emit('nearby:peers_list', {
      peers: localStore.listNearbyPeers(),
    });
  }

  io.on('connection', (socket: Socket) => {
    const clientIp =
      (socket.handshake.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      socket.handshake.address ||
      socket.id;

    // Assign server-authoritative peerId so client cannot spoof another participant's identity
    const assignedPeerId = `peer_${crypto.randomBytes(8).toString('hex')}`;
    localStore.registerPeer(
      socket.id,
      assignedPeerId,
      `Peer-${assignedPeerId.slice(5, 9).toUpperCase()}`
    );

    // Block any raw binary file bytes from ever traversing Socket.IO
    socket.use((packet, next) => {
      const [, payload] = packet;
      if (containsBinaryPayload(payload)) {
        next(new Error('Binary file payloads are prohibited on the signaling channel. Use WebRTC DataChannels.'));
        return;
      }
      localStore.heartbeat(socket.id);
      next();
    });

    socket.emit('session:welcome', {
      peerId: assignedPeerId,
      turnConfigured: Boolean(process.env.TURN_SERVER_URL && process.env.TURN_SHARED_SECRET),
    });
    broadcastOnlinePresence();

    socket.on('session:register_identity', (rawPayload, ack) => {
      const parsed = OnlinePresenceSchema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid identity parameters' });
        return;
      }
      localStore.registerPeer(
        socket.id,
        assignedPeerId,
        parsed.data.alias,
        parsed.data.publicKeyJwk,
        parsed.data.statusNote
      );
      broadcastOnlinePresence();
      if (localStore.getPeerBySocket(socket.id)?.nearby) {
        broadcastNearbyPresence();
      }
      ack?.({ ok: true, peerId: assignedPeerId });
    });

    socket.on('session:heartbeat', (_payload, ack) => {
      localStore.heartbeat(socket.id);
      ack?.({ ok: true, timestamp: Date.now() });
    });

    // --- QUICK SHARE SIGNALING ---
    socket.on('quickshare:create', (rawPayload, ack) => {
      const rate = localStore.checkRateLimit(`qs_create:${clientIp}`, 12, 60_000);
      if (!rate.allowed) {
        ack?.({
          ok: false,
          error: `Rate limit reached. Please wait ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
        });
        return;
      }

      const parsed = QuickShareCreateSchema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({
          ok: false,
          error: parsed.error.issues[0]?.message || 'Invalid file selection metadata.',
        });
        return;
      }

      const peer = localStore.getPeerBySocket(socket.id);
      const sessionView = localStore.createQuickShare({
        senderPeerId: assignedPeerId,
        senderSocketId: socket.id,
        senderAlias: parsed.data.senderAlias || peer?.alias || 'Sender',
        senderPublicKeyJwk: parsed.data.senderPublicKeyJwk || peer?.publicKeyJwk,
        files: parsed.data.files,
      });

      ack?.({ ok: true, session: sessionView });
    });

    socket.on('quickshare:join_by_code', (rawPayload, ack) => {
      const rate = localStore.checkRateLimit(`qs_join:${clientIp}`, 15, 60_000);
      if (!rate.allowed) {
        ack?.({
          ok: false,
          error: `Too many join attempts. Locked for ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
        });
        return;
      }

      const schema = z.object({
        code: JoinCodeSchema,
        receiverAlias: z
          .string()
          .trim()
          .min(2)
          .max(32)
          .transform((v) => sanitizeDisplayText(v, 32))
          .default('Receiver'),
        receiverPublicKeyJwk: z.record(z.string(), z.unknown()).optional(),
      });
      const parsed = schema.safeParse(rawPayload);
      if (!parsed.success) {
        localStore.recordFailedCodeAttempt(`qs_join:${clientIp}`);
        ack?.({ ok: false, error: 'Enter a valid 6-digit numeric transfer code.' });
        return;
      }

      const result = localStore.requestJoinQuickShare({
        code: parsed.data.code,
        receiverPeerId: assignedPeerId,
        receiverSocketId: socket.id,
        receiverAlias: parsed.data.receiverAlias,
        receiverPublicKeyJwk: parsed.data.receiverPublicKeyJwk,
      });

      if (!result.ok) {
        localStore.recordFailedCodeAttempt(`qs_join:${clientIp}`);
        ack?.({ ok: false, error: result.error });
        return;
      }

      const view = localStore.toQuickShareView(result.session);
      // Notify sender that receiver is requesting explicit approval
      io.to(result.session.senderSocketId).emit('quickshare:approval_requested', {
        session: view,
      });

      ack?.({ ok: true, session: view });
    });

    socket.on('quickshare:respond_approval', (rawPayload, ack) => {
      const schema = z.object({
        sessionId: z.string().uuid(),
        approved: z.boolean(),
      });
      const parsed = schema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid approval payload.' });
        return;
      }

      const existing = localStore.getQuickShareById(parsed.data.sessionId);
      const prevReceiverSocketId = existing?.receiverSocketId;

      const result = localStore.respondQuickShareApproval({
        sessionId: parsed.data.sessionId,
        senderPeerId: assignedPeerId,
        approved: parsed.data.approved,
      });

      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }

      const view = localStore.toQuickShareView(result.session);
      const notifySocketId = result.session.receiverSocketId || prevReceiverSocketId;
      if (notifySocketId) {
        io.to(notifySocketId).emit('quickshare:approval_result', {
          approved: parsed.data.approved,
          session: view,
        });
      }
      socket.emit('quickshare:updated', { session: view });
      ack?.({ ok: true, session: view });
    });

    socket.on('quickshare:update_state', (rawPayload) => {
      const schema = z.object({
        sessionId: z.string().uuid(),
        status: z.enum(['transferring', 'completed', 'closed']),
      });
      const parsed = schema.safeParse(rawPayload);
      if (!parsed.success) return;

      const existing = localStore.getQuickShareById(parsed.data.sessionId);
      if (!existing) return;
      const peerSocketToNotify =
        existing.senderPeerId === assignedPeerId
          ? existing.receiverSocketId
          : existing.senderSocketId;

      const updated = localStore.markQuickShareTransferState(
        parsed.data.sessionId,
        assignedPeerId,
        parsed.data.status
      );
      if (updated && peerSocketToNotify) {
        io.to(peerSocketToNotify).emit('quickshare:updated', {
          session: localStore.toQuickShareView(updated),
        });
      }
    });

    // --- SHARE ROOMS & GROUP CHAT ROOMS ---
    socket.on('room:create', (rawPayload, ack) => {
      const rate = localStore.checkRateLimit(`room_create:${clientIp}`, 10, 60_000);
      if (!rate.allowed) {
        ack?.({ ok: false, error: 'Rate limit exceeded. Try again shortly.' });
        return;
      }

      const parsed = CreateRoomSchema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({ ok: false, error: parsed.error.issues[0]?.message || 'Invalid room settings.' });
        return;
      }

      const roomView = localStore.createRoom({
        kind: parsed.data.kind,
        roomName: parsed.data.roomName,
        ownerPeerId: assignedPeerId,
        ownerSocketId: socket.id,
        ownerAlias: parsed.data.ownerAlias,
        publicKeyJwk: parsed.data.publicKeyJwk,
      });

      socket.join(`room:${roomView.roomId}`);
      ack?.({ ok: true, room: roomView });
    });

    socket.on('room:request_join', (rawPayload, ack) => {
      const rate = localStore.checkRateLimit(`room_join:${clientIp}`, 15, 60_000);
      if (!rate.allowed) {
        ack?.({
          ok: false,
          error: `Too many room join attempts. Wait ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
        });
        return;
      }

      const schema = z.object({
        code: RoomCodeSchema,
        alias: z
          .string()
          .trim()
          .min(2)
          .max(32)
          .transform((v) => sanitizeDisplayText(v, 32)),
        publicKeyJwk: z.record(z.string(), z.unknown()).optional(),
      });
      const parsed = schema.safeParse(rawPayload);
      if (!parsed.success) {
        localStore.recordFailedCodeAttempt(`room_join:${clientIp}`);
        ack?.({ ok: false, error: 'Invalid room code format.' });
        return;
      }

      const result = localStore.requestJoinRoom({
        code: parsed.data.code,
        peerId: assignedPeerId,
        socketId: socket.id,
        alias: parsed.data.alias,
        publicKeyJwk: parsed.data.publicKeyJwk,
      });

      if (!result.ok) {
        localStore.recordFailedCodeAttempt(`room_join:${clientIp}`);
        ack?.({ ok: false, error: result.error });
        return;
      }

      const ownerSocketId = result.room.socketByPeerId.get(result.room.ownerPeerId);
      if (ownerSocketId) {
        io.to(ownerSocketId).emit('room:updated', {
          room: localStore.toRoomView(result.room),
        });
      }

      ack?.({
        ok: true,
        status: 'pending_approval',
        roomId: result.room.roomId,
        roomName: result.room.roomName,
        kind: result.room.kind,
      });
    });

    socket.on('room:resolve_join', (rawPayload, ack) => {
      const schema = z.object({
        roomId: z.string().uuid(),
        targetPeerId: z.string().min(1),
        approved: z.boolean(),
      });
      const parsed = schema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid request parameters.' });
        return;
      }

      const result = localStore.resolveRoomJoinRequest({
        roomId: parsed.data.roomId,
        ownerPeerId: assignedPeerId,
        targetPeerId: parsed.data.targetPeerId,
        approved: parsed.data.approved,
      });

      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }

      const roomView = localStore.toRoomView(result.room);
      if (result.targetSocketId) {
        const targetSocket = io.sockets.sockets.get(result.targetSocketId);
        if (parsed.data.approved && targetSocket) {
          targetSocket.join(`room:${result.room.roomId}`);
          targetSocket.emit('room:join_resolved', {
            approved: true,
            room: roomView,
          });
        } else if (targetSocket) {
          targetSocket.emit('room:join_resolved', {
            approved: false,
            roomId: result.room.roomId,
            error: 'The room owner declined your join request.',
          });
        }
      }

      io.to(`room:${result.room.roomId}`).emit('room:updated', { room: roomView });
      ack?.({ ok: true, room: roomView });
    });

    socket.on('room:remove_participant', (rawPayload, ack) => {
      const schema = z.object({
        roomId: z.string().uuid(),
        targetPeerId: z.string().min(1),
      });
      const parsed = schema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid parameters.' });
        return;
      }

      const result = localStore.removeRoomParticipant({
        roomId: parsed.data.roomId,
        actorPeerId: assignedPeerId,
        targetPeerId: parsed.data.targetPeerId,
      });

      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }

      if (result.removedSocketId) {
        const removedSock = io.sockets.sockets.get(result.removedSocketId);
        removedSock?.leave(`room:${result.room.roomId}`);
        removedSock?.emit('room:kicked_or_left', {
          roomId: result.room.roomId,
          reason:
            assignedPeerId === parsed.data.targetPeerId
              ? 'You left the room.'
              : 'You were removed by the room owner.',
        });
      }

      if (result.roomClosed) {
        io.to(`room:${result.room.roomId}`).emit('room:closed', {
          roomId: result.room.roomId,
          reason: 'Room closed by owner.',
        });
      } else {
        io.to(`room:${result.room.roomId}`).emit('room:updated', {
          room: localStore.toRoomView(result.room),
        });
      }

      ack?.({ ok: true });
    });

    socket.on('room:close', (rawPayload, ack) => {
      const schema = z.object({ roomId: z.string().uuid() });
      const parsed = schema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid room ID.' });
        return;
      }

      const result = localStore.closeRoom(parsed.data.roomId, assignedPeerId);
      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }

      io.to(`room:${parsed.data.roomId}`).emit('room:closed', {
        roomId: parsed.data.roomId,
        reason: 'The room owner closed this room and cleared all session data.',
      });
      ack?.({ ok: true });
    });

    socket.on('room:announce_files', (rawPayload, ack) => {
      const schema = z
        .object({
          roomId: z.string().uuid(),
          files: z.array(FileMetaSchema).max(100),
        })
        .refine(
          (data) => data.files.reduce((acc, f) => acc + f.size, 0) <= MAX_TOTAL_SHARE_BYTES,
          { message: 'Total announced file size cannot exceed 5 GB.' }
        );
      const parsed = schema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({
          ok: false,
          error: parsed.error.issues[0]?.message || 'Invalid file metadata.',
        });
        return;
      }

      const result = localStore.announceRoomFiles(
        parsed.data.roomId,
        assignedPeerId,
        parsed.data.files
      );
      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }

      const roomView = localStore.toRoomView(result.room);
      io.to(`room:${parsed.data.roomId}`).emit('room:updated', { room: roomView });
      ack?.({ ok: true, room: roomView });
    });

    // --- NEARBY DISCOVERY (EXPLICIT OPT-IN & FUZZED COORDINATES ONLY) ---
    socket.on('nearby:opt_in', (rawPayload, ack) => {
      const parsed = NearbyOptInSchema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid location or alias parameters.' });
        return;
      }

      const view = localStore.setNearbyPresence(
        socket.id,
        parsed.data.alias,
        parsed.data.lat,
        parsed.data.lng,
        parsed.data.statusNote,
        parsed.data.publicKeyJwk
      );

      if (!view) {
        ack?.({ ok: false, error: 'Peer session not registered.' });
        return;
      }

      broadcastNearbyPresence();
      broadcastOnlinePresence();
      ack?.({ ok: true, self: view, peers: localStore.listNearbyPeers() });
    });

    socket.on('nearby:opt_out', (_payload, ack) => {
      localStore.clearNearbyPresence(socket.id);
      broadcastNearbyPresence();
      broadcastOnlinePresence();
      ack?.({ ok: true });
    });

    // --- DIRECT PEER CHAT CONNECTION REQUESTS ---
    socket.on('chat:request_peer', (rawPayload, ack) => {
      const schema = z.object({
        targetPeerId: z.string().min(1),
        senderAlias: z.string().trim().min(2).max(32),
        senderPublicKeyJwk: z.record(z.string(), z.unknown()).optional(),
      });
      const parsed = schema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid chat request.' });
        return;
      }

      const targetPeer = localStore.getPeerById(parsed.data.targetPeerId);
      if (!targetPeer) {
        ack?.({ ok: false, error: 'Peer is no longer online.' });
        return;
      }

      const requestId = crypto.randomUUID();
      io.to(targetPeer.socketId).emit('chat:incoming_request', {
        requestId,
        fromPeerId: assignedPeerId,
        fromAlias: parsed.data.senderAlias,
        fromPublicKeyJwk: parsed.data.senderPublicKeyJwk,
        requestedAt: Date.now(),
      });

      ack?.({ ok: true, requestId });
    });

    socket.on('chat:respond_peer', (rawPayload, ack) => {
      const schema = z.object({
        requestId: z.string().uuid(),
        targetPeerId: z.string().min(1),
        accepted: z.boolean(),
        responderAlias: z.string().trim().min(2).max(32),
        responderPublicKeyJwk: z.record(z.string(), z.unknown()).optional(),
      });
      const parsed = schema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Invalid response payload.' });
        return;
      }

      const targetPeer = localStore.getPeerById(parsed.data.targetPeerId);
      if (!targetPeer) {
        ack?.({ ok: false, error: 'Requester disconnected.' });
        return;
      }

      if (parsed.data.accepted) {
        localStore.authorizeDirectChatPair(assignedPeerId, parsed.data.targetPeerId);
      }

      io.to(targetPeer.socketId).emit('chat:request_resolved', {
        requestId: parsed.data.requestId,
        fromPeerId: assignedPeerId,
        fromAlias: parsed.data.responderAlias,
        fromPublicKeyJwk: parsed.data.responderPublicKeyJwk,
        accepted: parsed.data.accepted,
      });

      ack?.({ ok: true });
    });

    // --- WEBRTC OFFER / ANSWER / ICE CANDIDATE EXCHANGE ---
    socket.on('webrtc:signal', (rawPayload, ack) => {
      const schema = z.object({
        targetPeerId: z.string().min(1),
        contextId: z.string().optional(),
        signalType: z.enum(['offer', 'answer', 'ice-candidate', 'renegotiate']),
        description: z.any().optional(),
        candidate: z.any().optional(),
        senderPublicKeyJwk: z.record(z.string(), z.unknown()).optional(),
      });

      const parsed = schema.safeParse(rawPayload);
      if (!parsed.success) {
        ack?.({ ok: false, error: 'Malformed WebRTC signaling packet.' });
        return;
      }

      if (!localStore.isAuthorizedPeers(assignedPeerId, parsed.data.targetPeerId, parsed.data.contextId)) {
        ack?.({ ok: false, error: 'Unauthorized signaling target.' });
        return;
      }

      const targetPeer = localStore.getPeerById(parsed.data.targetPeerId);
      if (!targetPeer) {
        ack?.({ ok: false, error: 'Target peer disconnected.' });
        return;
      }

      const senderPeer = localStore.getPeerBySocket(socket.id);
      io.to(targetPeer.socketId).emit('webrtc:signal', {
        fromPeerId: assignedPeerId,
        fromAlias: senderPeer?.alias || 'Peer',
        contextId: parsed.data.contextId,
        signalType: parsed.data.signalType,
        description: parsed.data.description,
        candidate: parsed.data.candidate,
        senderPublicKeyJwk: parsed.data.senderPublicKeyJwk || senderPeer?.publicKeyJwk,
      });

      ack?.({ ok: true });
    });

    // --- DISCONNECT CLEANUP ---
    socket.on('disconnect', () => {
      const cleanup = localStore.handleSocketDisconnect(socket.id);

      for (const qs of cleanup.closedQuickShares) {
        const notifySock =
          qs.senderSocketId === socket.id ? qs.receiverSocketId : qs.senderSocketId;
        if (notifySock) {
          io.to(notifySock).emit('quickshare:peer_disconnected', {
            sessionId: qs.sessionId,
            reason: 'Remote peer disconnected. Temporary session cleared.',
          });
        }
      }

      for (const closedRoom of cleanup.closedRooms) {
        io.to(`room:${closedRoom.roomId}`).emit('room:closed', {
          roomId: closedRoom.roomId,
          reason: 'Room owner disconnected. Room closed and cleared from memory.',
        });
      }

      for (const updatedRoom of cleanup.updatedRooms) {
        io.to(`room:${updatedRoom.roomId}`).emit('room:updated', {
          room: localStore.toRoomView(updatedRoom),
        });
      }

      if (cleanup.disconnectedPeer) {
        io.emit('peer:disconnected', { peerId: cleanup.disconnectedPeer.peerId });
      }
      broadcastOnlinePresence();
      broadcastNearbyPresence();
    });
  });

  // Periodic sweep of expired waiting codes, idle rooms, stale heartbeats, and 5-min nearby location entries
  const sweepInterval = setInterval(() => {
    const swept = localStore.sweepExpired();
    for (const qs of swept.expiredQuickShares) {
      io.to(qs.senderSocketId).emit('quickshare:expired', {
        sessionId: qs.sessionId,
        reason: '10-minute waiting window elapsed without an active transfer.',
      });
    }
    for (const room of swept.expiredRooms) {
      io.to(`room:${room.roomId}`).emit('room:closed', {
        roomId: room.roomId,
        reason: 'Room expired due to inactivity.',
      });
    }
    for (const stalePeerId of swept.evictedStalePeers) {
      io.emit('peer:disconnected', { peerId: stalePeerId });
    }
    if (swept.expiredNearbyPeerIds.length > 0 || swept.evictedStalePeers.length > 0) {
      broadcastNearbyPresence();
      broadcastOnlinePresence();
    }
  }, 10_000);
  sweepInterval.unref();

  if (!options?.skipVite) {
    if (process.env.NODE_ENV !== 'production') {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.join(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  await new Promise<void>((resolve) => {
    httpServer.listen(listenPort, '0.0.0.0', () => {
      if (!options?.skipVite) {
        console.log(`ShareAnyWhere signaling and web server listening on http://0.0.0.0:${listenPort}`);
      }
      resolve();
    });
  });

  const addr = httpServer.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : listenPort;

  const close = async () => {
    clearInterval(sweepInterval);
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
    if (httpServer.listening) {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    }
  };

  return { app, httpServer, io, store: localStore, port: actualPort, close };
}

if (
  process.env.NODE_ENV !== 'test' &&
  !process.env.NODE_TEST_CONTEXT &&
  !process.argv.includes('--test')
) {
  startServer();
}
