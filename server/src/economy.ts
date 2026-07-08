/**
 * Simulated contribution credits + progression (XP, level-ups, nicknames)
 * and the mock marketplace. All spending is validated server-side.
 */

import type { Db } from './storage';
import { findCreature, findListing, findMove, findPlayer } from './storage';
import type { Creature, CreditBalance, Listing, Player } from './types';
import {
  CONTRIBUTION_REWARD,
  CONTRIBUTION_TASKS,
  RULESET,
  levelUpCost,
} from '../../shared/constants';
import { appendLedgerEntry } from './ledger';
import { formatListingId } from '../../shared/luhn';
import { randomIdBody } from './crypto';
import { randomInt } from 'node:crypto';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const err = (error: string): { ok: false; error: string } => ({ ok: false, error });

// ---------------------------------------------------------------------------
// Credit balances (finalized vs pending)
//
// Player.credits IS the finalized (spendable) balance - the CreditBalance
// record tracks pending credits and lifetime totals, and mirrors
// finalized_credits for the API. Pending credits are NEVER spendable; they
// only become finalized when a stewardship audit passes (stewardship.ts).
// ---------------------------------------------------------------------------

export function getBalance(db: Db, player: Player): CreditBalance {
  let balance = db.balances.find((b) => b.player_id === player.player_id);
  if (!balance) {
    balance = {
      player_id: player.player_id,
      finalized_credits: player.credits,
      pending_credits: 0,
      lifetime_earned: player.credits,
      lifetime_spent: 0,
    };
    db.balances.push(balance);
  }
  balance.finalized_credits = player.credits; // keep the mirror honest
  return balance;
}

/** Add FINALIZED credits (instant grants: legacy contribute, market sales). */
export function grantFinalized(db: Db, player: Player, amount: number): void {
  player.credits += amount;
  const balance = getBalance(db, player);
  balance.lifetime_earned += amount;
  balance.finalized_credits = player.credits;
}

// ---------------------------------------------------------------------------
// Contribution
// ---------------------------------------------------------------------------

/**
 * LEGACY quick contribution button ("Quick Simulated Contribution"). Grants
 * finalized credits instantly - kept as a demo shortcut. The Stewardship
 * Network (stewardship.ts) is the real model: pending credits + audits.
 */
export function contribute(db: Db, player: Player, signature: string): { task: string; reward: number } {
  const task = CONTRIBUTION_TASKS[randomInt(0, CONTRIBUTION_TASKS.length)];
  grantFinalized(db, player, CONTRIBUTION_REWARD);
  appendLedgerEntry(
    db,
    'CONTRIBUTION_RECORDED',
    { player_id: player.player_id, task, reward: CONTRIBUTION_REWARD, balance: player.credits },
    [signature],
  );
  return { task, reward: CONTRIBUTION_REWARD };
}

/**
 * Spend FINALIZED credits with server-side validation. Pending credits are
 * not touched here and can never be spent.
 */
export function spendCredits(db: Db, player: Player, amount: number): Result<number> {
  if (amount < 0) return err('negative amount');
  if (player.credits < amount) {
    return err(`not enough credits: need ${amount}, have ${player.credits}`);
  }
  player.credits -= amount;
  const balance = getBalance(db, player);
  balance.lifetime_spent += amount;
  balance.finalized_credits = player.credits;
  return { ok: true, value: player.credits };
}

// ---------------------------------------------------------------------------
// Progression
// ---------------------------------------------------------------------------

export function levelUpCreature(db: Db, player: Player, creatureId: string, signature: string): Result<Creature> {
  const creature = findCreature(db, creatureId);
  if (!creature) return err('creature not found');
  if (creature.owner_player_id !== player.player_id) return err('you do not own this creature');
  if (creature.level >= RULESET.max_level) return err('already max level');
  const cost = levelUpCost(creature.level);
  const spend = spendCredits(db, player, cost);
  if (!spend.ok) return spend;
  creature.level += 1;
  appendLedgerEntry(
    db,
    'CREATURE_UPDATED',
    { creature_id: creature.creature_id, player_id: player.player_id, change: 'level_up', level: creature.level, cost },
    [signature],
  );
  return { ok: true, value: creature };
}

export function renameCreature(db: Db, player: Player, creatureId: string, nickname: string, signature: string): Result<Creature> {
  const creature = findCreature(db, creatureId);
  if (!creature) return err('creature not found');
  if (creature.owner_player_id !== player.player_id) return err('you do not own this creature');
  const name = String(nickname).trim();
  if (name.length < 1 || name.length > 24) return err('nickname must be 1-24 chars');
  const cost = 2;
  const spend = spendCredits(db, player, cost);
  if (!spend.ok) return spend;
  creature.nickname = name;
  appendLedgerEntry(
    db,
    'CREATURE_UPDATED',
    { creature_id: creature.creature_id, player_id: player.player_id, change: 'nickname', nickname: name, cost },
    [signature],
  );
  return { ok: true, value: creature };
}

export function assignMoves(db: Db, player: Player, creatureId: string, moveIds: string[], signature: string): Result<Creature> {
  const creature = findCreature(db, creatureId);
  if (!creature) return err('creature not found');
  if (creature.owner_player_id !== player.player_id) return err('you do not own this creature');
  if (!Array.isArray(moveIds) || moveIds.length < 1 || moveIds.length > RULESET.max_moves_per_creature) {
    return err(`must assign 1-${RULESET.max_moves_per_creature} moves`);
  }
  if (new Set(moveIds).size !== moveIds.length) return err('duplicate move ids');
  for (const id of moveIds) {
    if (!findMove(db, id)) return err(`move ${id} does not exist`);
  }
  creature.move_ids = [...moveIds];
  appendLedgerEntry(
    db,
    'MOVE_ASSIGNED',
    { creature_id: creature.creature_id, player_id: player.player_id, move_ids: creature.move_ids },
    [signature],
  );
  return { ok: true, value: creature };
}

// ---------------------------------------------------------------------------
// Marketplace (mock - credits only, no real money)
// ---------------------------------------------------------------------------

export function createListing(
  db: Db,
  seller: Player,
  assetType: 'creature' | 'move',
  assetId: string,
  price: number,
  signature: string,
): Result<Listing> {
  if (!Number.isInteger(price) || price < 1 || price > 100000) return err('price must be 1-100000 credits');
  if (assetType === 'creature') {
    const c = findCreature(db, assetId);
    if (!c) return err('creature not found');
    if (c.owner_player_id !== seller.player_id) return err('you do not own this creature');
  } else if (assetType === 'move') {
    const m = findMove(db, assetId);
    if (!m) return err('move not found');
    if (m.creator_player_id !== seller.player_id) return err('you do not own this move');
  } else {
    return err('asset_type must be creature or move');
  }
  if (db.listings.some((l) => l.status === 'ACTIVE' && l.asset_id === assetId)) {
    return err('asset already listed');
  }
  let id = formatListingId(randomIdBody());
  while (db.listings.some((l) => l.listing_id === id)) id = formatListingId(randomIdBody());
  const listing: Listing = {
    listing_id: id,
    seller_player_id: seller.player_id,
    asset_type: assetType,
    asset_id: assetId,
    price_credits: price,
    status: 'ACTIVE',
    created_at: Date.now(),
  };
  db.listings.push(listing);
  appendLedgerEntry(
    db,
    'TRANSFER_RECORDED',
    { action: 'LISTED', listing_id: id, player_id: seller.player_id, asset_type: assetType, asset_id: assetId, price_credits: price },
    [signature],
  );
  return { ok: true, value: listing };
}

export function buyListing(db: Db, buyer: Player, listingId: string, signature: string): Result<Listing> {
  const listing = findListing(db, listingId);
  if (!listing) return err('listing not found');
  if (listing.status !== 'ACTIVE') return err(`listing is ${listing.status}`);
  if (listing.seller_player_id === buyer.player_id) return err('cannot buy your own listing');
  const seller = findPlayer(db, listing.seller_player_id);
  if (!seller) return err('seller not found');

  const spend = spendCredits(db, buyer, listing.price_credits);
  if (!spend.ok) return spend;
  grantFinalized(db, seller, listing.price_credits);

  // transfer ownership
  if (listing.asset_type === 'creature') {
    const c = findCreature(db, listing.asset_id);
    if (c) c.owner_player_id = buyer.player_id;
  } else {
    const m = findMove(db, listing.asset_id);
    if (m) m.creator_player_id = buyer.player_id;
  }
  listing.status = 'SOLD';

  appendLedgerEntry(
    db,
    'TRANSFER_RECORDED',
    {
      action: 'SOLD',
      listing_id: listing.listing_id,
      asset_type: listing.asset_type,
      asset_id: listing.asset_id,
      seller_player_id: seller.player_id,
      buyer_player_id: buyer.player_id,
      price_credits: listing.price_credits,
    },
    [signature],
  );
  return { ok: true, value: listing };
}

export function cancelListing(db: Db, seller: Player, listingId: string, signature: string): Result<Listing> {
  const listing = findListing(db, listingId);
  if (!listing) return err('listing not found');
  if (listing.seller_player_id !== seller.player_id) return err('not your listing');
  if (listing.status !== 'ACTIVE') return err(`listing is ${listing.status}`);
  listing.status = 'CANCELLED';
  appendLedgerEntry(
    db,
    'TRANSFER_RECORDED',
    { action: 'CANCELLED', listing_id: listing.listing_id, player_id: seller.player_id },
    [signature],
  );
  return { ok: true, value: listing };
}
