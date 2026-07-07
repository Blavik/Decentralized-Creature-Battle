# Ledger Format (v1) — Local Hash-Chain

`data/ledger.json` is an append-only array simulating blockchain history
without a blockchain. Each entry commits to the previous entry's hash, so any
edit to history invalidates everything after it.

```json
{
  "index": 21,
  "timestamp": 1730000000000,
  "type": "BATTLE_RESOLVED",
  "payload_hash": "sha256(stableJson(payload))",
  "previous_hash": "entry_hash of index 20 (or 64 zeros for index 0)",
  "entry_hash": "sha256(stableJson({index, timestamp, type, payload_hash, previous_hash}))",
  "signatures": ["base64 ECDSA of the triggering request, when signed"],
  "payload": { "battle_id": "BTL-…", "winner_player_id": "PLR-…" }
}
```

## Event types

```
GENESIS                 first entry, records ruleset version + hash
PLAYER_CREATED          new identity registered (public key hash recorded)
CREATURE_MINTED         creature created (data_hash + cost recorded)
MOVE_MINTED             move created
CREATURE_UPDATED        level up / nickname change (credits spent)
MOVE_ASSIGNED           creature's move list changed
BATTLE_STARTED          challenge accepted (seed + initial state hash)
BATTLE_RESOLVED         battle finished (final + replay hash, validator verdict)
XP_GRANTED              winner's creature earned XP
CONTRIBUTION_RECORDED   simulated network contribution (credits earned)
TRANSFER_RECORDED       marketplace listing / sale / cancellation
```

## Validation

`validateLedger()` (`server/src/ledger.ts`) checks every entry:

1. `index` is sequential and required fields exist,
2. `previous_hash` matches the prior entry's `entry_hash` (genesis = 64 zeros),
3. `payload_hash` re-hashes correctly from the payload,
4. `entry_hash` re-hashes correctly from the header,
5. referenced players / creatures / moves / battles actually exist.

The web UI's **Ledger** tab shows `Ledger valid: yes/no`, the entry count, and
the latest hash. Hand-edit any byte of `data/ledger.json` and refresh to watch
it break.

## Honest limitations

This is a *simulation*: single writer (the server), no consensus, no
distribution, no mining/staking. It exists so the data model and event flow
are already shaped like the real thing — swapping in an actual distributed
ledger later replaces `appendLedgerEntry()` without changing what gets
recorded.
