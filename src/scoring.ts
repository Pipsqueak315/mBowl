// v2.1 P40: the app's one scorer, moved out of app/log-frames.tsx unchanged so
// scripts/checks/scoring.check.mjs can test it. Pure: no React, no storage.
// Scoring runs on throw notation only, never on pin data.
import type { FrameData, ThrowEntry } from './types';
import { isMissTag } from './extras';

type ThrowVal = string; // 'X' | '/' | '—' | '0'-'9'
const ALL_UP: boolean[] = Array(10).fill(true);
// What a ball at a full rack can be.
const FULL_RACK_CHIPS = ['X', '—', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

// ---------------------------------------------------------------------------
// Score calculation
// ---------------------------------------------------------------------------

export function pinVal(t: ThrowVal, prevPins: number): number {
  if (t === 'X') return 10;
  if (t === '/') return 10 - prevPins;
  if (t === '—') return 0;
  return parseInt(t, 10) || 0;
}

export function framesToPins(frames: FrameData[]): number[] {
  const pins: number[] = [];
  for (const f of frames) {
    for (const t of f.throws) {
      pins.push(pinVal(t, pins[pins.length - 1] ?? 0));
    }
  }
  return pins;
}

export function isFrameComplete(frames: FrameData[], fi: number): boolean {
  const throws = frames[fi].throws;
  if (throws.length === 0) return false;
  if (fi < 9) return throws[0] === 'X' || throws.length >= 2;
  if (throws.length < 2) return false;
  if (throws[0] !== 'X' && throws[1] !== '/') return true;
  return throws.length >= 3;
}

export function calculateScores(frames: FrameData[]): (number | null)[] {
  // A2-4: bonus balls come only from the balls thrown up to and including the
  // first unfinished frame. While an earlier frame is being re-entered, the
  // frames after it are still full, and a strike before it used to borrow their
  // first ball.
  const open = frames.findIndex((_, i) => !isFrameComplete(frames, i));
  const pins = framesToPins(open < 0 ? frames : frames.slice(0, open + 1));
  const raw: (number | null)[] = [];
  let pi = 0;

  for (let fi = 0; fi < 10; fi++) {
    const { throws } = frames[fi];
    if (throws.length === 0) { raw.push(null); continue; }

    if (fi === 9) {
      if (isFrameComplete(frames, 9)) {
        let s = 0;
        for (let j = 0; j < throws.length; j++) s += pins[pi + j] ?? 0;
        raw.push(s);
      } else { raw.push(null); }
      pi += throws.length;
    } else if (throws[0] === 'X') {
      const b1 = pins[pi + 1], b2 = pins[pi + 2];
      raw.push(b1 !== undefined && b2 !== undefined ? 10 + b1 + b2 : null);
      pi += 1;
    } else if (throws.length >= 2 && throws[1] === '/') {
      const bonus = pins[pi + 2];
      raw.push(bonus !== undefined ? 10 + bonus : null);
      pi += 2;
    } else if (throws.length >= 2) {
      raw.push(pins[pi] + pins[pi + 1]);
      pi += 2;
    } else {
      raw.push(null);
      pi += throws.length;
    }
  }

  const cum: (number | null)[] = [];
  let running = 0, blocked = false;
  for (let i = 0; i < 10; i++) {
    if (blocked || raw[i] === null) { blocked = true; cum.push(null); }
    else { running += raw[i]!; cum.push(running); }
  }
  return cum;
}

// ---------------------------------------------------------------------------
// Max score calculation
// ---------------------------------------------------------------------------

// Fill every remaining throw with the best possible result.
// Frames 1–9: unfilled throw 1 → strike; partial frame → spare.
// 10th frame: fill remaining slots with strikes (or spare where applicable).
export function buildMaxFrames(frames: FrameData[]): FrameData[] {
  return frames.map((f, fi) => {
    const throws = f.throws;
    if (fi < 9) {
      if (throws.length === 0) return { ...f, throws: ['X'] };
      if (throws.length === 1 && throws[0] !== 'X') return { ...f, throws: [...throws, '/'] };
      return f;
    }
    // 10th frame
    if (throws.length === 0) return { ...f, throws: ['X', 'X', 'X'] };
    if (throws.length === 1) {
      if (throws[0] === 'X') return { ...f, throws: ['X', 'X', 'X'] };
      return { ...f, throws: [...throws, '/', 'X'] };
    }
    if (throws.length === 2) {
      const [t1, t2] = throws;
      if (t1 === 'X' && t2 === 'X') return { ...f, throws: [...throws, 'X'] };
      if (t1 === 'X') return { ...f, throws: [...throws, '/'] }; // spare remaining pins
      if (t2 === '/') return { ...f, throws: [...throws, 'X'] };
      return f; // open frame in 10th — no bonus ball earned
    }
    return f; // 3 throws = complete
  });
}

export function calculateMaxScore(frames: FrameData[]): number {
  const filled = buildMaxFrames(frames);
  const s = calculateScores(filled);
  return s[9] ?? 0;
}

// ---------------------------------------------------------------------------
// Strike streak
// ---------------------------------------------------------------------------

// Count consecutive 'X' throws ending at the most recently thrown ball.
// Walk frames backward from the last frame that has any throws; an empty
// (skipped) frame is a gap that ends the streak, as does any non-strike
// throw. The 10th frame's multiple strikes each count.
export function getStrikeStreak(frames: FrameData[]): number {
  let lastPlayed = -1;
  for (let fi = 9; fi >= 0; fi--) {
    if (frames[fi].throws.length > 0) { lastPlayed = fi; break; }
  }
  if (lastPlayed === -1) return 0;

  let streak = 0;
  for (let fi = lastPlayed; fi >= 0; fi--) {
    const throws = frames[fi].throws;
    if (throws.length === 0) break; // skipped frame → gap → streak ends
    let broke = false;
    for (let ti = throws.length - 1; ti >= 0; ti--) {
      if (throws[ti] === 'X') streak++;
      else { broke = true; break; }
    }
    if (broke) break;
  }
  return streak;
}

// ---------------------------------------------------------------------------
// Chip availability
// ---------------------------------------------------------------------------

// Count chips for a 2nd/3rd ball at a partial rack: only counts strictly below
// the pins left are valid — clearing them all is a spare, entered via '/'.
export function countChipsBelow(pinsLeft: number): string[] {
  const avail: string[] = ['/', '—'];
  for (let i = 0; i < pinsLeft; i++) avail.push(String(i));
  return avail;
}

export function getAvailableChips(frames: FrameData[], fi: number): Set<string> {
  // A complete frame takes no further throws — 10th included.
  if (isFrameComplete(frames, fi)) return new Set();

  const { throws } = frames[fi];
  const ti = throws.length;
  const is10th = fi === 9;

  if (!is10th) {
    if (ti === 0) return new Set(FULL_RACK_CHIPS);
    const t1Pins = throws[0] === '—' ? 0 : parseInt(throws[0], 10);
    return new Set(countChipsBelow(10 - t1Pins));
  }

  if (ti === 0) return new Set(FULL_RACK_CHIPS);
  if (ti === 1) {
    const t1 = throws[0];
    if (t1 === 'X') return new Set(FULL_RACK_CHIPS);
    const t1Pins = t1 === '—' ? 0 : parseInt(t1, 10);
    return new Set(countChipsBelow(10 - t1Pins));
  }
  const t1 = throws[0], t2 = throws[1];
  if (t1 === 'X' && t2 === 'X') return new Set(FULL_RACK_CHIPS);
  if (t1 === 'X') {
    const t2Pins = t2 === '—' ? 0 : parseInt(t2, 10);
    return new Set(countChipsBelow(10 - t2Pins));
  }
  if (t2 === '/') return new Set(FULL_RACK_CHIPS);
  return new Set();
}

// ---------------------------------------------------------------------------
// Pin deck helpers
// ---------------------------------------------------------------------------

// Synthesise a pinsStanding array from a chip-bar notation string.
// Used when throw N was entered via chip bar so we can still drive PinDeck
// correctly for throw N+1 (correct "/" detection, correct available-pin count).
export function synthFromNotation(notation: string): boolean[] {
  if (notation === 'X') return Array(10).fill(false);       // all knocked
  if (notation === '—' || notation === '0') return ALL_UP;  // gutter
  const n = parseInt(notation, 10);
  if (isNaN(n)) return ALL_UP;
  // First n indices knocked (false), remaining standing (true)
  return Array.from({ length: 10 }, (_, i) => i >= n);
}

// Return the pinsStanding state after a specific throw, real or synthesised.
export function getPinsAfterThrow(frame: FrameData, throwIdx: number): boolean[] {
  const actual = frame.pinsStanding?.[throwIdx];
  if (actual) return actual;
  return synthFromNotation(frame.throws[throwIdx]);
}

// Derive the PinDeck props for the CURRENT pending throw in a frame.
// Returns null when the frame is complete — there is no pending throw to enter.
export function getPinDeckProps(
  frames: FrameData[],
  fi: number,
): { availablePins: boolean[]; isFirstThrow: boolean; prevPinsStanding: boolean[] | null } | null {
  if (isFrameComplete(frames, fi)) return null;

  const frame = frames[fi];
  const ti = frame.throws.length; // index of the throw about to be entered
  const is10th = fi === 9;

  if (!is10th) {
    if (ti === 0) return { availablePins: ALL_UP, isFirstThrow: true, prevPinsStanding: null };
    const prev = getPinsAfterThrow(frame, 0);
    return { availablePins: prev, isFirstThrow: false, prevPinsStanding: prev };
  }

  // ---- 10th frame ----
  if (ti === 0) return { availablePins: ALL_UP, isFirstThrow: true, prevPinsStanding: null };

  if (ti === 1) {
    if (frame.throws[0] === 'X') {
      // Strike on first ball → reset all 10 for second ball
      return { availablePins: ALL_UP, isFirstThrow: true, prevPinsStanding: null };
    }
    const prev = getPinsAfterThrow(frame, 0);
    return { availablePins: prev, isFirstThrow: false, prevPinsStanding: prev };
  }

  // ti === 2 (third ball in 10th)
  const t1 = frame.throws[0];
  const t2 = frame.throws[1];

  if (t1 === 'X' && t2 === 'X') {
    // Two strikes → reset all 10
    return { availablePins: ALL_UP, isFirstThrow: true, prevPinsStanding: null };
  }
  if (t1 === 'X') {
    // First was strike, second was not → third at remaining pins from second ball
    const prev = getPinsAfterThrow(frame, 1);
    return { availablePins: prev, isFirstThrow: false, prevPinsStanding: prev };
  }
  // First two formed a spare → reset all 10
  return { availablePins: ALL_UP, isFirstThrow: true, prevPinsStanding: null };
}

// Throw notation from pins (v2.1 A10-8: moved from components/PinDeck.tsx
// unchanged, so the checks can play whole games through the pin deck).
// pinsStanding: boolean[10] — true = pin still standing after this throw.
// prevPinsStanding: the state after the prior throw; null / undefined = this is
// the first ball at a full rack.
export function computeNotation(
  pinsStanding: boolean[],
  prevPinsStanding?: boolean[] | null,
): string {
  if (!prevPinsStanding) {
    // First throw of a ball — all 10 pins in play
    const knocked = pinsStanding.filter(s => !s).length;
    if (knocked === 10) return 'X';
    if (knocked === 0) return '—';
    return String(knocked);
  }

  // Subsequent throw — only pins that were standing before count
  const prevCount = prevPinsStanding.filter(s => s).length;
  const knocked = prevPinsStanding.filter((s, i) => s && !pinsStanding[i]).length;
  if (knocked === 0) return '—';
  if (knocked === prevCount) return '/';
  return String(knocked);
}

// N24 (Phase 31A): the dirty check compares frames in a normal form, so
// adding then deleting a Pins throw (pinsStanding undefined -> [] ) or typing
// then clearing a note reads as "unchanged" -- no spurious Discard prompt.
export function framesKey(frames: FrameData[]): string {
  return JSON.stringify(
    frames.map((f) => {
      const ps = (f.pinsStanding ?? []).slice(0, f.throws.length);
      const notes: Record<string, string> = {};
      for (const [k, v] of Object.entries(f.throwNotes ?? {})) {
        if (v) notes[k] = v;
      }
      return {
        t: f.throws,
        n: f.note ?? '',
        tn: notes,
        p: ps.some((x) => x != null) ? ps.map((x) => x ?? null) : null,
        m: f.missTag ?? null,
      };
    })
  );
}

// Where the cursor goes once a frame is finished: the next frame, or -- when
// that one is already bowled (an earlier frame was just fixed) -- the frame
// still being played. A finished game lands on the 10th (A2-5).
export function frameAfter(frames: FrameData[], fi: number): number {
  if (!isFrameComplete(frames, fi)) return fi;
  if (fi < 9 && !isFrameComplete(frames, fi + 1)) return fi + 1;
  return firstIncompleteFrame(frames);
}

// Undo the last ball of a frame. Its pins, its note and (when no first ball is
// left) the miss tag go with it, so nothing sticks to the ball thrown instead
// (A2-6).
export function removeLastThrow(f: FrameData): FrameData {
  const left = Math.max(0, f.throws.length - 1);
  return dropTagIfNoFirstBall({
    ...f,
    throws: f.throws.slice(0, left),
    pinsStanding: f.pinsStanding?.slice(0, left),
    throwNotes: Object.fromEntries(Object.entries(f.throwNotes ?? {}).filter(([k]) => Number(k) < left)),
  });
}

// Phase 31B: a miss tag belongs to a non-strike first ball; once that ball
// is deleted (or the frame is now a strike) the tag goes too.
export function dropTagIfNoFirstBall(f: FrameData): FrameData {
  if (!f.missTag) return f;
  if (f.throws.length > 0 && f.throws[0] !== 'X') return f;
  const { missTag: _drop, ...rest } = f;
  return rest;
}

export function emptyFrames(): FrameData[] {
  return Array.from({ length: 10 }, () => ({ throws: [], note: '', throwNotes: {} }));
}

export function throwEntriesToFrameData(entries: ThrowEntry[]): FrameData[] {
  const result = emptyFrames();
  for (let i = 0; i < Math.min(entries.length, 10); i++) {
    const e = entries[i];
    result[i] = {
      throws: e.throws ?? [],
      note: e.note ?? '',
      throwNotes: e.throwNotes ?? {},
      pinsStanding: e.pinsStanding ?? undefined,
      ...(isMissTag(e.missTag) ? { missTag: e.missTag } : {}),
    };
  }
  return result;
}

// The score a game's saved frames add up to, or null when they aren't a whole
// game. S12: a score field cleared by accident is filled back from this.
export function framedScore(frames: ThrowEntry[] | null | undefined): number | null {
  if (!frames || frames.length === 0) return null;
  return calculateScores(throwEntriesToFrameData(frames))[9];
}

// Same balls, whatever else changed (a note, a miss tag, pins). A4-3: opening
// "Edit frames" just to tag a miss must not undo a score Marcus overrode.
export function sameThrows(
  a: readonly Pick<ThrowEntry, 'throws'>[] | null | undefined,
  b: readonly Pick<ThrowEntry, 'throws'>[] | null | undefined,
): boolean {
  const key = (list: typeof a) => JSON.stringify((list ?? []).map((f) => f?.throws ?? []));
  return !!a && a.length > 0 && key(a) === key(b);
}

// Return the index of the first incomplete frame (for positioning cursor after pre-load).
export function firstIncompleteFrame(frames: FrameData[]): number {
  for (let i = 0; i < 10; i++) {
    if (!isFrameComplete(frames, i)) return i;
  }
  return 9;
}
