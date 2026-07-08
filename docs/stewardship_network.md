# Stewardship Network (MVP - local simulation)

## What stewardship is

Players pledge **storage, bandwidth and compute** to help preserve and
validate the game world: hosting battle replays, mirroring artist packs and
ruleset data, serving chunks to peers, and re-validating battles with the
deterministic engine. Useful service earns **Contribution Credits**
("Stewardship Points").

## Why this is not mining

Mining burns work on purpose-less puzzles to win a lottery. Stewardship
rewards **useful service the game actually needs** - storage that holds real
replays, bandwidth that serves real peers, compute that re-runs real battles.
There is no proof-of-work, no block reward, no hash race. If the network
needs nothing from you, you earn nothing.

## Why it is not a speculative coin

Credits are a **utility meter, not a currency**: they are spent inside the
game (minting, rare catch attempts, scene event entries, market listings),
cannot be bought with money, are capped per task / per day / per pending
balance, and are voided when audits fail. No exchange, no speculation, no
real-money value - by design.

## How each contribution type works

| Service | Simulated task | Reward basis |
|---|---|---|
| **Storage** | `STORE_REPLAY_CHUNK`, `STORE_ARTIST_PACK_CHUNK` | `active_storage_mb × proof_success_rate × storage_rate` |
| **Bandwidth** | `SERVE_REPLAY_CHUNK` | `verified_kb_served × diversity_multiplier × bandwidth_rate` |
| **Compute** | `VALIDATE_BATTLE_REPLAY`, `VERIFY_ASSET_HASH` | `correct_validations × compute_rate` |
| **Uptime** | `MIRROR_RULESET_DATA` | reputation uptime score |

`final_reward = storage + bandwidth + compute − penalties`, hard-capped.
All rates live in `shared/constants.ts` (`STEWARDSHIP`) and are deliberately
simple and tunable.

## Pending → finalized: why credits wait

Work is only worth rewarding if it can be **proven after the fact**. Every
completed task earns *pending* credits; an **audit** later re-derives the
expected hash from the actual data (or re-runs the battle). Pass → credits
finalize and become spendable. Fail → the reward is voided and reputation
drops. Pending credits can never be spent, listed, or transferred.

The MVP's `VALIDATE_BATTLE_REPLAY` audit genuinely re-runs the deterministic
engine and compares final state hashes - the same mechanism the future
validator network would use.

## How audits prevent fake contribution

The real network must prevent:

- **fake storage** - claiming to store data you don't hold → storage-proof
  audits re-derive the chunk hash from actual content; missing data fails
- **self-serving bandwidth loops** - serving your own requests → tasks are
  randomly assigned by the network; a node never picks its own content
- **fake validation** - attesting without re-running → validation audits
  re-execute the battle and compare hashes
- **Sybil node farms** - many fake nodes splitting rewards → per-node open
  task caps, per-player pending caps, reputation gating
- **delete-after-reward** - dropping data once paid → storage assignments
  stay auditable after finalization; failures revoke assignments and slash
  reputation
- **storing only self-owned data** - random assignment covers all content
- **collusion traffic** - fake demand between friends → bandwidth rewards
  carry a peer-diversity multiplier (simulated as 1 in the MVP)

The MVP simulates all of this locally with: random task assignment, pending
credits, audit pass/fail, reputation penalties, and reward caps.

## What the MVP simulates vs. what a real version needs

| MVP (local simulation) | Real version |
|---|---|
| Server assigns tasks to your simulated node | DHT/coordinator assigns to real remote nodes |
| Audit checks local JSON data exists | Random cryptographic storage challenges (Merkle proofs) |
| One trusted auditor (the server) | Multiple independent auditors with stake |
| Reputation in a JSON file | Signed, portable reputation attested on the ledger |
| Diversity multiplier = 1 | Measured peer diversity from network topology |
| Credits in the local ledger | Consensus-backed balances |

## Player flow

1. Open **Stewardship** → create a node profile (storage MB, bandwidth kbps,
   compute tier, enable).
2. **Request tasks** → the network randomly assigns simulated work.
3. **Complete** tasks → credits appear as *pending*.
4. **Run audits** → passes finalize credits (spendable), failures void them
   and damage reputation.
5. Spend finalized credits on minting, rare catches, scene events, market
   listings.

The old one-click contribute button remains as **"Quick Simulated
Contribution (legacy)"** - a demo shortcut that will be removed once the
stewardship loop is the default economy.
