// v2.1 P46: the one place dates are turned into text and back. Before this,
// seven files carried their own copy. Everything is LOCAL time: a saved date is
// the plain day it was bowled ("YYYY-MM-DD"), never a UTC timestamp.
// (backup.ts still has its own two until v2.1 Phase 2.)
import type { Settings } from './types';
import { getSeasons, seasonForDate } from './seasons';

const pad = (n: number) => String(n).padStart(2, '0');

/** Date -> "YYYY-MM-DD" in local time. */
export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayISO(): string {
  return toISODate(new Date());
}

/** "YYYY-MM-DD" -> that day at noon, so a time zone or DST shift can't move it.
 *  Null when it can't be read. */
export function parseISODateOrNull(iso?: string | null): Date | null {
  if (!iso) return null;
  const d = new Date(iso + 'T12:00:00');
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Same, but a blank or malformed date becomes today: it must never reach the
 *  native date picker as an invalid date. */
export function parseISODate(iso?: string | null): Date {
  return parseISODateOrNull(iso) ?? new Date();
}

/** "Sat, Dec 19, 2026" */
export function formatDayDate(d: Date): string {
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** "Dec 19, 2026" (blank or unreadable -> the text passed in). */
export function formatShortDate(iso?: string | null, blank = '—'): string {
  const d = parseISODateOrNull(iso);
  return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : blank;
}

const DEFAULT_SEASON_START = '2025-09-06';

/** 1-based week number of `d`, counted from a start day. Before it = week 1. */
export function calcWeek(d: Date, seasonStartISO?: string | null): number {
  const start = new Date((seasonStartISO ?? DEFAULT_SEASON_START) + 'T00:00:00');
  const diff = d.getTime() - start.getTime();
  if (diff < 0) return 1;
  return Math.floor(diff / (7 * 24 * 60 * 60 * 1000)) + 1;
}

// Week auto-suggest (Nov 11 fix): count from the start of the SEASON the date
// falls in (Phase 24 season model), not the legacy settings.seasonStart -- which
// was never moved past 2025 and suggested "Week 62" in Nov 2026. Falls back to
// the legacy start only for a date before every season. Suggestion only: the
// Week field stays editable and nothing is stored until Submit.
export function weekFor(d: Date, settings: Settings | null): number {
  const seasons = getSeasons(settings);
  const id = seasonForDate(toISODate(d), seasons);
  const season = id ? seasons.find((s) => s.id === id) : undefined;
  return calcWeek(d, season?.start ?? settings?.seasonStart ?? null);
}
