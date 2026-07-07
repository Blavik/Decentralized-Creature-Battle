# Creature Protocol — MVP Protocol Overview

A lightweight, deterministic creature-battling protocol designed around compact
data, reproducible simulation, and future decentralized ownership. This MVP
proves the protocol locally: everything a future network of untrusted nodes
would verify is already verifiable on your machine.

## Layers of trust (do not confuse these)

| Mechanism | Purpose | Where |
|---|---|---|
| **Luhn checksum** | Typo detection in human-readable IDs. Not security. | `shared/luhn.ts`, `core/src/checksum.c` |
| **SHA-256 hash** | Tamper detection on objects, replays, ledger entries. | `server/src/crypto.ts` |
| **FNV-1a 32 hash** | Deterministic *state* hashing inside the battle engine. Portable, NOT cryptographic. | `shared/fnv.ts`, `core/src/checksum.c` |
| **ECDSA signature** | Authority/approval: proves the owner of a key issued an action. | WebCrypto (browser) + `node:crypto` (server) |
| **Hash-chain ledger** | Shared history simulation (mock blockchain). | `server/src/ledger.ts` |
| **Encryption** | Future privacy layer. Not implemented in the MVP. | — |

## Determinism rules

The battle engine (`shared/engine.ts`, canonically `core/src/battle.c`) must be
bit-for-bit reproducible everywhere:

- **Integer math only.** No floats anywhere in battle logic. Modifiers are
  integer ratios (e.g. type effectiveness 3/2), divisions floor.
- **Deterministic PRNG.** xorshift32 seeded by the battle seed. Rolls are
  consumed in a fixed, documented order:
  1. turn-order tie-break — only when priority *and* speed tie
  2. accuracy roll `range(100)` per action
  3. damage roll `85 + range(16)` — only if power > 0 and the move hit
  4. effect roll `range(100)` — only if the move has an effect and hit
- **Explicit inputs.** A battle is fully described by `(config, seed, choices)`.
  No clocks, no platform randomness, no hidden server state.
- **State hashes.** After every turn the engine hashes
  `turn|hpA|hpB|stages|uses|prngState` with FNV-1a. Any divergence between two
  implementations is caught at the first differing turn.
- **Versioned ruleset.** Every creature, move, and battle references
  `ruleset_version`. Changing any formula requires a version bump.

Given the same creature data, move data, battle seed, and turn choices, the
final state hash is always identical — across the TypeScript engine, the C
core, the server, any browser, and any future validator node.

## Damage formula (v1)

```
base          = (attacker_attack * move_power) / max(1, defender_defense)
level_scaled  = (base * (50 + attacker_level)) / 50
type_scaled   = (level_scaled * type_num) / type_den
random_scaled = (type_scaled * roll) / 100          # roll ∈ [85, 100]
damage        = clamp(random_scaled, 1, 9999)       # 0 if power=0 or immune
```

Support values: `max_hp = hp_base * 2 + level * 2`; buff stages −3…+3 multiply
stats by `(4+s)/4` (positive) or `4/(4−s)` (negative); heal = `max_hp / 4`.

## Battle flow

1. A challenge pairs two creatures and fixes a battle seed.
2. Each player picks a move index each turn.
3. Order: priority desc → speed desc → PRNG tie-break.
4. Accuracy, damage, then effect resolve per the PRNG order above.
5. Out-of-uses moves fall back to *Struggle* (20 power, neutral).
6. Battle ends on faint, or at `MAX_TURNS=50` by remaining-HP fraction
   (tie = draw).

## Simulated decentralization

The MVP simulates the future network locally:

- **Ledger** (`data/ledger.json`): append-only hash chain of every event —
  see [ledger_format.md](ledger_format.md).
- **Validators**: after every battle, 3 local validators independently re-run
  the replay from the initial data and compare final state hashes. All must
  agree for the battle to be marked *verified* (`server/src/validators.ts`).
- **Client re-simulation**: the replay viewer re-runs every battle in your
  browser with the shared engine and displays whether your locally computed
  hash matches the recorded one.
- **Signatures**: minting, trading, contribution and progression requests are
  ECDSA-signed by browser-held keys; the server verifies before acting.

## Signed request envelope

Every mutating REST call is wrapped as:

```json
{ "player_id": "PLR-…", "payload": { }, "signature": "base64" }
```

The signature is ECDSA P-256/SHA-256 over the **stable JSON** serialization of
`payload` (keys sorted recursively at every depth — `shared/stableJson.ts`).
All protocol hashes use the same serialization.

## Intentionally NOT production-grade (MVP honesty list)

- No real blockchain — a single local hash-chain file simulates history.
- No real currency — credits are simulated contribution points.
- Private keys sit in browser `localStorage` as extractable JWKs.
- No replay protection/nonces on signed requests.
- WebSocket messages are trusted by claimed `player_id` after HELLO
  (REST mutations are signature-verified; WS signing is future work).
- The server is a single trusted authority; validators are simulated locally.
- No NFT ownership — the ledger records transfers but nothing is on-chain.

## What a real network would replace

| MVP piece | Future replacement |
|---|---|
| `data/ledger.json` hash chain | Distributed ledger / chain with consensus |
| 3 local validators | Independent validator nodes staking on battle results |
| Single LAN server | Peer-to-peer relays + any node can host battles |
| Mock credit economy | On-chain token earned for verifiable network contribution |
| localStorage keys | Real wallet integration / secure enclaves |
| JSON objects | Compact binary encoding of the same schemas |
