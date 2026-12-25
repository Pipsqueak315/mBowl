// v2.1 P40: the app's one scorer (real src/scoring.ts).
import { check, eq, done, pins } from './lib.mjs';
import * as G from '../../src/scoring.ts';

const f = (...throws) => ({ throws, note: '', throwNotes: {} });
const game = (...frames) => [...frames, ...Array.from({ length: 10 - frames.length }, () => f())];
const all = (n, make) => Array.from({ length: n }, make);
const total = (frames) => G.calculateScores(frames)[9];
const chips = (...first) => [...G.getAvailableChips(game(...all(9, () => f('X')), f(...first)), 9)].sort().join('');

eq(total([...all(9, () => f('X')), f('X', 'X', 'X')]), 300, 'perfect game');
eq(total([...all(9, () => f('9', '/')), f('9', '/', '9')]), 190, 'all nine-spare');
eq(total([...all(9, () => f('9', '—')), f('9', '—')]), 90, 'all nine-miss');
eq(total([...all(9, () => f('—', '—')), f('—', '—')]), 0, 'all gutters');
eq(total([...all(9, () => f('—', '/')), f('—', '/', 'X')]), 110, 'gutter then spare is a 10, next gutter adds 0');
eq(total([...all(5, () => [f('X'), f('9', '/')]).flat().slice(0, 9), f('9', '/', 'X')]), 200, 'dutch 200');
eq(total([...all(8, () => f('X')), f('X'), f('X', '9', '/')]), 289, 'ten strikes, then 9 spare');
eq(G.calculateScores(game(f('X'), f('X'), f('5'))), [25, null, null, null, null, null, null, null, null, null], 'scores wait for bonus balls');
eq(G.calculateScores(game(f('X'), f('7', '/'), f('9', '—'))).slice(0, 3), [20, 39, 48], 'strike, spare, open');
eq(total([...all(9, () => f('X')), f('X', 'X')]), null, 'unfinished 10th has no total');
eq(total(game(f('X'), f(), f('X'))), null, 'a skipped frame blocks the total');

check(!G.isFrameComplete(game(f('9')), 0), 'one ball is not a frame');
const tenth = (...t) => G.isFrameComplete([...all(9, () => f('X')), f(...t)], 9);
eq([tenth('X'), tenth('X', 'X'), tenth('9', '/'), tenth('9', '—'), tenth('X', '9', '/')], [false, false, false, true, true], '10th completion');

eq(G.calculateMaxScore(game()), 300, 'max: nothing thrown');
eq(G.calculateMaxScore(game(f('9', '—'))), 279, 'max after an open 9');
eq(G.calculateMaxScore(game(f('9'))), 290, 'max with a spare still possible');

eq(chips(), chips('X'), '10th: full rack after a strike');
eq(chips('X', 'X'), chips('9', '/'), '10th: full rack after XX and after a spare');
eq(chips('X', '7'), ['/', '—', '0', '1', '2'].sort().join(''), '10th: only what is left after X 7');
eq(chips('9', '—'), '', '10th: no ball after an open');
eq([...G.getAvailableChips(game(f('X')), 0)], [], 'no ball after a strike');

eq(G.getStrikeStreak(game(f('9', '/'), f('X'), f('X'))), 2, 'streak');
eq(G.getStrikeStreak(game(f('X'), f(), f('X'))), 1, 'a skipped frame ends the streak');
eq(G.getStrikeStreak([...all(9, () => f('X')), f('X', 'X', 'X')]), 12, 'twelve in a row');

const deck = G.getPinDeckProps([...all(9, () => f('X')), { ...f('X', '8'), pinsStanding: [pins(), pins(7, 10)] }], 9);
eq(deck.availablePins, pins(7, 10), '10th third ball: the real pins left');
eq(G.getPinDeckProps(game(f('X')), 0), null, 'no deck for a finished frame');
const plain = game(f('9', '/'));
eq(G.framesKey(plain), G.framesKey(plain.map((x) => ({ ...x, pinsStanding: [], throwNotes: { 0: '' } }))), 'empty note / pins read as unchanged');
eq(G.dropTagIfNoFirstBall({ ...f(), missTag: 'yank' }).missTag, undefined, 'miss tag goes with its ball');
eq(G.firstIncompleteFrame(G.throwEntriesToFrameData([{ throws: ['X'] }, { throws: ['7'] }])), 1, 'cursor lands on the open frame');

// --- S19: the frame round trip (saved game -> Log Frames -> saved game) ---
const stored = [
  { throws: ['9', '/'], note: 'light', throwNotes: { 0: 'late' }, pinsStanding: [pins(10), pins()], missTag: 'yank' },
  { throws: ['X'], note: null, throwNotes: {}, pinsStanding: null },
  { throws: ['7'], missTag: 'nonsense' },
];
const live = G.throwEntriesToFrameData(stored);
eq(live.length, 10, 'always ten frames');
eq(live[0], stored[0], 'throws, notes, pins and the miss tag all survive');
eq([live[1].note, live[1].pinsStanding], ['', undefined], 'nulls become blanks');
eq(live[2].missTag, undefined, 'an unknown tag is dropped');
eq(live[9].throws, [], 'missing frames have no throws');
eq(G.throwEntriesToFrameData(Array.from({ length: 12 }, () => ({ throws: ['X'] }))).length, 10, 'never more than ten');

// --- A2-4 / A2-5 / A2-6: fixing an earlier frame mid-game ---
const line = (...frames) => G.calculateScores(game(...frames)).filter((x) => x !== null);
eq(line(f('9', '/'), f('X'), f(), f('X'), f('9', '/'), f('7')), [20], 'a strike waits for the frame being re-entered');
eq(line(f('X'), f(), f('X'), f('9', '/')), [], 'an empty frame gives no bonus');
eq(line(f('9', '/'), f('X'), f('8'), f('X'), f('9', '/')), [20], 'half a frame gives only its own ball');
eq(line(f('9', '/'), f('8'), f('X')), [18], 'the first ball of an open frame still fills the spare before it');
eq(G.frameAfter(game(f('X'), f('9', '—')), 0), 1 + 1, 'next frame already bowled: on to the live one');
eq(G.frameAfter(game(f('X')), 0), 1, 'normal play: the next frame');
eq(G.frameAfter(game(f('9')), 0), 0, 'unfinished frame: stay');
eq(G.frameAfter([...all(9, () => f('X')), f('X', 'X', 'X')], 2), 9, 'a finished game lands on the 10th');
const undone = G.removeLastThrow({ throws: ['7', '2'], note: 'n', throwNotes: { 0: 'a', 1: 'b' }, pinsStanding: [pins(7, 8, 10), pins(7)], missTag: 'yank' });
eq(undone, { throws: ['7'], note: 'n', throwNotes: { 0: 'a' }, pinsStanding: [pins(7, 8, 10)], missTag: 'yank' }, 'undo: only the last ball, its pins and its note');
const cleared = G.removeLastThrow(undone);
eq([cleared.throws, cleared.throwNotes, cleared.missTag, cleared.note], [[], {}, undefined, 'n'], 'undo the first ball: the miss tag goes too, the frame note stays');

// --- S12 / A4-3: a saved game's own score, and "only a tag changed" ---
const saved190 = [...all(9, () => ({ throws: ['9', '/'] })), { throws: ['9', '/', '9'] }];
eq([G.framedScore(saved190), G.framedScore(saved190.slice(0, 9)), G.framedScore(null), G.framedScore([])], [190, null, null, null], 'a whole saved game gives its score back');
eq(G.sameThrows(saved190, saved190.map((x, i) => (i ? x : { ...x, missTag: 'yank', note: 'n' }))), true, 'a tag or a note is not a new score');
eq(G.sameThrows(saved190, saved190.map((x, i) => (i ? x : { throws: ['8', '/'] }))), false, 'a changed ball is');
eq(G.sameThrows(null, saved190), false, 'frames added to a game without any are new');

// Keypad chips in frames 1-9
const keys = (...first) => [...G.getAvailableChips(game(f(...first)), 0)].sort().join('');
eq(keys(), ['X', '—', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].sort().join(''), 'first ball: everything');
eq(keys('7'), ['/', '—', '0', '1', '2'].sort().join(''), 'after a 7: spare or up to 2');
eq(keys('—'), ['/', '—', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].sort().join(''), 'after a gutter: spare or up to 9');

eq(G.synthFromNotation('X').filter(Boolean).length, 0, 'a strike leaves nothing');
eq([G.synthFromNotation('—'), G.synthFromNotation('0')].map((p) => p.filter(Boolean).length), [10, 10], 'a miss leaves everything');
eq(G.synthFromNotation('7').filter(Boolean).length, 3, 'a 7 leaves three');

// Pins -> notation
eq(G.computeNotation(pins()), 'X', 'all down on the first ball');
eq(G.computeNotation(pins(1, 2, 3, 4, 5, 6, 7, 8, 9, 10)), '—', 'nothing down');
eq(G.computeNotation(pins(7, 10)), '8', 'two left = 8');
eq(G.computeNotation(pins(), pins(7, 10)), '/', 'cleared the leave');
eq(G.computeNotation(pins(7), pins(7, 10)), '1', 'one of two');
eq(G.computeNotation(pins(7, 10), pins(7, 10)), '—', 'missed both');

// Whole games through the pin deck (deck props -> pins tapped -> notation ->
// score), against a scorer that only counts pins. 3,000 games, fixed seed.
let seed = 20261224;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
let bad = 0;
for (let n = 0; n < 3000; n++) {
  const frames = game();
  const balls = []; // pins per ball
  const starts = []; // index of each frame's first ball
  for (let i = 0; i < 10; i++) {
    starts.push(balls.length);
    for (let deckNow = G.getPinDeckProps(frames, i); deckNow; deckNow = G.getPinDeckProps(frames, i)) {
      const mode = rnd();
      const after = deckNow.availablePins.map((up) => up && (mode < 0.35 ? false : mode < 0.45 ? true : rnd() < 0.3));
      balls.push(deckNow.availablePins.filter(Boolean).length - after.filter(Boolean).length);
      const t = G.computeNotation(after, deckNow.prevPinsStanding);
      if (!G.getAvailableChips(frames, i).has(t)) bad++; // Pins and Quick must allow the same balls
      frames[i] = { ...frames[i], throws: [...frames[i].throws, t], pinsStanding: [...(frames[i].pinsStanding ?? []), after] };
    }
  }
  let want = 0;
  for (let i = 0; i < 10; i++) {
    const b = starts[i];
    if (i === 9) want += balls.slice(b).reduce((x, y) => x + y, 0);
    else if (balls[b] === 10) want += 10 + balls[b + 1] + balls[b + 2];
    else if (balls[b] + balls[b + 1] === 10) want += 10 + balls[b + 2];
    else want += balls[b] + balls[b + 1];
  }
  if (G.calculateScores(frames)[9] !== want || G.calculateMaxScore(frames) !== want) bad++;
}
eq(bad, 0, '3,000 whole games through the pin deck score the same as counting pins');

done('scoring');
