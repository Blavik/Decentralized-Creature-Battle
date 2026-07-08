/** App entry: hash router, nav, plus Home / Ledger / Contribute screens. */

import './styles.css';
import { api } from './api';
import { el, fmtTime, toastError, ws } from './state';
import { getIdentity } from './wallet';
import { renderWallet } from './walletView';
import { renderMintCreature, renderMintMove } from './mintView';
import { renderMyCreatures, renderMyMoves } from './collectionView';
import { renderBattle, renderReplay } from './battleView';
import { renderFeed } from './feedView';
import { renderMarket } from './marketView';
import { renderStewardship } from './stewardshipView';
import { renderExplore } from './exploreView';
import { renderHome as renderHabitat } from './homeView';
import { renderArtistPacks } from './artistPacksView';
import { CONTRIBUTION_REWARD, COST_MINT_CREATURE, COST_MINT_MOVE } from '../../shared/constants';

const app = document.getElementById('app')!;
const nav = document.getElementById('nav')!;

const ROUTES: Array<{ path: string; label: string; render: (c: HTMLElement) => void | Promise<void> }> = [
  { path: 'home', label: 'Start', render: renderHome },
  { path: 'explore', label: '🧭 Explore', render: renderExplore },
  { path: 'habitat', label: '🏡 Home', render: renderHabitat },
  { path: 'battle', label: '⚔ Battle', render: renderBattle },
  { path: 'feed', label: 'World Feed', render: renderFeed },
  { path: 'stewardship', label: '🛡 Stewardship', render: renderStewardship },
  { path: 'wallet', label: 'Wallet', render: renderWallet },
  { path: 'mint', label: 'Mint Creature', render: renderMintCreature },
  { path: 'mint-move', label: 'Mint Move', render: renderMintMove },
  { path: 'creatures', label: 'My Creatures', render: renderMyCreatures },
  { path: 'moves', label: 'Moves', render: renderMyMoves },
  { path: 'artist-packs', label: 'Artist Packs', render: renderArtistPacks },
  { path: 'market', label: 'Market', render: renderMarket },
  { path: 'contribute', label: 'Legacy Contribute', render: renderContribute },
  { path: 'ledger', label: 'Ledger', render: renderLedger },
];

for (const route of ROUTES) {
  nav.append(el('a', { href: `#/${route.path}` }, route.label));
}

async function route(): Promise<void> {
  const hash = location.hash.replace(/^#\//, '') || 'home';
  app.innerHTML = '';
  for (const a of nav.querySelectorAll('a')) {
    a.classList.toggle('active', a.getAttribute('href') === `#/${hash.split('/')[0]}`);
  }
  try {
    if (hash.startsWith('replay/')) {
      await renderReplay(app, decodeURIComponent(hash.slice('replay/'.length)));
      return;
    }
    const match = ROUTES.find((r) => r.path === hash) ?? ROUTES[0];
    await match.render(app);
  } catch (err) {
    toastError(err);
    app.append(el('div', { class: 'card' }, 'Something went wrong loading this screen. Is the server running?'));
  }
}

window.addEventListener('hashchange', () => void route());

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

async function renderHome(container: HTMLElement): Promise<void> {
  const identity = getIdentity();
  container.append(el('h1', {}, 'Creature Protocol MVP'));

  if (identity) {
    const players = await api.players().catch(() => []);
    const me = players.find((p) => p.player_id === identity.player_id);
    const creatures = await api.creatures(identity.player_id).catch(() => []);
    container.append(
      el('div', { class: 'card' },
        el('h2', {}, `Hey, ${identity.display_name}!`),
        el('div', { class: 'row' },
          el('span', { class: 'tag good' }, `${me?.credits ?? 0} credits`),
          el('span', { class: 'tag' }, `${creatures.length} creatures`),
          el('span', { class: 'mono' }, identity.player_id),
        ),
      ),
    );
  } else {
    container.append(
      el('div', { class: 'card' },
        el('h2', {}, 'Get started'),
        el('p', { class: 'hint' }, 'Create your local player identity to mint creatures and battle.'),
        goButton('Create identity →', '#/wallet'),
      ),
    );
  }

  const steps: Array<[string, string]> = [
    ['1. Steward the network to earn credits (pending → audited → finalized)', '#/stewardship'],
    ['2. Explore the tiny world and catch artist-made creatures', '#/explore'],
    [`3. Or mint your own creature (${COST_MINT_CREATURE} credits)`, '#/mint'],
    ['4. Care for and train your creatures at home', '#/habitat'],
    ['5. Challenge a friend on your Wi-Fi', '#/battle'],
    ['6. Watch the world feed and trade on the market', '#/feed'],
    [`(legacy: quick contribution button, ${CONTRIBUTION_REWARD}/click)`, '#/contribute'],
    [`(mint custom moves: ${COST_MINT_MOVE} credits)`, '#/mint-move'],
  ];
  const list = el('div', { class: 'card' }, el('h2', {}, 'The loop'));
  for (const [label, href] of steps) {
    list.append(el('div', { class: 'row', style: 'margin:6px 0' }, goButton(label, href)));
  }
  container.append(list);

  container.append(
    el('div', { class: 'card' },
      el('h2', {}, 'What this is'),
      el('p', { class: 'hint' },
        'A local-first prototype of a decentralized creature-battling protocol: deterministic integer-only battles, compact signed data objects, a hash-chain ledger simulating a blockchain, simulated validators re-running every battle, and LAN multiplayer from any phone browser. No real blockchain, no real money, prototype-grade keys.'),
    ),
  );
}

function goButton(label: string, href: string): HTMLButtonElement {
  const btn = el('button', { class: 'secondary' }, label);
  btn.addEventListener('click', () => (location.hash = href));
  return btn;
}

// ---------------------------------------------------------------------------
// Contribute
// ---------------------------------------------------------------------------

async function renderContribute(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Quick Simulated Contribution (legacy)'));
  const goSteward = el('button', {}, '🛡 Open Network Stewardship');
  goSteward.addEventListener('click', () => (location.hash = '#/stewardship'));
  container.append(
    el('div', { class: 'card', style: 'border-color:var(--warn)' },
      el('p', { class: 'hint', style: 'margin-top:0' },
        '⚠ Legacy demo shortcut: each click instantly grants finalized credits. The real model is the Stewardship Network - pledge resources, do simulated useful work, and let audits finalize your pending credits.'),
      goSteward,
    ),
  );
  const identity = getIdentity();
  if (!identity) {
    container.append(el('div', { class: 'card' }, 'Create an identity first (Wallet tab).'));
    return;
  }
  const players = await api.players().catch(() => []);
  const me = players.find((p) => p.player_id === identity.player_id);
  const balance = el('h2', {}, `Credits: ${me?.credits ?? 0}`);
  const taskLog = el('div', { class: 'log', style: 'height:120px' });

  const btn = el('button', {}, `⚡ Contribute to network (+${CONTRIBUTION_REWARD})`);
  btn.addEventListener('click', async () => {
    try {
      btn.disabled = true;
      const res = await api.contribute();
      balance.textContent = `Credits: ${res.credits}`;
      const line = el('div', {}, `✓ ${res.task} (+${res.reward} credits)`);
      taskLog.prepend(line);
    } catch (err) {
      toastError(err);
    } finally {
      btn.disabled = false;
    }
  });

  container.append(el('div', { class: 'card' }, balance, btn, el('h2', {}, 'Simulated tasks'), taskLog));
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

async function renderLedger(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Ledger Status'));
  const [status, entries] = await Promise.all([api.ledgerStatus(), api.ledger()]);

  container.append(
    el('div', { class: 'card' },
      el('div', { class: 'row' },
        status.valid
          ? el('span', { class: 'tag good' }, 'Ledger valid: yes')
          : el('span', { class: 'tag bad' }, `Ledger valid: NO - ${status.error}`),
        el('span', { class: 'tag' }, `${status.entries} entries`),
      ),
      el('p', { class: 'mono' }, `latest hash: ${status.latest_hash}`),
      el('p', { class: 'hint' },
        'A local append-only hash chain: each entry commits to the previous entry hash + its payload hash. It simulates blockchain history without a real blockchain.'),
    ),
  );

  const tbl = el('table', {},
    el('tr', {}, el('th', {}, '#'), el('th', {}, 'Type'), el('th', {}, 'Payload'), el('th', {}, 'When')),
  );
  for (const entry of [...entries].reverse().slice(0, 100)) {
    const summary = Object.entries(entry.payload)
      .filter(([k]) => !k.endsWith('_hash') && k !== 'public_key_hash')
      .slice(0, 3)
      .map(([k, v]) => `${k}=${String(v).slice(0, 24)}`)
      .join(' ');
    tbl.append(el('tr', {},
      el('td', { class: 'mono' }, String(entry.index)),
      el('td', {}, el('span', { class: 'tag' }, entry.type)),
      el('td', { class: 'mono' }, summary),
      el('td', { class: 'mono' }, fmtTime(entry.timestamp)),
    ));
  }
  container.append(el('div', { class: 'card' }, el('h2', {}, 'Recent entries'), tbl));
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

api.ruleset()
  .then((rs) => {
    document.getElementById('ruleset-badge')!.textContent = `ruleset v${rs.ruleset_version} · ${rs.hash}`;
  })
  .catch(() => {
    document.getElementById('ruleset-badge')!.textContent = 'server offline?';
  });

if (getIdentity()) ws.connect();
void route();
