
/*
 * SOLVANTA LOGISTICS — ADMINISTRATOR TWO-FACTOR AUTHENTICATION
 *
 * Features:
 * - AES-256-GCM encryption for authenticator secrets
 * - RFC 6238 TOTP authentication
 * - Google Authenticator compatibility
 * - Microsoft Authenticator compatibility
 * - Single-use recovery codes
 * - SHA-256 hashing for recovery codes
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const TOTP_PERIOD = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW = 1;

// ============================================
// BASE64 UTILITIES
// ============================================

function toBase64(bytes) {
  let binary = '';

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

// ============================================
// BASE32 ENCODING
// ============================================

export function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;

    while (bits >= 5) {
      output += BASE32_ALPHABET[
        (value >>> (bits - 5)) & 31
      ];

      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[
      (value << (5 - bits)) & 31
    ];
  }

  return output;
}

export function base32Decode(input) {
  const secret = String(input || '')
    .toUpperCase()
    .replace(/[\s=-]/g, '');

  let bits = 0;
  let value = 0;

  const output = [];

  for (const character of secret) {
    const index = BASE32_ALPHABET.indexOf(character);

    if (index === -1) {
      throw new Error('Invalid Base32 authenticator secret.');
    }

    value = (value << 5) | index;
    bits += 5;

    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  return new Uint8Array(output);
}

// ============================================
// RANDOM AUTHENTICATOR SECRET
// ============================================

export function generateTotpSecret() {
  const random = crypto.getRandomValues(
    new Uint8Array(20)
  );

  return base32Encode(random);
}

// ============================================
// AES-256-GCM ENCRYPTION KEY
// ============================================

async function getEncryptionKey(env) {
  const encoded = env.ADMIN_2FA_ENCRYPTION_KEY;

  if (!encoded) {
    throw new Error('2FA encryption key is not configured.');
  }

  const rawKey = fromBase64(encoded);

  if (rawKey.length !== 32) {
    throw new Error('Invalid 2FA encryption key length.');
  }

  return crypto.subtle.importKey(
    'raw',
    rawKey,
    {
      name: 'AES-GCM'
    },
    false,
    ['encrypt', 'decrypt']
  );
}

// ============================================
// ENCRYPT AUTHENTICATOR SECRET
// ============================================

export async function encryptTotpSecret(secret, env) {
  const key = await getEncryptionKey(env);

  const iv = crypto.getRandomValues(
    new Uint8Array(12)
  );

  const plaintext = new TextEncoder().encode(secret);

  const encrypted = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv
    },
    key,
    plaintext
  );

  return {
    ciphertext: toBase64(
      new Uint8Array(encrypted)
    ),
    iv: toBase64(iv)
  };
}

// ============================================
// DECRYPT AUTHENTICATOR SECRET
// ============================================

export async function decryptTotpSecret(
  ciphertext,
  iv,
  env
) {
  const key = await getEncryptionKey(env);

  const encrypted = fromBase64(ciphertext);
  const initializationVector = fromBase64(iv);

  if (initializationVector.length !== 12) {
    throw new Error('Invalid encryption IV.');
  }

  const decrypted = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: initializationVector
    },
    key,
    encrypted
  );

  return new TextDecoder().decode(decrypted);
}

// ============================================
// TOTP CODE GENERATION
// RFC 6238 / HMAC-SHA1
// ============================================

async function generateTotp(secret, timeStep) {
  const keyBytes = base32Decode(secret);

  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    {
      name: 'HMAC',
      hash: 'SHA-1'
    },
    false,
    ['sign']
  );

  const counter = new ArrayBuffer(8);
  const view = new DataView(counter);

  view.setBigUint64(
    0,
    BigInt(timeStep),
    false
  );

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      'HMAC',
      key,
      counter
    )
  );

  const offset = signature[signature.length - 1] & 15;

  const binary =
    ((signature[offset] & 127) << 24) |
    ((signature[offset + 1] & 255) << 16) |
    ((signature[offset + 2] & 255) << 8) |
    (signature[offset + 3] & 255);

  const otp = binary % (10 ** TOTP_DIGITS);

  return String(otp).padStart(TOTP_DIGITS, '0');
}

// ============================================
// CONSTANT-TIME STRING COMPARISON
// ============================================

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }

  let difference = a.length ^ b.length;

  const length = Math.max(a.length, b.length);

  for (let i = 0; i < length; i++) {
    difference |=
      (a.charCodeAt(i) || 0) ^
      (b.charCodeAt(i) || 0);
  }

  return difference === 0;
}

// ============================================
// VERIFY AUTHENTICATOR CODE
//
// Returns the matched time step or null.
// The calling endpoint MUST prevent replay
// by atomically updating last_used_step.
// ============================================

export async function verifyTotp(secret, submittedCode) {
  const code = String(submittedCode || '').trim();

  if (!/^\d{6}$/.test(code)) {
    return null;
  }

  const currentStep = Math.floor(
    Date.now() / 1000 / TOTP_PERIOD
  );

  for (
    let offset = -TOTP_WINDOW;
    offset <= TOTP_WINDOW;
    offset++
  ) {
    const step = currentStep + offset;

    if (step < 0) continue;

    const expected = await generateTotp(
      secret,
      step
    );

    if (constantTimeEqual(expected, code)) {
      return step;
    }
  }

  return null;
}

// ============================================
// AUTHENTICATOR QR-CODE URI
// ============================================

export function createTotpUri(secret, email) {
  const issuer = 'Solvanta Logistics';

  const account = String(email || '').trim();

  const label = `${issuer}:${account}`;

  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD)
  });

  return (
    `otpauth://totp/${encodeURIComponent(label)}?` +
    params.toString()
  );
}

// ============================================
// RECOVERY CODE GENERATION
// ============================================

export function generateRecoveryCodes(count = 10) {
  const total = Math.min(
    Math.max(Number(count) || 10, 1),
    20
  );

  const codes = [];

  for (let i = 0; i < total; i++) {
    const random = crypto.getRandomValues(
      new Uint8Array(12)
    );

    const hex = Array.from(random)
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();

    codes.push(
      `${hex.slice(0, 8)}-${hex.slice(8, 16)}-${hex.slice(16, 24)}`
    );
  }

  return codes;
}

// ============================================
// HASH RECOVERY CODE
// ============================================

export async function hashRecoveryCode(code) {
  const normalized = String(code || '')
    .replace(/-/g, '')
    .trim()
    .toUpperCase();

  if (!/^[A-F0-9]{24}$/.test(normalized)) {
    throw new Error('Invalid recovery code format.');
  }

  const data = new TextEncoder().encode(normalized);

  const digest = await crypto.subtle.digest(
    'SHA-256',
    data
  );

  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}
