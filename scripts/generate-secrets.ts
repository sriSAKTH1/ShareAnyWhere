/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Generates cryptographically secure 256-bit secrets using Node.js crypto.randomBytes(32)
 * for SESSION_HMAC_SECRET and TURN_SHARED_SECRET.
 * Pass --write-local to create or update .env.local for local development.
 */

import fs from 'fs';
import path from 'path';
import { generateSecureSecretHex } from '../src/server/envConfig.ts';

const sessionHmacSecret = generateSecureSecretHex(32);
const turnSharedSecret = generateSecureSecretHex(32);

if (process.argv.includes('--write-local')) {
  const envLocalPath = path.resolve(process.cwd(), '.env.local');
  const content = [
    '# Auto-generated local development environment (.env.local)',
    '# Protected by .gitignore — never commit this file to Git.',
    'ALLOWED_ORIGINS="http://localhost:3000,http://127.0.0.1:3000,https://ais-dev-3f3jsao44ierxgobjpoc5j-874928035208.asia-east1.run.app,https://ais-pre-3f3jsao44ierxgobjpoc5j-874928035208.asia-east1.run.app"',
    `SESSION_HMAC_SECRET="${sessionHmacSecret}"`,
    'STUN_SERVERS="stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302"',
    'TURN_SERVER_URL=""',
    `TURN_SHARED_SECRET="${turnSharedSecret}"`,
    'TURN_REALM="shareanywhere.local"',
    'STRICT_PROD_ENV="false"',
    'PORT="3000"',
    'APP_URL="http://localhost:3000"',
    '',
  ].join('\n');

  fs.writeFileSync(envLocalPath, content, { encoding: 'utf-8', mode: 0o600 });
  console.log('Generated cryptographically secure secrets in .env.local (STUN-only dev mode enabled).');
  console.log(`SESSION_HMAC_SECRET=${sessionHmacSecret}`);
  console.log(`TURN_SHARED_SECRET=${turnSharedSecret}`);
} else {
  console.log('# Generated with Node.js crypto.randomBytes(32).toString("hex"):');
  console.log(`SESSION_HMAC_SECRET="${sessionHmacSecret}"`);
  console.log(`TURN_SHARED_SECRET="${turnSharedSecret}"`);
}
