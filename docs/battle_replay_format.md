# Battle Replay Format (v1)

A replay is **not a video** — it is compact structured data from which any
client can re-simulate and render the entire battle. Stored in
`data/battles.json`, served at `GET /api/battles/:battle_id`.

```json
{
  "battle_id": "BTL-4028-0911-7365",
  "ruleset_version": 1,
  "config": {
    "ruleset_version": 1,
    "battle_seed": 2813454190,
    "creature_a": { "creature_id": "CRT-…", "level": 1, "hp_base": 90, "…": "…" },
    "creature_b": { "…": "…" },
    "moves_by_id": { "MOV-…": { "power": 50, "accuracy": 95, "…": "…" } }
  },
  "creature_a_id": "CRT-…",
  "creature_b_id": "CRT-…",
  "player_a_id": "PLR-…",
  "player_b_id": "PLR-…",
  "initial_state_hash": "0d2e57a1",
  "battle_seed": 2813454190,
  "turns": [
    {
      "turn_number": 1,
      "player_a_move_index": 0,
      "player_b_move_index": 0,
      "player_a_move_id": "MOV-…",
      "player_b_move_id": "MOV-…",
      "acting_order": ["B", "A"],
      "events": [
        { "type": "MOVE_USED", "side": "B", "move_id": "MOV-…" },
        { "type": "DAMAGE_DEALT", "side": "B", "target": "A", "amount": 64 }
      ],
      "state_hash_after_turn": "8f13ab77"
    }
  ],
  "winner_player_id": "PLR-…",
  "winner_creature_id": "CRT-…",
  "final_state_hash": "5752d282",
  "replay_hash": "sha256…",
  "validator_ids": ["validator-local-1", "validator-local-2", "validator-local-3"],
  "verified": true,
  "signatures": [],
  "created_at": 1730000000000
}
```

## Key ideas

- **`config` is a snapshot.** It embeds the exact creature stats and move data
  at battle time, so the replay stays reproducible even after creatures level
  up, get renamed, or are traded later.
- **Only choices are recorded.** The `events` are *derived* data for
  convenience; a verifier only needs `(config, turns[].move_index)` to re-run
  the deterministic engine and compare `final_state_hash`.
- **`state_hash_after_turn`** pinpoints the first divergent turn if two
  implementations ever disagree.
- **`replay_hash`** = SHA-256 of the stable-JSON of
  `{config, turns, initial_state_hash, final_state_hash}` — the identity of
  the battle content.
- **`verified`** means all simulated validators reproduced the final hash.
  The web replay viewer additionally re-simulates in your browser and shows
  whether *your* machine agrees.

## Event types

`MOVE_USED`, `MOVE_MISSED`, `DAMAGE_DEALT`, `HEAL_APPLIED`, `BUFF_APPLIED`,
`DEBUFF_APPLIED`, `CREATURE_FAINTED`, `BATTLE_ENDED`.
