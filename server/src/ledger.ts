/**
 * Local hash-chain ledger simulating blockchain history.
 *
 * Append-only. Each entry commits to the previous entry's hash and its own
 * payload hash, so any tampering breaks the chain. This is a local mock -
 * a future version would replace it with a real distributed ledger.
 */

import type { Db } from './storage';
import type { LedgerEntry, LedgerEventType, LedgerStatus } from './types';
import { sha256Hex } from './crypto';
import { stableStringify } from '../../shared/stableJson';

export const GENESIS_HASH = '0'.repeat(64);

export function computeEntryHash(entry: Omit<LedgerEntry, 'entry_hash' | 'signatures' | 'payload'>): string {
  return sha256Hex(
    stableStringify({
      index: entry.index,
      timestamp: entry.timestamp,
      type: entry.type,
      payload_hash: entry.payload_hash,
      previous_hash: entry.previous_hash,
    }),
  );
}

export function appendLedgerEntry(
  db: Db,
  type: LedgerEventType,
  payload: Record<string, unknown>,
  signatures: string[] = [],
): LedgerEntry {
  const index = db.ledger.length;
  const previous_hash = index === 0 ? GENESIS_HASH : db.ledger[index - 1].entry_hash;
  const payload_hash = sha256Hex(stableStringify(payload));
  const timestamp = Date.now();
  const partial = { index, timestamp, type, payload_hash, previous_hash };
  const entry: LedgerEntry = {
    ...partial,
    entry_hash: computeEntryHash(partial),
    signatures,
    payload,
  };
  db.ledger.push(entry);
  return entry;
}

/**
 * Validate the whole chain: hashes link correctly, payload hashes match,
 * required fields exist, and referenced assets/players exist.
 */
export function validateLedger(db: Db): LedgerStatus {
  const fail = (error: string): LedgerStatus => ({
    valid: false,
    entries: db.ledger.length,
    latest_hash: db.ledger.length ? db.ledger[db.ledger.length - 1].entry_hash : GENESIS_HASH,
    error,
  });

  const playerIds = new Set(db.players.map((p) => p.player_id));
  const creatureIds = new Set(db.creatures.map((c) => c.creature_id));
  const moveIds = new Set(db.moves.map((m) => m.move_id));
  const battleIds = new Set(db.battles.map((b) => b.battle_id));

  for (let i = 0; i < db.ledger.length; i++) {
    const e = db.ledger[i];
    if (e.index !== i) return fail(`entry ${i}: bad index ${e.index}`);
    if (typeof e.timestamp !== 'number' || !e.type || !e.payload) {
      return fail(`entry ${i}: missing required fields`);
    }
    const expectedPrev = i === 0 ? GENESIS_HASH : db.ledger[i - 1].entry_hash;
    if (e.previous_hash !== expectedPrev) return fail(`entry ${i}: previous_hash mismatch`);
    if (e.payload_hash !== sha256Hex(stableStringify(e.payload))) {
      return fail(`entry ${i}: payload_hash mismatch`);
    }
    if (e.entry_hash !== computeEntryHash(e)) return fail(`entry ${i}: entry_hash mismatch`);

    // referential checks
    const p = e.payload as Record<string, unknown>;
    const refChecks: Array<[unknown, Set<string>, string]> = [
      [p.player_id, playerIds, 'player'],
      [p.owner_player_id, playerIds, 'player'],
      [p.creature_id, creatureIds, 'creature'],
      [p.move_id, moveIds, 'move'],
      [p.battle_id, battleIds, 'battle'],
    ];
    for (const [ref, set, kind] of refChecks) {
      if (typeof ref === 'string' && !set.has(ref)) {
        return fail(`entry ${i}: references missing ${kind} ${ref}`);
      }
    }
  }

  return {
    valid: true,
    entries: db.ledger.length,
    latest_hash: db.ledger.length ? db.ledger[db.ledger.length - 1].entry_hash : GENESIS_HASH,
  };
}
