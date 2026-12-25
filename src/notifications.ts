import * as Notifications from 'expo-notifications';
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { bytesToText, certReminderAt, parseCertExpiry } from './cert';

// S7 (Dec 24 audit): the reminder used to repeat every 6 days from the first
// time it was ever scheduled, whatever happened to the certificate. Refresh on
// day 3 and the app stopped opening on day 10, with the next reminder on day
// 12. Now every launch reads the real end date from the app itself and sets ONE
// reminder about a day before it, replacing the last one.
const REMINDER_ID = 'cert-reminder';
/** Before v2.1. Cancelled on sight, or both would fire. */
const OLD_REMINDER_ID = 'sidestore-cert-reminder';
/** Only when the end date can't be read. */
const FALLBACK_DAYS = 6;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

/** When this copy of the app stops opening, or null when it can't be read
 *  (Expo Go, a build without a profile). */
export async function readCertExpiry(): Promise<Date | null> {
  if (Platform.OS !== 'ios') return null;
  try {
    const profile = new File(Paths.bundle, 'embedded.mobileprovision');
    if (!profile.exists) return null;
    return parseCertExpiry(bytesToText(await profile.bytes()));
  } catch (e) {
    console.warn('[notifications] certificate date not readable', e);
    return null;
  }
}

async function allowed(): Promise<boolean> {
  const { status } = await Notifications.getPermissionsAsync();
  if (status === 'granted') return true;
  return (await Notifications.requestPermissionsAsync()).status === 'granted';
}

const CONTENT = {
  title: 'mBowl: refresh the certificate',
  sound: false,
} as const;

export async function scheduleCertReminder(): Promise<void> {
  try {
    if (Platform.OS !== 'ios' || !(await allowed())) return;

    const expiry = await readCertExpiry();
    if (!expiry) {
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      if (scheduled.some((n) => n.identifier === REMINDER_ID)) return;
      await scheduleFallback();
      return;
    }

    await Notifications.cancelScheduledNotificationAsync(OLD_REMINDER_ID);
    await Notifications.cancelScheduledNotificationAsync(REMINDER_ID);
    const at = certReminderAt(expiry, new Date());
    if (!at) return; // about to run out while the app is open: Settings shows the date
    const when = expiry.toLocaleString('en-US', { weekday: 'long', hour: 'numeric', minute: '2-digit' });
    await Notifications.scheduleNotificationAsync({
      identifier: REMINDER_ID,
      content: {
        ...CONTENT,
        body: `mBowl stops opening ${when}. Refresh it with iloader on the PC, then open mBowl once.`,
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
    });
  } catch (e) {
    console.error('[notifications] scheduleCertReminder failed', e);
  }
}

/** Settings -> "Refreshed today", shown only when the end date can't be read:
 *  count the 6 days from now. */
export async function restartCertReminder(): Promise<boolean> {
  try {
    if (!(await allowed())) return false;
    await scheduleFallback();
    return true;
  } catch (e) {
    console.error('[notifications] restartCertReminder failed', e);
    return false;
  }
}

async function scheduleFallback(): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(OLD_REMINDER_ID);
  await Notifications.cancelScheduledNotificationAsync(REMINDER_ID);
  await Notifications.scheduleNotificationAsync({
    identifier: REMINDER_ID,
    content: { ...CONTENT, body: 'It runs out 7 days after the last refresh. Refresh it with iloader on the PC.' },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: FALLBACK_DAYS * 24 * 60 * 60,
      repeats: true,
    },
  });
}
