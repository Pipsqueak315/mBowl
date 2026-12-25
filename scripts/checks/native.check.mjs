// S5 (v2.1): fail when an over-the-air update would not match the native code
// in the app on the phone. See scripts/native-baseline.mjs.
import { existsSync, readFileSync } from 'node:fs';
import { check, done } from './lib.mjs';
import { BASELINE, currentNative } from '../native-baseline.mjs';

const now = currentNative();
check(existsSync(BASELINE), 'scripts/native-baseline.json exists');
if (existsSync(BASELINE)) {
  const base = JSON.parse(readFileSync(BASELINE, 'utf8'));
  if (base.version !== now.version) {
    check(false, 'the baseline is from another build', `app.json says ${now.version}, the baseline ${base.version}. After the Mac build: npm run native-baseline`);
  } else {
    for (const name of new Set([...Object.keys(base.packages), ...Object.keys(now.packages)])) {
      check(base.packages[name] === now.packages[name], `native package ${name}`,
        `the ${base.version} app has ${base.packages[name] ?? 'no copy'}, this tree has ${now.packages[name] ?? 'none'}. An update can't change native code: undo it, or make a new Mac build with a new expo.version`);
    }
    for (const name of now.dependencies) {
      check(base.dependencies.includes(name), `known dependency ${name}`,
        `it is new since the ${base.version} app was built. JavaScript only (no ios/ folder, no podspec)? Then add its name to "dependencies" in scripts/native-baseline.json by hand. Otherwise it needs a new Mac build`);
    }
    for (const key of new Set([...Object.keys(base.appConfig), ...Object.keys(now.appConfig)])) {
      check(JSON.stringify(base.appConfig[key]) === JSON.stringify(now.appConfig[key]), `app.json "${key}"`,
        'changed since the app was built; an update cannot change it');
    }
  }
}
done('native');
