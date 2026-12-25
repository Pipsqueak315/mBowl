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

/** Oldest first. The saved list is newest first, so two nights on the same date
 *  must come out in the order they were bowled: reverse, then sort (A6-6). */
export function byDateAscending<T extends { date: string }>(list: readonly T[]): T[] {
  return [...list].reverse().sort((a, b) => a.date.localeCompare(b.date));
}

// S19 / S10: is a form's date left over from an earlier night? Not in the small
// hours (before 5 am a league night can still be running past midnight), unless
// it has been 12 h since the date was last seen to be today.
const STALE_MS = 12 * 60 * 60 * 1000;
const NIGHT_ENDS_HOUR = 5;
export function formDateIsStale(formDate: Date, lastCurrentAt: number, now: Date): boolean {
  if (toISODate(formDate) === toISODate(now)) return false;
  return now.getHours() >= NIGHT_ENDS_HOUR || now.getTime() - lastCurrentAt >= STALE_MS;
}

/**
 * What to do about the Log form's date, both on coming back to the page and
 * right before a game is opened (row or Live game button):
 *   'keep' it, 'move' it to today (empty form), or 'ask' (only prep typed).
 */
export function formDateStep(f: {
  date: Date;
  lastCurrentAt: number;
  now: Date;
  /** a score, ball, frames, notes: the date belongs to that night */
  bowled: boolean;
  /** anything at all typed, e.g. the opponent */
  prep: boolean;
  /** Marcus picked it, or already answered */
  pinned: boolean;
}): 'keep' | 'move' | 'ask' {
  if (f.bowled || f.pinned || !formDateIsStale(f.date, f.lastCurrentAt, f.now)) return 'keep';
  return f.prep ? 'ask' : 'move';
}

/** S10: an unfinished session from an earlier day with nothing bowled in it yet
 *  (only an opponent typed ahead). Its date could be right (entered late) or old
 *  (prepped the day before), so the app asks. A date still to come was picked. */
export function shouldAskAboutDate(draftDate: Date, hasGameContent: boolean, now: Date): boolean {
  return !hasGameContent && toISODate(draftDate) < toISODate(now);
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
