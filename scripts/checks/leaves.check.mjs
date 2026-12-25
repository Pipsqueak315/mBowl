// Leave + split checks against the REAL src/leaveUtils.js (Phase 26A.2).
// Pins down split detection (Phase 20) and the Makeable % denominator rule.
import { isSplit, isWashout, computeLeaveStats } from '../../src/leaveUtils.js';
import { SEED_SESSIONS } from '../../src/seeds.js';
import { computeTiltCost } from '../../src/tiltCost.ts';
import { computeSpareLeak } from '../../src/spareLeak.ts';
import { check, eq, done, pins } from './lib.mjs';

// --- isSplit truth table ------------------------------------------------------
const SPLITS = [
  [7, 10], [4, 6], [5, 7], [8, 10], [3, 10], [2, 7], // classic 2-pin splits
  [2, 8, 10], [4, 7, 9],                             // brief: both ARE splits
  [4, 6, 7, 10],                                     // Big 4
];
const NOT_SPLITS = [
  [10], [7], [5],             // single pins are never splits
  [2, 4, 5, 8], [3, 6, 10],   // connected clusters (bucket / 3-6-10)
  [2, 8], [3, 9],             // sleepers count as adjacent
  [9, 10], [4, 5], [7, 8],    // neighbours
  [1, 7, 10],                 // headpin standing → never a split
];
for (const s of SPLITS) check(isSplit(pins(...s)) === true, `isSplit ${s.join('-')} is a split`);
for (const s of NOT_SPLITS) check(isSplit(pins(...s)) === false, `isSplit ${s.join('-')} is NOT a split`);

// Every one of the 45 two-pin leaves: a split unless the pins are neighbours
// (or one hides right behind the other). Catches a wrong pair in PIN_ADJACENCY.
const NEIGHBOURS = new Set(['2-3', '2-4', '2-5', '2-8', '3-5', '3-6', '3-9', '4-5', '4-7', '4-8', '5-6', '5-8', '5-9', '6-9', '6-10', '7-8', '8-9', '9-10']);
for (let a = 1; a <= 10; a++) {
  for (let b = a + 1; b <= 10; b++) {
    eq(isSplit(pins(a, b)), a !== 1 && !NEIGHBOURS.has(`${a}-${b}`), `isSplit ${a}-${b}`);
  }
}

// A5-1: washouts -- headpin up, with a gap.
for (const s of [[1, 2, 10], [1, 2, 4, 10], [1, 3, 7], [1, 7, 10], [1, 10]]) check(isWashout(pins(...s)), `isWashout ${s.join('-')}`);
for (const s of [[1], [1, 2], [1, 3, 6, 10], [1, 5], [1, 5, 9], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [7, 10], [2, 10]]) check(!isWashout(pins(...s)), `not a washout: ${s.join('-')}`);
eq([isWashout(null), isWashout([])], [false, false], 'isWashout on bad input');

// Bad input never throws, always false.
for (const bad of [null, undefined, [], 'x', Array(9).fill(true)]) {
  let out;
  try { out = isSplit(bad); } catch { out = 'threw'; }
  eq(out, false, `isSplit(${JSON.stringify(bad)}) → false`);
}

// --- computeLeaveStats on the seeds ------------------------------------------
const stats = computeLeaveStats(SEED_SESSIONS);
check(Array.isArray(stats.leaves), 'computeLeaveStats returns a leaves array');
for (const l of stats.leaves) {
  check(Number.isFinite(l.conversionPct), `leave ${l.name}: conversion % is a number`);
  check(l.converted <= l.count, `leave ${l.name}: converted ≤ count`);
  eq(l.isSplit, isSplit(pins(...l.pins)), `leave ${l.name}: isSplit matches leaveUtils`);
}
// Makeable excludes splits from its denominator.
const makeable = stats.leaves.filter(l => !l.isSplit);
const makeableCount = makeable.reduce((n, l) => n + l.count, 0);
eq(stats.makeableCount, makeableCount, 'makeableCount = sum of non-split leave counts');
check(
  stats.makeableSparePct === null || (stats.makeableSparePct >= 0 && stats.makeableSparePct <= 100),
  'makeableSparePct is null or 0–100',
);

// --- S19: hand-counted pinned games (the seeds have no pin data, so the checks
// above run on nothing) -------------------------------------------------------
const fr = (left, second) => ({ throws: [left.length ? String(10 - left.length) : 'X', ...(left.length ? [second] : [])], pinsStanding: [pins(...left)] });
const pinned = [{ games: [{ score: 150, frames: [
  fr([10], '/'), fr([10], '—'), fr([10], '/'),      // 10 pin: 2 of 3
  fr([7, 10], '1'),                                  // split: never in Makeable
  fr([3, 6, 10], '/'), fr([3, 6, 10], '2'),          // 3-6-10: 1 of 2
  fr([]),                                            // strike: not a leave
  { throws: ['8', '/'] },                            // Quick mode, no pins: not counted
  fr([4, 6, 7, 10], '—'),                            // Big 4: split
  fr([7], '—'),                                      // 7 pin: 0 of 1
] }] }];
const p = computeLeaveStats(pinned);
eq(p.hasPinData, true, 'pinned game: has pin data');
eq(p.leaves.map(l => [l.name, l.count, l.converted, l.isSplit]).sort((a, b) => (a[0] < b[0] ? -1 : 1)), [
  ['10 Pin', 3, 2, false], ['3-6-10', 2, 1, false], ['7 Pin', 1, 0, false], ['7-10 Split', 1, 0, true], ['Big 4', 1, 0, true],
], 'pinned game: every leave counted by hand');
eq(p.leaves[0].name, '10 Pin', 'most frequent first');
eq(p.makeableCount, 6, 'Makeable: six non-split leaves');
check(Math.abs(p.makeableSparePct - 50) < 1e-9, 'Makeable: 3 of 6 = 50%', String(p.makeableSparePct));

const leak = computeSpareLeak([{ games: [{ score: 150, frames: [
  fr([]),                    // X
  fr([10], '—'),             // open after a strike: 1 + next ball 9 + 1 = 11
  fr([10], '/'),             // made
  fr([3, 6, 10], '1'),       // multi: 2 left on deck + next ball 8 = 10
  fr([7, 10], '—'),          // split: out
  fr([7], '—'),              // 7 pin: 1 + next ball 10 = 11
  fr([]), fr([]), fr([]),
  { throws: ['9', '—'], pinsStanding: [pins(10)] }, // 10th: 1 + the fill estimate + 1 (strike before)
] }] }]);
const fill = (10 * 4 + 9 * 4 + 7 + 8) / 10; // this game's own first-ball average
eq([leak.single.attempts, leak.single.made], [4, 1], 'Spare leak: single pins');
eq([leak.tenPin.attempts, leak.tenPin.made, leak.sevenPin.attempts, leak.sevenPin.made], [3, 1, 1, 0], 'Spare leak: which pin');
eq([leak.multi.attempts, leak.multi.made, leak.multi.pinsLost], [1, 0, 10], 'Spare leak: multi-pin, split left out');
check(Math.abs(leak.single.pinsLost - (11 + 11 + (2 + fill))) < 1e-9, 'Spare leak: pins the single misses cost', String(leak.single.pinsLost));
eq(leak.usedFillEstimate, true, 'Spare leak: only the 10th uses an estimate');

// A5-9: a framed game with a blank score counts in no frame stat at all.
const blank = [{ games: [{ ...pinned[0].games[0], score: null }] }];
eq([computeLeaveStats(blank).hasPinData, computeSpareLeak(blank).gamesWithFrames, computeTiltCost(blank).gamesWithFrames], [false, 0, 0], 'blank score: out of leaves, Spare leak and tilt');

// Empty input is safe.
const empty = computeLeaveStats([]);
eq(empty.makeableSparePct, null, 'no sessions → makeableSparePct null (not NaN)');
eq(empty.hasPinData, false, 'no sessions → hasPinData false');

done('leaves');
