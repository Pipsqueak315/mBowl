// In-memory expo-file-system (only what src/backup.ts uses).
export const files = new Map(); // path -> { text, mtime }
export const dirs = new Set(['/doc', '/cache']);
export const control = { reads: [], writes: [], failCopy: false, failWrite: false, failMove: false };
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
    if (control.failWrite) {
      // Like the real one: the file is emptied first, then the disk is full.
      files.set(this.path, { text: text.slice(0, 40), mtime: (clock += 1000) });
      throw new Error('disk full');
    }
    files.set(this.path, { text, mtime: (clock += 1000) });
  }
  async copy(dest) {
    if (control.failCopy) throw new Error('disk full');
    files.set(dest.path, { text: files.get(this.path).text, mtime: (clock += 1000) });
  }
  async move(dest, options = {}) {
    if (!this.exists) throw new Error('missing');
    if (files.has(dest.path)) {
      if (!options.overwrite) throw new Error('already exists');
      files.delete(dest.path);
    }
    if (control.failMove) throw new Error('killed in the middle');
    control.writes.push(dest.name);
    files.set(dest.path, { text: files.get(this.path).text, mtime: files.get(this.path).mtime });
    files.delete(this.path);
    this.path = dest.path;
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
