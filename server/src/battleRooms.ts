/**
 * LAN challenge + live battle rooms over WebSocket.
 *
 * The server runs the deterministic engine as the authority for the MVP,
 * but battles are recorded as replay data (config + per-turn choices) so
 * any node - including the simulated validators - can re-run and verify
 * them independently.
 */

import type { WebSocket } from 'ws';
import type { Db } from './storage';
import { findCreature, findPlayer } from './storage';
import type {
  BattleConfig,
  BattleResult,
  Challenge,
  ClientWsMessage,
  Creature,
  EngineCreature,
  EngineMove,
  ServerWsMessage,
  Side,
} from './types';
import { CHALLENGE_TTL_MS, RULESET, battleXpReward } from '../../shared/constants';
import { createBattle, stepTurn, stateHash, type BattleState } from '../../shared/engine';
import { formatBattleId, formatChallengeId } from '../../shared/luhn';
import { randomIdBody, randomSeed, sha256Hex } from './crypto';
import { stableStringify } from '../../shared/stableJson';
import { appendLedgerEntry } from './ledger';
import { runValidators } from './validators';
import { addFeedPost } from './feed';
import { maxHp } from '../../shared/formulas';

interface Room {
  challenge: Challenge;
  config: BattleConfig | null;
  state: BattleState | null;
  sockets: Partial<Record<Side, WebSocket>>;
  pending: Partial<Record<Side, number>>;
}

export class BattleRooms {
  private clients = new Map<WebSocket, string>(); // ws -> player_id
  private rooms = new Map<string, Room>(); // challenge_id -> room

  constructor(
    private db: Db,
    private persist: (keys: Array<keyof Db>) => void,
  ) {}

  private send(ws: WebSocket, msg: ServerWsMessage): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  private broadcast(msg: ServerWsMessage): void {
    for (const ws of this.clients.keys()) this.send(ws, msg);
  }

  private onlinePlayers() {
    const seen = new Set<string>();
    const online = [];
    for (const pid of this.clients.values()) {
      if (seen.has(pid)) continue;
      seen.add(pid);
      const p = findPlayer(this.db, pid);
      if (p) online.push({ player_id: p.player_id, display_name: p.display_name });
    }
    return online;
  }

  private openChallenges(): Challenge[] {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      if (room.challenge.status === 'OPEN' && room.challenge.expires_at < now) {
        room.challenge.status = 'EXPIRED';
      }
    }
    return [...this.rooms.values()]
      .map((r) => r.challenge)
      .filter((c) => c.status === 'OPEN');
  }

  private broadcastLobby(): void {
    this.broadcast({ type: 'ONLINE_PLAYERS', online: this.onlinePlayers() });
    this.broadcast({ type: 'CHALLENGE_LIST', challenges: this.openChallenges() });
  }

  handleConnection(ws: WebSocket): void {
    ws.on('message', (raw) => {
      let msg: ClientWsMessage;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return this.send(ws, { type: 'ERROR', message: 'invalid JSON' });
      }
      try {
        this.handleMessage(ws, msg);
      } catch (err) {
        this.send(ws, { type: 'ERROR', message: String(err instanceof Error ? err.message : err) });
      }
    });
    ws.on('close', () => this.handleDisconnect(ws));
  }

  private handleMessage(ws: WebSocket, msg: ClientWsMessage): void {
    switch (msg.type) {
      case 'HELLO': {
        const player = findPlayer(this.db, msg.player_id);
        if (!player) return this.send(ws, { type: 'ERROR', message: 'unknown player - create an identity first' });
        this.clients.set(ws, player.player_id);
        this.send(ws, { type: 'WELCOME', player_id: player.player_id, online: this.onlinePlayers() });
        this.send(ws, { type: 'CHALLENGE_LIST', challenges: this.openChallenges() });
        this.broadcastLobby();
        break;
      }
      case 'CREATE_CHALLENGE':
        this.createChallenge(ws, msg.creature_id);
        break;
      case 'JOIN_CHALLENGE':
        this.joinChallenge(ws, msg.challenge_id, msg.creature_id);
        break;
      case 'CANCEL_CHALLENGE':
        this.cancelChallenge(ws, msg.challenge_id);
        break;
      case 'CHOOSE_MOVE':
        this.chooseMove(ws, msg.challenge_id, msg.move_index);
        break;
      case 'LIST_CHALLENGES':
        this.send(ws, { type: 'CHALLENGE_LIST', challenges: this.openChallenges() });
        break;
    }
  }

  private requirePlayer(ws: WebSocket): string {
    const pid = this.clients.get(ws);
    if (!pid) throw new Error('say HELLO first');
    return pid;
  }

  private requireOwnBattleReadyCreature(playerId: string, creatureId: string): Creature {
    const creature = findCreature(this.db, creatureId);
    if (!creature) throw new Error('creature not found');
    if (creature.owner_player_id !== playerId) throw new Error('you do not own that creature');
    if (creature.move_ids.length < 1) throw new Error('creature has no moves');
    return creature;
  }

  private createChallenge(ws: WebSocket, creatureId: string): void {
    const playerId = this.requirePlayer(ws);
    this.requireOwnBattleReadyCreature(playerId, creatureId);

    let id = formatChallengeId(randomIdBody());
    while (this.rooms.has(id)) id = formatChallengeId(randomIdBody());

    const challenge: Challenge = {
      challenge_id: id,
      host_player_id: playerId,
      guest_player_id: null,
      ruleset_version: RULESET.ruleset_version,
      status: 'OPEN',
      creature_a_id: creatureId,
      creature_b_id: null,
      battle_seed: randomSeed(),
      created_at: Date.now(),
      expires_at: Date.now() + CHALLENGE_TTL_MS,
    };
    this.rooms.set(id, { challenge, config: null, state: null, sockets: { A: ws }, pending: {} });
    this.send(ws, { type: 'CHALLENGE_CREATED', challenge });
    this.broadcastLobby();
  }

  private toEngineCreature(c: Creature): EngineCreature {
    return {
      creature_id: c.creature_id,
      owner_player_id: c.owner_player_id,
      species_name: c.species_name,
      nickname: c.nickname,
      sprite_ref: c.sprite_ref,
      level: c.level,
      hp_base: c.hp_base,
      attack_base: c.attack_base,
      defense_base: c.defense_base,
      speed_base: c.speed_base,
      type_id: c.type_id,
      move_ids: [...c.move_ids],
    };
  }

  private joinChallenge(ws: WebSocket, challengeId: string, creatureId: string): void {
    const playerId = this.requirePlayer(ws);
    const room = this.rooms.get(challengeId.trim().toUpperCase());
    if (!room) throw new Error('challenge not found');
    const ch = room.challenge;
    if (ch.status !== 'OPEN') throw new Error(`challenge is ${ch.status}`);
    if (ch.expires_at < Date.now()) {
      ch.status = 'EXPIRED';
      throw new Error('challenge expired');
    }
    if (ch.host_player_id === playerId) throw new Error('cannot join your own challenge');
    const creatureB = this.requireOwnBattleReadyCreature(playerId, creatureId);
    const creatureA = findCreature(this.db, ch.creature_a_id);
    if (!creatureA) throw new Error('host creature vanished');

    ch.guest_player_id = playerId;
    ch.creature_b_id = creatureId;
    ch.status = 'IN_PROGRESS';
    room.sockets.B = ws;

    // Bundle every move either creature references into the battle config so
    // any validator can replay from this config alone.
    const movesById: Record<string, EngineMove> = {};
    for (const mid of [...creatureA.move_ids, ...creatureB.move_ids]) {
      const m = this.db.moves.find((mv) => mv.move_id === mid);
      if (!m) throw new Error(`move ${mid} missing`);
      movesById[mid] = {
        move_id: m.move_id,
        name: m.name,
        type_id: m.type_id,
        power: m.power,
        accuracy: m.accuracy,
        priority: m.priority,
        effect_id: m.effect_id,
        effect_chance: m.effect_chance,
        uses: m.uses,
      };
    }

    room.config = {
      ruleset_version: ch.ruleset_version,
      battle_seed: ch.battle_seed,
      creature_a: this.toEngineCreature(creatureA),
      creature_b: this.toEngineCreature(creatureB),
      moves_by_id: movesById,
    };
    room.state = createBattle(room.config);

    appendLedgerEntry(this.db, 'BATTLE_STARTED', {
      challenge_id: ch.challenge_id,
      creature_a_id: ch.creature_a_id,
      creature_b_id: ch.creature_b_id,
      host_player_id: ch.host_player_id,
      guest_player_id: ch.guest_player_id,
      battle_seed: ch.battle_seed,
      initial_state_hash: room.state.initial_state_hash,
    });
    this.persist(['ledger']);

    const startMsg = (you: Side): ServerWsMessage => ({
      type: 'BATTLE_START',
      challenge_id: ch.challenge_id,
      config: room.config!,
      you,
      max_hp_a: maxHp(creatureA.hp_base, creatureA.level),
      max_hp_b: maxHp(creatureB.hp_base, creatureB.level),
    });
    if (room.sockets.A) this.send(room.sockets.A, startMsg('A'));
    this.send(ws, startMsg('B'));
    this.broadcastLobby();
  }

  private cancelChallenge(ws: WebSocket, challengeId: string): void {
    const playerId = this.requirePlayer(ws);
    const room = this.rooms.get(challengeId);
    if (!room) throw new Error('challenge not found');
    if (room.challenge.host_player_id !== playerId) throw new Error('not your challenge');
    if (room.challenge.status !== 'OPEN') throw new Error('challenge already started');
    room.challenge.status = 'CANCELLED';
    this.rooms.delete(challengeId);
    this.broadcastLobby();
  }

  private chooseMove(ws: WebSocket, challengeId: string, moveIndex: number): void {
    const playerId = this.requirePlayer(ws);
    const room = this.rooms.get(challengeId);
    if (!room || !room.state || !room.config) throw new Error('battle not found');
    const ch = room.challenge;
    if (ch.status !== 'IN_PROGRESS') throw new Error(`battle is ${ch.status}`);

    let side: Side;
    if (playerId === ch.host_player_id) side = 'A';
    else if (playerId === ch.guest_player_id) side = 'B';
    else throw new Error('you are not in this battle');

    if (!Number.isInteger(moveIndex) || moveIndex < 0 || moveIndex > 3) throw new Error('bad move index');
    if (room.pending[side] !== undefined) throw new Error('move already chosen this turn');
    room.pending[side] = moveIndex;
    // keep the socket fresh (reconnects)
    room.sockets[side] = ws;

    const other: Side = side === 'A' ? 'B' : 'A';
    if (room.pending[other] === undefined) {
      const waiting: ServerWsMessage = {
        type: 'WAITING_FOR_OPPONENT',
        challenge_id: ch.challenge_id,
        turn_number: room.state.turn + 1,
      };
      this.send(ws, waiting);
      return;
    }

    // Both chosen: resolve the turn.
    const a = room.pending.A!;
    const b = room.pending.B!;
    room.pending = {};
    const turn = stepTurn(room.state, a, b);
    const resolved: ServerWsMessage = {
      type: 'TURN_RESOLVED',
      challenge_id: ch.challenge_id,
      turn,
      hp_a: room.state.a.hp,
      hp_b: room.state.b.hp,
    };
    for (const s of ['A', 'B'] as Side[]) {
      if (room.sockets[s]) this.send(room.sockets[s]!, resolved);
    }

    if (room.state.ended) this.finalizeBattle(room);
  }

  private finalizeBattle(room: Room): void {
    const ch = room.challenge;
    const state = room.state!;
    const config = room.config!;
    ch.status = 'RESOLVED';

    let battleId = formatBattleId(randomIdBody());
    while (this.db.battles.some((bt) => bt.battle_id === battleId)) battleId = formatBattleId(randomIdBody());

    const winnerSide = state.winner;
    const winnerPlayerId = winnerSide === 'A' ? ch.host_player_id : winnerSide === 'B' ? ch.guest_player_id : null;
    const winnerCreatureId = winnerSide === 'A' ? ch.creature_a_id : winnerSide === 'B' ? ch.creature_b_id : null;
    const finalHash = stateHash(state);

    // Compact replay = config + recorded turns. Its hash identifies the battle content.
    const replayHash = sha256Hex(
      stableStringify({ config, turns: state.turns, initial_state_hash: state.initial_state_hash, final_state_hash: finalHash }),
    );

    // Simulated decentralized validation: 3 local validators re-run the replay.
    const validation = runValidators(config, state.turns, finalHash);

    const result: BattleResult = {
      battle_id: battleId,
      ruleset_version: ch.ruleset_version,
      config,
      creature_a_id: ch.creature_a_id,
      creature_b_id: ch.creature_b_id!,
      player_a_id: ch.host_player_id,
      player_b_id: ch.guest_player_id!,
      initial_state_hash: state.initial_state_hash,
      battle_seed: ch.battle_seed,
      turns: state.turns,
      winner_player_id: winnerPlayerId,
      winner_creature_id: winnerCreatureId,
      final_state_hash: finalHash,
      replay_hash: replayHash,
      validator_ids: validation.validator_ids,
      verified: validation.verified,
      signatures: [],
      created_at: Date.now(),
    };
    this.db.battles.push(result);

    appendLedgerEntry(this.db, 'BATTLE_RESOLVED', {
      battle_id: battleId,
      challenge_id: ch.challenge_id,
      winner_player_id: winnerPlayerId,
      winner_creature_id: winnerCreatureId,
      final_state_hash: finalHash,
      replay_hash: replayHash,
      verified: validation.verified,
      validator_ids: validation.validator_ids,
    });

    // XP for the winner's creature.
    if (winnerSide && winnerCreatureId && winnerPlayerId) {
      const winner = findCreature(this.db, winnerCreatureId);
      const loser = findCreature(this.db, winnerSide === 'A' ? ch.creature_b_id! : ch.creature_a_id);
      if (winner) {
        const xp = battleXpReward(loser?.level ?? 1);
        winner.xp += xp;
        appendLedgerEntry(this.db, 'XP_GRANTED', {
          player_id: winnerPlayerId,
          creature_id: winnerCreatureId,
          battle_id: battleId,
          amount: xp,
        });
      }
    }

    // world feed post (compact, playable - links to the replay)
    const creatureA = findCreature(this.db, ch.creature_a_id);
    const creatureB = findCreature(this.db, ch.creature_b_id!);
    const winnerName = winnerCreatureId
      ? (winnerSide === 'A' ? creatureA?.nickname : creatureB?.nickname) ?? winnerCreatureId
      : null;
    addFeedPost(this.db, {
      post_type: 'BATTLE_REPLAY',
      battle_id: battleId,
      title: winnerName
        ? `${winnerName} won a ${state.turns.length}-turn battle!`
        : `A ${state.turns.length}-turn battle ended in a draw`,
      asset_refs: [],
      creature_refs: [ch.creature_a_id, ch.creature_b_id!],
      compact_payload: {
        battle_id: battleId,
        creature_a: creatureA?.nickname ?? ch.creature_a_id,
        creature_b: creatureB?.nickname ?? ch.creature_b_id,
        winner: winnerName,
        turn_count: state.turns.length,
        verified: validation.verified,
        replay_hash: replayHash,
      },
    });

    this.persist(['battles', 'creatures', 'ledger', 'feed_posts']);

    const endMsg: ServerWsMessage = { type: 'BATTLE_END', challenge_id: ch.challenge_id, result };
    for (const s of ['A', 'B'] as Side[]) {
      if (room.sockets[s]) this.send(room.sockets[s]!, endMsg);
    }
    this.rooms.delete(ch.challenge_id);
    this.broadcastLobby();
  }

  private handleDisconnect(ws: WebSocket): void {
    const playerId = this.clients.get(ws);
    this.clients.delete(ws);
    if (!playerId) return;
    // Cancel open challenges hosted by this player; abort in-progress battles.
    for (const [id, room] of [...this.rooms.entries()]) {
      const ch = room.challenge;
      const involved = ch.host_player_id === playerId || ch.guest_player_id === playerId;
      if (!involved) continue;
      const isSocketInRoom = room.sockets.A === ws || room.sockets.B === ws;
      if (!isSocketInRoom) continue;
      if (ch.status === 'OPEN') {
        ch.status = 'CANCELLED';
        this.rooms.delete(id);
      } else if (ch.status === 'IN_PROGRESS') {
        ch.status = 'CANCELLED';
        const otherWs = room.sockets.A === ws ? room.sockets.B : room.sockets.A;
        if (otherWs) this.send(otherWs, { type: 'ERROR', message: 'opponent disconnected - battle cancelled' });
        this.rooms.delete(id);
      }
    }
    this.broadcastLobby();
  }
}
