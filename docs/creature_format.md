# Creature Format (v1)

A creature is a compact, integer-only data object. The MVP stores it as JSON
for readability, but the schema is designed to become a binary format later.

```json
{
  "version": 1,
  "creature_id": "CRT-3998-1008-1733",
  "owner_player_id": "PLR-8929-9400-2392",
  "species_name": "Flarecub",
  "nickname": "Cinder",
  "level": 1,
  "xp": 0,
  "hp_base": 90,
  "attack_base": 80,
  "defense_base": 60,
  "speed_base": 70,
  "type_id": 1,
  "move_ids": ["MOV-…", "MOV-…"],
  "sprite_ref": "sprite:flarecub:7",
  "sound_ref": "stub",
  "evolution_stage": 0,
  "mint_nonce": 3,
  "ruleset_version": 1,
  "checksum": "399810081733",
  "data_hash": "sha256…",
  "creator_signature": "base64 ECDSA…",
  "created_at": 1730000000000
}
```

## Field notes

- **creature_id** — `CRT-` + 12 digits (11-digit body + Luhn check digit),
  grouped `XXXX-XXXX-XXXX`. `checksum` repeats the digit string; both exist
  only to catch typos when sharing IDs by hand.
- **type_id** — 0 NEUTRAL, 1 EMBER, 2 AQUA, 3 FLORA, 4 VOLT.
- **sprite_ref** — seed string for the deterministic 8×8 mirrored pixel sprite
  generated in Canvas (`web/src/renderer.ts`). No image uploads.
- **data_hash** — SHA-256 of the stable-JSON of every field *except*
  `data_hash` and `creator_signature`. Detects tampering with stored objects.
- **creator_signature** — the minter's ECDSA signature over the mint request
  payload. Proves who requested the mint.
- **mint_nonce** — sequential per-server mint counter, kept for future
  uniqueness schemes and sprite variation.

## Stat rules (enforced server-side at mint)

| Rule | Value |
|---|---|
| `hp_base` | 10–255 |
| `attack_base`, `defense_base`, `speed_base` | 1–255 |
| Total base stat budget | ≤ 300 |
| Level | 1–100 (mints start at 1) |
| Moves | 1–4, all must exist, no duplicates, Luhn-valid IDs |
| Owner | must be a registered player |

Derived at battle time (never stored): `max_hp = hp_base * 2 + level * 2`.
