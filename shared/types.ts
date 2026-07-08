/**
 * Shared protocol types used by the server, the web client, the battle
 * engine and the tests. Everything battle-related is integer-only.
 */

export * from './stewardshipTypes';
export * from './worldTypes';

import type { CareState, OriginTag } from './worldTypes';

// ---------------------------------------------------------------------------
// Ruleset
// ---------------------------------------------------------------------------

export interface Ruleset {
  ruleset_version: number;
  max_stat_budget: number;
  max_level: number;
  max_turns: number;
  max_moves_per_creature: number;
  damage_formula_version: number;
  type_chart_version: number;
  allowed_effects: EffectId[];
  hash: string;
}

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

export interface Player {
  player_id: string; // PLR-XXXX-XXXX-XXXX (Luhn)
  display_name: string;
  public_key: string; // base64 SPKI (ECDSA P-256)
  /** FINALIZED (spendable) credits. Pending credits live in CreditBalance. */
  credits: number;
  /** tiny collectible items from the world (e.g. berries) */
  items?: Record<string, number>;
  /** day bucket (unix days) of the last free demo catch used */
  last_free_catch_day?: number;
  created_at: number;
}

/** Client-side identity (includes private key material). Prototype only. */
export interface LocalIdentity {
  player_id: string;
  display_name: string;
  public_key: string; // base64 SPKI
  private_key_jwk: JsonWebKey; // NOT production-secure storage
  created_at: number;
}

// ---------------------------------------------------------------------------
// Creatures
// ---------------------------------------------------------------------------

export interface Creature {
  version: number;
  creature_id: string; // CRT-XXXX-XXXX-XXXX (Luhn)
  owner_player_id: string;
  species_name: string;
  nickname: string;
  level: number;
  xp: number;
  hp_base: number;
  attack_base: number;
  defense_base: number;
  speed_base: number;
  type_id: number;
  move_ids: string[];
  sprite_ref: string; // seed string for the generated pixel sprite
  sound_ref: string;
  evolution_stage: number;
  mint_nonce: number;
  ruleset_version: number;
  checksum: string; // Luhn body of creature_id (typo detection only)
  data_hash: string; // sha256 of canonical content (tamper detection)
  creator_signature: string; // ECDSA signature by the minter (authority)
  created_at: number;

  // ---- Tiny World extensions (optional for backward compatibility; the
  // server migrates old creatures to defaults on load) --------------------
  /** artist species template this creature was born from ('custom' = minted) */
  species_id?: string;
  care_state?: CareState;
  traits?: string[];
  birth_scene_id?: string;
  origin_tags?: OriginTag[];
  battle_history_hash?: string;
  lineage_hash?: string;
}

// ---------------------------------------------------------------------------
// Moves
// ---------------------------------------------------------------------------

export type EffectId =
  | 'NONE'
  | 'HEAL_SELF_SMALL'
  | 'BUFF_ATTACK_SMALL'
  | 'BUFF_DEFENSE_SMALL'
  | 'DEBUFF_ATTACK_SMALL'
  | 'DEBUFF_DEFENSE_SMALL';

export interface Move {
  version: number;
  move_id: string; // MOV-XXXX-XXXX-XXXX (Luhn)
  creator_player_id: string;
  name: string;
  type_id: number;
  power: number; // 0-255 (0 = status move)
  accuracy: number; // 0-100
  priority: number; // -5..+5
  effect_id: EffectId;
  effect_chance: number; // 0-100
  uses: number; // 1-99
  animation_ref: AnimationRef;
  sound_ref: string;
  mint_nonce: number;
  ruleset_version: number;
  checksum: string;
  data_hash: string;
  creator_signature: string;
  created_at: number;
}

export type AnimationRef =
  | 'shake'
  | 'flash'
  | 'slash'
  | 'spark'
  | 'pulse'
  | 'heal_glow'
  | 'debuff_cloud';

// ---------------------------------------------------------------------------
// Battle engine
// ---------------------------------------------------------------------------

export type Side = 'A' | 'B';

export type BattleEventType =
  | 'MOVE_USED'
  | 'MOVE_MISSED'
  | 'DAMAGE_DEALT'
  | 'HEAL_APPLIED'
  | 'BUFF_APPLIED'
  | 'DEBUFF_APPLIED'
  | 'CREATURE_FAINTED'
  | 'BATTLE_ENDED';

export interface BattleEvent {
  type: BattleEventType;
  side: Side; // acting / affected side
  move_id?: string;
  amount?: number; // damage or heal amount
  stat?: 'attack' | 'defense';
  stages?: number;
  target?: Side;
  winner?: Side | null; // for BATTLE_ENDED (null = draw)
}

export interface TurnRecord {
  turn_number: number;
  player_a_move_index: number;
  player_b_move_index: number;
  player_a_move_id: string;
  player_b_move_id: string;
  acting_order: Side[];
  events: BattleEvent[];
  state_hash_after_turn: string;
}

/** Minimal creature view the engine needs (subset of Creature). */
export interface EngineCreature {
  creature_id: string;
  owner_player_id: string;
  species_name: string;
  nickname: string;
  /** not used by battle math - carried so replays can render the sprite */
  sprite_ref: string;
  level: number;
  hp_base: number;
  attack_base: number;
  defense_base: number;
  speed_base: number;
  type_id: number;
  move_ids: string[];
}

/** Minimal move view the engine needs (subset of Move). */
export interface EngineMove {
  move_id: string;
  name: string;
  type_id: number;
  power: number;
  accuracy: number;
  priority: number;
  effect_id: EffectId;
  effect_chance: number;
  uses: number;
}

export interface BattleConfig {
  ruleset_version: number;
  battle_seed: number; // uint32
  creature_a: EngineCreature;
  creature_b: EngineCreature;
  moves_by_id: Record<string, EngineMove>;
}

export interface BattleResult {
  battle_id: string; // BTL-XXXX-XXXX-XXXX (Luhn)
  ruleset_version: number;
  /** Snapshot of everything needed to re-simulate the battle (replay data). */
  config: BattleConfig;
  creature_a_id: string;
  creature_b_id: string;
  player_a_id: string;
  player_b_id: string;
  initial_state_hash: string;
  battle_seed: number;
  turns: TurnRecord[];
  winner_player_id: string | null;
  winner_creature_id: string | null;
  final_state_hash: string;
  replay_hash: string;
  validator_ids: string[];
  verified: boolean;
  signatures: string[];
  created_at: number;
}

// ---------------------------------------------------------------------------
// Challenges
// ---------------------------------------------------------------------------

export type ChallengeStatus =
  | 'OPEN'
  | 'JOINED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'CANCELLED'
  | 'EXPIRED';

export interface Challenge {
  challenge_id: string; // CHL-XXXX-XXXX-XXXX (Luhn) - also the join code
  host_player_id: string;
  guest_player_id: string | null;
  ruleset_version: number;
  status: ChallengeStatus;
  creature_a_id: string;
  creature_b_id: string | null;
  battle_seed: number;
  created_at: number;
  expires_at: number;
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

export type LedgerEventType =
  | 'GENESIS'
  | 'PLAYER_CREATED'
  | 'CREATURE_MINTED'
  | 'MOVE_MINTED'
  | 'CREATURE_UPDATED'
  | 'MOVE_ASSIGNED'
  | 'BATTLE_STARTED'
  | 'BATTLE_RESOLVED'
  | 'XP_GRANTED'
  | 'CONTRIBUTION_RECORDED'
  | 'TRANSFER_RECORDED'
  // ---- Stewardship Network ----
  | 'NODE_PROFILE_CREATED'
  | 'NODE_PROFILE_UPDATED'
  | 'CONTRIBUTION_TASK_ASSIGNED'
  | 'CONTRIBUTION_TASK_COMPLETED'
  | 'CONTRIBUTION_AUDIT_CREATED'
  | 'CONTRIBUTION_AUDIT_PASSED'
  | 'CONTRIBUTION_AUDIT_FAILED'
  | 'CONTRIBUTION_CREDITS_PENDING'
  | 'CONTRIBUTION_CREDITS_FINALIZED'
  | 'NODE_REPUTATION_UPDATED'
  | 'STORAGE_ASSIGNMENT_CREATED'
  | 'STORAGE_ASSIGNMENT_REVOKED'
  // ---- Tiny World / care ----
  | 'CREATURE_CARE_ACTION'
  | 'CREATURE_BOND_CHANGED'
  | 'CREATURE_MOOD_CHANGED'
  | 'CREATURE_XP_GRANTED'
  | 'CREATURE_EVOLVED'
  | 'CREATURE_DISCOVERED'
  | 'ITEM_COLLECTED';

export interface LedgerEntry {
  index: number;
  timestamp: number;
  type: LedgerEventType;
  payload_hash: string;
  previous_hash: string;
  entry_hash: string;
  signatures: string[];
  payload: Record<string, unknown>;
}

export interface LedgerStatus {
  valid: boolean;
  entries: number;
  latest_hash: string;
  error?: string;
}

// ---------------------------------------------------------------------------
// Marketplace
// ---------------------------------------------------------------------------

export type ListingStatus = 'ACTIVE' | 'SOLD' | 'CANCELLED';

export interface Listing {
  listing_id: string; // LST-XXXX-XXXX-XXXX (Luhn)
  seller_player_id: string;
  asset_type: 'creature' | 'move';
  asset_id: string;
  price_credits: number;
  status: ListingStatus;
  created_at: number;
}

// ---------------------------------------------------------------------------
// Feed
// ---------------------------------------------------------------------------

export interface FeedItem {
  battle_id: string;
  creature_a_id: string;
  creature_a_name: string;
  creature_b_id: string;
  creature_b_name: string;
  player_a_name: string;
  player_b_name: string;
  winner_creature_id: string | null;
  winner_name: string | null;
  turn_count: number;
  replay_hash: string;
  verified: boolean;
  created_at: number;
}

// ---------------------------------------------------------------------------
// WebSocket protocol
// ---------------------------------------------------------------------------

export type ClientWsMessage =
  | { type: 'HELLO'; player_id: string }
  | { type: 'CREATE_CHALLENGE'; creature_id: string }
  | { type: 'JOIN_CHALLENGE'; challenge_id: string; creature_id: string }
  | { type: 'CANCEL_CHALLENGE'; challenge_id: string }
  | { type: 'CHOOSE_MOVE'; challenge_id: string; move_index: number }
  | { type: 'LIST_CHALLENGES' };

export type ServerWsMessage =
  | { type: 'WELCOME'; player_id: string; online: OnlinePlayer[] }
  | { type: 'ONLINE_PLAYERS'; online: OnlinePlayer[] }
  | { type: 'CHALLENGE_LIST'; challenges: Challenge[] }
  | { type: 'CHALLENGE_CREATED'; challenge: Challenge }
  | { type: 'BATTLE_START'; challenge_id: string; config: BattleConfig; you: Side; max_hp_a: number; max_hp_b: number }
  | { type: 'WAITING_FOR_OPPONENT'; challenge_id: string; turn_number: number }
  | { type: 'TURN_RESOLVED'; challenge_id: string; turn: TurnRecord; hp_a: number; hp_b: number }
  | { type: 'BATTLE_END'; challenge_id: string; result: BattleResult }
  | { type: 'ERROR'; message: string };

export interface OnlinePlayer {
  player_id: string;
  display_name: string;
}

// ---------------------------------------------------------------------------
// Signed API requests
// ---------------------------------------------------------------------------

/**
 * Every mutating REST request is wrapped in this envelope. The signature is
 * an ECDSA P-256 signature over the stable-JSON serialization of `payload`.
 */
export interface SignedRequest<T = Record<string, unknown>> {
  player_id: string;
  payload: T;
  signature: string; // base64
  /** only present on player creation, before the server knows the key */
  public_key?: string;
}
