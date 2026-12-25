// v2.1 P42 / D2: the ONE rule for what a frame counts as. Stats, the History
// share card, the CSV, Spare leak and Tilt cost all read frames through here.
//
// D2 (Marcus, Nov 24): all 10 frames count, and the 10th counts as one frame,
// like the rest. Its first ball is one strike chance; if that isn't a strike,
// its second is one spare chance. Fill balls never count here (they still count
// in Doubles, which looks at consecutive balls).
import type { ThrowEntry } from './types';

/** A5-9: the one test for "this game's frames count in the stats". A framed game
 *  whose score is blank used to drop out of the average, Strike % and Spare %
 *  but stay in First ball, Doubles, Clean %, leaves, Spare leak and tilt. */
export function hasFramedScore(g: { score?: number | null; frames?: readonly unknown[] | null } | null | undefined): boolean {
  return g != null && g.score != null && Array.isArray(g.frames) && g.frames.length > 0;
}

export type FrameKind = 'strike' | 'spare' | 'open';
type MaybeFrame = Pick<ThrowEntry, 'throws'> | null | undefined;

/** strike / spare / open, or null while the frame is unfinished or blank. */
export function frameKind(f: MaybeFrame): FrameKind | null {
  const t = f?.throws;
  if (!Array.isArray(t) || t[0] == null) return null;
  if (t[0] === 'X') return 'strike';
  if (t[1] == null) return null;
  return t[1] === '/' ? 'spare' : 'open';
}

export const frameIsStrike = (f: MaybeFrame): boolean => frameKind(f) === 'strike';
export const frameIsOpen = (f: MaybeFrame): boolean => frameKind(f) === 'open';
export const frameIsMark = (f: MaybeFrame): boolean => {
  const k = frameKind(f);
  return k === 'strike' || k === 'spare';
};

export type FrameCounts = { strikes: number; spares: number; opens: number };

/** Finished frames of one game, by kind. strikes + spares + opens = 10 in a full game. */
export function countFrames(frames: readonly MaybeFrame[] | null | undefined): FrameCounts {
  const c: FrameCounts = { strikes: 0, spares: 0, opens: 0 };
  for (const f of (frames ?? []).slice(0, 10)) {
    const k = frameKind(f);
    if (k === 'strike') c.strikes++;
    else if (k === 'spare') c.spares++;
    else if (k === 'open') c.opens++;
  }
  return c;
}

/** Pins on a first ball, or null if unreadable. The em dash (U+2014) is the
 *  app's gutter token and counts as 0, never skipped. */
export function firstBallPins(t: string | null | undefined): number | null {
  if (t == null) return null;
  if (t === 'X') return 10;
  if (t === '—' || t === '-') return 0;
  const n = parseInt(t, 10);
  return Number.isNaN(n) ? null : Math.max(0, Math.min(10, n));
}
