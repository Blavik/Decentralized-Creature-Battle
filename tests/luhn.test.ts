import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateLuhnCheckDigit,
  validateLuhn,
  formatCreatureId,
  formatMoveId,
  formatBattleId,
  validateFormattedId,
  idDigits,
} from '../shared/luhn';

test('generates the known Luhn check digit', () => {
  // classic Luhn test number: 79927398713 (body 7992739871, check 3)
  assert.equal(generateLuhnCheckDigit('7992739871'), 3);
});

test('valid Luhn numbers pass', () => {
  assert.equal(validateLuhn('79927398713'), true);
});

test('mistyped Luhn numbers fail', () => {
  assert.equal(validateLuhn('79927398710'), false);
  assert.equal(validateLuhn('79927398713'.replace('9', '8')), false);
  assert.equal(validateLuhn('abc'), false);
  assert.equal(validateLuhn(''), false);
});

test('formatted IDs have the right shape and validate', () => {
  const id = formatCreatureId('18472395602');
  assert.match(id, /^CRT-\d{4}-\d{4}-\d{4}$/);
  assert.equal(validateFormattedId(id, 'CRT'), true);
  assert.equal(validateFormattedId(id, 'MOV'), false);
  assert.equal(validateFormattedId(formatMoveId('90317724445'), 'MOV'), true);
  assert.equal(validateFormattedId(formatBattleId('40280911736'), 'BTL'), true);
});

test('single-digit typo in a formatted ID fails validation', () => {
  const id = formatCreatureId('18472395602');
  const digits = idDigits(id);
  // flip one digit
  const flipped = (Number(digits[0]) + 1) % 10 + digits.slice(1);
  const bad = `CRT-${String(flipped).slice(0, 4)}-${String(flipped).slice(4, 8)}-${String(flipped).slice(8, 12)}`;
  assert.equal(validateFormattedId(bad, 'CRT'), false);
});
