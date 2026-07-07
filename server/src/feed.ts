/** Battle feed: newest-first summaries of completed battles. */

import type { Db } from './storage';
import { findCreature, findPlayer } from './storage';
import type { FeedItem } from './types';

export function buildFeed(db: Db, limit = 50): FeedItem[] {
  return [...db.battles]
    .sort((x, y) => y.created_at - x.created_at)
    .slice(0, limit)
    .map((b) => {
      const ca = findCreature(db, b.creature_a_id);
      const cb = findCreature(db, b.creature_b_id);
      const winner = b.winner_creature_id ? findCreature(db, b.winner_creature_id) : null;
      return {
        battle_id: b.battle_id,
        creature_a_id: b.creature_a_id,
        creature_a_name: ca ? ca.nickname : b.creature_a_id,
        creature_b_id: b.creature_b_id,
        creature_b_name: cb ? cb.nickname : b.creature_b_id,
        player_a_name: findPlayer(db, b.player_a_id)?.display_name ?? b.player_a_id,
        player_b_name: findPlayer(db, b.player_b_id)?.display_name ?? b.player_b_id,
        winner_creature_id: b.winner_creature_id,
        winner_name: winner ? winner.nickname : b.winner_creature_id ? b.winner_creature_id : null,
        turn_count: b.turns.length,
        replay_hash: b.replay_hash,
        verified: b.verified,
        created_at: b.created_at,
      };
    });
}
