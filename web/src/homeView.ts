/**
 * Home / Habitat: active creatures with care stats, care actions, and the
 * Timing Training minigame (deterministic marker from a seed; MVP trust
 * model - results are recorded compactly, not frame-verified).
 */

import { api } from './api';
import { el, toast, toastError } from './state';
import { getIdentity } from './wallet';
import { requireIdentityCard } from './mintView';
import { makeSprite } from './renderer';
import type { CareActionType, CareState, Creature } from '../../shared/types';
import { CARE_DEFAULTS, TYPE_NAMES, WORLD_ECONOMY } from '../../shared/constants';
import { Xorshift32 } from '../../shared/prng';

const CARE_BUTTONS: Array<{ action: CareActionType; label: string }> = [
  { action: 'FEED', label: '🍎 Feed' },
  { action: 'REST', label: '💤 Rest' },
  { action: 'PLAY', label: '🎈 Play' },
  { action: 'CLEAN', label: '🧼 Clean' },
  { action: 'TRAIN', label: '🏋 Train' },
  { action: 'PRACTICE_MOVE', label: '🎯 Practice move' },
];

export async function renderHome(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Home / Habitat'));
  if (!requireIdentityCard(container)) return;
  const identity = getIdentity()!;

  const { home, creatures, items } = await api.home(identity.player_id);
  const active = creatures.filter((c) => home.active_creature_ids.includes(c.creature_id));

  container.append(
    el('p', { class: 'hint' },
      `Habitat slots: ${active.length}/${home.habitat_slots} · Items: ${Object.entries(items).map(([k, v]) => `${k} ×${v}`).join(', ') || 'none (find berries while exploring)'}`),
  );

  if (active.length === 0) {
    const goExplore = el('button', {}, 'Go explore to find creatures');
    goExplore.addEventListener('click', () => (location.hash = '#/explore'));
    const goMint = el('button', { class: 'secondary' }, 'or mint one');
    goMint.addEventListener('click', () => (location.hash = '#/mint'));
    container.append(el('div', { class: 'card' }, el('p', {}, 'No creatures at home yet.'), el('div', { class: 'row' }, goExplore, goMint)));
    return;
  }

  const rerender = () => {
    container.innerHTML = '';
    void renderHome(container);
  };

  for (const creature of active) {
    container.append(creatureCard(creature, rerender));
  }
}

function careBar(label: string, value: number): HTMLElement {
  const color = value > 60 ? 'var(--good)' : value > 30 ? 'var(--warn)' : 'var(--bad)';
  return el('div', { class: 'statbar' },
    el('span', { style: 'width:86px' }, label),
    el('div', { class: 'bar' }, el('i', { style: `width:${value}%; background:${color}` })),
    el('span', { class: 'mono' }, String(value)),
  );
}

function creatureCard(creature: Creature, rerender: () => void): HTMLElement {
  const care: CareState = creature.care_state ?? { ...CARE_DEFAULTS };
  const sprite = makeSprite(creature.sprite_ref || creature.creature_id, creature.type_id, 7);
  sprite.className = 'sprite-preview';

  const origin = creature.origin_tags?.[0];
  const originLine = origin
    ? `${origin.discovery_type === 'CAUGHT' ? 'Found in' : 'Origin:'} ${origin.scene_name} · first bonded ${new Date(origin.discovered_at).toLocaleDateString()}`
    : '';

  const actionsRow = el('div', { class: 'row', style: 'margin-top:8px' });
  for (const { action, label } of CARE_BUTTONS) {
    const btn = el('button', { class: 'small secondary' }, label);
    btn.addEventListener('click', async () => {
      try {
        btn.disabled = true;
        const res = await api.careAction(creature.creature_id, action);
        const cs = res.creature.care_state!;
        toast(`${label.replace(/^\S+ /, '')} → mood ${cs.mood}, energy ${cs.energy}, bond ${cs.bond}`);
        rerender();
      } catch (err) {
        toastError(err);
        btn.disabled = false;
      }
    });
    actionsRow.append(btn);
  }
  const exploreBtn = el('button', { class: 'small secondary' }, '🧭 Explore together');
  exploreBtn.addEventListener('click', async () => {
    try {
      await api.careAction(creature.creature_id, 'EXPLORE_TOGETHER');
      toast(`${creature.nickname} is excited to explore with you!`);
      location.hash = '#/explore';
    } catch (err) { toastError(err); }
  });
  actionsRow.append(exploreBtn);

  const minigameHost = el('div', {});
  const trainBtn = el('button', { class: 'small' }, '⏱ Timing Training');
  trainBtn.addEventListener('click', () => {
    trainBtn.disabled = true;
    mountMinigame(minigameHost, creature, () => {
      trainBtn.disabled = false;
      rerender();
    });
  });
  actionsRow.append(trainBtn);

  return el('div', { class: 'card' },
    el('div', { class: 'creature-card' },
      el('div', {}, sprite),
      el('div', { class: 'info' },
        el('div', { class: 'name' }, `${creature.nickname} `, el('span', { class: 'tag' }, TYPE_NAMES[creature.type_id])),
        el('div', { class: 'sub' }, `${creature.species_name} · Lv ${creature.level} · ${creature.xp} XP`),
        originLine ? el('div', { class: 'sub' }, `📍 ${originLine}`) : el('span', {}),
        el('div', { style: 'margin-top:8px' },
          careBar('hunger', care.hunger),
          careBar('mood', care.mood),
          careBar('energy', care.energy),
          careBar('bond', care.bond),
          careBar('clean', care.cleanliness),
        ),
      ),
    ),
    actionsRow,
    minigameHost,
  );
}

// ---------------------------------------------------------------------------
// Timing Training minigame
// ---------------------------------------------------------------------------

function mountMinigame(host: HTMLElement, creature: Creature, done: () => void): void {
  host.innerHTML = '';
  const seed = (Date.now() & 0x7fffffff) || 1;
  const rng = new Xorshift32(seed);
  // deterministic per-round speeds from the seed
  const speeds = Array.from({ length: WORLD_ECONOMY.minigame_max_score }, () => 2 + rng.range(3));

  const canvas = el('canvas', { class: 'battle-canvas', style: 'max-width:420px; height:70px' });
  canvas.width = 420;
  canvas.height = 70;
  const ctx = canvas.getContext('2d')!;

  let round = 0;
  let score = 0;
  let t = 0;
  let running = true;
  const zoneW = 60;
  const zoneX = (canvas.width - zoneW) / 2;

  const status = el('p', { class: 'hint', style: 'text-align:center' },
    `Round 1/${speeds.length} - tap when the marker is in the zone!`);

  function markerX(): number {
    // triangle wave across the bar, speed varies per round
    const period = Math.trunc(700 / speeds[round]);
    const phase = t % (period * 2);
    const frac = phase < period ? phase / period : 2 - phase / period;
    return 10 + frac * (canvas.width - 20);
  }

  function draw(): void {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(10, 28, canvas.width - 20, 14);
    ctx.fillStyle = 'rgba(110,168,254,0.35)';
    ctx.fillRect(zoneX, 22, zoneW, 26);
    ctx.strokeStyle = '#6ea8fe';
    ctx.strokeRect(zoneX, 22, zoneW, 26);
    ctx.fillStyle = '#fff';
    ctx.fillRect(markerX() - 3, 18, 6, 34);
    ctx.fillStyle = '#8b93ab';
    ctx.font = '12px system-ui';
    ctx.fillText(`score ${score}`, 12, 14);
  }

  function loop(): void {
    if (!running) return;
    t += 4;
    draw();
    requestAnimationFrame(loop);
  }

  async function finish(): Promise<void> {
    running = false;
    window.removeEventListener('keydown', keyTap);
    status.textContent = 'Recording result…';
    try {
      const res = await api.minigame(creature.creature_id, score, seed);
      toast(`⏱ Score ${score}/${speeds.length}: +${res.result.reward_xp} XP, +${res.result.reward_bond} bond`);
    } catch (err) {
      toastError(err);
    }
    host.innerHTML = '';
    done();
  }

  function tap(): void {
    if (!running) return;
    const x = markerX();
    if (x >= zoneX && x <= zoneX + zoneW) {
      score++;
      status.textContent = `HIT! Round ${Math.min(round + 2, speeds.length)}/${speeds.length}`;
    } else {
      status.textContent = `Missed… Round ${Math.min(round + 2, speeds.length)}/${speeds.length}`;
    }
    round++;
    if (round >= speeds.length) void finish();
  }

  canvas.addEventListener('pointerdown', tap);
  const keyTap = (ev: KeyboardEvent) => {
    if (ev.key === ' ' && document.body.contains(canvas)) {
      ev.preventDefault();
      tap();
    }
  };
  window.addEventListener('keydown', keyTap);
  const cancelBtn = el('button', { class: 'small secondary' }, 'Cancel');
  cancelBtn.addEventListener('click', () => {
    running = false;
    window.removeEventListener('keydown', keyTap);
    host.innerHTML = '';
    done();
  });

  host.append(
    el('div', { style: 'margin-top:10px' }, canvas, status,
      el('div', { class: 'row', style: 'justify-content:center' }, cancelBtn)),
  );
  loop();
}
