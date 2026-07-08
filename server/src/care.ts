/**
 * Creature care + the Timing Training minigame.
 *
 * Care stats (hunger/mood/energy/bond/cleanliness) live on the creature and
 * clamp to 0-100. Actions are validated server-side (ownership, energy
 * gates), applied from the tunable CARE_EFFECTS table, and every action is
 * ledgered as a compact CareAction record.
 */

import type { Db } from './storage';
import { findCreature } from './storage';
import type { CareAction, CareActionType, CareState, Creature, MinigameResult, Player } from './types';
import {
  BOND_MILESTONE_STEP,
  CARE_DEFAULTS,
  CARE_EFFECTS,
  CARE_MIN_ENERGY,
  WORLD_ECONOMY,
} from '../../shared/constants';
import { appendLedgerEntry } from './ledger';
import { addFeedPost } from './feed';
import { sha256Hex } from './crypto';
import { stableStringify } from '../../shared/stableJson';
import type { Result } from './economy';

const err = (error: string): { ok: false; error: string } => ({ ok: false, error });
const clamp01 = (v: number) => (v < 0 ? 0 : v > 100 ? 100 : v);
const minuteBucket = (ts: number) => Math.trunc(ts / (15 * 60 * 1000)); // 15-min buckets

export function ensureCareState(creature: Creature): CareState {
  if (!creature.care_state) creature.care_state = { ...CARE_DEFAULTS };
  return creature.care_state;
}

function requireOwnCreature(db: Db, player: Player, creatureId: string): Result<Creature> {
  const creature = findCreature(db, creatureId);
  if (!creature) return err('creature not found');
  if (creature.owner_player_id !== player.player_id) return err('you do not own this creature');
  return { ok: true, value: creature };
}

/** Apply deltas with clamping; returns only the stats that actually changed. */
function applyDeltas(care: CareState, deltas: Partial<Record<keyof CareState, number>>): Partial<CareState> {
  const applied: Partial<CareState> = {};
  for (const key of ['hunger', 'mood', 'energy', 'bond', 'cleanliness'] as Array<keyof CareState>) {
    const delta = deltas[key];
    if (!delta) continue;
    const before = care[key];
    care[key] = clamp01(before + delta);
    if (care[key] !== before) applied[key] = care[key] - before;
  }
  return applied;
}

function bondMilestone(before: number, after: number): number | null {
  const beforeStep = Math.trunc(before / BOND_MILESTONE_STEP);
  const afterStep = Math.trunc(after / BOND_MILESTONE_STEP);
  return afterStep > beforeStep ? afterStep * BOND_MILESTONE_STEP : null;
}

export function performCareAction(
  db: Db,
  player: Player,
  creatureId: string,
  actionType: CareActionType,
  signature: string,
): Result<{ action: CareAction; creature: Creature }> {
  const owned = requireOwnCreature(db, player, creatureId);
  if (!owned.ok) return owned;
  const creature = owned.value;
  const care = ensureCareState(creature);

  const effects = CARE_EFFECTS[actionType];
  if (!effects) return err('unknown care action');

  const energyCost = effects.energy && effects.energy < 0 ? -effects.energy : 0;
  if (energyCost > 0 && care.energy < Math.max(energyCost, CARE_MIN_ENERGY)) {
    return err(`${creature.nickname} is too tired - let it REST first`);
  }

  // FEED consumes a berry when the player has one (never required)
  let itemId: string | undefined;
  if (actionType === 'FEED' && player.items?.berry && player.items.berry > 0) {
    player.items.berry -= 1;
    itemId = 'berry';
  }

  const bondBefore = care.bond;
  const moodBefore = care.mood;
  const resultDelta = applyDeltas(care, effects);
  const xpDelta = effects.xp ?? 0;
  creature.xp += xpDelta;

  const action: CareAction = {
    action_id: `CAR-${sha256Hex(`${creature.creature_id}|${actionType}|${Date.now()}`).slice(0, 12)}`,
    creature_id: creature.creature_id,
    player_id: player.player_id,
    action_type: actionType,
    item_id: itemId,
    timestamp_bucket: minuteBucket(Date.now()),
    result_delta: resultDelta,
    xp_delta: xpDelta,
    bond_delta: resultDelta.bond ?? 0,
    checksum: '',
    player_signature: signature,
    created_at: Date.now(),
  };
  action.checksum = sha256Hex(stableStringify({ ...action, checksum: undefined })).slice(0, 16);

  appendLedgerEntry(
    db,
    'CREATURE_CARE_ACTION',
    {
      creature_id: creature.creature_id,
      player_id: player.player_id,
      action_type: actionType,
      result_delta: resultDelta as Record<string, unknown>,
      xp_delta: xpDelta,
      timestamp_bucket: action.timestamp_bucket,
      checksum: action.checksum,
    },
    [signature],
  );
  if (xpDelta > 0) {
    appendLedgerEntry(db, 'CREATURE_XP_GRANTED', {
      creature_id: creature.creature_id,
      player_id: player.player_id,
      amount: xpDelta,
      source: `care:${actionType}`,
    });
  }
  if (care.mood !== moodBefore && (care.mood === 100 || care.mood === 0)) {
    appendLedgerEntry(db, 'CREATURE_MOOD_CHANGED', {
      creature_id: creature.creature_id,
      player_id: player.player_id,
      mood: care.mood,
    });
  }

  const milestone = bondMilestone(bondBefore, care.bond);
  if (milestone !== null) {
    appendLedgerEntry(db, 'CREATURE_BOND_CHANGED', {
      creature_id: creature.creature_id,
      player_id: player.player_id,
      bond: care.bond,
      milestone,
    });
    addFeedPost(db, {
      post_type: 'CARE_MILESTONE',
      author_player_id: player.player_id,
      title: `${creature.nickname} reached bond ${milestone} with ${player.display_name}!`,
      asset_refs: [],
      creature_refs: [creature.creature_id],
      compact_payload: {
        creature_name: creature.nickname,
        species_name: creature.species_name,
        bond: care.bond,
        milestone,
      },
    });
  }

  return { ok: true, value: { action, creature } };
}

// ---------------------------------------------------------------------------
// Timing Training minigame
//
// The client runs a deterministic marker (from `seed`) and reports hits.
// MVP trust model: results are recorded compact + hashable, but not
// server-verified frame-by-frame. Competitive rewards would need stricter
// validation (input recording + deterministic re-simulation) later.
// ---------------------------------------------------------------------------

export function submitMinigameResult(
  db: Db,
  player: Player,
  input: { creature_id: string; score: number; seed: number },
  signature: string,
): Result<{ result: MinigameResult; creature: Creature }> {
  const owned = requireOwnCreature(db, player, input.creature_id);
  if (!owned.ok) return owned;
  const creature = owned.value;
  const care = ensureCareState(creature);

  const score = input.score | 0;
  if (score < 0 || score > WORLD_ECONOMY.minigame_max_score) return err('invalid score');
  if (!Number.isInteger(input.seed)) return err('invalid seed');
  if (care.energy < CARE_MIN_ENERGY) return err(`${creature.nickname} is too tired to train`);

  const rewardXp = score * WORLD_ECONOMY.minigame_xp_per_hit;
  const rewardBond = score * WORLD_ECONOMY.minigame_bond_per_hit;
  const bondBefore = care.bond;
  applyDeltas(care, { energy: -10, bond: rewardBond, mood: score >= 3 ? 5 : 0 });
  creature.xp += rewardXp;

  const result: MinigameResult = {
    minigame_id: 'TIMING_TRAINING',
    creature_id: creature.creature_id,
    player_id: player.player_id,
    score,
    duration_bucket: minuteBucket(Date.now()),
    reward_xp: rewardXp,
    reward_bond: rewardBond,
    item_rewards: [],
    seed: input.seed >>> 0,
    checksum: '',
    player_signature: signature,
    created_at: Date.now(),
  };
  result.checksum = sha256Hex(stableStringify({ ...result, checksum: undefined })).slice(0, 16);

  appendLedgerEntry(
    db,
    'CREATURE_XP_GRANTED',
    {
      creature_id: creature.creature_id,
      player_id: player.player_id,
      amount: rewardXp,
      source: 'minigame:TIMING_TRAINING',
      score,
      seed: result.seed,
      checksum: result.checksum,
    },
    [signature],
  );

  const milestone = bondMilestone(bondBefore, care.bond);
  if (milestone !== null) {
    appendLedgerEntry(db, 'CREATURE_BOND_CHANGED', {
      creature_id: creature.creature_id,
      player_id: player.player_id,
      bond: care.bond,
      milestone,
    });
  }
  if (score >= 3) {
    addFeedPost(db, {
      post_type: 'MINIGAME_SCORE',
      author_player_id: player.player_id,
      title: `${creature.nickname} scored ${score}/${WORLD_ECONOMY.minigame_max_score} in Timing Training!`,
      asset_refs: [],
      creature_refs: [creature.creature_id],
      compact_payload: {
        minigame_id: 'TIMING_TRAINING',
        creature_name: creature.nickname,
        score,
        max_score: WORLD_ECONOMY.minigame_max_score,
        reward_xp: rewardXp,
      },
    });
  }

  return { ok: true, value: { result, creature } };
}
