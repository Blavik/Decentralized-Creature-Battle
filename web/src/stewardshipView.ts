/** Network Stewardship screen: pledges, tasks, audits, credits, reputation. */

import { api } from './api';
import { el, toast, toastError } from './state';
import { getIdentity } from './wallet';
import { requireIdentityCard } from './mintView';
import type { ContributionTask, StewardshipStatus } from '../../shared/types';
import { STEWARDSHIP } from '../../shared/constants';

const TASK_LABELS: Record<string, string> = {
  STORE_REPLAY_CHUNK: 'Store a battle replay chunk',
  STORE_ARTIST_PACK_CHUNK: 'Store an artist pack chunk',
  SERVE_REPLAY_CHUNK: 'Serve a replay chunk to a peer',
  VALIDATE_BATTLE_REPLAY: 'Re-validate a battle replay',
  VERIFY_ASSET_HASH: 'Verify an asset hash',
  MIRROR_RULESET_DATA: 'Mirror ruleset data',
};

export async function renderStewardship(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Network Stewardship'));
  container.append(
    el('div', { class: 'card', style: 'border-color:var(--accent)' },
      el('p', { class: 'hint', style: 'margin:0' },
        'ℹ This is a local simulation of the future decentralized contribution system. You pledge storage, bandwidth and compute to help preserve and validate the game world; useful work earns Contribution Credits that stay PENDING until an audit proves the work was real. This is stewardship, not mining - there is no coin and no real money.'),
    ),
  );
  if (!requireIdentityCard(container)) return;
  const identity = getIdentity()!;

  let status: StewardshipStatus;
  try {
    status = await api.stewardshipStatus(identity.player_id);
  } catch (err) {
    toastError(err);
    return;
  }

  const rerender = () => {
    container.innerHTML = '';
    void renderStewardship(container);
  };

  // ---- balances ------------------------------------------------------------
  container.append(
    el('div', { class: 'card' },
      el('h2', {}, 'Contribution Credits'),
      el('div', { class: 'row' },
        el('span', { class: 'tag good' }, `finalized (spendable): ${status.balance.finalized_credits}`),
        el('span', { class: 'tag warn' }, `pending (awaiting audit): ${status.balance.pending_credits}`),
        el('span', { class: 'tag' }, `lifetime earned: ${status.balance.lifetime_earned}`),
        el('span', { class: 'tag' }, `lifetime spent: ${status.balance.lifetime_spent}`),
      ),
      el('p', { class: 'hint' },
        'Only finalized credits can be spent (minting, catching, market). Pending credits finalize when an audit passes - and are voided when one fails.'),
    ),
  );

  // ---- node profile ----------------------------------------------------------
  const profile = status.profile;
  const enabled = el('input', { type: 'checkbox' });
  enabled.checked = profile?.enabled ?? false;
  const storage = el('input', { type: 'number', min: '0', max: String(STEWARDSHIP.max_storage_mb), value: String(profile?.storage_mb_pledged ?? 256), step: '64' });
  const bandwidth = el('input', { type: 'number', min: '0', max: String(STEWARDSHIP.max_bandwidth_kbps), value: String(profile?.bandwidth_kbps_pledged ?? 512), step: '64' });
  const compute = el('select', {});
  for (const tier of ['none', 'light', 'normal']) {
    const opt = el('option', { value: tier }, tier);
    if ((profile?.compute_tier ?? 'light') === tier) opt.selected = true;
    compute.append(opt);
  }
  const saveBtn = el('button', {}, profile ? 'Update node profile' : 'Create node profile');
  saveBtn.addEventListener('click', async () => {
    try {
      saveBtn.disabled = true;
      await api.stewardshipProfile({
        storage_mb_pledged: Number(storage.value),
        bandwidth_kbps_pledged: Number(bandwidth.value),
        compute_tier: compute.value,
        enabled: enabled.checked,
      });
      toast('Node profile saved');
      rerender();
    } catch (err) {
      toastError(err);
      saveBtn.disabled = false;
    }
  });

  container.append(
    el('div', { class: 'card' },
      el('h2', {}, profile ? `Node ${profile.node_id}` : 'Set up your node'),
      el('label', { class: 'row', style: 'cursor:pointer' }, enabled, el('span', {}, 'Enable contribution')),
      el('div', { class: 'grid' },
        el('div', {}, el('label', {}, 'Storage pledge (MB)'), storage),
        el('div', {}, el('label', {}, 'Bandwidth pledge (kbps)'), bandwidth),
        el('div', {}, el('label', {}, 'Compute tier'), compute),
      ),
      el('div', { class: 'row', style: 'margin-top:10px' },
        saveBtn,
        el('span', { class: 'tag good' }, `estimated ~${status.estimated_credits_per_day} credits/day`),
      ),
      el('p', { class: 'hint' },
        `Estimate = storage + bandwidth + compute rewards minus audit penalties, capped at ${STEWARDSHIP.max_daily_estimate}/day.`),
    ),
  );

  // ---- reputation -------------------------------------------------------------
  if (status.reputation) {
    const r = status.reputation;
    const bar = (label: string, value: number) =>
      el('div', { class: 'statbar' },
        el('span', { style: 'width:88px' }, label),
        el('div', { class: 'bar' }, el('i', { style: `width:${value}%` })),
        el('span', { class: 'mono' }, String(value)),
      );
    container.append(
      el('div', { class: 'card' },
        el('h2', {}, `Node reputation · level ${r.reputation_level}/5`),
        bar('storage', r.storage_score),
        bar('bandwidth', r.bandwidth_score),
        bar('validation', r.validation_score),
        bar('uptime', r.uptime_score),
        el('div', { class: 'row', style: 'margin-top:8px' },
          el('span', { class: 'tag good' }, `✓ ${r.successful_audits} audits passed`),
          el('span', { class: r.failed_audits > 0 ? 'tag bad' : 'tag' }, `✗ ${r.failed_audits} audits failed`),
        ),
      ),
    );
  }

  // ---- tasks -------------------------------------------------------------------
  const tasksCard = el('div', { class: 'card' }, el('h2', {}, 'Contribution tasks'));
  const requestBtn = el('button', {}, '📥 Request tasks');
  requestBtn.addEventListener('click', async () => {
    try {
      requestBtn.disabled = true;
      const tasks = await api.stewardshipRequestTasks();
      toast(`Assigned ${tasks.length} task(s)`);
      rerender();
    } catch (err) {
      toastError(err);
      requestBtn.disabled = false;
    }
  });
  const auditAllBtn = el('button', { class: 'secondary' }, '🔍 Run audits');
  auditAllBtn.addEventListener('click', async () => {
    const pending = status.open_tasks.filter((t) => t.status === 'AUDIT_PENDING');
    if (pending.length === 0) return toast('nothing awaiting audit', true);
    auditAllBtn.disabled = true;
    let passed = 0;
    let failed = 0;
    for (const task of pending) {
      try {
        const audit = await api.stewardshipAudit(task.task_id);
        if (audit.passed) passed++;
        else failed++;
      } catch (err) {
        toastError(err);
      }
    }
    toast(`Audits done: ${passed} passed${failed ? `, ${failed} FAILED` : ''}`, failed > 0);
    rerender();
  });
  tasksCard.append(el('div', { class: 'row' }, requestBtn, auditAllBtn));

  const taskRow = (task: ContributionTask) => {
    const row = el('div', { class: 'row', style: 'margin-top:8px; padding-top:8px; border-top:1px solid var(--line)' });
    const statusTag =
      task.status === 'FINALIZED' ? 'tag good'
      : task.status === 'FAILED' || task.status === 'EXPIRED' ? 'tag bad'
      : task.status === 'AUDIT_PENDING' ? 'tag warn'
      : 'tag';
    row.append(
      el('div', { style: 'flex:1; min-width:180px' },
        el('div', {}, TASK_LABELS[task.task_type] ?? task.task_type),
        el('div', { class: 'mono' }, `${task.task_id} · ${task.content_ref}`),
      ),
      el('span', { class: statusTag }, task.status),
      el('span', { class: 'tag' }, `+${task.reward_pending || (STEWARDSHIP.task_rewards[task.task_type] ?? 1)} cr`),
    );
    if (task.status === 'ASSIGNED') {
      const doBtn = el('button', { class: 'small' }, 'Complete');
      doBtn.addEventListener('click', async () => {
        try {
          await api.stewardshipCompleteTask(task.task_id);
          toast('Task completed - credits pending audit');
          rerender();
        } catch (err) { toastError(err); }
      });
      row.append(doBtn);
    } else if (task.status === 'AUDIT_PENDING') {
      const auditBtn = el('button', { class: 'small secondary' }, 'Audit');
      auditBtn.addEventListener('click', async () => {
        try {
          const audit = await api.stewardshipAudit(task.task_id);
          toast(audit.passed ? 'Audit passed - credits finalized!' : 'Audit FAILED - reward voided', !audit.passed);
          rerender();
        } catch (err) { toastError(err); }
      });
      row.append(auditBtn);
    }
    return row;
  };

  if (status.recent_tasks.length === 0) {
    tasksCard.append(el('p', { class: 'hint' }, 'No tasks yet - enable your node and request some.'));
  } else {
    for (const task of status.recent_tasks) tasksCard.append(taskRow(task));
  }
  container.append(tasksCard);

  // ---- recent audits -------------------------------------------------------------
  if (status.recent_audits.length) {
    const auditCard = el('div', { class: 'card' }, el('h2', {}, 'Recent audits'));
    for (const audit of status.recent_audits) {
      auditCard.append(
        el('div', { class: 'row', style: 'margin-top:6px' },
          el('span', { class: audit.passed ? 'tag good' : 'tag bad' }, audit.passed ? 'PASS' : 'FAIL'),
          el('span', { class: 'tag' }, audit.audit_type),
          el('span', { class: 'mono', style: 'flex:1' }, audit.challenge),
        ),
      );
    }
    container.append(auditCard);
  }
}
