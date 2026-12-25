// v2.1 Batch 2 (P13-P20): saved-data plumbing. Runs the REAL src/storage.ts and
// src/backup.ts against an in-memory AsyncStorage + file system (stubs/).
import { check, eq, done } from './lib.mjs';
import { store, control as disk } from './stubs/async-storage.mjs';
import { files, control as fs } from './stubs/file-system.mjs';
import { appStateListeners } from './stubs/react-native.mjs';
import * as S from '../../src/storage.ts';
import * as B from '../../src/backup.ts';
import { createCoalescer } from '../../src/coalesce.ts';
import { keptCountFromName, keptName } from '../../src/backupNames.ts';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = console.warn;
console.warn = () => {};
const quietError = console.error;
console.error = () => {};

const session = (id, date = '2026-11-21') => ({
  id, type: 'league', date, week: 1, opponent: null, name: null, format: null, pattern: null,
  madeCut: null, placement: null, notes: null, games: [{ game: 1, score: 190, ball: null, frames: null, notes: null }],
});
const MAIN = '/doc/mBowl-backup.json';
const main = () => JSON.parse(files.get(MAIN).text);
const kept = () => [...files.keys()].filter((p) => p.includes('mBowl-kept-')).map((p) => p.split('/').pop());

// --- P15 parse cache ---
const missing1 = await S.readSessionsResult();
eq(missing1.status, 'missing', 'unwritten key reads as missing');
check((await S.readSessions()) === missing1.value, 'missing: one shared fallback');
await S.writeSessions([session(1), session(2)]);
const a = await S.readSessions();
check(a === (await S.readSessions()), 'unchanged data returns the same object');
await S.writeSessions([session(1), session(2), session(3)]);
const b = await S.readSessions();
check(a !== b && b.length === 3, 'a write is seen by the next read');
store.set(S.KEYS.SESSIONS, JSON.stringify([session(9)])); // like a Restore's multiSet
eq((await S.readSessions()).map((s) => s.id), [9], 'a write that bypasses storage.ts is still seen');
store.set(S.KEYS.SESSIONS, '{broken');
eq((await S.readSessionsResult()).status, 'invalid', 'corrupt data is invalid even with a cached copy');
store.set(S.KEYS.SESSIONS, JSON.stringify([null]));
eq((await S.readSessionsResult()).status, 'invalid', 'bad shape is invalid');

// --- P19 primary + shadow ---
check(await S.writeSessions([session(1), session(2)]), 'write reports success');
eq(store.get(S.KEYS.SESSIONS), store.get(S.KEYS.SESSIONS_BACKUP), 'shadow equals primary');
disk.failWrites.add(S.KEYS.SESSIONS);
eq(await S.writeSessions([]), false, 'failed primary reports false');
eq(JSON.parse(store.get(S.KEYS.SESSIONS_BACKUP)).length, 2, 'failed primary leaves the shadow alone');
disk.failWrites.clear();
disk.failWrites.add(S.KEYS.SESSIONS_BACKUP);
eq(await S.writeSessions([session(1), session(2)]), true, 'failed shadow still counts as saved');
disk.failWrites.clear();
await S.writeSessions([session(1), session(2)]);
await S.writeBalls([{ id: 'x', name: 'X', short: 'X', strength: 1, active: true }]);
await S.writeSettings({ targetAverage: 190 });
await S.writeReference({ speedNotes: 'n' });

// --- P20 game in progress stays in order ---
const fip = (n) => ({
  source: 'log', gameIndex: 0, gameId: 'g', updatedAt: String(n),
  frames: Array.from({ length: 10 }, () => ({ throws: [] })),
});
disk.readDelay = 10; // a slow read inside clear
void S.writeFramesInProgress(fip(1));
void S.clearFramesInProgress('g');
void S.writeFramesInProgress(fip(2));
eq((await S.readFramesInProgress())?.updatedAt, '2', 'a clear cannot remove a later write');
await S.clearFramesInProgress('other');
check((await S.readFramesInProgress()) !== null, "clear with another game's id leaves it");
await S.clearFramesInProgress('g');
eq(await S.readFramesInProgress(), null, 'clear removes its own game');
disk.readDelay = 0;

// --- P13 backup file ---
await B.writeBackup();
eq(main().sessions.length, 2, 'backup holds the live sessions');
check(!files.get(MAIN).text.includes('\n'), 'backup is compact JSON');
fs.writes.length = 0;
for (let i = 0; i < 20; i++) B.scheduleBackup();
await wait(1100);
eq(fs.writes.filter((n) => n === 'mBowl-backup.json').length, 1, '20 quick saves = one file write');
fs.reads.length = 0;
await B.writeBackup();
eq(fs.reads.length, 0, 'the next write does not re-read the old file');

// background flush
await S.writeSettings({ targetAverage: 200 });
B.scheduleBackup();
appStateListeners.forEach((l) => l('background'));
await wait(30);
eq(main().settings.targetAverage, 200, 'leaving the app writes the waiting backup');

// a run asked for while one is in flight must include the newer data
const first = B.writeBackup();
await S.writeSettings({ targetAverage: 210 });
await B.writeBackup();
await first;
eq(main().settings.targetAverage, 210, 'writeBackup() resolves only after its own data is in');

// a delete keeps the old file first
await S.writeSessions([session(1)]);
await B.writeBackup();
eq(kept().length, 1, 'dropping a session keeps the old file');
eq(keptCountFromName(kept()[0]), 2, 'the kept name carries its session count');

// the Files app swapped the main file for one with more sessions
files.set(MAIN, { text: JSON.stringify({ sessions: [1, 2, 3, 4, 5].map((i) => session(i)) }), mtime: 5 });
await wait(1100); // kept names have one-second stamps
await B.writeBackup();
check(kept().some((n) => keptCountFromName(n) === 5), 'a swapped-in file is noticed and kept before the overwrite');

// a kept copy that can't be made leaves the old file alone
files.set(MAIN, { text: JSON.stringify({ sessions: [7, 8].map((i) => session(i)) }), mtime: 6 });
fs.failCopy = true;
await B.writeBackup();
eq(main().sessions.length, 2, 'no kept copy = no overwrite');
fs.failCopy = false;

// guards
await B.writeBackup();
store.set(S.KEYS.SETTINGS, '{broken');
const before = files.get(MAIN).text;
await B.writeBackup();
check(files.get(MAIN).text === before, 'a bad read never reaches the file');
await S.writeSettings({ targetAverage: 190 });
await S.writeSessions([]);
await B.writeBackup();
check(main().sessions.length > 0, 'zero sessions never replaces a populated backup');

// --- P14 pruning ---
for (const [p] of files) if (p.includes('kept')) files.delete(p);
files.set('/doc/Backups/mBowl-kept-2020-01-01-000000.json', { text: JSON.stringify({ sessions: Array.from({ length: 99 }, (_, i) => session(i)) }), mtime: 1 });
for (let i = 10; i < 25; i++) files.set(`/doc/Backups/${keptName('mBowl-kept-', `2026-01-${i}-000000`, 3)}`, { text: '{"sessions":[]}', mtime: i });
await S.writeSessions([session(500)]);
fs.reads.length = 0;
await B.writeBackup();
check(files.has('/doc/Backups/mBowl-kept-2020-01-01-000000.json'), 'the largest kept copy survives (old name, no count)');
eq(kept().length, 11, 'newest 10 + the protected one');
eq(fs.reads.filter((n) => n.includes('-n')).length, 0, 'new-style kept copies are never opened');

// --- Restore ---
await S.writeSessions([session(1), session(2), session(3)]);
await B.writeBackup();
const pretty = JSON.stringify({ exportedAt: 'x', version: 1, sessions: [session(40), session(41)], balls: [], settings: {}, reference: {} }, null, 2);
B.scheduleBackup(); // one waiting while the restore runs
eq((await B.restoreFromPickedJson(pretty)).success, true, 'an old pretty-printed export still restores');
eq((await S.readSessions()).map((s) => s.id), [40, 41], 'restored sessions are live');
eq(main().sessions.length, 2, 'main file = restored data');
check(kept().some((n) => n.endsWith('-n3-before-restore.json')), 'phone data kept before the restore');
await wait(1100);
eq((await S.readSessions()).length, 2, 'nothing undoes the restore afterwards');
eq((await B.restoreBackup()).success, true, 'restore from the in-app file works');
// a launch backup that starts mid-restore must not leave old data in the file
files.set(MAIN, { text: JSON.stringify({ version: 1, sessions: [session(60)], balls: [], settings: {}, reference: {} }), mtime: 77 });
const restoring = B.restoreBackup();
void B.writeBackup();
eq((await restoring).success, true, 'restore with a backup racing it succeeds');
eq(main().sessions.map((s) => s.id), (await S.readSessions()).map((s) => s.id), 'file and phone agree afterwards');
eq((await B.restoreFromPickedJson(pretty)).success, true, 'restore again');
eq((await B.restoreFromPickedJson('{"sessions":null}')).success, false, 'a bad file is refused');
eq((await S.readSessions()).length, 2, 'a refused file changes nothing');
check(!Number.isNaN(Date.parse(await B.lastBackupAt())), 'last backup time comes from the file');

// first launch over surviving files
store.clear();
eq((await B.restoreForFirstLaunch()).restored, 2, 'first launch restores from the file');

// S19: first launch, the other cases
const asFile = (ids) => ({ text: JSON.stringify({ version: 1, sessions: ids.map((i) => session(i)), balls: [], settings: {}, reference: {} }) });
const phone = async () => (await S.readSessionsResult()).value.map((x) => x.id);
store.clear(); files.clear();
eq(await B.restoreForFirstLaunch(), { restored: 0, failed: false }, 'first launch with no file at all: the caller seeds');
files.set('/doc/Backups/mBowl-kept-2026-01-01-000000-n1.json', { ...asFile([71]), mtime: 10 });
files.set('/doc/Backups/mBowl-daily-2026-01-02-000000-n2.json', { ...asFile([72, 73]), mtime: 20 });
eq((await B.restoreForFirstLaunch()).restored, 2, 'no main file: the newest copy in Backups/ wins');
eq(await phone(), [72, 73], 'its sessions are on the phone');
eq(JSON.parse(store.get(S.KEYS.SESSIONS_BACKUP)).length, 2, 'the shadow is written too');
store.clear();
files.set(MAIN, { text: '{cut off', mtime: 99 });
eq((await B.restoreForFirstLaunch()).restored, 2, 'a broken main file is skipped, not trusted');
store.clear();
files.set(MAIN, { ...asFile([]), mtime: 99 });
eq((await B.restoreForFirstLaunch()).restored, 2, 'a main file with no sessions is skipped');
store.clear();
store.set(S.KEYS.SESSIONS_BACKUP, JSON.stringify([session(80)]));
eq(await B.restoreForFirstLaunch(), { restored: 0, failed: false }, 'a good shadow is left for launch recovery');

// S19: after a failed write, what the app reads must be what is on disk
store.clear();
await S.writeSessions([session(1)]);
const onDisk = await S.readSessions();
store.set(S.KEYS.SESSIONS, JSON.stringify([session(1), session(2)])); // AsyncStorage 2.2.0 caches the value whose file write failed
eq((await phone()).length, 2, 'the unsaved value is what a read sees');
await S.revertSessionsCache(onDisk);
eq(await phone(), [1], 'revertSessionsCache puts the saved sessions back');
eq(JSON.parse(store.get(S.KEYS.SESSIONS)).length, 1, 'and nothing else was written');

// --- coalescer ---
let runs = 0;
const c = createCoalescer(async () => { runs++; await wait(10); throw new Error('x'); }, 20);
await c.flush();
eq(runs, 0, 'flush with nothing waiting does nothing');
await Promise.all([c.run(), c.run(), c.run()]);
eq(runs, 2, 'three at once = the running one plus one more');
await c.run();
eq(runs, 3, 'a job that throws does not block the next');

console.warn = quiet;
console.error = quietError;
done('plumbing');
