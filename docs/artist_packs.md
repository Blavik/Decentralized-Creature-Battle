# Artist Packs

Creature content in this world is **authored by human artists** and shipped
as small, signed metadata packs. The design language matters: these are
artist packs - not NFTs, not AI-generated content, not speculative assets.

## What a pack is

An `ArtistPack` is compact JSON metadata:

```
artist_id · artist_display_name · pack_id · pack_name · description ·
human_made_declaration · license · asset_hashes · scene_compatibility ·
species_refs · move_refs · tileset_refs · sound_refs · signature · created_at
```

- **`human_made_declaration`** is a first-class field shown in the UI:
  the artist's explicit statement that the work is human-made.
- **`asset_hashes`** commit to the pack's sprite/sound data so any node can
  verify it serves the exact bytes the artist signed.
- **`scene_compatibility`** ties packs to local scenes - a cafe can feature
  its local artist's creatures.
- **species/move/tileset refs** point at the signed templates the pack
  introduces.

## Species templates

Artists design `Species` (stat *ranges*, type, rarity, habitat tags, move
compatibility, care preferences), each hashed and signed. Players never own
a species - they own individual creatures rolled from a template, stamped
with origin tags naming the artist and scene where they were found.

## Demo packs

The MVP seeds two packs to prove the shape:

- **Mosslight Pack** by *Moss* - Mosskit (FLORA), Glowfin (AQUA),
  Emberling (EMBER, rare), plus the Mosslight Basic tileset.
- **Neon Alley Pack** by *Neon* - Voltbyte (VOLT), Alleycat (NEUTRAL).

Both appear on the Artist Packs screen, in scene "featured artist" areas,
in encounter tables, and as `ARTIST_PACK_RELEASE` posts on the World Feed.

## Future (deliberately not in the MVP)

Real artist onboarding and pack registration (spending stewardship credits),
real sprite/sound payloads with per-chunk hashes stored by steward nodes,
license enforcement, and revenue models. No real-money marketplace and no
production cryptographic licensing until the protocol earns it.
