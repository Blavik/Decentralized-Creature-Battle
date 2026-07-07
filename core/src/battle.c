#include "../include/battle.h"
#include "../include/checksum.h"
#include <stdio.h>
#include <string.h>

/* Struggle: fallback when a chosen move has no uses left. */
static const cp_move STRUGGLE = {
    /* type_id */ CP_TYPE_NEUTRAL,
    /* power */ 20,
    /* accuracy */ 100,
    /* priority */ 0,
    /* effect_id */ CP_EFFECT_NONE,
    /* effect_chance */ 0,
    /* uses */ 99,
};

static int32_t clampi(int32_t v, int32_t lo, int32_t hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

int32_t cp_max_hp(int32_t hp_base, int32_t level) {
    return hp_base * 2 + level * 2;
}

/* stage >= 0: (4+stage)/4 ; stage < 0: 4/(4-stage). Result at least 1. */
int32_t cp_effective_stat(int32_t base, int32_t stage) {
    int32_t s = clampi(stage, CP_MIN_BUFF_STAGE, CP_MAX_BUFF_STAGE);
    int32_t num = s >= 0 ? 4 + s : 4;
    int32_t den = s >= 0 ? 4 : 4 - s;
    int32_t v = (base * num) / den;
    return v < 1 ? 1 : v;
}

/* Damage formula v1 - see docs/protocol.md and shared/formulas.ts. */
int32_t cp_calculate_damage(int32_t attacker_attack, int32_t attacker_level,
                            int32_t defender_defense, int32_t move_power,
                            int32_t move_type, int32_t defender_type,
                            int32_t random_roll) {
    int32_t tn, td, base, level_scaled, type_scaled, random_scaled;
    if (move_power <= 0) return 0;
    cp_type_ratio(move_type, defender_type, &tn, &td);
    if (tn == 0) return 0;
    base = (attacker_attack * move_power) / (defender_defense < 1 ? 1 : defender_defense);
    level_scaled = (base * (50 + attacker_level)) / 50;
    type_scaled = (level_scaled * tn) / td;
    random_scaled = (type_scaled * random_roll) / 100;
    return clampi(random_scaled, 1, 9999);
}

static void init_side(cp_side *side, const cp_creature *creature) {
    int i;
    side->hp = cp_max_hp(creature->hp_base, creature->level);
    side->max_hp = side->hp;
    side->attack_stage = 0;
    side->defense_stage = 0;
    for (i = 0; i < creature->move_count && i < CP_MAX_MOVES; i++) {
        side->uses_left[i] = creature->moves[i].uses;
    }
}

void cp_battle_init(cp_battle *battle, const cp_creature *a, const cp_creature *b, uint32_t seed) {
    memset(battle, 0, sizeof(*battle));
    battle->creature_a = *a;
    battle->creature_b = *b;
    init_side(&battle->a, a);
    init_side(&battle->b, b);
    cp_prng_init(&battle->prng, seed);
    battle->turn = 0;
    battle->ended = 0;
    battle->winner = 0;
}

/*
 * Canonical state string, identical to shared/engine.ts stateHash():
 * turn|hpA|hpB|atkStageA|defStageA|atkStageB|defStageB|usesA...|usesB...|prng
 */
uint32_t cp_battle_state_hash(const cp_battle *battle) {
    char buf[512];
    int len = 0, i;
    len += snprintf(buf + len, sizeof(buf) - (size_t)len, "%d|%d|%d|%d|%d|%d|%d",
                    battle->turn, battle->a.hp, battle->b.hp,
                    battle->a.attack_stage, battle->a.defense_stage,
                    battle->b.attack_stage, battle->b.defense_stage);
    for (i = 0; i < battle->creature_a.move_count; i++) {
        len += snprintf(buf + len, sizeof(buf) - (size_t)len, "|%d", battle->a.uses_left[i]);
    }
    for (i = 0; i < battle->creature_b.move_count; i++) {
        len += snprintf(buf + len, sizeof(buf) - (size_t)len, "|%d", battle->b.uses_left[i]);
    }
    len += snprintf(buf + len, sizeof(buf) - (size_t)len, "|%u", battle->prng.state);
    return cp_fnv1a32(buf, (size_t)len);
}

/* Returns the move actually used; *index -1 means Struggle. */
static const cp_move *resolve_move(const cp_battle *battle, int side, int32_t move_index, int *index) {
    const cp_creature *creature = side == 1 ? &battle->creature_a : &battle->creature_b;
    const cp_side *state = side == 1 ? &battle->a : &battle->b;
    int32_t max_index = creature->move_count > 0 ? creature->move_count - 1 : 0;
    int32_t idx = clampi(move_index, 0, max_index);
    if (creature->move_count == 0 || state->uses_left[idx] <= 0) {
        *index = -1;
        return &STRUGGLE;
    }
    *index = (int)idx;
    return &creature->moves[idx];
}

static void apply_stage(cp_side *side, int is_attack, int32_t delta) {
    int32_t *stage = is_attack ? &side->attack_stage : &side->defense_stage;
    *stage = clampi(*stage + delta, CP_MIN_BUFF_STAGE, CP_MAX_BUFF_STAGE);
}

/* side: 1 = A acting, 2 = B acting. PRNG order matches shared/engine.ts. */
static void perform_action(cp_battle *battle, int side, const cp_move *move, int move_index) {
    cp_side *actor = side == 1 ? &battle->a : &battle->b;
    cp_side *target = side == 1 ? &battle->b : &battle->a;
    const cp_creature *actor_creature = side == 1 ? &battle->creature_a : &battle->creature_b;
    const cp_creature *target_creature = side == 1 ? &battle->creature_b : &battle->creature_a;
    uint32_t acc_roll;

    if (actor->hp <= 0) return; /* fainted before acting */

    if (move_index >= 0) actor->uses_left[move_index] -= 1;

    /* accuracy roll */
    acc_roll = cp_prng_range(&battle->prng, 100);
    if ((int32_t)acc_roll >= move->accuracy) return; /* missed */

    /* damage */
    if (move->power > 0) {
        int32_t roll = 85 + (int32_t)cp_prng_range(&battle->prng, 16);
        int32_t damage = cp_calculate_damage(
            cp_effective_stat(actor_creature->attack_base, actor->attack_stage),
            actor_creature->level,
            cp_effective_stat(target_creature->defense_base, target->defense_stage),
            move->power, move->type_id, target_creature->type_id, roll);
        target->hp -= damage;
        if (target->hp <= 0) {
            target->hp = 0;
            battle->ended = 1;
            battle->winner = side;
            return;
        }
    }

    /* effect */
    if (move->effect_id != CP_EFFECT_NONE) {
        uint32_t eff_roll = cp_prng_range(&battle->prng, 100);
        if ((int32_t)eff_roll < move->effect_chance) {
            switch (move->effect_id) {
                case CP_EFFECT_HEAL_SELF_SMALL: {
                    int32_t heal = actor->max_hp / 4;
                    if (heal < 1) heal = 1;
                    if (heal > actor->max_hp - actor->hp) heal = actor->max_hp - actor->hp;
                    actor->hp += heal;
                    break;
                }
                case CP_EFFECT_BUFF_ATTACK_SMALL: apply_stage(actor, 1, 1); break;
                case CP_EFFECT_BUFF_DEFENSE_SMALL: apply_stage(actor, 0, 1); break;
                case CP_EFFECT_DEBUFF_ATTACK_SMALL: apply_stage(target, 1, -1); break;
                case CP_EFFECT_DEBUFF_DEFENSE_SMALL: apply_stage(target, 0, -1); break;
                default: break;
            }
        }
    }
}

void cp_battle_step(cp_battle *battle, int32_t move_index_a, int32_t move_index_b) {
    int index_a, index_b;
    const cp_move *move_a, *move_b;
    int first, second, i;

    if (battle->ended) return;
    battle->turn += 1;

    move_a = resolve_move(battle, 1, move_index_a, &index_a);
    move_b = resolve_move(battle, 2, move_index_b, &index_b);

    /* acting order: priority desc, speed desc, PRNG tie-break */
    if (move_a->priority != move_b->priority) {
        first = move_a->priority > move_b->priority ? 1 : 2;
    } else if (battle->creature_a.speed_base != battle->creature_b.speed_base) {
        first = battle->creature_a.speed_base > battle->creature_b.speed_base ? 1 : 2;
    } else {
        first = cp_prng_range(&battle->prng, 2) == 0 ? 1 : 2;
    }
    second = first == 1 ? 2 : 1;

    for (i = 0; i < 2; i++) {
        int side = i == 0 ? first : second;
        if (battle->ended) break;
        if (side == 1) perform_action(battle, 1, move_a, index_a);
        else perform_action(battle, 2, move_b, index_b);
    }

    /* timeout: higher remaining HP fraction wins, tie = draw */
    if (!battle->ended && battle->turn >= CP_MAX_TURNS) {
        int32_t frac_a = (battle->a.hp * 10000) / battle->a.max_hp;
        int32_t frac_b = (battle->b.hp * 10000) / battle->b.max_hp;
        battle->ended = 1;
        battle->winner = frac_a == frac_b ? 0 : (frac_a > frac_b ? 1 : 2);
    }
}
