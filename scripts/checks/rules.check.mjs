// Static project-rule checks (Phase 26A.2). Cheap greps that enforce rules
// from CLAUDE.md that are easy to break and hard to spot in review.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, done } from './lib.mjs';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..', '..');
const SOURCE_DIRS = ['app', 'components', 'src'];
const EXT = /\.(ts|tsx|js|jsx)$/;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (EXT.test(name)) out.push(p);
  }
  return out;
}
const files = SOURCE_DIRS.flatMap(d => walk(join(ROOT, d)));
const rel = p => relative(ROOT, p).split('\\').join('/');

for (const file of files) {
  const r = rel(file);
  const src = readFileSync(file, 'utf8');
  const lines = src.split('\n');

  // 1. Storage keys only via KEYS.X — no raw 'mbowl_…' strings outside storage.ts.
  if (r !== 'src/storage.ts') {
    lines.forEach((line, i) => {
      if (/['"`]mbowl_[a-z0-9_]+['"`]/.test(line)) {
        check(false, `raw storage key in ${r}:${i + 1}`, 'use KEYS.X from src/storage.ts');
      }
    });
  }

  // 2. SF Pro only — no custom font loading.
  check(!/useFonts\s*\(|Font\.loadAsync|@expo-google-fonts/.test(src), `no custom fonts in ${r}`);

  // 3. Dark mode only — no light-mode branches.
  check(!/useColorScheme\s*\(\s*\)\s*===?\s*['"]light['"]/.test(src), `no light-mode branch in ${r}`);

  // 3b. Haptics only through src/haptics.ts (v2.1 P7).
  if (r !== 'src/haptics.ts') check(!/from 'expo-haptics'/.test(src), `haptics go through src/haptics.ts in ${r}`);

  // 3c. Every RN Modal follows the rotation (S20).
  for (const m of src.matchAll(/<Modal\b[\s\S]*?>\n/g)) {
    check(m[0].includes("supportedOrientations={['portrait', 'landscape']}"), `a Modal in ${r} sets supportedOrientations`);
  }

  // 3d. A ScrollView that sets one keyboard prop sets all three.
  for (const m of src.matchAll(/<ScrollView\b[\s\S]*?>\n/g)) {
    const has = ['keyboardShouldPersistTaps="handled"', 'automaticallyAdjustKeyboardInsets', 'keyboardDismissMode="interactive"'].filter((p) => m[0].includes(p));
    check(has.length === 0 || has.length === 3, `a ScrollView in ${r} has all three keyboard props`, `only ${has.join(', ')}`);
  }

  // 3e. Saved data is read through src/storage.ts, which remembers a failed read
  // (iOS answers "missing" after one). Shadows and hand-off keys are fine.
  if (r !== 'src/storage.ts') check(!/AsyncStorage\.(multiGet|getItem\(KEYS\.(SESSIONS|BALLS|SETTINGS|REFERENCE|DRAFT)\))/.test(src), `saved data is read through storage.ts in ${r}`);

  // 4. AsyncStorage is the only storage.
  check(!/expo-sqlite|react-native-mmkv|realm/.test(src), `AsyncStorage only in ${r}`);
}

// 5. Exactly four tabs. A tab is a screen file in app/(tabs)/ or, since the
// native-tabs switch (27.4), a folder holding the tab's own stack + index.tsx.
const TABS_DIR = join(ROOT, 'app', '(tabs)');
const tabs = readdirSync(TABS_DIR).filter(n =>
  statSync(join(TABS_DIR, n)).isDirectory()
    ? readdirSync(join(TABS_DIR, n)).includes('index.tsx')
    : /\.tsx$/.test(n) && n !== '_layout.tsx'
);
check(tabs.length === 4, 'exactly 4 tab screens', `found ${tabs.join(', ')}`);

// 6. Bundle id never changes.
const appJson = JSON.parse(readFileSync(join(ROOT, 'app.json'), 'utf8'));
check(appJson.expo?.ios?.bundleIdentifier === 'com.marcus.mbowl', 'bundle id is com.marcus.mbowl');

// 7. The real backup never gets committed (gitignore still covers it).
const gi = readFileSync(join(ROOT, '.gitignore'), 'utf8');
check(gi.includes('mBowl-backup.json') && gi.includes('docs/phase24-data.json'), 'real-data files are gitignored');
// ...and nothing that looks like an export is tracked, whatever it is called
// (A8-8). Outside a git checkout there is nothing to ask.
const REAL_DATA = /(^|\/)(Backups\/|mBowl-[^/]*\.(json|csv)$|phase24-data\.json$)/i;
const ls = spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' });
if (ls.status === 0) {
  const tracked = ls.stdout.split('\n').filter(p => REAL_DATA.test(p));
  check(tracked.length === 0, 'no real-data file is committed', tracked.join(', '));
}
for (const name of ['mBowl-backup (1).json', 'mBowl-kept-2026-12-24-210900-n50.json', 'mBowl-games-2026-12-24.csv', 'Backups/x.json', 'docs/phase24-data.json']) {
  check(REAL_DATA.test(name), `the real-data rule covers ${name}`);
}

done('rules');
