// v2.1 P46: the one date helper (real src/dates.ts) -- local days, week numbers.
import { check, eq, done } from './lib.mjs';
import * as D from '../../src/dates.ts';
import { getSeasons } from '../../src/seasons.ts';

eq(D.toISODate(new Date(2026, 0, 5, 23, 59)), '2026-01-05', 'late evening stays on its own local day');
eq(D.toISODate(new Date(2026, 11, 24, 0, 1)), '2026-12-24', 'just past midnight is the new day');
for (const iso of ['2026-03-08', '2026-11-01', '2028-02-29', '2026-12-31']) {
  eq(D.toISODate(D.parseISODate(iso)), iso, `${iso} survives a round trip`);
}
eq([D.parseISODateOrNull('soon'), D.parseISODateOrNull(''), D.parseISODateOrNull(null)], [null, null, null], 'unreadable dates are null');
check(!Number.isNaN(D.parseISODate('soon').getTime()), 'the date picker never gets an invalid date');
eq(D.formatShortDate('2026-12-19'), 'Dec 19, 2026', 'short date');
eq([D.formatShortDate(null), D.formatShortDate('soon', 'Not set')], ['—', 'Not set'], 'blank text for a missing date');

// weeks
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h);
eq(D.calcWeek(at(2026, 9, 5), '2026-09-05'), 1, 'the start day is week 1');
eq([D.calcWeek(at(2026, 9, 11, 23), '2026-09-05'), D.calcWeek(at(2026, 9, 12, 0), '2026-09-05')], [1, 2], 'week 2 starts seven days later, at midnight');
eq(D.calcWeek(at(2026, 9, 1), '2026-09-05'), 1, 'before the start is week 1, never 0 or less');
const seasons = getSeasons(null);
for (const s of seasons) eq(D.weekFor(D.parseISODate(s.start), null), 1, `${s.id}: its first day is week 1 of that season`);
const last = seasons[seasons.length - 1];
const d = D.parseISODate(last.start);
d.setDate(d.getDate() + 70);
eq(D.weekFor(d, null), 11, 'ten weeks in is week 11 (counted from the season, not from 2025)');

done('dates');
