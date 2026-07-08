/**
 * Stewardship Network (MVP - local simulation).
 *
 * Players pledge storage / bandwidth / compute and receive simulated useful
 * tasks (store replay chunks, re-validate battles, verify asset hashes…).
 * Rewards land as PENDING credits and only finalize after an audit passes.
 * Failed audits void the reward and damage node reputation.
 *
 * ANTI-FARMING NOTES (what the real network must prevent, and how the MVP
 * simulates the countermeasure locally):
 *  - fake storage         -> audits re-derive the expected hash from actual
 *                            local content; missing content = failed audit
 *  - self-serving loops   -> tasks are RANDOMLY assigned by the network, a
 *                            node never picks what it serves
 *  - fake validation      -> VALIDATE_BATTLE_REPLAY audits actually re-run
 *                            the deterministic engine and compare hashes
 *  - Sybil node farms     -> per-node open-task caps + per-player pending
 *                            caps + reputation gating
 *  - delete-after-reward  -> storage assignments stay auditable after
 *                            finalization; failures revoke assignments and
 *                            slash reputation
 *  - self-only storage    -> assignment is random over ALL network content
 *  - collusion traffic    -> bandwidth rewards use a diversity multiplier
 *                            (simulated here, enforced by peer diversity
 *                            proofs later)
 * See docs/stewardship_network.md for the full design discussion.
 */

import { randomInt } from 'node:crypto';
import type { Db } from './storage';
import { findBattle, findPlayer } from './storage';
import type {
  ComputeTier,
  ContributionAudit,
  ContributionTask,
  ContributionTaskType,
  NodeContributionProfile,
  NodeReputation,
  Player,
  StewardshipStatus,
  StorageAssignment,
} from './types';
import { STEWARDSHIP } from '../../shared/constants';
import { formatId } from '../../shared/luhn';
import { randomIdBody, sha256Hex } from './crypto';
import { stableStringify } from '../../shared/stableJson';
import { appendLedgerEntry } from './ledger';
import { getBalance, type Result } from './economy';
import { replayFinalHash } from '../../shared/engine';

const err = (error: string): { ok: false; error: string } => ({ ok: false, error });
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

const TASK_TYPES: ContributionTaskType[] = [
  'STORE_REPLAY_CHUNK',
  'STORE_ARTIST_PACK_CHUNK',
  'SERVE_REPLAY_CHUNK',
  'VALIDATE_BATTLE_REPLAY',
  'VERIFY_ASSET_HASH',
  'MIRROR_RULESET_DATA',
];

function newId(db: Db, prefix: string, exists: (id: string) => boolean): string {
  let id = formatId(prefix, randomIdBody());
  while (exists(id)) id = formatId(prefix, randomIdBody());
  return id;
}

// ---------------------------------------------------------------------------
// Node profiles
// ---------------------------------------------------------------------------

export interface ProfileInput {
  storage_mb_pledged: number;
  bandwidth_kbps_pledged: number;
  compute_tier: ComputeTier;
  enabled: boolean;
}

export function findNode(db: Db, playerId: string): NodeContributionProfile | undefined {
  return db.nodes.find((n) => n.player_id === playerId);
}

export function findReputation(db: Db, playerId: string): NodeReputation | undefined {
  return db.reputations.find((r) => r.player_id === playerId);
}

export function upsertNodeProfile(
  db: Db,
  player: Player,
  input: ProfileInput,
  signature: string,
): Result<NodeContributionProfile> {
  const s = STEWARDSHIP;
  if (
    !Number.isInteger(input.storage_mb_pledged) ||
    input.storage_mb_pledged < s.min_storage_mb ||
    input.storage_mb_pledged > s.max_storage_mb
  ) {
    return err(`storage pledge must be ${s.min_storage_mb}-${s.max_storage_mb} MB`);
  }
  if (
    !Number.isInteger(input.bandwidth_kbps_pledged) ||
    input.bandwidth_kbps_pledged < s.min_bandwidth_kbps ||
    input.bandwidth_kbps_pledged > s.max_bandwidth_kbps
  ) {
    return err(`bandwidth pledge must be ${s.min_bandwidth_kbps}-${s.max_bandwidth_kbps} kbps`);
  }
  if (!['none', 'light', 'normal'].includes(input.compute_tier)) return err('invalid compute tier');

  let node = findNode(db, player.player_id);
  const isNew = !node;
  if (!node) {
    node = {
      player_id: player.player_id,
      node_id: newId(db, 'NOD', (id) => db.nodes.some((n) => n.node_id === id)),
      storage_mb_pledged: 0,
      bandwidth_kbps_pledged: 0,
      compute_tier: 'none',
      enabled: false,
      created_at: Date.now(),
      updated_at: Date.now(),
    };
    db.nodes.push(node);
  }
  node.storage_mb_pledged = input.storage_mb_pledged;
  node.bandwidth_kbps_pledged = input.bandwidth_kbps_pledged;
  node.compute_tier = input.compute_tier;
  node.enabled = Boolean(input.enabled);
  node.updated_at = Date.now();

  if (!findReputation(db, player.player_id)) {
    db.reputations.push({
      player_id: player.player_id,
      node_id: node.node_id,
      storage_score: 50,
      bandwidth_score: 50,
      validation_score: 50,
      uptime_score: 50,
      failed_audits: 0,
      successful_audits: 0,
      reputation_level: 1,
    });
  }

  appendLedgerEntry(
    db,
    isNew ? 'NODE_PROFILE_CREATED' : 'NODE_PROFILE_UPDATED',
    {
      player_id: player.player_id,
      node_id: node.node_id,
      storage_mb_pledged: node.storage_mb_pledged,
      bandwidth_kbps_pledged: node.bandwidth_kbps_pledged,
      compute_tier: node.compute_tier,
      enabled: node.enabled,
    },
    [signature],
  );
  return { ok: true, value: node };
}

// ---------------------------------------------------------------------------
// Task assignment (random - a node never chooses what it stores/serves)
// ---------------------------------------------------------------------------

/** Pick simulated content for a task from real local data where possible. */
function pickContent(db: Db, type: ContributionTaskType): { content_ref: string; payload_hash: string; size_bytes: number } {
  const battle = db.battles.length ? db.battles[randomInt(0, db.battles.length)] : null;
  switch (type) {
    case 'STORE_REPLAY_CHUNK':
    case 'SERVE_REPLAY_CHUNK':
    case 'VALIDATE_BATTLE_REPLAY':
      if (battle) {
        return {
          content_ref: battle.battle_id,
          payload_hash: battle.replay_hash,
          size_bytes: stableStringify(battle.turns).length,
        };
      }
      return { content_ref: 'SYNTHETIC', payload_hash: sha256Hex(`synthetic:${type}`), size_bytes: 4096 };
    case 'STORE_ARTIST_PACK_CHUNK': {
      const pack = db.artist_packs.length ? db.artist_packs[randomInt(0, db.artist_packs.length)] : null;
      if (pack) {
        return {
          content_ref: pack.pack_id,
          payload_hash: sha256Hex(stableStringify(pack)),
          size_bytes: stableStringify(pack).length,
        };
      }
      return { content_ref: 'SYNTHETIC', payload_hash: sha256Hex('synthetic:pack'), size_bytes: 2048 };
    }
    case 'VERIFY_ASSET_HASH': {
      const move = db.moves.length ? db.moves[randomInt(0, db.moves.length)] : null;
      if (move) return { content_ref: move.move_id, payload_hash: move.data_hash, size_bytes: 512 };
      return { content_ref: 'SYNTHETIC', payload_hash: sha256Hex('synthetic:asset'), size_bytes: 512 };
    }
    case 'MIRROR_RULESET_DATA':
      return { content_ref: 'RULESET', payload_hash: sha256Hex('ruleset:v1'), size_bytes: 1024 };
  }
}

export function requestTasks(db: Db, player: Player, signature: string): Result<ContributionTask[]> {
  const node = findNode(db, player.player_id);
  if (!node) return err('create a node profile first');
  if (!node.enabled) return err('node is disabled - enable contribution first');

  expireOldTasks(db);
  const open = db.contribution_tasks.filter(
    (t) => t.assigned_player_id === player.player_id && (t.status === 'ASSIGNED' || t.status === 'AUDIT_PENDING'),
  );
  if (open.length >= STEWARDSHIP.max_open_tasks) {
    return err(`too many open tasks (${open.length}/${STEWARDSHIP.max_open_tasks}) - complete or audit them first`);
  }

  const balance = getBalance(db, player);
  if (balance.pending_credits >= STEWARDSHIP.max_pending_credits) {
    return err(`pending credit cap reached (${STEWARDSHIP.max_pending_credits}) - run audits to finalize first`);
  }

  const count = Math.min(3, STEWARDSHIP.max_open_tasks - open.length);
  const created: ContributionTask[] = [];
  for (let i = 0; i < count; i++) {
    // random assignment: the network decides, never the node (anti-farming)
    let type = TASK_TYPES[randomInt(0, TASK_TYPES.length)];
    if (node.compute_tier === 'none' && type === 'VALIDATE_BATTLE_REPLAY') type = 'VERIFY_ASSET_HASH';
    if (node.storage_mb_pledged === 0 && (type === 'STORE_REPLAY_CHUNK' || type === 'STORE_ARTIST_PACK_CHUNK')) {
      type = 'MIRROR_RULESET_DATA';
    }
    const content = pickContent(db, type);
    const task: ContributionTask = {
      task_id: newId(db, 'TSK', (id) => db.contribution_tasks.some((t) => t.task_id === id)),
      assigned_player_id: player.player_id,
      node_id: node.node_id,
      task_type: type,
      status: 'ASSIGNED',
      payload_hash: content.payload_hash,
      content_ref: content.content_ref,
      assigned_at: Date.now(),
      expires_at: Date.now() + STEWARDSHIP.task_ttl_ms,
      completed_at: null,
      reward_pending: 0,
      audit_required: true,
    };
    db.contribution_tasks.push(task);

    if (type === 'STORE_REPLAY_CHUNK' || type === 'STORE_ARTIST_PACK_CHUNK') {
      const assignment: StorageAssignment = {
        assignment_id: newId(db, 'STA', (id) => db.storage_assignments.some((a) => a.assignment_id === id)),
        node_id: node.node_id,
        content_id: content.content_ref,
        content_type: type === 'STORE_REPLAY_CHUNK' ? 'replay' : 'artist_pack',
        chunk_hash: content.payload_hash,
        size_bytes: content.size_bytes,
        assigned_at: Date.now(),
        last_proof_at: null,
        proof_success_count: 0,
        proof_fail_count: 0,
        active: true,
      };
      db.storage_assignments.push(assignment);
      appendLedgerEntry(db, 'STORAGE_ASSIGNMENT_CREATED', {
        assignment_id: assignment.assignment_id,
        node_id: node.node_id,
        player_id: player.player_id,
        content_id: assignment.content_id,
        chunk_hash: assignment.chunk_hash,
      });
    }

    appendLedgerEntry(
      db,
      'CONTRIBUTION_TASK_ASSIGNED',
      {
        task_id: task.task_id,
        player_id: player.player_id,
        node_id: node.node_id,
        task_type: type,
        content_ref: task.content_ref,
        payload_hash: task.payload_hash,
      },
      [signature],
    );
    created.push(task);
  }
  return { ok: true, value: created };
}

function expireOldTasks(db: Db): void {
  const now = Date.now();
  for (const task of db.contribution_tasks) {
    if (task.status === 'ASSIGNED' && task.expires_at < now) task.status = 'EXPIRED';
  }
}

// ---------------------------------------------------------------------------
// Task completion -> PENDING credits
// ---------------------------------------------------------------------------

export function completeTask(db: Db, player: Player, taskId: string, signature: string): Result<ContributionTask> {
  const task = db.contribution_tasks.find((t) => t.task_id === taskId);
  if (!task) return err('task not found');
  if (task.assigned_player_id !== player.player_id) return err('not your task');
  if (task.status !== 'ASSIGNED') return err(`task is ${task.status}`);
  if (task.expires_at < Date.now()) {
    task.status = 'EXPIRED';
    return err('task expired');
  }

  const reputation = findReputation(db, player.player_id);
  const penalty = reputation ? Math.min(reputation.failed_audits, 3) * STEWARDSHIP.failed_audit_penalty_credits : 0;
  const baseReward = STEWARDSHIP.task_rewards[task.task_type] ?? 1;
  // hard caps: per-task cap, then per-player pending cap (anti-farming)
  let reward = clamp(baseReward - penalty, 0, STEWARDSHIP.max_task_reward);
  const balance = getBalance(db, player);
  reward = Math.min(reward, Math.max(0, STEWARDSHIP.max_pending_credits - balance.pending_credits));

  task.status = task.audit_required ? 'AUDIT_PENDING' : 'FINALIZED';
  task.completed_at = Date.now();
  task.reward_pending = reward;
  balance.pending_credits += reward;
  balance.lifetime_earned += reward;

  appendLedgerEntry(
    db,
    'CONTRIBUTION_TASK_COMPLETED',
    { task_id: task.task_id, player_id: player.player_id, task_type: task.task_type, reward_pending: reward },
    [signature],
  );
  appendLedgerEntry(db, 'CONTRIBUTION_CREDITS_PENDING', {
    player_id: player.player_id,
    task_id: task.task_id,
    amount: reward,
    pending_total: balance.pending_credits,
  });
  return { ok: true, value: task };
}

// ---------------------------------------------------------------------------
// Audits -> finalize or fail
// ---------------------------------------------------------------------------

/**
 * Simulated audit: re-derive the expected hash from the actual local data the
 * task referenced. If the data is gone (or a validation re-run disagrees),
 * the audit fails, the pending reward is voided and reputation drops.
 */
function performAuditCheck(db: Db, task: ContributionTask): { expected: string; submitted: string } {
  // synthetic content (assigned when no real data existed yet) is held by
  // the simulated node itself, so its hash always re-derives
  if (task.content_ref === 'SYNTHETIC') {
    return { expected: task.payload_hash, submitted: task.payload_hash };
  }
  switch (task.task_type) {
    case 'VALIDATE_BATTLE_REPLAY': {
      const battle = findBattle(db, task.content_ref);
      if (!battle) return { expected: task.payload_hash, submitted: 'MISSING_DATA' };
      // actually re-run the deterministic engine (real useful work)
      const rerun = replayFinalHash(battle.config, battle.turns);
      return {
        expected: battle.final_state_hash,
        submitted: rerun,
      };
    }
    case 'STORE_REPLAY_CHUNK':
    case 'SERVE_REPLAY_CHUNK': {
      const battle = findBattle(db, task.content_ref);
      const assignment = db.storage_assignments.find(
        (a) => a.node_id === task.node_id && a.content_id === task.content_ref && a.active,
      );
      if (task.task_type === 'STORE_REPLAY_CHUNK' && !assignment) {
        return { expected: task.payload_hash, submitted: 'ASSIGNMENT_REVOKED' };
      }
      return { expected: task.payload_hash, submitted: battle ? battle.replay_hash : 'MISSING_DATA' };
    }
    case 'STORE_ARTIST_PACK_CHUNK': {
      const pack = db.artist_packs.find((p) => p.pack_id === task.content_ref);
      return {
        expected: task.payload_hash,
        submitted: pack ? sha256Hex(stableStringify(pack)) : 'MISSING_DATA',
      };
    }
    case 'VERIFY_ASSET_HASH': {
      const move = db.moves.find((m) => m.move_id === task.content_ref);
      return { expected: task.payload_hash, submitted: move ? move.data_hash : 'MISSING_DATA' };
    }
    case 'MIRROR_RULESET_DATA':
      return { expected: task.payload_hash, submitted: sha256Hex('ruleset:v1') };
  }
}

function updateReputation(db: Db, playerId: string, task: ContributionTask, passed: boolean): NodeReputation | null {
  const reputation = findReputation(db, playerId);
  if (!reputation) return null;
  const delta = passed ? STEWARDSHIP.audit_pass_score_delta : STEWARDSHIP.audit_fail_score_delta;
  const lo = STEWARDSHIP.reputation_score_min;
  const hi = STEWARDSHIP.reputation_score_max;
  if (task.task_type.startsWith('STORE')) reputation.storage_score = clamp(reputation.storage_score + delta, lo, hi);
  else if (task.task_type === 'SERVE_REPLAY_CHUNK') reputation.bandwidth_score = clamp(reputation.bandwidth_score + delta, lo, hi);
  else reputation.validation_score = clamp(reputation.validation_score + delta, lo, hi);
  reputation.uptime_score = clamp(reputation.uptime_score + (passed ? 1 : -5), lo, hi);
  if (passed) reputation.successful_audits += 1;
  else reputation.failed_audits += 1;

  const avg = Math.trunc(
    (reputation.storage_score + reputation.bandwidth_score + reputation.validation_score + reputation.uptime_score) / 4,
  );
  reputation.reputation_level = clamp(Math.trunc(avg / 20) + (reputation.failed_audits > 3 ? -1 : 0), 0, 5);

  appendLedgerEntry(db, 'NODE_REPUTATION_UPDATED', {
    player_id: playerId,
    node_id: reputation.node_id,
    task_id: task.task_id,
    passed,
    reputation_level: reputation.reputation_level,
    failed_audits: reputation.failed_audits,
    successful_audits: reputation.successful_audits,
  });
  return reputation;
}

export function auditTask(db: Db, player: Player, taskId: string, signature: string): Result<ContributionAudit> {
  const task = db.contribution_tasks.find((t) => t.task_id === taskId);
  if (!task) return err('task not found');
  if (task.assigned_player_id !== player.player_id) return err('not your task');
  if (task.status !== 'AUDIT_PENDING') return err(`task is ${task.status}, not AUDIT_PENDING`);

  const { expected, submitted } = performAuditCheck(db, task);
  const passed = expected === submitted;

  const audit: ContributionAudit = {
    audit_id: newId(db, 'AUD', (id) => db.audits.some((a) => a.audit_id === id)),
    task_id: task.task_id,
    node_id: task.node_id,
    audit_type: task.task_type === 'VALIDATE_BATTLE_REPLAY' ? 'REVALIDATION' : task.task_type.startsWith('STORE') ? 'STORAGE_PROOF' : 'HASH_CHALLENGE',
    challenge: `prove:${task.content_ref}:${task.payload_hash.slice(0, 12)}`,
    expected_hash: expected,
    submitted_hash: submitted,
    passed,
    created_at: Date.now(),
  };
  db.audits.push(audit);
  appendLedgerEntry(
    db,
    'CONTRIBUTION_AUDIT_CREATED',
    { audit_id: audit.audit_id, task_id: task.task_id, player_id: player.player_id, audit_type: audit.audit_type, challenge: audit.challenge },
    [signature],
  );

  const balance = getBalance(db, player);
  const assignment = db.storage_assignments.find(
    (a) => a.node_id === task.node_id && a.content_id === task.content_ref,
  );

  if (passed) {
    task.status = 'FINALIZED';
    const amount = task.reward_pending;
    balance.pending_credits = Math.max(0, balance.pending_credits - amount);
    player.credits += amount;
    balance.finalized_credits = player.credits;
    if (assignment) {
      assignment.proof_success_count += 1;
      assignment.last_proof_at = Date.now();
    }
    appendLedgerEntry(db, 'CONTRIBUTION_AUDIT_PASSED', {
      audit_id: audit.audit_id,
      task_id: task.task_id,
      player_id: player.player_id,
    });
    appendLedgerEntry(db, 'CONTRIBUTION_CREDITS_FINALIZED', {
      player_id: player.player_id,
      task_id: task.task_id,
      amount,
      finalized_total: player.credits,
    });
  } else {
    task.status = 'FAILED';
    // void the pending reward - no credit for unproven work
    balance.pending_credits = Math.max(0, balance.pending_credits - task.reward_pending);
    balance.lifetime_earned = Math.max(0, balance.lifetime_earned - task.reward_pending);
    task.reward_pending = 0;
    if (assignment) {
      assignment.proof_fail_count += 1;
      assignment.active = false;
      appendLedgerEntry(db, 'STORAGE_ASSIGNMENT_REVOKED', {
        assignment_id: assignment.assignment_id,
        node_id: assignment.node_id,
        player_id: player.player_id,
        reason: 'failed audit',
      });
    }
    appendLedgerEntry(db, 'CONTRIBUTION_AUDIT_FAILED', {
      audit_id: audit.audit_id,
      task_id: task.task_id,
      player_id: player.player_id,
      expected_hash: expected,
      submitted_hash: submitted,
    });
  }

  updateReputation(db, player.player_id, task, passed);
  return { ok: true, value: audit };
}

// ---------------------------------------------------------------------------
// Daily reward estimate (the reward model from shared/constants.ts)
// ---------------------------------------------------------------------------

export function estimateDailyReward(db: Db, playerId: string): number {
  const node = findNode(db, playerId);
  if (!node || !node.enabled) return 0;
  const reputation = findReputation(db, playerId);
  const totalAudits = reputation ? reputation.successful_audits + reputation.failed_audits : 0;
  // proof_success_rate as an integer percent (default 100 for new nodes)
  const successRate = totalAudits > 0 ? Math.trunc((reputation!.successful_audits * 100) / totalAudits) : 100;

  const storageReward = Math.trunc(
    (node.storage_mb_pledged * successRate * STEWARDSHIP.storage_rate_per_100mb) / (100 * 100),
  );
  // simulated verified serving volume ~ pledge; diversity multiplier 1 in MVP
  const diversityMultiplier = 1;
  const bandwidthReward = Math.trunc(
    (node.bandwidth_kbps_pledged * diversityMultiplier * STEWARDSHIP.bandwidth_rate_per_100kbps) / 100,
  );
  const computeReward = STEWARDSHIP.compute_rate[node.compute_tier] ?? 0;
  const penalties = reputation ? Math.min(reputation.failed_audits, 5) * STEWARDSHIP.failed_audit_penalty_credits : 0;

  const total = storageReward + bandwidthReward + computeReward - penalties;
  return clamp(total, 0, STEWARDSHIP.max_daily_estimate);
}

// ---------------------------------------------------------------------------
// Status for the UI
// ---------------------------------------------------------------------------

export function stewardshipStatus(db: Db, playerId: string): StewardshipStatus | { error: string } {
  const player = findPlayer(db, playerId);
  if (!player) return { error: 'unknown player' };
  expireOldTasks(db);
  const mine = db.contribution_tasks.filter((t) => t.assigned_player_id === playerId);
  const nodeIds = new Set(db.nodes.filter((n) => n.player_id === playerId).map((n) => n.node_id));
  return {
    profile: findNode(db, playerId) ?? null,
    balance: getBalance(db, player),
    reputation: findReputation(db, playerId) ?? null,
    open_tasks: mine.filter((t) => t.status === 'ASSIGNED' || t.status === 'AUDIT_PENDING'),
    recent_tasks: [...mine].sort((a, b) => b.assigned_at - a.assigned_at).slice(0, 10),
    recent_audits: [...db.audits].filter((a) => nodeIds.has(a.node_id)).slice(-10).reverse(),
    estimated_credits_per_day: estimateDailyReward(db, playerId),
  };
}
