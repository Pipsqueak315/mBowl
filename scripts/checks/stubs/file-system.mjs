// In-memory expo-file-system (only what src/backup.ts uses).
export const files = new Map(); // path -> { text, mtime }
export const dirs = new Set(['/doc', '/cache']);
export const control = { reads: [], writes: [], failCopy: false };
let clock = Date.UTC(2026, 11, 1);
const join = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.path)).join('/');
export class File {
  constructor(...parts) { this.path = join(parts); }
  get uri() { return `file://${this.path}`; }
  get name() { return this.path.split('/').pop(); }
  get exists() { return files.has(this.path); }
  get size() { return files.get(this.path)?.text.length ?? 0; }
  get lastModified() { return files.get(this.path)?.mtime ?? null; }
  async text() {
    if (!this.exists) throw new Error('missing');
    control.reads.push(this.name);
    return files.get(this.path).text;
  }
  async write(text) {
    await new Promise((r) => setTimeout(r, 5));
    control.writes.push(this.name);
    files.set(this.path, { text, mtime: (clock += 1000) });
  }
  async copy(dest) {
    if (control.failCopy) throw new Error('disk full');
    files.set(dest.path, { text: files.get(this.path).text, mtime: (clock += 1000) });
  }
  delete() { files.delete(this.path); }
}
export class Directory {
  constructor(...parts) { this.path = join(parts); }
  get exists() { return dirs.has(this.path); }
  create() { dirs.add(this.path); }
  list() {
    return [...files.keys()].filter((p) => p.startsWith(`${this.path}/`)).map((p) => new File(p));
  }
}
export const Paths = { document: '/doc', cache: '/cache' };
