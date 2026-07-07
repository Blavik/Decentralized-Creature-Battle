# Roadmap

## Done in this MVP

- Deterministic integer-only battle engine (TS reference + canonical C99 core,
  cross-verified by a shared golden hash test)
- Luhn-checked human-readable IDs; SHA-256 object/ledger hashing;
  ECDSA P-256 signing from the browser
- Local append-only hash-chain ledger with full validation
- Creature + move minting with server-side rule enforcement
- Compact replay format; browser replay viewer with local re-simulation
- LAN multiplayer over WebSocket (challenge codes, live turn-based battles)
- 3 simulated validators re-running every battle
- Contribution credits, XP/level progression, mock marketplace with
  ownership transfer
- Responsive web UI with generated pixel sprites and Canvas battle animations

## Near term (protocol hardening)

- Nonce/timestamp replay protection on signed requests
- Sign WebSocket battle actions (per-turn signatures → non-repudiable replays)
- Both players co-sign the battle result (`signatures` on `BattleResult`)
- Compile the C core to WASM and run it in browser + server so one binary is
  the single source of truth
- Binary encoding of creature/move/replay objects (already integer-only)
- Ruleset v2: more effects (status conditions, speed stages, multi-hit),
  held items, 2v2

## Mid term (real decentralization)

- Replace the LAN server with peer discovery + relay nodes
- Validator nodes: any peer can re-run battles and attest results
- Replicated ledger with a simple consensus scheme between known peers
- Contribution proofs: credits for actually hosting replays/relaying packets
  instead of a button
- Asset chunk storage (encrypted sprite/sound packs served by peers)

## Long term (the vision)

- Real chain integration for ownership + transfers (the mock ledger's event
  types map 1:1 to on-chain events)
- Cross-server battles with staked validation
- Creature evolution, breeding from mint nonces, seasonal rulesets
- Social layer: profiles, followings, curated battle feeds, tournaments
