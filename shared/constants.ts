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
// Stewardship Network (local simulation - tunable knobs live here)
//
// Reward model:
//   storage_reward   = active_storage_mb * proof_success_rate * storage_rate
//   bandwidth_reward = verified_kb_served * diversity_multiplier * bandwidth_rate
//   compute_reward   = correct_validations * compute_rate
//   final_reward     = storage + bandwidth + compute - penalties  (capped)
//
// All rewards are PENDING until an audit passes. Caps exist so a simulated
// node can never mint absurd credit amounts (anti-farming, see
// docs/stewardship_network.md).
// ---------------------------------------------------------------------------

export const STEWARDSHIP = {
  // pledge limits
  min_storage_mb: 0,
  max_storage_mb: 4096,
  min_bandwidth_kbps: 0,
  max_bandwidth_kbps: 10000,

  // task economy (integer credits)
  task_rewards: {
    STORE_REPLAY_CHUNK: 2,
    STORE_ARTIST_PACK_CHUNK: 2,
    SERVE_REPLAY_CHUNK: 1,
    VALIDATE_BATTLE_REPLAY: 3,
    VERIFY_ASSET_HASH: 1,
    MIRROR_RULESET_DATA: 1,
  } as Record<string, number>,
  max_task_reward: 5, // hard per-task cap
  max_open_tasks: 5, // per node
  max_pending_credits: 50, // per player - completing more work waits for audits
  task_ttl_ms: 60 * 60 * 1000, // 1 hour

  // daily estimate rates (per the reward model above)
  storage_rate_per_100mb: 2, // credits/day per 100 MB proven storage
  bandwidth_rate_per_100kbps: 1, // credits/day per 100 kbps verified serving
  compute_rate: { none: 0, light: 3, normal: 6 } as Record<string, number>,
  max_daily_estimate: 40, // hard cap on the daily estimate

  // audits + reputation
  audit_pass_score_delta: 2,
  audit_fail_score_delta: -10,
  failed_audit_penalty_credits: 1, // subtracted from future pending rewards
  reputation_score_min: 0,
  reputation_score_max: 100,
} as const;

// ---------------------------------------------------------------------------
// Tiny World economy (kept cheap on purpose - never block casual play)
// ---------------------------------------------------------------------------

export const WORLD_ECONOMY = {
  catch_cost: { common: 0, uncommon: 1, rare: 5 } as Record<string, number>,
  scene_event_entry_cost: 2,
  free_daily_catches: 1, // one free catch per day regardless of rarity
  encounter_chance_percent: 30, // chance per step on an ENCOUNTER tile
  minigame_max_score: 5,
  minigame_xp_per_hit: 3,
  minigame_bond_per_hit: 1,
} as const;

/** Care action effects (all stats clamp to 0-100; energy gates activity). */
export const CARE_EFFECTS: Record<
  string,
  { hunger?: number; mood?: number; energy?: number; bond?: number; cleanliness?: number; xp?: number }
> = {
  FEED: { hunger: +30, mood: +5, bond: +2 },
  REST: { energy: +40, mood: +5 },
  PLAY: { mood: +20, bond: +5, energy: -15, hunger: -10 },
  TRAIN: { energy: -25, hunger: -10, bond: +3, xp: 5 },
  CLEAN: { cleanliness: +40, mood: +5, bond: +2 },
  PRACTICE_MOVE: { energy: -20, bond: +2, xp: 4 },
  EXPLORE_TOGETHER: { energy: -10, mood: +10, bond: +4, xp: 2 },
};

export const CARE_MIN_ENERGY = 10; // actions that cost energy need at least this
export const CARE_DEFAULTS = { hunger: 70, mood: 70, energy: 100, bond: 10, cleanliness: 80 };
export const BOND_MILESTONE_STEP = 25; // feed post + ledger event at 25/50/75/100

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

export const CHALLENGE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const SCENE_SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours
export const DEFAULT_PORT = 8787;
export const PROTOCOL_VERSION = 1;
