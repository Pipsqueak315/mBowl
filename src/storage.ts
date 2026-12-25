import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session, Ball, Settings, DraftData, ThrowEntry } from './types';

// N26 (Nov 15): `as const` -- a typo like KEYS.SESION is now a type error
// instead of `undefined` (the old Record<string, string> accepted any name).
export const KEYS = {
  SESSIONS:        'mbowl_sessions_v1',
  SESSIONS_BACKUP: 'mbowl_sessions_backup_v1',
  BALLS:           'mbowl_balls_v1',
  BALLS_BACKUP:    'mbowl_balls_backup_v1',
  REFERENCE:       'mbowl_reference_v1',
  SETTINGS:        'mbowl_settings_v1',
  DRAFT:           'mbowl_draft_v1',
  SEEDED_FLAG:     'mbowl_seeded_v1',
  // log-frames → caller result hand-off (written on Done, consumed + removed
  // by Log / History on focus). Transient, never backed up. N4: moved in from
  // app/log-frames.tsx — same string value, so nothing in flight is orphaned.
  FRAME_RESULT:    'mbowl_frame_result',
  // S24 (Nov 15): the Log tab's game in progress in Log Frames, saved on every
  // frame change so an app kill / crash mid-game doesn't lose the throws.
  // Transient like FRAME_RESULT: never backed up, not one of the data keys.
  // Cleared on Discard, and by the Log page once a Done result is safely in
  // the draft (or the draft is discarded / submitted).
  FRAMES_IN_PROGRESS: 'mbowl_frames_in_progress',
} as const;

// ---------------------------------------------------------------------------
// Read states (S9–S12 root cause)
//
// A bare `[]` cannot tell a caller whether the store is genuinely empty, was
// never written, holds corrupt data, or simply failed to read. Callers that
// seed / back up / overwrite need that distinction, so reads report it:
//
//   'missing' — key has never been written. Only this state may be seeded.
//   'ok'      — parsed and fully validated. `value` is trustworthy, [] included
//               (a genuinely emptied store).
//   'invalid' — key exists but is unparseable or fails validation. Real data may
//               be underneath: never overwrite on the strength of this.
//   'error'   — the storage layer itself threw. Says nothing about the contents.
// ---------------------------------------------------------------------------
export type ReadStatus = 'ok' | 'missing' | 'invalid' | 'error';
export type ReadResult<T> = { status: ReadStatus; value: T };

function isSessionLike(v: unknown): v is Session {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const s = v as Partial<Session>;
  if (typeof s.id === 'undefined' || s.id === null) return false;
  if (!Array.isArray(s.games)) return false;
  // computeLeaveStats walks `game.frames` — a null game element throws there.
  return s.games.every(g => g !== null && typeof g === 'object' && !Array.isArray(g));
}

/**
 * S12: every element is validated, not just [0]. A partially-corrupt array
 * such as [valid, null] used to pass here and then blow up in computeLeaveStats.
 * True for [] — an empty array is a well-formed session array.
 */
export function isSessionArray(data: unknown): data is Session[] {
  return Array.isArray(data) && data.every(isSessionLike);
}

/** Valid AND non-empty — the bar for "worth restoring over what's live". */
export function isValidSessionArray(data: unknown): data is Session[] {
  return isSessionArray(data) && data.length > 0;
}

function isBallLike(v: unknown): v is Ball {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  return typeof (v as Partial<Ball>).id !== 'undefined';
}

export function isBallArray(data: unknown): data is Ball[] {
  return Array.isArray(data) && data.every(isBallLike);
}

/** A plain object — not null, not an array. */
export function isPlainObject(data: unknown): data is Record<string, unknown> {
  return data !== null && typeof data === 'object' && !Array.isArray(data);
}

// A1-2 (v2.1 Phase 2): when a read throws, AsyncStorage 2.2.0 on iOS also forgets
// the key until the app restarts, so the NEXT read says "missing" -- the one
// state that may be written over. The guards held once and then let the write
// through. A key that failed to read stays 'error' here until it has a readable
// value again or something was written to it.
const failedReads = new Set<string>();

/** Launch recovery found data for this key but could not write it. Until the next
 *  launch, "missing" must not mean "free to write over". */
export function holdAsUnreadable(key: string): void {
  failedReads.add(key);
}

// A7-8 (v2.1 Phase 2): the text each of these keys last held for sure. A failed
// write puts it back, because iOS keeps serving the value that never reached
// the disk. Sessions have their own (revertSessionsCache); the draft and the
// game in progress don't want it: there the newer text in memory is the better one.
const REVERT_KEYS: ReadonlySet<string> = new Set([KEYS.BALLS, KEYS.SETTINGS, KEYS.REFERENCE]);
const lastStored = new Map<string, string>();

// One write at a time per key, its revert included, so a revert can never land
// on top of a later write that worked.
const keyQueues = new Map<string, Promise<unknown>>();
function inKeyQueue<T>(key: string, job: () => Promise<T>): Promise<T> {
  const next = (keyQueues.get(key) ?? Promise.resolve()).then(job, job);
  keyQueues.set(key, next);
  return next;
}

/** For the one writer that goes around write(): a Restore. null = unknown now. */
export function noteStored(key: string, raw: string | null): void {
  if (raw !== null) failedReads.delete(key);
  if (!REVERT_KEYS.has(key)) return;
  if (raw === null) lastStored.delete(key);
  else lastStored.set(key, raw);
}

type RawRead = { status: 'ok'; raw: string } | { status: 'missing' } | { status: 'error' };

/** Separates "key absent" from "storage threw" — `read()` below collapses both.
 *  Also for reading saved data outside this file: a plain AsyncStorage.getItem
 *  that fails isn't remembered, and the next read then says "missing". */
export async function readRaw(key: string): Promise<RawRead> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw === null) return { status: failedReads.has(key) ? 'error' : 'missing' };
    failedReads.delete(key);
    // Only when nothing is known yet: right after a failed write a read can still
    // see the text that never reached the disk.
    if (REVERT_KEYS.has(key) && !lastStored.has(key)) lastStored.set(key, raw);
    return { status: 'ok', raw };
  } catch (e) {
    console.error('[storage] read failed for key:', key, e);
    failedReads.add(key);
    return { status: 'error' };
  }
}

// ---------------------------------------------------------------------------
// v2.1 P15: parse cache. Every read still goes to AsyncStorage (so a Restore's
// multiSet or a launch recovery can never be missed), but when the stored text
// is unchanged the SAME parsed object comes back. Pages compare by identity
// ("did anything change?") instead of re-stringifying everything.
//
// RULE: values from readX() / readXResult() are shared -- never mutate one
// (copy before sort / push). Frozen in development so a slip throws there.
// ---------------------------------------------------------------------------
const parseCache = new Map<string, { raw: string; value: unknown }>();
const CACHED_KEYS: ReadonlySet<string> = new Set([
  KEYS.SESSIONS,
  KEYS.BALLS,
  KEYS.SETTINGS,
  KEYS.REFERENCE,
]);

// Fallbacks for an unwritten / unreadable key: one shared object each, so a
// refocus with nothing stored re-renders nothing. Same never-mutate rule.
const NO_SESSIONS: Session[] = [];
const NO_BALLS: Ball[] = [];
const NO_REFERENCE: Record<string, unknown> = {};

declare const __DEV__: boolean | undefined;

function deepFreeze(v: unknown): void {
  if (v === null || typeof v !== 'object' || Object.isFrozen(v)) return;
  Object.freeze(v);
  Object.values(v).forEach(deepFreeze);
}

async function readValidated<T>(
  key: string,
  isValid: (d: unknown) => d is T,
  fallback: T,
): Promise<ReadResult<T>> {
  const rawRead = await readRaw(key);
  if (rawRead.status === 'missing') return { status: 'missing', value: fallback };
  if (rawRead.status === 'error') return { status: 'error', value: fallback };

  const cached = parseCache.get(key);
  // Only validated values are ever cached, and one key has one validator.
  if (cached && cached.raw === rawRead.raw) return { status: 'ok', value: cached.value as T };

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawRead.raw);
  } catch (e) {
    console.warn('[storage] invalid JSON for key:', key, e);
    return { status: 'invalid', value: fallback };
  }
  if (!isValid(parsed)) {
    console.warn('[storage] invalid data shape for key:', key);
    return { status: 'invalid', value: fallback };
  }
  if (CACHED_KEYS.has(key)) {
    if (typeof __DEV__ !== 'undefined' && __DEV__) deepFreeze(parsed);
    parseCache.set(key, { raw: rawRead.raw, value: parsed });
  }
  return { status: 'ok', value: parsed };
}

async function read(key: string): Promise<unknown> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    // Also reached for text that won't parse; then the next readRaw() has a
    // value and clears the mark.
    console.error('[storage] read failed for key:', key, e);
    failedReads.add(key);
    return null;
  }
}

/**
 * Review fix (Nov 15): AsyncStorage 2.2.0 on iOS puts a value in its memory
 * cache BEFORE checking the file write, so after a failed write later reads in
 * this session see the value that never reached disk. Writing the previous
 * value back (best effort) puts the cache back in line with the disk.
 */
export async function revertSessionsCache(previous: Session[]): Promise<void> {
  await write(KEYS.SESSIONS, previous);
}

// Step 8: write never throws. S22 (Nov 15): it now REPORTS failure — true when
// AsyncStorage accepted the value, false when setItem rejected (e.g. disk full).
// Before, the error was logged and swallowed, so Submit cleared the draft for a
// session that never reached disk (AsyncStorage 2.2.0 caches the value before
// checking the file write, so it even showed in-app until the next launch).
async function write(key: string, value: unknown): Promise<boolean> {
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch (e) {
    console.error('[storage] could not serialize key:', key, e);
    return false;
  }
  return writeRaw(key, json);
}

function writeRaw(key: string, json: string): Promise<boolean> {
  return REVERT_KEYS.has(key) ? inKeyQueue(key, () => writeRawNow(key, json)) : writeRawNow(key, json);
}

async function writeRawNow(key: string, json: string): Promise<boolean> {
  try {
    await AsyncStorage.setItem(key, json);
    noteStored(key, json);
    return true;
  } catch (e) {
    console.error('[storage] write failed for key:', key, e);
    const before = lastStored.get(key); // A7-8, see REVERT_KEYS
    if (before !== undefined) await AsyncStorage.setItem(key, before).catch(() => {});
    return false;
  }
}

/** v2.1 P19: primary then shadow, serialized once. Same order and result as before. */
async function writeWithShadow(key: string, shadowKey: string, data: unknown): Promise<boolean> {
  let json: string;
  try {
    json = JSON.stringify(data);
  } catch (e) {
    console.error('[storage] could not serialize key:', key, e);
    return false;
  }
  // A failed primary means nothing was saved -- the shadow must not hold it.
  if (!(await writeRaw(key, json))) return false;
  if (!(await writeRaw(shadowKey, json))) {
    console.warn('[storage] saved, but the shadow copy failed to write:', shadowKey);
  }
  return true;
}

/**
 * Full read state. Use this anywhere a `[]` would be acted on — seeding,
 * backing up, restoring, overwriting. See ReadStatus above.
 */
export async function readSessionsResult(): Promise<ReadResult<Session[]>> {
  return readValidated(KEYS.SESSIONS, isSessionArray, NO_SESSIONS);
}

// Step 5 + 6: validate on read, return [] on missing/invalid/error.
// Display-only callers keep this shape; anything that WRITES based on the
// result must use readSessionsResult() instead.
export async function readSessions(): Promise<Session[]> {
  return (await readSessionsResult()).value;
}

// Step 3: write to both primary and backup on every save.
// S22: returns whether the PRIMARY landed -- that is what "saved" means (every
// reader reads the primary). F3: a shadow that failed while the primary landed
// is logged, not reported as a failed save: reporting it would make Submit keep
// the draft, and the retry would then save the same night twice. A stale
// shadow is only read when the primary comes back empty at launch, and the
// next successful write brings it level again.
export async function writeSessions(data: Session[]): Promise<boolean> {
  return writeWithShadow(KEYS.SESSIONS, KEYS.SESSIONS_BACKUP, data);
}

export async function readBallsResult(): Promise<ReadResult<Ball[]>> {
  return readValidated(KEYS.BALLS, isBallArray, NO_BALLS);
}

// Step 6: safe default []
export async function readBalls(): Promise<Ball[]> {
  return (await readBallsResult()).value;
}

// Step 4: write to both primary and backup on every save (S22: same rule as
// writeSessions -- true when the primary landed; a failed shadow is logged).
export async function writeBalls(data: Ball[]): Promise<boolean> {
  return writeWithShadow(KEYS.BALLS, KEYS.BALLS_BACKUP, data);
}

// F5 (Nov 15): full read state for REFERENCE and SETTINGS. Neither has a shadow
// key, so a writer that saved "defaults + one edit" over a read that failed
// would erase the real blob for good. Anything that WRITES these keys must read
// with the *Result variant first and refuse on 'invalid' / 'error'.
export async function readReferenceResult(): Promise<ReadResult<Record<string, unknown>>> {
  return readValidated(KEYS.REFERENCE, isPlainObject, NO_REFERENCE);
}

const DEFAULT_SETTINGS: Settings = { seasonStart: null, seasonEnd: null };

function isSettingsLike(data: unknown): data is Settings {
  return isPlainObject(data);
}

export async function readSettingsResult(): Promise<ReadResult<Settings>> {
  return readValidated(KEYS.SETTINGS, isSettingsLike, DEFAULT_SETTINGS);
}

// Step 6: safe default {} — display-only callers. Writers: readReferenceResult().
export async function readReference(): Promise<Record<string, unknown>> {
  return (await readReferenceResult()).value;
}

export async function writeReference(data: Record<string, unknown>): Promise<boolean> {
  return write(KEYS.REFERENCE, data);
}

// Step 6: safe default { seasonStart: null, seasonEnd: null } — display-only
// callers. Writers: readSettingsResult().
export async function readSettings(): Promise<Settings> {
  return (await readSettingsResult()).value;
}

export async function writeSettings(data: Settings): Promise<boolean> {
  return write(KEYS.SETTINGS, data);
}

/** Review fix (Nov 17): readDraft() returns null for "no draft" AND for a read
 * that threw. Callers that act on "no draft" must check this first. */
export async function draftKeyState(): Promise<'missing' | 'present' | 'error'> {
  const r = await readRaw(KEYS.DRAFT);
  return r.status === 'ok' ? 'present' : r.status;
}

// Step 7: validate draft before returning — discard if corrupt
export async function readDraft(): Promise<DraftData | null> {
  const data = await read(KEYS.DRAFT);
  if (data === null) return null;
  if (
    typeof data !== 'object' ||
    Array.isArray(data) ||
    typeof (data as Record<string, unknown>).sessionType === 'undefined'
  ) {
    console.warn('[storage] readDraft: invalid draft discarded');
    await writeDraft(null);
    return null;
  }
  return data as DraftData;
}

// Step 8: removeItem path wrapped in try/catch, write path covered by write()
export async function writeDraft(data: DraftData | null): Promise<boolean> {
  if (data === null) {
    try {
      await AsyncStorage.removeItem(KEYS.DRAFT);
      failedReads.delete(KEYS.DRAFT);
      return true;
    } catch (e) {
      console.error('[storage] write failed for key:', KEYS.DRAFT, e);
      return false;
    }
  }
  return write(KEYS.DRAFT, data);
}

// ---------------------------------------------------------------------------
// S24: game in progress (Log tab only)
// ---------------------------------------------------------------------------

export type FramesInProgress = {
  source: 'log';
  gameIndex: number;
  // Review fix: the Log form's game id -- an entry only ever loads into the
  // game it was saved from (indexes shift when a game row is removed).
  gameId: string;
  frames: ThrowEntry[];
  updatedAt: string;
  // A3-4, optional: the form's date and week when the game was opened, so a game
  // reopened after a kill, with no draft, isn't dated the day it is reopened.
  formDate?: string;
  formWeek?: string;
};

function isFramesInProgress(v: unknown): v is FramesInProgress {
  if (!isPlainObject(v)) return false;
  return (
    v.source === 'log' &&
    typeof v.gameIndex === 'number' &&
    Number.isInteger(v.gameIndex) &&
    v.gameIndex >= 0 &&
    typeof v.gameId === 'string' &&
    Array.isArray(v.frames) &&
    v.frames.length === 10 &&
    v.frames.every(f => isPlainObject(f) && Array.isArray(f.throws))
  );
}

// v2.1 P20: everything on this key runs in call order. Clearing is a read, then
// a remove; without the queue a write made in between could be removed by it.
let framesQueue: Promise<unknown> = Promise.resolve();
function inFramesQueue<T>(op: () => Promise<T>): Promise<T> {
  const p = framesQueue.then(op, op);
  framesQueue = p.catch(() => undefined);
  return p;
}

/** The saved game in progress, or null (none, unreadable, or malformed). */
export function readFramesInProgress(): Promise<FramesInProgress | null> {
  return inFramesQueue(readFramesInProgressNow);
}

async function readFramesInProgressNow(): Promise<FramesInProgress | null> {
  const r = await readValidated(KEYS.FRAMES_IN_PROGRESS, isFramesInProgress, null as unknown as FramesInProgress);
  return r.status === 'ok' ? r.value : null;
}

export function writeFramesInProgress(v: FramesInProgress): Promise<boolean> {
  return inFramesQueue(() => write(KEYS.FRAMES_IN_PROGRESS, v));
}

/**
 * Remove the game in progress. With a gameId, only when the saved entry is for
 * that game (so finishing or opening one game never clears another's unsaved
 * frames). Without one, removes whatever is there (Submit, Discard draft).
 */
export function clearFramesInProgress(gameId?: string): Promise<void> {
  return inFramesQueue(() => clearFramesInProgressNow(gameId));
}

async function clearFramesInProgressNow(gameId?: string): Promise<void> {
  try {
    if (gameId !== undefined) {
      const cur = await readFramesInProgressNow();
      if (cur && cur.gameId !== gameId) return;
    }
    await AsyncStorage.removeItem(KEYS.FRAMES_IN_PROGRESS);
    failedReads.delete(KEYS.FRAMES_IN_PROGRESS);
  } catch (e) {
    console.error('[storage] clearing the game in progress failed', e);
  }
}
