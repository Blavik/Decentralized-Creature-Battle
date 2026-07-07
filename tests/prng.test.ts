import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Xorshift32 } from '../shared/prng';

test('xorshift32 produces the known first value for seed 1', () => {
  const rng = new Xorshift32(1);
  assert.equal(rng.next(), 270369);
});

test('same seed produces the same sequence', () => {
  const a = new Xorshift32(12345);
  const b = new Xorshift32(12345);
  for (let i = 0; i < 1000; i++) {
    assert.equal(a.next(), b.next());
  }
});

test('different seeds diverge', () => {
  const a = new Xorshift32(12345);
  const b = new Xorshift32(54321);
  const seqA = Array.from({ length: 10 }, () => a.next());
  const seqB = Array.from({ length: 10 }, () => b.next());
  assert.notDeepEqual(seqA, seqB);
});

test('seed 0 falls back to a nonzero state', () => {
  const rng = new Xorshift32(0);
  assert.notEqual(rng.next(), 0);
});

test('range stays in bounds', () => {
  const rng = new Xorshift32(777);
  for (let i = 0; i < 1000; i++) {
    const v = rng.range(16);
    assert.ok(v >= 0 && v < 16);
    assert.ok(Number.isInteger(v));
  }
});
