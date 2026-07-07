#include "../include/checksum.h"
#include <string.h>

uint32_t cp_fnv1a32(const char *data, size_t len) {
    uint32_t hash = 0x811c9dc5u;
    size_t i;
    for (i = 0; i < len; i++) {
        hash ^= (uint8_t)data[i];
        hash *= 0x01000193u;
    }
    return hash;
}

int cp_luhn_check_digit(const char *digits) {
    size_t len = strlen(digits);
    int sum = 0;
    size_t i;
    if (len == 0) return -1;
    for (i = 0; i < len; i++) {
        char c = digits[len - 1 - i];
        int d;
        if (c < '0' || c > '9') return -1;
        d = c - '0';
        if (i % 2 == 0) { /* neighbor of the (virtual) check digit: doubled */
            d *= 2;
            if (d > 9) d -= 9;
        }
        sum += d;
    }
    return (10 - (sum % 10)) % 10;
}

int cp_luhn_validate(const char *digits) {
    size_t len = strlen(digits);
    char body[64];
    int check;
    if (len < 2 || len >= sizeof(body)) return 0;
    check = cp_luhn_check_digit(digits); /* validates digits-only */
    if (check < 0) return 0;
    memcpy(body, digits, len - 1);
    body[len - 1] = '\0';
    return cp_luhn_check_digit(body) == digits[len - 1] - '0';
}
