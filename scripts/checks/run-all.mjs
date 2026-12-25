// `npm run check` — one command that checks everything (Phase 26A.2).
//
//   1. TypeScript (npx tsc --noEmit)
//   2. leaves   — split detection + Makeable rule (real src/leaveUtils.js)
//   3. seasons  — gapless seasons + shared filter (real src/seasons.ts, sessionFilter.ts)
//   4. goals    — Path to goal + Spare leak (real src/goalPath.ts, spareLeak.ts)
//   4b. insights — 190 recipe, Leave -> fix, Tilt cost (real src/recipe.ts, leaveFixes.ts, tiltCost.ts)
//   4c. reference — Reference v2 content + the one-time v1 -> v2 upgrade (real src/referenceUpgrade.ts)
//   4d. plumbing — storage cache, backup file, kept copies, restore (real src/storage.ts, backup.ts on an in-memory phone)
//   4d2. launch  — seeding, first-launch restore, shadow recovery (real src/launch.ts)
//   4d3. session — what Submit and Edit save, the draft rules (real src/sessionBuild.ts, draft.ts)
//   4e. scoring — the scorer (real src/scoring.ts)
//   4f. stats   — Stats math + the 10-frame rule (real src/stats.ts, frames.ts)
//   4g. dates   — local days and week numbers (real src/dates.ts)
//   4h. bands   — score and percentage colors (real src/bands.ts)
//   5. rules    — CLAUDE.md rules that a grep can enforce
//   5b. native  — native packages still match the build on the phone (S5)
//   6. stats    — Phase 24 harness on the 18 seeds (real src/stats.ts)
//
// Exit code 0 = everything passed. CI (ci.yml) and the /ship skill run this.
// Flags: --skip-tsc (when a hook already ran it).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const skipTsc = process.argv.includes('--skip-tsc');
const NODE_FLAGS = ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--disable-warning=ExperimentalWarning'];

const steps = [];
if (!skipTsc) {
  const tsc = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  steps.push({
    name: 'typescript',
    cmd: process.execPath,
    args: existsSync(tsc) ? [tsc, '--noEmit', '-p', ROOT] : null,
  });
}
for (const name of ['leaves', 'seasons', 'goals', 'insights', 'reference', 'extras', 'plumbing', 'launch', 'session', 'scoring', 'stats', 'dates', 'bands', 'rules', 'native']) {
  steps.push({
    name,
    cmd: process.execPath,
    args: [...NODE_FLAGS, '--import', './scripts/checks/register.mjs', `scripts/checks/${name}.check.mjs`],
  });
}
steps.push({
  name: 'stats (seeds)',
  cmd: process.execPath,
  args: [...NODE_FLAGS, '--import', './scripts/checks/register.mjs', 'scripts/phase24-verify.mjs', '--expect', '18,0,0', '--seeds'],
});

let failed = 0;
for (const step of steps) {
  console.log(`\n▶ ${step.name}`);
  if (!step.args) {
    console.log('  ✗ node_modules/typescript missing — run npm ci first');
    failed++;
    continue;
  }
  const res = spawnSync(step.cmd, step.args, { cwd: ROOT, stdio: 'inherit' });
  if (res.status !== 0) {
    failed++;
    console.log(`  ✗ ${step.name} FAILED (exit ${res.status})`);
  } else if (step.name === 'typescript') {
    console.log('  ✓ typescript: clean');
  }
}

console.log(`\n${failed === 0 ? '✅ ALL CHECKS PASSED' : `❌ ${failed} CHECK(S) FAILED`}`);
process.exitCode = failed === 0 ? 0 : 1;
