/** REST client. Mutating calls are wrapped in signed request envelopes. */

import type {
  BattleResult,
  Creature,
  FeedItem,
  LedgerEntry,
  LedgerStatus,
  Listing,
  Move,
  Player,
  Ruleset,
} from '../../shared/types';
import { getIdentity, signPayload } from './wallet';

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `GET ${path} failed`);
  return body as T;
}

export async function signedPost<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  const identity = getIdentity();
  if (!identity) throw new Error('create a player identity first (Wallet tab)');
  const signature = await signPayload(payload);
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player_id: identity.player_id, payload, signature }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `POST ${path} failed`);
  return body as T;
}

export const api = {
  ruleset: () => get<Ruleset>('/api/ruleset'),
  players: () => get<Player[]>('/api/players'),
  creatures: (owner?: string) => get<Creature[]>(`/api/creatures${owner ? `?owner=${encodeURIComponent(owner)}` : ''}`),
  moves: () => get<Move[]>('/api/moves'),
  feed: () => get<FeedItem[]>('/api/feed'),
  battle: (id: string) => get<BattleResult>(`/api/battles/${encodeURIComponent(id)}`),
  ledger: () => get<LedgerEntry[]>('/api/ledger'),
  ledgerStatus: () => get<LedgerStatus>('/api/ledger/status'),
  market: () => get<Listing[]>('/api/market'),

  contribute: () => signedPost<{ task: string; reward: number; credits: number }>('/api/contribute', { at: Date.now() }),
  mintCreature: (input: Record<string, unknown>) => signedPost<Creature>('/api/creatures', input),
  mintMove: (input: Record<string, unknown>) => signedPost<Move>('/api/moves', input),
  levelUp: (creature_id: string) => signedPost<{ creature: Creature; credits: number }>('/api/creatures/levelup', { creature_id }),
  rename: (creature_id: string, nickname: string) =>
    signedPost<{ creature: Creature; credits: number }>('/api/creatures/rename', { creature_id, nickname }),
  assignMoves: (creature_id: string, move_ids: string[]) =>
    signedPost<{ creature: Creature }>('/api/creatures/assign-moves', { creature_id, move_ids }),
  marketList: (asset_type: 'creature' | 'move', asset_id: string, price_credits: number) =>
    signedPost<Listing>('/api/market/list', { asset_type, asset_id, price_credits }),
  marketBuy: (listing_id: string) => signedPost<{ listing: Listing; credits: number }>('/api/market/buy', { listing_id }),
  marketCancel: (listing_id: string) => signedPost<Listing>('/api/market/cancel', { listing_id }),
};
