/** Social battle feed: recent completed battles with replay links. */

import { api } from './api';
import { el, fmtTime } from './state';

export async function renderFeed(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Battle Feed'));
  const feed = await api.feed();
  if (feed.length === 0) {
    container.append(el('div', { class: 'card' }, 'No battles yet. Challenge someone from the Battle tab!'));
    return;
  }
  for (const item of feed) {
    const watch = el('button', { class: 'small' }, '▶ Watch replay');
    watch.addEventListener('click', () => (location.hash = `#/replay/${item.battle_id}`));
    const rematch = el('button', { class: 'small secondary' }, 'Challenge / rematch');
    rematch.addEventListener('click', () => (location.hash = '#/battle'));

    container.append(
      el('div', { class: 'card feed-item' },
        el('div', { style: 'flex:1; min-width:200px' },
          el('div', {},
            el('b', {}, item.creature_a_name), ` (${item.player_a_name}) vs `,
            el('b', {}, item.creature_b_name), ` (${item.player_b_name})`),
          el('div', { class: 'sub', style: 'color:var(--muted); font-size:12.5px' },
            item.winner_name ? `Winner: ${item.winner_name}` : 'Draw',
            ` · ${item.turn_count} turns · ${fmtTime(item.created_at)}`),
          el('div', { class: 'mono' }, `${item.battle_id} · replay ${item.replay_hash.slice(0, 16)}…`),
        ),
        item.verified
          ? el('span', { class: 'tag good' }, '✓ verified')
          : el('span', { class: 'tag bad' }, '✗ unverified'),
        watch,
        rematch,
      ),
    );
  }
}
