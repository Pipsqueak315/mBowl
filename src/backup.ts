import { File, Directory, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  readSessionsResult,
  readBallsResult,
  readSettingsResult,
  readReferenceResult,
  isValidSessionArray,
  isBallArray,
  isPlainObject,
  noteStored,
  readRaw,
  KEYS,
} from './storage';
import { AppState } from 'react-native';
import { notifyDataChanged } from './dataEvents';
import { createCoalescer } from './coalesce';
import { toISODate } from './dates';
import { keptName, keptCountFromName, contentsOf, wouldLoseSession, type BackupContents } from './backupNames';
import type { Ball, Session, Settings } from './types';

const BACKUP_FILENAME = 'mBowl-backup.json';

// A5 (F1 + F6, Nov 15): copies of the backup file, kept in Documents/Backups
// (visible in Files -> On My iPhone -> mBowl -> Backups).
//   mBowl-kept-<stamp>-n<sessions>.json  -- the file as it was right before an overwrite
//                               that would have dropped a session id (a delete,
//                               a seeded phone, an imported older export).
//   mBowl-daily-<day>.json   -- the file as it was before the first overwrite of
//                               each calendar day.
//   mBowl-edit-<stamp>-n<sessions>-<id>.json -- everything as it was right before
//                               a session was edited in History (V3-1: undo for a
//                               bad edit), at most one per session per day.
// Names sort by time, so pruning keeps the newest N by name.
const BACKUPS_DIR = 'Backups';
const KEPT_PREFIX = 'mBowl-kept-';
const DAILY_PREFIX = 'mBowl-daily-';
const EDIT_PREFIX = 'mBowl-edit-';
const KEEP_KEPT = 10;
const KEEP_EDIT = 10;
const KEEP_DAILY = 7;

export type BackupPayload = {
  exportedAt: string;
  version: number;
  sessions: unknown;
  balls: unknown;
  settings: unknown;
  reference: unknown;
  // Snapshots made on the phone only (phoneSnapshot); Restore ignores these.
  note?: string;
  sessionsShadow?: unknown;
  unreadable?: Record<string, string>;
};

export type BackupSummary = {
  sessions: number;
  games: number;
  exportedAt: string | null;
};

type Result = { success: boolean; error?: string };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function timeStamp(d: Date): string {
  return `${toISODate(d)}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function backupFile(): File {
  return new File(Paths.document, BACKUP_FILENAME);
}

// S2 / A1-5 (v2.1 Phase 2): File.write() empties the file first, so a full disk or
// a kill in the middle left a cut-off file -- as the ONLY main backup, or as a
// kept copy that pruning then protected by its name. New text now goes to a
// temp file and is moved over the target once it is complete. The temp name
// must not start like a kept / daily / edit copy. One per target: a copy before
// an edit and the backup job can be writing at the same time.
const TEMP_PREFIX = 'mBowl-writing-';

function tempFor(target: File): File {
  return new File(Paths.document, `${TEMP_PREFIX}${target.name}.tmp`);
}

let mainWrites = 0; // writes of the main file under way

async function writeWhole(target: File, text: string): Promise<void> {
  const temp = tempFor(target);
  const isMain = target.name === BACKUP_FILENAME;
  if (isMain) mainWrites++;
  try {
    try {
      await temp.write(text);
    } catch (e) {
      try {
        temp.delete();
      } catch {
        // nothing there, or still locked: the next write starts over
      }
      throw e;
    }
    await temp.move(target, { overwrite: true });
  } finally {
    if (isMain) mainWrites--;
  }
}

/** move(overwrite) removes the old file, then moves the new one. Killed exactly
 *  in between, the main file is gone and the complete new one is the temp file:
 *  finish the move. Best effort. */
async function finishInterruptedMove(): Promise<void> {
  if (mainWrites > 0) return; // not interrupted, still going
  try {
    const main = backupFile();
    const temp = tempFor(main);
    if (main.exists || !temp.exists) return;
    if (contentsOf(await readJson(temp)).count > 0) await temp.move(main);
  } catch (e) {
    console.warn('[backup] could not finish an interrupted write', e);
  }
}

/** Half-written copies left by a kill (W6). At launch, before anything writes.
 *  The main file's own temp stays: finishInterruptedMove() may need it. */
export function clearLeftoverTemps(): void {
  try {
    const mine = tempFor(backupFile()).name;
    for (const e of new Directory(Paths.document).list()) {
      if (e instanceof File && e.name.startsWith(TEMP_PREFIX) && e.name !== mine) e.delete();
    }
  } catch (e) {
    console.warn('[backup] could not clear leftover files', e);
  }
}

/** Is there anything in it? (Settings nobody saved are written as two nulls.) */
function holdsSomething(v: unknown): v is Record<string, unknown> {
  return isPlainObject(v) && Object.values(v).some((x) => x != null);
}

/** What the main file holds, for launch recovery: only the parts worth having. */
export async function mainFileParts(): Promise<{
  sessions: Session[];
  balls: Ball[] | null;
  settings: Settings | null;
  reference: Record<string, unknown> | null;
}> {
  await finishInterruptedMove();
  const file = backupFile();
  const p = file.exists ? await readJson(file) : null;
  const o: Record<string, unknown> = isPlainObject(p) ? p : {};
  return {
    sessions: isValidSessionArray(o.sessions) ? o.sessions : [],
    balls: isBallArray(o.balls) && o.balls.length > 0 ? o.balls : null,
    settings: holdsSomething(o.settings) ? (o.settings as Settings) : null,
    reference: holdsSomething(o.reference) ? o.reference : null,
  };
}

function backupsDir(): Directory {
  const dir = new Directory(Paths.document, BACKUPS_DIR);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

/**
 * Keep the newest `keep` files whose name starts with `prefix`. Best effort.
 * `protect` names one file that is never deleted (the kept copy holding the
 * most sessions -- so a run of routine deletes can't push out the one copy
 * that mattered, e.g. the one made before a wrong import).
 */
function prune(dir: Directory, prefix: string, keep: number, protect?: string): void {
  try {
    const files = dir
      .list()
      .filter((e): e is File => e instanceof File && e.name.startsWith(prefix))
      .sort((a, b) => b.name.localeCompare(a.name));
    for (const f of files.slice(keep)) {
      if (f.name === protect) continue;
      try {
        f.delete();
      } catch (e) {
        console.warn('[backup] prune failed for', f.name, e);
      }
    }
  } catch (e) {
    console.warn('[backup] prune skipped', e);
  }
}

async function readJson(file: File): Promise<unknown> {
  try {
    return JSON.parse(await file.text());
  } catch {
    return undefined;
  }
}

// v2.1 P13: what the main file held after our last write, so the next write
// doesn't parse the whole file again just for its ids. Trusted only while the
// file's modification time AND size still match -- the Files app can replace it.
let lastWritten: { mtime: number; size: number; contents: BackupContents } | null = null;

async function mainFileContents(file: File): Promise<BackupContents> {
  if (!file.exists) return { count: 0, ids: [] };
  if (lastWritten && file.lastModified === lastWritten.mtime && file.size === lastWritten.size) {
    return lastWritten.contents;
  }
  return contentsOf(await readJson(file));
}

/** Name of the kept copy with the most sessions (protected from pruning). */
async function largestKept(dir: Directory): Promise<string | undefined> {
  let best: { name: string; n: number } | undefined;
  try {
    for (const e of dir.list()) {
      if (!(e instanceof File) || !e.name.startsWith(KEPT_PREFIX)) continue;
      // v2.1 P14: the count is in the name; only older copies are opened.
      const n = keptCountFromName(e.name) ?? contentsOf(await readJson(e)).count;
      if (!best || n > best.n) best = { name: e.name, n };
    }
  } catch {
    // best effort
  }
  return best?.name;
}

/**
 * A5: before the main file is replaced, keep a copy of it when the new
 * contents would drop a session it holds, and once per day regardless.
 * Returns false when a needed "kept" copy could not be made -- the caller then
 * leaves the old file alone (a stale backup beats a lost one).
 */
async function preserveBeforeOverwrite(
  file: File,
  existing: BackupContents,
  liveIds: Set<string>,
): Promise<boolean> {
  if (!file.exists || existing.count === 0) return true;
  const now = new Date();
  let dir: Directory;
  try {
    dir = backupsDir();
  } catch (e) {
    console.warn('[backup] could not open the Backups folder', e);
    // Only refuse when a kept copy was actually needed.
    return !wouldLoseSession(existing, liveIds);
  }

  if (wouldLoseSession(existing, liveIds)) {
    try {
      await file.copy(new File(dir, keptName(KEPT_PREFIX, timeStamp(now), existing.count)), { overwrite: true });
      prune(dir, KEPT_PREFIX, KEEP_KEPT, await largestKept(dir));
    } catch (e) {
      console.warn('[backup] kept copy failed -- leaving the old backup in place', e);
      return false;
    }
  }

  const daily = new File(dir, `${DAILY_PREFIX}${toISODate(now)}.json`);
  if (!daily.exists) {
    try {
      await file.copy(daily);
      prune(dir, DAILY_PREFIX, KEEP_DAILY);
    } catch (e) {
      console.warn('[backup] daily copy failed', e);
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

// v2.1 P13: one write at a time, and a burst of saves (goal typing, ball
// toggles, Reference fields) becomes one file write about a second later.
// Leaving the app writes a pending one right away -- iOS stops timers there.
const backupJob = createCoalescer(writeBackupNow, 1000);

/** After a save: refresh the backup file soon. Never blocks the caller. */
export function scheduleBackup(): void {
  backupJob.schedule();
}

/** Refresh the backup file now; resolves once a write that saw the latest data is done. */
export function writeBackup(): Promise<void> {
  return backupJob.run();
}

AppState.addEventListener('change', (state) => {
  if (state === 'background' || state === 'inactive') void backupJob.flush();
});

/** How the last finished write went. 'unreadable' (a read was bad) and
 *  'empty' (the phone has no sessions, the file does) = refused on purpose: the
 *  old file stands. */
type Outcome = 'written' | 'unreadable' | 'empty' | 'failed';
let lastOutcome: Outcome = 'failed';

async function writeBackupNow(): Promise<void> {
  lastOutcome = await tryWriteBackup();
}

async function tryWriteBackup(): Promise<Outcome> {
  try {
    await finishInterruptedMove();
    const [sessionsRead, ballsRead, settingsRead, referenceRead] = await Promise.all([
      readSessionsResult(),
      readBallsResult(),
      readSettingsResult(),
      readReferenceResult(),
    ]);

    // S9: writeBackup runs on every cold launch and every write. A read that
    // failed or came back corrupt must never be allowed to reach the file —
    // this is the last-resort copy, and degrading it to sessions:[] is exactly
    // the failure it exists to protect against.
    // F15 (Nov 15): the same for balls, settings and reference. Their display
    // readers return defaults on a bad read, and settings + reference have no
    // shadow key, so this file is their only other copy.
    const bad = [sessionsRead, ballsRead, settingsRead, referenceRead]
      .some(r => r.status === 'error' || r.status === 'invalid');
    if (bad) {
      console.warn('[backup] skipped — a read returned error/invalid', {
        sessions: sessionsRead.status,
        balls: ballsRead.status,
        settings: settingsRead.status,
        reference: referenceRead.status,
      });
      return 'unreadable';
    }

    const file = backupFile();
    const existing = await mainFileContents(file);

    // Read says zero sessions and is trustworthy ('ok'/'missing'), but a
    // populated backup already exists. Keep the populated one: a stale backup
    // beats an empty one, and the only cost is that a deliberate delete-all
    // doesn't propagate to the file.
    if (sessionsRead.value.length === 0 && existing.count > 0) {
      console.warn('[backup] skipped — refusing to overwrite a populated backup with zero sessions');
      return 'empty';
    }

    const liveIds = new Set(sessionsRead.value.map(s => String(s.id)));
    if (!(await preserveBeforeOverwrite(file, existing, liveIds))) return 'failed';

    const payload: BackupPayload = {
      exportedAt: new Date().toISOString(),
      version: 1,
      sessions: sessionsRead.value,
      balls: ballsRead.value,
      settings: settingsRead.value,
      reference: referenceRead.value,
    };
    // V1-1: a key that reads as "never written" while the file still has it: the
    // file's copy is the last one, so carry it over instead of replacing it with
    // nothing. (Launch puts it back on the phone, src/launch.ts.)
    if ([ballsRead, settingsRead, referenceRead].some((r) => r.status === 'missing') && file.exists) {
      const old = await mainFileParts();
      if (ballsRead.status === 'missing' && old.balls) payload.balls = old.balls;
      if (settingsRead.status === 'missing' && old.settings) payload.settings = old.settings;
      if (referenceRead.status === 'missing' && old.reference) payload.reference = old.reference;
    }

    // SDK 58: File.write() is async. Await it so exportBackup() never shares a
    // half-written file and a failed write lands in the catch below.
    // v2.1 P13: compact JSON -- about a quarter of the pretty-printed size.
    // Restore, backup-check and the pickers read either form.
    lastWritten = null; // unknown until the write has landed
    await writeWhole(file, JSON.stringify(payload));
    const mtime = file.lastModified;
    if (typeof mtime === 'number') {
      lastWritten = { mtime, size: file.size, contents: contentsOf(payload) };
    }
    return 'written';
  } catch (e) {
    console.error('[backup] writeBackup failed', e);
    return 'failed';
  }
}

/**
 * Export (Phase 26.0b): refresh mBowl-backup.json from live data, then hand it
 * to the iOS share sheet (Save to Files, AirDrop, Mail…). Gets the backup out
 * of the app sandbox without the Files-app dance.
 *
 * S2 (v2.1 Phase 2): Export is what every risky update is checked against, so it
 * never passes an old or broken file off as today's. A refresh that failed
 * stops here. One that was refused (a saved key can't be read, writeBackup's S9
 * guards) comes back as `old` + `why`: the caller says what that file is and may call
 * again with `shareOld`. Uses expo-sharing, already in the binary.
 */
export type ExportResult = Result & { old?: BackupSummary; why?: 'unreadable' | 'empty' };

export async function exportBackup(shareOld = false): Promise<ExportResult> {
  try {
    const file = backupFile();
    if (!shareOld) {
      await writeBackup();
      const outcome = lastOutcome as Outcome; // set by the run just awaited
      if (outcome === 'failed') {
        return {
          success: false,
          error: 'The phone could not write a new backup (storage may be full), so nothing was shared. Free up some space and try again.',
        };
      }
      if (outcome !== 'written') {
        const found = await inspectBackupFile();
        if ('error' in found) return { success: false, error: 'Some of your saved data could not be read, and there is no earlier backup on this phone. Relaunch mBowl and try again.' };
        return { success: false, old: found.summary, why: outcome };
      }
    }
    if (!file.exists) {
      return { success: false, error: 'No backup file could be created.' };
    }
    if (!(await Sharing.isAvailableAsync())) {
      return { success: false, error: 'Sharing is not available on this device.' };
    }
    await Sharing.shareAsync(file.uri, {
      mimeType: 'application/json',
      UTI: 'public.json',
      dialogTitle: 'Export mBowl backup',
    });
    return { success: true };
  } catch (e) {
    console.error('[backup] exportBackup failed', e);
    return { success: false, error: 'An unexpected error occurred during export.' };
  }
}

// ---------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------

type CheckedPayload = { ok: true; payload: Record<string, unknown> & { sessions: unknown[] } } | { ok: false; error: string };

/**
 * S10: key presence proved nothing — `{ sessions: null }` passed and wrote
 * "null" over live data. Restore is destructive and settings/reference have no
 * shadow key to recover from, so every value is shape-checked before anything
 * is written.
 */
function checkPayload(json: string): CheckedPayload {
  let payload: unknown;
  try {
    payload = JSON.parse(json);
  } catch {
    return { ok: false, error: 'Backup file is corrupted or invalid JSON.' };
  }
  if (!isPlainObject(payload)) {
    return { ok: false, error: 'Backup file is corrupted.' };
  }
  if (!isValidSessionArray(payload.sessions)) {
    return { ok: false, error: 'Backup file has no readable sessions — restore cancelled to protect your current data.' };
  }
  if (!isBallArray(payload.balls)) {
    return { ok: false, error: 'Backup file has an invalid ball roster — restore cancelled.' };
  }
  if (!isPlainObject(payload.settings)) {
    return { ok: false, error: 'Backup file has invalid settings — restore cancelled.' };
  }
  if (!isPlainObject(payload.reference)) {
    return { ok: false, error: 'Backup file has invalid reference data — restore cancelled.' };
  }
  return { ok: true, payload: payload as Record<string, unknown> & { sessions: unknown[] } };
}

/** Counts shown before a restore from file (A7), or why the file won't restore. */
export function summarizeBackup(json: string): { summary: BackupSummary } | { error: string } {
  const checked = checkPayload(json);
  if (!checked.ok) return { error: checked.error };
  const sessions = checked.payload.sessions as { games?: unknown[] }[];
  const games = sessions.reduce((n, s) => n + (Array.isArray(s.games) ? s.games.length : 0), 0);
  const exportedAt = typeof checked.payload.exportedAt === 'string' ? checked.payload.exportedAt : null;
  return { summary: { sessions: sessions.length, games, exportedAt } };
}

/** S3: what the automatic backup file on the phone holds right now, for the
 *  Restore question. Read-only. */
export async function inspectBackupFile(): Promise<{ summary: BackupSummary } | { error: string }> {
  try {
    await finishInterruptedMove();
    const file = backupFile();
    if (!file.exists) return { error: 'There is no automatic backup on this phone yet.' };
    return summarizeBackup(await file.text());
  } catch (e) {
    console.error('[backup] inspectBackupFile failed', e);
    return { error: 'The automatic backup could not be read.' };
  }
}

async function restoreFromJson(json: string): Promise<Result> {
  const checked = checkPayload(json);
  if (!checked.ok) return { success: false, error: checked.error };
  const { payload } = checked;

  // One multiSet batch for every key. NOT guaranteed atomic on iOS — the native
  // module writes pair by pair, so a mid-batch failure (e.g. disk full) can
  // leave some keys written; that is why every shape check runs first.
  // N7: the shadow keys are written too —
  // app/_layout.tsx recovers from them on launch when the primary reads back
  // empty, so a stale shadow (e.g. the 18 seeds on a fresh install) could
  // otherwise "recover" the wrong data right after a restore.
  const sessionsJson = JSON.stringify(payload.sessions);
  const ballsJson = JSON.stringify(payload.balls);
  const pairs: [string, string][] = [
    [KEYS.SESSIONS, sessionsJson],
    [KEYS.SESSIONS_BACKUP, sessionsJson],
    [KEYS.BALLS, ballsJson],
    [KEYS.BALLS_BACKUP, ballsJson],
    [KEYS.SETTINGS, JSON.stringify(payload.settings)],
    [KEYS.REFERENCE, JSON.stringify(payload.reference)],
  ];
  try {
    await AsyncStorage.multiSet(pairs);
    pairs.forEach(([key, text]) => noteStored(key, text));
  } catch (e) {
    pairs.forEach(([key]) => noteStored(key, null)); // some landed, some didn't
    console.error('[backup] restore write failed', e);
    // F13: say what a partial failure means instead of a generic error.
    return {
      success: false,
      error:
        'The phone could not finish writing the backup (storage may be full). Some of your data may be partly restored. Free up space, then restore again from the same file before using the app.',
    };
  }
  return { success: true };
}

/**
 * What is on the phone right now, straight from storage -- not via the main
 * file, which writeBackup() skips when a read is bad (the very case F12 sends
 * Marcus to Restore for). Restore accepts it whenever it holds sessions (A1-6):
 * a key that was never saved is empty, not null, and text the app can't use goes
 * to `unreadable`, where it is kept but never restored as live data. Null when
 * there is nothing on the phone to keep.
 */
async function phoneSnapshot(note: string): Promise<BackupPayload | null> {
  // Through readRaw(), one by one: a read that fails here must be remembered, or
  // the next one says "missing" and a Submit would replace the whole history.
  const raw: Record<string, string | null> = {};
  const failed: string[] = [];
  for (const key of [KEYS.SESSIONS, KEYS.SESSIONS_BACKUP, KEYS.BALLS, KEYS.BALLS_BACKUP, KEYS.SETTINGS, KEYS.REFERENCE]) {
    const r = await readRaw(key);
    raw[key] = r.status === 'ok' ? r.raw : null;
    if (r.status === 'error') failed.push(key);
  }
  if (failed.length === 0 && Object.values(raw).every((v) => v === null)) return null;

  const unreadable: Record<string, string> = {};
  for (const key of failed) unreadable[key] = '(could not be read)';
  /** The parsed value when the app could use it; the raw text is kept otherwise. */
  function take<T>(key: string, isValid: (v: unknown) => v is T): T | null {
    const text = raw[key];
    if (text == null) return null;
    try {
      const v: unknown = JSON.parse(text);
      if (isValid(v)) return v;
    } catch {
      // kept below
    }
    if (text !== '[]') unreadable[key] = text;
    return null;
  }
  const sessions = take(KEYS.SESSIONS, isValidSessionArray);
  const shadow = take(KEYS.SESSIONS_BACKUP, isValidSessionArray);
  const balls = take(KEYS.BALLS, isBallArray);
  const ballsShadow = take(KEYS.BALLS_BACKUP, isBallArray);
  return {
    exportedAt: new Date().toISOString(),
    version: 1,
    note,
    // The primary when it was readable; otherwise the shadow.
    sessions: sessions ?? shadow ?? [],
    sessionsShadow: shadow,
    balls: balls ?? ballsShadow ?? [],
    settings: take(KEYS.SETTINGS, isPlainObject) ?? { seasonStart: null, seasonEnd: null }, // as readSettings()
    reference: take(KEYS.REFERENCE, isPlainObject) ?? {},
    ...(Object.keys(unreadable).length > 0 ? { unreadable } : {}),
  };
}

/**
 * Review fix (Nov 15): before ANY restore, save what's on the phone right now
 * to Backups/mBowl-kept-<stamp>-n<sessions>-before-restore.json. Returns false
 * when the copy couldn't be written; the restore then stops.
 */
async function keepCurrentState(): Promise<boolean> {
  try {
    const payload = await phoneSnapshot('mBowl: phone data saved automatically right before a restore');
    if (!payload) return true;
    const dir = backupsDir();
    const name = keptName(KEPT_PREFIX, timeStamp(new Date()), contentsOf(payload).count, '-before-restore');
    await writeWhole(new File(dir, name), JSON.stringify(payload));
    prune(dir, KEPT_PREFIX, KEEP_KEPT, await largestKept(dir));
    return true;
  } catch (e) {
    console.error('[backup] could not save the current data before restore', e);
    return false;
  }
}

/**
 * V3-1: before a session is edited in History, keep everything as it is now, so
 * a wrong edit can be undone with Restore from file. A delete already had a kept
 * copy; an edit had none (the daily copy can predate the night). At most one per
 * session per day -- the first, which is the one from before the mistakes.
 * Best effort: a failed copy never stops the edit.
 */
export async function keepCopyBeforeEdit(sessionId: number | string): Promise<void> {
  try {
    const dir = backupsDir();
    const id = String(sessionId).replace(/[^\w-]/g, '');
    const now = new Date();
    const today = `${EDIT_PREFIX}${toISODate(now)}`;
    const done = dir
      .list()
      .some((e) => e instanceof File && e.name.startsWith(today) && e.name.endsWith(`-${id}.json`));
    if (done) return;
    const payload = await phoneSnapshot('mBowl: saved automatically right before a session was edited');
    if (!payload) return;
    const name = keptName(EDIT_PREFIX, timeStamp(now), contentsOf(payload).count, `-${id}`);
    await writeWhole(new File(dir, name), JSON.stringify(payload));
    prune(dir, EDIT_PREFIX, KEEP_EDIT);
  } catch (e) {
    console.warn('[backup] no copy was kept before this edit', e);
  }
}

const KEEP_FAILED: Result = {
  success: false,
  error: "Restore cancelled: mBowl couldn't save a copy of what's on the phone first (storage may be full). Nothing was changed.",
};

/** Restore from the in-app file (Documents/mBowl-backup.json). */
export async function restoreBackup(): Promise<Result> {
  try {
    // A save from the last second may still be waiting: let the file catch up
    // first, and keep a write from running in the middle of the restore.
    await backupJob.flush();
    await finishInterruptedMove();
    let json: string;
    try {
      json = await backupFile().text();
    } catch {
      return { success: false, error: 'No backup file found.' };
    }
    if (!checkPayload(json).ok) return restoreFromJson(json); // reports why, writes nothing
    if (!(await keepCurrentState())) return KEEP_FAILED;
    const result = await restoreFromJson(json);
    if (result.success) {
      // The launch backup can start in the middle of a restore made right after
      // opening the app; write again so the file ends up as the restored data.
      await writeBackup();
      notifyDataChanged('restore');
    }
    return result;
  } catch (e) {
    console.error('[backup] restoreBackup failed', e);
    return { success: false, error: 'An unexpected error occurred during restore.' };
  }
}

/**
 * A7: pick a backup .json with the system document picker (iCloud Drive ->
 * mBowl Backups, or a Backups/ copy). Returns its text, or null if cancelled.
 * Reading through the picker replaces "copy a file into the mBowl folder, then
 * Restore", which the launch backup could overwrite before Restore ran (F1 B).
 */
export async function pickBackupFile(): Promise<{ json: string; name: string } | { error: string } | null> {
  try {
    const picked = await DocumentPicker.getDocumentAsync({
      type: ['application/json', 'public.json', 'public.text', 'public.data'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (picked.canceled || !picked.assets?.length) return null;
    const asset = picked.assets[0];
    const json = await new File(asset.uri).text();
    return { json, name: asset.name };
  } catch (e) {
    console.error('[backup] pickBackupFile failed', e);
    return { error: 'That file could not be opened.' };
  }
}

/**
 * A7: restore from a picked file's text (after the user confirmed its counts).
 * The current data is backed up first, so if the picked file lacks sessions
 * the phone has, the pre-restore state lands in Backups/ as a kept copy.
 */
export async function restoreFromPickedJson(json: string): Promise<Result> {
  try {
    if (!checkPayload(json).ok) return restoreFromJson(json); // reports why, writes nothing
    await backupJob.flush(); // no backup write in the middle of the restore
    if (!(await keepCurrentState())) return KEEP_FAILED;
    const result = await restoreFromJson(json);
    if (!result.success) return result;
    await writeBackup(); // main file = the restored data
    notifyDataChanged('restore');
    return result;
  } catch (e) {
    console.error('[backup] restoreFromPickedJson failed', e);
    return { success: false, error: 'An unexpected error occurred during restore.' };
  }
}

/**
 * A6 (F1 scenarios A + C): at a first launch -- seeded flag not set AND the
 * sessions key has never been written -- look for a backup on the phone before
 * seeding: the main file first, then the newest copy in Backups/. If one holds
 * real sessions, restore it (shape-checked, shadows included) and return its
 * session count. Returns 0 when there is nothing to restore (the caller seeds).
 */
export async function restoreForFirstLaunch(): Promise<{ restored: number; failed: boolean }> {
  // Review fix: a readable shadow wins -- the launch shadow recovery restores
  // it (it can be newer than the file, e.g. after a skipped writeBackup).
  try {
    const shadowRaw = await AsyncStorage.getItem(KEYS.SESSIONS_BACKUP);
    if (shadowRaw && isValidSessionArray(JSON.parse(shadowRaw))) return { restored: 0, failed: false, };
  } catch {
    // unreadable shadow: look for a file below
  }
  await finishInterruptedMove();
  const candidates: File[] = [];
  try {
    const main = backupFile();
    if (main.exists) candidates.push(main);
  } catch {
    // fall through to Backups/
  }
  try {
    const dir = new Directory(Paths.document, BACKUPS_DIR);
    if (dir.exists) {
      candidates.push(
        ...dir
          .list()
          .filter((e): e is File => e instanceof File && [KEPT_PREFIX, DAILY_PREFIX, EDIT_PREFIX].some((p) => e.name.startsWith(p)))
          // newest first by modification time; name order breaks ties
          .sort((a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0) || b.name.localeCompare(a.name)),
      );
    }
  } catch (e) {
    console.warn('[backup] Backups folder unreadable at first launch', e);
  }

  for (const file of candidates) {
    let json: string;
    try {
      json = await file.text();
    } catch {
      continue;
    }
    const summary = summarizeBackup(json);
    if ('error' in summary) continue;
    const result = await restoreFromJson(json);
    if (result.success) {
      console.warn('[mBowl] first launch: restored', summary.summary.sessions, 'sessions from', file.name);
      return { restored: summary.summary.sessions, failed: false };
    }
    // Review fix: a restore that failed partway (disk full) must not be
    // followed by seeding over it -- stop, and let the next launch retry.
    console.error('[mBowl] first launch: restore from', file.name, 'failed; not seeding');
    return { restored: 0, failed: true };
  }
  return { restored: 0, failed: false };
}

// ---------------------------------------------------------------------------
// Phase 31B: data health (last backup time) + CSV export
// ---------------------------------------------------------------------------

/** When the on-phone backup file was last written, or null (v2.1 P18: from the
 *  file's own modification time -- it used to parse the whole file for this). */
export async function lastBackupAt(): Promise<string | null> {
  try {
    const file = backupFile();
    if (!file.exists) return null;
    const mtime = file.lastModified;
    return typeof mtime === 'number' && mtime > 0 ? new Date(mtime).toISOString() : null;
  } catch {
    return null;
  }
}

/** Share a CSV of every game (one row per game). Read-only: the file goes to
 *  the cache folder, nothing in AsyncStorage is touched. */
export async function exportCsv(csv: string): Promise<Result> {
  try {
    if (!(await Sharing.isAvailableAsync())) {
      return { success: false, error: 'Sharing is not available on this device.' };
    }
    const file = new File(Paths.cache, `mBowl-games-${toISODate(new Date())}.csv`);
    // A4-4: the byte-order mark is how Excel on Windows knows it's UTF-8 (curly
    // quotes and dashes in notes came out garbled).
    await file.write('\uFEFF' + csv);
    await Sharing.shareAsync(file.uri, {
      mimeType: 'text/csv',
      UTI: 'public.comma-separated-values-text',
      dialogTitle: 'Export mBowl games (CSV)',
    });
    return { success: true };
  } catch (e) {
    console.error('[backup] exportCsv failed', e);
    return { success: false, error: 'An unexpected error occurred during the CSV export.' };
  }
}
