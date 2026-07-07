/** Mock marketplace: list/buy/cancel with contribution credits. */

import { api } from './api';
import { el, toast, toastError } from './state';
import { getIdentity } from './wallet';

export async function renderMarket(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Marketplace'));
  container.append(
    el('p', { class: 'hint' },
      'Mock trading with contribution credits - no real money. List assets from My Creatures / Moves.'),
  );
  const identity = getIdentity();
  const [listings, players, creatures, moves] = await Promise.all([
    api.market(), api.players(), api.creatures(), api.moves(),
  ]);
  const me = players.find((p) => p.player_id === identity?.player_id);
  container.append(el('p', { class: 'hint' }, `Your credits: ${me?.credits ?? 0}`));

  const active = listings.filter((l) => l.status === 'ACTIVE');
  if (active.length === 0) {
    container.append(el('div', { class: 'card' }, 'Nothing for sale right now.'));
  }

  const nameOf = (l: (typeof listings)[number]) =>
    l.asset_type === 'creature'
      ? creatures.find((c) => c.creature_id === l.asset_id)?.nickname ?? l.asset_id
      : moves.find((m) => m.move_id === l.asset_id)?.name ?? l.asset_id;

  const rerender = () => { container.innerHTML = ''; renderMarket(container); };

  for (const listing of active) {
    const seller = players.find((p) => p.player_id === listing.seller_player_id);
    const action = el('div', {});
    if (identity && listing.seller_player_id === identity.player_id) {
      const cancel = el('button', { class: 'small danger' }, 'Cancel');
      cancel.addEventListener('click', async () => {
        try { await api.marketCancel(listing.listing_id); toast('Listing cancelled'); rerender(); }
        catch (err) { toastError(err); }
      });
      action.append(cancel);
    } else if (identity) {
      const buy = el('button', { class: 'small' }, `Buy for ${listing.price_credits} cr`);
      buy.addEventListener('click', async () => {
        try {
          const res = await api.marketBuy(listing.listing_id);
          toast(`Bought! You now have ${res.credits} credits`);
          rerender();
        } catch (err) { toastError(err); }
      });
      action.append(buy);
    }
    container.append(
      el('div', { class: 'card feed-item' },
        el('div', { style: 'flex:1; min-width:180px' },
          el('div', {}, el('b', {}, nameOf(listing)), ` `, el('span', { class: 'tag' }, listing.asset_type)),
          el('div', { class: 'mono' }, `${listing.asset_id} · seller: ${seller?.display_name ?? '?'}`),
        ),
        el('b', {}, `${listing.price_credits} cr`),
        action,
      ),
    );
  }

  const history = listings.filter((l) => l.status !== 'ACTIVE').slice(-10).reverse();
  if (history.length) {
    const tbl = el('table', {}, el('tr', {}, el('th', {}, 'Asset'), el('th', {}, 'Price'), el('th', {}, 'Status')));
    for (const l of history) {
      tbl.append(el('tr', {},
        el('td', {}, nameOf(l)),
        el('td', {}, `${l.price_credits} cr`),
        el('td', {}, el('span', { class: l.status === 'SOLD' ? 'tag good' : 'tag' }, l.status)),
      ));
    }
    container.append(el('div', { class: 'card' }, el('h2', {}, 'History'), tbl));
  }
}
