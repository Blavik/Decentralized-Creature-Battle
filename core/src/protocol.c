#include "../include/protocol.h"

/* TYPE_CHART[attacker][defender] = {num, den}; mirrors shared/constants.ts */
static const int32_t TYPE_CHART[CP_TYPE_COUNT][CP_TYPE_COUNT][2] = {
    /* NEUTRAL */ {{1,1},{1,1},{1,1},{1,1},{1,1}},
    /* EMBER   */ {{1,1},{1,1},{1,2},{3,2},{1,1}},
    /* AQUA    */ {{1,1},{3,2},{1,1},{1,2},{1,1}},
    /* FLORA   */ {{1,1},{1,2},{3,2},{1,1},{1,1}},
    /* VOLT    */ {{1,1},{1,1},{3,2},{1,2},{1,1}},
};

void cp_type_ratio(int attacker_type, int defender_type, int32_t *num, int32_t *den) {
    if (attacker_type < 0 || attacker_type >= CP_TYPE_COUNT ||
        defender_type < 0 || defender_type >= CP_TYPE_COUNT) {
        *num = 1;
        *den = 1;
        return;
    }
    *num = TYPE_CHART[attacker_type][defender_type][0];
    *den = TYPE_CHART[attacker_type][defender_type][1];
}
