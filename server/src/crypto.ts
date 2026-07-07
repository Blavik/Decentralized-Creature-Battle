/**
 * Server-side crypto helpers.
 *
 * - SHA-256 for object hashes, ledger payload/entry hashes, replay hashes.
 * - ECDSA P-256 (WebCrypto-compatible) signature verification. Clients sign
 *   the stable-JSON serialization of request payloads with keys generated in
 *   the browser via WebCrypto.
 *
 * PROTOTYPE ONLY: keys live in browser localStorage as extractable JWKs.
 * This is not production wallet security.
 */

import { createHash, webcrypto, randomInt } from 'node:crypto';

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

const b64ToBytes = (b64: string) => Uint8Array.from(Buffer.from(b64, 'base64'));

/**
 * Verify an ECDSA P-256 / SHA-256 signature (raw r||s format, as produced by
 * browser WebCrypto subtle.sign) over a UTF-8 message.
 */
export async function verifySignature(
  publicKeySpkiB64: string,
  message: string,
  signatureB64: string,
): Promise<boolean> {
  try {
    const key = await webcrypto.subtle.importKey(
      'spki',
      b64ToBytes(publicKeySpkiB64),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    return await webcrypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      b64ToBytes(signatureB64),
      new TextEncoder().encode(message),
    );
  } catch {
    return false;
  }
}

/** Random 11-digit body for Luhn-checked IDs. */
export function randomIdBody(): string {
  let s = '';
  for (let i = 0; i < 11; i++) s += String(randomInt(0, 10));
  return s;
}

/** Random uint32 battle seed. */
export function randomSeed(): number {
  return randomInt(1, 0xffffffff);
}
