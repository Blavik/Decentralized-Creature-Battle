import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../server/src/storage';
import {
  contribute,
  spendCredits,
  levelUpCreature,
  createListing,
  buyListing,
  cancelListing,
} from '../server/src/economy';
import { buildCreature, buildMove } from '../server/src/minting';
import { validateLedger } from '../server/src/ledger';
import { CONTRIBUTION_REWARD, levelUpCost } from '../shared/constants';
import type { Player } from '../shared/types';

function setup() {
  const alice: Player = { player_id: 'PLR-1111-1111-1116', display_name: 'Alice', public_key: 'ka', credits: 0, created_at: 1 };
  const bob: Player = { player_id: 'PLR-2222-2222-2220', display_name: 'Bob', public_key: 'kb', credits: 0, created_at: 1 };
  const db: Db = { players: [alice, bob], creatures: [], moves: [], battles: [], ledger: [], listings: [] };
  const move = buildMove(db, alice.player_id, {
    name: 'Jab', type_id: 0, power: 40, accuracy: 100, priority: 0, effect_id: 'NONE', effect_chance: 0, uses: 30, animation_ref: 'shake',
  }, 'sig');
  db.moves.push(move);
  const creature = buildCreature(db, alice.player_id, {
    species_name: 'Tradable', nickname: 'Swappy', type_id: 0,
    hp_base: 80, attack_base: 70, defense_base: 70, speed_base: 70,
    move_ids: [move.move_id], sprite_ref: '',
  }, 'sig');
  db.creatures.push(creature);
  return { db, alice, bob, creature, move };
}

// ---------------------------------------------------------------------------
// Credits
// ---------------------------------------------------------------------------

test('contribution grants credits and records a ledger event', () => {
  const { db, alice } = setup();
  const result = contribute(db, alice, 'sig');
  assert.equal(result.reward, CONTRIBUTION_REWARD);
  assert.equal(alice.credits, CONTRIBUTION_REWARD);
  assert.equal(db.ledger.length, 1);
  assert.equal(db.ledger[0].type, 'CONTRIBUTION_RECORDED');
  assert.equal(validateLedger(db).valid, true);
});

test('cannot spend more credits than owned', () => {
  const { alice } = setup();
  alice.credits = 3;
  const result = spendCredits(alice, 10);
  assert.equal(result.ok, false);
  assert.equal(alice.credits, 3); // unchanged
  const ok = spendCredits(alice, 3);
  assert.equal(ok.ok, true);
  assert.equal(alice.credits, 0);
});

test('negative spend is rejected', () => {
  const { alice } = setup();
  alice.credits = 10;
  assert.equal(spendCredits(alice, -5).ok, false);
  assert.equal(alice.credits, 10);
});

// ---------------------------------------------------------------------------
// Level up
// ---------------------------------------------------------------------------

test('level up spends level*2 credits and bumps level', () => {
  const { db, alice, creature } = setup();
  alice.credits = 10;
  const cost = levelUpCost(creature.level); // level 1 -> 2 credits
  const result = levelUpCreature(db, alice, creature.creature_id, 'sig');
  assert.equal(result.ok, true);
  assert.equal(creature.level, 2);
  assert.equal(alice.credits, 10 - cost);
});

test('level up fails without enough credits', () => {
  const { db, alice, creature } = setup();
  alice.credits = 0;
  const result = levelUpCreature(db, alice, creature.creature_id, 'sig');
  assert.equal(result.ok, false);
  assert.equal(creature.level, 1);
});

test('cannot level up someone else\'s creature', () => {
  const { db, bob, creature } = setup();
  bob.credits = 100;
  const result = levelUpCreature(db, bob, creature.creature_id, 'sig');
  assert.equal(result.ok, false);
});

// ---------------------------------------------------------------------------
// Marketplace
// ---------------------------------------------------------------------------

test('full marketplace flow transfers ownership and credits', () => {
  const { db, alice, bob, creature } = setup();
  bob.credits = 50;

  const listing = createListing(db, alice, 'creature', creature.creature_id, 30, 'sig');
  assert.equal(listing.ok, true);
  if (!listing.ok) return;
  assert.equal(listing.value.status, 'ACTIVE');

  const sale = buyListing(db, bob, listing.value.listing_id, 'sig');
  assert.equal(sale.ok, true);
  assert.equal(creature.owner_player_id, bob.player_id); // ownership moved
  assert.equal(bob.credits, 20); // 50 - 30
  assert.equal(alice.credits, 30); // seller paid
  assert.equal(listing.value.status, 'SOLD');
  assert.equal(validateLedger(db).valid, true);
});

test('buying without enough credits fails and changes nothing', () => {
  const { db, alice, bob, creature } = setup();
  bob.credits = 5;
  const listing = createListing(db, alice, 'creature', creature.creature_id, 30, 'sig');
  assert.equal(listing.ok, true);
  if (!listing.ok) return;
  const sale = buyListing(db, bob, listing.value.listing_id, 'sig');
  assert.equal(sale.ok, false);
  assert.equal(creature.owner_player_id, alice.player_id);
  assert.equal(bob.credits, 5);
  assert.equal(listing.value.status, 'ACTIVE');
});

test('cannot list an asset you do not own', () => {
  const { db, bob, creature } = setup();
  const listing = createListing(db, bob, 'creature', creature.creature_id, 30, 'sig');
  assert.equal(listing.ok, false);
});

test('cannot buy your own listing', () => {
  const { db, alice, creature } = setup();
  alice.credits = 100;
  const listing = createListing(db, alice, 'creature', creature.creature_id, 30, 'sig');
  assert.equal(listing.ok, true);
  if (!listing.ok) return;
  assert.equal(buyListing(db, alice, listing.value.listing_id, 'sig').ok, false);
});

test('cancelled listings cannot be bought', () => {
  const { db, alice, bob, creature } = setup();
  bob.credits = 100;
  const listing = createListing(db, alice, 'creature', creature.creature_id, 30, 'sig');
  assert.equal(listing.ok, true);
  if (!listing.ok) return;
  assert.equal(cancelListing(db, alice, listing.value.listing_id, 'sig').ok, true);
  assert.equal(buyListing(db, bob, listing.value.listing_id, 'sig').ok, false);
});
