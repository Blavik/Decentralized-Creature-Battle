# Tiny World (MVP)

The start of making the project feel MMO-like while keeping networking and
data extremely small: a low-data, human-authored creature world made of tiny
deterministic tile chunks, artist packs, local scenes, creature care and a
compact playable world feed.

## Design philosophy

- **Small data.** A whole scene (map chunk + tileset + encounter table +
  pack metadata) is a few KB of JSON, hashed and signed. No images are
  uploaded; sprites are generated deterministically from seeds.
- **Human-made creatures.** Species come from signed artist packs with an
  explicit human-authorship declaration - no AI asset pipeline, no NFTs.
- **Local scenes.** Play happens in small, manually joined scenes (a cafe, a
  LAN party, a convention) rather than one giant server.
- **Portable battles.** The same deterministic battle core works everywhere.
- **Privacy-first.** No GPS, no Bluetooth, no proximity scanning - see
  [local_scenes_privacy.md](local_scenes_privacy.md).

## World chunks

A `WorldChunk` is a row-major array of small integer tile ids
(16×16 tiles, 16 px each in the browser), plus refs to a tileset, an
encounter table, a scene and artist packs. Chunks carry a Luhn checksum
(typo detection), a SHA-256 `data_hash` (tamper detection) and a signature.
Tile vocabulary: grass, road, water, wall, tall-grass encounter tiles,
portal, artist area, scene node marker, collectible items.

## Encounters

Stepping on tall grass rolls `encounter_chance_percent`. Encounter selection
is deterministic: `pickEncounter(table, roll)` walks integer weights, so the
same roll against the same table always yields the same species
(`shared/encounter.ts` - shared by client, server and tests). Each entry
carries level range and rarity class (`common` / `uncommon` / `rare`).

Discovery flow: **observe** (free, posts to the World Feed) or **attempt
bond/catch**. Catching common species is free; rare attempts cost finalized
stewardship credits (`WORLD_ECONOMY.catch_cost`), with one free catch per
day so nobody is blocked. Caught creatures get deterministic individual
stats rolled from the species template ranges (same seed → same stats),
default care stats, and **origin tags**:

> Found in *Mosslight Cafe Demo Scene* · Artist: *Moss* · first bonded by
> *Player* · discovered during *LAN test*

## Species vs individual creatures

- **Species templates** (`Species`) are artist-authored: stat *ranges*,
  move compatibility, rarity, habitat and care preferences, hashed + signed.
- **Individual creatures** (`Creature`) are player-owned instances with
  rolled stats, level/XP, care state, traits, origin tags and lineage.
  Legacy minted creatures are migrated with `species_id: "custom"` and
  default care stats - nothing breaks.

## Scenes

`LocalSceneManifest` bundles chunk refs, encounter tables, artist packs,
event items and a validity window. Scene types: HOME, LAN_PARTY, ART_EVENT,
CAFE, SCHOOL_CLUB, GAME_STORE, CONVENTION, FRIEND_GROUP, TEST_SCENE. The MVP
seeds **Home Meadow** (default) and the joinable **Mosslight Cafe Demo
Scene**. Joining creates an anonymous `LocalSceneSession` with a temporary
player id.

## World feed

The battle feed grew into a general **World Feed** of compact, game-native
posts (never video): battle replays, discoveries, catches, care milestones,
minigame scores, artist pack releases and more. Each `FeedPost` is a small
hashed payload any client can render.

## Explicitly not in the MVP

GPS · Bluetooth · real proximity detection · MMO-scale networking · AI asset
generation · uploaded image/audio files · breeding · a full farm editor ·
real-money artist marketplace · production cryptographic asset licensing.
