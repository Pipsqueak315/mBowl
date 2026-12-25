// One native "are you sure?" for deleting something (v2.1 P33): an iOS action
// sheet with the destructive button in red, like Mail or Photos. The haptic is
// in here, so every delete answers the same way. Leave guards ("Discard
// changes?") and Restore stay alerts: they need their text read.
import { ActionSheetIOS, Alert, Platform } from 'react-native';
import { haptic } from '@/src/haptics';

export function confirmDestructive({
  title,
  message,
  action,
  onConfirm,
}: {
  title: string;
  message: string;
  /** The red button: "Delete session". */
  action: string;
  onConfirm: () => void;
}): void {
  const go = () => {
    haptic.warning();
    onConfirm();
  };
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        message,
        options: [action, 'Cancel'],
        destructiveButtonIndex: 0,
        cancelButtonIndex: 1,
        userInterfaceStyle: 'dark',
      },
      (i) => {
        if (i === 0) go();
      },
    );
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: action, style: 'destructive', onPress: go },
  ]);
}
