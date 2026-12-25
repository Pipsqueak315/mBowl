// v2.1 P12 / A6-3: what History and Stats say when a view has no sessions. They
// sit side by side on the open screen, so they share the words. The season is
// named: on the first night of a new one, "No sessions yet" read as if last
// season were gone.
import type { TypeFilter } from './sessionFilter';

const TYPE_WORD: Record<TypeFilter, string> = {
  all: '',
  league: 'league ',
  makeup: 'makeup ',
  practice: 'practice ',
  tournament: 'tournament ',
};

export function emptyCopy(
  filter: TypeFilter,
  /** Null = All-Time. */
  seasonLabel: string | null,
  anySessions: boolean,
  /** Shown only before the very first session. */
  firstTime: string,
): { title: string; subtitle: string } {
  const what = `No ${TYPE_WORD[filter]}sessions`;
  if (!anySessions) return { title: `${what} yet`, subtitle: firstTime };
  return seasonLabel
    ? { title: `${what} in ${seasonLabel} yet`, subtitle: 'Pick another season or All-Time from the menu above.' }
    : { title: `${what} yet`, subtitle: 'Nothing matches this filter yet.' };
}
