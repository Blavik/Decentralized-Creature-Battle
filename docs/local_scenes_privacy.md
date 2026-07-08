# Local Scenes: Privacy Rules

Local scenes are the social heart of the Tiny World - and the part with the
highest privacy stakes. These rules are design commitments, not just MVP
shortcuts.

## What the MVP does (and deliberately does not do)

- **No GPS.** Nothing in the MVP reads or stores physical location.
- **No Bluetooth / Wi-Fi scanning / proximity detection.** None.
- **No location history.** Scenes have no idea where you physically are;
  there is no trail of scene visits tied to your main identity.
- **Manual join only.** You enter a scene by clicking "Join Demo Local
  Scene" or typing a scene code (`SCN-…`) - a deliberate, visible act.
  Using the LAN host you already connected to counts as a scene too.

## The anonymous handshake

Joining a scene creates a `LocalSceneSession`:

```
session_id · scene_id · temporary_player_id (TMP-…) ·
player_capability_tier · ruleset_version · joined_at · expires_at
```

The scene receives your capability tier and ruleset version - enough to run
battles - and a **temporary player id** that expires with the session.

A local scene must NOT receive:

- your real name
- your permanent main identity (PLR-… id or public key) by default
- your full collection
- exact location history
- your private account key - never, under any circumstance

You choose what to reveal beyond that (e.g. showing one creature to battle
with is your call, made per scene).

## Rules for future real local discovery

When physical proximity features eventually exist, they must be:

1. **Opt-in with explicit consent** - discovery off by default, per-scene
   consent, easily revocable.
2. **Mutual for friend discovery** - both players must consent before either
   learns the other is nearby; no one-sided radar.
3. **Minimal disclosure** - local nodes see session-scoped data only, never
   full private collections or identity keys.
4. **Ephemeral** - temporary ids rotate; scene operators cannot correlate
   visits across sessions without the player's explicit choice to link them.
5. **Auditable** - what a scene can see must be inspectable in the UI before
   joining.

The MVP simulates all of this with server-issued temporary session ids so
the data shapes and user flow are correct before any real radio or location
API is ever touched.
