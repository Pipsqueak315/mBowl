// A10-11: the unfinished session (the Log draft, the game open in Log Frames)
// is saved in the background, and a failed save used to say nothing. Now it
// says so once per app run -- never on every keystroke.
import { Alert } from 'react-native';

let warned = false;

/** Pass the result of a background draft / in-progress write. */
export function warnIfDraftNotSaved(saved: boolean): void {
  if (saved || warned) return;
  warned = true;
  Alert.alert(
    "Couldn't save your progress",
    'The phone could not save this unfinished session (storage may be full). Keep mBowl open until you submit, and free up some space.',
  );
}
