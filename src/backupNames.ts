// v2.1 P13 / P14: the pure parts of src/backup.ts -- what a backup file holds
// and how kept copies are named. No React Native imports, so
// scripts/checks/plumbing.check.mjs tests the real code.

export type BackupContents = { count: number; ids: string[] };

/**
 * Sessions held by a parsed backup. count 0 when there is no file, it is
 * unreadable, or it holds no sessions -- nothing worth protecting.
 */
export function contentsOf(parsed: unknown): BackupContents {
  const sessions = (parsed as { sessions?: unknown } | null | undefined)?.sessions;
  if (!Array.isArray(sessions)) return { count: 0, ids: [] };
  const ids = sessions
    .filter((s): s is { id: unknown } => s !== null && typeof s === 'object' && !Array.isArray(s))
    .map((s) => String(s.id)); // ids are numbers or strings
  return { count: sessions.length, ids };
}

/** True when overwriting `existing` with the live sessions would drop one it holds. */
export function wouldLoseSession(existing: BackupContents, liveIds: Set<string>): boolean {
  return existing.ids.some((id) => !liveIds.has(id));
}

/** The stamp stays first, so names still sort by time. */
export function keptName(prefix: string, stamp: string, count: number, suffix = ''): string {
  return `${prefix}${stamp}-n${count}${suffix}.json`;
}

/** Session count from a kept copy's name; null for copies made before v2.1. */
export function keptCountFromName(name: string): number | null {
  const m = /-n(\d+)(?:-before-restore)?\.json$/.exec(name);
  return m ? parseInt(m[1], 10) : null;
}
