/**
 * Local player identity ("wallet").
 *
 * Keys are ECDSA P-256 generated with WebCrypto. The private key is stored
 * as an extractable JWK in localStorage so it can be exported/imported as
 * JSON. THIS IS PROTOTYPE KEY HANDLING ONLY - not production wallet storage.
 */

import type { LocalIdentity, Player } from '../../shared/types';
import { stableStringify } from '../../shared/stableJson';

const STORAGE_KEY = 'dcb_identity_v1';

const bytesToB64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));

export function getIdentity(): LocalIdentity | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LocalIdentity;
  } catch {
    return null;
  }
}

function storeIdentity(identity: LocalIdentity): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
}

export function resetIdentity(): void {
  localStorage.removeItem(STORAGE_KEY);
}

/** Sign a payload object; returns base64 ECDSA signature over stable JSON. */
export async function signPayload(payload: unknown): Promise<string> {
  const identity = getIdentity();
  if (!identity) throw new Error('no local identity - create one in Wallet');
  const key = await crypto.subtle.importKey(
    'jwk',
    identity.private_key_jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(stableStringify(payload)),
  );
  return bytesToB64(sig);
}

async function registerOnServer(displayName: string, publicKeyB64: string, privateJwk: JsonWebKey): Promise<Player> {
  const payload = { display_name: displayName, public_key: publicKeyB64 };
  const key = await crypto.subtle.importKey('jwk', privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(stableStringify(payload)),
  );
  const res = await fetch('/api/players', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player_id: '', payload, signature: bytesToB64(sig) }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? 'failed to create player');
  return body as Player;
}

/** Create a brand-new identity (keypair + server registration). */
export async function createIdentity(displayName: string): Promise<LocalIdentity> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKeyB64 = bytesToB64(await crypto.subtle.exportKey('spki', pair.publicKey));
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const player = await registerOnServer(displayName, publicKeyB64, privateJwk);
  const identity: LocalIdentity = {
    player_id: player.player_id,
    display_name: player.display_name,
    public_key: publicKeyB64,
    private_key_jwk: privateJwk,
    created_at: player.created_at,
  };
  storeIdentity(identity);
  return identity;
}

/** Export the identity as a downloadable JSON file. */
export function exportIdentity(): void {
  const identity = getIdentity();
  if (!identity) throw new Error('no identity to export');
  const blob = new Blob([JSON.stringify(identity, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${identity.player_id}.identity.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Import an identity JSON (re-registers on the server if it was reset). */
export async function importIdentity(json: string): Promise<LocalIdentity> {
  const parsed = JSON.parse(json) as LocalIdentity;
  if (!parsed.public_key || !parsed.private_key_jwk || !parsed.display_name) {
    throw new Error('invalid identity file');
  }
  // Re-register: server returns the existing player for a known key.
  const player = await registerOnServer(parsed.display_name, parsed.public_key, parsed.private_key_jwk);
  const identity: LocalIdentity = { ...parsed, player_id: player.player_id, created_at: player.created_at };
  storeIdentity(identity);
  return identity;
}
