// v2.1 P43 part 1: what the Log form and the History edit sheet share. The
// session builders themselves stay separate until Phase 2.
import type { Ball, LaneCondition, Session } from './types';

export type SessionType = Session['type'];
export type MadeCut = 'Yes' | 'No' | 'N/A';

export const SESSION_TYPE_SEGMENTS = [
  { key: 'league', label: 'League' },
  { key: 'makeup', label: 'Makeup' },
  { key: 'tournament', label: 'Tourney' },
  { key: 'practice', label: 'Practice' },
] as const satisfies readonly { key: SessionType; label: string }[];

export const MADE_CUT_SEGMENTS = [
  { key: 'Yes', label: 'Yes' },
  { key: 'No', label: 'No' },
  { key: 'N/A', label: 'N/A' },
] as const satisfies readonly { key: MadeCut; label: string }[];

export const CONDITION_SEGMENTS = [
  { key: '', label: '—' },
  { key: 'fresh', label: 'Fresh' },
  { key: 'broken', label: 'Broken' },
  { key: 'pattern', label: 'Pattern' },
] as const satisfies readonly { key: LaneCondition | ''; label: string }[];

/** The ball picker's list: active balls, weakest to strongest. A new array:
 *  what storage returns is shared and never sorted in place. */
export function pickerBalls(balls: readonly Ball[]): Ball[] {
  return balls.filter((b) => b.active).sort((a, b) => a.strength - b.strength);
}

/** Score field text: digits only, 300 at most. */
export function cleanScore(text: string): string {
  const digits = text.replace(/[^0-9]/g, '');
  return digits === '' ? '' : String(Math.min(300, parseInt(digits, 10)));
}
