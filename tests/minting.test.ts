import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../server/src/storage';
import {
  buildCreature,
  buildMove,
  validateCreatureMint,
  validateMoveMint,
  verifyObjectHash,
  type CreatureMintInput,
  type MoveMintInput,
} from '../server/src/minting';
import type { Player } from '../shared/types';
import { validateFormattedId } from '../shared/luhn';

function dbWithPlayerAndMove(): { db: Db; player: Player; moveId: string } {
  const player: Player = {
    player_id: 'PLR-1111-1111-1116',
    display_name: 'Tester',
    public_key: 'k',
    credits: 100,
    created_at: 1,
  };
  const db: Db = { players: [player], creatures: [], moves: [], battles: [], ledger: [], listings: [] };
  const move = buildMove(db, player.player_id, validMoveInput(), 'sig');
  db.moves.push(move);
  return { db, player, moveId: move.move_id };
}

function validMoveInput(): MoveMintInput {
  return {
    name: 'Test Strike',
    type_id: 1,
    power: 60,
    accuracy: 90,
    priority: 0,
    effect_id: 'NONE',
    effect_chance: 0,
    uses: 20,
    animation_ref: 'slash',
  };
}

function validCreatureInput(moveId: string): CreatureMintInput {
  return {
    species_name: 'Testmon',
    nickname: 'Testy',
    type_id: 1,
    hp_base: 90,
    attack_base: 70,
    defense_base: 70,
    speed_base: 70,
    move_ids: [moveId],
    sprite_ref: '',
  };
}

// ---------------------------------------------------------------------------
// Creature minting
// ---------------------------------------------------------------------------

test('valid creature mint passes and produces a valid object', () => {
  const { db, player, moveId } = dbWithPlayerAndMove();
  const input = validCreatureInput(moveId);
  assert.deepEqual(validateCreatureMint(db, player.player_id, input), []);
  const creature = buildCreature(db, player.player_id, input, 'sig');
  assert.equal(validateFormattedId(creature.creature_id, 'CRT'), true);
  assert.equal(verifyObjectHash(creature), true);
  assert.equal(creature.level, 1);
});

test('tampering with a minted creature breaks its data hash', () => {
  const { db, player, moveId } = dbWithPlayerAndMove();
  const creature = buildCreature(db, player.player_id, validCreatureInput(moveId), 'sig');
  creature.attack_base = 255;
  assert.equal(verifyObjectHash(creature), false);
});

test('stat budget over 300 is rejected', () => {
  const { db, player, moveId } = dbWithPlayerAndMove();
  const input = { ...validCreatureInput(moveId), hp_base: 100, attack_base: 100, defense_base: 100, speed_base: 100 };
  const errors = validateCreatureMint(db, player.player_id, input);
  assert.ok(errors.some((e) => e.includes('budget')));
});

test('hp below 10 is rejected', () => {
  const { db, player, moveId } = dbWithPlayerAndMove();
  const errors = validateCreatureMint(db, player.player_id, { ...validCreatureInput(moveId), hp_base: 5 });
  assert.ok(errors.some((e) => e.includes('hp_base')));
});

test('more than 4 moves is rejected', () => {
  const { db, player } = dbWithPlayerAndMove();
  const moves = Array.from({ length: 5 }, () => {
    const m = buildMove(db, player.player_id, validMoveInput(), 'sig');
    db.moves.push(m);
    return m.move_id;
  });
  const errors = validateCreatureMint(db, player.player_id, { ...validCreatureInput(moves[0]), move_ids: moves });
  assert.ok(errors.some((e) => e.includes('max 4 moves')));
});

test('nonexistent or malformed move ids are rejected', () => {
  const { db, player } = dbWithPlayerAndMove();
  const missing = validateCreatureMint(db, player.player_id, {
    ...validCreatureInput('MOV-1111-1111-1113'), // Luhn-valid but not minted
  });
  assert.ok(missing.some((e) => e.includes('does not exist')));
  const badLuhn = validateCreatureMint(db, player.player_id, {
    ...validCreatureInput('MOV-1111-1111-1111'),
  });
  assert.ok(badLuhn.some((e) => e.includes('Luhn')));
});

test('unknown owner is rejected', () => {
  const { db, moveId } = dbWithPlayerAndMove();
  const errors = validateCreatureMint(db, 'PLR-9999-9999-9999', validCreatureInput(moveId));
  assert.ok(errors.some((e) => e.includes('owner')));
});

// ---------------------------------------------------------------------------
// Move minting
// ---------------------------------------------------------------------------

test('valid move mint passes and produces a valid object', () => {
  const { db, player } = dbWithPlayerAndMove();
  assert.deepEqual(validateMoveMint(db, player.player_id, validMoveInput()), []);
  const move = buildMove(db, player.player_id, validMoveInput(), 'sig');
  assert.equal(validateFormattedId(move.move_id, 'MOV'), true);
  assert.equal(verifyObjectHash(move), true);
});

test('move stat ranges are enforced', () => {
  const { db, player } = dbWithPlayerAndMove();
  assert.ok(validateMoveMint(db, player.player_id, { ...validMoveInput(), power: 300 }).length > 0);
  assert.ok(validateMoveMint(db, player.player_id, { ...validMoveInput(), accuracy: 101 }).length > 0);
  assert.ok(validateMoveMint(db, player.player_id, { ...validMoveInput(), priority: 6 }).length > 0);
  assert.ok(validateMoveMint(db, player.player_id, { ...validMoveInput(), uses: 0 }).length > 0);
  assert.ok(validateMoveMint(db, player.player_id, { ...validMoveInput(), power: 12.5 }).length > 0);
});

test('useless move (no power, no effect) is rejected', () => {
  const { db, player } = dbWithPlayerAndMove();
  const errors = validateMoveMint(db, player.player_id, { ...validMoveInput(), power: 0, effect_id: 'NONE' });
  assert.ok(errors.some((e) => e.includes('power > 0 or an effect')));
});

test('invalid effect id is rejected', () => {
  const { db, player } = dbWithPlayerAndMove();
  const errors = validateMoveMint(db, player.player_id, {
    ...validMoveInput(),
    effect_id: 'EXECUTE_ARBITRARY_CODE' as never,
  });
  assert.ok(errors.some((e) => e.includes('effect_id')));
});
