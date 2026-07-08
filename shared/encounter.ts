/**
 * Deterministic encounter selection - shared by the client (to roll
 * encounters while exploring) and the server/tests (to validate them).
 */

import type { EncounterEntry, EncounterTable } from './worldTypes';

/** Total integer weight of a table. */
export function totalWeight(table: EncounterTable): number {
  return table.entries.reduce((sum, e) => sum + e.weight, 0);
}

/**
 * Pick an entry with a roll in [0, totalWeight). Deterministic: the same
 * roll against the same table always picks the same entry.
 */
export function pickEncounter(table: EncounterTable, roll: number): EncounterEntry | null {
  const total = totalWeight(table);
  if (total <= 0 || table.entries.length === 0) return null;
  let r = ((roll % total) + total) % total;
  for (const entry of table.entries) {
    if (r < entry.weight) return entry;
    r -= entry.weight;
  }
  return table.entries[table.entries.length - 1];
}

/** Deterministic level within an entry's range for a given roll. */
export function rollLevel(entry: EncounterEntry, roll: number): number {
  const span = Math.max(1, entry.max_level - entry.min_level + 1);
  return entry.min_level + (((roll % span) + span) % span);
}
