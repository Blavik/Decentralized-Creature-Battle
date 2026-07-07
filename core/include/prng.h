/* Deterministic PRNG: xorshift32. Mirrors shared/prng.ts exactly. */
#ifndef CP_PRNG_H
#define CP_PRNG_H

#include <stdint.h>

typedef struct {
    uint32_t state;
} cp_prng;

void cp_prng_init(cp_prng *rng, uint32_t seed);
uint32_t cp_prng_next(cp_prng *rng);
/* Integer in [0, n). Modulo bias accepted for protocol v1. */
uint32_t cp_prng_range(cp_prng *rng, uint32_t n);

#endif
