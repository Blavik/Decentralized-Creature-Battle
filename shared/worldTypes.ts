/**
 * Tiny World protocol types (MVP - local simulation).
 *
 * A low-data, human-authored creature world: tiny deterministic tile chunks,
 * signed artist packs, local scenes joined manually (no GPS / Bluetooth /
 * physical proximity in the MVP - see docs/local_scenes_privacy.md),
 * species templates vs individual creatures, creature care, and a compact
 * playable world feed.
 */

// ---------------------------------------------------------------------------
// Tiles + world chunks
// ---------------------------------------------------------------------------

/** Tile ids used in WorldChunk.tile_ids (kept tiny + stable for hashing). */
export const TILE = {
  GRASS: 0,
  ROAD: 1,
  WATER: 2,
  WALL: 3,
  ENCOUNTER: 4, // tall grass - may trigger encounters
  PORTAL: 5, // exit to another chunk (future)
  ARTIST_AREA: 6, // featured local artist area
  SCENE_NODE: 7, // "local scene node" marker
  ITEM: 8, // collectible tiny item (berry)
} as const;

export interface TileDef {
  tile_id: number;
  name: string;
  walkable: boolean;
  color: string; // palette reference for canvas rendering
  accent?: string;
}

export interface Tileset {
  tileset_id: string; // TIL-XXXX-XXXX-XXXX (Luhn)
  artist_id: string;
  name: string;
  palette: string[];
  tile_defs: TileDef[];
  data_hash: string;
  signature: string;
}

export interface ChunkExit {
  direction: 'north' | 'south' | 'east' | 'west';
  target_chunk_id: string;
}

export interface WorldChunk {
  chunk_id: string; // CHK-XXXX-XXXX-XXXX (Luhn)
  ruleset_version: number;
  width: number;
  height: number;
  tile_size_px: number; // 16 in the MVP
  /** row-major tile ids, length = width * height - compact and easy to hash */
  tile_ids: number[];
  tileset_ref: string;
  encounter_table_id: string;
  local_scene_id: string;
  artist_pack_refs: string[];
  exits: ChunkExit[];
  checksum: string; // Luhn digits of chunk_id (typo detection)
  data_hash: string; // sha256 of content (tamper detection)
  signature: string;
  created_at: number;
}

// ---------------------------------------------------------------------------
// Encounters
// ---------------------------------------------------------------------------

export type RarityClass = 'common' | 'uncommon' | 'rare';

export interface EncounterEntry {
  species_id: string;
  weight: number; // integer weight for deterministic selection
  min_level: number;
  max_level: number;
  required_item_id?: string;
  time_window?: string; // e.g. "any" | "day" | "night" (informational in MVP)
  rarity_class: RarityClass;
}

export interface EncounterTable {
  encounter_table_id: string; // ENC-XXXX-XXXX-XXXX (Luhn)
  scene_id: string;
  entries: EncounterEntry[];
}

// ---------------------------------------------------------------------------
// Local scenes (manual join only - privacy-first, no GPS in MVP)
// ---------------------------------------------------------------------------

export type SceneType =
  | 'HOME'
  | 'LAN_PARTY'
  | 'ART_EVENT'
  | 'CAFE'
  | 'SCHOOL_CLUB'
  | 'GAME_STORE'
  | 'CONVENTION'
  | 'FRIEND_GROUP'
  | 'TEST_SCENE';

export interface LocalSceneManifest {
  scene_id: string; // SCN-XXXX-XXXX-XXXX (Luhn) - also the join code
  scene_name: string;
  scene_type: SceneType;
  valid_from: number;
  valid_until: number; // 0 = no expiry
  map_chunk_refs: string[];
  local_artist_pack_refs: string[];
  encounter_table_refs: string[];
  event_item_refs: string[];
  battle_ruleset: number; // ruleset_version
  signature: string;
}

/**
 * Anonymous local handshake. The scene gets a TEMPORARY id, capability tier
 * and ruleset version - never the real name, main identity, full collection,
 * location history, or private key.
 */
export interface LocalSceneSession {
  session_id: string;
  scene_id: string;
  temporary_player_id: string; // TMP-… random, not linkable to PLR-… by the scene
  player_capability_tier: 'browser' | 'pc' | 'custom_hardware';
  ruleset_version: number;
  joined_at: number;
  expires_at: number;
}

// ---------------------------------------------------------------------------
// Artist packs (human-made, signed - NOT NFTs, NOT AI-generated)
// ---------------------------------------------------------------------------

export interface ArtistPack {
  artist_id: string; // ART-XXXX-XXXX-XXXX (Luhn)
  artist_display_name: string;
  pack_id: string; // PAK-XXXX-XXXX-XXXX (Luhn)
  pack_name: string;
  description: string;
  /** explicit human-authorship declaration shown in the UI */
  human_made_declaration: string;
  license: string;
  asset_hashes: string[];
  scene_compatibility: string[];
  species_refs: string[];
  move_refs: string[];
  tileset_refs: string[];
  sound_refs: string[];
  signature: string;
  created_at: number;
}

// ---------------------------------------------------------------------------
// Species templates (artist-authored) vs individual creatures (player-owned)
// ---------------------------------------------------------------------------

export interface StatRange {
  min: number;
  max: number;
}

export interface Species {
  species_id: string; // SPC-XXXX-XXXX-XXXX (Luhn)
  artist_id: string;
  name: string;
  type_id: number;
  base_stat_ranges: {
    hp_base: StatRange;
    attack_base: StatRange;
    defense_base: StatRange;
    speed_base: StatRange;
  };
  evolution_paths: string[]; // species_ids (placeholder in MVP)
  habitat_tags: string[];
  sprite_pack_hash: string;
  sound_pack_hash: string;
  move_compatibility: string[]; // move_ids this species can learn
  rarity_class: RarityClass;
  care_preferences: string[]; // e.g. ["PLAY", "FEED"] - favored actions
  data_hash: string;
  signature: string;
}

/** Where an individual creature came from - displayed on its card. */
export interface OriginTag {
  scene_id: string;
  scene_name: string;
  artist_id: string;
  discovery_type: 'MINTED' | 'CAUGHT' | 'OBSERVED' | 'TRADED' | 'EVENT';
  discovered_at: number;
  event_id?: string;
}

// ---------------------------------------------------------------------------
// Creature care
// ---------------------------------------------------------------------------

export type CareActionType =
  | 'FEED'
  | 'REST'
  | 'PLAY'
  | 'TRAIN'
  | 'CLEAN'
  | 'PRACTICE_MOVE'
  | 'EXPLORE_TOGETHER';

/** Care stats live on the creature, all 0-100 (higher = better). */
export interface CareState {
  hunger: number; // 0 = starving, 100 = full
  mood: number;
  energy: number;
  bond: number;
  cleanliness: number;
}

export interface CareAction {
  action_id: string;
  creature_id: string;
  player_id: string;
  action_type: CareActionType;
  item_id?: string;
  /** coarse time bucket (unix minutes / 15) - avoids precise timelines */
  timestamp_bucket: number;
  result_delta: Partial<CareState>;
  xp_delta: number;
  bond_delta: number;
  checksum: string;
  player_signature: string;
  created_at: number;
}

// ---------------------------------------------------------------------------
// Minigame
// ---------------------------------------------------------------------------

export interface MinigameResult {
  minigame_id: 'TIMING_TRAINING';
  creature_id: string;
  player_id: string;
  score: number; // 0-5 hits
  duration_bucket: number;
  reward_xp: number;
  reward_bond: number;
  item_rewards: string[];
  seed: number;
  checksum: string;
  player_signature: string;
  created_at: number;
}

// ---------------------------------------------------------------------------
// Home base (placeholder data model - no farm editor yet)
// ---------------------------------------------------------------------------

export interface HomeBase {
  owner_player_id: string;
  tile_layout: number[];
  placed_objects: Array<{ object_id: string; x: number; y: number }>;
  active_creature_ids: string[];
  habitat_slots: number;
  decoration_refs: string[];
}

// ---------------------------------------------------------------------------
// World feed (playable posts, not video)
// ---------------------------------------------------------------------------

export type FeedPostType =
  | 'BATTLE_REPLAY'
  | 'CREATURE_DISCOVERY'
  | 'CREATURE_CAUGHT'
  | 'CARE_MILESTONE'
  | 'MINIGAME_SCORE'
  | 'EVOLUTION_MOMENT'
  | 'ARTIST_PACK_RELEASE'
  | 'LOCAL_SCENE_EVENT'
  | 'MARKET_LISTING'
  | 'FRIEND_CHALLENGE';

export interface FeedPost {
  post_id: string; // PST-XXXX-XXXX-XXXX (Luhn)
  post_type: FeedPostType;
  author_player_id?: string;
  scene_id?: string;
  asset_refs: string[];
  creature_refs: string[];
  battle_id?: string;
  title: string;
  /** small structured payload each card type knows how to render */
  compact_payload: Record<string, unknown>;
  created_at: number;
  data_hash: string;
  signature?: string;
}
