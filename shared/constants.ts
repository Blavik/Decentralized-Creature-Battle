import type { EffectId, Ruleset } from './types';
import { fnv1a32Hex } from './fnv';
import { stableStringify } from './stableJson';

// ---------------------------------------------------------------------------
// Types (elemental)
// ---------------------------------------------------------------------------

export const TYPE_NAMES = ['NEUTRAL', 'EMBER', 'AQUA', 'FLORA', 'VOLT'] as const;
export const TYPE_COLORS = ['#9aa0a6', '#e2554f', '#4f8fe2', '#5fbf6a', '#e2c94f'];

export const TYPE_NEUTRAL = 0;
export const TYPE_EMBER = 1;
export const TYPE_AQUA = 2;
export const TYPE_FLORA = 3;
export const TYPE_VOLT = 4;

/**
 * Type effectiveness as integer ratios [numerator, denominator].
 * TYPE_CHART[attacker_type][defender_type]
 *   strong = 3/2, weak = 1/2, normal = 1/1
 */
export const TYPE_CHART: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  // vs:      NEUTRAL  EMBER   AQUA    FLORA   VOLT
  /* NEUTRAL */ [[1, 1], [1, 1], [1, 1], [1, 1], [1, 1]],
  /* EMBER   */ [[1, 1], [1, 1], [1, 2], [3, 2], [1, 1]],
  /* AQUA    */ [[1, 1], [3, 2], [1, 1], [1, 2], [1, 1]],
  /* FLORA   */ [[1, 1], [1, 2], [3, 2], [1, 1], [1, 1]],
  /* VOLT    */ [[1, 1], [1, 1], [3, 2], [1, 2], [1, 1]],
];

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

export const ALLOWED_EFFECTS: EffectId[] = [
  'NONE',
  'HEAL_SELF_SMALL',
  'BUFF_ATTACK_SMALL',
  'BUFF_DEFENSE_SMALL',
  'DEBUFF_ATTACK_SMALL',
  'DEBUFF_DEFENSE_SMALL',
];

export const ANIMATION_REFS = [
  'shake',
  'flash',
  'slash',
  'spark',
  'pulse',
  'heal_glow',
  'debuff_cloud',
] as const;

// ---------------------------------------------------------------------------
// Ruleset v1
// ---------------------------------------------------------------------------

const rulesetBody = {
  ruleset_version: 1,
  max_stat_budget: 300,
  max_level: 100,
  max_turns: 50,
  max_moves_per_creature: 4,
  damage_formula_version: 1,
  type_chart_version: 1,
  allowed_effects: ALLOWED_EFFECTS,
};

export const RULESET: Ruleset = {
  ...rulesetBody,
  hash: fnv1a32Hex(stableStringify(rulesetBody)),
};

// ---------------------------------------------------------------------------
// Battle constants
// ---------------------------------------------------------------------------

export const MAX_TURNS = RULESET.max_turns;
export const MAX_BUFF_STAGE = 3;
export const MIN_BUFF_STAGE = -3;

/** Fallback move used when a creature has run out of uses for its choice. */
export const STRUGGLE_MOVE_ID = 'MOV-STRUGGLE';

// ---------------------------------------------------------------------------
// Stat limits
// ---------------------------------------------------------------------------

export const STAT_LIMITS = {
  hp_base: { min: 10, max: 255 },
  attack_base: { min: 1, max: 255 },
  defense_base: { min: 1, max: 255 },
  speed_base: { min: 1, max: 255 },
} as const;

export const MOVE_LIMITS = {
  power: { min: 0, max: 255 },
  accuracy: { min: 0, max: 100 },
  priority: { min: -5, max: 5 },
  effect_chance: { min: 0, max: 100 },
  uses: { min: 1, max: 99 },
} as const;

// ---------------------------------------------------------------------------
// Economy (simulated contribution credits)
// ---------------------------------------------------------------------------

export const COST_MINT_CREATURE = 10;
export const COST_MINT_MOVE = 5;
export const CONTRIBUTION_REWARD = 5;
/** Leveling a creature from L to L+1 costs L * 2 credits. */
export const levelUpCost = (currentLevel: number): number => currentLevel * 2;
/** XP granted to the winner of a battle. */
export const battleXpReward = (loserLevel: number): number => 10 + loserLevel * 2;

export const CONTRIBUTION_TASKS = [
  'Hosted battle replay',
  'Validated battle result',
  'Stored encrypted asset chunk',
  'Relayed challenge packet',
  'Seeded battle feed item',
] as const;

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

export const CHALLENGE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_PORT = 8787;
export const PROTOCOL_VERSION = 1;
