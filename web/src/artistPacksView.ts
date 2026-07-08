/** Artist Packs: signed, human-made content packs (not NFTs, not AI). */

import { api } from './api';
import { el } from './state';
import { makeSprite } from './renderer';
import { TYPE_NAMES } from '../../shared/constants';

export async function renderArtistPacks(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Artist Packs'));
  container.append(
    el('p', { class: 'hint' },
      'Creature content is authored by human artists and shipped as signed packs. No AI-generated assets, no NFTs - just small, verifiable, human-made data.'),
  );

  const [packs, species, scenes] = await Promise.all([api.artistPacks(), api.species(), api.scenes()]);
  const speciesById = new Map(species.map((s) => [s.species_id, s]));
  const sceneName = (id: string) => scenes.find((s) => s.scene_id === id)?.scene_name ?? id;

  for (const pack of packs) {
    const speciesRow = el('div', { class: 'grid', style: 'margin-top:8px' });
    for (const id of pack.species_refs) {
      const s = speciesById.get(id);
      if (!s) continue;
      const sprite = makeSprite(`species:${s.name}:0`, s.type_id, 5);
      sprite.className = 'sprite-preview';
      speciesRow.append(
        el('div', { class: 'row' },
          sprite,
          el('div', {},
            el('div', {}, `${s.name} `, el('span', { class: 'tag' }, TYPE_NAMES[s.type_id])),
            el('div', { class: 'sub', style: 'color:var(--muted); font-size:12px' },
              `${s.rarity_class} · likes ${s.care_preferences.join(' & ')}`),
          ),
        ),
      );
    }

    container.append(
      el('div', { class: 'card' },
        el('div', { class: 'row' },
          el('h2', { style: 'margin:0; flex:1' }, pack.pack_name),
          el('span', { class: 'tag good' }, '✋ human-made'),
          el('span', { class: 'tag' }, pack.license),
        ),
        el('p', { class: 'hint' }, `by ${pack.artist_display_name} · ${pack.description}`),
        el('p', { class: 'hint', style: 'font-style:italic' }, `“${pack.human_made_declaration}”`),
        el('div', { class: 'mono' },
          `pack ${pack.pack_id} · ${pack.asset_hashes.length} signed asset hashes · scenes: ${pack.scene_compatibility.map(sceneName).join(', ') || '—'}`),
        speciesRow,
      ),
    );
  }
}
