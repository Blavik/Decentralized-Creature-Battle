/**
 * Creature Protocol MVP server.
 *
 * - REST API for identity, minting, economy, marketplace, ledger, feed.
 * - WebSocket endpoint (/ws) for LAN challenges and live battles.
 * - Serves the built web client from web/dist (npm run host).
 *
 * Run:   tsx server/src/index.ts            (localhost only)
 *        tsx server/src/index.ts --host     (bind 0.0.0.0, print LAN URLs)
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { WebSocketServer } from 'ws';

import { loadDb, saveDb, findPlayer, findBattle, type Db } from './storage';
import { appendLedgerEntry, validateLedger } from './ledger';
import { sha256Hex, verifySignature, randomIdBody } from './crypto';
import {
  buildCreature,
  buildMove,
  validateCreatureMint,
  validateMoveMint,
  type CreatureMintInput,
  type MoveMintInput,
} from './minting';
import {
  assignMoves,
  buyListing,
  cancelListing,
  contribute,
  createListing,
  levelUpCreature,
  renameCreature,
  spendCredits,
} from './economy';
import { buildFeed, worldFeed } from './feed';
import { BattleRooms } from './battleRooms';
import {
  auditTask,
  completeTask,
  requestTasks,
  stewardshipStatus,
  upsertNodeProfile,
  type ProfileInput,
} from './stewardship';
import {
  catchCreature,
  collectItem,
  getHomeBase,
  joinScene,
  migrateCreatures,
  observeCreature,
  sceneBundle,
  seedWorld,
} from './world';
import { performCareAction, submitMinigameResult } from './care';
import type { CareActionType, Player, SignedRequest } from './types';
import { COST_MINT_CREATURE, COST_MINT_MOVE, DEFAULT_PORT, RULESET } from '../../shared/constants';
import { formatPlayerId } from '../../shared/luhn';
import { stableStringify } from '../../shared/stableJson';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_DIST = join(__dirname, '..', '..', 'web', 'dist');

const HOST_MODE = process.argv.includes('--host');
const PORT = Number(process.env.PORT) || DEFAULT_PORT;

const db: Db = loadDb();
const persist = (keys?: Array<keyof Db>) => saveDb(db, keys);
const rooms = new BattleRooms(db, persist);

// ---------------------------------------------------------------------------
// Genesis: system player + starter moves so new players can mint right away
// ---------------------------------------------------------------------------

const SYSTEM_PLAYER_ID = 'PLR-0000-0000-0000';

function seedGenesis(): void {
  if (db.ledger.length > 0) return;
  appendLedgerEntry(db, 'GENESIS', {
    note: 'Creature Protocol MVP genesis - local mock ledger, not a real blockchain',
    ruleset_version: RULESET.ruleset_version,
    ruleset_hash: RULESET.hash,
  });

  const system: Player = {
    player_id: SYSTEM_PLAYER_ID,
    display_name: 'System',
    public_key: 'SYSTEM',
    credits: 0,
    created_at: Date.now(),
  };
  db.players.push(system);
  appendLedgerEntry(db, 'PLAYER_CREATED', { player_id: system.player_id, display_name: system.display_name });

  const starters: MoveMintInput[] = [
    { name: 'Tackle', type_id: 0, power: 40, accuracy: 100, priority: 0, effect_id: 'NONE', effect_chance: 0, uses: 35, animation_ref: 'shake' },
    { name: 'Ember Shot', type_id: 1, power: 50, accuracy: 95, priority: 0, effect_id: 'NONE', effect_chance: 0, uses: 25, animation_ref: 'flash' },
    { name: 'Aqua Jet', type_id: 2, power: 40, accuracy: 100, priority: 1, effect_id: 'NONE', effect_chance: 0, uses: 20, animation_ref: 'slash' },
    { name: 'Vine Lash', type_id: 3, power: 50, accuracy: 95, priority: 0, effect_id: 'NONE', effect_chance: 0, uses: 25, animation_ref: 'slash' },
    { name: 'Spark', type_id: 4, power: 45, accuracy: 95, priority: 0, effect_id: 'DEBUFF_DEFENSE_SMALL', effect_chance: 20, uses: 25, animation_ref: 'spark' },
    { name: 'Harden', type_id: 0, power: 0, accuracy: 100, priority: 0, effect_id: 'BUFF_DEFENSE_SMALL', effect_chance: 100, uses: 20, animation_ref: 'pulse' },
    { name: 'Mend', type_id: 0, power: 0, accuracy: 100, priority: 0, effect_id: 'HEAL_SELF_SMALL', effect_chance: 100, uses: 10, animation_ref: 'heal_glow' },
    { name: 'Intimidate', type_id: 0, power: 0, accuracy: 100, priority: 0, effect_id: 'DEBUFF_ATTACK_SMALL', effect_chance: 100, uses: 20, animation_ref: 'debuff_cloud' },
  ];
  for (const input of starters) {
    const move = buildMove(db, SYSTEM_PLAYER_ID, input, 'GENESIS');
    db.moves.push(move);
    appendLedgerEntry(db, 'MOVE_MINTED', {
      move_id: move.move_id,
      player_id: SYSTEM_PLAYER_ID,
      name: move.name,
      data_hash: move.data_hash,
    });
  }
  persist();
  console.log(`Genesis: seeded system player + ${starters.length} starter moves`);
}

seedGenesis();
seedWorld(db);
migrateCreatures(db);
persist();

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(data);
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) reject(new Error('body too large'));
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * Verify a signed request envelope. The signature covers the stable-JSON
 * serialization of `payload`, made with the player's ECDSA P-256 key.
 * Prototype-grade: no replay protection / nonces yet (see docs/protocol.md).
 */
async function verifySigned(
  body: SignedRequest,
): Promise<{ ok: true; player: Player } | { ok: false; error: string }> {
  if (!body || typeof body !== 'object' || !body.player_id || !body.payload || !body.signature) {
    return { ok: false, error: 'expected signed request {player_id, payload, signature}' };
  }
  const player = findPlayer(db, body.player_id);
  if (!player) return { ok: false, error: 'unknown player' };
  const valid = await verifySignature(player.public_key, stableStringify(body.payload), body.signature);
  if (!valid) return { ok: false, error: 'bad signature' };
  return { ok: true, player };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

async function handleApi(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const method = req.method ?? 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return void res.end();
  }

  // ---- reads -------------------------------------------------------------
  if (method === 'GET') {
    if (path === '/api/ruleset') return sendJson(res, 200, RULESET);
    if (path === '/api/players') return sendJson(res, 200, db.players);
    if (path === '/api/creatures') {
      const owner = new URL(req.url ?? '/', 'http://x').searchParams.get('owner');
      return sendJson(res, 200, owner ? db.creatures.filter((c) => c.owner_player_id === owner) : db.creatures);
    }
    if (path === '/api/moves') return sendJson(res, 200, db.moves);
    if (path === '/api/feed') return sendJson(res, 200, buildFeed(db));
    if (path === '/api/ledger') return sendJson(res, 200, db.ledger);
    if (path === '/api/ledger/status') return sendJson(res, 200, validateLedger(db));
    if (path === '/api/market') return sendJson(res, 200, db.listings);
    if (path.startsWith('/api/battles/')) {
      const battle = findBattle(db, decodeURIComponent(path.slice('/api/battles/'.length)));
      return battle ? sendJson(res, 200, battle) : sendJson(res, 404, { error: 'battle not found' });
    }
    if (path === '/api/battles') return sendJson(res, 200, db.battles);

    // ---- Tiny World ------------------------------------------------------
    if (path === '/api/world/scenes') return sendJson(res, 200, db.scenes);
    if (path === '/api/world/bundle') {
      const sceneId = new URL(req.url ?? '/', 'http://x').searchParams.get('scene') ?? '';
      const bundle = sceneBundle(db, sceneId);
      return bundle.ok ? sendJson(res, 200, bundle.value) : sendJson(res, 404, { error: bundle.error });
    }
    if (path === '/api/artist-packs') return sendJson(res, 200, db.artist_packs);
    if (path === '/api/species') return sendJson(res, 200, db.species);
    if (path === '/api/feed/posts') return sendJson(res, 200, worldFeed(db));
    if (path === '/api/home') {
      const playerId = new URL(req.url ?? '/', 'http://x').searchParams.get('player') ?? '';
      const player = findPlayer(db, playerId);
      if (!player) return sendJson(res, 404, { error: 'unknown player' });
      return sendJson(res, 200, {
        home: getHomeBase(db, player),
        creatures: db.creatures.filter((c) => c.owner_player_id === playerId),
        items: player.items ?? {},
      });
    }

    // ---- Stewardship -----------------------------------------------------
    if (path === '/api/stewardship/status') {
      const playerId = new URL(req.url ?? '/', 'http://x').searchParams.get('player') ?? '';
      const status = stewardshipStatus(db, playerId);
      return 'error' in status ? sendJson(res, 404, status) : sendJson(res, 200, status);
    }

    return sendJson(res, 404, { error: 'not found' });
  }

  if (method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
  const body = (await readBody(req)) as SignedRequest;

  // ---- player creation (self-signed with the new key) ---------------------
  if (path === '/api/players') {
    const payload = body.payload as { display_name?: string; public_key?: string };
    if (!payload?.public_key || !payload.display_name?.trim()) {
      return sendJson(res, 400, { error: 'display_name and public_key required' });
    }
    const name = payload.display_name.trim().slice(0, 24);
    const valid = await verifySignature(payload.public_key, stableStringify(body.payload), body.signature);
    if (!valid) return sendJson(res, 400, { error: 'bad signature for new key' });

    // Re-registering the same key (e.g. imported identity after data reset)
    const existing = db.players.find((p) => p.public_key === payload.public_key);
    if (existing) return sendJson(res, 200, existing);

    let id = formatPlayerId(randomIdBody());
    while (findPlayer(db, id)) id = formatPlayerId(randomIdBody());
    const player: Player = {
      player_id: id,
      display_name: name,
      public_key: payload.public_key,
      credits: 0,
      created_at: Date.now(),
    };
    db.players.push(player);
    appendLedgerEntry(
      db,
      'PLAYER_CREATED',
      { player_id: id, display_name: name, public_key_hash: sha256Hex(payload.public_key) },
      [body.signature],
    );
    persist(['players', 'ledger']);
    return sendJson(res, 201, player);
  }

  // ---- anonymous local scene join (privacy-first: temp id only) -----------
  if (path === '/api/scenes/join') {
    const { scene_id } = (body.payload ?? body) as unknown as { scene_id: string };
    if (!scene_id) return sendJson(res, 400, { error: 'scene_id required' });
    const joined = joinScene(db, scene_id);
    if (!joined.ok) return sendJson(res, 400, { error: joined.error });
    persist(['scene_sessions']);
    const bundle = sceneBundle(db, joined.value.scene_id);
    return sendJson(res, 200, { session: joined.value, bundle: bundle.ok ? bundle.value : null });
  }

  // ---- everything else requires a known player's signature ----------------
  const auth = await verifySigned(body);
  if (!auth.ok) return sendJson(res, 401, { error: auth.error });
  const player = auth.player;

  if (path === '/api/contribute') {
    const result = contribute(db, player, body.signature);
    persist(['players', 'ledger']);
    return sendJson(res, 200, { ...result, credits: player.credits });
  }

  if (path === '/api/creatures') {
    const input = body.payload as unknown as CreatureMintInput;
    const errors = validateCreatureMint(db, player.player_id, input);
    if (errors.length) return sendJson(res, 400, { error: errors.join('; ') });
    const spend = spendCredits(db, player, COST_MINT_CREATURE);
    if (!spend.ok) return sendJson(res, 400, { error: spend.error });
    const creature = buildCreature(db, player.player_id, input, body.signature);
    db.creatures.push(creature);
    appendLedgerEntry(
      db,
      'CREATURE_MINTED',
      {
        creature_id: creature.creature_id,
        player_id: player.player_id,
        species_name: creature.species_name,
        data_hash: creature.data_hash,
        cost: COST_MINT_CREATURE,
      },
      [body.signature],
    );
    persist(['creatures', 'players', 'ledger']);
    return sendJson(res, 201, creature);
  }

  if (path === '/api/moves') {
    const input = body.payload as unknown as MoveMintInput;
    const errors = validateMoveMint(db, player.player_id, input);
    if (errors.length) return sendJson(res, 400, { error: errors.join('; ') });
    const spend = spendCredits(db, player, COST_MINT_MOVE);
    if (!spend.ok) return sendJson(res, 400, { error: spend.error });
    const move = buildMove(db, player.player_id, input, body.signature);
    db.moves.push(move);
    appendLedgerEntry(
      db,
      'MOVE_MINTED',
      { move_id: move.move_id, player_id: player.player_id, name: move.name, data_hash: move.data_hash, cost: COST_MINT_MOVE },
      [body.signature],
    );
    persist(['moves', 'players', 'ledger']);
    return sendJson(res, 201, move);
  }

  if (path === '/api/creatures/levelup') {
    const { creature_id } = body.payload as { creature_id: string };
    const result = levelUpCreature(db, player, creature_id, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['creatures', 'players', 'ledger']);
    return sendJson(res, 200, { creature: result.value, credits: player.credits });
  }

  if (path === '/api/creatures/rename') {
    const { creature_id, nickname } = body.payload as { creature_id: string; nickname: string };
    const result = renameCreature(db, player, creature_id, nickname, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['creatures', 'players', 'ledger']);
    return sendJson(res, 200, { creature: result.value, credits: player.credits });
  }

  if (path === '/api/creatures/assign-moves') {
    const { creature_id, move_ids } = body.payload as { creature_id: string; move_ids: string[] };
    const result = assignMoves(db, player, creature_id, move_ids, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['creatures', 'ledger']);
    return sendJson(res, 200, { creature: result.value });
  }

  if (path === '/api/market/list') {
    const { asset_type, asset_id, price_credits } = body.payload as {
      asset_type: 'creature' | 'move';
      asset_id: string;
      price_credits: number;
    };
    const result = createListing(db, player, asset_type, asset_id, price_credits, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['listings', 'ledger']);
    return sendJson(res, 201, result.value);
  }

  if (path === '/api/market/buy') {
    const { listing_id } = body.payload as { listing_id: string };
    const result = buyListing(db, player, listing_id, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['listings', 'players', 'creatures', 'moves', 'ledger']);
    return sendJson(res, 200, { listing: result.value, credits: player.credits });
  }

  if (path === '/api/market/cancel') {
    const { listing_id } = body.payload as { listing_id: string };
    const result = cancelListing(db, player, listing_id, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['listings', 'ledger']);
    return sendJson(res, 200, result.value);
  }

  // ---- Stewardship Network -------------------------------------------------
  if (path === '/api/stewardship/profile') {
    const result = upsertNodeProfile(db, player, body.payload as unknown as ProfileInput, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['nodes', 'reputations', 'ledger']);
    return sendJson(res, 200, result.value);
  }

  if (path === '/api/stewardship/tasks/request') {
    const result = requestTasks(db, player, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['contribution_tasks', 'storage_assignments', 'balances', 'ledger']);
    return sendJson(res, 200, result.value);
  }

  if (path === '/api/stewardship/tasks/complete') {
    const { task_id } = body.payload as { task_id: string };
    const result = completeTask(db, player, task_id, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['contribution_tasks', 'balances', 'ledger']);
    return sendJson(res, 200, result.value);
  }

  if (path === '/api/stewardship/audit') {
    const { task_id } = body.payload as { task_id: string };
    const result = auditTask(db, player, task_id, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['contribution_tasks', 'storage_assignments', 'audits', 'reputations', 'balances', 'players', 'ledger']);
    return sendJson(res, 200, result.value);
  }

  // ---- Tiny World ----------------------------------------------------------
  if (path === '/api/world/observe') {
    const { scene_id, species_id } = body.payload as { scene_id: string; species_id: string };
    const result = observeCreature(db, player, scene_id, species_id, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['feed_posts', 'ledger']);
    return sendJson(res, 200, result.value);
  }

  if (path === '/api/world/catch') {
    const input = body.payload as { scene_id: string; species_id: string; level: number; seed: number };
    const result = catchCreature(db, player, input, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['creatures', 'players', 'balances', 'feed_posts', 'ledger']);
    return sendJson(res, 201, result.value);
  }

  if (path === '/api/world/collect') {
    const { scene_id, item_id } = body.payload as { scene_id: string; item_id: string };
    const result = collectItem(db, player, scene_id, item_id, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['players', 'ledger']);
    return sendJson(res, 200, { items: result.value });
  }

  // ---- Creature care + minigame ---------------------------------------------
  if (path === '/api/care/action') {
    const { creature_id, action_type } = body.payload as { creature_id: string; action_type: CareActionType };
    const result = performCareAction(db, player, creature_id, action_type, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['creatures', 'players', 'feed_posts', 'ledger']);
    return sendJson(res, 200, result.value);
  }

  if (path === '/api/care/minigame') {
    const input = body.payload as { creature_id: string; score: number; seed: number };
    const result = submitMinigameResult(db, player, input, body.signature);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    persist(['creatures', 'feed_posts', 'ledger']);
    return sendJson(res, 200, result.value);
  }

  return sendJson(res, 404, { error: 'not found' });
}

// ---------------------------------------------------------------------------
// Static files (built web client)
// ---------------------------------------------------------------------------

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
  '.woff2': 'font/woff2',
};

function serveStatic(res: ServerResponse, path: string): void {
  if (!existsSync(WEB_DIST)) {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return void res.end(
      'Creature Protocol MVP server is running.\n\nWeb client not built yet - run `npm run build` (or use `npm run dev` for the dev server).\nAPI is available under /api/',
    );
  }
  let filePath = normalize(join(WEB_DIST, path === '/' ? 'index.html' : path));
  if (!filePath.startsWith(WEB_DIST)) {
    res.writeHead(403);
    return void res.end();
  }
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    filePath = join(WEB_DIST, 'index.html'); // SPA fallback
  }
  const ext = extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
  res.end(readFileSync(filePath));
}

// ---------------------------------------------------------------------------
// Server + WebSocket
// ---------------------------------------------------------------------------

const server = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (path.startsWith('/api/')) {
    handleApi(req, res, path).catch((err) => {
      console.error('API error:', err);
      sendJson(res, 500, { error: String(err instanceof Error ? err.message : err) });
    });
    return;
  }
  serveStatic(res, path);
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => rooms.handleConnection(ws));

const bindAddr = HOST_MODE ? '0.0.0.0' : '127.0.0.1';
server.listen(PORT, bindAddr, () => {
  console.log('');
  console.log('  Creature Protocol MVP server');
  console.log(`  Ruleset v${RULESET.ruleset_version} (${RULESET.hash})  |  ledger entries: ${db.ledger.length}`);
  console.log('');
  console.log(`  Local:   http://localhost:${PORT}`);
  if (HOST_MODE) {
    for (const [name, addrs] of Object.entries(networkInterfaces())) {
      for (const addr of addrs ?? []) {
        if (addr.family === 'IPv4' && !addr.internal) {
          console.log(`  LAN:     http://${addr.address}:${PORT}   (${name} - share this with friends on your Wi-Fi)`);
        }
      }
    }
  } else {
    console.log('  (localhost only - use `npm run host` to open to your LAN)');
  }
  console.log('');
});
