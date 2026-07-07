/**
 * Luhn checksum for human-readable IDs.
 *
 * This is TYPO DETECTION ONLY - not a security mechanism. IDs look like:
 *   CRT-1847-2395-6023
 * The 12 digits are an 11-digit body plus one Luhn check digit.
 */

export const ID_DIGITS = 12; // 11 body digits + 1 check digit

/** Compute the Luhn check digit for a string of digits. */
export function generateLuhnCheckDigit(numberString: string): number {
  if (!/^\d+$/.test(numberString)) {
    throw new Error(`Luhn input must be digits only, got: ${numberString}`);
  }
  let sum = 0;
  // Walk right-to-left; the check digit will sit at the (virtual) rightmost
  // position, so the immediate left neighbor is doubled.
  for (let i = 0; i < numberString.length; i++) {
    let d = numberString.charCodeAt(numberString.length - 1 - i) - 48;
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}

/** Validate a full digit string whose last digit is the Luhn check digit. */
export function validateLuhn(numberString: string): boolean {
  if (!/^\d{2,}$/.test(numberString)) return false;
  const body = numberString.slice(0, -1);
  const check = numberString.charCodeAt(numberString.length - 1) - 48;
  return generateLuhnCheckDigit(body) === check;
}

/** Group 12 digits as XXXX-XXXX-XXXX. */
function groupDigits(digits: string): string {
  return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8, 12)}`;
}

/** Build a full ID from an 11-digit body: prefix + body + check digit. */
export function formatId(prefix: string, rawNumber: string): string {
  const body = rawNumber.padStart(ID_DIGITS - 1, '0').slice(0, ID_DIGITS - 1);
  const full = body + String(generateLuhnCheckDigit(body));
  return `${prefix}-${groupDigits(full)}`;
}

export const formatCreatureId = (rawNumber: string) => formatId('CRT', rawNumber);
export const formatMoveId = (rawNumber: string) => formatId('MOV', rawNumber);
export const formatBattleId = (rawNumber: string) => formatId('BTL', rawNumber);
export const formatPlayerId = (rawNumber: string) => formatId('PLR', rawNumber);
export const formatChallengeId = (rawNumber: string) => formatId('CHL', rawNumber);
export const formatListingId = (rawNumber: string) => formatId('LST', rawNumber);

/** Validate a formatted ID like CRT-1847-2395-6023 against a prefix. */
export function validateFormattedId(id: string, prefix?: string): boolean {
  const m = /^([A-Z]{3})-(\d{4})-(\d{4})-(\d{4})$/.exec(id);
  if (!m) return false;
  if (prefix && m[1] !== prefix) return false;
  return validateLuhn(m[2] + m[3] + m[4]);
}

/** Extract the digit string (checksum body) from a formatted ID. */
export function idDigits(id: string): string {
  return id.replace(/^[A-Z]{3}-/, '').replace(/-/g, '');
}
