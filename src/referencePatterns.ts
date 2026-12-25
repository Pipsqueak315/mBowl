// Reference: default text for the lane patterns, by position in the list.
// Not shown since Nov 15 (the Patterns sub-tab is gone, v2.1 Phase 2), but kept:
// Marcus's own edits live in the saved REFERENCE blob next to it, and and every
// backup holds this shape. Never reorder or reword.
export type PatternEntry = {
  suggestedLine: string;
  notes: string;
};

export type PatternsData = {
  entries: PatternEntry[];
};

export const DEFAULT_PATTERNS: PatternsData = {
  entries: [
    // Standard House Shot
    {
      suggestedLine: 'Board 20, eyes 12',
      notes: "Let the wall do the work. Most misses are from over-thinking a pattern designed to funnel to the pocket.",
    },
    // Sport House / Flatter House
    {
      suggestedLine: 'Board 18–20, eyes 11–12',
      notes: 'Less wall to lean on — create angle yourself. More direct line than a standard house.',
    },
    // Cheetah
    {
      suggestedLine: 'Board 15–17, eyes 10',
      notes: 'Shortest and driest of the PBA Animals. Control game. Spare discipline critical. Rev-dominant players struggle.',
    },
    // Viper
    {
      suggestedLine: 'Board 18–20, eyes 12',
      notes: 'Most playable of the PBA Animals. Moderate challenge. Keep the ball in the oil longer.',
    },
    // Chameleon
    {
      suggestedLine: 'Board 20, eyes 12–13',
      notes: 'Plays long — need the ball downlane before it reads. Transition happens fast mid-block.',
    },
    // Scorpion
    {
      suggestedLine: 'Board 20–22, eyes 12',
      notes: 'Straighter than you think. Strong equipment rolls out. Pearl or Phaze 5 territory.',
    },
    // Shark
    {
      suggestedLine: 'Board 22–25, eyes 13–14',
      notes: 'Longest of the PBA Animals. Everything stays in the oil. VE Blackout or Physix #2 territory.',
    },
    // US Open
    {
      suggestedLine: 'Whatever works',
      notes: 'Oil goes almost to the gutter. No wall, no forgiveness. Directional game required.',
    },
    // PBA Regional (Generic Sport)
    {
      suggestedLine: 'Board 18–20, eyes 12',
      notes: "Start conservative. Don't commit until 3–4 shots in. Adjust based on exit board.",
    },
  ],
};
