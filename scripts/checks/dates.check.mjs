// v2.1 P46: the one date helper (real src/dates.ts) -- local days, week numbers.
import { check, eq, done } from './lib.mjs';
import * as D from '../../src/dates.ts';
import { bytesToText, certReminderAt, parseCertExpiry } from '../../src/cert.ts';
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

// --- S19 / S10: is the form's date old, and should the app ask? ---
const on = (y, m, day, h, min = 0) => new Date(y, m - 1, day, h, min);
const sat = on(2026, 12, 26, 18);
eq(D.formDateIsStale(sat, sat.getTime(), on(2026, 12, 26, 23, 59)), false, 'same day');
eq(D.formDateIsStale(sat, on(2026, 12, 26, 23).getTime(), on(2026, 12, 27, 0, 30)), false, 'a league night past midnight keeps its date');
eq(D.formDateIsStale(sat, on(2026, 12, 26, 21, 45).getTime(), on(2026, 12, 27, 9, 30)), true, 'the next morning it is old');
// The one decision used on focus, on coming back to the app AND right before a
// game is opened (the Live game button beats the focus check).
const friday = on(2026, 12, 25, 21);
const step = (over = {}) => D.formDateStep({ date: friday, lastCurrentAt: friday.getTime(), now: sat, bowled: false, prep: false, pinned: false, ...over });
eq(step(), 'move', 'empty form from Friday: today, quietly');
eq(step({ prep: true }), 'ask', 'only an opponent typed on Friday: ask');
eq([step({ bowled: true, prep: true }), step({ pinned: true }), step({ now: on(2026, 12, 26, 0, 30) }), step({ date: sat })], ['keep', 'keep', 'keep', 'keep'], 'bowled, picked, past midnight or today: keep');
eq(D.shouldAskAboutDate(on(2026, 12, 25, 20), false, sat), true, 'opponent typed Friday, opened Saturday: ask');
eq(D.shouldAskAboutDate(on(2026, 12, 25, 20), true, sat), false, 'something was bowled: that date is right');
eq(D.shouldAskAboutDate(on(2026, 12, 26, 9), false, sat), false, 'already today');
eq(D.shouldAskAboutDate(on(2027, 1, 2, 9), false, sat), false, 'a date still to come was picked');
eq(D.byDateAscending([{ date: 'b', n: 3 }, { date: 'a', n: 2 }, { date: 'a', n: 1 }]).map((x) => x.n), [1, 2, 3], 'two nights on one date stay in the order they were bowled');

// --- S7: the certificate's own end date ---
const plist = '\u0000\u0001junk<key>CreationDate</key>\n\t<date>2026-12-20T05:12:33Z</date>\n\t<key>ExpirationDate</key>\n\t<date>2026-12-27T05:12:33Z</date>\u0099';
const bytes = Uint8Array.from([...plist].map((ch) => ch.charCodeAt(0)));
const ends = parseCertExpiry(bytesToText(bytes));
eq(ends?.toISOString(), '2026-12-27T05:12:33.000Z', 'reads the end date out of the binary profile');
eq([parseCertExpiry('nothing here'), parseCertExpiry('<key>ExpirationDate</key><date>soon</date>')], [null, null], 'no date, or a bad one: null');
eq(bytesToText(new Uint8Array(10000).fill(65)).length, 10000, 'long files come through whole');
const hours = (h) => new Date(ends.getTime() - h * 3600e3);
eq(certReminderAt(ends, hours(100))?.getTime(), hours(24).getTime(), 'reminds a day before');
eq(certReminderAt(ends, hours(10))?.getTime(), hours(3).getTime(), 'opened on the last day: three hours before');
eq(certReminderAt(ends, hours(1)), null, 'too late for a reminder');

done('dates');
