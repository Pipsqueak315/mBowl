// v2.1 A10-8: what Submit and Edit actually save (real src/sessionBuild.ts), and
// the Log form's draft rules (real src/draft.ts).
//   node --import ./scripts/checks/register.mjs scripts/checks/session.check.mjs <backup.json>
// also runs every session in a real export through the edit sheet and back.
import { readFileSync } from 'node:fs';
import { check, eq, done, pins } from './lib.mjs';
import { editFormOf, sessionFromEdit, sessionFromLogForm } from '../../src/sessionBuild.ts';
import { currentOpenForm, draftAlreadySaved, draftHasContent, draftHasGameContent, formForInProgress, setOpenForm } from '../../src/draft.ts';
import { toISODate } from '../../src/dates.ts';
import { throwEntriesToFrameData } from '../../src/scoring.ts';
import { emptyDrill } from '../../src/extras.ts';
import { SEED_SESSIONS } from '../../src/seeds.js';

const game = (over = {}) => ({ score: '', ball: '', notes: '', ...over });
const form = (over = {}) => ({
  sessionType: 'league', date: new Date(2026, 11, 19, 21), week: '15', opponent: ' Team A ',
  tournamentName: 'T', tournamentFormat: 'F', tournamentPattern: 'P', madeCut: 'Yes', placement: '3rd',
  games: [game({ score: '190', ball: 'A' })], sessionNotes: '', house: ' Home ', condition: null, drill: null, ...over,
});

// --- Submit ---
const league = sessionFromLogForm(7, form());
eq([league.id, league.type, league.date, league.week, league.opponent, league.house], [7, 'league', '2026-12-19', 15, 'Team A', 'Home'], 'league night: the basics');
eq([league.name, league.format, league.pattern, league.madeCut, league.placement], [null, null, null, null, null], 'a league night keeps no tournament fields');
check(!('condition' in league) && !('drill' in league), 'blank optional fields are absent, not null');
const tour = sessionFromLogForm(8, form({ sessionType: 'tournament' }));
eq([tour.week, tour.opponent, tour.name, tour.madeCut, tour.placement], [null, null, 'T', 'Yes', '3rd'], 'a tournament keeps its own fields, no week or opponent');
const drill = { ...emptyDrill(), tenPin: { made: 3, missed: 1 } };
eq(sessionFromLogForm(9, form({ sessionType: 'practice', drill })).drill, drill, 'practice keeps its drill');
check(!('drill' in sessionFromLogForm(9, form({ drill }))), 'a league night never saves one');
const frames = Array.from({ length: 10 }, (_, i) => ({ throws: ['9', '/'], note: i ? '' : 'pulled', throwNotes: { 0: 'a' }, pinsStanding: [pins(10), pins()], ...(i ? {} : { missTag: 'yank' }) }));
const framed = sessionFromLogForm(1, form({ games: [game({ score: '190', frames, speed: '16.4', feet: '20', target: '12', switchFrame: '6', switchBall: 'B' }), game({ score: '' })] }));
eq(framed.games[0].frames[0], { throws: ['9', '/'], note: 'pulled', throwNotes: { 0: 'a' }, pinsStanding: [pins(10), pins()], missTag: 'yank' }, 'a frame is saved whole');
check(framed.games[0].frames[1].note === null && !('missTag' in framed.games[0].frames[1]), 'blank note = null, no tag = absent');
eq([framed.games[0].speed, framed.games[0].feet, framed.games[0].target, framed.games[0].switchFrame, framed.games[0].switchBall], [16.4, 20, 12, 6, 'B'], 'line, speed and switch');
eq(framed.games.map((g) => [g.game, g.score]), [[1, 190], [2, null]], 'games are numbered in order, blank score = null');

// --- Edit: open and save with no change ---
// Only `house`, `condition` and `drill` may appear, as null, on a session without them.
// The order of the fields inside an object means nothing.
const sorted = (v) =>
  Array.isArray(v) ? v.map(sorted)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, sorted(v[k])]))
  : v;
const same = (s, label) => {
  const { house, condition, drill: d, ...rest } = sessionFromEdit(s, editFormOf(s));
  const { house: h0, condition: c0, drill: d0, ...rest0 } = s;
  eq(sorted(rest), sorted(rest0), `${label}: edit + save with no change`);
  eq([house, condition, d], [h0 ?? null, c0 ?? null, d0 ?? null], `${label}: house, lanes, drill`);
};
for (const s of SEED_SESSIONS) same(s, `seed ${s.id}`);
for (const [name, s] of Object.entries({ league, tour, framed, drill: sessionFromLogForm(9, form({ sessionType: 'practice', drill, games: [game()] })) })) same(s, name);
const odd = { ...framed, id: 'text-id', somethingNew: { a: 1 }, games: [{ ...framed.games[0], game: 1, newer: true }, { ...framed.games[1], game: 3 }] };
same(odd, 'fields this version does not know, games numbered 1 and 3');
const viaFrames = { ...framed, games: [{ ...framed.games[0], frames: throwEntriesToFrameData(framed.games[0].frames) }, framed.games[1]] };
same(viaFrames, 'after Edit frames');
eq(sessionFromEdit(framed, { ...editFormOf(framed), sessionType: 'practice', games: editFormOf(framed).games.map((g) => ({ ...g, speed: '' })) }).games[0].speed, undefined, 'a cleared speed is gone, not kept from before');
eq(sessionFromEdit({ ...framed, drill }, { ...editFormOf(framed), sessionType: 'league' }).drill, drill, 'changing the type never deletes drill counts');

if (process.argv[2]) {
  const raw = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const real = Array.isArray(raw) ? raw : raw.sessions;
  for (const s of real) same(s, `${s.date} ${s.id}`);
  console.log(`  · ${real.length} real sessions went through the edit sheet and back`);
}

// --- Draft rules ---
const draft = (over = {}) => ({ sessionType: 'league', date: '2026-12-19T00:00:00Z', week: '15', opponent: '', tournamentName: '', tournamentFormat: '', tournamentPattern: '', madeCut: 'N/A', placement: '', games: [game()], sessionNotes: '', house: 'Home', condition: null, drill: null, ...over });
const both = (over) => [draftHasContent(draft(over)), draftHasGameContent(draft(over))];
eq(both({}), [false, false], 'an empty form (date, week and house are filled in by the app)');
eq(both({ opponent: 'A' }), [true, false], 'an opponent is prep, not bowling');
eq(both({ sessionType: 'practice' }), [true, false], 'so is a type');
eq(both({ condition: 'fresh' }), [true, false], 'so are the lanes');
eq(both({ drill }), [true, true], 'a drill shot is bowling');
eq(both({ sessionNotes: 'x' }), [true, true], 'so are session notes');
for (const over of [{ score: '1' }, { ball: 'A' }, { notes: 'x' }, { frames }, { speed: '16' }]) eq(both({ games: [game(over)] }), [true, true], `a game's ${Object.keys(over)[0]} is bowling`);

// A3-6: a night that is saved is never offered again
eq([draftAlreadySaved(draft({ submitId: 7 }), [{ id: 7 }]), draftAlreadySaved(draft({ submitId: 7 }), [{ id: 8 }]), draftAlreadySaved(draft(), [{ id: 7 }, {}])], [true, false, false], 'only a draft whose own id is saved is a leftover');

// A3-4: a game in progress with no draft
setOpenForm(new Date(2026, 11, 12, 20), '14');
const back = formForInProgress({ gameIndex: 2, ...currentOpenForm() });
eq([back.rows, toISODate(back.date), back.week], [3, '2026-12-12', '14'], 'game 3 comes back in row 3, on its own night');
eq(formForInProgress({ gameIndex: 0 }), { rows: 1, date: null, week: null }, 'saved by an older version: today, as before');
eq(formForInProgress({ gameIndex: 0, formDate: 'x', formWeek: '3' }), { rows: 1, date: null, week: null }, 'a bad date is ignored, with its week');
eq(formForInProgress({ gameIndex: 5000 }), null, 'a nonsense index is left alone');

done('session');
