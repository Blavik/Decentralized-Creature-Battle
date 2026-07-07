/*
 * FNV-1a 32-bit hash (NOT cryptographic - deterministic state hashing only;
 * the server uses SHA-256 for tamper-evident hashes) and the Luhn checksum
 * used for typo detection in human-readable IDs.
 * Mirrors shared/fnv.ts and shared/luhn.ts.
 */
#ifndef CP_CHECKSUM_H
#define CP_CHECKSUM_H

#include <stdint.h>
#include <stddef.h>

uint32_t cp_fnv1a32(const char *data, size_t len);

/* Luhn check digit for a digit string; returns -1 on invalid input. */
int cp_luhn_check_digit(const char *digits);
/* 1 if the digit string (last digit = check digit) passes Luhn, else 0. */
int cp_luhn_validate(const char *digits);

#endif
