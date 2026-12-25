// The Log form's draft rules (v2.1 A10-8: moved out of LogPage unchanged, so
// scripts/checks/session.check.mjs can test them).
import { drillShots, gameExtrasHaveContent } from './extras';
import { parseISODateOrNull, toISODate } from './dates';
import type { DraftData } from './types';

// Does this draft hold anything a user would want restored? Date and week are
// auto-initialised on mount/reset, so they are NOT content — a form carrying
// only those is the empty skeleton. The auto-save effect uses this to refuse
// persisting an empty draft, which is the single guard behind S5 and S6:
//   S5 — post-submit resetForm() must not recreate a phantom empty draft.
//   S6 — mount setWeek() must not overwrite the real persisted draft (still in
//        pendingDraft memory) with the empty form while Resume is pending.
// Returning false here makes auto-save SKIP (never writeDraft(null)), so an
// existing persisted draft is preserved, not deleted.
export function draftHasContent(d: DraftData): boolean {
  if (d.opponent?.trim()) return true;
  if (d.sessionNotes?.trim()) return true;
  if (d.tournamentName?.trim()) return true;
  if (d.tournamentFormat?.trim()) return true;
  if (d.tournamentPattern?.trim()) return true;
  if (d.placement?.trim()) return true;
  if (d.madeCut && d.madeCut !== 'N/A') return true;
  if (d.sessionType && d.sessionType !== 'league') return true;
  for (const g of d.games ?? []) {
    if (g.score) return true;
    if (g.ball) return true;
    if (g.notes?.trim()) return true;
    if (g.frames && g.frames.length > 0) return true;
    if (gameExtrasHaveContent(g)) return true; // Phase 31B
  }
  // Phase 31B: a lane condition or a drill shot is content; the house is not
  // (it is pre-filled from the last session).
  if (d.condition) return true;
  if (drillShots(d.drill) > 0) return true;
  return false;
}

// F7 (Nov 15): does the form hold anything tied to the night it was bowled --
// a score, ball, frames, game or session notes? Typing only the opponent (or
// the session type / tournament name) a day early to get ahead is prep, not
// bowling, so S19's date/week refresh may still move that form's date to today.
export function draftHasGameContent(d: Pick<DraftData, 'games' | 'sessionNotes' | 'drill'>): boolean {
  if (d.sessionNotes?.trim()) return true;
  if (drillShots(d.drill) > 0) return true; // Phase 31B: drill shots belong to their night
  for (const g of d.games ?? []) {
    if (g.score || g.ball || g.notes?.trim()) return true;
    if (g.frames && g.frames.length > 0) return true;
    if (gameExtrasHaveContent(g)) return true;
  }
  return false;
}

/**
 * A3-6: Submit saved this night, but the draft was never cleared (the app died
 * in between, or the delete failed). Resuming it would save the night twice.
 */
export function draftAlreadySaved(d: DraftData, sessions: readonly { id: unknown }[]): boolean {
  return d.submitId != null && sessions.some((s) => String(s.id) === String(d.submitId));
}

// A3-4: the Log form's date and week, for the Log Frames screen to store with
// the game in progress. In memory only. The Log page keeps it current (the date
// can still move to today while an empty game is open).
let openForm: { formDate?: string; formWeek?: string } = {};
export function setOpenForm(date: Date, week: string): void {
  openForm = { formDate: toISODate(date), formWeek: week };
}
export function currentOpenForm(): { formDate?: string; formWeek?: string } {
  return openForm;
}

const MAX_GAMES = 20; // more than any night; a guard against a bad stored index

/**
 * A3-4: the app died with a game open in Log Frames and nothing else in the form,
 * so there is no draft. What the fresh form needs to take that game back: enough
 * rows, and the night it was bowled. Null = leave it alone.
 */
export function formForInProgress(
  saved: { gameIndex: number; formDate?: string; formWeek?: string },
): { rows: number; date: Date | null; week: string | null } | null {
  if (saved.gameIndex >= MAX_GAMES) return null;
  const date = parseISODateOrNull(saved.formDate);
  return {
    rows: saved.gameIndex + 1,
    date,
    week: date && typeof saved.formWeek === 'string' ? saved.formWeek : null,
  };
}
