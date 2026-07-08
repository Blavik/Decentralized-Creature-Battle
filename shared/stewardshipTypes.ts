/**
 * Stewardship Network protocol types (MVP - local simulation).
 *
 * Players pledge storage/bandwidth/compute to help preserve and validate the
 * game world ("network stewardship", NOT mining) and earn Contribution
 * Credits only after simulated useful work passes audits.
 *
 * ANTI-FARMING DESIGN NOTES - the real future network must prevent:
 *  - fake storage        (claiming to store data you don't hold)
 *  - self-serving loops  (serving your own requests for bandwidth credit)
 *  - fake validation     (attesting results without re-running them)
 *  - Sybil node farms    (thousands of fake identities splitting rewards)
 *  - delete-after-reward (dropping data once credits land)
 *  - self-only storage   (hoarding only your own assets)
 *  - collusion traffic   (nodes generating fake demand for each other)
 *
 * The MVP simulates the countermeasures locally: random task assignment,
 * credits held as PENDING until audits pass, audit pass/fail with reputation
 * penalties, and hard reward caps. See docs/stewardship_network.md.
 */

export type ComputeTier = 'none' | 'light' | 'normal';

export interface NodeContributionProfile {
  player_id: string;
  node_id: string; // NOD-XXXX-XXXX-XXXX (Luhn)
  storage_mb_pledged: number;
  bandwidth_kbps_pledged: number;
  compute_tier: ComputeTier;
  enabled: boolean;
  created_at: number;
  updated_at: number;
}

export type ContributionTaskType =
  | 'STORE_REPLAY_CHUNK'
  | 'STORE_ARTIST_PACK_CHUNK'
  | 'SERVE_REPLAY_CHUNK'
  | 'VALIDATE_BATTLE_REPLAY'
  | 'VERIFY_ASSET_HASH'
  | 'MIRROR_RULESET_DATA';

export type ContributionTaskStatus =
  | 'ASSIGNED'
  | 'COMPLETED'
  | 'AUDIT_PENDING'
  | 'FINALIZED'
  | 'FAILED'
  | 'EXPIRED';

export interface ContributionTask {
  task_id: string; // TSK-XXXX-XXXX-XXXX (Luhn)
  assigned_player_id: string;
  node_id: string;
  task_type: ContributionTaskType;
  status: ContributionTaskStatus;
  /** hash of the simulated content this task covers (real data where possible) */
  payload_hash: string;
  /** id of the content the task references (battle id, move id, 'RULESET', …) */
  content_ref: string;
  assigned_at: number;
  expires_at: number;
  completed_at: number | null;
  reward_pending: number;
  audit_required: boolean;
}

export interface StorageAssignment {
  assignment_id: string; // STA-XXXX-XXXX-XXXX (Luhn)
  node_id: string;
  content_id: string;
  content_type: 'replay' | 'artist_pack' | 'ruleset';
  chunk_hash: string;
  size_bytes: number;
  assigned_at: number;
  last_proof_at: number | null;
  proof_success_count: number;
  proof_fail_count: number;
  active: boolean;
}

export type AuditType = 'STORAGE_PROOF' | 'REVALIDATION' | 'HASH_CHALLENGE';

export interface ContributionAudit {
  audit_id: string; // AUD-XXXX-XXXX-XXXX (Luhn)
  task_id: string;
  node_id: string;
  audit_type: AuditType;
  /** what the auditor asked for (e.g. "re-hash content_ref with salt") */
  challenge: string;
  expected_hash: string;
  submitted_hash: string;
  passed: boolean;
  created_at: number;
}

export interface NodeReputation {
  player_id: string;
  node_id: string;
  storage_score: number; // 0-100
  bandwidth_score: number; // 0-100
  validation_score: number; // 0-100
  uptime_score: number; // 0-100
  failed_audits: number;
  successful_audits: number;
  reputation_level: number; // 0-5, derived from scores + audit history
}

export interface CreditBalance {
  player_id: string;
  /** spendable credits - mirrors Player.credits (single source kept in sync) */
  finalized_credits: number;
  /** earned but not yet audited - NEVER spendable */
  pending_credits: number;
  lifetime_earned: number;
  lifetime_spent: number;
}

/** What the Stewardship UI shows for one player. */
export interface StewardshipStatus {
  profile: NodeContributionProfile | null;
  balance: CreditBalance;
  reputation: NodeReputation | null;
  open_tasks: ContributionTask[];
  recent_tasks: ContributionTask[];
  recent_audits: ContributionAudit[];
  estimated_credits_per_day: number;
}
