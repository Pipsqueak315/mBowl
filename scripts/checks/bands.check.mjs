// v2.1 A10-8: score and percentage colors (real src/bands.ts). The bands were
// set with Marcus on Dec 24, 2026: a change here is a decision, not a cleanup.
import { eq, done } from './lib.mjs';
import * as C from '../../src/bands.ts';

const G = '#30D158', O = '#FF9F0A', R = '#FF453A', N = '#8E8E93';
eq([180, 179.9, 166, 165.9].map(C.avgColor), [G, O, O, R], 'overall average');
eq([551, 550, 500, 499].map(C.seriesColor), [G, O, O, R], 'series');
eq([195, 194, 185, 184].map((s) => C.scoreColor(s, 190)), [G, O, O, R], 'game against its session average');
eq([80, 79, 60, 59].map(C.makeableColor), [G, O, O, R], 'Makeable % (locked)');
eq([40, 39, 15, 14].map((p) => C.leaveConversionColor(p, true)), [G, O, O, N], 'splits never go red');
eq([80, 60, 59].map((p) => C.leaveConversionColor(p, false)), [G, O, R], 'other leaves');
eq(C.CELL_BANDS, {
  firstBall: { green: 8.9, orange: 8.6 },
  strike: { green: 46, orange: 39 },
  doubles: { green: 38, orange: 36 },
  clean: { green: 15, orange: 8 },
  spare: { green: 65, orange: 61 },
  opensPerGame: { green: 1.9, orange: 2.3, invert: true },
  bounceBack: { green: 82, orange: 76 },
}, 'the seven cells: Marcus approved these numbers');
for (const [k, b] of Object.entries(C.CELL_BANDS)) {
  const worse = b.invert ? 0.1 : -0.1;
  eq([b.green, b.green + worse, b.orange, b.orange + worse].map((v) => C.bandColor(v, b)), [G, O, O, R], `${k}: edges belong to the better color`);
}

done('bands');
