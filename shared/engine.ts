/**
 * Deterministic 1v1 battle engine (TypeScript reference implementation).
 *
 * This mirrors the canonical C core in core/src/battle.c. Both must produce
 * identical results for the same inputs. Integer math only, xorshift32 PRNG,
 * FNV-1a state hashes.
 *
 * PRNG consumption order (fixed, documented, part of the protocol):
 *   1. turn-order tie-break roll   - ONLY when priority and speed both tie
 *   For each action, in acting order:
 *   2. accuracy roll               - range(100)
 *   3. damage roll                 - 85 + range(16)   (only if power > 0 and hit)
 *   4. effect roll                 - range(100)       (only if effect != NONE and hit)
 */

import type {
  BattleConfig,
  BattleEvent,
  EngineCreature,
  EngineMove,
  Side,
  TurnRecord,
} from './types';
import { MAX_TURNS, MAX_BUFF_STAGE, MIN_BUFF_STAGE, STRUGGLE_MOVE_ID } from './constants';
import { Xorshift32 } from './prng';
import { fnv1a32Hex } from './fnv';
import { calculateDamage, clamp, effectiveStat, maxHp, smallHealAmount } from './formulas';

/** Built-in fallback move when the chosen move has no uses left. */
export const STRUGGLE: EngineMove = {
  move_id: STRUGGLE_MOVE_ID,
  name: 'Struggle',
  type_id: 0,
  power: 20,
  accuracy: 100,
  priority: 0,
  effect_id: 'NONE',
  effect_chance: 0,
  uses: 99,
};

interface SideState {
  creature: EngineCreature;
  hp: number;
  max_hp: number;
  attack_stage: number;
  defense_stage: number;
  uses_left: number[]; // parallel to creature.move_ids
}

export interface BattleState {
  config: BattleConfig;
  prng: Xorshift32;
  turn: number;
  a: SideState;
  b: SideState;
  ended: boolean;
  winner: Side | null; // null while running, or draw when ended
  turns: TurnRecord[];
  initial_state_hash: string;
}

function makeSideState(creature: EngineCreature, movesById: Record<string, EngineMove>): SideState {
  return {
    creature,
    hp: maxHp(creature.hp_base, creature.level),
    max_hp: maxHp(creature.hp_base, creature.level),
    attack_stage: 0,
    defense_stage: 0,
    uses_left: creature.move_ids.map((id) => movesById[id]?.uses ?? 0),
  };
}

/**
 * Deterministic state hash: FNV-1a over the pipe-joined battle variables,
 * including the PRNG state so any divergence is caught immediately.
 */
export function stateHash(state: BattleState): string {
  const s = [
    state.turn,
    state.a.hp,
    state.b.hp,
    state.a.attack_stage,
    state.a.defense_stage,
    state.b.attack_stage,
    state.b.defense_stage,
    ...state.a.uses_left,
    ...state.b.uses_left,
    state.prng.getState(),
  ].join('|');
  return fnv1a32Hex(s);
}

export function createBattle(config: BattleConfig): BattleState {
  const state: BattleState = {
    config,
    prng: new Xorshift32(config.battle_seed),
    turn: 0,
    a: makeSideState(config.creature_a, config.moves_by_id),
    b: makeSideState(config.creature_b, config.moves_by_id),
    ended: false,
    winner: null,
    turns: [],
    initial_state_hash: '',
  };
  state.initial_state_hash = stateHash(state);
  return state;
}

function sideState(state: BattleState, side: Side): SideState {
  return side === 'A' ? state.a : state.b;
}

/** Resolve the move a side will actually use for a chosen index. */
function resolveMove(state: BattleState, side: Side, moveIndex: number): { move: EngineMove; index: number } {
  const ss = sideState(state, side);
  const idx = clamp(moveIndex, 0, Math.max(0, ss.creature.move_ids.length - 1));
  const id = ss.creature.move_ids[idx];
  const move = id ? state.config.moves_by_id[id] : undefined;
  if (!move || ss.uses_left[idx] <= 0) {
    return { move: STRUGGLE, index: -1 };
  }
  return { move, index: idx };
}

/** Priority desc, then speed desc, then PRNG tie-break. */
function actingOrder(state: BattleState, moveA: EngineMove, moveB: EngineMove): Side[] {
  if (moveA.priority !== moveB.priority) {
    return moveA.priority > moveB.priority ? ['A', 'B'] : ['B', 'A'];
  }
  const speedA = state.a.creature.speed_base;
  const speedB = state.b.creature.speed_base;
  if (speedA !== speedB) {
    return speedA > speedB ? ['A', 'B'] : ['B', 'A'];
  }
  return state.prng.range(2) === 0 ? ['A', 'B'] : ['B', 'A'];
}

function applyStage(ss: SideState, stat: 'attack' | 'defense', delta: number): number {
  const key = stat === 'attack' ? 'attack_stage' : 'defense_stage';
  const before = ss[key];
  ss[key] = clamp(before + delta, MIN_BUFF_STAGE, MAX_BUFF_STAGE);
  return ss[key] - before;
}

function performAction(
  state: BattleState,
  actor: Side,
  move: EngineMove,
  moveIndex: number,
  events: BattleEvent[],
): void {
  const target: Side = actor === 'A' ? 'B' : 'A';
  const actorState = sideState(state, actor);
  const targetState = sideState(state, target);

  if (actorState.hp <= 0) return; // fainted before it could act

  if (moveIndex >= 0) actorState.uses_left[moveIndex] -= 1;
  events.push({ type: 'MOVE_USED', side: actor, move_id: move.move_id });

  // 2. accuracy roll
  const accRoll = state.prng.range(100);
  if (accRoll >= move.accuracy) {
    events.push({ type: 'MOVE_MISSED', side: actor, move_id: move.move_id });
    return;
  }

  // 3. damage
  if (move.power > 0) {
    const roll = 85 + state.prng.range(16);
    const damage = calculateDamage({
      attackerAttack: effectiveStat(actorState.creature.attack_base, actorState.attack_stage),
      attackerLevel: actorState.creature.level,
      defenderDefense: effectiveStat(targetState.creature.defense_base, targetState.defense_stage),
      movePower: move.power,
      moveTypeId: move.type_id,
      defenderTypeId: targetState.creature.type_id,
      randomRoll: roll,
    });
    targetState.hp = Math.max(0, targetState.hp - damage);
    events.push({ type: 'DAMAGE_DEALT', side: actor, target, move_id: move.move_id, amount: damage });
    if (targetState.hp <= 0) {
      events.push({ type: 'CREATURE_FAINTED', side: target });
      state.ended = true;
      state.winner = actor;
      events.push({ type: 'BATTLE_ENDED', side: actor, winner: actor });
      return;
    }
  }

  // 4. effect
  if (move.effect_id !== 'NONE') {
    const effRoll = state.prng.range(100);
    if (effRoll < move.effect_chance) {
      switch (move.effect_id) {
        case 'HEAL_SELF_SMALL': {
          const heal = Math.min(smallHealAmount(actorState.max_hp), actorState.max_hp - actorState.hp);
          actorState.hp += heal;
          events.push({ type: 'HEAL_APPLIED', side: actor, amount: heal });
          break;
        }
        case 'BUFF_ATTACK_SMALL':
          if (applyStage(actorState, 'attack', 1) !== 0)
            events.push({ type: 'BUFF_APPLIED', side: actor, stat: 'attack', stages: 1 });
          break;
        case 'BUFF_DEFENSE_SMALL':
          if (applyStage(actorState, 'defense', 1) !== 0)
            events.push({ type: 'BUFF_APPLIED', side: actor, stat: 'defense', stages: 1 });
          break;
        case 'DEBUFF_ATTACK_SMALL':
          if (applyStage(targetState, 'attack', -1) !== 0)
            events.push({ type: 'DEBUFF_APPLIED', side: actor, target, stat: 'attack', stages: -1 });
          break;
        case 'DEBUFF_DEFENSE_SMALL':
          if (applyStage(targetState, 'defense', -1) !== 0)
            events.push({ type: 'DEBUFF_APPLIED', side: actor, target, stat: 'defense', stages: -1 });
          break;
      }
    }
  }
}

/** Decide winner when MAX_TURNS is reached: higher HP fraction wins. */
function timeoutWinner(state: BattleState): Side | null {
  const fracA = Math.trunc((state.a.hp * 10000) / state.a.max_hp);
  const fracB = Math.trunc((state.b.hp * 10000) / state.b.max_hp);
  if (fracA !== fracB) return fracA > fracB ? 'A' : 'B';
  return null; // draw
}

/**
 * Advance the battle by one turn with both players' move choices
 * (indices into each creature's move_ids). Returns the turn record.
 */
export function stepTurn(state: BattleState, moveIndexA: number, moveIndexB: number): TurnRecord {
  if (state.ended) throw new Error('battle already ended');
  state.turn += 1;

  const resA = resolveMove(state, 'A', moveIndexA);
  const resB = resolveMove(state, 'B', moveIndexB);

  // 1. turn order (may consume one tie-break roll)
  const order = actingOrder(state, resA.move, resB.move);
  const events: BattleEvent[] = [];

  for (const side of order) {
    if (state.ended) break;
    const res = side === 'A' ? resA : resB;
    performAction(state, side, res.move, res.index, events);
  }

  if (!state.ended && state.turn >= MAX_TURNS) {
    state.ended = true;
    state.winner = timeoutWinner(state);
    events.push({ type: 'BATTLE_ENDED', side: state.winner ?? 'A', winner: state.winner });
  }

  const record: TurnRecord = {
    turn_number: state.turn,
    player_a_move_index: moveIndexA,
    player_b_move_index: moveIndexB,
    player_a_move_id: resA.move.move_id,
    player_b_move_id: resB.move.move_id,
    acting_order: order,
    events,
    state_hash_after_turn: stateHash(state),
  };
  state.turns.push(record);
  return record;
}

/**
 * Run a full battle from a config and a fixed list of per-turn choices.
 * Used by tests, replays and simulated validators. If choices run out
 * before the battle ends, both sides repeat their last choice (or 0).
 */
export function runBattle(
  config: BattleConfig,
  choices: Array<[number, number]>,
): BattleState {
  const state = createBattle(config);
  let i = 0;
  while (!state.ended && state.turn < MAX_TURNS) {
    const choice = choices[Math.min(i, choices.length - 1)] ?? [0, 0];
    stepTurn(state, choice[0], choice[1]);
    i++;
  }
  return state;
}

/**
 * Re-run a battle from replay data (config + recorded per-turn choices) and
 * return the final state hash. Validators compare this against the recorded
 * final hash.
 */
export function replayFinalHash(config: BattleConfig, turns: Array<{ player_a_move_index: number; player_b_move_index: number }>): string {
  const state = createBattle(config);
  for (const t of turns) {
    if (state.ended) break;
    stepTurn(state, t.player_a_move_index, t.player_b_move_index);
  }
  return stateHash(state);
}
