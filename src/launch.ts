// What happens to the saved data when the app starts (v2.1 A10-8: moved out of
// app/_layout.tsx unchanged, so scripts/checks/launch.check.mjs can test it):
//   1. First launch ever: restore from a backup file on the phone, or seed.
//   2. Every launch: a sessions / balls key that reads back empty is recovered
//      from its shadow copy; balls, settings or reference that are gone come
//      back from the backup file.
// Nothing here may write over data it could not read, except from its own second copy.
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  readSessionsResult,
  writeSessions,
  readBallsResult,
  writeBalls,
  readSettingsResult,
  writeSettings,
  readReferenceResult,
  writeReference,
  isValidSessionArray,
  readRaw,
  holdAsUnreadable,
  isBallArray,
  KEYS,
} from './storage';
import { clearLeftoverTemps, mainFileParts, restoreForFirstLaunch } from './backup';
import type { Session, Ball } from './types';
import { SEED_SESSIONS } from './seeds';
import { INITIAL_BALLS } from './balls';

export type LaunchResult = {
  /** A restore failed partway: the backup file is the good copy, leave it alone. */
  skipBackup: boolean;
  /** v2.1 P4: data was written, so pages that already loaded must re-read it. */
  recovered: boolean;
};

export async function initStorage(): Promise<LaunchResult> {
  let recovered = false;
  clearLeftoverTemps();
  // Step 2: Seed flag — seeds run at most once, ever
  let seeded: string | null = null;
  try {
    seeded = await AsyncStorage.getItem(KEYS.SEEDED_FLAG);
  } catch (e) {
    console.error('[mBowl] seed flag read failed; deferring init', e);
    return { skipBackup: false, recovered };
  }

  if (seeded !== 'true') {
    const sessionsRead = await readSessionsResult();
    const ballsRead = await readBallsResult();

    // A read that threw tells us nothing about what's in the store. Bail
    // without latching the flag so a genuine first launch still seeds later.
    if (sessionsRead.status === 'error' || ballsRead.status === 'error') {
      console.warn('[mBowl] storage read failed; skipping seed this launch');
      return { skipBackup: false, recovered };
    }

    // S11: seed ONLY a key that has never been written. 'ok' (even with
    // zero sessions) and 'invalid' both mean something is already there —
    // seeding over either would destroy real history.
    // A6 (F1, Nov 15): "never written" can also mean the storage folder was
    // wiped while Documents survived (an app reinstall over a device
    // restore, a lost AsyncStorage manifest). Seeding then -- and the launch
    // backup right after -- used to overwrite the real backup with the 18
    // seeds. So before seeding, restore from a backup file on the phone if
    // one holds real sessions (it restores balls/settings/reference too).
    // (A readable shadow is left to the shadow recovery below.)
    let restoredSessions = 0;
    if (sessionsRead.status === 'missing') {
      const first = await restoreForFirstLaunch();
      if (first.failed) {
        // A restore was tried and failed partway: never seed over it, and
        // leave the seeded flag unset so the next launch tries again.
        // Skip the launch backup: the main file is the good copy.
        Alert.alert(
          "Couldn't finish restoring",
          'mBowl found your backup file but the phone could not finish writing it (storage may be full). Free up space, then open Settings → Restore from backup. Nothing was overwritten.'
        );
        return { skipBackup: true, recovered };
      }
      restoredSessions = first.restored;
      if (restoredSessions > 0) recovered = true;
      if (restoredSessions === 0) {
        let shadowHolds = false;
        try {
          const raw = await AsyncStorage.getItem(KEYS.SESSIONS_BACKUP);
          shadowHolds = !!raw && isValidSessionArray(JSON.parse(raw));
        } catch {
          shadowHolds = false;
        }
        if (!shadowHolds) await writeSessions(SEED_SESSIONS as Session[]);
      }
    } else if (sessionsRead.status === 'invalid') {
      console.warn('[mBowl] sessions key present but unreadable — not seeding over it');
    }

    if (restoredSessions > 0) {
      Alert.alert(
        'Data restored',
        `mBowl found the backup file on this phone and restored ${restoredSessions} sessions.`
      );
    } else if (ballsRead.status === 'missing') {
      // Same as sessions: a valid balls shadow is left to the recovery below.
      let ballsShadowHolds = false;
      try {
        const raw = await AsyncStorage.getItem(KEYS.BALLS_BACKUP);
        const parsed = raw ? JSON.parse(raw) : null;
        ballsShadowHolds = isBallArray(parsed) && parsed.length > 0;
      } catch {
        ballsShadowHolds = false;
      }
      if (!ballsShadowHolds) await writeBalls(INITIAL_BALLS as Ball[]);
    } else if (ballsRead.status === 'invalid') {
      console.warn('[mBowl] balls key present but unreadable — not seeding over it');
    }

    try {
      await AsyncStorage.setItem(KEYS.SEEDED_FLAG, 'true');
    } catch (e) {
      console.error('[mBowl] seed flag write failed', e);
    }
    // Falls through to the restore check: an 'invalid' store on a
    // never-seeded install can still recover from its shadow key.
  }

  // Steps 3 & 4: Restore check
  // Sessions
  const sessionsRead = await readSessionsResult();
  // Also when the read FAILED (A1-2): a failed read stays failed for this whole
  // run now, so sessions that can never be read again would otherwise never be
  // recovered. The shadow normally holds the same data, but its last write can
  // have failed too (that is only logged), so a session that is only in the
  // backup file is added back, and Marcus is told. A stored empty list ('ok') is
  // only ever recovered from the shadow: that can be a real "deleted them all".
  if (sessionsRead.value.length === 0) {
    try {
      let shadow: Session[] = [];
      const shadowRead = await readRaw(KEYS.SESSIONS_BACKUP);
      if (shadowRead.status === 'ok') {
        try {
          const parsed: unknown = JSON.parse(shadowRead.raw);
          if (isValidSessionArray(parsed)) shadow = parsed;
        } catch (e) {
          console.error('[storage] sessions shadow is not usable', e);
        }
      }
      let list = shadow;
      const gone = sessionsRead.status !== 'ok';
      // No shadow either: the file alone is used only when both are really gone --
      // a shadow that failed to read may hold a newer night, so wait for the next
      // launch instead of writing over it.
      if (gone && (shadow.length > 0 || (sessionsRead.status === 'missing' && shadowRead.status !== 'error'))) {
        const have = new Set(shadow.map((s) => String(s.id)));
        list = [...shadow, ...(await mainFileParts()).sessions.filter((s) => !have.has(String(s.id)))];
      }
      if (gone && shadowRead.status === 'error') holdAsUnreadable(KEYS.SESSIONS);
      if (list.length > 0 && !(await writeSessions(list))) {
        // Disk full: nothing may be submitted over the gap until this has worked.
        holdAsUnreadable(KEYS.SESSIONS);
      } else if (list.length > 0) {
        recovered = true;
        console.warn('[mBowl] sessions restored from backup');
        if (gone) {
          Alert.alert(
            'Sessions recovered',
            `Your saved sessions could not be read, so mBowl used its other copies: ${list.length} session${list.length === 1 ? '' : 's'}. Check that your latest night is there (a night you deleted may be back). If one is missing, use Settings → Restore from file… and pick the newest copy in the Backups folder.`
          );
        }
      }
    } catch (e) {
      console.error('[storage] session restore failed', e);
    }
  }

  // Balls
  const ballsRead = await readBallsResult();
  if (ballsRead.value.length === 0) {
    try {
      const raw = await AsyncStorage.getItem(KEYS.BALLS_BACKUP);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (isBallArray(parsed) && parsed.length > 0) {
          if (await writeBalls(parsed)) recovered = true;
          console.warn('[mBowl] balls restored from backup');
        }
      }
    } catch (e) {
      console.error('[storage] balls restore failed', e);
    }
  }

  // Settings and reference have no shadow, and the balls' one can be gone too.
  // When a key reads as "never written" but the backup file has it, put the
  // file's copy back now: the first small change would otherwise be saved over
  // the defaults, and the next backup would replace the last good copy. Never
  // after a failed or unreadable read.
  try {
    const [balls, settings, reference] = await Promise.all([readBallsResult(), readSettingsResult(), readReferenceResult()]);
    if ([balls, settings, reference].some((r) => r.status === 'missing')) {
      const file = await mainFileParts();
      if (balls.status === 'missing' && file.balls && (await writeBalls(file.balls))) recovered = true;
      if (settings.status === 'missing' && file.settings && (await writeSettings(file.settings))) recovered = true;
      if (reference.status === 'missing' && file.reference && (await writeReference(file.reference))) recovered = true;
    }
  } catch (e) {
    console.error('[mBowl] could not put back data from the backup file', e);
  }
  return { skipBackup: false, recovered };
}
