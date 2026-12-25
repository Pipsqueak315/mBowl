// S7: when does this copy of mBowl stop opening? Sideloaded apps run on a 7-day
// certificate, and its end date is written, as plain text, in the provisioning
// profile inside the app. Pure parts here; src/notifications.ts reads the file.
const HOUR = 60 * 60 * 1000;

/** The profile is signed binary data with a readable property list inside. */
export function parseCertExpiry(text: string): Date | null {
  const m = /<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/.exec(text);
  if (!m) return null;
  const d = new Date(m[1].trim());
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Bytes -> text, one character per byte (only the plain-text part matters). */
export function bytesToText(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 4096) {
    out += String.fromCharCode(...bytes.subarray(i, i + 4096));
  }
  return out;
}

/** A day before the end; opened later than that, three hours before; else null. */
export function certReminderAt(expiry: Date, now: Date): Date | null {
  for (const hours of [24, 3]) {
    const at = new Date(expiry.getTime() - hours * HOUR);
    if (at.getTime() > now.getTime() + 60 * 1000) return at;
  }
  return null;
}
