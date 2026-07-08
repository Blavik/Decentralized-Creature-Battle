# Creature Care

Creatures are companions, not just battle stats. Each creature carries a
`care_state` of five stats, all 0-100 (higher is better; `hunger` means
"fullness" - 0 is starving):

```
hunger · mood · energy · bond · cleanliness
```

New and migrated creatures start at `CARE_DEFAULTS`
(hunger 70, mood 70, energy 100, bond 10, cleanliness 80).

## Actions

Effects live in `shared/constants.ts` (`CARE_EFFECTS`) and clamp to 0-100:

| Action | Effect |
|---|---|
| `FEED` | +30 hunger, +5 mood, +2 bond (consumes a berry if you have one) |
| `REST` | +40 energy, +5 mood |
| `PLAY` | +20 mood, +5 bond, −15 energy, −10 hunger |
| `TRAIN` | −25 energy, −10 hunger, +3 bond, **+5 XP** |
| `CLEAN` | +40 cleanliness, +5 mood, +2 bond |
| `PRACTICE_MOVE` | −20 energy, +2 bond, **+4 XP** |
| `EXPLORE_TOGETHER` | −10 energy, +10 mood, +4 bond, +2 XP |

Energy gates activity: actions that cost energy need at least
`CARE_MIN_ENERGY` (10) - a tired creature must REST first. Care actions are
free; the energy budget is the natural rate limit.

## Ledger + feed

Every action is recorded as a compact, hashed `CareAction`
(15-minute `timestamp_bucket`, result deltas, XP/bond deltas, player
signature) and ledgered as `CREATURE_CARE_ACTION`; XP grants emit
`CREATURE_XP_GRANTED`. Crossing a bond milestone (every 25 points) emits
`CREATURE_BOND_CHANGED` and posts a `CARE_MILESTONE` to the World Feed.
`CREATURE_EVOLVED` exists as a ledger event placeholder for later.

## Timing Training minigame

A marker sweeps back and forth (deterministic triangle wave from a seed;
per-round speeds derive from the same seed). Tap when it is inside the
target zone - 5 rounds, score 0-5. Rewards: `score × 3` XP and `score × 1`
bond, small energy cost, and scores ≥ 3 post to the World Feed.

**Trust model (MVP):** the result is recorded compactly and hashed
(`MinigameResult` with seed + checksum + signature) but the server does not
re-verify the taps. That is fine while rewards are personal XP/bond.
Competitive or economy-relevant minigame rewards would need stricter
validation later - recorded inputs re-simulated deterministically, exactly
like battle replays.
