import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyDb, type Db } from '../server/src/storage';
import { seedWorld, joinScene, sceneBundle, catchCreature, observeCreature, collectItem, migrateCreatures } from '../server/src/world';
import { performCareAction, submitMinigameResult } from '../server/src/care';
import { buildMove, objectDataHash, buildCreature } from '../server/src/minting';
import { getBalance } from '../server/src/economy';
import { validateLedger } from '../server/src/ledger';
import { pickEncounter, rollLevel, totalWeight } from '../shared/encounter';
import { validateFormattedId } from '../shared/luhn';
import { WORLD_ECONOMY } from '../shared/constants';
import type { MoveMintInput } from '../server/src/minting';
import type { Player, Species } from '../shared/types';

const STARTER_MOVES: Array<[string, number]> = [
  ['Tackle', 0], ['Ember Shot', 1], ['Aqua Jet', 2], ['Vine Lash', 3],
  ['Spark', 4], ['Harden', 0], ['Mend', 0], ['Intimidate', 0],
];

function setup(): { db: Db; player: Player } {
  const db = emptyDb();
  const player: Player = {
    player_id: 'PLR-1111-1111-1116',
    display_name: 'Explorer',
    public_key: 'k',
    credits: 0,
    created_at: 1,
  };
  db.players.push(player);
  for (const [name, type_id] of STARTER_MOVES) {
    const input: MoveMintInput = {
      name, type_id, power: name === 'Harden' || name === 'Mend' || name === 'Intimidate' ? 0 : 40,
      accuracy: 100, priority: 0,
      effect_id: name === 'Mend' ? 'HEAL_SELF_SMALL' : name === 'Harden' ? 'BUFF_DEFENSE_SMALL' : name === 'Intimidate' ? 'DEBUFF_ATTACK_SMALL' : 'NONE',
      effect_chance: name === 'Mend' || name === 'Harden' || name === 'Intimidate' ? 100 : 0,
      uses: 20, animation_ref: 'shake',
    };
    db.moves.push(buildMove(db, player.player_id, input, 'sig'));
  }
  seedWorld(db);
  return { db, player };
}

function rareSpecies(db: Db): Species {
  return db.species.find((s) => s.rarity_class === 'rare')!;
}

function sceneFor(db: Db, speciesId: string): string {
  return db.encounter_tables.find((t) => t.entries.some((e) => e.species_id === speciesId))!.scene_id;
}

const TODAY = Math.trunc(Date.now() / 86_400_000);

// ---------------------------------------------------------------------------
// World data validity
// ---------------------------------------------------------------------------

test('seeded scenes reference existing chunks, tables and packs', () => {
  const { db } = setup();
  assert.ok(db.scenes.length >= 2);
  for (const scene of db.scenes) {
    assert.equal(validateFormattedId(scene.scene_id, 'SCN'), true, 'scene id is Luhn-valid');
    for (const chunkId of scene.map_chunk_refs) {
      assert.ok(db.chunks.some((c) => c.chunk_id === chunkId), `chunk ${chunkId} exists`);
    }
    for (const tableId of scene.encounter_table_refs) {
      assert.ok(db.encounter_tables.some((t) => t.encounter_table_id === tableId));
    }
    for (const packId of scene.local_artist_pack_refs) {
      assert.ok(db.artist_packs.some((p) => p.pack_id === packId));
    }
  }
});

test('world chunks are compact, hashed and checksummed', () => {
  const { db } = setup();
  for (const chunk of db.chunks) {
    assert.equal(chunk.tile_ids.length, chunk.width * chunk.height, 'tile count matches dimensions');
    assert.equal(chunk.tile_size_px, 16);
    assert.equal(validateFormattedId(chunk.chunk_id, 'CHK'), true);
    assert.equal(objectDataHash(chunk as unknown as Record<string, unknown>), chunk.data_hash, 'data hash verifies');
    // tampering breaks the hash
    const tampered = { ...chunk, tile_ids: [...chunk.tile_ids] };
    tampered.tile_ids[0] = 99;
    assert.notEqual(objectDataHash(tampered as unknown as Record<string, unknown>), chunk.data_hash);
  }
});

test('species templates validate and reference real moves', () => {
  const { db } = setup();
  assert.ok(db.species.length >= 5);
  for (const species of db.species) {
    assert.equal(validateFormattedId(species.species_id, 'SPC'), true);
    assert.equal(objectDataHash(species as unknown as Record<string, unknown>), species.data_hash);
    assert.ok(species.base_stat_ranges.hp_base.min <= species.base_stat_ranges.hp_base.max);
    for (const moveId of species.move_compatibility) {
      assert.ok(db.moves.some((m) => m.move_id === moveId), `move ${moveId} exists`);
    }
  }
});

// ---------------------------------------------------------------------------
// Encounters
// ---------------------------------------------------------------------------

test('encounter selection is deterministic and weight-ordered', () => {
  const { db } = setup();
  const table = db.encounter_tables[0];
  assert.deepEqual(pickEncounter(table, 7), pickEncounter(table, 7)); // same roll, same pick
  assert.equal(pickEncounter(table, 0), table.entries[0]); // roll 0 -> first entry
  const total = totalWeight(table);
  assert.equal(pickEncounter(table, total - 1), table.entries[table.entries.length - 1]); // last slot -> last entry
  assert.deepEqual(pickEncounter(table, total + 3), pickEncounter(table, 3)); // wraps deterministically
  const entry = table.entries[0];
  const level = rollLevel(entry, 12345);
  assert.ok(level >= entry.min_level && level <= entry.max_level);
});

// ---------------------------------------------------------------------------
// Scene sessions (privacy)
// ---------------------------------------------------------------------------

test('joining a scene creates a temporary anonymous id', () => {
  const { db } = setup();
  const scene = db.scenes[0];
  const joined = joinScene(db, scene.scene_id);
  assert.equal(joined.ok, true);
  if (!joined.ok) return;
  assert.match(joined.value.temporary_player_id, /^TMP-/);
  assert.ok(!db.players.some((p) => p.player_id === joined.value.temporary_player_id), 'temp id is not a real player id');
  assert.ok(joined.value.expires_at > Date.now(), 'session expires');
  assert.equal(joinScene(db, 'SCN-0000-0000-0000').ok, false, 'unknown scene rejected');
});

test('scene bundle exposes only scene-relevant data', () => {
  const { db } = setup();
  const bundle = sceneBundle(db, db.scenes[0].scene_id);
  assert.equal(bundle.ok, true);
  if (!bundle.ok) return;
  assert.ok(bundle.value.chunks.length >= 1);
  assert.ok(bundle.value.species.length >= 1);
});

// ---------------------------------------------------------------------------
// Catching (finalized credits only)
// ---------------------------------------------------------------------------

test('rare catch spends finalized credits (after free allowance is used)', () => {
  const { db, player } = setup();
  const rare = rareSpecies(db);
  const sceneId = sceneFor(db, rare.species_id);
  player.credits = 10;
  player.last_free_catch_day = TODAY; // free catch already used today

  const result = catchCreature(db, player, { scene_id: sceneId, species_id: rare.species_id, level: 5, seed: 42 }, 'sig');
  assert.equal(result.ok, true);
  assert.equal(player.credits, 10 - WORLD_ECONOMY.catch_cost.rare);
  assert.equal(getBalance(db, player).lifetime_spent, WORLD_ECONOMY.catch_cost.rare);
});

test('pending credits can NOT be spent on catching', () => {
  const { db, player } = setup();
  const rare = rareSpecies(db);
  const sceneId = sceneFor(db, rare.species_id);
  player.credits = 0;
  getBalance(db, player).pending_credits = 100; // plenty pending, none finalized
  player.last_free_catch_day = TODAY;

  const result = catchCreature(db, player, { scene_id: sceneId, species_id: rare.species_id, level: 5, seed: 42 }, 'sig');
  assert.equal(result.ok, false);
  assert.equal(getBalance(db, player).pending_credits, 100, 'pending untouched');
  assert.equal(db.creatures.length, 0);
});

test('the daily free allowance lets a new player catch one rare for free', () => {
  const { db, player } = setup();
  const rare = rareSpecies(db);
  const sceneId = sceneFor(db, rare.species_id);
  player.credits = 0;

  const first = catchCreature(db, player, { scene_id: sceneId, species_id: rare.species_id, level: 5, seed: 1 }, 'sig');
  assert.equal(first.ok, true, 'free daily catch works with zero credits');
  const second = catchCreature(db, player, { scene_id: sceneId, species_id: rare.species_id, level: 5, seed: 2 }, 'sig');
  assert.equal(second.ok, false, 'second rare catch requires finalized credits');
});

test('caught creatures carry origin tags, care stats and species link', () => {
  const { db, player } = setup();
  const rare = rareSpecies(db);
  const sceneId = sceneFor(db, rare.species_id);
  player.credits = 20; // so the second (paid) catch below also succeeds
  const result = catchCreature(db, player, { scene_id: sceneId, species_id: rare.species_id, level: 6, seed: 7 }, 'sig');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const creature = result.value;
  assert.equal(creature.species_id, rare.species_id);
  assert.equal(creature.origin_tags![0].discovery_type, 'CAUGHT');
  assert.equal(creature.origin_tags![0].scene_id, sceneId);
  assert.ok(creature.care_state);
  assert.ok(creature.hp_base >= rare.base_stat_ranges.hp_base.min);
  assert.ok(creature.hp_base <= rare.base_stat_ranges.hp_base.max);
  // same seed -> same rolled stats (deterministic individuals)
  const again = catchCreature(db, player, { scene_id: sceneId, species_id: rare.species_id, level: 6, seed: 7 }, 'sig');
  assert.equal(again.ok, true);
  if (again.ok) assert.equal(again.value.hp_base, creature.hp_base);
});

test('discovery and catches create world feed posts', () => {
  const { db, player } = setup();
  const packPosts = db.feed_posts.filter((p) => p.post_type === 'ARTIST_PACK_RELEASE');
  assert.equal(packPosts.length, 2, 'seeded artist pack release posts');

  const rare = rareSpecies(db);
  const sceneId = sceneFor(db, rare.species_id);
  observeCreature(db, player, sceneId, rare.species_id, 'sig');
  assert.ok(db.feed_posts.some((p) => p.post_type === 'CREATURE_DISCOVERY'));
  catchCreature(db, player, { scene_id: sceneId, species_id: rare.species_id, level: 5, seed: 3 }, 'sig');
  assert.ok(db.feed_posts.some((p) => p.post_type === 'CREATURE_CAUGHT'));
});

// ---------------------------------------------------------------------------
// Care
// ---------------------------------------------------------------------------

function playerCreature(db: Db, player: Player) {
  const creature = buildCreature(db, player.player_id, {
    species_name: 'Testmon', nickname: 'Buddy', type_id: 0,
    hp_base: 80, attack_base: 70, defense_base: 70, speed_base: 70,
    move_ids: [db.moves[0].move_id], sprite_ref: '',
  }, 'sig');
  db.creatures.push(creature);
  migrateCreatures(db); // gives it default care stats like legacy creatures
  return creature;
}

test('care actions apply deltas, clamp 0-100, and are ledgered', () => {
  const { db, player } = setup();
  const creature = playerCreature(db, player);
  creature.care_state!.hunger = 90;

  const feed = performCareAction(db, player, creature.creature_id, 'FEED', 'sig');
  assert.equal(feed.ok, true);
  assert.equal(creature.care_state!.hunger, 100, 'clamped at 100, not 120');
  assert.ok(db.ledger.some((e) => e.type === 'CREATURE_CARE_ACTION'));

  creature.care_state!.energy = 100;
  const train = performCareAction(db, player, creature.creature_id, 'TRAIN', 'sig');
  assert.equal(train.ok, true);
  assert.equal(creature.care_state!.energy, 75);
  assert.ok(creature.xp > 0, 'training grants xp');
  assert.ok(db.ledger.some((e) => e.type === 'CREATURE_XP_GRANTED'));
});

test('tired creatures refuse energy-costly actions', () => {
  const { db, player } = setup();
  const creature = playerCreature(db, player);
  creature.care_state!.energy = 5;
  const result = performCareAction(db, player, creature.creature_id, 'TRAIN', 'sig');
  assert.equal(result.ok, false);
  const rest = performCareAction(db, player, creature.creature_id, 'REST', 'sig');
  assert.equal(rest.ok, true, 'REST always allowed');
  assert.equal(creature.care_state!.energy, 45);
});

test('care actions validate ownership and action type', () => {
  const { db, player } = setup();
  const stranger: Player = { player_id: 'PLR-2222-2222-2220', display_name: 'S', public_key: 'k', credits: 0, created_at: 1 };
  db.players.push(stranger);
  const creature = playerCreature(db, player);
  assert.equal(performCareAction(db, stranger, creature.creature_id, 'FEED', 'sig').ok, false);
  assert.equal(performCareAction(db, player, creature.creature_id, 'HACK' as never, 'sig').ok, false);
});

// ---------------------------------------------------------------------------
// Minigame
// ---------------------------------------------------------------------------

test('minigame results are validated and reward xp/bond', () => {
  const { db, player } = setup();
  const creature = playerCreature(db, player);
  const bondBefore = creature.care_state!.bond;

  const result = submitMinigameResult(db, player, { creature_id: creature.creature_id, score: 4, seed: 999 }, 'sig');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.result.reward_xp, 4 * WORLD_ECONOMY.minigame_xp_per_hit);
  assert.equal(creature.xp, result.value.result.reward_xp);
  assert.ok(creature.care_state!.bond > bondBefore);
  assert.ok(result.value.result.checksum.length > 0, 'result is hashable');
  assert.ok(db.feed_posts.some((p) => p.post_type === 'MINIGAME_SCORE'), 'good scores hit the feed');
});

test('impossible minigame scores are rejected', () => {
  const { db, player } = setup();
  const creature = playerCreature(db, player);
  const cheat = submitMinigameResult(db, player, { creature_id: creature.creature_id, score: 999, seed: 1 }, 'sig');
  assert.equal(cheat.ok, false);
  assert.equal(creature.xp, 0);
});

// ---------------------------------------------------------------------------
// Items + ledger integrity
// ---------------------------------------------------------------------------

test('items can be collected and the ledger stays valid after everything', () => {
  const { db, player } = setup();
  const scene = db.scenes[0];
  const collected = collectItem(db, player, scene.scene_id, 'berry', 'sig');
  assert.equal(collected.ok, true);
  assert.equal(player.items!.berry, 1);

  const creature = playerCreature(db, player);
  performCareAction(db, player, creature.creature_id, 'FEED', 'sig'); // consumes the berry
  assert.equal(player.items!.berry, 0);
  performCareAction(db, player, creature.creature_id, 'PLAY', 'sig');
  submitMinigameResult(db, player, { creature_id: creature.creature_id, score: 3, seed: 5 }, 'sig');
  const rare = rareSpecies(db);
  catchCreature(db, player, { scene_id: sceneFor(db, rare.species_id), species_id: rare.species_id, level: 5, seed: 9 }, 'sig');

  const status = validateLedger(db);
  assert.equal(status.valid, true, status.error);
});
