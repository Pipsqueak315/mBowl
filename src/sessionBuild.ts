// Form -> saved session (v2.1 A10-8: moved out of LogPage and EditSessionModal
// unchanged, so scripts/checks/session.check.mjs can test what gets saved).
// Everything here is pure: no storage, no alerts.
import { drillShots, gameExtrasFromForm, gameExtrasToForm, isCondition, type GameExtrasForm } from './extras';
import { toISODate } from './dates';
import type { MadeCut, SessionType } from './sessionForm';
import type { DrillCounts, GameEntry, LaneCondition, Session, ThrowEntry } from './types';

// ---------------------------------------------------------------------------
// Log form -> a new session
// ---------------------------------------------------------------------------

export type LogFormGame = GameExtrasForm & {
  score: string;
  ball: string;
  notes: string;
  frames?: ThrowEntry[];
};

export type LogForm = {
  sessionType: SessionType;
  date: Date;
  week: string;
  opponent: string;
  tournamentName: string;
  tournamentFormat: string;
  tournamentPattern: string;
  madeCut: MadeCut;
  placement: string;
  games: LogFormGame[];
  sessionNotes: string;
  house: string;
  condition: LaneCondition | null;
  drill: DrillCounts | null;
};

export function sessionFromLogForm(id: number, form: LogForm): Session {
  const {
    sessionType, date, week, opponent, tournamentName, tournamentFormat, tournamentPattern,
    madeCut, placement, games, sessionNotes, house, condition, drill,
  } = form;
  return {
    id,
    type: sessionType,
    date: toISODate(date),
    week: (sessionType === 'league' || sessionType === 'makeup')
      ? parseInt(week, 10) || null
      : null,
    opponent: (sessionType === 'league' || sessionType === 'makeup')
      ? opponent.trim() || null
      : null,
    name: sessionType === 'tournament' ? tournamentName.trim() || null : null,
    format: sessionType === 'tournament' ? tournamentFormat.trim() || null : null,
    pattern: sessionType === 'tournament' ? tournamentPattern.trim() || null : null,
    madeCut: sessionType === 'tournament' ? madeCut : null,
    placement: sessionType === 'tournament' ? placement.trim() || null : null,
    games: games.map((g, i) => ({
      game: i + 1,
      score: g.score ? parseInt(g.score, 10) : null,
      ball: g.ball || null,
      frames: g.frames
        ? g.frames.map((f) => ({
            throws: f.throws,
            note: f.note || null,
            throwNotes: f.throwNotes ?? {},
            pinsStanding: f.pinsStanding ?? null,
            ...(f.missTag ? { missTag: f.missTag } : {}),
          }))
        : null,
      notes: g.notes.trim() || null,
      ...gameExtrasFromForm(g),
    })),
    notes: sessionNotes.trim() || null,
    // Phase 31B (optional; absent when blank)
    ...(house.trim() ? { house: house.trim() } : {}),
    ...(condition ? { condition } : {}),
    ...(sessionType === 'practice' && drillShots(drill) > 0 ? { drill } : {}),
  };
}

// ---------------------------------------------------------------------------
// Saved session <-> the History edit sheet
// ---------------------------------------------------------------------------

// Phase 31B: the per-game extras are rebuilt from the form, so an old copy of
// any of them never rides along after Marcus clears it.
const EXTRA_KEYS = ['speed', 'feet', 'target', 'switchFrame', 'switchBall'] as const;

export type EditGame = Required<GameExtrasForm> & {
  game: number;
  score: string;
  ball: string;
  notes: string;
  frames: ThrowEntry[] | null;
};

export type EditForm = {
  sessionType: SessionType;
  dateStr: string;
  week: string;
  opponent: string;
  tournamentName: string;
  tournamentFormat: string;
  tournamentPattern: string;
  madeCut: MadeCut;
  placement: string;
  games: EditGame[];
  sessionNotes: string;
  house: string;
  condition: LaneCondition | null;
};

/** What the sheet shows when it opens on a saved session. */
export function editFormOf(session: Session): EditForm {
  return {
    sessionType: session.type,
    dateStr: session.date,
    week: session.week != null ? String(session.week) : '',
    opponent: session.opponent ?? '',
    tournamentName: session.name ?? '',
    tournamentFormat: session.format ?? '',
    tournamentPattern: session.pattern ?? '',
    madeCut: session.madeCut ?? 'N/A',
    placement: session.placement ?? '',
    games: session.games.map(g => ({
      game: g.game,
      score: g.score != null ? String(g.score) : '',
      ball: g.ball ?? '',
      notes: g.notes ?? '',
      frames: g.frames ?? null,
      ...gameExtrasToForm(g),
    })),
    sessionNotes: session.notes ?? '',
    house: session.house ?? '',
    condition: isCondition(session.condition) ? session.condition : null,
  };
}

export function sessionFromEdit(session: Session, form: EditForm): Session {
  const {
    sessionType, dateStr, week, opponent, tournamentName, tournamentFormat, tournamentPattern,
    madeCut, placement, sessionNotes, house, condition,
  } = form;
  return {
    // Phase 31B: start from the saved session so any field this sheet does
    // not edit (drill counts, anything newer) is carried, never dropped.
    ...session,
    id: session.id,
    type: sessionType,
    date: dateStr,
    week:
      sessionType === 'league' || sessionType === 'makeup'
        ? parseInt(week, 10) || null
        : null,
    opponent:
      sessionType === 'league' || sessionType === 'makeup'
        ? opponent.trim() || null
        : null,
    name: sessionType === 'tournament' ? tournamentName.trim() || null : null,
    format: sessionType === 'tournament' ? tournamentFormat.trim() || null : null,
    pattern: sessionType === 'tournament' ? tournamentPattern.trim() || null : null,
    madeCut: sessionType === 'tournament' ? madeCut : null,
    placement: sessionType === 'tournament' ? placement.trim() || null : null,
    games: form.games.map((g, i) => {
      const saved: Partial<GameEntry> = { ...(session.games[i] ?? {}) };
      for (const k of EXTRA_KEYS) delete saved[k];
      return {
        ...saved,
        game: g.game,
        score: g.score ? parseInt(g.score, 10) : null,
        ball: g.ball || null,
        frames: g.frames,
        notes: g.notes.trim() || null,
        ...gameExtrasFromForm(g),
      };
    }),
    notes: sessionNotes.trim() || null,
    house: house.trim() || null,
    condition,
    // Kept whatever the type (a type change must never delete drill counts).
    drill: session.drill ?? null,
  };
}
