// v2.1 P41 / P42 / D2: Stats math on hand-counted games (real src/stats.ts, frames.ts).
import { check, eq, done } from './lib.mjs';
import * as T from '../../src/stats.ts';
import { countFrames, frameKind, firstBallPins } from '../../src/frames.ts';
import { sessionsToCsv, computeHouseStats, computeSpeedStats, DEFAULT_HOUSE } from '../../src/extras.ts';

const f = (...throws) => ({ throws });
const session = (games, over = {}) => ({
  id: 1, type: 'league', date: '2026-11-21', week: 1, opponent: null, name: null, format: null, pattern: null,
  madeCut: null, placement: null, notes: null,
  games: games.map((g, i) => ({ game: i + 1, ball: 'A', notes: null, frames: null, ...g })), ...over,
});
const near = (a, b, label) => check(Math.abs(a - b) < 1e-9, label, `expected ${b}, got ${a}`);
const nine = (fr) => Array.from({ length: 9 }, () => fr);

// D2: the 10th is one frame
eq(countFrames([...nine(f('X')), f('X', 'X', 'X')]), { strikes: 10, spares: 0, opens: 0 }, '300 = 10 strikes, not 12');
eq(countFrames([...nine(f('9', '/')), f('9', '/', 'X')]), { strikes: 0, spares: 10, opens: 0 }, 'a strike on the fill ball is not a strike');
eq(countFrames([...nine(f('9', '/')), f('X', '9', '—')]), { strikes: 1, spares: 9, opens: 0 }, 'X 9 - in the 10th is a strike, not an open');
eq(countFrames([...nine(f('9', '/')), f('9', '—')]), { strikes: 0, spares: 9, opens: 1 }, 'an open 10th counts');
eq([frameKind(f()), frameKind(f('7')), frameKind(null)], [null, null, null], 'unfinished frames are nothing');
eq([firstBallPins('—'), firstBallPins('X'), firstBallPins('7'), firstBallPins('?')], [0, 10, 7, null], 'first ball pins');

// 6 strikes, 3 spares, 1 open: counted by hand
const mixed = [f('X'), f('X'), f('9', '/'), f('X'), f('8', '—'), f('X'), f('7', '/'), f('X'), f('9', '/'), f('X', '8', '/')];
const s = session([{ score: 200, frames: mixed }, { score: 180 }, { score: 190 }]);
const m = T.calcMetrics([s]);
near(m.avg, 190, 'average');
eq([m.highGame, m.highSeries, m.gameCount], [200, 570, 3], 'high game / series / games');
near(m.frameStats.strikeRate, 60, 'strike % = 6 of 10');
near(m.frameStats.spareRate, 75, 'spare % = 3 of 4');
near(m.frameStats.opensPerGame, 1, 'opens per game');
const a = T.calcAdvancedStats([s]);
near(a.firstBallAvg, (6 * 10 + 9 + 8 + 7 + 9) / 10, 'first ball average uses 10 first balls');
near(a.bounceBackPct, 100, 'the frame after the open was a mark');
near(a.doublesPct, (1 / 6) * 100, 'doubles: 1 of 6 strikes followed by a strike');
eq([a.cleanGames, a.gamesWithFrames], [0, 1], 'one open = not clean');
near(T.calcAdvancedStats([session([{ score: 300, frames: [...nine(f('X')), f('X', 'X', 'X')] }])]).doublesPct, 100, 'fill balls still count in doubles');

// History card, Stats and CSV agree
const csv = sessionsToCsv([s]).split('\n')[1].split(',');
const head = sessionsToCsv([]).split('\n')[0].split(',');
const col = (re) => csv[head.findIndex((h) => re.test(h))];
eq([col(/strike/i), col(/spare/i), col(/open/i)], ['6', '3', '1'], 'CSV uses the same counts');

// series rule, charts, buckets
eq(T.threeGameSeriesTotal(session([{ score: 1 }, { score: 2 }])), null, 'two games is not a series');
const many = Array.from({ length: 40 }, (_, i) => session([{ score: 180 }, { score: 190 }, { score: 200 }], { date: `2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}` }));
eq(T.buildSeriesData(many).labels.filter(Boolean).length, 5, 'about five dates on a long chart');
eq(T.buildSeriesData(many).data.length, 40, 'every series is still plotted');
eq(T.buildGameByGameStats([session([1, 2, 3, 4, 5].map((n) => ({ score: 100 + n })))]).map((x) => x.count), [1, 1, 1, 2], 'game 4+ bucket');
eq([T.calcMetrics([]), T.calcMetrics([session([{ score: null }])])], [null, null], 'nothing scored = null');

// --- S19: the rest of the page's math, by hand ---
const cs = T.computeSeasonMetrics([s]);
near(cs.strikePct, 60, 'season metrics: strike %');
near(cs.sparePct, 75, 'season metrics: spare %');
near(cs.cleanPct, 0, 'season metrics: clean %');
const cleanNight = session([{ score: 190, frames: [...nine(f('9', '/')), f('9', '/', '9')] }, { score: 200, frames: mixed }, { score: 150 }]);
near(T.computeSeasonMetrics([cleanNight]).cleanPct, 50, 'season metrics: clean % counts framed games only');
near(cs.opensPerGame, 1, 'season metrics: opens per game');
near(cs.bounceBackPct, 100, 'season metrics: bounce-back %');
near(cs.firstBallAvg, a.firstBallAvg, 'season metrics: first ball');
near(cs.doublesPct, a.doublesPct, 'season metrics: doubles');
eq([cs.avg, cs.gamesWithFrames, cs.totalGames, cs.makeablePct], [190, 1, 3, null], 'season metrics: average, coverage, no pin data');
eq(T.computeSeasonMetrics([]).avg, null, 'season metrics: an empty season is null, not 0');

const hist = T.buildHistogram([session([100, 119, 120, 199, 200, 279, 280, 300].map((score) => ({ score })))]);
eq(hist.reduce((n, b) => n + b.count, 0), 8, 'distribution: every game lands in a bar');
eq(hist.filter((b) => b.count).map((b) => [b.label, b.count]), [['100–119', 2], ['120–139', 1], ['180–199', 1], ['200–219', 1], ['260–279', 1], ['280–300', 2]], 'distribution: edges land in the right bar');

eq(T.buildBallStats([session([{ score: 200, ball: 'A' }, { score: 180, ball: 'A' }, { score: 210, ball: 'B' }, { score: null, ball: 'B' }, { score: 100, ball: null }])]),
  [{ ball: 'B', count: 1, avg: 210 }, { ball: 'A', count: 2, avg: 190 }], 'balls: best average first, unscored and unnamed games left out');

const low = T.buildHistogram([session([{ score: 95 }, { score: 99 }, { score: 180 }])]);
eq(low.filter((b) => b.count).map((b) => [b.label, b.count]), [['Under 100', 2], ['180–199', 1]], 'distribution: games under 100 are not dropped');
const sameDay = [session([{ score: 200 }, { score: 200 }, { score: 200 }], { id: 2 }), session([{ score: 100 }, { score: 100 }, { score: 100 }], { id: 1 })];
eq([T.buildSeriesData(sameDay).data, T.buildGameData(sameDay).data[0]], [[300, 600], 100], 'charts: two nights on one date, the first bowled comes first');
eq(T.calcMetrics([session([{ score: 300, frames: [...nine(f('X')), f('X', 'X', 'X')] }])]).frameStats.spareRate, null, 'a 300 has no spare chances, not 0% spares');
const sp = computeSpeedStats([session([16, 16.2, 16.3, 16.6].map((speed, i) => ({ speed, score: 100 + i })))]);
eq([sp.slowerMax, sp.slowerAvg, sp.fasterAvg], [16.2, 100.5, 102.5], 'ball speed: the label is a speed on its own side');

const houses = computeHouseStats([session([{ score: 200 }, { score: 180 }]), session([{ score: 150 }], { house: 'Away' })]);
eq(houses.map((h) => [h.house, h.games, h.avg]), [[DEFAULT_HOUSE, 2, 190], ['Away', 1, 150]], 'houses: a night without one counts as the home house');

const card = T.calcFrameStats([{ score: 200, frames: mixed }, { score: 1, frames: mixed.slice(0, 9) }]);
eq([card.strikes, Math.round(card.sparesPct), card.opens], [6, 75, 1], 'History card: same counts as Stats, unfinished games left out');
eq(T.calcFrameStats([{ score: 200, frames: null }]), null, 'History card: nothing without frames');
eq(T.calcFrameStats([{ score: null, frames: mixed }]), null, 'History card: a blank score is left out, as on Stats');

done('stats');
