/** REST client. Mutating calls are wrapped in signed request envelopes. */

import type {
  ArtistPack,
  BattleResult,
  CareActionType,
  ContributionAudit,
  ContributionTask,
  Creature,
  FeedItem,
  FeedPost,
  HomeBase,
  LedgerEntry,
  LedgerStatus,
  Listing,
  LocalSceneManifest,
  LocalSceneSession,
  MinigameResult,
  Move,
  NodeContributionProfile,
  Player,
  Ruleset,
  Species,
  StewardshipStatus,
  EncounterTable,
  Tileset,
  WorldChunk,
} from '../../shared/types';
import { getIdentity, signPayload } from './wallet';

export interface SceneBundle {
  scene: LocalSceneManifest;
  chunks: WorldChunk[];
  tilesets: Tileset[];
  encounter_tables: EncounterTable[];
  artist_packs: ArtistPack[];
  species: Species[];
}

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

  // ---- Stewardship Network ----
  stewardshipStatus: (playerId: string) =>
    get<StewardshipStatus>(`/api/stewardship/status?player=${encodeURIComponent(playerId)}`),
  stewardshipProfile: (input: {
    storage_mb_pledged: number;
    bandwidth_kbps_pledged: number;
    compute_tier: string;
    enabled: boolean;
  }) => signedPost<NodeContributionProfile>('/api/stewardship/profile', input),
  stewardshipRequestTasks: () => signedPost<ContributionTask[]>('/api/stewardship/tasks/request', { at: Date.now() }),
  stewardshipCompleteTask: (task_id: string) =>
    signedPost<ContributionTask>('/api/stewardship/tasks/complete', { task_id }),
  stewardshipAudit: (task_id: string) => signedPost<ContributionAudit>('/api/stewardship/audit', { task_id }),

  // ---- Tiny World ----
  scenes: () => get<LocalSceneManifest[]>('/api/world/scenes'),
  sceneBundle: (sceneId: string) => get<SceneBundle>(`/api/world/bundle?scene=${encodeURIComponent(sceneId)}`),
  joinScene: async (scene_id: string) => {
    const res = await fetch('/api/scenes/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: { scene_id } }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? 'failed to join scene');
    return body as { session: LocalSceneSession; bundle: SceneBundle };
  },
  observe: (scene_id: string, species_id: string) =>
    signedPost<Species>('/api/world/observe', { scene_id, species_id }),
  catchCreature: (input: { scene_id: string; species_id: string; level: number; seed: number }) =>
    signedPost<Creature>('/api/world/catch', input),
  collectItem: (scene_id: string, item_id: string) =>
    signedPost<{ items: Record<string, number> }>('/api/world/collect', { scene_id, item_id }),
  home: (playerId: string) =>
    get<{ home: HomeBase; creatures: Creature[]; items: Record<string, number> }>(
      `/api/home?player=${encodeURIComponent(playerId)}`,
    ),
  artistPacks: () => get<ArtistPack[]>('/api/artist-packs'),
  species: () => get<Species[]>('/api/species'),
  feedPosts: () => get<FeedPost[]>('/api/feed/posts'),
  careAction: (creature_id: string, action_type: CareActionType) =>
    signedPost<{ action: unknown; creature: Creature }>('/api/care/action', { creature_id, action_type }),
  minigame: (creature_id: string, score: number, seed: number) =>
    signedPost<{ result: MinigameResult; creature: Creature }>('/api/care/minigame', { creature_id, score, seed }),
};
