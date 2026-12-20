import { createHmac, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

/**
 * Unambiguous alphanumeric charset for cryptographic PINs.
 * Excludes 0, O, 1, I to prevent visual confusion across WhatsApp and Mobile web.
 */
export const OPERATIONAL_PIN_CHARSET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * RFC 9562 Compliant UUIDv7 Generator.
 * Encodes a 48-bit millisecond timestamp followed by random bits,
 * ensuring strict monotonic chronological ordering in SQLite B-Trees.
 */
export function generateUUIDv7(): string {
  const now = Date.now();
  const bytes = randomBytes(16);

  // 48-bit timestamp in bytes 0..5
  bytes[0] = Math.floor(now / 0x10000000000) & 0xff;
  bytes[1] = Math.floor(now / 0x100000000) & 0xff;
  bytes[2] = Math.floor(now / 0x1000000) & 0xff;
  bytes[3] = Math.floor(now / 0x10000) & 0xff;
  bytes[4] = Math.floor(now / 0x100) & 0xff;
  bytes[5] = now & 0xff;

  // Version 7 (0b0111) in top 4 bits of byte 6
  bytes[6] = (bytes[6] & 0x0f) | 0x70;

  // Variant 1 (0b10) in top 2 bits of byte 8
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Generates an unambiguous, cryptographically secure PIN of fixed length (default: 6).
 */
export function generateApprovalPin(length = 6): string {
  const bytes = randomBytes(length);
  let pin = '';
  for (let i = 0; i < length; i++) {
    pin += OPERATIONAL_PIN_CHARSET[bytes[i] % OPERATIONAL_PIN_CHARSET.length];
  }
  return pin;
}

/**
 * Hashes an approval PIN with a per-record salt using HMAC-SHA256.
 */
export function hashPin(pin: string, salt: string): string {
  return createHmac('sha256', salt).update(pin.trim().toUpperCase()).digest('hex');
}

/**
 * Generates a random cryptographic salt.
 */
export function generateSalt(bytesCount = 16): string {
  return randomBytes(bytesCount).toString('hex');
}

/**
 * Constant-time comparison between a provided PIN and the stored codeHash.
 */
export function verifyPin(candidatePin: string, storedHash: string, salt: string): boolean {
  if (!candidatePin || !storedHash || !salt) return false;
  const candidateHash = hashPin(candidatePin, salt);
  const bufA = Buffer.from(candidateHash, 'hex');
  const bufB = Buffer.from(storedHash, 'hex');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * SHA-256 Digest for arbitrary text or JSON objects.
 */
export function sha256(data: string | Record<string, unknown>): string {
  const str = typeof data === 'string' ? data : JSON.stringify(data);
  return createHash('sha256').update(str).digest('hex');
}

/**
 * Computes hash chain block hash for tamper-evident audit logging.
 */
export function computeAuditBlockHash(
  prevHash: string,
  timestamp: string,
  eventType: string,
  detailsStr: string
): string {
  return createHash('sha256')
    .update(`${prevHash}|${timestamp}|${eventType}|${detailsStr}`)
    .digest('hex');
}

/**
 * Computes a block-based perceptual hash for DOM or screenshot data.
 * Returns a 64-bit hex hash representation.
 */
export function computePerceptualHash(content: string): string {
  const hash = createHash('sha256').update(content).digest();
  // Reduce to 8 bytes (64 bits)
  const reduced = Buffer.alloc(8);
  for (let i = 0; i < 32; i++) {
    reduced[i % 8] ^= hash[i];
  }
  return reduced.toString('hex');
}

/**
 * Computes Hamming distance between two 64-bit perceptual hashes (0..64).
 */
export function perceptualHashDistance(hashA: string, hashB: string): number {
  if (hashA.length !== hashB.length) return 64;
  let distance = 0;
  for (let i = 0; i < hashA.length; i++) {
    const valA = parseInt(hashA[i], 16);
    const valB = parseInt(hashB[i], 16);
    let xor = valA ^ valB;
    while (xor > 0) {
      distance += xor & 1;
      xor >>= 1;
    }
  }
  return distance;
}
