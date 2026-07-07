/**
 * Integer-only battle math. No floating point anywhere.
 * All divisions are floor divisions via Math.trunc on non-negative ints.
 */

import { TYPE_CHART, MAX_BUFF_STAGE, MIN_BUFF_STAGE } from './constants';

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

const idiv = (a: number, b: number) => Math.trunc(a / b);

/** Max HP: doubled base plus level growth, so battles last a few turns. */
export function maxHp(hpBase: number, level: number): number {
  return hpBase * 2 + level * 2;
}

/**
 * Buff/debuff stage multiplier as an integer ratio [num, den].
 * stage  0 -> 4/4, +1 -> 5/4, +2 -> 6/4, +3 -> 7/4
 * stage -1 -> 4/5, -2 -> 4/6, -3 -> 4/7
 */
export function stageRatio(stage: number): [number, number] {
  const s = clamp(stage, MIN_BUFF_STAGE, MAX_BUFF_STAGE);
  return s >= 0 ? [4 + s, 4] : [4, 4 - s];
}

/** Apply a stage multiplier to a base stat. Result is at least 1. */
export function effectiveStat(base: number, stage: number): number {
  const [num, den] = stageRatio(stage);
  return Math.max(1, idiv(base * num, den));
}

/**
 * Damage formula v1 (see docs/protocol.md):
 *   base          = (attacker_attack * move_power) / max(1, defender_defense)
 *   level_scaled  = (base * (50 + attacker_level)) / 50
 *   type_scaled   = (level_scaled * type_num) / type_den
 *   random_scaled = (type_scaled * random_roll) / 100   (roll in 85..100)
 *   damage        = clamp(random_scaled, 1, 9999)
 * A type multiplier of 0 (immune) yields 0 damage, bypassing the clamp floor.
 */
export function calculateDamage(args: {
  attackerAttack: number;
  attackerLevel: number;
  defenderDefense: number;
  movePower: number;
  moveTypeId: number;
  defenderTypeId: number;
  randomRoll: number; // 85..100
}): number {
  const { attackerAttack, attackerLevel, defenderDefense, movePower, moveTypeId, defenderTypeId, randomRoll } = args;
  if (movePower <= 0) return 0;
  const [tn, td] = TYPE_CHART[moveTypeId][defenderTypeId];
  if (tn === 0) return 0;
  const base = idiv(attackerAttack * movePower, Math.max(1, defenderDefense));
  const levelScaled = idiv(base * (50 + attackerLevel), 50);
  const typeScaled = idiv(levelScaled * tn, td);
  const randomScaled = idiv(typeScaled * randomRoll, 100);
  return clamp(randomScaled, 1, 9999);
}

/** Small heal: max_hp / 4, at least 1. */
export function smallHealAmount(maxHpValue: number): number {
  return Math.max(1, idiv(maxHpValue, 4));
}
