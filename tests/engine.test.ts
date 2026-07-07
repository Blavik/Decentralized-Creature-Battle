import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleConfig, EngineCreature, EngineMove } from '../shared/types';
import { calculateDamage, effectiveStat, stageRatio } from '../shared/formulas';
import { createBattle, stepTurn, runBattle, replayFinalHash, stateHash } from '../shared/engine';
import { MAX_TURNS } from '../shared/constants';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const tackle: EngineMove = { move_id: 'MOV-0000-0000-0018', name: 'Tackle', type_id: 0, power: 40, accuracy: 100, priority: 0, effect_id: 'NONE', effect_chance: 0, uses: 35 };
const emberShot: EngineMove = { move_id: 'MOV-0000-0000-0026', name: 'Ember Shot', type_id: 1, power: 50, accuracy: 95, priority: 0, effect_id: 'NONE', effect_chance: 0, uses: 25 };
const aquaJet: EngineMove = { move_id: 'MOV-0000-0000-0034', name: 'Aqua Jet', type_id: 2, power: 40, accuracy: 100, priority: 1, effect_id: 'NONE', effect_chance: 0, uses: 20 };
const harden: EngineMove = { move_id: 'MOV-0000-0000-0042', name: 'Harden', type_id: 0, power: 0, accuracy: 100, priority: 0, effect_id: 'BUFF_DEFENSE_SMALL', effect_chance: 100, uses: 20 };

const movesById: Record<string, EngineMove> = Object.fromEntries(
  [tackle, emberShot, aquaJet, harden].map((m) => [m.move_id, m]),
);

const flareCub: EngineCreature = {
  creature_id: 'CRT-0000-0000-0018',
  owner_player_id: 'PLR-0000-0000-0018',
  species_name: 'Flarecub',
  nickname: 'Cinder',
  sprite_ref: 'sprite:flarecub:1',
  level: 12,
  hp_base: 90,
  attack_base: 80,
  defense_base: 60,
  speed_base: 70,
  type_id: 1,
  move_ids: [emberShot.move_id, tackle.move_id, harden.move_id],
};

const tidePup: EngineCreature = {
  creature_id: 'CRT-0000-0000-0026',
  owner_player_id: 'PLR-0000-0000-0026',
  species_name: 'Tidepup',
  nickname: 'Splash',
  sprite_ref: 'sprite:tidepup:1',
  level: 12,
  hp_base: 100,
  attack_base: 70,
  defense_base: 70,
  speed_base: 60,
  type_id: 2,
  move_ids: [aquaJet.move_id, tackle.move_id],
};

const config: BattleConfig = {
  ruleset_version: 1,
  battle_seed: 12345,
  creature_a: flareCub,
  creature_b: tidePup,
  moves_by_id: movesById,
};

const FIXED_CHOICES: Array<[number, number]> = [
  [0, 0], [0, 1], [2, 0], [1, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0],
];

/**
 * Golden determinism value. If this changes, the battle protocol changed and
 * ruleset_version must be bumped. (Computed once from the reference engine.)
 */
const EXPECTED_FINAL_HASH = '20d39bfd';

// ---------------------------------------------------------------------------
// Damage formula
// ---------------------------------------------------------------------------

test('damage formula: known integer values', () => {
  // base = 100*80/50 = 160; level = 160*(50+50)/50 = 320
  // ember vs flora (3/2) -> 480; roll 100 -> 480
  assert.equal(
    calculateDamage({ attackerAttack: 100, attackerLevel: 50, defenderDefense: 50, movePower: 80, moveTypeId: 1, defenderTypeId: 3, randomRoll: 100 }),
    480,
  );
  // roll 85 -> 480*85/100 = 408
  assert.equal(
    calculateDamage({ attackerAttack: 100, attackerLevel: 50, defenderDefense: 50, movePower: 80, moveTypeId: 1, defenderTypeId: 3, randomRoll: 85 }),
    408,
  );
  // ember vs aqua (1/2) -> 320/2 = 160
  assert.equal(
    calculateDamage({ attackerAttack: 100, attackerLevel: 50, defenderDefense: 50, movePower: 80, moveTypeId: 1, defenderTypeId: 2, randomRoll: 100 }),
    160,
  );
  // zero-power move deals no damage
  assert.equal(
    calculateDamage({ attackerAttack: 100, attackerLevel: 50, defenderDefense: 50, movePower: 0, moveTypeId: 0, defenderTypeId: 0, randomRoll: 100 }),
    0,
  );
  // damage floor is 1 for connecting damaging moves
  assert.equal(
    calculateDamage({ attackerAttack: 1, attackerLevel: 1, defenderDefense: 255, movePower: 1, moveTypeId: 0, defenderTypeId: 0, randomRoll: 85 }),
    1,
  );
});

test('stage ratios are integer and symmetric', () => {
  assert.deepEqual(stageRatio(0), [4, 4]);
  assert.deepEqual(stageRatio(2), [6, 4]);
  assert.deepEqual(stageRatio(-2), [4, 6]);
  assert.equal(effectiveStat(100, 1), 125);
  assert.equal(effectiveStat(100, -1), 80);
  assert.equal(effectiveStat(1, -3), 1); // never below 1
});

// ---------------------------------------------------------------------------
// Turn order
// ---------------------------------------------------------------------------

test('higher priority acts first regardless of speed', () => {
  const state = createBattle(config);
  // B picks Aqua Jet (priority 1), A picks Ember Shot (priority 0).
  // A is faster (70 vs 60) but B must act first.
  const turn = stepTurn(state, 0, 0);
  assert.deepEqual(turn.acting_order, ['B', 'A']);
});

test('equal priority: faster creature acts first', () => {
  const state = createBattle(config);
  // A: Ember Shot (prio 0), B: Tackle (prio 0). A speed 70 > B speed 60.
  const turn = stepTurn(state, 0, 1);
  assert.deepEqual(turn.acting_order, ['A', 'B']);
});

test('full tie uses the deterministic PRNG tie-break', () => {
  const slowTwin = { ...tidePup, speed_base: 70 }; // same speed as A
  const cfg: BattleConfig = { ...config, creature_b: slowTwin };
  const order1 = stepTurn(createBattle(cfg), 1, 1).acting_order; // both Tackle
  const order2 = stepTurn(createBattle(cfg), 1, 1).acting_order;
  assert.deepEqual(order1, order2); // same seed -> same tie-break
});

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------

test('same inputs always produce the same battle and final hash', () => {
  const run1 = runBattle(config, FIXED_CHOICES);
  const run2 = runBattle(config, FIXED_CHOICES);
  assert.equal(stateHash(run1), stateHash(run2));
  assert.deepEqual(run1.turns, run2.turns);
  assert.equal(stateHash(run1), EXPECTED_FINAL_HASH);
});

test('per-turn state hashes match between runs', () => {
  const run1 = runBattle(config, FIXED_CHOICES);
  const run2 = runBattle(config, FIXED_CHOICES);
  assert.deepEqual(
    run1.turns.map((t) => t.state_hash_after_turn),
    run2.turns.map((t) => t.state_hash_after_turn),
  );
});

test('a different seed produces a different battle', () => {
  const run1 = runBattle(config, FIXED_CHOICES);
  const run2 = runBattle({ ...config, battle_seed: 99999 }, FIXED_CHOICES);
  assert.notEqual(stateHash(run1), stateHash(run2));
});

test('replayFinalHash reproduces a recorded battle (validator path)', () => {
  const run = runBattle(config, FIXED_CHOICES);
  const recordedChoices = run.turns.map((t) => ({
    player_a_move_index: t.player_a_move_index,
    player_b_move_index: t.player_b_move_index,
  }));
  assert.equal(replayFinalHash(config, recordedChoices), stateHash(run));
});

test('battle ends with a winner and BATTLE_ENDED event', () => {
  const run = runBattle(config, FIXED_CHOICES);
  assert.equal(run.ended, true);
  const lastTurn = run.turns[run.turns.length - 1];
  const endEvent = lastTurn.events.find((e) => e.type === 'BATTLE_ENDED');
  assert.ok(endEvent);
  assert.ok(run.winner === 'A' || run.winner === 'B' || run.winner === null);
});

test('battle never exceeds MAX_TURNS', () => {
  // Two ultra-defensive creatures that only Harden forever.
  const wallA: EngineCreature = { ...flareCub, move_ids: [harden.move_id], attack_base: 1, defense_base: 255 };
  const wallB: EngineCreature = { ...tidePup, move_ids: [harden.move_id], attack_base: 1, defense_base: 255 };
  const cfg: BattleConfig = { ...config, creature_a: wallA, creature_b: wallB };
  const run = runBattle(cfg, [[0, 0]]);
  assert.ok(run.turns.length <= MAX_TURNS);
  assert.equal(run.ended, true);
});

test('running out of uses falls back to Struggle', () => {
  // Harden has 20 uses; after they are gone the engine substitutes Struggle.
  const wallA: EngineCreature = { ...flareCub, move_ids: [harden.move_id], hp_base: 255 };
  const wallB: EngineCreature = { ...tidePup, move_ids: [harden.move_id], hp_base: 255 };
  const cfg: BattleConfig = { ...config, creature_a: wallA, creature_b: wallB };
  const run = runBattle(cfg, [[0, 0]]);
  const struggleTurn = run.turns.find((t) => t.player_a_move_id === 'MOV-STRUGGLE');
  assert.ok(struggleTurn, 'expected Struggle to appear after uses ran out');
});
