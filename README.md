# Creature Protocol MVP

A local-first, LAN-playable prototype of a **decentralized creature-battling
protocol**: mint creatures and moves, battle friends from any phone browser on
your Wi-Fi, and watch every battle be deterministically re-simulated and
verified — by simulated validators on the server *and* by your own browser.

No real blockchain. No real money. The point is to prove the protocol:
compact signed data objects, integer-only deterministic battles, compact
replays, a hash-chain ledger, and a local social battle loop.

## Quick start

```bash
npm install
npm run dev        # dev mode: http://localhost:5173 (hot reload)
```

For playing with friends on your Wi-Fi:

```bash
npm run host       # builds the web app, binds 0.0.0.0, prints your LAN URL
```

The server prints something like:

```
  Local:   http://localhost:8787
  LAN:     http://192.168.1.23:8787   (share this with friends on your Wi-Fi)
```

Friends open the LAN URL on their phone/PC browser — nothing to install.

## Tests

```bash
npm test           # 50 TypeScript tests: engine, luhn, prng, ledger, minting, economy
npm run test:c     # builds + runs the canonical C core tests (needs gcc/clang)
npx tsx scripts/smoke.ts   # end-to-end: 2 simulated players vs a running server
```

The TS engine and the C core share a **golden hash test**: the same battle
input must produce final state hash `20d39bfd` in both languages.

## How to play

1. **Wallet** → create your local player identity (an ECDSA keypair is
   generated in your browser; export it as JSON to back it up).
2. **Contribute** → press "Contribute to network" to simulate contribution
   tasks and earn credits (5 per task).
3. **Mint Creature** (10 credits) → pick species, type, distribute a 300-point
   stat budget, shuffle your generated pixel sprite, choose up to 4 moves.
4. **Mint Move** (5 credits, optional) → design custom moves within ruleset
   limits (no scripting — moves are pure data).
5. **Battle** → create a challenge and share the `CHL-…` code, or join an open
   challenge. Pick a move each turn; the server resolves deterministically.
6. **Feed** → every finished battle appears with a ✓/✗ verification badge.
   **Watch replay** re-simulates the whole battle *in your browser* from the
   replay data and checks the final hash itself.
7. **Market** → list creatures/moves for credits; buying transfers ownership
   and records it on the ledger.
8. **Ledger** → see the append-only hash chain of everything that happened,
   plus live chain validation.

## What's where

```
core/       Canonical C99 battle core (prng, checksum, battle) + tests
shared/     TypeScript mirror of the core + protocol types/constants
            (engine.ts, formulas.ts, prng.ts, fnv.ts, luhn.ts, stableJson.ts)
server/     Node HTTP + WebSocket server: ledger, minting, battles,
            validators, feed, marketplace, JSON persistence
web/        Vite + TypeScript + Canvas client (no framework)
tests/      TypeScript test suite (node:test)
scripts/    smoke.ts — end-to-end test / demo data seeder
data/       JSON persistence (created at first run, gitignored)
docs/       protocol.md, creature_format.md, move_format.md,
            battle_replay_format.md, ledger_format.md, roadmap.md
```

## The core idea in 30 seconds

A battle is fully described by `(creatures, moves, seed, per-turn choices)`.
The engine uses only integers and a seeded xorshift32 PRNG, so **anyone can
re-run any battle and get the same result** — the same code runs on the
server, in three simulated validators, and again in every spectator's browser.
Ownership and history live in signed objects on an append-only hash chain.
Replace the local pieces with networked ones and you have a decentralized
battle protocol; that swap is the roadmap.

## MVP limitations (on purpose)

- The "blockchain" is a local hash-chain JSON file with a single writer.
- Credits are simulated by a button, not real contribution proofs.
- Private keys live in browser localStorage (extractable) — prototype only.
- Signed requests have no replay protection; WS actions trust the HELLO
  player id.
- The LAN server is the single authority (validators are simulated locally).

See [docs/protocol.md](docs/protocol.md) for the full honesty list and
[docs/roadmap.md](docs/roadmap.md) for what replaces each piece.

## Requirements

- Node.js 18+ (developed on Node 24)
- Optional: gcc or clang for the C core tests
- A modern browser (WebCrypto ECDSA is required — all current browsers)
