/** Mint Creature + Mint Move screens. */

import { api } from './api';
import { el, toast, toastError } from './state';
import { getIdentity } from './wallet';
import { makeSprite } from './renderer';
import {
  ALLOWED_EFFECTS,
  ANIMATION_REFS,
  COST_MINT_CREATURE,
  COST_MINT_MOVE,
  RULESET,
  TYPE_NAMES,
} from '../../shared/constants';
import type { Move } from '../../shared/types';

function typeSelect(id: string): HTMLSelectElement {
  const sel = el('select', { id });
  TYPE_NAMES.forEach((name, i) => sel.append(el('option', { value: String(i) }, name)));
  return sel;
}

export function requireIdentityCard(container: HTMLElement): boolean {
  if (getIdentity()) return true;
  const btn = el('button', {}, 'Go to Wallet');
  btn.addEventListener('click', () => (location.hash = '#/wallet'));
  container.append(
    el('div', { class: 'card' },
      el('h2', {}, 'No identity yet'),
      el('p', { class: 'hint' }, 'Create a local player identity first.'),
      btn,
    ),
  );
  return false;
}

// ---------------------------------------------------------------------------
// Mint creature
// ---------------------------------------------------------------------------

export async function renderMintCreature(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Mint Creature'));
  if (!requireIdentityCard(container)) return;

  const moves = await api.moves();
  const card = el('div', { class: 'card' });
  container.append(card);

  const species = el('input', { placeholder: 'e.g. Flarecub', maxlength: '24' });
  const nickname = el('input', { placeholder: 'e.g. Cinder', maxlength: '24' });
  const type = typeSelect('mint-type');

  // stat sliders with live budget
  const stats: Record<string, HTMLInputElement> = {
    hp_base: el('input', { type: 'range', min: '10', max: '255', value: '80' }),
    attack_base: el('input', { type: 'range', min: '1', max: '255', value: '70' }),
    defense_base: el('input', { type: 'range', min: '1', max: '255', value: '70' }),
    speed_base: el('input', { type: 'range', min: '1', max: '255', value: '70' }),
  };
  const budgetLabel = el('div', { class: 'statbar' });

  // sprite preview
  let variation = 1;
  const spriteBox = el('div', {});
  const refreshSprite = () => {
    spriteBox.innerHTML = '';
    const sprite = makeSprite(spriteRef(), Number(type.value), 8);
    sprite.className = 'sprite-preview';
    spriteBox.append(sprite);
  };
  const spriteRef = () => `sprite:${species.value.trim().toLowerCase() || 'unnamed'}:${variation}`;

  const updateBudget = () => {
    const total = Object.values(stats).reduce((sum, input) => sum + Number(input.value), 0);
    const over = total > RULESET.max_stat_budget;
    budgetLabel.innerHTML = '';
    budgetLabel.append(
      el('span', { class: over ? 'tag bad' : 'tag good' }, `budget ${total}/${RULESET.max_stat_budget}`),
    );
    mintBtn.disabled = over;
  };

  const statRows = Object.entries(stats).map(([name, input]) => {
    const value = el('span', { class: 'mono' }, input.value);
    input.addEventListener('input', () => {
      value.textContent = input.value;
      updateBudget();
    });
    return el('div', {}, el('label', {}, name.replace('_base', '')), el('div', { class: 'row' }, input, value));
  });

  // move picker (checkboxes, max 4)
  const movePicker = el('div', { class: 'grid' });
  const checkboxes: Array<{ box: HTMLInputElement; move: Move }> = [];
  for (const move of moves) {
    const box = el('input', { type: 'checkbox' });
    checkboxes.push({ box, move });
    movePicker.append(
      el('label', { class: 'row', style: 'margin:0; cursor:pointer' },
        box,
        el('span', {}, `${move.name} `,
          el('small', { class: 'mono' },
            ` ${TYPE_NAMES[move.type_id]} pow:${move.power} acc:${move.accuracy} uses:${move.uses}${move.effect_id !== 'NONE' ? ' fx:' + move.effect_id : ''}`)),
      ),
    );
    box.addEventListener('change', () => {
      const chosen = checkboxes.filter((c) => c.box.checked);
      if (chosen.length > RULESET.max_moves_per_creature) {
        box.checked = false;
        toast(`max ${RULESET.max_moves_per_creature} moves`, true);
      }
    });
  }

  const mintBtn = el('button', {}, `Mint creature (${COST_MINT_CREATURE} credits)`);
  mintBtn.addEventListener('click', async () => {
    const move_ids = checkboxes.filter((c) => c.box.checked).map((c) => c.move.move_id);
    try {
      mintBtn.disabled = true;
      const creature = await api.mintCreature({
        species_name: species.value.trim(),
        nickname: nickname.value.trim(),
        type_id: Number(type.value),
        hp_base: Number(stats.hp_base.value),
        attack_base: Number(stats.attack_base.value),
        defense_base: Number(stats.defense_base.value),
        speed_base: Number(stats.speed_base.value),
        move_ids,
        sprite_ref: spriteRef(),
      });
      toast(`Minted ${creature.nickname} (${creature.creature_id})`);
      location.hash = '#/creatures';
    } catch (err) {
      toastError(err);
    } finally {
      mintBtn.disabled = false;
    }
  });

  const shuffleBtn = el('button', { class: 'secondary small' }, '🎲 shuffle sprite');
  shuffleBtn.addEventListener('click', () => {
    variation = (variation % 9999) + 1 + Math.floor(Math.random() * 50);
    refreshSprite();
  });
  species.addEventListener('input', refreshSprite);
  type.addEventListener('change', refreshSprite);

  card.append(
    el('div', { class: 'row' },
      el('div', { style: 'flex:1; min-width:220px' },
        el('label', {}, 'Species name'), species,
        el('label', {}, 'Nickname'), nickname,
        el('label', {}, 'Type'), type,
      ),
      el('div', {}, el('label', {}, 'Sprite'), spriteBox, shuffleBtn),
    ),
    el('h2', {}, 'Base stats'),
    budgetLabel,
    ...statRows,
    el('h2', {}, `Starting moves (1-${RULESET.max_moves_per_creature})`),
    movePicker,
    el('div', { style: 'margin-top:14px' }, mintBtn),
  );
  refreshSprite();
  updateBudget();
}

// ---------------------------------------------------------------------------
// Mint move
// ---------------------------------------------------------------------------

export function renderMintMove(container: HTMLElement): void {
  container.append(el('h1', {}, 'Mint Move'));
  if (!requireIdentityCard(container)) return;

  const name = el('input', { placeholder: 'e.g. Cinder Fang', maxlength: '24' });
  const type = typeSelect('move-type');
  const effect = el('select', {});
  ALLOWED_EFFECTS.forEach((e) => effect.append(el('option', { value: e }, e)));
  const anim = el('select', {});
  ANIMATION_REFS.forEach((a) => anim.append(el('option', { value: a }, a)));

  const num = (value: string, min: number, max: number) =>
    el('input', { type: 'number', value, min: String(min), max: String(max), step: '1' });
  const power = num('50', 0, 255);
  const accuracy = num('95', 0, 100);
  const priority = num('0', -5, 5);
  const effectChance = num('0', 0, 100);
  const uses = num('20', 1, 99);

  const mintBtn = el('button', {}, `Mint move (${COST_MINT_MOVE} credits)`);
  mintBtn.addEventListener('click', async () => {
    try {
      mintBtn.disabled = true;
      const move = await api.mintMove({
        name: name.value.trim(),
        type_id: Number(type.value),
        power: Number(power.value),
        accuracy: Number(accuracy.value),
        priority: Number(priority.value),
        effect_id: effect.value,
        effect_chance: Number(effectChance.value),
        uses: Number(uses.value),
        animation_ref: anim.value,
      });
      toast(`Minted move ${move.name} (${move.move_id})`);
      location.hash = '#/moves';
    } catch (err) {
      toastError(err);
    } finally {
      mintBtn.disabled = false;
    }
  });

  container.append(
    el('div', { class: 'card' },
      el('label', {}, 'Name'), name,
      el('div', { class: 'grid' },
        el('div', {}, el('label', {}, 'Type'), type),
        el('div', {}, el('label', {}, 'Power (0-255, 0 = status move)'), power),
        el('div', {}, el('label', {}, 'Accuracy (0-100)'), accuracy),
        el('div', {}, el('label', {}, 'Priority (-5..+5)'), priority),
        el('div', {}, el('label', {}, 'Effect'), effect),
        el('div', {}, el('label', {}, 'Effect chance (0-100)'), effectChance),
        el('div', {}, el('label', {}, 'Uses (1-99)'), uses),
        el('div', {}, el('label', {}, 'Animation'), anim),
      ),
      el('p', { class: 'hint' }, 'Moves are structured data validated by the server - no custom scripting.'),
      mintBtn,
    ),
  );
}
