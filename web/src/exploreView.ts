/**
 * Explore: tiny tile world rendered on Canvas.
 *
 * Loads the default local scene (or one joined by code - manual join only,
 * no GPS/Bluetooth), renders a 16x16 chunk, moves with keyboard/D-pad,
 * triggers encounters on tall grass, and lets the player observe or catch
 * artist-made creatures. Catching spends FINALIZED credits (or the free
 * daily allowance).
 */

import { api, type SceneBundle } from './api';
import { el, toast, toastError } from './state';
import { getIdentity } from './wallet';
import { requireIdentityCard } from './mintView';
import { makeSprite } from './renderer';
import type { EncounterEntry, LocalSceneSession, Species, TileDef } from '../../shared/types';
import { TILE } from '../../shared/worldTypes';
import { WORLD_ECONOMY, TYPE_NAMES } from '../../shared/constants';
import { pickEncounter, rollLevel, totalWeight } from '../../shared/encounter';
import { Xorshift32 } from '../../shared/prng';
import { fnv1a32 } from '../../shared/fnv';

const SCALE = 24; // px per tile on the canvas

export async function renderExplore(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Explore'));
  if (!requireIdentityCard(container)) return;

  const scenes = await api.scenes();
  if (scenes.length === 0) {
    container.append(el('div', { class: 'card' }, 'No scenes seeded yet - restart the server.'));
    return;
  }
  const defaultScene = scenes.find((s) => s.scene_type === 'TEST_SCENE') ?? scenes[0];
  await mountScene(container, defaultScene.scene_id, null, scenes);
}

async function mountScene(
  container: HTMLElement,
  sceneId: string,
  session: LocalSceneSession | null,
  scenes: Awaited<ReturnType<typeof api.scenes>>,
): Promise<void> {
  const bundle = await api.sceneBundle(sceneId);
  const chunk = bundle.chunks[0];
  const tileset = bundle.tilesets[0];
  const table = bundle.encounter_tables[0];
  if (!chunk || !tileset) {
    container.append(el('div', { class: 'card' }, 'Scene has no map data.'));
    return;
  }
  const tileDefs = new Map<number, TileDef>(tileset.tile_defs.map((t) => [t.tile_id, t]));
  const speciesById = new Map(bundle.species.map((s) => [s.species_id, s]));

  // deterministic per-visit RNG for encounter rolls + catch seeds
  const rng = new Xorshift32((fnv1a32(`${sceneId}|${Date.now() >> 16}`) >>> 0) || 1);

  // ---- scene header --------------------------------------------------------
  const sessionInfo = session
    ? el('div', { class: 'row', style: 'margin-top:6px' },
        el('span', { class: 'tag good' }, `joined as ${session.temporary_player_id}`),
        el('span', { class: 'hint', style: 'font-size:12px' },
          'temporary anonymous id - the scene never sees your main identity'),
      )
    : el('div', {});

  const joinRow = el('div', { class: 'row', style: 'margin-top:8px' });
  const codeInput = el('input', { placeholder: 'SCN-XXXX-XXXX-XXXX', style: 'max-width:230px; text-transform:uppercase' });
  const joinBtn = el('button', { class: 'secondary small' }, 'Join by scene code');
  joinBtn.addEventListener('click', () => void joinByCode(codeInput.value));
  const demoScene = scenes.find((s) => s.scene_id !== sceneId);
  if (demoScene) {
    const demoBtn = el('button', { class: 'small' }, `🏙 Join Demo Local Scene (${demoScene.scene_name})`);
    demoBtn.addEventListener('click', () => void joinByCode(demoScene.scene_id));
    joinRow.append(demoBtn);
  }
  if (session) {
    const leaveBtn = el('button', { class: 'small secondary' }, 'Leave scene');
    leaveBtn.addEventListener('click', () => {
      container.innerHTML = '';
      void renderExplore(container);
    });
    joinRow.append(leaveBtn);
  }
  joinRow.append(codeInput, joinBtn);

  async function joinByCode(code: string): Promise<void> {
    if (!code.trim()) return toast('enter a scene code', true);
    try {
      const joined = await api.joinScene(code.trim().toUpperCase());
      toast(`Joined ${joined.bundle.scene.scene_name} anonymously`);
      container.innerHTML = '';
      container.append(el('h1', {}, 'Explore'));
      await mountScene(container, joined.session.scene_id, joined.session, scenes);
    } catch (err) {
      toastError(err);
    }
  }

  container.append(
    el('div', { class: 'card' },
      el('div', { class: 'row' },
        el('h2', { style: 'margin:0; flex:1' }, `📍 ${bundle.scene.scene_name}`),
        el('span', { class: 'tag' }, bundle.scene.scene_type),
        el('span', { class: 'mono' }, bundle.scene.scene_id),
      ),
      sessionInfo,
      joinRow,
    ),
  );

  // ---- canvas ---------------------------------------------------------------
  const canvas = el('canvas', { class: 'battle-canvas', style: 'max-width:420px' });
  canvas.width = chunk.width * SCALE;
  canvas.height = chunk.height * SCALE;
  const ctx = canvas.getContext('2d')!;

  const tileAt = (x: number, y: number) => chunk.tile_ids[y * chunk.width + x] ?? TILE.WALL;
  const walkable = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < chunk.width && y < chunk.height && (tileDefs.get(tileAt(x, y))?.walkable ?? false);

  // start on the scene node if present, else first walkable tile
  let px = 1, py = 1;
  const nodeIndex = chunk.tile_ids.indexOf(TILE.SCENE_NODE);
  if (nodeIndex >= 0) {
    px = nodeIndex % chunk.width;
    py = Math.trunc(nodeIndex / chunk.width);
  } else {
    outer: for (let y = 1; y < chunk.height - 1; y++) {
      for (let x = 1; x < chunk.width - 1; x++) {
        if (walkable(x, y)) { px = x; py = y; break outer; }
      }
    }
  }

  const collected = new Set<number>(); // item tiles picked up this visit
  const identity = getIdentity()!;
  const playerSprite = makeSprite(`explorer:${identity.player_id}`, 0, 2);
  let busy = false; // encounter modal open

  function draw(): void {
    for (let y = 0; y < chunk.height; y++) {
      for (let x = 0; x < chunk.width; x++) {
        const def = tileDefs.get(tileAt(x, y));
        ctx.fillStyle = def?.color ?? '#000';
        ctx.fillRect(x * SCALE, y * SCALE, SCALE, SCALE);
        const idx = y * chunk.width + x;
        if (def?.accent && !(tileAt(x, y) === TILE.ITEM && collected.has(idx))) {
          ctx.fillStyle = def.accent;
          switch (tileAt(x, y)) {
            case TILE.ENCOUNTER: // grass tufts
              ctx.fillRect(x * SCALE + 4, y * SCALE + 12, 3, 8);
              ctx.fillRect(x * SCALE + 11, y * SCALE + 8, 3, 12);
              ctx.fillRect(x * SCALE + 17, y * SCALE + 12, 3, 8);
              break;
            case TILE.ITEM: // berry
              ctx.beginPath();
              ctx.arc(x * SCALE + SCALE / 2, y * SCALE + SCALE / 2, 5, 0, Math.PI * 2);
              ctx.fill();
              break;
            case TILE.SCENE_NODE: // pulsing node
              ctx.beginPath();
              ctx.arc(x * SCALE + SCALE / 2, y * SCALE + SCALE / 2, 7, 0, Math.PI * 2);
              ctx.fill();
              break;
            case TILE.WATER:
              ctx.fillRect(x * SCALE + 3, y * SCALE + 8, 8, 2);
              ctx.fillRect(x * SCALE + 13, y * SCALE + 16, 8, 2);
              break;
            default:
              ctx.fillRect(x * SCALE + 6, y * SCALE + 6, SCALE - 12, SCALE - 12);
          }
        }
      }
    }
    // player
    ctx.drawImage(playerSprite, px * SCALE + 4, py * SCALE + 4);
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.strokeRect(px * SCALE + 2, py * SCALE + 2, SCALE - 4, SCALE - 4);
  }

  async function steppedOn(x: number, y: number): Promise<void> {
    const tile = tileAt(x, y);
    const idx = y * chunk.width + x;
    if (tile === TILE.ITEM && !collected.has(idx)) {
      collected.add(idx);
      draw();
      try {
        const res = await api.collectItem(bundle.scene.scene_id, 'berry');
        toast(`🍒 Picked a berry (you have ${res.items.berry})`);
      } catch (err) { toastError(err); }
      return;
    }
    if (tile === TILE.ARTIST_AREA) {
      toast(`🎨 Featured artist: ${bundle.artist_packs[0]?.artist_display_name ?? 'local artist'}`);
      return;
    }
    if (tile === TILE.PORTAL) {
      toast('🌀 Portals will link scenes in a future version');
      return;
    }
    if (tile === TILE.SCENE_NODE) {
      toast(`📡 Local scene node: ${bundle.scene.scene_name}`);
      return;
    }
    if (tile === TILE.ENCOUNTER && table) {
      if (rng.range(100) < WORLD_ECONOMY.encounter_chance_percent) {
        const roll = rng.range(Math.max(1, totalWeight(table)));
        const entry = pickEncounter(table, roll);
        const species = entry ? speciesById.get(entry.species_id) : null;
        if (entry && species) showEncounter(entry, species);
      }
    }
  }

  function move(dx: number, dy: number): void {
    if (busy) return;
    const nx = px + dx, ny = py + dy;
    if (!walkable(nx, ny)) return;
    px = nx; py = ny;
    draw();
    void steppedOn(nx, ny);
  }

  const keyHandler = (ev: KeyboardEvent) => {
    const map: Record<string, [number, number]> = {
      ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
      w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0],
    };
    const delta = map[ev.key];
    if (delta && document.body.contains(canvas)) {
      ev.preventDefault();
      move(delta[0], delta[1]);
    }
  };
  window.addEventListener('keydown', keyHandler);
  const cleanup = new MutationObserver(() => {
    if (!document.body.contains(container)) {
      window.removeEventListener('keydown', keyHandler);
      cleanup.disconnect();
    }
  });
  cleanup.observe(document.getElementById('app')!, { childList: true });

  // mobile D-pad
  const dbtn = (label: string, dx: number, dy: number) => {
    const b = el('button', { class: 'secondary dpad-btn' }, label);
    b.addEventListener('click', () => move(dx, dy));
    return b;
  };
  const dpad = el('div', { class: 'dpad' },
    el('span', {}), dbtn('▲', 0, -1), el('span', {}),
    dbtn('◀', -1, 0), el('span', {}), dbtn('▶', 1, 0),
    el('span', {}), dbtn('▼', 0, 1), el('span', {}),
  );

  const encounterHost = el('div', {});
  container.append(canvas, dpad, encounterHost);

  // ---- encounter card ---------------------------------------------------------
  function showEncounter(entry: EncounterEntry, species: Species): void {
    busy = true;
    encounterHost.innerHTML = '';
    const level = rollLevel(entry, rng.range(1 << 16));
    const seed = rng.next();
    const sprite = makeSprite(`species:${species.name}:${seed & 0xffff}`, species.type_id, 8);
    sprite.className = 'sprite-preview';

    const cost = WORLD_ECONOMY.catch_cost[species.rarity_class] ?? 0;
    const rarityTag =
      species.rarity_class === 'rare' ? 'tag bad' : species.rarity_class === 'uncommon' ? 'tag warn' : 'tag good';

    const close = () => {
      encounterHost.innerHTML = '';
      busy = false;
    };

    const observeBtn = el('button', { class: 'secondary' }, '👁 Observe (free)');
    observeBtn.addEventListener('click', async () => {
      try {
        await api.observe(bundle.scene.scene_id, species.species_id);
        toast(`You observed the ${species.name} - shared to the World Feed`);
        close();
      } catch (err) { toastError(err); }
    });

    const catchBtn = el('button', {},
      cost > 0 ? `💞 Attempt bond / catch (${cost} finalized cr or daily free)` : '💞 Attempt bond / catch (free)');
    catchBtn.addEventListener('click', async () => {
      try {
        catchBtn.disabled = true;
        const creature = await api.catchCreature({
          scene_id: bundle.scene.scene_id,
          species_id: species.species_id,
          level,
          seed,
        });
        toast(`✨ ${creature.nickname} joined you! (Lv ${creature.level}, from ${bundle.scene.scene_name})`);
        close();
      } catch (err) {
        toastError(err);
        catchBtn.disabled = false;
      }
    });

    const fleeBtn = el('button', { class: 'secondary' }, 'Leave quietly');
    fleeBtn.addEventListener('click', close);

    encounterHost.append(
      el('div', { class: 'card', style: 'border-color:var(--accent)' },
        el('h2', {}, `A wild ${species.name} appeared!`),
        el('div', { class: 'creature-card' },
          el('div', {}, sprite),
          el('div', { class: 'info' },
            el('div', { class: 'name' }, `${species.name} · Lv ${level} `, el('span', { class: 'tag' }, TYPE_NAMES[species.type_id])),
            el('div', { class: 'sub' }, el('span', { class: rarityTag }, entry.rarity_class)),
            el('div', { class: 'sub' }, `Artist: ${bundle.artist_packs.find((p) => p.artist_id === species.artist_id)?.artist_display_name ?? species.artist_id}`),
            el('div', { class: 'sub' }, `Habitat: ${species.habitat_tags.join(', ')}`),
          ),
        ),
        el('div', { class: 'row', style: 'margin-top:10px' }, catchBtn, observeBtn, fleeBtn),
      ),
    );
    encounterHost.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ---- scene info cards ---------------------------------------------------------
  const packsCard = el('div', { class: 'card' }, el('h2', {}, 'Featured artist packs'));
  for (const pack of bundle.artist_packs) {
    packsCard.append(
      el('div', { class: 'row', style: 'margin-top:6px' },
        el('b', {}, pack.pack_name),
        el('span', { class: 'hint', style: 'font-size:12px' }, `by ${pack.artist_display_name}`),
        el('span', { class: 'tag good' }, '✋ human-made'),
      ),
    );
  }
  const encounterCard = el('div', { class: 'card' }, el('h2', {}, 'Possible encounters here'));
  if (table) {
    const total = totalWeight(table);
    for (const entry of table.entries) {
      const species = speciesById.get(entry.species_id);
      if (!species) continue;
      const mini = makeSprite(`species:${species.name}:0`, species.type_id, 3);
      encounterCard.append(
        el('div', { class: 'row', style: 'margin-top:6px' },
          mini,
          el('span', { style: 'flex:1' }, `${species.name} (Lv ${entry.min_level}-${entry.max_level})`),
          el('span', { class: 'tag' }, entry.rarity_class),
          el('span', { class: 'mono' }, `${Math.round((entry.weight * 100) / total)}%`),
        ),
      );
    }
  }
  container.append(packsCard, encounterCard,
    el('p', { class: 'hint' },
      'Walk with arrow keys / WASD or the D-pad. Tall grass may trigger encounters; berries are collectible. Local scenes are joined manually - no GPS, no Bluetooth, no location tracking (see docs/local_scenes_privacy.md).'),
  );

  draw();
}
