import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyDb, type Db } from '../server/src/storage';
import {
  upsertNodeProfile,
  requestTasks,
  completeTask,
  auditTask,
  estimateDailyReward,
  findReputation,
} from '../server/src/stewardship';
import { getBalance, spendCredits } from '../server/src/economy';
import { validateLedger } from '../server/src/ledger';
import { sha256Hex } from '../server/src/crypto';
import { STEWARDSHIP } from '../shared/constants';
import type { ContributionTask, Player } from '../shared/types';

function setup(): { db: Db; player: Player } {
  const player: Player = {
    player_id: 'PLR-1111-1111-1116',
    display_name: 'Steward',
    public_key: 'k',
    credits: 0,
    created_at: 1,
  };
  const db = emptyDb();
  db.players.push(player);
  return { db, player };
}

function setupWithNode() {
  const { db, player } = setup();
  const result = upsertNodeProfile(db, player, {
    storage_mb_pledged: 512,
    bandwidth_kbps_pledged: 1024,
    compute_tier: 'normal',
    enabled: true,
  }, 'sig');
  assert.equal(result.ok, true);
  return { db, player, node: result.ok ? result.value : null! };
}

/** Craft a deterministic task that will PASS its audit (ruleset mirror). */
function craftPassingTask(db: Db, player: Player, nodeId: string): ContributionTask {
  const task: ContributionTask = {
    task_id: `TSK-0000-0000-00${String(db.contribution_tasks.length).padStart(2, '0')}`,
    assigned_player_id: player.player_id,
    node_id: nodeId,
    task_type: 'MIRROR_RULESET_DATA',
    status: 'ASSIGNED',
    payload_hash: sha256Hex('ruleset:v1'),
    content_ref: 'RULESET',
    assigned_at: Date.now(),
    expires_at: Date.now() + 60_000,
    completed_at: null,
    reward_pending: 0,
    audit_required: true,
  };
  db.contribution_tasks.push(task);
  return task;
}

/** Craft a task whose audit will FAIL (references missing local data). */
function craftFailingTask(db: Db, player: Player, nodeId: string): ContributionTask {
  const task: ContributionTask = {
    task_id: `TSK-9999-0000-00${String(db.contribution_tasks.length).padStart(2, '0')}`,
    assigned_player_id: player.player_id,
    node_id: nodeId,
    task_type: 'STORE_ARTIST_PACK_CHUNK',
    status: 'ASSIGNED',
    payload_hash: sha256Hex('some pack content that no longer exists'),
    content_ref: 'PAK-0000-0000-0000', // not in db -> "deleted after reward"
    assigned_at: Date.now(),
    expires_at: Date.now() + 60_000,
    completed_at: null,
    reward_pending: 0,
    audit_required: true,
  };
  db.contribution_tasks.push(task);
  return task;
}

// ---------------------------------------------------------------------------
// Profiles
// ---------------------------------------------------------------------------

test('creating a node profile works and is ledgered', () => {
  const { db, node } = setupWithNode();
  assert.match(node.node_id, /^NOD-\d{4}-\d{4}-\d{4}$/);
  assert.equal(node.enabled, true);
  assert.equal(db.ledger.some((e) => e.type === 'NODE_PROFILE_CREATED'), true);
  assert.ok(findReputation(db, node.player_id), 'reputation record created');
  assert.equal(validateLedger(db).valid, true);
});

test('updating a profile emits NODE_PROFILE_UPDATED', () => {
  const { db, player } = setupWithNode();
  const updated = upsertNodeProfile(db, player, {
    storage_mb_pledged: 1024, bandwidth_kbps_pledged: 0, compute_tier: 'light', enabled: false,
  }, 'sig');
  assert.equal(updated.ok, true);
  assert.equal(db.nodes.length, 1);
  assert.equal(db.ledger.some((e) => e.type === 'NODE_PROFILE_UPDATED'), true);
});

test('invalid pledges are rejected', () => {
  const { db, player } = setup();
  const tooMuch = upsertNodeProfile(db, player, {
    storage_mb_pledged: 999999, bandwidth_kbps_pledged: 0, compute_tier: 'none', enabled: true,
  }, 'sig');
  assert.equal(tooMuch.ok, false);
});

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

test('tasks can be requested and are randomly assigned', () => {
  const { db, player } = setupWithNode();
  const result = requestTasks(db, player, 'sig');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.ok(result.value.length >= 1);
  for (const task of result.value) {
    assert.equal(task.status, 'ASSIGNED');
    assert.equal(task.audit_required, true);
  }
  assert.equal(db.ledger.filter((e) => e.type === 'CONTRIBUTION_TASK_ASSIGNED').length, result.value.length);
});

test('disabled nodes cannot request tasks', () => {
  const { db, player } = setupWithNode();
  const node = db.nodes[0];
  node.enabled = false;
  assert.equal(requestTasks(db, player, 'sig').ok, false);
});

test('completing a task adds PENDING credits, not spendable ones', () => {
  const { db, player, node } = setupWithNode();
  const task = craftPassingTask(db, player, node.node_id);
  const result = completeTask(db, player, task.task_id, 'sig');
  assert.equal(result.ok, true);
  assert.equal(task.status, 'AUDIT_PENDING');
  const balance = getBalance(db, player);
  assert.ok(balance.pending_credits > 0);
  assert.equal(player.credits, 0); // nothing spendable yet
  assert.equal(db.ledger.some((e) => e.type === 'CONTRIBUTION_CREDITS_PENDING'), true);
});

// ---------------------------------------------------------------------------
// Audits
// ---------------------------------------------------------------------------

test('audit pass finalizes pending credits', () => {
  const { db, player, node } = setupWithNode();
  const task = craftPassingTask(db, player, node.node_id);
  completeTask(db, player, task.task_id, 'sig');
  const pendingBefore = getBalance(db, player).pending_credits;
  assert.ok(pendingBefore > 0);

  const audit = auditTask(db, player, task.task_id, 'sig');
  assert.equal(audit.ok, true);
  if (!audit.ok) return;
  assert.equal(audit.value.passed, true);
  assert.equal(task.status, 'FINALIZED');
  assert.equal(player.credits, pendingBefore); // finalized
  assert.equal(getBalance(db, player).pending_credits, 0);
  assert.equal(db.ledger.some((e) => e.type === 'CONTRIBUTION_AUDIT_PASSED'), true);
  assert.equal(db.ledger.some((e) => e.type === 'CONTRIBUTION_CREDITS_FINALIZED'), true);
});

test('audit fail voids the reward and reduces reputation', () => {
  const { db, player, node } = setupWithNode();
  const task = craftFailingTask(db, player, node.node_id);
  completeTask(db, player, task.task_id, 'sig');
  assert.ok(getBalance(db, player).pending_credits > 0);

  const reputationBefore = { ...findReputation(db, player.player_id)! };
  const audit = auditTask(db, player, task.task_id, 'sig');
  assert.equal(audit.ok, true);
  if (!audit.ok) return;
  assert.equal(audit.value.passed, false);
  assert.equal(task.status, 'FAILED');
  assert.equal(task.reward_pending, 0);
  assert.equal(player.credits, 0); // no reward for unproven work
  assert.equal(getBalance(db, player).pending_credits, 0);

  const reputation = findReputation(db, player.player_id)!;
  assert.equal(reputation.failed_audits, reputationBefore.failed_audits + 1);
  assert.ok(reputation.storage_score < reputationBefore.storage_score, 'score dropped');
  assert.equal(db.ledger.some((e) => e.type === 'CONTRIBUTION_AUDIT_FAILED'), true);
  assert.equal(db.ledger.some((e) => e.type === 'NODE_REPUTATION_UPDATED'), true);
});

// ---------------------------------------------------------------------------
// Spending rules
// ---------------------------------------------------------------------------

test('finalized credits can be spent, pending credits cannot', () => {
  const { db, player, node } = setupWithNode();
  // earn pending credits only
  const task = craftPassingTask(db, player, node.node_id);
  completeTask(db, player, task.task_id, 'sig');
  const balance = getBalance(db, player);
  assert.ok(balance.pending_credits > 0);

  // pending is not spendable
  assert.equal(spendCredits(db, player, 1).ok, false);

  // after a passing audit the same amount IS spendable
  auditTask(db, player, task.task_id, 'sig');
  const spend = spendCredits(db, player, 1);
  assert.equal(spend.ok, true);
  assert.equal(getBalance(db, player).lifetime_spent, 1);
});

// ---------------------------------------------------------------------------
// Caps (anti-farming)
// ---------------------------------------------------------------------------

test('per-task and pending caps prevent absurd credit creation', () => {
  const { db, player, node } = setupWithNode();
  // reward can never exceed max_task_reward even if the table is tampered with
  const balance = getBalance(db, player);
  balance.pending_credits = STEWARDSHIP.max_pending_credits - 1;
  const task = craftPassingTask(db, player, node.node_id);
  completeTask(db, player, task.task_id, 'sig');
  assert.ok(task.reward_pending <= 1, 'reward clipped to the remaining pending headroom');
  assert.ok(getBalance(db, player).pending_credits <= STEWARDSHIP.max_pending_credits);

  // at the cap, new tasks are refused entirely
  getBalance(db, player).pending_credits = STEWARDSHIP.max_pending_credits;
  assert.equal(requestTasks(db, player, 'sig').ok, false);
});

test('daily estimate is capped', () => {
  const { db, player } = setup();
  upsertNodeProfile(db, player, {
    storage_mb_pledged: STEWARDSHIP.max_storage_mb,
    bandwidth_kbps_pledged: STEWARDSHIP.max_bandwidth_kbps,
    compute_tier: 'normal',
    enabled: true,
  }, 'sig');
  const estimate = estimateDailyReward(db, player.player_id);
  assert.ok(estimate <= STEWARDSHIP.max_daily_estimate, `estimate ${estimate} over cap`);
  assert.ok(estimate > 0);
});

// ---------------------------------------------------------------------------
// Ledger integrity
// ---------------------------------------------------------------------------

test('ledger stays valid after a full stewardship lifecycle', () => {
  const { db, player, node } = setupWithNode();
  const pass = craftPassingTask(db, player, node.node_id);
  completeTask(db, player, pass.task_id, 'sig');
  auditTask(db, player, pass.task_id, 'sig');
  const fail = craftFailingTask(db, player, node.node_id);
  completeTask(db, player, fail.task_id, 'sig');
  auditTask(db, player, fail.task_id, 'sig');
  requestTasks(db, player, 'sig');
  const status = validateLedger(db);
  assert.equal(status.valid, true, status.error);
});
