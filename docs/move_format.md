# Move Format (v1)

Moves are structured data, **not executable code** — there is no scripting.
A move can only combine the numeric fields below with one of a fixed set of
effects, all validated server-side at mint.

```json
{
  "version": 1,
  "move_id": "MOV-9031-7724-4458",
  "creator_player_id": "PLR-…",
  "name": "Ember Shot",
  "type_id": 1,
  "power": 50,
  "accuracy": 95,
  "priority": 0,
  "effect_id": "NONE",
  "effect_chance": 0,
  "uses": 25,
  "animation_ref": "flash",
  "sound_ref": "stub",
  "mint_nonce": 2,
  "ruleset_version": 1,
  "checksum": "903177244458",
  "data_hash": "sha256…",
  "creator_signature": "base64 ECDSA…",
  "created_at": 1730000000000
}
```

## Ranges (ruleset v1)

| Field | Range |
|---|---|
| `power` | 0–255 (0 = pure status move) |
| `accuracy` | 0–100 |
| `priority` | −5…+5 (higher acts first) |
| `effect_chance` | 0–100 |
| `uses` | 1–99 (out of uses → the engine substitutes *Struggle*) |

A move must have `power > 0` **or** an effect — useless moves are rejected.

## Allowed effects (ruleset v1)

| `effect_id` | Behavior |
|---|---|
| `NONE` | damage only |
| `HEAL_SELF_SMALL` | heal self `max_hp / 4` |
| `BUFF_ATTACK_SMALL` | own attack +1 stage |
| `BUFF_DEFENSE_SMALL` | own defense +1 stage |
| `DEBUFF_ATTACK_SMALL` | target attack −1 stage |
| `DEBUFF_DEFENSE_SMALL` | target defense −1 stage |

Stages clamp to −3…+3 and multiply the stat by `(4+s)/4` or `4/(4−s)`.

## Animation refs

Pure Canvas effects, referenced by name: `shake`, `flash`, `slash`, `spark`,
`pulse`, `heal_glow`, `debuff_cloud`. Sound is stubbed (`sound_ref: "stub"`)
until a Web Audio pass.
