// v2.1 P41: the Stats math, moved out of components/pages/StatsPage.tsx so the
// checks test the real code (scripts/checks/stats.check.mjs, phase24-verify.mjs).
// Everything is computed at read time from saved sessions; nothing is stored.
import type { GameEntry, Session } from './types';
import { byDateAscending } from './dates';
import { computeLeaveStats } from './leaveUtils';
import { countFrames, firstBallPins, frameIsMark, frameIsOpen, hasFramedScore } from './frames';

export interface FrameStats {
  strikeRate: number;
  /** Null when every frame was a strike: no spare chance, not 0%. */
  spareRate: number | null;
  opensPerGame: number;
}

export interface Metrics {
  avg: number;
  highGame: number;
  highSeries: number;
  frameStats: FrameStats | null;
  gameCount: number;
  sessionCount: number;
}

export interface ChartPoint {
  labels: string[];
  data: number[];
}

export interface BallStat {
  ball: string;
  count: number;
  avg: number;
}

export interface HistBucket {
  label: string;
  count: number;
}

export function formatDateLabel(date: string): string {
  const p = date.split('-');
  return parseInt(p[1]) + '/' + parseInt(p[2]);
}

// Series total for a session with exactly three scored games, else null.
// Shared by High Series and the Series Trend chart so both use one rule.
const SERIES_GAMES = 3;
export function threeGameSeriesTotal(s: Session): number | null {
  const scored = s.games.filter(g => g.score != null);
  if (scored.length !== SERIES_GAMES) return null;
  return scored.reduce((sum, g) => sum + (g.score as number), 0);
}

export function calcMetrics(sessions: Session[]): Metrics | null {
  if (sessions.length === 0) return null;

  const allGames = sessions.flatMap(s => s.games.filter(g => g.score != null));
  if (allGames.length === 0) return null;

  const scores = allGames.map(g => g.score as number);
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  const highGame = Math.max(...scores);

  // High Series counts standard 3-game series only (Phase 24 Part 6b) — an
  // 8-game tournament block is not a series and would dwarf every league night.
  let highSeries = 0;
  for (const s of sessions) {
    const total = threeGameSeriesTotal(s);
    if (total != null && total > highSeries) highSeries = total;
  }

  const gamesWithFrames = allGames.filter(hasFramedScore);

  let frameStats: FrameStats | null = null;
  if (gamesWithFrames.length > 0) {
    let strikes = 0, spares = 0, opens = 0;
    for (const g of gamesWithFrames) {
      const c = countFrames(g.frames);
      strikes += c.strikes;
      spares += c.spares;
      opens += c.opens;
    }
    const spareOpps = spares + opens;
    const totalFrames = strikes + spareOpps;
    frameStats = {
      strikeRate: totalFrames > 0 ? (strikes / totalFrames) * 100 : 0,
      spareRate: spareOpps > 0 ? (spares / spareOpps) * 100 : null,
      opensPerGame: gamesWithFrames.length > 0 ? opens / gamesWithFrames.length : 0,
    };
  }

  return { avg, highGame, highSeries, frameStats, gameCount: allGames.length, sessionCount: sessions.length };
}

// One night's Strikes / Spare % / Opens (History's expanded row and share card;
// v2.1 A10-8: moved from HistoryPage unchanged). Finished framed games only.
export function calcFrameStats(
  games: GameEntry[]
): { strikes: number; sparesPct: number | null; opens: number } | null {
  const gamesWithFrames = games.filter((g) => hasFramedScore(g) && g.frames?.length === 10);
  if (!gamesWithFrames.length) return null;

  // v2.1 D2: the shared frame rule -- all 10 frames, fill balls not counted.
  // (An X X X 10th used to add 3 strikes here and 1 everywhere else.)
  let strikes = 0, spares = 0, opens = 0;
  for (const game of gamesWithFrames) {
    const c = countFrames(game.frames);
    strikes += c.strikes;
    spares += c.spares;
    opens += c.opens;
  }
  const chances = spares + opens;
  return { strikes, sparesPct: chances > 0 ? (spares / chances) * 100 : null, opens };
}

// Build series-per-session data (one point per 3-game session, chronological).
// Non-3-game sessions are excluded (Phase 24 Part 6b), same rule as High Series.
export function buildSeriesData(sessions: Session[]): ChartPoint | null {
  const sorted = byDateAscending(sessions);
  const labels: string[] = [];
  const data: number[] = [];

  for (const s of sorted) {
    const total = threeGameSeriesTotal(s);
    if (total != null && total > 0) {
      labels.push(formatDateLabel(s.date));
      data.push(total);
    }
  }

  if (data.length < 2) return null;
  // v2.1 P21: about five dates however long the season gets, so they never overlap.
  const stride = Math.ceil(data.length / 5);
  return { labels: labels.map((l, k) => (k % stride === 0 ? l : '')), data };
}

// Build game-by-game data (every individual game in chronological order)
export function buildGameData(sessions: Session[]): ChartPoint | null {
  const sorted = byDateAscending(sessions);
  const data: number[] = [];
  const labels: string[] = [];

  for (const s of sorted) {
    s.games.filter(g => g.score != null).forEach(g => {
      data.push(g.score as number);
      labels.push('');
    });
  }

  if (data.length < 2) return null;
  return { labels, data };
}

// --- Score Distribution ---
const HIST_BUCKETS: { label: string; min: number; max: number }[] = [
  { label: 'Under 100', min: 0, max: 99 }, // A5-8: they used to vanish
  { label: '100–119', min: 100, max: 119 },
  { label: '120–139', min: 120, max: 139 },
  { label: '140–159', min: 140, max: 159 },
  { label: '160–179', min: 160, max: 179 },
  { label: '180–199', min: 180, max: 199 },
  { label: '200–219', min: 200, max: 219 },
  { label: '220–239', min: 220, max: 239 },
  { label: '240–259', min: 240, max: 259 },
  { label: '260–279', min: 260, max: 279 },
  { label: '280–300', min: 280, max: 300 },
];

export function buildHistogram(sessions: Session[]): HistBucket[] {
  const counts = HIST_BUCKETS.map(b => ({ label: b.label, min: b.min, max: b.max, count: 0 }));
  for (const s of sessions) {
    for (const g of s.games) {
      if (g.score == null) continue;
      const score = g.score as number;
      const bucket = counts.find(b => score >= b.min && score <= b.max);
      if (bucket) bucket.count++;
    }
  }
  return counts.map(({ label, count }) => ({ label, count }));
}

// --- Per-Ball Performance ---
export function buildBallStats(sessions: Session[]): BallStat[] {
  const ballMap: Record<string, { sum: number; count: number }> = {};
  for (const s of sessions) {
    for (const g of s.games) {
      if (g.score == null || !g.ball) continue;
      const ball = g.ball as string;
      if (!ballMap[ball]) ballMap[ball] = { sum: 0, count: 0 };
      ballMap[ball].sum += g.score as number;
      ballMap[ball].count++;
    }
  }
  return Object.entries(ballMap)
    .map(([ball, { sum, count }]) => ({ ball, count, avg: sum / count }))
    .sort((a, b) => b.avg - a.avg);
}

// --- Game-by-Game Performance ---
// Games 1–3 stay as individual rows; games 4 and beyond collapse into one
// "Game 4+" bucket (aggregate average, combined count). key 4 == the bucket.
export interface GamePositionStat {
  key: number;
  label: string;
  avg: number;
  count: number;
}

export function buildGameByGameStats(sessions: Session[]): GamePositionStat[] {
  const map: Record<number, { sum: number; count: number }> = {};
  for (const s of sessions) {
    for (const g of s.games) {
      if (g.score == null) continue;
      const key = g.game >= 4 ? 4 : g.game;
      if (!map[key]) map[key] = { sum: 0, count: 0 };
      map[key].sum += g.score as number;
      map[key].count++;
    }
  }
  return Object.entries(map)
    .map(([k, { sum, count }]) => {
      const key = parseInt(k, 10);
      return { key, label: key >= 4 ? 'Game 4+' : `Game ${key}`, avg: sum / count, count };
    })
    .sort((a, b) => a.key - b.key);
}

// --- Advanced frame-derived stats (all read-time, no persistence) ---
export interface AdvancedStats {
  firstBallAvg: number | null;   // mean pins on throw 1 across frames with throw data
  bounceBackPct: number | null;  // of frames after an open, % that scored a mark
  doublesPct: number | null;     // of strike balls with a successor, % followed by a strike
  cleanGames: number;            // games with zero open frames (N)
  gamesWithFrames: number;       // games that have frame data (M)
}

export function calcAdvancedStats(sessions: Session[]): AdvancedStats {
  let firstBallTotal = 0, firstBallCount = 0;
  let bounceOpp = 0, bounceHit = 0;
  let doubleOpp = 0, doubleHit = 0;
  let cleanGames = 0, gamesWithFrames = 0;

  for (const s of sessions) {
    for (const g of s.games) {
      if (!hasFramedScore(g) || !g.frames) continue;
      const frames = g.frames;
      gamesWithFrames++;

      // First ball average — every frame's first throw, including the 10th.
      for (const f of frames) {
        if (!f || !Array.isArray(f.throws) || f.throws.length === 0) continue;
        const pins = firstBallPins(f.throws[0]);
        if (pins != null) { firstBallTotal += pins; firstBallCount++; }
      }

      // Clean game — no open frame anywhere in the game.
      let hasOpen = false;
      for (const f of frames) {
        if (f && frameIsOpen(f)) { hasOpen = true; break; }
      }
      if (!hasOpen) cleanGames++;

      // Bounce-back — frame following an open frame that scored a mark.
      // Anchors are frames 1–9 (they must have a following frame in the game);
      // pairs never cross the game boundary.
      for (let i = 0; i < frames.length - 1 && i < 9; i++) {
        const f = frames[i];
        const next = frames[i + 1];
        if (!f || !next) continue;
        if (frameIsOpen(f)) {
          bounceOpp++;
          if (frameIsMark(next)) bounceHit++;
        }
      }

      // Doubles — consecutive strikes across the game's flat ball sequence.
      // Building the sequence (not comparing frame[i]/frame[i+1]) is what makes
      // the 10th frame's multiple strikes count correctly (X X X → two doubles),
      // while a strike with no successor ball is never counted.
      const balls: string[] = [];
      for (let i = 0; i < frames.length && i < 9; i++) {
        const t = frames[i]?.throws ?? [];
        if (t[0] === 'X') {
          balls.push('X');
        } else {
          if (t[0] != null) balls.push(t[0]);
          if (t[1] != null) balls.push(t[1]);
        }
      }
      if (frames[9] && Array.isArray(frames[9].throws)) {
        for (const t of frames[9].throws.slice(0, 3)) balls.push(t);
      }
      for (let k = 0; k < balls.length - 1; k++) {
        if (balls[k] === 'X') {
          doubleOpp++;
          if (balls[k + 1] === 'X') doubleHit++;
        }
      }
    }
  }

  return {
    firstBallAvg: firstBallCount > 0 ? firstBallTotal / firstBallCount : null,
    bounceBackPct: bounceOpp > 0 ? (bounceHit / bounceOpp) * 100 : null,
    doublesPct: doubleOpp > 0 ? (doubleHit / doubleOpp) * 100 : null,
    cleanGames,
    gamesWithFrames,
  };
}

// --- Season comparison (Phase 24 Part 3) ---
// One aggregate over a filtered session set, reusing the existing metric
// functions verbatim — no new metric logic. `gamesWithFrames` / `totalGames`
// drive both the coverage readout and the sample-size delta gate.
export interface SeasonMetricSet {
  avg: number | null;
  firstBallAvg: number | null;
  strikePct: number | null;
  doublesPct: number | null;
  cleanPct: number | null;
  sparePct: number | null;
  makeablePct: number | null;
  opensPerGame: number | null;
  bounceBackPct: number | null;
  gamesWithFrames: number;
  totalGames: number;
}

export type MetricKey = Exclude<keyof SeasonMetricSet, 'gamesWithFrames' | 'totalGames'>;

export function computeSeasonMetrics(sessions: Session[]): SeasonMetricSet {
  const m = calcMetrics(sessions);
  const adv = calcAdvancedStats(sessions);
  const leaves = computeLeaveStats(sessions) as { makeableSparePct: number | null };
  const totalGames = sessions.reduce(
    (n, s) => n + s.games.filter(g => g.score != null).length,
    0,
  );
  return {
    avg: m ? m.avg : null,
    firstBallAvg: adv.firstBallAvg,
    strikePct: m?.frameStats ? m.frameStats.strikeRate : null,
    doublesPct: adv.doublesPct,
    cleanPct: adv.gamesWithFrames > 0 ? (adv.cleanGames / adv.gamesWithFrames) * 100 : null,
    sparePct: m?.frameStats ? m.frameStats.spareRate : null,
    makeablePct: leaves.makeableSparePct,
    opensPerGame: m?.frameStats ? m.frameStats.opensPerGame : null,
    bounceBackPct: adv.bounceBackPct,
    gamesWithFrames: adv.gamesWithFrames,
    totalGames,
  };
}
