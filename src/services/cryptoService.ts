/**
 * End-to-End Cryptography Service (Web Crypto API + Streaming SHA-256)
 * - Ephemeral ECDH (P-256) key pair generated in browser memory only.
 * - Derives AES-GCM (256-bit) shared secret with each connected peer.
 * - Encrypts/decrypts chat messages and binary file chunks.
 * - Computes streaming SHA-256 file integrity digests up to 5 GB with constant O(1) memory.
 */

export interface EphemeralIdentityKeys {
  keyPair: CryptoKeyPair;
  publicKeyJwk: JsonWebKey;
  fingerprint: string;
}

export function bufferToHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function generateEphemeralIdentityKeys(): Promise<EphemeralIdentityKeys> {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    {
      name: 'ECDH',
      namedCurve: 'P-256',
    },
    false,
    ['deriveKey', 'deriveBits']
  );

  const publicKeyJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const rawPub = new TextEncoder().encode(`${publicKeyJwk.x}.${publicKeyJwk.y}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', rawPub);
  const hex = bufferToHex(digest).toUpperCase();
  const fingerprint = `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;

  return {
    keyPair,
    publicKeyJwk,
    fingerprint,
  };
}

export async function derivePeerAesGcmKey(
  localPrivateKey: CryptoKey,
  remotePublicKeyJwk: Record<string, unknown>
): Promise<CryptoKey> {
  const remotePublicKey = await globalThis.crypto.subtle.importKey(
    'jwk',
    remotePublicKeyJwk as JsonWebKey,
    {
      name: 'ECDH',
      namedCurve: 'P-256',
    },
    false,
    []
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'ECDH',
      public: remotePublicKey,
    },
    localPrivateKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptTextPayload(
  aesKey: CryptoKey,
  plaintext: string
): Promise<{ iv: string; ciphertext: string }> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const encrypted = await globalThis.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
    },
    aesKey,
    encoded
  );
  return {
    iv: arrayBufferToBase64(iv.buffer),
    ciphertext: arrayBufferToBase64(encrypted),
  };
}

export async function decryptTextPayload(
  aesKey: CryptoKey,
  ivBase64: string,
  ciphertextBase64: string
): Promise<string> {
  const iv = new Uint8Array(base64ToArrayBuffer(ivBase64));
  const ciphertext = base64ToArrayBuffer(ciphertextBase64);
  const decrypted = await globalThis.crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv,
    },
    aesKey,
    ciphertext
  );
  return new TextDecoder().decode(decrypted);
}

/**
 * Encrypts a binary chunk with a 12-byte random IV prefixed to the AES-GCM ciphertext.
 */
export async function encryptBinaryChunk(
  aesKey: CryptoKey | undefined,
  chunk: ArrayBuffer
): Promise<ArrayBuffer> {
  if (!aesKey) return chunk;
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    chunk
  );
  const combined = new Uint8Array(12 + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), 12);
  return combined.buffer;
}

export async function decryptBinaryChunk(
  aesKey: CryptoKey | undefined,
  combinedBuffer: ArrayBuffer
): Promise<ArrayBuffer> {
  if (!aesKey) return combinedBuffer;
  const view = new Uint8Array(combinedBuffer);
  const iv = view.slice(0, 12);
  const ciphertext = view.slice(12);
  return globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    ciphertext
  );
}

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
  return bufferToHex(digest);
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Streaming Incremental FIPS 180-4 SHA-256 hasher.
 * Enables chunk-by-chunk integrity verification for multi-gigabyte transfers (up to 5 GB)
 * without allocating a single contiguous ArrayBuffer in browser memory.
 */
export class StreamingSha256 {
  private h0 = 0x6a09e667;
  private h1 = 0xbb67ae85;
  private h2 = 0x3c6ef372;
  private h3 = 0xa54ff53a;
  private h4 = 0x510e527f;
  private h5 = 0x9b05688c;
  private h6 = 0x1f83d9ab;
  private h7 = 0x5be0cd19;

  private buffer = new Uint8Array(64);
  private bufferLength = 0;
  private bytesProcessed = 0;
  private w = new Uint32Array(64);

  public update(chunk: ArrayBuffer | Uint8Array): void {
    const input = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    let offset = 0;
    let remaining = input.byteLength;
    this.bytesProcessed += remaining;

    if (this.bufferLength > 0) {
      const toCopy = Math.min(64 - this.bufferLength, remaining);
      this.buffer.set(input.subarray(0, toCopy), this.bufferLength);
      this.bufferLength += toCopy;
      offset += toCopy;
      remaining -= toCopy;

      if (this.bufferLength === 64) {
        this.processBlock(this.buffer, 0);
        this.bufferLength = 0;
      }
    }

    while (remaining >= 64) {
      this.processBlock(input, offset);
      offset += 64;
      remaining -= 64;
    }

    if (remaining > 0) {
      this.buffer.set(input.subarray(offset, offset + remaining), 0);
      this.bufferLength = remaining;
    }
  }

  public digestHex(): string {
    const padBlock = new Uint8Array(128);
    padBlock.set(this.buffer.subarray(0, this.bufferLength), 0);
    padBlock[this.bufferLength] = 0x80;

    const totalBlocks = this.bufferLength >= 56 ? 2 : 1;
    const totalBits = this.bytesProcessed * 8;
    const highBits = Math.floor(totalBits / 0x100000000);
    const lowBits = totalBits >>> 0;

    const bitLenOffset = totalBlocks * 64 - 8;
    const dv = new DataView(padBlock.buffer);
    dv.setUint32(bitLenOffset, highBits, false);
    dv.setUint32(bitLenOffset + 4, lowBits, false);

    this.processBlock(padBlock, 0);
    if (totalBlocks === 2) {
      this.processBlock(padBlock, 64);
    }

    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    outView.setUint32(0, this.h0 >>> 0, false);
    outView.setUint32(4, this.h1 >>> 0, false);
    outView.setUint32(8, this.h2 >>> 0, false);
    outView.setUint32(12, this.h3 >>> 0, false);
    outView.setUint32(16, this.h4 >>> 0, false);
    outView.setUint32(20, this.h5 >>> 0, false);
    outView.setUint32(24, this.h6 >>> 0, false);
    outView.setUint32(28, this.h7 >>> 0, false);

    return bufferToHex(out);
  }

  private processBlock(block: Uint8Array, offset: number): void {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] =
        ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
    }

    for (let i = 16; i < 64; i++) {
      const v15 = w[i - 15];
      const s0 = (((v15 >>> 7) | (v15 << 25)) ^ ((v15 >>> 18) | (v15 << 14)) ^ (v15 >>> 3)) >>> 0;
      const v2 = w[i - 2];
      const s1 = (((v2 >>> 17) | (v2 << 15)) ^ ((v2 >>> 19) | (v2 << 13)) ^ (v2 >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = this.h0;
    let b = this.h1;
    let c = this.h2;
    let d = this.h3;
    let e = this.h4;
    let f = this.h5;
    let g = this.h6;
    let h = this.h7;

    for (let i = 0; i < 64; i++) {
      const S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    this.h0 = (this.h0 + a) >>> 0;
    this.h1 = (this.h1 + b) >>> 0;
    this.h2 = (this.h2 + c) >>> 0;
    this.h3 = (this.h3 + d) >>> 0;
    this.h4 = (this.h4 + e) >>> 0;
    this.h5 = (this.h5 + f) >>> 0;
    this.h6 = (this.h6 + g) >>> 0;
    this.h7 = (this.h7 + h) >>> 0;
  }
}
