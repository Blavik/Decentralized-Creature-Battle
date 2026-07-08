/**
 * Tiny World: seeded demo scenes, artist packs, species templates, local
 * scene sessions (manual join, temporary IDs - no GPS/Bluetooth, see
 * docs/local_scenes_privacy.md), encounters and catching.
 *
 * Catching spends FINALIZED stewardship credits only (with a small free
 * daily allowance so nobody is blocked from playing).
 */

import { randomInt } from 'node:crypto';
import type { Db } from './storage';
import { findPlayer } from './storage';
import type {
  ArtistPack,
  Creature,
  EncounterTable,
  HomeBase,
  LocalSceneManifest,
  LocalSceneSession,
  OriginTag,
  Player,
  RarityClass,
  Species,
  Tileset,
  WorldChunk,
} from './types';
import { TILE } from '../../shared/worldTypes';
import { CARE_DEFAULTS, RULESET, SCENE_SESSION_TTL_MS, WORLD_ECONOMY } from '../../shared/constants';
import { formatId, formatCreatureId, idDigits } from '../../shared/luhn';
import { randomIdBody, sha256Hex } from './crypto';
import { stableStringify } from '../../shared/stableJson';
import { fnv1a32Hex } from '../../shared/fnv';
import { appendLedgerEntry } from './ledger';
import { getBalance, spendCredits, type Result } from './economy';
import { addFeedPost } from './feed';
import { Xorshift32 } from '../../shared/prng';
import { objectDataHash } from './minting';

const err = (error: string): { ok: false; error: string } => ({ ok: false, error });

function newId(prefix: string, exists: (id: string) => boolean): string {
  let id = formatId(prefix, randomIdBody());
  while (exists(id)) id = formatId(prefix, randomIdBody());
  return id;
}

// ---------------------------------------------------------------------------
// Demo world seeding (idempotent - runs when no scenes exist yet)
// ---------------------------------------------------------------------------

/** Parse a human-readable char map into compact tile ids (easy to hash). */
function parseMap(rows: string[]): number[] {
  const chars: Record<string, number> = {
    '.': TILE.GRASS,
    r: TILE.ROAD,
    '~': TILE.WATER,
    '#': TILE.WALL,
    g: TILE.ENCOUNTER,
    P: TILE.PORTAL,
    A: TILE.ARTIST_AREA,
    N: TILE.SCENE_NODE,
    i: TILE.ITEM,
  };
  return rows.flatMap((row) => [...row].map((c) => chars[c] ?? TILE.GRASS));
}

const MEADOW_MAP = [
  '################',
  '#....gg.....~~.#',
  '#....gg.....~~.#',
  '#..i......~~~..#',
  '#.....rrrr.....#',
  '#.....r..r..gg.#',
  '#..A..r..r..gg.#',
  '#.....r..rrrr..#',
  '#.gg..r........#',
  '#.gg..rrrrr..i.#',
  '#.........r....#',
  '#..~~......r...#',
  '#..~~..N...r...#',
  '#..........r...#',
  '#..........P...#',
  '################',
];

const CAFE_MAP = [
  '################',
  '#rrrrrrrrrrrrrr#',
  '#r....A......gr#',
  '#r...........gr#',
  '#r..gg....i..gr#',
  '#r..gg........r#',
  '#r........~~..r#',
  '#r...N....~~..r#',
  '#r............r#',
  '#r..i....gg...r#',
  '#r.......gg...r#',
  '#r............r#',
  '#r....gg......r#',
  '#r....gg...A..r#',
  '#rrrrrrrrrrrrrP#',
  '################',
];

interface SpeciesSeed {
  name: string;
  type_id: number;
  rarity: RarityClass;
  habitat: string[];
  care: string[];
  ranges: { hp: [number, number]; atk: [number, number]; def: [number, number]; spd: [number, number] };
}

function buildSpecies(db: Db, artistId: string, seed: SpeciesSeed, moveNames: string[]): Species {
  const moveIds = db.moves.filter((m) => moveNames.includes(m.name)).map((m) => m.move_id);
  const species: Species = {
    species_id: newId('SPC', (id) => db.species.some((s) => s.species_id === id)),
    artist_id: artistId,
    name: seed.name,
    type_id: seed.type_id,
    base_stat_ranges: {
      hp_base: { min: seed.ranges.hp[0], max: seed.ranges.hp[1] },
      attack_base: { min: seed.ranges.atk[0], max: seed.ranges.atk[1] },
      defense_base: { min: seed.ranges.def[0], max: seed.ranges.def[1] },
      speed_base: { min: seed.ranges.spd[0], max: seed.ranges.spd[1] },
    },
    evolution_paths: [],
    habitat_tags: seed.habitat,
    sprite_pack_hash: sha256Hex(`sprite-pack:${seed.name}`),
    sound_pack_hash: sha256Hex(`sound-pack:${seed.name}`),
    move_compatibility: moveIds,
    rarity_class: seed.rarity,
    care_preferences: seed.care,
    data_hash: '',
    signature: 'GENESIS',
  };
  species.data_hash = objectDataHash(species as unknown as Record<string, unknown>);
  return species;
}

function buildChunk(db: Db, rows: string[], tilesetId: string, tableId: string, sceneId: string, packRefs: string[]): WorldChunk {
  const id = newId('CHK', (cid) => db.chunks.some((c) => c.chunk_id === cid));
  const chunk: WorldChunk = {
    chunk_id: id,
    ruleset_version: RULESET.ruleset_version,
    width: rows[0].length,
    height: rows.length,
    tile_size_px: 16,
    tile_ids: parseMap(rows),
    tileset_ref: tilesetId,
    encounter_table_id: tableId,
    local_scene_id: sceneId,
    artist_pack_refs: packRefs,
    exits: [],
    checksum: idDigits(id),
    data_hash: '',
    signature: 'GENESIS',
    created_at: Date.now(),
  };
  chunk.data_hash = objectDataHash(chunk as unknown as Record<string, unknown>);
  return chunk;
}

export function seedWorld(db: Db): void {
  if (db.scenes.length > 0) return;

  // ---- artists + packs (human-made, signed - not NFTs, not AI) ----------
  const mossArtist = formatId('ART', '10000000001');
  const neonArtist = formatId('ART', '10000000002');

  const mossSpecies = [
    buildSpecies(db, mossArtist, {
      name: 'Mosskit', type_id: 3, rarity: 'common', habitat: ['meadow', 'cafe'],
      care: ['PLAY', 'CLEAN'], ranges: { hp: [60, 90], atk: [45, 70], def: [50, 75], spd: [40, 65] },
    }, ['Vine Lash', 'Tackle', 'Mend']),
    buildSpecies(db, mossArtist, {
      name: 'Glowfin', type_id: 2, rarity: 'uncommon', habitat: ['pond'],
      care: ['FEED', 'REST'], ranges: { hp: [55, 80], atk: [55, 80], def: [45, 65], spd: [55, 80] },
    }, ['Aqua Jet', 'Tackle', 'Harden']),
    buildSpecies(db, mossArtist, {
      name: 'Emberling', type_id: 1, rarity: 'rare', habitat: ['meadow'],
      care: ['TRAIN', 'PLAY'], ranges: { hp: [50, 75], atk: [65, 90], def: [40, 60], spd: [60, 85] },
    }, ['Ember Shot', 'Tackle', 'Intimidate']),
  ];
  const neonSpecies = [
    buildSpecies(db, neonArtist, {
      name: 'Voltbyte', type_id: 4, rarity: 'uncommon', habitat: ['cafe', 'alley'],
      care: ['PRACTICE_MOVE', 'PLAY'], ranges: { hp: [50, 75], atk: [60, 85], def: [40, 60], spd: [65, 90] },
    }, ['Spark', 'Tackle', 'Harden']),
    buildSpecies(db, neonArtist, {
      name: 'Alleycat', type_id: 0, rarity: 'common', habitat: ['alley', 'cafe'],
      care: ['FEED', 'CLEAN'], ranges: { hp: [60, 85], atk: [50, 75], def: [45, 70], spd: [55, 80] },
    }, ['Tackle', 'Intimidate', 'Mend']),
  ];
  db.species.push(...mossSpecies, ...neonSpecies);

  // ---- tileset -----------------------------------------------------------
  const tileset: Tileset = {
    tileset_id: newId('TIL', (id) => db.tilesets.some((t) => t.tileset_id === id)),
    artist_id: mossArtist,
    name: 'Mosslight Basic',
    palette: ['#3d7a3f', '#8a7a55', '#3d5f8a', '#2b2f3d', '#2f6a35', '#7a4f9a', '#9a6a3f', '#4fc3f7', '#c94f4f'],
    tile_defs: [
      { tile_id: TILE.GRASS, name: 'grass', walkable: true, color: '#3d7a3f' },
      { tile_id: TILE.ROAD, name: 'road', walkable: true, color: '#8a7a55' },
      { tile_id: TILE.WATER, name: 'water', walkable: false, color: '#3d5f8a', accent: '#5a7fb0' },
      { tile_id: TILE.WALL, name: 'wall', walkable: false, color: '#2b2f3d' },
      { tile_id: TILE.ENCOUNTER, name: 'tall grass', walkable: true, color: '#2f6a35', accent: '#57a05e' },
      { tile_id: TILE.PORTAL, name: 'portal', walkable: true, color: '#7a4f9a', accent: '#b07fe0' },
      { tile_id: TILE.ARTIST_AREA, name: 'artist area', walkable: true, color: '#9a6a3f', accent: '#e0b07f' },
      { tile_id: TILE.SCENE_NODE, name: 'scene node', walkable: true, color: '#4fc3f7', accent: '#a0e5ff' },
      { tile_id: TILE.ITEM, name: 'berry', walkable: true, color: '#3d7a3f', accent: '#c94f4f' },
    ],
    data_hash: '',
    signature: 'GENESIS',
  };
  tileset.data_hash = objectDataHash(tileset as unknown as Record<string, unknown>);
  db.tilesets.push(tileset);

  // ---- scenes + encounter tables + chunks --------------------------------
  const meadowSceneId = newId('SCN', (id) => db.scenes.some((s) => s.scene_id === id));
  const cafeSceneId = newId('SCN', (id) => db.scenes.some((s) => s.scene_id === id));

  const meadowTable: EncounterTable = {
    encounter_table_id: newId('ENC', (id) => db.encounter_tables.some((t) => t.encounter_table_id === id)),
    scene_id: meadowSceneId,
    entries: [
      { species_id: mossSpecies[0].species_id, weight: 60, min_level: 2, max_level: 5, rarity_class: 'common', time_window: 'any' },
      { species_id: neonSpecies[1].species_id, weight: 25, min_level: 2, max_level: 4, rarity_class: 'common', time_window: 'any' },
      { species_id: mossSpecies[1].species_id, weight: 12, min_level: 3, max_level: 6, rarity_class: 'uncommon', time_window: 'any' },
      { species_id: mossSpecies[2].species_id, weight: 3, min_level: 4, max_level: 7, rarity_class: 'rare', time_window: 'any' },
    ],
  };
  const cafeTable: EncounterTable = {
    encounter_table_id: newId('ENC', (id) => db.encounter_tables.some((t) => t.encounter_table_id === id)),
    scene_id: cafeSceneId,
    entries: [
      { species_id: neonSpecies[1].species_id, weight: 50, min_level: 3, max_level: 6, rarity_class: 'common', time_window: 'any' },
      { species_id: neonSpecies[0].species_id, weight: 30, min_level: 4, max_level: 7, rarity_class: 'uncommon', time_window: 'any' },
      { species_id: mossSpecies[0].species_id, weight: 15, min_level: 3, max_level: 5, rarity_class: 'common', time_window: 'any' },
      { species_id: mossSpecies[2].species_id, weight: 5, min_level: 5, max_level: 8, rarity_class: 'rare', time_window: 'any' },
    ],
  };
  db.encounter_tables.push(meadowTable, cafeTable);

  const mosslightPack: ArtistPack = {
    artist_id: mossArtist,
    artist_display_name: 'Moss (demo artist)',
    pack_id: newId('PAK', (id) => db.artist_packs.some((p) => p.pack_id === id)),
    pack_name: 'Mosslight Pack',
    description: 'Soft woodland creatures for cozy local scenes. Hand-drawn palette, gentle temperaments.',
    human_made_declaration: 'All creatures, palettes and tiles in this pack were designed by a human artist. No AI-generated assets.',
    license: 'Demo license - local play only',
    asset_hashes: mossSpecies.map((s) => s.sprite_pack_hash),
    scene_compatibility: [meadowSceneId, cafeSceneId],
    species_refs: mossSpecies.map((s) => s.species_id),
    move_refs: [],
    tileset_refs: [tileset.tileset_id],
    sound_refs: [],
    signature: 'GENESIS',
    created_at: Date.now(),
  };
  const neonPack: ArtistPack = {
    artist_id: neonArtist,
    artist_display_name: 'Neon (demo artist)',
    pack_id: newId('PAK', (id) => db.artist_packs.some((p) => p.pack_id === id)),
    pack_name: 'Neon Alley Pack',
    description: 'Streetwise city creatures that hang around cafes and arcades after dark.',
    human_made_declaration: 'All creatures in this pack were designed by a human artist. No AI-generated assets.',
    license: 'Demo license - local play only',
    asset_hashes: neonSpecies.map((s) => s.sprite_pack_hash),
    scene_compatibility: [cafeSceneId],
    species_refs: neonSpecies.map((s) => s.species_id),
    move_refs: [],
    tileset_refs: [],
    sound_refs: [],
    signature: 'GENESIS',
    created_at: Date.now(),
  };
  db.artist_packs.push(mosslightPack, neonPack);

  // both packs are referenced in the meadow because its encounter table
  // includes species from each
  const meadowChunk = buildChunk(db, MEADOW_MAP, tileset.tileset_id, meadowTable.encounter_table_id, meadowSceneId, [mosslightPack.pack_id, neonPack.pack_id]);
  const cafeChunk = buildChunk(db, CAFE_MAP, tileset.tileset_id, cafeTable.encounter_table_id, cafeSceneId, [mosslightPack.pack_id, neonPack.pack_id]);
  db.chunks.push(meadowChunk, cafeChunk);

  const meadowScene: LocalSceneManifest = {
    scene_id: meadowSceneId,
    scene_name: 'Home Meadow',
    scene_type: 'TEST_SCENE',
    valid_from: Date.now(),
    valid_until: 0,
    map_chunk_refs: [meadowChunk.chunk_id],
    local_artist_pack_refs: [mosslightPack.pack_id, neonPack.pack_id],
    encounter_table_refs: [meadowTable.encounter_table_id],
    event_item_refs: ['berry'],
    battle_ruleset: RULESET.ruleset_version,
    signature: 'GENESIS',
  };
  const cafeScene: LocalSceneManifest = {
    scene_id: cafeSceneId,
    scene_name: 'Mosslight Cafe Demo Scene',
    scene_type: 'CAFE',
    valid_from: Date.now(),
    valid_until: 0,
    map_chunk_refs: [cafeChunk.chunk_id],
    local_artist_pack_refs: [mosslightPack.pack_id, neonPack.pack_id],
    encounter_table_refs: [cafeTable.encounter_table_id],
    event_item_refs: ['berry'],
    battle_ruleset: RULESET.ruleset_version,
    signature: 'GENESIS',
  };
  db.scenes.push(meadowScene, cafeScene);

  // announce the packs on the world feed
  for (const pack of [mosslightPack, neonPack]) {
    addFeedPost(db, {
      post_type: 'ARTIST_PACK_RELEASE',
      title: `New artist pack: ${pack.pack_name}`,
      asset_refs: [pack.pack_id],
      creature_refs: [],
      compact_payload: {
        pack_id: pack.pack_id,
        pack_name: pack.pack_name,
        artist: pack.artist_display_name,
        species_count: pack.species_refs.length,
        human_made_declaration: pack.human_made_declaration,
      },
    });
  }
  console.log(`World: seeded ${db.scenes.length} scenes, ${db.species.length} species, ${db.artist_packs.length} artist packs`);
}

// ---------------------------------------------------------------------------
// Creature migration (old minted creatures get world defaults)
// ---------------------------------------------------------------------------

export function migrateCreatures(db: Db): void {
  for (const creature of db.creatures) {
    if (!creature.species_id) creature.species_id = 'custom';
    if (!creature.care_state) creature.care_state = { ...CARE_DEFAULTS };
    if (!creature.traits) creature.traits = [];
    if (!creature.origin_tags) {
      creature.origin_tags = [
        {
          scene_id: 'local',
          scene_name: 'Local Mint',
          artist_id: creature.owner_player_id,
          discovery_type: 'MINTED',
          discovered_at: creature.created_at,
        },
      ];
    }
  }
}

// ---------------------------------------------------------------------------
// Scene sessions (manual join, temporary IDs)
// ---------------------------------------------------------------------------

export function joinScene(db: Db, sceneCode: string): Result<LocalSceneSession> {
  const scene = db.scenes.find((s) => s.scene_id === sceneCode.trim().toUpperCase());
  if (!scene) return err('scene not found - check the code');
  if (scene.valid_until !== 0 && scene.valid_until < Date.now()) return err('scene has expired');
  // Anonymous handshake: the scene only learns a TEMPORARY id + capabilities.
  const session: LocalSceneSession = {
    session_id: `SES-${randomIdBody()}`,
    scene_id: scene.scene_id,
    temporary_player_id: `TMP-${randomIdBody()}${randomInt(0, 10)}`,
    player_capability_tier: 'browser',
    ruleset_version: scene.battle_ruleset,
    joined_at: Date.now(),
    expires_at: Date.now() + SCENE_SESSION_TTL_MS,
  };
  db.scene_sessions.push(session);
  return { ok: true, value: session };
}

export interface SceneBundle {
  scene: LocalSceneManifest;
  chunks: WorldChunk[];
  tilesets: Tileset[];
  encounter_tables: EncounterTable[];
  artist_packs: ArtistPack[];
  species: Species[];
}

export function sceneBundle(db: Db, sceneId: string): Result<SceneBundle> {
  const scene = db.scenes.find((s) => s.scene_id === sceneId);
  if (!scene) return err('scene not found');
  const chunks = db.chunks.filter((c) => scene.map_chunk_refs.includes(c.chunk_id));
  const tables = db.encounter_tables.filter((t) => scene.encounter_table_refs.includes(t.encounter_table_id));
  const packs = db.artist_packs.filter((p) => scene.local_artist_pack_refs.includes(p.pack_id));
  const speciesIds = new Set(tables.flatMap((t) => t.entries.map((e) => e.species_id)));
  for (const pack of packs) pack.species_refs.forEach((id) => speciesIds.add(id));
  return {
    ok: true,
    value: {
      scene,
      chunks,
      tilesets: db.tilesets.filter((t) => chunks.some((c) => c.tileset_ref === t.tileset_id)),
      encounter_tables: tables,
      artist_packs: packs,
      species: db.species.filter((s) => speciesIds.has(s.species_id)),
    },
  };
}

// ---------------------------------------------------------------------------
// Discovery: observe, catch, collect
// ---------------------------------------------------------------------------

function speciesInScene(db: Db, sceneId: string, speciesId: string): boolean {
  return db.encounter_tables.some(
    (t) => t.scene_id === sceneId && t.entries.some((e) => e.species_id === speciesId),
  );
}

export function observeCreature(db: Db, player: Player, sceneId: string, speciesId: string, signature: string): Result<Species> {
  const species = db.species.find((s) => s.species_id === speciesId);
  if (!species) return err('unknown species');
  if (!speciesInScene(db, sceneId, speciesId)) return err('that species does not appear in this scene');
  const scene = db.scenes.find((s) => s.scene_id === sceneId)!;

  appendLedgerEntry(
    db,
    'CREATURE_DISCOVERED',
    { player_id: player.player_id, species_id: speciesId, scene_id: sceneId, discovery_type: 'OBSERVED' },
    [signature],
  );
  addFeedPost(db, {
    post_type: 'CREATURE_DISCOVERY',
    author_player_id: player.player_id,
    scene_id: sceneId,
    title: `${player.display_name} spotted a wild ${species.name}!`,
    asset_refs: [species.species_id],
    creature_refs: [],
    compact_payload: {
      species_id: species.species_id,
      species_name: species.name,
      type_id: species.type_id,
      rarity_class: species.rarity_class,
      scene_name: scene.scene_name,
    },
  });
  return { ok: true, value: species };
}

const dayBucket = (ts: number) => Math.trunc(ts / 86_400_000);

/** Catch cost for a rarity, honoring the daily free allowance. */
export function catchCost(player: Player, rarity: RarityClass): { cost: number; usesFreeCatch: boolean } {
  const base = WORLD_ECONOMY.catch_cost[rarity] ?? 0;
  if (base === 0) return { cost: 0, usesFreeCatch: false };
  const today = dayBucket(Date.now());
  if ((player.last_free_catch_day ?? -1) < today) return { cost: 0, usesFreeCatch: true };
  return { cost: base, usesFreeCatch: false };
}

export function catchCreature(
  db: Db,
  player: Player,
  input: { scene_id: string; species_id: string; level: number; seed: number },
  signature: string,
): Result<Creature> {
  const species = db.species.find((s) => s.species_id === input.species_id);
  if (!species) return err('unknown species');
  if (!speciesInScene(db, input.scene_id, input.species_id)) {
    return err('that species does not appear in this scene');
  }
  const scene = db.scenes.find((s) => s.scene_id === input.scene_id)!;
  const table = db.encounter_tables.find(
    (t) => t.scene_id === input.scene_id && t.entries.some((e) => e.species_id === input.species_id),
  )!;
  const entry = table.entries.find((e) => e.species_id === input.species_id)!;
  const level = Math.min(Math.max(input.level | 0, entry.min_level), entry.max_level);

  // FINALIZED credits only - pending credits can never be spent.
  const { cost, usesFreeCatch } = catchCost(player, species.rarity_class);
  if (cost > 0) {
    const spend = spendCredits(db, player, cost);
    if (!spend.ok) return err(`${spend.error} (rare catches cost finalized stewardship credits)`);
  } else if (usesFreeCatch) {
    player.last_free_catch_day = dayBucket(Date.now());
  }

  // deterministic individual stats within the species template ranges
  const rng = new Xorshift32(input.seed >>> 0 || 1);
  const rollStat = (range: { min: number; max: number }) =>
    range.min + rng.range(Math.max(1, range.max - range.min + 1));

  let creatureId = formatCreatureId(randomIdBody());
  while (db.creatures.some((c) => c.creature_id === creatureId)) creatureId = formatCreatureId(randomIdBody());

  const origin: OriginTag = {
    scene_id: scene.scene_id,
    scene_name: scene.scene_name,
    artist_id: species.artist_id,
    discovery_type: 'CAUGHT',
    discovered_at: Date.now(),
  };

  const creature: Creature = {
    version: 1,
    creature_id: creatureId,
    owner_player_id: player.player_id,
    species_name: species.name,
    nickname: species.name,
    level,
    xp: 0,
    hp_base: rollStat(species.base_stat_ranges.hp_base),
    attack_base: rollStat(species.base_stat_ranges.attack_base),
    defense_base: rollStat(species.base_stat_ranges.defense_base),
    speed_base: rollStat(species.base_stat_ranges.speed_base),
    type_id: species.type_id,
    move_ids: species.move_compatibility.slice(0, 2),
    sprite_ref: `sprite:${species.name.toLowerCase()}:${fnv1a32Hex(String(input.seed))}`,
    sound_ref: 'stub',
    evolution_stage: 0,
    mint_nonce: db.creatures.length + 1,
    ruleset_version: RULESET.ruleset_version,
    checksum: idDigits(creatureId),
    data_hash: '',
    creator_signature: signature,
    created_at: Date.now(),
    species_id: species.species_id,
    care_state: { ...CARE_DEFAULTS },
    traits: [],
    birth_scene_id: scene.scene_id,
    origin_tags: [origin],
  };
  creature.data_hash = objectDataHash(creature as unknown as Record<string, unknown>);
  db.creatures.push(creature);

  appendLedgerEntry(
    db,
    'CREATURE_DISCOVERED',
    {
      player_id: player.player_id,
      creature_id: creature.creature_id,
      species_id: species.species_id,
      scene_id: scene.scene_id,
      discovery_type: 'CAUGHT',
      cost,
      used_free_catch: usesFreeCatch,
    },
    [signature],
  );
  addFeedPost(db, {
    post_type: 'CREATURE_CAUGHT',
    author_player_id: player.player_id,
    scene_id: scene.scene_id,
    title: `${player.display_name} bonded with a wild ${species.name}!`,
    asset_refs: [species.species_id],
    creature_refs: [creature.creature_id],
    compact_payload: {
      species_name: species.name,
      type_id: species.type_id,
      level,
      rarity_class: species.rarity_class,
      scene_name: scene.scene_name,
      first_bonded_by: player.display_name,
      artist_id: species.artist_id,
    },
  });
  return { ok: true, value: creature };
}

export function collectItem(db: Db, player: Player, sceneId: string, itemId: string, signature: string): Result<Record<string, number>> {
  const scene = db.scenes.find((s) => s.scene_id === sceneId);
  if (!scene) return err('scene not found');
  if (!scene.event_item_refs.includes(itemId)) return err('that item is not found in this scene');
  player.items = player.items ?? {};
  player.items[itemId] = (player.items[itemId] ?? 0) + 1;
  appendLedgerEntry(
    db,
    'ITEM_COLLECTED',
    { player_id: player.player_id, item_id: itemId, scene_id: sceneId, count: player.items[itemId] },
    [signature],
  );
  return { ok: true, value: player.items };
}

// ---------------------------------------------------------------------------
// Home base (placeholder model - no farm editor yet)
// ---------------------------------------------------------------------------

export function getHomeBase(db: Db, player: Player): HomeBase {
  let home = db.home_bases.find((h) => h.owner_player_id === player.player_id);
  if (!home) {
    home = {
      owner_player_id: player.player_id,
      tile_layout: [],
      placed_objects: [],
      active_creature_ids: [],
      habitat_slots: 6,
      decoration_refs: [],
    };
    db.home_bases.push(home);
  }
  // active creatures default to the first N owned
  const owned = db.creatures.filter((c) => c.owner_player_id === player.player_id).map((c) => c.creature_id);
  home.active_creature_ids = owned.slice(0, home.habitat_slots);
  return home;
}

// re-export for the API layer
export { findPlayer, getBalance };
