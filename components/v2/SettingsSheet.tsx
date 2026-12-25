// The Settings sheet, opened from the gear on all four tabs (v2.1 P28: was four
// copies of the same Modal). It follows the finger and can be dragged down to
// close, like any iOS sheet.
//
//  - Every open gets a new `key`. After a drag-close React Native can keep the
//    old content mounted, and reopening would show stale settings.
//  - Every way out (Done, dragging it down) goes through the content's own
//    requestClose, which saves whatever is still open in a field first (A7-5).
//  - `locked`: a season half edited. The sheet then springs back, and the drag
//    asks what to do with it.
import { useRef, useState } from 'react';
import { Modal } from 'react-native';
import SettingsContent from '@/components/SettingsContent';

export default function SettingsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const requestCloseRef = useRef<() => void>(onClose);
  const [locked, setLocked] = useState(false);
  const [opens, setOpens] = useState(0);
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setOpens((n) => n + 1);
      setLocked(false);
    }
  }

  return (
    <Modal
      key={opens}
      visible={visible}
      animationType="slide"
      supportedOrientations={['portrait', 'landscape']}
      presentationStyle="pageSheet"
      allowSwipeDismissal={!locked}
      onRequestClose={() => requestCloseRef.current()}
    >
      <SettingsContent onClose={onClose} requestCloseRef={requestCloseRef} onLockChange={setLocked} />
    </Modal>
  );
}
