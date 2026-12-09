import { z } from 'zod';

export const MAX_TOTAL_SHARE_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB
export const INITIAL_CHUNK_SIZE = 256 * 1024; // 256 KB
export const QUICK_SHARE_WAIT_MS = 10 * 60 * 1000; // 10 minutes waiting window
export const ROOM_IDLE_EXPIRY_MS = 30 * 60 * 1000; // 30 minutes room idle expiry
export const NEARBY_LOCATION_TTL_MS = 5 * 60 * 1000; // 5 minutes ephemeral location retention
export const MAX_ROOM_PARTICIPANTS = 5;

// Sanitize filename to prevent path traversal, null bytes, or control characters
export function sanitizeFileName(rawName: string): string {
  const cleaned = rawName
    .replace(/[\x00-\x1f\x80-\x9f]/g, '')
    .replace(/\.{2,}/g, '_')
    .replace(/[\/\\:*?"<>|]/g, '_')
    .replace(/^\.+/, '_')
    .trim();
  return cleaned.slice(0, 200) || 'unnamed_file';
}

// Sanitize user-supplied display strings (aliases, room names, status notes) against XSS & control chars
export function sanitizeDisplayText(rawText: string, maxLen = 48): string {
  const cleaned = rawText
    .replace(/[\x00-\x1f\x80-\x9f]/g, '')
    .replace(/[<>]/g, '')
    .trim();
  return cleaned.slice(0, maxLen) || 'Peer';
}

export const FileMetaSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(255).transform(sanitizeFileName),
  size: z.number().int().nonnegative().max(MAX_TOTAL_SHARE_BYTES),
  type: z.string().max(128).default('application/octet-stream'),
  lastModified: z.number().optional(),
});

export type FileMetadata = z.infer<typeof FileMetaSchema>;

export const QuickShareCreateSchema = z.object({
  files: z.array(FileMetaSchema).min(1).max(100),
  senderPublicKeyJwk: z.record(z.string(), z.unknown()).optional(),
  senderAlias: z
    .string()
    .min(2)
    .max(32)
    .transform((v) => sanitizeDisplayText(v, 32))
    .default('Anonymous Peer'),
}).refine(
  (data) => data.files.reduce((acc, f) => acc + f.size, 0) <= MAX_TOTAL_SHARE_BYTES,
  { message: 'Total selected file size cannot exceed 5 GB.' }
);

export const JoinCodeSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{6}$/, 'Join code must be a 6-digit numeric code');

export const RoomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{6,8}$/, 'Room code must be 6-8 alphanumeric characters');

export const CreateRoomSchema = z.object({
  kind: z.enum(['share', 'chat']),
  roomName: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .transform((v) => sanitizeDisplayText(v, 48)),
  ownerAlias: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .transform((v) => sanitizeDisplayText(v, 32)),
  publicKeyJwk: z.record(z.string(), z.unknown()).optional(),
});

export const NearbyOptInSchema = z.object({
  alias: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .transform((v) => sanitizeDisplayText(v, 32)),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  statusNote: z
    .string()
    .trim()
    .max(60)
    .transform((v) => sanitizeDisplayText(v, 60))
    .optional(),
  publicKeyJwk: z.record(z.string(), z.unknown()).optional(),
});

export const OnlinePresenceSchema = z.object({
  alias: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .transform((v) => sanitizeDisplayText(v, 32)),
  statusNote: z
    .string()
    .trim()
    .max(60)
    .transform((v) => sanitizeDisplayText(v, 60))
    .optional(),
  publicKeyJwk: z.record(z.string(), z.unknown()).optional(),
});

export interface RoomParticipant {
  peerId: string;
  alias: string;
  role: 'owner' | 'member';
  joinedAt: number;
  publicKeyJwk?: Record<string, unknown>;
}

export interface PendingJoinRequest {
  requestId: string;
  peerId: string;
  alias: string;
  requestedAt: number;
  publicKeyJwk?: Record<string, unknown>;
}

export interface QuickShareSessionView {
  sessionId: string;
  code: string;
  senderPeerId: string;
  senderAlias: string;
  senderPublicKeyJwk?: Record<string, unknown>;
  files: FileMetadata[];
  totalBytes: number;
  createdAt: number;
  expiresAt: number;
  transferStarted: boolean;
  status: 'waiting' | 'approval_pending' | 'approved' | 'transferring' | 'completed' | 'expired' | 'closed';
  receiverPeerId?: string;
  receiverAlias?: string;
  receiverPublicKeyJwk?: Record<string, unknown>;
}

export interface RoomSessionView {
  roomId: string;
  code: string;
  kind: 'share' | 'chat';
  roomName: string;
  ownerPeerId: string;
  createdAt: number;
  lastActivityAt: number;
  expiresAt: number;
  maxParticipants: number;
  participants: RoomParticipant[];
  pendingRequests: PendingJoinRequest[];
  sharedFilesManifest: Array<{
    ownerPeerId: string;
    ownerAlias: string;
    files: FileMetadata[];
    announcedAt: number;
  }>;
}

export interface NearbyPeerView {
  peerId: string;
  alias: string;
  approxLat: number;
  approxLng: number;
  distanceKm?: number;
  statusNote?: string;
  publicKeyJwk?: Record<string, unknown>;
  expiresAt: number;
}

export interface OnlinePeerView {
  peerId: string;
  alias: string;
  statusNote?: string;
  connectedAt: number;
  publicKeyJwk?: Record<string, unknown>;
  inNearbyMode: boolean;
}

export interface IceServerConfig {
  iceServers: Array<{
    urls: string | string[];
    username?: string;
    credential?: string;
  }>;
  turnConfigured: boolean;
  turnRealm?: string;
}
