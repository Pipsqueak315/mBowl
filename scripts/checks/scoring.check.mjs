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

done('scoring');
