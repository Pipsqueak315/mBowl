// v2.1 D2: numbers for re-tuning CELL_BANDS from a fresh export. Read-only.
//   npm run bands -- <path-to-backup.json>
// green = Marcus's own games at goal level (target +/- 10); orange floor = his
// all-time level. Same method as the Nov 10 bands, now on all 10 frames.
import { readFileSync } from 'node:fs';
import { calcMetrics, calcAdvancedStats } from '../../src/stats.ts';
import { goalRange, goalLevelSessions } from '../../src/recipe.ts';

const raw = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const sessions = Array.isArray(raw) ? raw : raw.sessions;
const { lo, hi } = goalRange(raw.settings?.targetAverage);
const row = (name, list) => {
  const m = calcMetrics(list);
  const a = calcAdvancedStats(list);
  const n = (v, d = 1) => (v == null ? '—' : v.toFixed(d));
  console.log(`${name}: ${a.gamesWithFrames} framed games
  First ball ${n(a.firstBallAvg, 2)} | Strike ${n(m?.frameStats?.strikeRate)}% | Spare ${n(m?.frameStats?.spareRate)}% | Opens/g ${n(m?.frameStats?.opensPerGame, 2)}
  Doubles ${n(a.doublesPct)}% | Bounce-back ${n(a.bounceBackPct)}% | Clean ${a.cleanGames}/${a.gamesWithFrames} (${n((a.cleanGames / a.gamesWithFrames) * 100)}%)`);
};
row(`GREEN   games ${lo}-${hi}`, goalLevelSessions(sessions, lo, hi));
row('ORANGE  all-time', sessions);
