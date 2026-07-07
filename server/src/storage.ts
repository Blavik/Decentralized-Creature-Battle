/**
 * JSON-file persistence for the MVP. Everything is loaded into memory at
 * startup and written back on change. Fine for LAN-scale prototyping.
 */

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BattleResult, Creature, LedgerEntry, Listing, Move, Player } from './types';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = join(__dirname, '..', '..', 'data');

export interface Db {
  players: Player[];
  creatures: Creature[];
  moves: Move[];
  battles: BattleResult[];
  ledger: LedgerEntry[];
  listings: Listing[];
}

const FILES: Record<keyof Db, string> = {
  players: 'players.json',
  creatures: 'creatures.json',
  moves: 'moves.json',
  battles: 'battles.json',
  ledger: 'ledger.json',
  listings: 'market.json',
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

export function loadDb(dir: string = DATA_DIR): Db {
  mkdirSync(dir, { recursive: true });
  return {
    players: loadFile(dir, FILES.players),
    creatures: loadFile(dir, FILES.creatures),
    moves: loadFile(dir, FILES.moves),
    battles: loadFile(dir, FILES.battles),
    ledger: loadFile(dir, FILES.ledger),
    listings: loadFile(dir, FILES.listings),
  };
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
