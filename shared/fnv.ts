/**
 * FNV-1a 32-bit hash.
 *
 * NOT cryptographic. Used for deterministic battle state hashes because it
 * is trivially portable across TypeScript (browser + Node) and the C core
 * with identical results. Tamper-evident hashing of ledger entries and
 * minted objects uses SHA-256 on the server instead (see server/src/crypto.ts).
 */

export function fnv1a32(str: string): number {
  let hash = 0x811c9dc5; // 2166136261
  for (let i = 0; i < str.length; i++) {
    // charCodeAt can exceed 255 for non-ASCII; fold to bytes deterministically
    const c = str.charCodeAt(i);
    hash ^= c & 0xff;
    hash = Math.imul(hash, 0x01000193); // 16777619
    if (c > 0xff) {
      hash ^= (c >>> 8) & 0xff;
      hash = Math.imul(hash, 0x01000193);
    }
  }
  return hash >>> 0;
}

export function fnv1a32Hex(str: string): string {
  return fnv1a32(str).toString(16).padStart(8, '0');
}
