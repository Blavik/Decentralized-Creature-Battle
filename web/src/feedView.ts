/**
 * World Feed: compact, game-native playable posts (battles, discoveries,
 * catches, care milestones, minigame scores, artist pack releases…).
 * Posts are structured data, never video.
 */

import { api } from './api';
import { el, fmtTime } from './state';
import type { FeedPost } from '../../shared/types';
import { TYPE_NAMES } from '../../shared/constants';
import { makeSprite } from './renderer';

const POST_ICONS: Record<string, string> = {
  BATTLE_REPLAY: '⚔',
  CREATURE_DISCOVERY: '👁',
  CREATURE_CAUGHT: '✨',
  CARE_MILESTONE: '💞',
  MINIGAME_SCORE: '⏱',
  EVOLUTION_MOMENT: '🌟',
  ARTIST_PACK_RELEASE: '🎨',
  LOCAL_SCENE_EVENT: '📍',
  MARKET_LISTING: '🏷',
  FRIEND_CHALLENGE: '🤝',
};

export async function renderFeed(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'World Feed'));
  const posts = await api.feedPosts();
  if (posts.length === 0) {
    container.append(el('div', { class: 'card' }, 'Nothing has happened yet. Explore, battle, or care for a creature!'));
    return;
  }
  for (const post of posts) {
    container.append(postCard(post));
  }
}

function postCard(post: FeedPost): HTMLElement {
  const payload = post.compact_payload as Record<string, unknown>;
  const icon = POST_ICONS[post.post_type] ?? '•';
  const body = el('div', { style: 'flex:1; min-width:200px' },
    el('div', {}, el('b', {}, `${icon} ${post.title}`)),
    el('div', { style: 'color:var(--muted); font-size:12.5px' },
      `${post.post_type} · ${fmtTime(post.created_at)}`),
  );
  const extras: Array<Node | string> = [];

  switch (post.post_type) {
    case 'BATTLE_REPLAY': {
      const watch = el('button', { class: 'small' }, '▶ Watch replay');
      watch.addEventListener('click', () => (location.hash = `#/replay/${post.battle_id}`));
      extras.push(
        el('span', { class: payload.verified ? 'tag good' : 'tag bad' }, payload.verified ? '✓ verified' : '✗ unverified'),
        el('span', { class: 'tag' }, `${payload.turn_count} turns`),
        watch,
      );
      break;
    }
    case 'CREATURE_DISCOVERY':
    case 'CREATURE_CAUGHT': {
      const name = String(payload.species_name ?? '');
      const typeId = Number(payload.type_id ?? 0);
      const sprite = makeSprite(`species:${name}:0`, typeId, 4);
      sprite.className = 'sprite-preview';
      extras.push(
        sprite,
        el('span', { class: 'tag' }, TYPE_NAMES[typeId] ?? '?'),
        el('span', { class: payload.rarity_class === 'rare' ? 'tag bad' : 'tag' }, String(payload.rarity_class ?? '')),
        el('span', { class: 'tag' }, `📍 ${payload.scene_name ?? ''}`),
      );
      if (post.post_type === 'CREATURE_CAUGHT') {
        extras.push(el('span', { class: 'tag good' }, `Lv ${payload.level} · bonded by ${payload.first_bonded_by}`));
      }
      break;
    }
    case 'MINIGAME_SCORE':
      extras.push(
        el('span', { class: 'tag good' }, `${payload.score}/${payload.max_score}`),
        el('span', { class: 'tag' }, `+${payload.reward_xp} XP`),
      );
      break;
    case 'CARE_MILESTONE':
      extras.push(el('span', { class: 'tag good' }, `bond ${payload.milestone}`));
      break;
    case 'ARTIST_PACK_RELEASE': {
      const view = el('button', { class: 'small secondary' }, 'View packs');
      view.addEventListener('click', () => (location.hash = '#/artist-packs'));
      extras.push(
        el('span', { class: 'tag good' }, '✋ human-made'),
        el('span', { class: 'tag' }, `${payload.species_count} species`),
        view,
      );
      break;
    }
    default:
      break;
  }

  return el('div', { class: 'card feed-item' }, body, ...extras);
}
