/* Luhn + FNV-1a tests for the C core. Exit code 0 = all passed. */
#include <stdio.h>
#include <string.h>
#include "../include/checksum.h"

static int failures = 0;

#define CHECK(cond, label) do { \
    if (cond) { printf("  ok: %s\n", label); } \
    else { printf("  FAIL: %s\n", label); failures++; } \
} while (0)

int main(void) {
    printf("test_luhn\n");

    CHECK(cp_luhn_check_digit("7992739871") == 3, "known Luhn check digit");
    CHECK(cp_luhn_validate("79927398713") == 1, "valid number passes");
    CHECK(cp_luhn_validate("79927398710") == 0, "wrong check digit fails");
    CHECK(cp_luhn_validate("79927398813") == 0, "single digit typo fails");
    CHECK(cp_luhn_validate("") == 0, "empty string fails");
    CHECK(cp_luhn_validate("7a927398713") == 0, "non-digit fails");

    /* FNV-1a known vector: fnv1a32("") = 0x811c9dc5, fnv1a32("a") = 0xe40c292c */
    CHECK(cp_fnv1a32("", 0) == 0x811c9dc5u, "fnv1a32 empty string");
    CHECK(cp_fnv1a32("a", 1) == 0xe40c292cu, "fnv1a32 'a'");

    printf(failures ? "FAILED\n" : "all passed\n");
    return failures ? 1 : 0;
}
