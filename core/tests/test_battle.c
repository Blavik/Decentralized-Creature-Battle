/*
 * Deterministic battle tests for the C core.
 *
 * The golden fixture and EXPECTED_FINAL_HASH are shared with the TypeScript
 * test suite (tests/engine.test.ts). Both engines must produce the same
 * final state hash - this is the cross-language determinism proof.
 */
#include <stdio.h>
#include "../include/battle.h"
#include "../include/prng.h"

#define EXPECTED_FINAL_HASH 0x20d39bfdu

static int failures = 0;

#define CHECK(cond, label) do { \
    if (cond) { printf("  ok: %s\n", label); } \
    else { printf("  FAIL: %s\n", label); failures++; } \
} while (0)

/* Fixtures mirror tests/engine.test.ts exactly. */
static cp_creature make_flarecub(void) {
    cp_creature c = {0};
    c.level = 12; c.hp_base = 90; c.attack_base = 80; c.defense_base = 60; c.speed_base = 70;
    c.type_id = CP_TYPE_EMBER;
    c.move_count = 3;
    /* Ember Shot */ c.moves[0] = (cp_move){CP_TYPE_EMBER, 50, 95, 0, CP_EFFECT_NONE, 0, 25};
    /* Tackle     */ c.moves[1] = (cp_move){CP_TYPE_NEUTRAL, 40, 100, 0, CP_EFFECT_NONE, 0, 35};
    /* Harden     */ c.moves[2] = (cp_move){CP_TYPE_NEUTRAL, 0, 100, 0, CP_EFFECT_BUFF_DEFENSE_SMALL, 100, 20};
    return c;
}

static cp_creature make_tidepup(void) {
    cp_creature c = {0};
    c.level = 12; c.hp_base = 100; c.attack_base = 70; c.defense_base = 70; c.speed_base = 60;
    c.type_id = CP_TYPE_AQUA;
    c.move_count = 2;
    /* Aqua Jet */ c.moves[0] = (cp_move){CP_TYPE_AQUA, 40, 100, 1, CP_EFFECT_NONE, 0, 20};
    /* Tackle   */ c.moves[1] = (cp_move){CP_TYPE_NEUTRAL, 40, 100, 0, CP_EFFECT_NONE, 0, 35};
    return c;
}

static uint32_t run_golden_battle(void) {
    static const int32_t choices[10][2] = {
        {0,0},{0,1},{2,0},{1,0},{0,0},{0,0},{0,0},{0,0},{0,0},{0,0}
    };
    cp_creature a = make_flarecub();
    cp_creature b = make_tidepup();
    cp_battle battle;
    int i = 0;
    cp_battle_init(&battle, &a, &b, 12345u);
    while (!battle.ended && battle.turn < CP_MAX_TURNS) {
        int idx = i < 10 ? i : 9;
        cp_battle_step(&battle, choices[idx][0], choices[idx][1]);
        i++;
    }
    return cp_battle_state_hash(&battle);
}

int main(void) {
    printf("test_battle\n");

    /* PRNG known vector (matches shared/prng.ts test) */
    {
        cp_prng rng;
        cp_prng_init(&rng, 1u);
        CHECK(cp_prng_next(&rng) == 270369u, "xorshift32 seed 1 first value");
    }

    /* Damage formula known values (match tests/engine.test.ts) */
    CHECK(cp_calculate_damage(100, 50, 50, 80, CP_TYPE_EMBER, CP_TYPE_FLORA, 100) == 480,
          "damage: ember vs flora, roll 100 -> 480");
    CHECK(cp_calculate_damage(100, 50, 50, 80, CP_TYPE_EMBER, CP_TYPE_FLORA, 85) == 408,
          "damage: ember vs flora, roll 85 -> 408");
    CHECK(cp_calculate_damage(100, 50, 50, 80, CP_TYPE_EMBER, CP_TYPE_AQUA, 100) == 160,
          "damage: ember vs aqua, roll 100 -> 160");
    CHECK(cp_calculate_damage(1, 1, 255, 1, CP_TYPE_NEUTRAL, CP_TYPE_NEUTRAL, 85) == 1,
          "damage floor is 1");
    CHECK(cp_calculate_damage(100, 50, 50, 0, CP_TYPE_NEUTRAL, CP_TYPE_NEUTRAL, 100) == 0,
          "zero power deals 0");

    /* Stage math */
    CHECK(cp_effective_stat(100, 1) == 125, "stage +1 -> 5/4");
    CHECK(cp_effective_stat(100, -1) == 80, "stage -1 -> 4/5");
    CHECK(cp_effective_stat(1, -3) == 1, "never below 1");
    CHECK(cp_max_hp(90, 12) == 204, "max hp formula");

    /* Golden battle: must match the TypeScript engine exactly. */
    {
        uint32_t h1 = run_golden_battle();
        uint32_t h2 = run_golden_battle();
        printf("  golden final hash: %08x\n", h1);
        CHECK(h1 == h2, "same inputs -> same hash");
        CHECK(h1 == EXPECTED_FINAL_HASH, "final hash matches TypeScript engine (20d39bfd)");
    }

    printf(failures ? "FAILED\n" : "all passed\n");
    return failures ? 1 : 0;
}
