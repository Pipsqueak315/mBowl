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
eq([r.ids, r.recovered], [[7, 8], true], 'a readable shadow wins over the file');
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


// A1-2: sessions that can't be read are recovered from the shadow, not left empty
disk.failReads.add(K.SESSIONS);
r = await launch({ ...seeded, [K.SESSIONS]: list(1, 2), [K.SESSIONS_BACKUP]: list(1, 2) });
eq([r.ids, r.recovered], [[1, 2], true], 'a sessions read that fails: recovered from the shadow');
disk.failReads.add(K.SESSIONS); disk.failReads.add(K.SESSIONS_BACKUP);
r = await launch({ ...seeded, [K.SESSIONS]: list(1, 2), [K.SESSIONS_BACKUP]: list(1, 2) });
eq([r.ids, r.recovered], [[1, 2], false], 'neither can be read (locked phone): nothing is written');

done('launch');
