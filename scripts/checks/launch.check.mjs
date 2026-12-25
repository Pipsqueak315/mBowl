// v2.1 A10-8: what happens to the saved data at launch (real src/launch.ts on
// the in-memory phone). The rule under every case: never write over data that
// could not be read.
import { check, eq, done } from './lib.mjs';
import { store, control as disk } from './stubs/async-storage.mjs';
import { files } from './stubs/file-system.mjs';
import { alerts } from './stubs/react-native.mjs';
import * as S from '../../src/storage.ts';
import { initStorage } from '../../src/launch.ts';
import { SEED_SESSIONS } from '../../src/seeds.js';

console.warn = () => {};
console.error = () => {};

const K = S.KEYS;
const session = (id) => ({ id, type: 'league', date: '2026-11-21', week: 1, opponent: null, name: null, format: null, pattern: null, madeCut: null, placement: null, notes: null, games: [] });
const list = (...ids) => JSON.stringify(ids.map(session));
const ball = (id) => ({ id, name: id, short: id, strength: 1, active: true });
const backup = (...ids) => ({ text: JSON.stringify({ version: 1, sessions: ids.map(session), balls: [ball('b')], settings: { targetAverage: 190 }, reference: { speedNotes: 'n' } }), mtime: 5 });
const MAIN = '/doc/mBowl-backup.json';

async function launch(keys = {}, onDisk = {}) {
  store.clear(); files.clear(); alerts.length = 0;
  disk.dropped.clear();
  for (const [k, v] of Object.entries(keys)) store.set(k, v);
  for (const [p, f] of Object.entries(onDisk)) files.set(p, f);
  const result = await initStorage();
  const raw = store.get(K.SESSIONS);
  let ids = null;
  try { ids = raw == null ? null : JSON.parse(raw).map((s) => s.id); } catch { ids = 'broken'; }
  return { ...result, ids, flag: store.get(K.SEEDED_FLAG) ?? null };
}

// --- First launch ---
let r = await launch();
eq([r.ids.length, r.flag, r.skipBackup, r.recovered], [SEED_SESSIONS.length, 'true', false, false], 'nothing anywhere: the seeds');
r = await launch({}, { [MAIN]: backup(1, 2, 3) });
eq([r.ids, r.flag, r.recovered], [[1, 2, 3], 'true', true], 'a backup file on the phone wins over the seeds');
eq([alerts[0]?.title, JSON.parse(store.get(K.SETTINGS)).targetAverage], ['Data restored', 190], 'it says so, and settings come back too');
r = await launch({ [K.SESSIONS_BACKUP]: list(7, 8) }, { [MAIN]: backup(1) });
eq([r.ids, r.recovered], [[7, 8, 1], true], 'a readable shadow wins over the file, and no night is dropped');
r = await launch({ [K.SESSIONS]: '[]' }, { [MAIN]: backup(1, 2) });
eq(r.ids, [], 'an emptied phone is not re-seeded');
r = await launch({ [K.SESSIONS]: '{broken' });
eq([r.ids, r.flag], ['broken', 'true'], 'unreadable sessions are left alone');
r = await launch({ [K.SESSIONS]: '{broken', [K.SESSIONS_BACKUP]: list(4) });
eq(r.ids, [4], 'unreadable sessions with a good shadow: recovered');

// A restore that fails partway (disk full)
disk.failWrites.add(K.BALLS);
r = await launch({}, { [MAIN]: backup(1, 2) });
disk.failWrites.clear();
eq([r.flag, r.skipBackup, alerts[0]?.title], [null, true, "Couldn't finish restoring"], 'a half-finished restore: no flag, no backup write, an alert');
check(!(r.ids ?? []).includes(SEED_SESSIONS[0].id), 'and never the seeds over it');

// A read that throws
disk.failReads.add(K.SESSIONS);
r = await launch({ [K.SESSIONS]: list(1, 2) });
eq([r.ids, r.flag], [[1, 2], null], 'a failed read on a first launch: nothing written, tried again next time');

// --- Every later launch ---
const seeded = { [K.SEEDED_FLAG]: 'true', [K.BALLS]: JSON.stringify([ball('a')]) };
r = await launch({ ...seeded, [K.SESSIONS]: list(1, 2), [K.SESSIONS_BACKUP]: list(1) });
eq([r.ids, r.recovered], [[1, 2], false], 'an ordinary launch changes nothing');
r = await launch({ ...seeded, [K.SESSIONS_BACKUP]: list(1, 2) });
eq([r.ids, r.recovered], [[1, 2], true], 'sessions gone: recovered from the shadow');
r = await launch({ ...seeded, [K.SESSIONS]: '[]', [K.SESSIONS_BACKUP]: list(1, 2) });
eq(r.ids, [1, 2], 'sessions empty with a full shadow: recovered');
r = await launch({ ...seeded, [K.SESSIONS]: list(1), [K.BALLS]: '[]', [K.BALLS_BACKUP]: JSON.stringify([ball('x')]) });
eq([JSON.parse(store.get(K.BALLS))[0].id, r.recovered], ['x', true], 'balls recover the same way');
r = await launch({ ...seeded });
eq(r.ids, null, 'nothing left at all: no seeds a second time');
r = await launch({ ...seeded }, { [MAIN]: backup(3, 1, 2) });
eq([r.ids, alerts[0]?.title], [[3, 1, 2], 'Sessions recovered'], 'sessions and shadow both gone: back from the file');
r = await launch({ ...seeded, [K.SESSIONS_BACKUP]: list(1, 2) }, { [MAIN]: backup(3, 1, 2) });
eq(r.ids, [1, 2, 3], 'sessions gone, shadow one night behind: every night is back');
r = await launch({ ...seeded, [K.SESSIONS]: '[]', [K.SESSIONS_BACKUP]: '[]' }, { [MAIN]: backup(1) });
eq([r.ids, alerts.length], [[], 0], 'all sessions deleted on purpose: they stay deleted');
r = await launch({ ...seeded, [K.SESSIONS]: list(1) }, { [MAIN]: backup(1), '/doc/mBowl-writing-mBowl-edit-x.json.tmp': { text: '{', mtime: 1 } });
eq([alerts.length, [...files.keys()].filter((p) => p.endsWith('.tmp'))], [0, []], 'an ordinary launch: no alert, and a half-written copy is cleared');


// A1-2: sessions that can't be read are recovered from the shadow, not left empty
disk.failReads.add(K.SESSIONS);
r = await launch({ ...seeded, [K.SESSIONS]: list(1, 2), [K.SESSIONS_BACKUP]: list(1, 2) });
eq([r.ids, r.recovered], [[1, 2], true], 'a sessions read that fails: recovered from the shadow');
eq(alerts[0]?.title, 'Sessions recovered', 'and it says so');
disk.failReads.add(K.SESSIONS);
r = await launch({ ...seeded, [K.SESSIONS]: list(3, 1, 2), [K.SESSIONS_BACKUP]: list(1, 2) }, { [MAIN]: backup(3, 1, 2) });
eq(r.ids, [1, 2, 3], 'a night the shadow missed comes back from the file');
disk.failReads.add(K.SESSIONS); disk.failReads.add(K.SESSIONS_BACKUP);
r = await launch({ ...seeded, [K.SESSIONS]: list(1, 2), [K.SESSIONS_BACKUP]: list(1, 2) });
eq([r.ids, r.recovered], [[1, 2], false], 'neither can be read (locked phone): nothing is written');

// W1: settings / reference / balls gone from the phone, still in the file
const alive = { [K.SEEDED_FLAG]: 'true', [K.SESSIONS]: list(1), [K.SESSIONS_BACKUP]: list(1) };
r = await launch(alive, { [MAIN]: backup(1) });
eq([JSON.parse(store.get(K.SETTINGS)).targetAverage, JSON.parse(store.get(K.REFERENCE)).speedNotes, JSON.parse(store.get(K.BALLS))[0].id, r.recovered], [190, 'n', 'b', true], 'put back from the backup file');
r = await launch({ ...alive, [K.SETTINGS]: '{"targetAverage":200}', [K.REFERENCE]: '{broken' }, { [MAIN]: backup(1) });
eq([JSON.parse(store.get(K.SETTINGS)).targetAverage, store.get(K.REFERENCE)], [200, '{broken'], 'never over settings that are there, or text that is broken');
disk.failReads.add(K.SETTINGS);
r = await launch({ ...alive, [K.SETTINGS]: '{"targetAverage":200}' }, { [MAIN]: backup(1) });
eq(store.get(K.SETTINGS), '{"targetAverage":200}', 'never after a failed read');
r = await launch(alive, { [MAIN]: { text: JSON.stringify({ sessions: [session(1)], balls: [], settings: { seasonStart: null, seasonEnd: null }, reference: {} }), mtime: 5 } });
eq([store.has(K.SETTINGS), r.recovered], [false, false], 'nothing worth having in the file: nothing written');

// Recovery that can't finish must not leave "missing" behind for a Submit
disk.failWrites.add(K.SESSIONS);
r = await launch({ ...seeded, [K.SESSIONS_BACKUP]: list(1, 2) }, { [MAIN]: backup(1, 2) });
disk.failWrites.clear();
eq([r.recovered, (await S.readSessionsResult()).status], [false, 'error'], 'disk full during recovery: sessions count as unreadable, not as none');
disk.failReads.add(K.SESSIONS_BACKUP);
r = await launch({ ...seeded, [K.SESSIONS_BACKUP]: list(4, 3) }, { [MAIN]: backup(3) });
eq([r.ids, JSON.parse(store.get(K.SESSIONS_BACKUP)).length, (await S.readSessionsResult()).status], [null, 2, 'error'], 'a shadow that fails to read is never written over by an older file');

done('launch');
