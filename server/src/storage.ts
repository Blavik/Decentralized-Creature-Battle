/**
 * JSON-file persistence for the MVP. Everything is loaded into memory at
 * startup and written back on change. Fine for LAN-scale prototyping.
 */

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ArtistPack,
  BattleResult,
  ContributionAudit,
  ContributionTask,
  Creature,
  CreditBalance,
  EncounterTable,
  FeedPost,
  HomeBase,
  LedgerEntry,
  Listing,
  LocalSceneManifest,
  LocalSceneSession,
  Move,
  NodeContributionProfile,
  NodeReputation,
  Player,
  Species,
  StorageAssignment,
  Tileset,
  WorldChunk,
} from './types';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = join(__dirname, '..', '..', 'data');

export interface Db {
  players: Player[];
  creatures: Creature[];
  moves: Move[];
  battles: BattleResult[];
  ledger: LedgerEntry[];
  listings: Listing[];
  // ---- Stewardship Network ----
  nodes: NodeContributionProfile[];
  contribution_tasks: ContributionTask[];
  storage_assignments: StorageAssignment[];
  audits: ContributionAudit[];
  reputations: NodeReputation[];
  balances: CreditBalance[];
  // ---- Tiny World ----
  species: Species[];
  artist_packs: ArtistPack[];
  tilesets: Tileset[];
  chunks: WorldChunk[];
  encounter_tables: EncounterTable[];
  scenes: LocalSceneManifest[];
  scene_sessions: LocalSceneSession[];
  feed_posts: FeedPost[];
  home_bases: HomeBase[];
}

const FILES: Record<keyof Db, string> = {
  players: 'players.json',
  creatures: 'creatures.json',
  moves: 'moves.json',
  battles: 'battles.json',
  ledger: 'ledger.json',
  listings: 'market.json',
  nodes: 'stewardship_nodes.json',
  contribution_tasks: 'stewardship_tasks.json',
  storage_assignments: 'stewardship_assignments.json',
  audits: 'stewardship_audits.json',
  reputations: 'stewardship_reputations.json',
  balances: 'balances.json',
  species: 'species.json',
  artist_packs: 'artist_packs.json',
  tilesets: 'world_tilesets.json',
  chunks: 'world_chunks.json',
  encounter_tables: 'world_encounters.json',
  scenes: 'world_scenes.json',
  scene_sessions: 'scene_sessions.json',
  feed_posts: 'feed_posts.json',
  home_bases: 'home_bases.json',
};

function loadFile<T>(dir: string, file: string): T[] {
  const path = join(dir, file);
  if (!existsSync(path)) return [];
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T[];
  } catch (err) {
    console.error(`Failed to parse ${file}, starting empty:`, err);
    return [];
  }
}

export function emptyDb(): Db {
  const db = {} as unknown as Record<string, unknown[]>;
  for (const key of Object.keys(FILES)) db[key] = [];
  return db as unknown as Db;
}

export function loadDb(dir: string = DATA_DIR): Db {
  mkdirSync(dir, { recursive: true });
  const db = {} as unknown as Record<string, unknown[]>;
  for (const key of Object.keys(FILES) as Array<keyof Db>) db[key] = loadFile(dir, FILES[key]);
  return db as unknown as Db;
}

export function saveDb(db: Db, keys?: Array<keyof Db>, dir: string = DATA_DIR): void {
  mkdirSync(dir, { recursive: true });
  for (const key of keys ?? (Object.keys(FILES) as Array<keyof Db>)) {
    writeFileSync(join(dir, FILES[key]), JSON.stringify(db[key], null, 2), 'utf8');
  }
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

export const findPlayer = (db: Db, id: string) => db.players.find((p) => p.player_id === id);
export const findCreature = (db: Db, id: string) => db.creatures.find((c) => c.creature_id === id);
export const findMove = (db: Db, id: string) => db.moves.find((m) => m.move_id === id);
export const findBattle = (db: Db, id: string) => db.battles.find((b) => b.battle_id === id);
export const findListing = (db: Db, id: string) => db.listings.find((l) => l.listing_id === id);
