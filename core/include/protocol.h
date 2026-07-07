/* Protocol/ruleset constants. Mirrors shared/constants.ts (ruleset v1). */
#ifndef CP_PROTOCOL_H
#define CP_PROTOCOL_H

#include <stdint.h>

#define CP_PROTOCOL_VERSION 1
#define CP_RULESET_VERSION 1
#define CP_MAX_TURNS 50
#define CP_MAX_STAT_BUDGET 300
#define CP_MAX_LEVEL 100
#define CP_MAX_MOVES 4
#define CP_MAX_BUFF_STAGE 3
#define CP_MIN_BUFF_STAGE (-3)

/* Elemental types */
enum {
    CP_TYPE_NEUTRAL = 0,
    CP_TYPE_EMBER = 1,
    CP_TYPE_AQUA = 2,
    CP_TYPE_FLORA = 3,
    CP_TYPE_VOLT = 4,
    CP_TYPE_COUNT = 5
};

/* Move effects (index order must match shared/constants.ts ALLOWED_EFFECTS) */
enum {
    CP_EFFECT_NONE = 0,
    CP_EFFECT_HEAL_SELF_SMALL = 1,
    CP_EFFECT_BUFF_ATTACK_SMALL = 2,
    CP_EFFECT_BUFF_DEFENSE_SMALL = 3,
    CP_EFFECT_DEBUFF_ATTACK_SMALL = 4,
    CP_EFFECT_DEBUFF_DEFENSE_SMALL = 5
};

/* Type effectiveness as integer ratios: num/den. */
void cp_type_ratio(int attacker_type, int defender_type, int32_t *num, int32_t *den);

#endif
