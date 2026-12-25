// Season model + shared filter checks against the REAL src/seasons.ts and
// src/sessionFilter.ts (Phase 26A.2). Runs on the 18 seed sessions — the real
// backup never enters the repo. Use /backup-check for the real file.
import { DEFAULT_SEASONS, getSeasons, resolveSeasonRanges, seasonForDate, currentSeason, newlyOutside } from '../../src/seasons.ts';
import { filterSessions, ALL_TIME } from '../../src/sessionFilter.ts';
import { SEED_SESSIONS } from '../../src/seeds.js';
import { check, eq, done } from './lib.mjs';

const seasons = getSeasons({}); // no settings.seasons → DEFAULT_SEASONS
eq(seasons.map(s => s.id), DEFAULT_SEASONS.map(s => s.id), 'missing settings.seasons → defaults');

// Gapless: each season ends the day before the next starts; last is open.
const ranges = resolveSeasonRanges(seasons);
for (let i = 0; i < ranges.length - 1; i++) {
  const nextStart = new Date(ranges[i + 1].start + 'T00:00:00Z');
  nextStart.setUTCDate(nextStart.getUTCDate() - 1);
  eq(ranges[i].end, nextStart.toISOString().slice(0, 10), `${ranges[i].id} ends the day before ${ranges[i + 1].id}`);
}
eq(ranges[ranges.length - 1].end, null, 'latest season is open-ended');

// Boundaries land on the right side.
for (const r of ranges) {
  eq(seasonForDate(r.start, seasons), r.id, `${r.start} (a start date) → ${r.id}`);
}
// S19: the last day of a season belongs to it (an off-by-one here moves a
// league night into the wrong season), in the filter as well as the lookup.
for (const r of ranges.slice(0, -1)) {
  eq(seasonForDate(r.end, seasons), r.id, `${r.end} (a last day) → ${r.id}`);
  const edge = [{ id: 'a', type: 'league', date: r.start, games: [] }, { id: 'z', type: 'league', date: r.end, games: [] }];
  eq(filterSessions(edge, r.id, seasons, 'all').length, 2, `${r.id}: the filter keeps its first and last day`);
}
eq(filterSessions([{ id: 1, type: 'league', date: ranges[1].start, games: [] }], ranges[0].id, seasons, 'all'), [], 'the next season\'s first day is not in this one');
eq(currentSeason(seasons, ranges[0].end)?.id, ranges[0].id, 'on its last day a season is still the current one');
const first = ranges[0];
eq(seasonForDate('2000-01-01', seasons), null, 'a date before the first season → null');
eq(currentSeason(seasons, '2099-01-01')?.id, ranges[ranges.length - 1].id, 'far future → latest season');
check(first != null, 'at least one season');

// Every seed lands in exactly one season; season buckets sum to the total.
let bucketed = 0;
for (const r of ranges) bucketed += filterSessions(SEED_SESSIONS, r.id, seasons, 'all').length;
eq(bucketed, SEED_SESSIONS.length, 'season buckets sum to all seed sessions (gapless)');
for (const s of SEED_SESSIONS) check(seasonForDate(s.date, seasons) != null, `seed ${s.id} (${s.date}) is in a season`);

// All-Time is the full set; type filter narrows it.
eq(filterSessions(SEED_SESSIONS, ALL_TIME, seasons, 'all').length, SEED_SESSIONS.length, 'All-Time = every session');
const league = filterSessions(SEED_SESSIONS, ALL_TIME, seasons, 'league');
check(league.every(s => s.type === 'league'), "type 'league' returns only league sessions");
eq(filterSessions([], ALL_TIME, seasons, 'all'), [], 'empty input → empty output');

// A7-3 / V4-1: deleting or moving the first season leaves its nights outside.
const nights = [ranges[0].start, ranges[0].end, ranges[1].start];
eq(newlyOutside(nights, seasons, seasons.filter((s) => s.id !== ranges[0].id)), 2, 'delete the first season: its nights are in no season');
eq(newlyOutside(nights, seasons, seasons.filter((s) => s.id !== ranges[1].id)), 0, 'delete a later one: they join the season before');
eq(newlyOutside(nights, seasons, seasons.map((s) => (s.id === ranges[0].id ? { ...s, start: ranges[0].end } : s))), 1, 'start the first season later: the earlier nights are out');

done('seasons');
