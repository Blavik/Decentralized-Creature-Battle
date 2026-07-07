/**
 * Simulated decentralized validators.
 *
 * After a battle resolves, N independent "validators" re-run the replay
 * from the initial data using the shared deterministic engine and check the
 * final state hash. All must agree for the battle to be marked verified.
 * This locally simulates the future decentralized battle-server concept,
 * where untrusted nodes reproduce and cross-check every battle.
 */

import type { BattleConfig } from './types';
import { replayFinalHash } from '../../shared/engine';

export const VALIDATOR_IDS = ['validator-local-1', 'validator-local-2', 'validator-local-3'];

export interface ValidationOutcome {
  validator_ids: string[];
  verified: boolean;
  results: Array<{ validator_id: string; final_hash: string; agrees: boolean }>;
}

export function runValidators(
  config: BattleConfig,
  turns: Array<{ player_a_move_index: number; player_b_move_index: number }>,
  expectedFinalHash: string,
): ValidationOutcome {
  const results = VALIDATOR_IDS.map((validator_id) => {
    // Each validator independently re-simulates the battle from scratch.
    const final_hash = replayFinalHash(config, turns);
    return { validator_id, final_hash, agrees: final_hash === expectedFinalHash };
  });
  return {
    validator_ids: VALIDATOR_IDS,
    verified: results.every((r) => r.agrees),
    results,
  };
}
