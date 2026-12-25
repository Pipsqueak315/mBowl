// In-memory AsyncStorage for the checks. `control` lets a check fail writes,
// slow reads down and look at the raw contents.
export const store = new Map();
// failReads: a read of that key throws. Like the real library (2.2.0, iOS), a
// failed read also drops the key from memory, so the next read says "missing"
// although the data is still on disk (A1-2).
export const control = { failWrites: new Set(), failReads: new Set(), dropped: new Set(), readDelay: 0, log: [] };
const tick = (ms) => new Promise((r) => setTimeout(r, ms));
export default {
  async getItem(k) {
    await tick(control.readDelay);
    control.log.push(`get ${k}`);
    if (control.failReads.delete(k)) {
      control.dropped.add(k);
      throw new Error('read failed');
    }
    if (control.dropped.has(k)) return null;
    return store.has(k) ? store.get(k) : null;
  },
  async setItem(k, v) {
    await tick(0);
    if (control.failWrites.has(k)) throw new Error('disk full');
    control.log.push(`set ${k}`);
    control.dropped.delete(k);
    store.set(k, v);
  },
  async removeItem(k) {
    await tick(0);
    control.log.push(`remove ${k}`);
    store.delete(k);
  },
  async multiSet(pairs) {
    // Pair by pair, carries on after a failure, then rejects (like iOS).
    let failed = false;
    for (const [k, v] of pairs) {
      if (control.failWrites.has(k)) failed = true;
      else {
        store.set(k, v);
        control.dropped.delete(k);
      }
    }
    if (failed) throw new Error('disk full');
  },
  async multiGet(keys) { return keys.map((k) => [k, store.has(k) ? store.get(k) : null]); },
};
