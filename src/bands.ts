// v2.1 (A10-8): every score / percentage color rule in one testable place,
// moved from StatsPage and HistoryPage unchanged. Callers pass the value AT
// DISPLAY PRECISION, so the color always agrees with the number on screen.
const GREEN = '#30D158';
const ORANGE = '#FF9F0A';
const RED = '#FF453A';
const GREY = '#8E8E93';

/** Overall average: 180 green, 166 orange. */
export function avgColor(avg: number): string {
  if (avg >= 180) return GREEN;
  if (avg >= 166) return ORANGE;
  return RED;
}

/** A game against its session's average: +5 green, within 5 orange. */
export function scoreColor(score: number, avg: number): string {
  const diff = score - avg;
  if (diff >= 5) return GREEN;
  if (diff >= -5) return ORANGE;
  return RED;
}

/** A 3-game series: over 550 green, 500 orange. */
export function seriesColor(total: number): string {
  if (total > 550) return GREEN;
  if (total >= 500) return ORANGE;
  return RED;
}

// N15 (Phase 26.1): the one shared conversionColor is split by metric.
// Aggregate Makeable % — band LOCKED at green ≥80 / orange ≥60 (Phase 24).
export function makeableColor(pct: number): string {
  if (pct >= 80) return GREEN;
  if (pct >= 60) return ORANGE;
  return RED;
}

// Per-leave conversion rows. Non-split leaves keep the 80/60 band. Splits get
// their own scale: most are low-percentage by nature (real export: 9/44 = 20%
// across all splits; Big 4 0/7), so a miss reads dim grey, never red — red
// should flag a makeable spare you're leaving, not a 4-6-7-10.
// `isSplit` comes from leaveUtils (single source of truth) — nothing derived here.
export function leaveConversionColor(pct: number, isSplit: boolean): string {
  if (isSplit) {
    if (pct >= 40) return GREEN;
    if (pct >= 15) return ORANGE;
    return GREY;
  }
  return makeableColor(pct);
}

// --- Seven-cell color bands (Phase 24 Part 6) ---
// Goal-based (Marcus, Nov 2026: "end the season at a 190 average").
// Re-tuned Dec 24, 2026 with the 10-frame rule (v2.1 D2) from the 12/24 export
// (`npm run bands -- <file>` prints these numbers):
//   green  = his own 27 framed games scoring 180-200: FB 8.90, Strike 45.6%,
//            Doubles 37.8%, Spare 64.6%, Opens 1.93, Bounce-Back 82%; Clean
//            from P(0 opens) at 1.9 opens/game.
//   orange = his current level (all 98 framed games: FB 8.67, Strike 39.8%,
//            Doubles 36.8%, Clean 8%, Spare 61.2%, Opens 2.34, Bounce-Back 77%)
//            up to the goal.
//   red    = below his current level.
// Deliberately separate from makeableColor / leaveConversionColor (N15).
// `invert` = lower is better (Opens/G).
export interface Band {
  green: number;
  orange: number;
  invert?: boolean;
}

export const CELL_BANDS = {
  firstBall: { green: 8.9, orange: 8.6 },
  strike: { green: 46, orange: 39 },
  doubles: { green: 38, orange: 36 },
  clean: { green: 15, orange: 8 },
  spare: { green: 65, orange: 61 },
  opensPerGame: { green: 1.9, orange: 2.3, invert: true },
  bounceBack: { green: 82, orange: 76 },
} satisfies Record<string, Band>;

export function bandColor(value: number, band: Band): string {
  if (band.invert) {
    if (value <= band.green) return GREEN;
    if (value <= band.orange) return ORANGE;
    return RED;
  }
  if (value >= band.green) return GREEN;
  if (value >= band.orange) return ORANGE;
  return RED;
}
