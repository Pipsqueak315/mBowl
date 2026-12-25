// S5 (v2.1): what the installed app was BUILT with. An over-the-air update only
// carries JavaScript; if its native packages differ from the ones inside the
// app on the phone, it can crash at launch. `npm run check` compares the tree
// with scripts/native-baseline.json (scripts/checks/native.check.mjs).
//
// Rule: every Mac build bumps `expo.version` in app.json, then runs
//   npm run native-baseline
// and commits the new file with the bump. It refuses while the version is the
// same, because the app on the phone would still be the old build.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BASELINE = join(ROOT, 'scripts', 'native-baseline.json');

// Direct AND indirect packages that can carry native code.
const NATIVE = [
  /^expo$/, /^expo-/, /^react-native$/, /^react-native-/, /^@react-native\//, /^@react-native-[^/]+\//, /^hermes-compiler$/,
  /^@expo\/(ui|dom-webview|log-box|inline-modules|metro-runtime)$/,
];
// Matched above, but JavaScript or build tooling only.
const JS_ONLY = new Set([
  'react-native-web', 'react-native-chart-kit', 'react-native-is-edge-to-edge', 'react-native-drawer-layout',
  'expo-server', 'expo-modules-cli', '@react-native/debugger-frontend', '@react-native/debugger-shell',
  '@react-native/dev-middleware', '@react-native/community-cli-plugin', '@react-native/metro-config',
  '@react-native/metro-babel-transformer', '@react-native/babel-preset', '@react-native/babel-plugin-codegen',
]);

const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));

/** The current tree, in the same shape as the committed baseline. */
export function currentNative() {
  const packages = {};
  for (const [path, info] of Object.entries(json('package-lock.json').packages)) {
    const name = path.split('node_modules/').pop();
    if (!name || JS_ONLY.has(name) || !NATIVE.some((re) => re.test(name))) continue;
    // A second, nested copy counts too.
    packages[path.replace(/^node_modules\//, '')] = info.version;
  }
  const { expo } = json('app.json');
  // Everything in app.json that ends up in the native project. `extra`, `web`
  // and the JS-side experiments don't.
  const { version, extra: _extra, web: _web, experiments: _exp, assetBundlePatterns: _abp, ...appConfig } = expo;
  return {
    version,
    // Every direct dependency. The patterns above only know today's names, and
    // the next native package may be called anything (lottie-react-native).
    dependencies: Object.keys(json('package.json').dependencies).sort(),
    packages: Object.fromEntries(Object.entries(packages).sort(([a], [b]) => (a < b ? -1 : 1))),
    appConfig,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const now = currentNative();
  if (existsSync(BASELINE)) {
    const old = JSON.parse(readFileSync(BASELINE, 'utf8'));
    if (old.version === now.version) {
      console.error(`✗ app.json still says ${now.version}, the build already on the phone. Bump expo.version first (every Mac build does).`);
      process.exit(1);
    }
  }
  writeFileSync(BASELINE, JSON.stringify(now, null, 2) + '\n');
  console.log(`✓ native baseline written for ${now.version} (${Object.keys(now.packages).length} packages)`);
}
