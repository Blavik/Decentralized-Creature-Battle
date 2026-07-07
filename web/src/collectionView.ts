/** My Creatures / My Moves screens. */

import { api } from './api';
import { el, toast, toastError } from './state';
import { getIdentity } from './wallet';
import { makeSprite } from './renderer';
import { requireIdentityCard } from './mintView';
import { RULESET, TYPE_NAMES, levelUpCost } from '../../shared/constants';
import { maxHp } from '../../shared/formulas';
import type { Creature, Move } from '../../shared/types';

function moveSummary(move: Move): string {
  return `${move.name} (${TYPE_NAMES[move.type_id]} pow:${move.power} acc:${move.accuracy})`;
}

export async function renderMyCreatures(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'My Creatures'));
  if (!requireIdentityCard(container)) return;
  const identity = getIdentity()!;
  const [creatures, moves, players] = await Promise.all([
    api.creatures(identity.player_id),
    api.moves(),
    api.players(),
  ]);
  const me = players.find((p) => p.player_id === identity.player_id);
  const movesById = new Map(moves.map((m) => [m.move_id, m]));

  container.append(
    el('p', { class: 'hint' }, `Credits: ${me?.credits ?? 0} · Mint more creatures from the Mint tab.`),
  );
  if (creatures.length === 0) {
    container.append(el('div', { class: 'card' }, 'No creatures yet - mint one!'));
    return;
  }

  const rerender = () => {
    container.innerHTML = '';
    renderMyCreatures(container);
  };

  for (const c of creatures) {
    const sprite = makeSprite(c.sprite_ref || c.creature_id, c.type_id, 7);
    sprite.className = 'sprite-preview';

    const levelBtn = el('button', { class: 'small' }, `Level up (${levelUpCost(c.level)} cr)`);
    levelBtn.addEventListener('click', async () => {
      try {
        await api.levelUp(c.creature_id);
        toast(`${c.nickname} is now stronger!`);
        rerender();
      } catch (err) { toastError(err); }
    });

    const renameBtn = el('button', { class: 'small secondary' }, 'Rename (2 cr)');
    renameBtn.addEventListener('click', async () => {
      const name = prompt('New nickname (costs 2 credits):', c.nickname);
      if (!name) return;
      try {
        await api.rename(c.creature_id, name);
        toast('Renamed!');
        rerender();
      } catch (err) { toastError(err); }
    });

    const movesBtn = el('button', { class: 'small secondary' }, 'Assign moves');
    movesBtn.addEventListener('click', () => openMoveAssign(container, c, moves, rerender));

    const sellBtn = el('button', { class: 'small secondary' }, 'List for sale');
    sellBtn.addEventListener('click', async () => {
      const price = prompt('Price in credits:', '20');
      if (!price) return;
      try {
        await api.marketList('creature', c.creature_id, Number(price));
        toast('Listed on the marketplace');
      } catch (err) { toastError(err); }
    });

    container.append(
      el('div', { class: 'card creature-card' },
        el('div', {}, sprite),
        el('div', { class: 'info' },
          el('div', { class: 'name' }, `${c.nickname} `, el('span', { class: 'tag' }, TYPE_NAMES[c.type_id])),
          el('div', { class: 'sub' }, `${c.species_name} · Lv ${c.level} · ${c.xp} XP · HP ${maxHp(c.hp_base, c.level)}`),
          el('div', { class: 'sub mono' }, c.creature_id),
          el('div', { class: 'sub' }, `ATK ${c.attack_base} / DEF ${c.defense_base} / SPD ${c.speed_base} · budget ${c.hp_base + c.attack_base + c.defense_base + c.speed_base}`),
          el('div', { class: 'sub' }, 'Moves: ' + c.move_ids.map((id) => movesById.get(id)?.name ?? id).join(', ')),
          el('div', { class: 'row', style: 'margin-top:8px' }, levelBtn, renameBtn, movesBtn, sellBtn),
        ),
      ),
    );
  }
}

function openMoveAssign(container: HTMLElement, creature: Creature, moves: Move[], done: () => void): void {
  const card = el('div', { class: 'card' }, el('h2', {}, `Assign moves to ${creature.nickname}`));
  const boxes: Array<{ box: HTMLInputElement; move: Move }> = [];
  for (const move of moves) {
    const box = el('input', { type: 'checkbox' });
    if (creature.move_ids.includes(move.move_id)) box.checked = true;
    boxes.push({ box, move });
    card.append(el('label', { class: 'row', style: 'margin:4px 0; cursor:pointer' }, box, el('span', {}, moveSummary(move))));
  }
  const save = el('button', {}, 'Save');
  save.addEventListener('click', async () => {
    const ids = boxes.filter((b) => b.box.checked).map((b) => b.move.move_id);
    if (ids.length < 1 || ids.length > RULESET.max_moves_per_creature) {
      return toast(`pick 1-${RULESET.max_moves_per_creature} moves`, true);
    }
    try {
      await api.assignMoves(creature.creature_id, ids);
      toast('Moves assigned');
      card.remove();
      done();
    } catch (err) { toastError(err); }
  });
  const cancel = el('button', { class: 'secondary' }, 'Cancel');
  cancel.addEventListener('click', () => card.remove());
  card.append(el('div', { class: 'row', style: 'margin-top:10px' }, save, cancel));
  container.prepend(card);
  card.scrollIntoView({ behavior: 'smooth' });
}

export async function renderMyMoves(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Moves'));
  const identity = getIdentity();
  const moves = await api.moves();
  const mine = identity ? moves.filter((m) => m.creator_player_id === identity.player_id) : [];
  const others = moves.filter((m) => !mine.includes(m));

  const table = (list: Move[], title: string, sellable: boolean) => {
    if (list.length === 0) return el('div', {});
    const tbl = el('table', {},
      el('tr', {}, el('th', {}, 'Name'), el('th', {}, 'Type'), el('th', {}, 'Pow'), el('th', {}, 'Acc'),
        el('th', {}, 'Prio'), el('th', {}, 'Effect'), el('th', {}, 'Uses'), el('th', {}, '')),
    );
    for (const m of list) {
      const cell = el('td', {});
      if (sellable) {
        const sell = el('button', { class: 'small secondary' }, 'Sell');
        sell.addEventListener('click', async () => {
          const price = prompt('Price in credits:', '10');
          if (!price) return;
          try {
            await api.marketList('move', m.move_id, Number(price));
            toast('Listed on the marketplace');
          } catch (err) { toastError(err); }
        });
        cell.append(sell);
      }
      tbl.append(
        el('tr', {},
          el('td', {}, m.name),
          el('td', {}, el('span', { class: 'tag' }, TYPE_NAMES[m.type_id])),
          el('td', {}, String(m.power)),
          el('td', {}, String(m.accuracy)),
          el('td', {}, String(m.priority)),
          el('td', {}, m.effect_id === 'NONE' ? '—' : `${m.effect_id} ${m.effect_chance}%`),
          el('td', {}, String(m.uses)),
          cell,
        ),
      );
    }
    return el('div', { class: 'card' }, el('h2', {}, title), tbl);
  };

  container.append(table(mine, 'My minted moves', true), table(others, 'All available moves', false));
}
