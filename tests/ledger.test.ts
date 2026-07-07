import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../server/src/storage';
import { appendLedgerEntry, validateLedger, GENESIS_HASH } from '../server/src/ledger';
import type { Player } from '../shared/types';

function emptyDb(): Db {
  return { players: [], creatures: [], moves: [], battles: [], ledger: [], listings: [] };
}

function addPlayer(db: Db, id: string): Player {
  const p: Player = { player_id: id, display_name: id, public_key: 'k', credits: 0, created_at: 1 };
  db.players.push(p);
  return p;
}

test('empty ledger is valid', () => {
  const status = validateLedger(emptyDb());
  assert.equal(status.valid, true);
  assert.equal(status.entries, 0);
  assert.equal(status.latest_hash, GENESIS_HASH);
});

test('appended entries chain correctly and validate', () => {
  const db = emptyDb();
  const p = addPlayer(db, 'PLR-1111-1111-1116');
  appendLedgerEntry(db, 'GENESIS', { note: 'test' });
  appendLedgerEntry(db, 'PLAYER_CREATED', { player_id: p.player_id, display_name: p.display_name });
  appendLedgerEntry(db, 'CONTRIBUTION_RECORDED', { player_id: p.player_id, task: 'x', reward: 5, balance: 5 });

  assert.equal(db.ledger[0].previous_hash, GENESIS_HASH);
  assert.equal(db.ledger[1].previous_hash, db.ledger[0].entry_hash);
  assert.equal(db.ledger[2].previous_hash, db.ledger[1].entry_hash);

  const status = validateLedger(db);
  assert.equal(status.valid, true, status.error);
  assert.equal(status.entries, 3);
  assert.equal(status.latest_hash, db.ledger[2].entry_hash);
});

test('tampering with a payload is detected', () => {
  const db = emptyDb();
  const p = addPlayer(db, 'PLR-1111-1111-1116');
  appendLedgerEntry(db, 'PLAYER_CREATED', { player_id: p.player_id, display_name: 'honest' });
  db.ledger[0].payload.display_name = 'tampered';
  const status = validateLedger(db);
  assert.equal(status.valid, false);
  assert.match(status.error ?? '', /payload_hash mismatch/);
});

test('breaking the chain is detected', () => {
  const db = emptyDb();
  appendLedgerEntry(db, 'GENESIS', { note: 'a' });
  appendLedgerEntry(db, 'GENESIS', { note: 'b' });
  db.ledger[1].previous_hash = 'f'.repeat(64);
  const status = validateLedger(db);
  assert.equal(status.valid, false);
  assert.match(status.error ?? '', /previous_hash mismatch/);
});

test('rewriting an entry hash is detected', () => {
  const db = emptyDb();
  appendLedgerEntry(db, 'GENESIS', { note: 'a' });
  db.ledger[0].entry_hash = 'f'.repeat(64);
  const status = validateLedger(db);
  assert.equal(status.valid, false);
});

test('entries referencing missing players are detected', () => {
  const db = emptyDb();
  appendLedgerEntry(db, 'PLAYER_CREATED', { player_id: 'PLR-9999-9999-9999', display_name: 'ghost' });
  const status = validateLedger(db);
  assert.equal(status.valid, false);
  assert.match(status.error ?? '', /missing player/);
});
