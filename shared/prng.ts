/**
 * Deterministic PRNG: xorshift32.
 *
 * Integer-only, trivially portable to C (see core/src/prng.c). The battle
 * engine consumes rolls in a documented, fixed order so the same seed and
 * inputs always produce the same battle.
 */

export class Xorshift32 {
  private state: number;

  constructor(seed: number) {
    // state must never be zero for xorshift
    this.state = (seed >>> 0) || 0x9e3779b9;
  }

  /** Next uint32. */
  next(): number {
    let s = this.state;
    s ^= (s << 13) >>> 0;
    s ^= s >>> 17;
    s ^= (s << 5) >>> 0;
    this.state = s >>> 0;
    return this.state;
  }

  /** Integer in [0, n). Modulo bias is acceptable for this protocol version. */
  range(n: number): number {
    return this.next() % n;
  }

  /** Current internal state (included in battle state hashes). */
  getState(): number {
    return this.state;
  }
}
