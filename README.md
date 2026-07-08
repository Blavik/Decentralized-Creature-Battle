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
npm test           # 79 TypeScript tests: engine, luhn, prng, ledger, minting,
                   # economy, stewardship, tiny world + care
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

## Network Stewardship MVP

The economy now models the future decentralized network as a local
simulation. On the **Stewardship** tab you pledge storage/bandwidth/compute
for your node, request randomly assigned tasks (store replay chunks,
re-validate battles, verify asset hashes…), and complete them for
**pending** credits. Credits only become **finalized (spendable)** when a
simulated audit proves the work - failed audits void the reward and damage
your node's reputation. Only finalized credits can be spent (minting,
catching, market). This is stewardship, not mining: no coin, no real money,
hard reward caps. Details + anti-farming design:
[docs/stewardship_network.md](docs/stewardship_network.md). The old
one-click contribute button remains as a legacy demo shortcut.

## Tiny World / Local Scene MVP

The **Explore** tab renders a tiny deterministic tile world (16×16 chunks,
generated sprites, a few KB per scene). Walk with WASD/arrows or the mobile
D-pad, collect berries, and trigger encounters in tall grass with creatures
from **signed, human-made artist packs** (Mosslight Pack, Neon Alley Pack).
Observe discoveries or catch them - commons are free, rares cost finalized
stewardship credits (one free catch per day). Caught creatures carry origin
tags ("Found in Mosslight Cafe Demo Scene"), care stats, and a species
template link. Local scenes are joined manually by code with a temporary
anonymous session id - no GPS, no Bluetooth, no tracking
([docs/local_scenes_privacy.md](docs/local_scenes_privacy.md)). The **Home**
tab is your habitat: feed, rest, play, clean and train your creatures, and
play the Timing Training minigame for XP/bond. Everything lands on the
**World Feed** as compact playable posts. More:
[docs/tiny_world.md](docs/tiny_world.md),
[docs/creature_care.md](docs/creature_care.md),
[docs/artist_packs.md](docs/artist_packs.md).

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
