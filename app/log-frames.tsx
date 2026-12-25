import { animateNextLayout } from '@/src/v2/motion';
import { useState, useLayoutEffect, useEffect, useRef, useMemo, type ComponentRef, type ReactNode } from 'react';
import {
  AppState,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  ActionSheetIOS,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { useNavigation, usePreventRemove } from 'expo-router/react-navigation';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { haptic, hapticForThrow } from '@/src/haptics';
import { useKeepAwake } from 'expo-keep-awake';

import Animated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';

import type { FrameData, ThrowEntry } from '@/src/types';
import { KEYS, readFramesInProgress, writeFramesInProgress, clearFramesInProgress } from '@/src/storage';
import { currentOpenForm } from '@/src/draft';
import { warnIfDraftNotSaved } from '@/src/draftWarning';
import { IconSymbol } from '@/components/ui/icon-symbol';
import ScalePressable from '@/components/ScalePressable';
import PinDeck from '@/components/PinDeck';
import { MISS_TAGS, MISS_LABELS } from '@/src/extras';
import type { MissTag } from '@/src/types';
import SegmentedControl from '@/components/v2/SegmentedControl';
import Scorecard from '@/components/v2/Scorecard';
import Keypad from '@/components/v2/Keypad';
import {
  isFrameComplete,
  calculateScores,
  calculateMaxScore,
  getStrikeStreak,
  getAvailableChips,
  getPinDeckProps,
  framesKey,
  removeLastThrow,
  frameAfter,
  emptyFrames,
  throwEntriesToFrameData,
  firstIncompleteFrame,
} from '@/src/scoring';
import { useLayoutClass } from '@/src/v2/layout';
import { useSideInsets } from '@/src/v2/page';
import SplitPages from '@/components/v2/SplitPages';
import StatsPage from '@/components/pages/StatsPage';
import { color } from '@/src/v2/theme';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// FrameData is imported from @/src/types
type Mode = 'post' | 'live';
type InputMode = 'pins' | 'quick';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MODE_SEGMENTS = [
  { key: 'live', label: 'Live' },
  { key: 'post', label: 'Post-game' },
] as const;
const INPUT_SEGMENTS = [
  { key: 'pins', label: 'Pins' },
  { key: 'quick', label: 'Quick' },
] as const;
// Window heights below this get the compact layout (26.5). The Duo cover screen
// is 678pt; a standard 6.1" iPhone is 844pt.
const COMPACT_HEIGHT = 760;
// S8: a second Confirm this soon after the last one, with nothing tapped in
// between, is a double tap -- not the next ball.
const DOUBLE_TAP_MS = 300;

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

// Per-frame note toggle — inside ActiveFrameCard in both modes, and on the
// final-score card for the 10th (A2-3: a finished game always opens there).
function FrameNoteField({
  value, onChange, onOpened, label = 'Frame note', trailing = null,
}: {
  value: string;
  onChange: (note: string) => void;
  /** S9: called as the field opens, so the page can scroll it into view. */
  onOpened: () => void;
  label?: string;
  /** Sits beside the toggle in the same row (the cover's "Miss?" button). */
  trailing?: ReactNode;
}) {
  // N16 (Phase 31A): a rotation remounts this card -- a note with text
  // reopens, so it never looks like it vanished.
  // Only a tap-to-open focuses the field, like the throw note.
  const [startedOpen] = useState(() => value.trim() !== '');
  const [open, setOpen] = useState(startedOpen);
  const [focusOnOpen, setFocusOnOpen] = useState(false);
  return (
    <View style={styles.frameNoteWrapper}>
      <View style={styles.frameNoteRow}>
        <TouchableOpacity
          activeOpacity={0.6}
          style={styles.frameNoteToggle}
          onPress={() => {
            animateNextLayout();
            if (!open) {
              setFocusOnOpen(true);
              onOpened();
            }
            setOpen(!open);
          }}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
        >
          <Text style={styles.frameNoteLabel}>{label}</Text>
          <IconSymbol
            name={open ? 'chevron.up' : 'chevron.down'}
            size={13}
            color="#8E8E93"
          />
        </TouchableOpacity>
        {trailing}
      </View>
      {open && (
        <TextInput
          style={styles.frameNoteInput}
          value={value}
          onChangeText={onChange}
          placeholder="Note for this frame..."
          placeholderTextColor="#48484A"
          multiline
          returnKeyType="done"
          // N25: Return closes the keyboard (a multiline field otherwise adds a newline)
          submitBehavior="blurAndSubmit"
          autoFocus={focusOnOpen}
          accessibilityLabel={label}
        />
      )}
    </View>
  );
}

// S18 (Marcus, Dec 24): on short windows (the cover screen, the open screen in
// landscape) the three miss chips don't fit, so one button opens them as a
// native sheet. It shares the Frame note row and takes no extra height.
function MissButton({ tag, onTag }: { tag: MissTag | null; onTag: (t: MissTag) => void }) {
  function choose() {
    if (Platform.OS !== 'ios') return;
    const options = MISS_TAGS.map((t) => MISS_LABELS[t]);
    if (tag) options.push('Clear tag');
    options.push('Cancel');
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: 'What went wrong on the first ball?',
        options,
        cancelButtonIndex: options.length - 1,
        ...(tag ? { destructiveButtonIndex: options.length - 2 } : {}),
      },
      (i) => {
        const picked = MISS_TAGS[i];
        // Tapping the set tag clears it (setMissTag toggles), so picking the
        // same one again from the sheet does nothing.
        if (picked && picked !== tag) onTag(picked);
        else if (!picked && tag && i === options.length - 2) onTag(tag);
      },
    );
  }
  return (
    <TouchableOpacity
      activeOpacity={0.6}
      style={[styles.missChip, tag != null && styles.missChipOn]}
      onPress={choose}
      accessibilityRole="button"
      accessibilityLabel={tag ? `First ball tagged ${MISS_LABELS[tag]}` : 'Tag this first ball as a miss'}
      accessibilityHint="Opens a list"
    >
      <Text style={[styles.missChipText, tag != null && styles.missChipTextOn]} numberOfLines={1}>
        {tag ? MISS_LABELS[tag] : 'Miss?'}
      </Text>
    </TouchableOpacity>
  );
}

function ActiveFrameCard({
  frame,
  frameIndex,
  onNoteChange,
  onNoteOpened,
  missButton = null,
  compact = false,
}: {
  frame: FrameData;
  frameIndex: number;
  onNoteChange: (note: string) => void;
  onNoteOpened: () => void;
  missButton?: ReactNode;
  compact?: boolean;
}) {
  const slotCount = frameIndex === 9 ? 3 : 2;
  const { throws } = frame;
  const ball = Math.min(throws.length + 1, slotCount);

  const slots = Array.from({ length: slotCount }).map((_, i) => {
    const t = throws[i];
    const filled = t !== undefined;
    const isNext = i === throws.length;
    return (
      <View
        key={i}
        style={[
          styles.activeSlot,
          compact && styles.activeSlotCompact,
          filled && styles.activeSlotFilled,
          compact && isNext && styles.activeSlotNext,
        ]}
      >
        <Text style={[
          styles.activeSlotText,
          compact && styles.activeSlotTextCompact,
          !filled && styles.activeSlotEmpty,
          t === 'X' && styles.activeStrikeText,
          compact && t === 'X' && styles.activeStrikeTextCompact,
        ]}>
          {filled ? t : compact ? '' : '·'}
        </Text>
      </View>
    );
  });

  // Phase 28 WP2 (short windows -- the cover screen): one row, small slots,
  // "Frame 6 · ball 2", as in the approved render. Leaves room for the note.
  if (compact) {
    return (
      <View style={[styles.activeCard, styles.activeCardTight]}>
        <View style={styles.activeRow}>
          <View style={styles.activeSlotsRowCompact}>{slots}</View>
          <Text style={styles.activeRowLabel}>
            Frame {frameIndex + 1} · ball {ball}
          </Text>
        </View>
        <FrameNoteField value={frame.note} onChange={onNoteChange} onOpened={onNoteOpened} trailing={missButton} />
      </View>
    );
  }

  return (
    <View style={styles.activeCard}>
      <Text style={styles.activeFrameLabel}>Frame {frameIndex + 1}</Text>
      <View style={styles.activeSlotsRow}>{slots}</View>
      <FrameNoteField value={frame.note} onChange={onNoteChange} onOpened={onNoteOpened} />
    </View>
  );
}

// Per-throw note — Live mode only, shown below active card
function ThrowNoteBar({
  frame,
  onThrowNoteChange,
  onOpened,
}: {
  frame: FrameData;
  onThrowNoteChange: (ti: number, note: string) => void;
  onOpened: () => void;
}) {
  // N16: reopen after a remount when this throw already has a note; only a
  // tap-to-open focuses the field (no keyboard jumping up on rotation).
  const [startedOpen] = useState(() => {
    const t = frame.throws.length - 1;
    return t >= 0 && (frame.throwNotes[t] ?? '').trim() !== '';
  });
  const [open, setOpen] = useState(startedOpen);
  const ti = frame.throws.length - 1;
  if (ti < 0) return null;

  const note = frame.throwNotes[ti] ?? '';
  return (
    <View style={styles.throwNoteBar}>
      <TouchableOpacity activeOpacity={0.6} style={styles.throwNoteToggle} onPress={() => {
        animateNextLayout();
        if (!open) onOpened();
        setOpen(!open);
      }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <Text style={styles.throwNoteLabel}>Throw {ti + 1} note</Text>
        <IconSymbol
          name={open ? 'chevron.up' : 'chevron.down'}
          size={13}
          color="#8E8E93"
        />
      </TouchableOpacity>
      {open && (
        <TextInput
          style={styles.throwNoteInput}
          value={note}
          onChangeText={(t) => onThrowNoteChange(ti, t)}
          placeholder="Note for this throw..."
          placeholderTextColor="#48484A"
          multiline
          returnKeyType="done"
          // N25: Return closes the keyboard (a multiline field otherwise adds a newline)
          submitBehavior="blurAndSubmit"
          autoFocus={!startedOpen}
        />
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

function LogFramesBody() {
  const { gameIndex, priorScores, initialFrames, source, token, gameId } = useLocalSearchParams<{
    gameIndex: string;
    priorScores?: string;
    initialFrames?: string;
    // N17 (Nov 15): who opened this screen and a one-time token, echoed in the
    // FRAME_RESULT so each caller only takes its own result.
    source?: string;
    token?: string;
    // S24: the Log form's game id, so a saved game in progress only ever loads
    // into the game it came from.
    gameId?: string;
  }>();
  const fromLog = source !== 'history';
  const gameIdx = gameIndex !== undefined ? parseInt(gameIndex, 10) : 0;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  // 27.0 M3: the screen stays on for as long as Log Frames is open (live
  // scoring between throws); released automatically when the screen unmounts.
  useKeepAwake();
  // 26.5: short windows (the Duo's 678pt cover screen, SE-size phones) get a
  // tighter layout so the pin deck + Confirm never fall off the bottom. Read
  // live from useWindowDimensions so it re-evaluates on fold / unfold.
  const { height: windowHeight } = useWindowDimensions();
  const compact = windowHeight < COMPACT_HEIGHT;
  // Phase 28 WP2: arrangement from the usable window (Duo rail excluded).
  // compactWide = short + wide (cover landscape): input and frame info sit
  // side by side. Everything else is the portrait stack.
  const { layout } = useLayoutClass();
  const wide = layout === 'compactWide';
  const narrow = layout === 'compact';

  const [mode, setMode] = useState<Mode>('post');
  // Pins mode is the default for both Post-Game and Live.
  const [inputMode, setInputMode] = useState<InputMode>('pins');

  const [frames, setFrames] = useState<FrameData[]>(() => {
    if (initialFrames) {
      try {
        const parsed = JSON.parse(initialFrames) as ThrowEntry[];
        return throwEntriesToFrameData(parsed);
      } catch {
        return emptyFrames();
      }
    }
    return emptyFrames();
  });
  const [currentFrame, setCurrentFrame] = useState(() => {
    if (initialFrames) {
      try {
        const parsed = JSON.parse(initialFrames) as ThrowEntry[];
        return firstIncompleteFrame(throwEntriesToFrameData(parsed));
      } catch {
        return 0;
      }
    }
    return 0;
  });

  // ---- S24 (Nov 15): game in progress survives an app kill -----------------
  // Log tab only. On open, a saved in-progress entry for this game (left by a
  // kill / crash mid-game) is loaded over the route's frames. While the screen
  // is open, every change is saved. Discard clears it; Done leaves it until the
  // Log page has the result safely in its draft (LogPage clears it then), so a
  // kill between Done and that write still loses nothing.
  // The writer waits for the load, or the first render's (unchanged) frames
  // would clear the very entry the load is about to restore.
  const [inProgressLoaded, setInProgressLoaded] = useState(!fromLog);
  useEffect(() => {
    if (!fromLog) return;
    let alive = true;
    readFramesInProgress().then((saved) => {
      if (!alive) return;
      if (saved && saved.gameIndex === gameIdx && !!gameId && saved.gameId === gameId) {
        const restored = throwEntriesToFrameData(saved.frames);
        if (JSON.stringify(restored) !== JSON.stringify(frames)) {
          setFrames(restored);
          setCurrentFrame(firstIncompleteFrame(restored));
          Alert.alert(
            `Game ${gameIdx + 1} restored`,
            'mBowl closed while this game was open. Your frames are back where you left off.'
          );
        }
      }
      setInProgressLoaded(true);
    });
    return () => { alive = false; };
    // Once, on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Streak animation
  const streakAnim = useSharedValue(0);
  const prevStreakRef = useRef(0);

  // When mode changes, reset inputMode to pins (default for both modes).
  useEffect(() => {
    setInputMode('pins');
  }, [mode]);

  // N16: see pendingKey below.
  const middleRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollToNoteRef = useRef(false);
  const pendingPinsRef = useRef<{ key: string; standing: boolean[] } | null>(null);

  // Derived — all memoised on frames so scoring only reruns when frames changes
  const scores = useMemo(() => calculateScores(frames), [frames]);
  // Every frame, not just the 10th — a complete 10th over empty earlier frames
  // is not a finished game and scores[9] would be null.
  const allComplete = useMemo(
    () => frames.every((_, i) => isFrameComplete(frames, i)),
    [frames],
  );
  const currentFrameComplete = useMemo(
    () => isFrameComplete(frames, currentFrame),
    [frames, currentFrame],
  );
  const available = useMemo(
    () => getAvailableChips(frames, currentFrame),
    [frames, currentFrame],
  );
  const runningTotal = useMemo(
    () => [...scores].reverse().find((s) => s !== null) ?? null,
    [scores],
  );
  const canDelete = useMemo(() => frames.some((f) => f.throws.length > 0), [frames]);

  // Series total — prior game scores passed in as comma-separated param
  const priorGameScores = priorScores
    ? priorScores.split(',').filter((s) => s !== '')
    : [];
  const priorTotal = priorGameScores.reduce((sum, s) => sum + (parseInt(s, 10) || 0), 0);
  const gameCount = priorGameScores.length + 1;
  const showSeries = gameCount > 1;
  const seriesTotal = priorTotal + (runningTotal ?? 0);

  // Max available score — Live + Pins mode only, not when complete
  const showMax = mode === 'live' && inputMode === 'pins' && !allComplete;
  const rawMax = useMemo(() => (showMax ? calculateMaxScore(frames) : null), [showMax, frames]);
  const maxScore = rawMax !== null ? Math.max(rawMax, runningTotal ?? 0) : null;

  // Strike streak
  const strikeStreak = useMemo(() => getStrikeStreak(frames), [frames]);
  const showStreak = strikeStreak >= 2;

  // Streak animation — fire on increment, instant clear on break
  useEffect(() => {
    const prev = prevStreakRef.current;
    prevStreakRef.current = strikeStreak;
    if (strikeStreak >= 2 && strikeStreak > prev) {
      streakAnim.value = 0;
      streakAnim.value = withSpring(1, { damping: 12, stiffness: 200 });
      // v2.1 P7: no second buzz here -- the strike itself already gave one.
    } else if (strikeStreak < 2) {
      streakAnim.value = 0;
    }
  }, [strikeStreak]);

  const streakAnimStyle = useAnimatedStyle(() => ({
    opacity: streakAnim.value,
    transform: [{ scale: 0.85 + 0.15 * streakAnim.value }],
  }));

  // ---- Actions ------------------------------------------------------------

  // v2.1 P7: every throw answers -- the ball that finishes the game gets a
  // success tap (instead of, not as well as, its own), a strike / spare gets
  // medium, a count gets light. Only a throw does this, so opening or
  // restoring a finished game stays quiet.
  function throwHaptic(newFrames: FrameData[], notation: string) {
    if (newFrames.every((_, i) => isFrameComplete(newFrames, i))) haptic.success();
    else hapticForThrow(notation);
  }

  function addThrow(chip: string) {
    if (currentFrameComplete) return;
    const newFrames = frames.map((f, i) =>
      i === currentFrame ? { ...f, throws: [...f.throws, chip] } : f
    );
    throwHaptic(newFrames, chip);
    setFrames(newFrames);
    setCurrentFrame(frameAfter(newFrames, currentFrame));
  }

  // S8: a fast double tap on Confirm lands its second tap on the NEXT ball's
  // fresh deck, in the same spot, and used to record a phantom "—". Ignored
  // only when it comes right after the last Confirm AND nothing (a pin, Strike,
  // Spare) was tapped in between; a real "9, then a miss" is never that fast.
  const lastConfirmRef = useRef(0);
  const deckTouchedRef = useRef(true);
  function confirmPins(notation: string, standing: boolean[]) {
    const now = Date.now();
    if (!deckTouchedRef.current && now - lastConfirmRef.current < DOUBLE_TAP_MS) return;
    lastConfirmRef.current = now;
    deckTouchedRef.current = false;
    pendingPinsRef.current = null;
    addThrowWithPins(notation, standing);
  }

  // Called by confirmPins — records both the notation and the raw pin state.
  function addThrowWithPins(notation: string, throwPinsStanding: boolean[]) {
    if (currentFrameComplete) return;
    const throwIdx = frames[currentFrame].throws.length;
    const newFrames = frames.map((f, i) => {
      if (i !== currentFrame) return f;
      const pinsStanding = [...(f.pinsStanding ?? [])];
      pinsStanding[throwIdx] = throwPinsStanding;
      return { ...f, throws: [...f.throws, notation], pinsStanding };
    });
    throwHaptic(newFrames, notation);
    setFrames(newFrames);
    setCurrentFrame(frameAfter(newFrames, currentFrame));
  }

  function deleteLastThrow() {
    haptic.select(); // v2.1 P7 (Keypad no longer fires its own)
    pendingPinsRef.current = null;
    // This frame's last ball, or -- when it has none yet -- the one before it.
    const fi = frames[currentFrame].throws.length > 0 ? currentFrame : currentFrame - 1;
    if (fi < 0) return;
    setFrames((prev) => prev.map((f, i) => (i === fi ? removeLastThrow(f) : f)));
    setCurrentFrame(fi);
  }

  // Phase 31B: tag the first ball of a frame as a miss (tap again to clear).
  function setMissTag(fi: number, tag: MissTag) {
    haptic.select();
    setFrames((prev) =>
      prev.map((f, i) => {
        if (i !== fi) return f;
        if (f.missTag === tag) {
          const { missTag: _drop, ...rest } = f;
          return rest;
        }
        return { ...f, missTag: tag };
      })
    );
  }

  function updateFrameNote(fi: number, note: string) {
    noteEditRef.current = true;
    setFrames((prev) =>
      prev.map((f, i) => (i === fi ? { ...f, note } : f))
    );
  }

  function updateThrowNote(fi: number, ti: number, note: string) {
    noteEditRef.current = true;
    setFrames((prev) =>
      prev.map((f, i) => {
        if (i !== fi) return f;
        return { ...f, throwNotes: { ...f.throwNotes, [ti]: note } };
      })
    );
  }

  async function handleDone() {
    // A fast double tap on the final-score card's Done must not write twice or
    // go back twice.
    if (savedRef.current) return;
    // Backstop: never persist a placeholder 0 over a game that has not scored out.
    if (scores[9] === null) {
      Alert.alert('Game not complete', 'Fill in every frame before saving.');
      return;
    }
    const result = {
      gameIndex: gameIdx,
      score: scores[9],
      frames,
      // N17: tagged so Log and History each take only the result they asked for.
      source: fromLog ? 'log' : 'history',
      token: token ?? null,
    };
    // Mark the save BEFORE the await, so a swipe-back during the write can't
    // raise the discard confirm under a screen that is about to close.
    savedRef.current = true;
    flushNoteWrite(); // a note typed just now is in the saved game before the hand-off
    try {
      await AsyncStorage.setItem(KEYS.FRAME_RESULT, JSON.stringify(result));
    } catch (e) {
      savedRef.current = false;
      console.error('[log-frames] saving frame result failed', e);
      Alert.alert("Couldn't save frames", 'Your frames were not saved. Tap Done to try again.');
      return;
    }
    haptic.tap();
    navigation.goBack();
  }

  // ---- Leaving the screen (26.3) -------------------------------------------
  // ONE discard confirm guards every way out: the header Cancel
  // button, the iOS swipe-back gesture (native-stack cancels the native dismiss
  // and routes it here), and any other pop. Done sets savedRef first so it is
  // never challenged. "Unsaved" means changed since the screen opened — so
  // backing out of History → Edit Frames without touching anything doesn't
  // warn about losing data that was never changed.
  // B2 cancel boundary is unchanged: a discard never writes KEYS.FRAME_RESULT,
  // so callers still infer "cancelled" from the key's absence.
  const savedRef = useRef(false);
  // P20: see the S24 writer below.
  const noteEditRef = useRef(false);
  const noteWriteRef = useRef<{ write: () => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  function cancelNoteWrite() {
    if (!noteWriteRef.current) return;
    clearTimeout(noteWriteRef.current.timer);
    noteWriteRef.current = null;
  }
  function flushNoteWrite() {
    const waiting = noteWriteRef.current;
    cancelNoteWrite();
    waiting?.write();
  }
  // Snapshot of the frames as the screen opened (lazy initial state: computed
  // once, on the first render, from the initial `frames`).
  const [initialFramesJson] = useState(() => framesKey(frames));
  const [hadFrames] = useState(() => frames.some((f) => f.throws.length > 0));
  const isDirty = useMemo(() => framesKey(frames) !== initialFramesJson, [frames, initialFramesJson]);

  // S24 writer: every change while open is saved (small payload; AsyncStorage
  // writes are queued in order). Back to the frames the screen opened with =
  // nothing unsaved, so the entry for this game is cleared.
  //
  // v2.1 P20: a throw is saved at once; typing a note waits for a 300 ms pause
  // (it used to write the whole game on every keystroke). The waiting write is
  // sent early when the app leaves the foreground, on Done and on unmount, and
  // dropped on Discard.
  useEffect(() => {
    const noteOnly = noteEditRef.current;
    noteEditRef.current = false;
    if (!fromLog || !gameId || !inProgressLoaded || savedRef.current) return;
    cancelNoteWrite(); // whatever was waiting is older than this
    if (isDirty) {
      const write = () => {
        void writeFramesInProgress({
          source: 'log',
          gameIndex: gameIdx,
          gameId,
          frames,
          updatedAt: new Date().toISOString(),
          ...currentOpenForm(), // A3-4: which night this is
        }).then(warnIfDraftNotSaved); // A10-11
      };
      if (noteOnly) {
        noteWriteRef.current = { write, timer: setTimeout(flushNoteWrite, 300) };
      } else {
        write();
      }
    } else {
      void clearFramesInProgress(gameId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frames, isDirty, inProgressLoaded, fromLog, gameIdx, gameId]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') flushNoteWrite();
    });
    return () => {
      sub.remove();
      flushNoteWrite();
    };
    // Once: both helpers only touch refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Nov 11 fix (SDK 58): Expo Router 58 ships its own usePreventRemove, where
  // prevention lives in router state. Re-dispatching `data.action` (the React
  // Navigation 7 pattern this was written against) is simply blocked again
  // while `isDirty` is still true -> the callback runs again -> dispatch ->
  // blocked... an endless loop: Done (savedRef true) and Discard never left
  // the screen, ✕ after Done looped too, and the app eventually aborted (Duo
  // crash log 2026-11-11 06:29). `repeat()` is the SDK 58 way: it turns the
  // prevention off, then re-dispatches the blocked action.
  usePreventRemove(isDirty, ({ repeat }) => {
    if (savedRef.current) {
      repeat();
      return;
    }
    // A9-15: "Discard frames?" read as if the saved game itself were lost.
    Alert.alert(
      hadFrames ? 'Discard changes?' : 'Discard frames?',
      hadFrames ? 'The game goes back to the frames it had before.' : 'The frames you entered will not be saved.',
      [
        { text: 'Keep editing', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            haptic.warning();
            // S24: a discarded game must not come back on the next open.
            // savedRef blocks the writer effect from re-saving it meanwhile.
            if (fromLog && gameId) {
              savedRef.current = true;
              cancelNoteWrite();
              void clearFramesInProgress(gameId);
            }
            repeat();
          },
        },
      ]
    );
  });

  // Header Cancel just asks to leave; usePreventRemove above decides whether
  // that needs the confirm (frames entered) or can go straight back (empty).
  const handleCancelRef = useRef<() => void>(() => {});
  handleCancelRef.current = () => {
    navigation.goBack();
  };

  // Header (Phase 28 WP2): ✕ leading and "Game N". Set once per screen and
  // never changed while the screen is open.
  // WP2's teal Done capsule (headerRight, shown at game over) was removed Nov 11
  // while chasing the game-over hang; the real cause turned out to be the leave
  // guard below. Done lives in the "Final score" card. Cancel goes through a
  // ref so the header never holds a stale closure.
  useLayoutEffect(() => {
    const gameNum = gameIndex !== undefined ? parseInt(gameIndex, 10) + 1 : '';
    navigation.setOptions({
      title: gameNum ? `Game ${gameNum}` : 'Log Frames',
      headerLeft: () => (
        <TouchableOpacity activeOpacity={0.6}
          onPress={() => handleCancelRef.current()}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={styles.headerIconBtn}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
        >
          <IconSymbol name="xmark" size={17} color={color.white} />
        </TouchableOpacity>
      ),
    });
  }, [navigation, gameIndex]);

  // ---- Render -------------------------------------------------------------

  const showThrowNoteBar =
    mode === 'live' && inputMode === 'quick' && !(allComplete && currentFrame === 9) && frames[currentFrame].throws.length > 0;

  // Compute PinDeck props once — used in render to avoid duplication.
  // null when the frame is complete, which falls the input area back to the
  // (fully disabled) chip bar so the layout height stays stable.
  const pinDeckProps = inputMode === 'pins' ? getPinDeckProps(frames, currentFrame) : null;
  // N16 (Phase 31A): tapped-but-unconfirmed pins for the current throw live
  // here too, so a rotation (new layout = PinDeck remount) keeps them.
  const pendingKey = `${currentFrame}-${frames[currentFrame].throws.length}`;
  const pendingPins = pendingPinsRef.current?.key === pendingKey ? pendingPinsRef.current.standing : null;

  function selectFrame(index: number) {
    if (index === currentFrame) return;
    pendingPinsRef.current = null;
    haptic.select();
    setCurrentFrame(index);
  }

  const isGameOver = allComplete && currentFrame === 9;
  // Phase 31B: miss tags show once the frame's first ball is in and wasn't a
  // strike -- as three chips when the window is tall enough (open portrait), as
  // one "Miss?" button in the Frame note row everywhere else (S18). The
  // final-score card has them too, for the 10th (A2-3).
  const firstBall = frames[currentFrame].throws[0];
  const canTagMiss = firstBall !== undefined && firstBall !== 'X';
  const showMissTags = !compact && canTagMiss;
  const missButton = compact && canTagMiss ? (
    <MissButton tag={frames[currentFrame].missTag ?? null} onTag={(t) => setMissTag(currentFrame, t)} />
  ) : null;
  // v2.1 P3: space held for the rows that come and go inside a frame.
  const reserveMissSlot = !compact;
  const reserveNoteSlot = mode === 'live' && inputMode === 'quick' && !isGameOver;

  // --- Pieces shared by every arrangement ---------------------------------

  const controls = (
    <View style={styles.controlsRow}>
      <View style={styles.controlCell}>
        <SegmentedControl
          segments={MODE_SEGMENTS}
          value={mode}
          onChange={(k) => setMode(k)}
          accessibilityLabel="Scoring mode"
        />
      </View>
      <View style={styles.controlCell}>
        <SegmentedControl
          segments={INPUT_SEGMENTS}
          value={inputMode}
          onChange={(k) => setInputMode(k)}
          accessibilityLabel="Input mode"
        />
      </View>
    </View>
  );

  const scorecard = (
    <Scorecard
      frames={frames}
      scores={scores}
      currentFrame={currentFrame}
      onSelect={selectFrame}
      tall={!compact}
    />
  );

  const streak = showStreak ? (
    <Animated.View
      style={[styles.streakBadge, wide && styles.streakBadgeWide, streakAnimStyle]}
      accessible
      accessibilityLabel={`${strikeStreak} strikes in a row`}
    >
      {/* A9-8: cover landscape has ~40pt here, so only the number. */}
      <Text style={styles.streakText} numberOfLines={1}>🔥 {strikeStreak}{wide ? '' : ' in a row'}</Text>
    </Animated.View>
  ) : null;

  // v2.1 P3: the strike-streak badge sits in the middle of the totals row
  // (shorter than the row, so the row never changes height). It used to sit
  // above the frame card and push the card down when a streak started.
  const totals = (
    <View style={styles.totalRow}>
      <View style={styles.totalLeft}>
        <Text style={styles.totalLabel}>Running total</Text>
        {showSeries && <Text style={styles.seriesText}>Series {seriesTotal}</Text>}
      </View>
      <View style={[styles.totalCenter, wide && styles.totalCenterWide]} pointerEvents="none">{streak}</View>
      <View style={styles.totalRight}>
        {maxScore !== null && <Text style={styles.maxLabel}>Max {maxScore}</Text>}
        <Text style={[styles.totalValue, allComplete && styles.totalValueFinal]}>
          {runningTotal !== null ? String(runningTotal) : '—'}
        </Text>
      </View>
    </View>
  );


  // S9: on a short window the note field opens below the visible strip, so the
  // strip scrolls to its end once the field has its place (the keyboard inset
  // alone doesn't help there: the field is hidden above the keyboard's top).
  function noteOpened() {
    scrollToNoteRef.current = true;
  }

  // The middle scrolls instead of overlapping when a short window can't fit
  // everything (Nov 10 Duo check F4: FRAME 1 / Running Total and Frame note /
  // Delete Last Throw collided on the cover screen).
  const middle = (
    <ScrollView
      ref={middleRef}
      style={styles.middle}
      contentContainerStyle={styles.middleContent}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      automaticallyAdjustKeyboardInsets
      showsVerticalScrollIndicator={false}
      onContentSizeChange={() => {
        if (!scrollToNoteRef.current) return;
        scrollToNoteRef.current = false;
        middleRef.current?.scrollToEnd({ animated: true });
      }}
    >
      {isGameOver ? (
        <View style={styles.completeCard}>
          <Text style={styles.completeTitle}>Final score</Text>
          <Text style={[styles.completeFinalScore, compact && styles.completeFinalScoreCompact]}>
            {scores[9]}
          </Text>
          <ScalePressable style={styles.doneButton} onPress={handleDone}>
            <Text style={styles.doneButtonText}>Done</Text>
          </ScalePressable>
          <FrameNoteField
            label="Frame 10 note"
            value={frames[9].note}
            onChange={(note) => updateFrameNote(9, note)}
            onOpened={noteOpened}
            trailing={missButton}
          />
        </View>
      ) : (
        <>
        {allComplete && (
          // N19 (Phase 31A): game is complete but an earlier frame is selected
          // (reviewing / fixing it) -- Done stays one tap away.
          <View style={styles.doneInline}>
            <Text style={styles.doneInlineText}>Final {scores[9]}</Text>
            <ScalePressable style={styles.doneInlineButton} onPress={handleDone}>
              <Text style={styles.doneButtonText}>Done</Text>
            </ScalePressable>
          </View>
        )}
        <ActiveFrameCard
          key={currentFrame}
          frame={frames[currentFrame]}
          frameIndex={currentFrame}
          onNoteChange={(note) => updateFrameNote(currentFrame, note)}
          onNoteOpened={noteOpened}
          missButton={missButton}
          compact={compact}
        />
        </>
      )}
      {/* v2.1 P3: the miss chips and the throw-note bar come and go within a
          frame. Their space is held for the whole game (open screen / Live +
          Quick), so the centred frame card above them stops jumping. */}
      <View style={reserveMissSlot ? styles.missSlot : undefined}>
      {showMissTags && (
        <View style={styles.missRow} accessibilityLabel="Tag this first ball as a miss">
          <Text style={styles.missLabel}>Miss?</Text>
          {MISS_TAGS.map((t) => {
            const on = frames[currentFrame].missTag === t;
            return (
              <TouchableOpacity activeOpacity={0.6}
                key={t}
                style={[styles.missChip, on && styles.missChipOn]}
                onPress={() => setMissTag(currentFrame, t)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
              >
                <Text style={[styles.missChipText, on && styles.missChipTextOn]} numberOfLines={1}>
                  {MISS_LABELS[t]}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
      </View>
      <View style={reserveNoteSlot ? styles.noteSlot : undefined}>
      {showThrowNoteBar && (
        <ThrowNoteBar
          key={`${currentFrame}-${frames[currentFrame].throws.length}`}
          frame={frames[currentFrame]}
          onThrowNoteChange={(ti, note) => updateThrowNote(currentFrame, ti, note)}
          onOpened={noteOpened}
        />
      )}
      </View>
    </ScrollView>
  );

  // Pins mode: delete-last-throw is its own row. Quick mode: the ⌫ key.
  const deleteRow = (
    <TouchableOpacity
      style={[styles.deleteRow, !canDelete && styles.deleteRowDisabled]}
      onPress={deleteLastThrow}
      disabled={!canDelete}
      activeOpacity={0.6}
      accessibilityRole="button"
    >
      <Text style={[styles.deleteRowText, !canDelete && styles.deleteRowTextDisabled]}>
        ⌫  Delete last throw
      </Text>
    </TouchableOpacity>
  );

  const pinDeck = pinDeckProps ? (
    <PinDeck
      key={`pd-${currentFrame}-${frames[currentFrame].throws.length}`}
      availablePins={pinDeckProps.availablePins}
      isFirstThrow={pinDeckProps.isFirstThrow}
      prevPinsStanding={pinDeckProps.prevPinsStanding}
      onConfirm={(ps, notation) => confirmPins(notation, ps)}
      initialStanding={pendingPins}
      onChange={(standing) => {
        deckTouchedRef.current = true;
        pendingPinsRef.current = { key: pendingKey, standing };
      }}
      compact={compact}
      side={wide}
    />
  ) : null;

  // Quick mode, or a finished game in Pins mode (keys all disabled, ⌫ live).
  const keypad = (
    <Keypad
      columns={narrow ? 7 : 4}
      available={currentFrameComplete ? new Set<string>() : available}
      canDelete={canDelete}
      onKey={addThrow}
      onDelete={deleteLastThrow}
      keyHeight={narrow ? 48 : wide ? 46 : 60}
    />
  );

  // Each band pads itself by the side insets, so the grey input panel and the
  // hairlines run edge to edge while the content clears the Duo's rail and
  // status column (Nov 10 check: the grey panel stopped short of the rail).
  const side = useSideInsets();
  const padSides = { paddingLeft: side.left, paddingRight: side.right };

  // --- Cover landscape: input on the left, frame info on the right ---------
  if (wide) {
    // Nov 11 (Marcus's cover-landscape screenshots): the side inset REPLACED the
    // 12pt base padding, and in cover landscape the right inset is 0 (the rail
    // and camera are on the left), so the toggles, scorecard and info column ran
    // into the right screen edge. Base padding + inset on both sides.
    const widePad = { paddingLeft: 12 + side.left, paddingRight: 12 + side.right };
    return (
      <View style={styles.container}>
        <View style={[styles.wideTop, widePad]}>
          {controls}
          {scorecard}
        </View>
        {/* The info column's hairlines run to the screen edge (square bands may
            bleed -- the iOS list look); its content keeps the inset. Nov 11:
            stopping the column 12pt short made it read as cut off. */}
        <View style={[styles.wideBody, { paddingLeft: side.left, paddingBottom: insets.bottom + 8 }]}>
          <View style={styles.wideInput}>
            {pinDeck ?? <View style={styles.wideKeypad}>{keypad}</View>}
          </View>
          <View style={styles.wideInfo}>
            <View style={{ paddingRight: side.right }}>{totals}</View>
            <View style={[styles.middleWrap, { paddingRight: side.right }]}>{middle}</View>
            {pinDeck && <View style={{ paddingRight: side.right }}>{deleteRow}</View>}
          </View>
        </View>
      </View>
    );
  }

  // --- Portrait stack (cover portrait, phones, open screen) ----------------
  // Log Frames has no tab bar, so on the Duo's cover screen the right 84pt
  // column only holds the clock (y 75-160, measured Nov 10). The top band --
  // the two toggles and the running total -- stays clear of it; everything
  // from the scorecard down uses the full width (scorecard cells ~43pt
  // instead of ~34, wider Strike / Confirm and keypad).
  return (
    <View style={styles.container}>
      {/* A9-7: base padding PLUS the inset, as in cover landscape -- the inset
          alone put the toggles against the screen edge. */}
      <View style={[styles.top, { paddingLeft: 12 + side.left, paddingRight: 12 + side.right }]}>{controls}</View>
      <View style={padSides}>{totals}</View>
      <View style={styles.scorecardBand}>{scorecard}</View>
      <View style={styles.middleWrap}>{middle}</View>
      {pinDeck ? (
        <>
          {deleteRow}
          <View style={[styles.inputArea, { paddingBottom: insets.bottom + 8 }]}>{pinDeck}</View>
        </>
      ) : (
        <View style={[styles.inputArea, styles.keypadArea, { paddingBottom: insets.bottom + 8 }]}>
          {keypad}
        </View>
      )}
    </View>
  );
}

// Phase 28 WP6: on the open screen in landscape, Log Frames | Stats. Open
// portrait gives Log Frames the whole screen (spec); the cover screen and
// phones show Log Frames alone. LogFramesBody keeps its place in the tree in
// every case, so a game in progress survives fold / unfold / rotate.
export default function LogFramesScreen() {
  const { layout } = useLayoutClass();
  return (
    <SplitPages
      split={layout === 'splitSideBySide'}
      primary={<LogFramesBody />}
      secondary={<StatsPage embedded />}
    />
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000000' },

  // Phase 28 WP2 arrangement
  middleWrap: { flex: 1 },
  scorecardBand: { paddingHorizontal: 8, paddingTop: 10 },
  top: { paddingHorizontal: 12, paddingTop: 10, gap: 10, paddingBottom: 10 },
  controlsRow: { flexDirection: 'row', gap: 10 },
  controlCell: { flex: 1 },
  middle: { flex: 1 },
  middleContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 8 },
  inputArea: {
    backgroundColor: '#1C1C1E',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
  },
  keypadArea: { paddingTop: 10, paddingHorizontal: 10 },
  wideTop: { paddingHorizontal: 12, paddingTop: 8, gap: 8, paddingBottom: 8 },
  wideBody: { flex: 1, flexDirection: 'row' },
  wideInput: { justifyContent: 'center', paddingHorizontal: 4 },
  wideKeypad: { width: 300, paddingHorizontal: 8 },
  wideInfo: {
    flex: 1,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: '#38383A',
  },

  // Header buttons
  headerIconBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },

  // Total row
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#38383A',
  },
  totalLeft: { flexShrink: 0 },
  totalCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  totalCenterWide: { paddingHorizontal: 0 },
  totalRight: { alignItems: 'flex-end', flexShrink: 0 },
  totalLabel: { fontSize: 13, color: '#8E8E93', fontWeight: '500' },
  totalValue: { fontSize: 22, fontWeight: '300', color: '#FFFFFF', fontVariant: ['tabular-nums'] },
  totalValueFinal: { color: '#00CEC9' },
  maxLabel: { fontSize: 12, fontWeight: '500', color: '#8E8E93', textAlign: 'right', fontVariant: ['tabular-nums'] },
  seriesText: { fontSize: 12, fontWeight: '500', color: '#8E8E93', marginTop: 2, fontVariant: ['tabular-nums'] },

  // Strike streak badge
  streakBadge: {
    alignSelf: 'center',
    paddingVertical: 5,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: '#2C2C2E',
  },
  streakBadgeWide: { paddingHorizontal: 6 },
  streakText: { fontSize: 13, fontWeight: '600', color: '#FFD60A' },

  // Active frame card
  activeCard: { alignItems: 'center', gap: 20, width: '100%' },
  activeFrameLabel: { fontSize: 13, fontWeight: '500', color: '#8E8E93' },
  activeSlotsRow: { flexDirection: 'row', gap: 16 },
  activeSlot: {
    width: 80, height: 80, borderRadius: 14,
    backgroundColor: '#2C2C2E', alignItems: 'center', justifyContent: 'center',
  },
  activeSlotCompact: { width: 44, height: 44, borderRadius: 10 },
  activeSlotTextCompact: { fontSize: 22, fontWeight: '300' },
  activeStrikeTextCompact: { fontSize: 22 },
  activeSlotNext: { borderWidth: 1.5, borderColor: '#00CEC9', backgroundColor: 'transparent' },
  activeCardTight: { gap: 6, alignItems: 'stretch' },
  // flexWrap: in cover landscape the info column is ~160pt, so "Frame N · ball k"
  // drops under the slots instead of being cut off (Nov 11 screenshot).
  activeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 14, rowGap: 4, alignSelf: 'stretch' },
  activeSlotsRowCompact: { flexDirection: 'row', gap: 8 },
  activeRowLabel: { fontSize: 15, color: '#8E8E93', fontWeight: '400' },
  activeSlotFilled: { backgroundColor: '#1C1C1E' },
  activeSlotText: { fontSize: 40, fontWeight: '200', color: '#FFFFFF' },
  activeSlotEmpty: { color: '#38383A' },
  activeStrikeText: { color: '#00CEC9', fontSize: 44 },

  // Frame note (inside active card)
  frameNoteWrapper: {
    width: '100%',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
    paddingTop: 4,
  },
  frameNoteRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  frameNoteToggle: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 44, // v2.1 P5
  },
  frameNoteLabel: { fontSize: 13, color: '#8E8E93', fontWeight: '500' },
  frameNoteInput: {
    fontSize: 14,
    color: '#FFFFFF',
    paddingVertical: 8,
    paddingHorizontal: 0,
    minHeight: 36,
  },

  // Complete card
  completeCard: { alignItems: 'center', gap: 8 },
  completeTitle: { fontSize: 15, color: '#8E8E93', fontWeight: '500' },
  completeFinalScore: { fontSize: 80, fontWeight: '200', color: '#00CEC9' },
  completeFinalScoreCompact: { fontSize: 60 },
  doneButton: {
    marginTop: 16,
    backgroundColor: '#00CEC9',
    borderRadius: 999,
    paddingVertical: 14,
    paddingHorizontal: 48,
  },
  doneButtonText: { fontSize: 17, fontWeight: '600', color: '#000000' },
  missSlot: { minHeight: 52 },
  noteSlot: { minHeight: 45 },
  missRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' },
  missLabel: { fontSize: 13, color: '#8E8E93', marginRight: 2 },
  missChip: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#2C2C2E',
    justifyContent: 'center',
  },
  missChipOn: { backgroundColor: '#FF9F0A' },
  missChipText: { fontSize: 15, color: '#FFFFFF' },
  missChipTextOn: { color: '#000000', fontWeight: '600' },
  doneInline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1C1C1E',
    borderRadius: 13,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 8,
    marginBottom: 8,
  },
  doneInlineText: { fontSize: 15, fontWeight: '600', color: '#FFFFFF' },
  doneInlineButton: {
    backgroundColor: '#00CEC9',
    borderRadius: 999,
    minHeight: 44,
    paddingHorizontal: 24,
    justifyContent: 'center',
  },

  // Per-throw note bar (Live mode)
  throwNoteBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
    backgroundColor: '#000000',
    paddingHorizontal: 16,
  },
  throwNoteToggle: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 44, // v2.1 P5
  },
  throwNoteLabel: { fontSize: 13, color: '#8E8E93', fontWeight: '500' },
  throwNoteInput: {
    fontSize: 14,
    color: '#FFFFFF',
    paddingVertical: 8,
    paddingBottom: 12,
    minHeight: 36,
  },

  // Delete row
  deleteRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 44, // S17
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
    backgroundColor: '#000000',
  },
  deleteRowDisabled: { opacity: 0.3 },
  deleteRowText: { fontSize: 15, fontWeight: '600', color: '#FF453A' },
  deleteRowTextDisabled: { color: '#8E8E93' },

});
