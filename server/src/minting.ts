/**
 * Creature and move minting: validation rules + object construction.
 * The server is the authority on rule enforcement for the MVP.
 */

import type { Db } from './storage';
import { findMove, findPlayer } from './storage';
import type { AnimationRef, Creature, EffectId, Move } from './types';
import {
  ALLOWED_EFFECTS,
  ANIMATION_REFS,
  MOVE_LIMITS,
  RULESET,
  STAT_LIMITS,
  TYPE_NAMES,
} from '../../shared/constants';
import { formatCreatureId, formatMoveId, idDigits, validateFormattedId } from '../../shared/luhn';
import { sha256Hex, randomIdBody } from './crypto';
import { stableStringify } from '../../shared/stableJson';

export interface CreatureMintInput {
  species_name: string;
  nickname: string;
  type_id: number;
  hp_base: number;
  attack_base: number;
  defense_base: number;
  speed_base: number;
  move_ids: string[];
  sprite_ref: string;
}

export interface MoveMintInput {
  name: string;
  type_id: number;
  power: number;
  accuracy: number;
  priority: number;
  effect_id: EffectId;
  effect_chance: number;
  uses: number;
  animation_ref: AnimationRef;
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const inRange = (v: unknown, lo: number, hi: number) => isInt(v) && v >= lo && v <= hi;
const validName = (s: unknown): s is string =>
  typeof s === 'string' && s.trim().length >= 1 && s.length <= 24;

/** Content hash of a minted object: everything except data_hash + signature. */
export function objectDataHash(obj: Record<string, unknown>): string {
  const { data_hash: _dh, creator_signature: _cs, ...rest } = obj;
  return sha256Hex(stableStringify(rest));
}

export function validateCreatureMint(db: Db, ownerId: string, input: CreatureMintInput): string[] {
  const errors: string[] = [];
  if (!findPlayer(db, ownerId)) errors.push('owner does not exist');
  if (!validName(input.species_name)) errors.push('species_name must be 1-24 chars');
  if (!validName(input.nickname)) errors.push('nickname must be 1-24 chars');
  if (!inRange(input.type_id, 0, TYPE_NAMES.length - 1)) errors.push('invalid type_id');

  for (const [stat, lim] of Object.entries(STAT_LIMITS)) {
    const v = input[stat as keyof typeof STAT_LIMITS];
    if (!inRange(v, lim.min, lim.max)) errors.push(`${stat} must be ${lim.min}-${lim.max}`);
  }
  const budget = (input.hp_base | 0) + (input.attack_base | 0) + (input.defense_base | 0) + (input.speed_base | 0);
  if (budget > RULESET.max_stat_budget) {
    errors.push(`total base stat budget ${budget} exceeds ${RULESET.max_stat_budget}`);
  }

  if (!Array.isArray(input.move_ids) || input.move_ids.length < 1) {
    errors.push('creature needs at least 1 move');
  } else {
    if (input.move_ids.length > RULESET.max_moves_per_creature) {
      errors.push(`max ${RULESET.max_moves_per_creature} moves`);
    }
    if (new Set(input.move_ids).size !== input.move_ids.length) errors.push('duplicate move_ids');
    for (const id of input.move_ids) {
      if (!validateFormattedId(id, 'MOV')) errors.push(`move id ${id} fails Luhn/format check`);
      else if (!findMove(db, id)) errors.push(`move ${id} does not exist`);
    }
  }
  return errors;
}

export function buildCreature(
  db: Db,
  ownerId: string,
  input: CreatureMintInput,
  creatorSignature: string,
): Creature {
  let id = formatCreatureId(randomIdBody());
  while (db.creatures.some((c) => c.creature_id === id)) id = formatCreatureId(randomIdBody());

  const creature: Creature = {
    version: 1,
    creature_id: id,
    owner_player_id: ownerId,
    species_name: input.species_name.trim(),
    nickname: input.nickname.trim(),
    level: 1,
    xp: 0,
    hp_base: input.hp_base,
    attack_base: input.attack_base,
    defense_base: input.defense_base,
    speed_base: input.speed_base,
    type_id: input.type_id,
    move_ids: [...input.move_ids],
    sprite_ref: input.sprite_ref || `sprite:${idDigits(id)}`,
    sound_ref: 'stub',
    evolution_stage: 0,
    mint_nonce: db.creatures.length + 1,
    ruleset_version: RULESET.ruleset_version,
    checksum: idDigits(id),
    data_hash: '',
    creator_signature: creatorSignature,
    created_at: Date.now(),
  };
  creature.data_hash = objectDataHash(creature as unknown as Record<string, unknown>);
  return creature;
}

export function validateMoveMint(db: Db, creatorId: string, input: MoveMintInput): string[] {
  const errors: string[] = [];
  if (!findPlayer(db, creatorId)) errors.push('creator does not exist');
  if (!validName(input.name)) errors.push('name must be 1-24 chars');
  if (!inRange(input.type_id, 0, TYPE_NAMES.length - 1)) errors.push('invalid type_id');
  for (const [field, lim] of Object.entries(MOVE_LIMITS)) {
    const v = input[field as keyof typeof MOVE_LIMITS];
    if (!inRange(v, lim.min, lim.max)) errors.push(`${field} must be ${lim.min}..${lim.max}`);
  }
  if (!ALLOWED_EFFECTS.includes(input.effect_id)) errors.push('invalid effect_id');
  if (!ANIMATION_REFS.includes(input.animation_ref)) errors.push('invalid animation_ref');
  // status moves must do something
  if (input.power === 0 && input.effect_id === 'NONE') {
    errors.push('a move needs power > 0 or an effect');
  }
  return errors;
}

export function buildMove(
  db: Db,
  creatorId: string,
  input: MoveMintInput,
  creatorSignature: string,
): Move {
  let id = formatMoveId(randomIdBody());
  while (db.moves.some((m) => m.move_id === id)) id = formatMoveId(randomIdBody());

  const move: Move = {
    version: 1,
    move_id: id,
    creator_player_id: creatorId,
    name: input.name.trim(),
    type_id: input.type_id,
    power: input.power,
    accuracy: input.accuracy,
    priority: input.priority,
    effect_id: input.effect_id,
    effect_chance: input.effect_chance,
    uses: input.uses,
    animation_ref: input.animation_ref,
    sound_ref: 'stub',
    mint_nonce: db.moves.length + 1,
    ruleset_version: RULESET.ruleset_version,
    checksum: idDigits(id),
    data_hash: '',
    creator_signature: creatorSignature,
    created_at: Date.now(),
  };
  move.data_hash = objectDataHash(move as unknown as Record<string, unknown>);
  return move;
}

/** Verify a stored object's data_hash still matches its content. */
export function verifyObjectHash(obj: { data_hash: string }): boolean {
  return objectDataHash(obj as unknown as Record<string, unknown>) === obj.data_hash;
}
