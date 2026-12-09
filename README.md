# ShareAnyWhere — Ephemeral Peer-to-Peer File Sharing & Encrypted Real-Time Chat

ShareAnyWhere is a browser-based temporary peer-to-peer file-sharing and end-to-end encrypted real-time chat web application with two primary modules: **SHARE** and **CHAT**.

## 1. Core Privacy & Technical Architecture

- **Zero Permanent Content Storage**: ShareAnyWhere does not use any relational or document database for files, messages, location history, user profiles, or room history. All signaling sessions exist strictly in server RAM (`EphemeralSessionStore`) and are automatically purged on disconnect, rejection, or expiry.
- **Zero Cloud File Uploads**: File bytes are sliced into `256 KB` chunks in the sender's browser and transmitted directly peer-to-peer over WebRTC DataChannels (`shareflow-files`) with `bufferedAmount` backpressure (4 MB high-water mark / 1 MB low-water mark) and incremental streaming SHA-256 verification (`StreamingSha256`) supporting up to **5 GB** total per transfer with $O(1)$ hashing memory. Socket.IO middleware (`containsBinaryPayload`) actively blocks raw binary buffers from ever traversing the signaling server.
- **Application-Layer End-to-End Encryption (E2EE)**: In addition to mandatory WebRTC DTLS transport encryption, each browser generates an ephemeral in-memory `ECDH (P-256)` key pair via the Web Crypto API and derives pairwise `AES-GCM (256-bit)` keys with each connected peer to encrypt chat messages and binary file chunks before transmission.
- **Honest Technical Limitations**: Temporary signaling metadata (WebRTC SDP offers/answers, ICE candidates, HMAC-SHA256 hashed join codes, and fuzzed ~1.2 km nearby grid coordinates) exists briefly in server memory to coordinate peer handshakes.
- **Direct WebRTC + Self-Hosted TURN Fallback**: Direct STUN-assisted peer-to-peer connections are preferred. When symmetric NATs or strict firewalls block direct UDP traffic, ShareAnyWhere issues short-lived (15-minute) `HMAC-SHA1` credentials via `/api/ice-config` for a self-hosted `coturn` relay. If no TURN relay is configured and direct P2P fails, ShareAnyWhere reports the failure transparently and never silently uploads files to cloud storage.

---

## 2. Application Routes

| Route | Module | Description |
| :--- | :--- | :--- |
| `/` | Landing | Main landing dashboard with SHARE and CHAT cards, live connection telemetry, and privacy architecture disclosure |
| `/share` | SHARE | SHARE module overview, quick file staging dropzone, and active session shortcut |
| `/share/quick` | SHARE | Quick Share: up to 5 GB selection, cryptographically random 6-digit single-use code, QR code generator, 10-minute waiting timer (never terminates active transfers), and explicit sender approval |
| `/share/create-room` | SHARE | Temporary Share Rooms: up to 5 participants, QR invitation, owner approval, member kick/leave, room close, and P2P file streaming |
| `/share/join-room` | SHARE | Join a Quick Share or Share Room via code input or live camera / image QR scanner |
| `/share/transfer` | SHARE | Live WebRTC DataChannel transfer console with progress bars, speed (`MB/s`), bidirectional cancellation, SHA-256 verification badge, and File System Access API (`showSaveFilePicker`) saving |
| `/chat` | CHAT | CHAT module overview and incoming chat request notifications |
| `/chat/nearby` | CHAT | Nearby People on Leaflet / OpenStreetMap: explicit geolocation permission & opt-in, two-stage coordinate fuzzing (~1.2 km privacy zone), 5-minute TTL countdown, Invisible Mode toggle, and instant Disconnect & Purge |
| `/chat/online` | CHAT | Temporary online presence directory with search/filter and one-click E2EE chat requests |
| `/chat/private` | CHAT | 1-on-1 E2EE Private Chat: real-time text, emoji picker, typing indicators, DataChannel delivery receipts (`sent` / `delivered`), and inline P2P file attachments |
| `/chat/create-room` | CHAT | Temporary 5-participant E2EE Group Chat rooms with QR invite, owner approval, member removal, and pairwise encrypted mesh broadcast |
| `/chat/join-room` | CHAT | Join a Group Chat room via alphanumeric room code or QR scanner |
| `/connect/[code]` | Shared | Universal deep-link join route for scanned QR URLs (`6-digit` Quick Share or alphanumeric Room codes) |
| `/settings` | System | Ephemeral alias & status note editor, local ECDH P-256 key fingerprint inspection, STUN/TURN status, and one-click session memory purge & key rotation |

---

## 3. Security & Privacy Controls

1. **Hashed One-Time Codes & Brute-Force Protection**:
   - Six-digit numeric Quick Share codes and 6-character alphanumeric room codes are hashed in memory with `HMAC-SHA256` using an ephemeral per-boot secret (`SESSION_HMAC_SECRET`).
   - Quick Share codes are invalidated immediately upon first claim (`single-use`).
   - IP/socket rate limiting and a 5-attempt brute-force lockout (3-minute lock window) protect code join endpoints.
2. **10-Minute Waiting Expiration Invariant**:
   - Unclaimed Quick Share sessions expire after 10 minutes (`QUICK_SHARE_WAIT_MS`).
   - Once a sender approves a receiver (`transferStarted = true`), the 10-minute waiting sweep is permanently bypassed for that session so active multi-gigabyte transfers are never interrupted.
3. **Server-Authoritative Identity & Strict Signaling Authorization**:
   - The server assigns each socket an authoritative `peerId` (`peer_<randomHex>`) and never trusts client-supplied sender IDs.
   - `webrtc:signal` verifies via `isAuthorizedPeers` that both peers belong to the same approved Quick Share session, the same approved Room, or an explicitly accepted 1-on-1 chat pair.
4. **XSS, CSRF, CSWSH & Content Security Policy**:
   - All user-supplied display strings (`alias`, `roomName`, `statusNote`) are stripped of HTML tags (`<`, `>`) and control characters at the Zod validation boundary (`sanitizeDisplayText`), and filenames are sanitized against path traversal (`sanitizeFileName`).
   - Leaflet popups and React views bind text strictly via DOM `.textContent` / JSX bindings (zero `innerHTML` or `dangerouslySetInnerHTML`).
   - Both `/api/ice-config` and Socket.IO's `allowRequest` handshake validate the `Origin` header against the host / `APP_URL` / `ALLOWED_ORIGINS` to prevent Cross-Site Request Forgery (CSRF) and Cross-Site WebSocket Hijacking (CSWSH).
   - Strict HTTP headers (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Cache-Control: no-store`) are enforced.
5. **Location Privacy & Invisible Mode**:
   - Users start in **Invisible Mode** by default.
   - When opting in, browser GPS coordinates are pre-truncated to 2 decimal places (`~1.1 km`) in the browser before transmission and fuzzed again on the server with session jitter (`~1.2 km` grid).
   - Nearby coordinates automatically expire after 5 minutes (`NEARBY_LOCATION_TTL_MS`) or immediately upon clicking **Invisible Mode**, disconnecting, or missing heartbeats.
6. **Desktop & Mobile Browser Compatibility**:
   - Uses `showSaveFilePicker` (File System Access API) with 1 MB chunked disk writes on supported desktop Chromium browsers, and automatically falls back to Blob object URL anchor downloads on mobile iOS Safari, Android Chrome, and Firefox.
   - Camera QR scanning uses `playsInline` and `facingMode: 'environment'` with an image file QR decode fallback (`jsQR`).

---

## 4. Environment Configuration (`.env.example`)

| Variable | Required | Description |
| :--- | :--- | :--- |
| `PORT` | Optional | HTTP & Socket.IO listening port (default: `3000`) |
| `APP_URL` | Optional | Public origin URL for self-referential QR links and origin validation |
| `ALLOWED_ORIGINS` | Optional | Comma-separated list of permitted CORS / WebSocket origins |
| `SESSION_HMAC_SECRET` | Optional | Secret seed for in-memory HMAC-SHA256 code hashing (auto-generated via `crypto.randomBytes(32)` if omitted) |
| `STUN_SERVERS` | Optional | Comma-separated STUN URLs (default: `stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302`) |
| `TURN_SERVER_URL` | Optional | Self-hosted `coturn` URL(s), e.g., `turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp` |
| `TURN_SHARED_SECRET` | Optional | Shared HMAC secret matching `static-auth-secret` in `coturn/turnserver.conf` (never exposed to clients) |
| `TURN_REALM` | Optional | TURN realm name (default: `shareflow.local`) |

---

## 5. Local Development & Automated Verification

```bash
# 1. Install dependencies
npm install

# 2. Run the 12-suite unit, WebRTC DataChannel, E2EE chat, nearby privacy, and security audit tests
npm test

# 3. Type-check the entire frontend and backend codebase
npm run lint

# 4. Build production frontend bundle
npm run build

# 5. Start full-stack server on port 3000
npm run dev
```

---

## 6. Production Deployment with Docker & Self-Hosted `coturn`

Outside `localhost`, WebRTC DataChannels, the Web Crypto API (`crypto.subtle`), and the Geolocation API require **HTTPS** and **WSS** (TLS termination via Nginx, Caddy, Cloudflare, or Cloud Run).

```bash
# Generate a strong shared secret for short-lived coturn REST credentials
export TURN_SHARED_SECRET="$(openssl rand -hex 32)"
export TURN_REALM="turn.yourdomain.com"
export APP_URL="https://shareflow.yourdomain.com"

# Build and start ShareAnyWhere web/signaling service + coturn relay
docker compose up --build -d
```

- **Health Check Endpoint**: `GET /api/health` returns JSON confirming `ephemeralStorageOnly: true`, `persistentDatabase: false`, `cloudFileStorage: false`, and live in-memory session counts.
