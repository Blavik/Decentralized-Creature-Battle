/*
 * Canonical deterministic 1v1 battle core (C99).
 *
 * The TypeScript engine in shared/engine.ts is a line-for-line mirror of
 * this logic; both must produce identical state hashes for identical inputs.
 * Integer math only - no floats, no platform randomness, no time.
 */
#ifndef CP_BATTLE_H
#define CP_BATTLE_H

#include <stdint.h>
#include "prng.h"
#include "protocol.h"

typedef struct {
    int32_t type_id;
    int32_t power;         /* 0-255, 0 = status move */
    int32_t accuracy;      /* 0-100 */
    int32_t priority;      /* -5..+5 */
    int32_t effect_id;     /* CP_EFFECT_* */
    int32_t effect_chance; /* 0-100 */
    int32_t uses;          /* 1-99 */
} cp_move;

typedef struct {
    int32_t level;
    int32_t hp_base, attack_base, defense_base, speed_base;
    int32_t type_id;
    int32_t move_count;
    cp_move moves[CP_MAX_MOVES];
} cp_creature;

typedef struct {
    int32_t hp, max_hp;
    int32_t attack_stage, defense_stage; /* -3..+3 */
    int32_t uses_left[CP_MAX_MOVES];
} cp_side;

typedef struct {
    cp_creature creature_a, creature_b;
    cp_side a, b;
    cp_prng prng;
    int32_t turn;
    int ended;
    int winner; /* 0 = none/draw, 1 = A, 2 = B */
} cp_battle;

int32_t cp_max_hp(int32_t hp_base, int32_t level);
int32_t cp_effective_stat(int32_t base, int32_t stage);
int32_t cp_calculate_damage(int32_t attacker_attack, int32_t attacker_level,
                            int32_t defender_defense, int32_t move_power,
                            int32_t move_type, int32_t defender_type,
                            int32_t random_roll);

void cp_battle_init(cp_battle *battle, const cp_creature *a, const cp_creature *b, uint32_t seed);
/* Advance one turn with both sides' chosen move indices. */
void cp_battle_step(cp_battle *battle, int32_t move_index_a, int32_t move_index_b);
/* FNV-1a hash of the canonical state string (identical to the TS engine). */
uint32_t cp_battle_state_hash(const cp_battle *battle);

#endif
