#include "../include/prng.h"

void cp_prng_init(cp_prng *rng, uint32_t seed) {
    /* state must never be zero for xorshift */
    rng->state = seed ? seed : 0x9e3779b9u;
}

uint32_t cp_prng_next(cp_prng *rng) {
    uint32_t s = rng->state;
    s ^= s << 13;
    s ^= s >> 17;
    s ^= s << 5;
    rng->state = s;
    return s;
}

uint32_t cp_prng_range(cp_prng *rng, uint32_t n) {
    return cp_prng_next(rng) % n;
}
