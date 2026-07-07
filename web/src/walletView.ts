/** Wallet / player identity screen. Prototype key handling - clearly labeled. */

import { api } from './api';
import { el, toast, toastError } from './state';
import { createIdentity, exportIdentity, getIdentity, importIdentity, resetIdentity } from './wallet';

export async function renderWallet(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Wallet / Identity'));
  const identity = getIdentity();

  if (!identity) {
    const name = el('input', { placeholder: 'Display name', maxlength: '24' });
    const createBtn = el('button', {}, 'Create identity');
    createBtn.addEventListener('click', async () => {
      if (!name.value.trim()) return toast('enter a display name', true);
      try {
        createBtn.disabled = true;
        const id = await createIdentity(name.value.trim());
        toast(`Welcome, ${id.display_name}!`);
        location.hash = '#/home';
      } catch (err) {
        toastError(err);
        createBtn.disabled = false;
      }
    });

    const importInput = el('input', { type: 'file', accept: '.json,application/json' });
    importInput.addEventListener('change', async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      try {
        await importIdentity(await file.text());
        toast('Identity imported');
        location.hash = '#/home';
      } catch (err) { toastError(err); }
    });

    container.append(
      el('div', { class: 'card' },
        el('h2', {}, 'Create a local player'),
        el('p', { class: 'hint' },
          'Generates an ECDSA P-256 keypair in your browser (WebCrypto). The public key registers you on the LAN server; the private key signs your mints, trades and contributions.'),
        el('label', {}, 'Display name'), name,
        el('div', { style: 'margin-top:10px' }, createBtn),
      ),
      el('div', { class: 'card' },
        el('h2', {}, 'Import existing identity'),
        el('p', { class: 'hint' }, 'Restore an exported identity JSON file.'),
        importInput,
      ),
    );
    return;
  }

  const players = await api.players().catch(() => []);
  const me = players.find((p) => p.player_id === identity.player_id);

  const exportBtn = el('button', { class: 'secondary' }, 'Export identity JSON');
  exportBtn.addEventListener('click', () => exportIdentity());

  const resetBtn = el('button', { class: 'danger' }, 'Reset local identity');
  resetBtn.addEventListener('click', () => {
    if (!confirm('Delete your local identity? Export it first if you want it back. Assets stay on the server ledger tied to this key.')) return;
    resetIdentity();
    location.reload();
  });

  container.append(
    el('div', { class: 'card' },
      el('h2', {}, identity.display_name),
      el('table', {},
        el('tr', {}, el('th', {}, 'Player ID'), el('td', { class: 'mono' }, identity.player_id)),
        el('tr', {}, el('th', {}, 'Credits'), el('td', {}, String(me?.credits ?? '?'))),
        el('tr', {}, el('th', {}, 'Public key'), el('td', { class: 'mono' }, identity.public_key.slice(0, 44) + '…')),
        el('tr', {}, el('th', {}, 'Created'), el('td', {}, new Date(identity.created_at).toLocaleString())),
      ),
      el('div', { class: 'row', style: 'margin-top:10px' }, exportBtn, resetBtn),
    ),
    el('div', { class: 'card' },
      el('h2', {}, '⚠ Prototype security'),
      el('p', { class: 'hint' },
        'Your private key lives in browser localStorage as an extractable JWK. This proves the signing flow but is NOT production wallet security - do not reuse this key for anything real.'),
    ),
  );
}
