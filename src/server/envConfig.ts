/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'crypto';
import { IceServerConfig } from '../shared/contracts.ts';

export const DEFAULT_STUN_SERVERS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
];

export const DEFAULT_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'https://ais-dev-3f3jsao44ierxgobjpoc5j-874928035208.asia-east1.run.app',
  'https://ais-pre-3f3jsao44ierxgobjpoc5j-874928035208.asia-east1.run.app',
];

export interface ParsedShareFlowEnv {
  nodeEnv: string;
  port: number;
  appUrl?: string;
  allowedOrigins: string[];
  sessionHmacSecret: string;
  sessionHmacSource: 'env' | 'generated-ephemeral';
  stunServers: string[];
  turnServerUrls: string[];
  turnSharedSecret?: string;
  turnRealm: string;
  turnConfigured: boolean;
  turnMode: 'coturn-shared-secret' | 'stun-only';
  warnings: string[];
}

export interface SafeConfigStatusView {
  status: 'ok' | 'degraded';
  environment: string;
  ephemeralStorageOnly: true;
  persistentDatabase: false;
  cloudFileStorage: false;
  sessionHmacConfigured: boolean;
  sessionHmacSource: 'env' | 'generated-ephemeral';
  allowedOrigins: string[];
  stunServers: string[];
  turn: {
    configured: boolean;
    mode: 'coturn-shared-secret' | 'stun-only';
    serverUrls: string[];
    realm: string;
    sharedSecretConfigured: boolean;
    ephemeralCredentialsActive: boolean;
    credentialTtlSeconds: number;
    notice: string;
  };
  warnings: string[];
  timestamp: number;
}

/**
 * Generates a cryptographically secure 256-bit (32-byte) secret encoded as 64 hex characters
 * using Node.js crypto.randomBytes(32).
 */
export function generateSecureSecretHex(byteLength = 32): string {
  if (byteLength < 32) {
    throw new Error('Cryptographic secrets must be at least 32 bytes (256 bits).');
  }
  return crypto.randomBytes(byteLength).toString('hex');
}

function isPlaceholderSecret(val: string | undefined): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  const upper = trimmed.toUpperCase();
  return (
    upper.startsWith('MY_') ||
    upper.startsWith('YOUR_') ||
    upper.startsWith('REPLACE_') ||
    upper.startsWith('CHANGE_ME') ||
    upper === 'PLACEHOLDER' ||
    upper === 'SECRET VALUE' ||
    upper === 'SECRET_VALUE' ||
    upper.includes('GENERATE_WITH_CRYPTO_RANDOMBYTES')
  );
}

/**
 * Loads, validates, and normalizes all ShareAnyWhere environment variables:
 * 1. ALLOWED_ORIGINS
 * 2. SESSION_HMAC_SECRET
 * 3. TURN_REALM
 * 4. TURN_SHARED_SECRET
 * 5. TURN_SERVER_URL
 * 6. STUN_SERVERS
 *
 * When options.strictProduction is true, throws an error if required production secrets
 * or origins are missing, weak (< 32 chars), or placeholders.
 */
export function loadAndValidateEnv(
  rawEnv: NodeJS.ProcessEnv = process.env,
  options?: { strictProduction?: boolean }
): ParsedShareFlowEnv {
  const nodeEnv = (rawEnv.NODE_ENV || 'development').trim();
  const isStrictProd =
    options?.strictProduction ??
    (nodeEnv === 'production' && rawEnv.STRICT_PROD_ENV === 'true');
  const warnings: string[] = [];

  const port = Number(rawEnv.PORT || 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT environment variable: ${rawEnv.PORT}`);
  }

  // 1. ALLOWED_ORIGINS (plus automatic Render RENDER_EXTERNAL_URL detection)
  const rawOrigins = (rawEnv.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => Boolean(o) && (isStrictProd || !isPlaceholderSecret(o)));

  const renderExternalUrl = rawEnv.RENDER_EXTERNAL_URL?.trim();
  if (
    renderExternalUrl &&
    !isPlaceholderSecret(renderExternalUrl) &&
    !rawOrigins.includes(renderExternalUrl)
  ) {
    rawOrigins.push(renderExternalUrl);
  }

  if (isStrictProd && rawOrigins.length === 0) {
    throw new Error(
      'Production configuration error: ALLOWED_ORIGINS must specify at least one HTTPS origin.'
    );
  }

  const allowedOrigins: string[] = [];

  for (const originStr of rawOrigins) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(originStr);
    } catch {
      if (isStrictProd) {
        throw new Error(`Invalid URL in ALLOWED_ORIGINS: "${originStr}"`);
      }
      warnings.push(
        `Ignored invalid URL in ALLOWED_ORIGINS: "${originStr}". Expected format: https://your-domain.onrender.com`
      );
      continue;
    }
    if (
      isStrictProd &&
      parsedUrl.protocol !== 'https:' &&
      parsedUrl.hostname !== 'localhost' &&
      parsedUrl.hostname !== '127.0.0.1'
    ) {
      throw new Error(
        `Production configuration error: ALLOWED_ORIGINS entry "${originStr}" must use https://`
      );
    }
    allowedOrigins.push(parsedUrl.origin);
  }

  if (allowedOrigins.length === 0) {
    allowedOrigins.push(...DEFAULT_DEV_ORIGINS);
  }

  // 2. SESSION_HMAC_SECRET
  const rawSessionSecret = rawEnv.SESSION_HMAC_SECRET?.trim();
  let sessionHmacSecret: string;
  let sessionHmacSource: 'env' | 'generated-ephemeral';

  if (!rawSessionSecret || isPlaceholderSecret(rawSessionSecret)) {
    if (isStrictProd) {
      throw new Error(
        'Production configuration error: SESSION_HMAC_SECRET is missing or set to a placeholder. Generate one with crypto.randomBytes(32).toString("hex").'
      );
    }
    sessionHmacSecret = generateSecureSecretHex(32);
    sessionHmacSource = 'generated-ephemeral';
    warnings.push(
      'SESSION_HMAC_SECRET was not provided in env; generated a 256-bit ephemeral secret in memory for this process.'
    );
  } else if (rawSessionSecret.length < 32) {
    if (isStrictProd) {
      throw new Error(
        'Configuration error: SESSION_HMAC_SECRET must be at least 32 characters (256 bits of hex entropy recommended).'
      );
    }
    sessionHmacSecret = generateSecureSecretHex(32);
    sessionHmacSource = 'generated-ephemeral';
    warnings.push(
      'SESSION_HMAC_SECRET was shorter than 32 characters; generated a 256-bit ephemeral secret in memory for this process.'
    );
  } else {
    sessionHmacSecret = rawSessionSecret;
    sessionHmacSource = 'env';
  }

  // 3. STUN_SERVERS
  const rawStunList = (rawEnv.STUN_SERVERS || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && (isStrictProd || !isPlaceholderSecret(s)));

  const validStunServers: string[] = [];
  for (const stunUrl of rawStunList) {
    if (!/^stuns?:[^:\s]+(:\d+)?$/i.test(stunUrl)) {
      if (isStrictProd) {
        throw new Error(
          `Invalid STUN server entry in STUN_SERVERS: "${stunUrl}". Expected format: stun:host:port`
        );
      }
      warnings.push(
        `Ignored invalid STUN_SERVERS entry "${stunUrl}" (expected stun:host:port); using default Google STUN servers.`
      );
      continue;
    }
    validStunServers.push(stunUrl);
  }
  const stunServers =
    validStunServers.length > 0 ? validStunServers : [...DEFAULT_STUN_SERVERS];

  // 4, 5, 6. TURN_SERVER_URL, TURN_SHARED_SECRET, TURN_REALM
  const rawTurnUrls = (rawEnv.TURN_SERVER_URL || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);

  const turnServerUrls: string[] = [];
  for (const url of rawTurnUrls) {
    if (isPlaceholderSecret(url)) continue;
    if (!/^turns?:[^:\s]+(:\d+)?(\?transport=(udp|tcp))?$/i.test(url)) {
      if (isStrictProd) {
        throw new Error(
          `Invalid TURN_SERVER_URL entry: "${url}". Expected format: turn:host:port?transport=udp`
        );
      }
      warnings.push(
        `Ignored invalid TURN_SERVER_URL entry "${url}" (expected turn:host:port?transport=udp); operating in STUN-only mode.`
      );
      continue;
    }
    turnServerUrls.push(url);
  }

  const rawTurnSecret = rawEnv.TURN_SHARED_SECRET?.trim();
  const hasValidTurnSecret =
    Boolean(rawTurnSecret) &&
    !isPlaceholderSecret(rawTurnSecret) &&
    rawTurnSecret!.length >= 32;

  if (
    rawTurnSecret &&
    !isPlaceholderSecret(rawTurnSecret) &&
    rawTurnSecret.length < 32
  ) {
    if (isStrictProd) {
      throw new Error(
        'Configuration error: TURN_SHARED_SECRET must be at least 32 characters when provided.'
      );
    }
    warnings.push(
      'TURN_SHARED_SECRET is shorter than 32 characters; ignoring until a 32+ character secret is provided.'
    );
  }

  const rawTurnRealm = rawEnv.TURN_REALM?.trim();
  const turnRealm =
    rawTurnRealm && !isPlaceholderSecret(rawTurnRealm)
      ? rawTurnRealm
      : 'shareflow.local';

  // If TURN_SERVER_URL is provided without TURN_SHARED_SECRET (or vice versa)
  if (turnServerUrls.length > 0 && !hasValidTurnSecret) {
    if (isStrictProd) {
      throw new Error(
        'Production configuration error: TURN_SERVER_URL is set but TURN_SHARED_SECRET is missing or a placeholder.'
      );
    }
    warnings.push(
      'TURN_SERVER_URL is set without a valid TURN_SHARED_SECRET. Falling back to STUN-only mode until TURN_SHARED_SECRET is configured.'
    );
  } else if (turnServerUrls.length === 0 && hasValidTurnSecret) {
    warnings.push(
      'TURN_SHARED_SECRET is set but TURN_SERVER_URL is empty. Operating in STUN-only mode until a Coturn URL is provided.'
    );
  }

  const turnConfigured = turnServerUrls.length > 0 && hasValidTurnSecret;
  const turnMode: 'coturn-shared-secret' | 'stun-only' = turnConfigured
    ? 'coturn-shared-secret'
    : 'stun-only';

  return {
    nodeEnv,
    port,
    appUrl: rawEnv.APP_URL?.trim() || undefined,
    allowedOrigins,
    sessionHmacSecret,
    sessionHmacSource,
    stunServers,
    turnServerUrls,
    turnSharedSecret: hasValidTurnSecret ? rawTurnSecret : undefined,
    turnRealm,
    turnConfigured,
    turnMode,
    warnings,
  };
}

/**
 * Builds WebRTC ICE server configuration (STUN + optional temporary Coturn REST HMAC-SHA1 credentials).
 * Never exposes TURN_SHARED_SECRET to the client.
 */
export function buildIceServersFromConfig(
  config: ParsedShareFlowEnv,
  peerId: string,
  ttlSeconds = 15 * 60
): IceServerConfig {
  const iceServers: IceServerConfig['iceServers'] = [
    {
      urls:
        config.stunServers.length > 0
          ? config.stunServers
          : [...DEFAULT_STUN_SERVERS],
    },
  ];

  if (
    config.turnConfigured &&
    config.turnServerUrls.length > 0 &&
    config.turnSharedSecret
  ) {
    const unixExpiry = Math.floor(Date.now() / 1000) + ttlSeconds;
    const safePeerTag =
      peerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'peer';
    const username = `${unixExpiry}:${safePeerTag}`;
    const credential = crypto
      .createHmac('sha1', config.turnSharedSecret)
      .update(username)
      .digest('base64');

    iceServers.push({
      urls: config.turnServerUrls,
      username,
      credential,
    });

    return {
      iceServers,
      turnConfigured: true,
      turnRealm: config.turnRealm,
    };
  }

  return {
    iceServers,
    turnConfigured: false,
    turnRealm: config.turnRealm,
  };
}

/**
 * Validates HTTP/WebSocket Origin headers against ALLOWED_ORIGINS, APP_URL, and same-host development rules.
 */
export function isOriginAllowedByConfig(
  origin: string | undefined,
  hostHeader: string | undefined,
  config: ParsedShareFlowEnv
): boolean {
  if (!origin) return true; // Same-origin navigation / non-CORS request
  try {
    const parsedOrigin = new URL(origin);
    if (hostHeader && parsedOrigin.host === hostHeader) {
      return true;
    }
    if (config.allowedOrigins.includes(parsedOrigin.origin)) {
      return true;
    }
    if (config.appUrl && !isPlaceholderSecret(config.appUrl)) {
      try {
        const parsedApp = new URL(config.appUrl);
        if (parsedOrigin.host === parsedApp.host) return true;
      } catch {
        // ignore invalid APP_URL placeholder
      }
    }
    if (
      config.nodeEnv !== 'production' &&
      (parsedOrigin.hostname === 'localhost' ||
        parsedOrigin.hostname === '127.0.0.1')
    ) {
      return true;
    }
    if (parsedOrigin.hostname.endsWith('.run.app')) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Produces a safe, public-facing status summary of the environment configuration
 * for /api/config/status and /api/health without ever exposing secret values.
 */
export function toSafeConfigStatusView(
  config: ParsedShareFlowEnv
): SafeConfigStatusView {
  return {
    status: 'ok',
    environment: config.nodeEnv,
    ephemeralStorageOnly: true,
    persistentDatabase: false,
    cloudFileStorage: false,
    sessionHmacConfigured: Boolean(config.sessionHmacSecret),
    sessionHmacSource: config.sessionHmacSource,
    allowedOrigins: config.allowedOrigins,
    stunServers: config.stunServers,
    turn: {
      configured: config.turnConfigured,
      mode: config.turnMode,
      serverUrls: config.turnConfigured ? config.turnServerUrls : [],
      realm: config.turnRealm,
      sharedSecretConfigured: Boolean(config.turnSharedSecret),
      ephemeralCredentialsActive: config.turnConfigured,
      credentialTtlSeconds: 900,
      notice: config.turnConfigured
        ? `Coturn shared-secret authentication enabled for realm "${config.turnRealm}". Verify UDP/TCP 3478 and relay ports are reachable on your TURN host.`
        : 'Operating in STUN-only development mode. Direct P2P WebRTC works across most home/mobile networks; configure a self-hosted Coturn server in TURN_SERVER_URL and TURN_SHARED_SECRET for strict symmetric NAT relay fallback.',
    },
    warnings: config.warnings,
    timestamp: Date.now(),
  };
}
