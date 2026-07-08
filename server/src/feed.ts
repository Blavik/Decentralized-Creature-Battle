/** Battle feed + the general World Feed (compact playable posts, not video). */

import type { Db } from './storage';
import { findCreature, findPlayer } from './storage';
import type { FeedItem, FeedPost, FeedPostType } from './types';
import { formatId } from '../../shared/luhn';
import { randomIdBody, sha256Hex } from './crypto';
import { stableStringify } from '../../shared/stableJson';

// ---------------------------------------------------------------------------
// World feed posts
// ---------------------------------------------------------------------------

export interface FeedPostInput {
  post_type: FeedPostType;
  title: string;
  author_player_id?: string;
  scene_id?: string;
  battle_id?: string;
  asset_refs: string[];
  creature_refs: string[];
  compact_payload: Record<string, unknown>;
  signature?: string;
}

export function addFeedPost(db: Db, input: FeedPostInput): FeedPost {
  let id = formatId('PST', randomIdBody());
  while (db.feed_posts.some((p) => p.post_id === id)) id = formatId('PST', randomIdBody());
  const post: FeedPost = {
    post_id: id,
    post_type: input.post_type,
    author_player_id: input.author_player_id,
    scene_id: input.scene_id,
    battle_id: input.battle_id,
    asset_refs: input.asset_refs,
    creature_refs: input.creature_refs,
    title: input.title,
    compact_payload: input.compact_payload,
    created_at: Date.now(),
    data_hash: '',
    signature: input.signature,
  };
  post.data_hash = sha256Hex(
    stableStringify({ ...post, data_hash: undefined, signature: undefined }),
  );
  db.feed_posts.push(post);
  return post;
}

export function worldFeed(db: Db, limit = 60): FeedPost[] {
  return [...db.feed_posts].sort((a, b) => b.created_at - a.created_at).slice(0, limit);
}

// ---------------------------------------------------------------------------
// Legacy battle-only feed (kept for replay listings)
// ---------------------------------------------------------------------------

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
