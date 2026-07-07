/**
 * End-to-end smoke test / demo seeder.
 *
 * Simulates two players against a RUNNING server (default localhost:8787):
 * create identities, earn credits, mint creatures, fight a full WS battle,
 * then check the feed and ledger. Also handy for seeding demo data.
 *
 * Usage:  npx tsx scripts/smoke.ts [baseUrl]
 */

import { webcrypto } from 'node:crypto';
import WebSocket from 'ws';
import { stableStringify } from '../shared/stableJson';
import type { Creature, Move, Player, ServerWsMessage } from '../shared/types';

const BASE = process.argv[2] ?? 'http://localhost:8787';
const WS_URL = BASE.replace(/^http/, 'ws') + '/ws';

const b64 = (buf: ArrayBuffer) => Buffer.from(buf).toString('base64');

class TestClient {
  player!: Player;
  private privateKey!: CryptoKey;

  constructor(readonly name: string) {}

  async createIdentity(): Promise<void> {
    const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    this.privateKey = pair.privateKey;
    const publicKey = b64(await webcrypto.subtle.exportKey('spki', pair.publicKey));
    const payload = { display_name: this.name, public_key: publicKey };
    this.player = await this.post('/api/players', payload, true);
    console.log(`  ${this.name} -> ${this.player.player_id}`);
  }

  private async sign(payload: unknown): Promise<string> {
    const sig = await webcrypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      this.privateKey,
      new TextEncoder().encode(stableStringify(payload)),
    );
    return b64(sig);
  }

  async post<T = any>(path: string, payload: Record<string, unknown>, isCreate = false): Promise<T> {
    const body = {
      player_id: isCreate ? '' : this.player.player_id,
      payload,
      signature: await this.sign(payload),
    };
    const res = await fetch(BASE + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`${path}: ${json.error}`);
    return json as T;
  }
}

async function get<T = any>(path: string): Promise<T> {
  const res = await fetch(BASE + path);
  return (await res.json()) as T;
}

function expect(cond: boolean, label: string): void {
  if (!cond) throw new Error(`FAILED: ${label}`);
  console.log(`  ok: ${label}`);
}

async function main(): Promise<void> {
  console.log(`Smoke test against ${BASE}\n`);

  console.log('1. Creating identities');
  const alice = new TestClient('SmokeAlice');
  const bob = new TestClient('SmokeBob');
  await alice.createIdentity();
  await bob.createIdentity();

  console.log('2. Earning contribution credits');
  for (const client of [alice, bob]) {
    for (let i = 0; i < 3; i++) await client.post('/api/contribute', { at: Date.now() });
  }
  const players = await get<Player[]>('/api/players');
  expect((players.find((p) => p.player_id === alice.player.player_id)?.credits ?? 0) >= 10, 'alice has >= 10 credits');

  console.log('3. Minting creatures');
  const moves = await get<Move[]>('/api/moves');
  const pick = (names: string[]) => names.map((n) => moves.find((m) => m.name === n)!.move_id);
  const creatureA = await alice.post<Creature>('/api/creatures', {
    species_name: 'Flarecub', nickname: 'Cinder', type_id: 1,
    hp_base: 90, attack_base: 80, defense_base: 60, speed_base: 70,
    move_ids: pick(['Ember Shot', 'Tackle', 'Harden', 'Mend']), sprite_ref: 'sprite:flarecub:7',
  });
  const creatureB = await bob.post<Creature>('/api/creatures', {
    species_name: 'Tidepup', nickname: 'Splash', type_id: 2,
    hp_base: 100, attack_base: 70, defense_base: 70, speed_base: 60,
    move_ids: pick(['Aqua Jet', 'Tackle', 'Intimidate', 'Mend']), sprite_ref: 'sprite:tidepup:3',
  });
  console.log(`  ${creatureA.nickname} ${creatureA.creature_id} vs ${creatureB.nickname} ${creatureB.creature_id}`);

  console.log('4. Fighting a live WebSocket battle');
  const battleResult = await runWsBattle(alice, bob, creatureA, creatureB);
  expect(battleResult.turns.length > 0, `battle resolved in ${battleResult.turns.length} turns`);
  expect(battleResult.verified === true, 'all 3 simulated validators agree');
  console.log(`  winner: ${battleResult.winner_creature_id ?? 'draw'} | final hash ${battleResult.final_state_hash}`);

  console.log('5. Checking feed + ledger');
  const feed = await get<any[]>('/api/feed');
  expect(feed.some((f) => f.battle_id === battleResult.battle_id), 'battle appears in the feed');
  const status = await get<{ valid: boolean; entries: number }>('/api/ledger/status');
  expect(status.valid, `ledger valid with ${status.entries} entries`);

  console.log('6. Marketplace round trip');
  const listing = await alice.post('/api/market/list', {
    asset_type: 'creature', asset_id: creatureA.creature_id, price_credits: 1,
  });
  await bob.post('/api/market/buy', { listing_id: listing.listing_id });
  const after = await get<Creature[]>(`/api/creatures?owner=${encodeURIComponent(bob.player.player_id)}`);
  expect(after.some((c) => c.creature_id === creatureA.creature_id), 'creature ownership transferred to bob');
  const status2 = await get<{ valid: boolean }>('/api/ledger/status');
  expect(status2.valid, 'ledger still valid after transfer');

  console.log('\nAll smoke checks passed.');
}

function runWsBattle(alice: TestClient, bob: TestClient, creatureA: Creature, creatureB: Creature): Promise<any> {
  return new Promise((resolve, reject) => {
    const wsA = new WebSocket(WS_URL);
    const wsB = new WebSocket(WS_URL);
    let challengeId = '';
    const timeout = setTimeout(() => reject(new Error('battle timed out')), 30000);
    const done = (result: any) => {
      clearTimeout(timeout);
      wsA.close();
      wsB.close();
      resolve(result);
    };

    const send = (ws: WebSocket, msg: unknown) => ws.send(JSON.stringify(msg));

    wsA.on('open', () => send(wsA, { type: 'HELLO', player_id: alice.player.player_id }));
    wsB.on('open', () => send(wsB, { type: 'HELLO', player_id: bob.player.player_id }));

    wsA.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as ServerWsMessage;
      if (msg.type === 'WELCOME') {
        send(wsA, { type: 'CREATE_CHALLENGE', creature_id: creatureA.creature_id });
      } else if (msg.type === 'CHALLENGE_CREATED') {
        challengeId = msg.challenge.challenge_id;
        send(wsB, { type: 'JOIN_CHALLENGE', challenge_id: challengeId, creature_id: creatureB.creature_id });
      } else if (msg.type === 'BATTLE_START' || msg.type === 'TURN_RESOLVED') {
        send(wsA, { type: 'CHOOSE_MOVE', challenge_id: challengeId, move_index: 0 });
      } else if (msg.type === 'BATTLE_END') {
        done(msg.result);
      } else if (msg.type === 'ERROR') {
        reject(new Error('A: ' + msg.message));
      }
    });

    wsB.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as ServerWsMessage;
      if (msg.type === 'BATTLE_START' || msg.type === 'TURN_RESOLVED') {
        send(wsB, { type: 'CHOOSE_MOVE', challenge_id: challengeId, move_index: 0 });
      } else if (msg.type === 'ERROR') {
        reject(new Error('B: ' + msg.message));
      }
    });
  });
}

main().catch((err) => {
  console.error('\nSMOKE TEST FAILED:', err.message);
  process.exit(1);
});
