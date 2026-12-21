// In-memory AsyncStorage for the checks. `control` lets a check fail writes,
// slow reads down and look at the raw contents.
export const store = new Map();
export const control = { failWrites: new Set(), readDelay: 0, log: [] };
const tick = (ms) => new Promise((r) => setTimeout(r, ms));
export default {
  async getItem(k) {
    await tick(control.readDelay);
    control.log.push(`get ${k}`);
    return store.has(k) ? store.get(k) : null;
  },
  async setItem(k, v) {
    await tick(0);
    if (control.failWrites.has(k)) throw new Error('disk full');
    control.log.push(`set ${k}`);
    store.set(k, v);
  },
  async removeItem(k) {
    await tick(0);
    control.log.push(`remove ${k}`);
    store.delete(k);
  },
  async multiSet(pairs) { for (const [k, v] of pairs) store.set(k, v); },
  async multiGet(keys) { return keys.map((k) => [k, store.has(k) ? store.get(k) : null]); },
};
