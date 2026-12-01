import assert from 'node:assert/strict';
import test from 'node:test';
import {
  coveredLength, covers, fmtChainage, fmtRange, parseChainage, subtract, union,
} from '../server/lib/chainage.js';

test('chainage parses km+m and plain metres', () => {
  assert.equal(parseChainage('12+300'), 12300);
  assert.equal(parseChainage('0+050'), 50);
  assert.equal(parseChainage('12300'), 12300);
  assert.equal(parseChainage('12+3000'), Number.NaN);
  assert.equal(parseChainage('twelve'), Number.NaN);
});

test('chainage formats back to km+m', () => {
  assert.equal(fmtChainage(12300), '12+300');
  assert.equal(fmtChainage(50), '0+050');
  assert.equal(fmtChainage(20000), '20+000');
  assert.equal(fmtRange(10000, 10500), '10+000–10+500');
});

test('union merges overlaps and counts covered metres once', () => {
  const merged = union([[0, 500], [400, 900], [2000, 2500]]);
  assert.deepEqual(merged, [[0, 900], [2000, 2500]]);
  assert.equal(coveredLength([[0, 500], [400, 900], [2000, 2500]]), 1400);
});

test('subtract names exactly the missing stretches', () => {
  const gaps = subtract([10000, 11000], [[10000, 10500], [10700, 11000]]);
  assert.deepEqual(gaps, [[10500, 10700]]);
  assert.equal(fmtRange(gaps[0][0], gaps[0][1]), '10+500–10+700');
});

test('subtract handles no cover, full cover and three holes', () => {
  assert.deepEqual(subtract([0, 1000], []), [[0, 1000]]);
  assert.deepEqual(subtract([0, 1000], [[0, 1000]]), []);
  assert.deepEqual(subtract([0, 1000], [[200, 300], [400, 500], [700, 800]]),
    [[0, 200], [300, 400], [500, 700], [800, 1000]]);
  assert.equal(covers([[0, 500], [500, 1000]], 0, 1000), true);
  assert.equal(covers([[0, 500], [600, 1000]], 0, 1000), false);
});

test('subtract counts an overlapping cover only once', () => {
  assert.deepEqual(subtract([0, 1000], [[0, 700], [300, 900]]), [[900, 1000]]);
});
