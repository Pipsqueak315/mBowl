import { useState, useLayoutEffect, useEffect, useRef, useMemo } from 'react';
import {
  AppState,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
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
import { IconSymbol } from '@/components/ui/icon-symbol';
import ScalePressable from '@/components/ScalePressable';
import PinDeck from '@/components/PinDeck';
import { MISS_TAGS, MISS_LABELS, isMissTag } from '@/src/extras';
import type { MissTag } from '@/src/types';
import SegmentedControl from '@/components/v2/SegmentedControl';
import Scorecard from '@/components/v2/Scorecard';
import Keypad from '@/components/v2/Keypad';
import { useLayoutClass } from '@/src/v2/layout';
import { useSideInsets } from '@/src/v2/page';
import SplitPages from '@/components/v2/SplitPages';
import StatsPage from '@/components/pages/StatsPage';
import { color } from '@/src/v2/theme';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ThrowVal = string; // 'X' | '/' | '—' | '0'-'9'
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
const ALL_UP: boolean[] = Array(10).fill(true);

// ---------------------------------------------------------------------------
// Score calculation
// ---------------------------------------------------------------------------

function pinVal(t: ThrowVal, prevPins: number): number {
  if (t === 'X') return 10;
  if (t === '/') return 10 - prevPins;
  if (t === '—') return 0;
  return parseInt(t, 10) || 0;
}

function framesToPins(frames: FrameData[]): number[] {
  const pins: number[] = [];
  for (const f of frames) {
    for (const t of f.throws) {
      pins.push(pinVal(t, pins[pins.length - 1] ?? 0));
    }
  }
  return pins;
}

function isFrameComplete(frames: FrameData[], fi: number): boolean {
  const throws = frames[fi].throws;
  if (throws.length === 0) return false;
  if (fi < 9) return throws[0] === 'X' || throws.length >= 2;
  if (throws.length < 2) return false;
  if (throws[0] !== 'X' && throws[1] !== '/') return true;
  return throws.length >= 3;
}

function calculateScores(frames: FrameData[]): (number | null)[] {
  const pins = framesToPins(frames);
  const raw: (number | null)[] = [];
  let pi = 0;

  for (let fi = 0; fi < 10; fi++) {
    const { throws } = frames[fi];
    if (throws.length === 0) { raw.push(null); continue; }

    if (fi === 9) {
      if (isFrameComplete(frames, 9)) {
        let s = 0;
        for (let j = 0; j < throws.length; j++) s += pins[pi + j] ?? 0;
        raw.push(s);
      } else { raw.push(null); }
      pi += throws.length;
    } else if (throws[0] === 'X') {
      const b1 = pins[pi + 1], b2 = pins[pi + 2];
      raw.push(b1 !== undefined && b2 !== undefined ? 10 + b1 + b2 : null);
      pi += 1;
    } else if (throws.length >= 2 && throws[1] === '/') {
      const bonus = pins[pi + 2];
      raw.push(bonus !== undefined ? 10 + bonus : null);
      pi += 2;
    } else if (throws.length >= 2) {
      raw.push(pins[pi] + pins[pi + 1]);
      pi += 2;
    } else {
      raw.push(null);
      pi += throws.length;
    }
  }

  const cum: (number | null)[] = [];
  let running = 0, blocked = false;
  for (let i = 0; i < 10; i++) {
    if (blocked || raw[i] === null) { blocked = true; cum.push(null); }
    else { running += raw[i]!; cum.push(running); }
  }
  return cum;
}

// ---------------------------------------------------------------------------
// Max score calculation
// ---------------------------------------------------------------------------

// Fill every remaining throw with the best possible result.
// Frames 1–9: unfilled throw 1 → strike; partial frame → spare.
// 10th frame: fill remaining slots with strikes (or spare where applicable).
function buildMaxFrames(frames: FrameData[]): FrameData[] {
  return frames.map((f, fi) => {
    const throws = f.throws;
    if (fi < 9) {
      if (throws.length === 0) return { ...f, throws: ['X'] };
      if (throws.length === 1 && throws[0] !== 'X') return { ...f, throws: [...throws, '/'] };
      return f;
    }
    // 10th frame
    if (throws.length === 0) return { ...f, throws: ['X', 'X', 'X'] };
    if (throws.length === 1) {
      if (throws[0] === 'X') return { ...f, throws: ['X', 'X', 'X'] };
      return { ...f, throws: [...throws, '/', 'X'] };
    }
    if (throws.length === 2) {
      const [t1, t2] = throws;
      if (t1 === 'X' && t2 === 'X') return { ...f, throws: [...throws, 'X'] };
      if (t1 === 'X') return { ...f, throws: [...throws, '/'] }; // spare remaining pins
      if (t2 === '/') return { ...f, throws: [...throws, 'X'] };
      return f; // open frame in 10th — no bonus ball earned
    }
    return f; // 3 throws = complete
  });
}

function calculateMaxScore(frames: FrameData[]): number {
  const filled = buildMaxFrames(frames);
  const s = calculateScores(filled);
  return s[9] ?? 0;
}

// ---------------------------------------------------------------------------
// Strike streak
// ---------------------------------------------------------------------------

// Count consecutive 'X' throws ending at the most recently thrown ball.
// Walk frames backward from the last frame that has any throws; an empty
// (skipped) frame is a gap that ends the streak, as does any non-strike
// throw. The 10th frame's multiple strikes each count.
function getStrikeStreak(frames: FrameData[]): number {
  let lastPlayed = -1;
  for (let fi = 9; fi >= 0; fi--) {
    if (frames[fi].throws.length > 0) { lastPlayed = fi; break; }
  }
  if (lastPlayed === -1) return 0;

  let streak = 0;
  for (let fi = lastPlayed; fi >= 0; fi--) {
    const throws = frames[fi].throws;
    if (throws.length === 0) break; // skipped frame → gap → streak ends
    let broke = false;
    for (let ti = throws.length - 1; ti >= 0; ti--) {
      if (throws[ti] === 'X') streak++;
      else { broke = true; break; }
    }
    if (broke) break;
  }
  return streak;
}

// ---------------------------------------------------------------------------
// Chip availability
// ---------------------------------------------------------------------------

// Count chips for a 2nd/3rd ball at a partial rack: only counts strictly below
// the pins left are valid — clearing them all is a spare, entered via '/'.
function countChipsBelow(pinsLeft: number): string[] {
  const avail: string[] = ['/', '—'];
  for (let i = 0; i < pinsLeft; i++) avail.push(String(i));
  return avail;
}

function getAvailableChips(frames: FrameData[], fi: number): Set<string> {
  // A complete frame takes no further throws — 10th included.
  if (isFrameComplete(frames, fi)) return new Set();

  const { throws } = frames[fi];
  const ti = throws.length;
  const is10th = fi === 9;

  if (!is10th) {
    if (ti === 0) return new Set(['X', '—', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
    const t1Pins = throws[0] === '—' ? 0 : parseInt(throws[0], 10);
    return new Set(countChipsBelow(10 - t1Pins));
  }

  if (ti === 0) return new Set(['X', '—', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
  if (ti === 1) {
    const t1 = throws[0];
    if (t1 === 'X') return new Set(['X', '—', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
    const t1Pins = t1 === '—' ? 0 : parseInt(t1, 10);
    return new Set(countChipsBelow(10 - t1Pins));
  }
  const t1 = throws[0], t2 = throws[1];
  if (t1 === 'X' && t2 === 'X') return new Set(['X', '—', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
  if (t1 === 'X') {
    const t2Pins = t2 === '—' ? 0 : parseInt(t2, 10);
    return new Set(countChipsBelow(10 - t2Pins));
  }
  if (t2 === '/') return new Set(['X', '—', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
  return new Set();
}

// ---------------------------------------------------------------------------
// Pin deck helpers
// ---------------------------------------------------------------------------

// Synthesise a pinsStanding array from a chip-bar notation string.
// Used when throw N was entered via chip bar so we can still drive PinDeck
// correctly for throw N+1 (correct "/" detection, correct available-pin count).
function synthFromNotation(notation: string): boolean[] {
  if (notation === 'X') return Array(10).fill(false);       // all knocked
  if (notation === '—' || notation === '0') return ALL_UP;  // gutter
  const n = parseInt(notation, 10);
  if (isNaN(n)) return ALL_UP;
  // First n indices knocked (false), remaining standing (true)
  return Array.from({ length: 10 }, (_, i) => i >= n);
}

// Return the pinsStanding state after a specific throw, real or synthesised.
function getPinsAfterThrow(frame: FrameData, throwIdx: number): boolean[] {
  const actual = frame.pinsStanding?.[throwIdx];
  if (actual) return actual;
  return synthFromNotation(frame.throws[throwIdx]);
}

// Derive the PinDeck props for the CURRENT pending throw in a frame.
// Returns null when the frame is complete — there is no pending throw to enter.
function getPinDeckProps(
  frames: FrameData[],
  fi: number,
): { availablePins: boolean[]; isFirstThrow: boolean; prevPinsStanding: boolean[] | null } | null {
  if (isFrameComplete(frames, fi)) return null;

  const frame = frames[fi];
  const ti = frame.throws.length; // index of the throw about to be entered
  const is10th = fi === 9;

  if (!is10th) {
    if (ti === 0) return { availablePins: ALL_UP, isFirstThrow: true, prevPinsStanding: null };
    const prev = getPinsAfterThrow(frame, 0);
    return { availablePins: prev, isFirstThrow: false, prevPinsStanding: prev };
  }

  // ---- 10th frame ----
  if (ti === 0) return { availablePins: ALL_UP, isFirstThrow: true, prevPinsStanding: null };

  if (ti === 1) {
    if (frame.throws[0] === 'X') {
      // Strike on first ball → reset all 10 for second ball
      return { availablePins: ALL_UP, isFirstThrow: true, prevPinsStanding: null };
    }
    const prev = getPinsAfterThrow(frame, 0);
    return { availablePins: prev, isFirstThrow: false, prevPinsStanding: prev };
  }

  // ti === 2 (third ball in 10th)
  const t1 = frame.throws[0];
  const t2 = frame.throws[1];

  if (t1 === 'X' && t2 === 'X') {
    // Two strikes → reset all 10
    return { availablePins: ALL_UP, isFirstThrow: true, prevPinsStanding: null };
  }
  if (t1 === 'X') {
    // First was strike, second was not → third at remaining pins from second ball
    const prev = getPinsAfterThrow(frame, 1);
    return { availablePins: prev, isFirstThrow: false, prevPinsStanding: prev };
  }
  // First two formed a spare → reset all 10
  return { availablePins: ALL_UP, isFirstThrow: true, prevPinsStanding: null };
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

// Per-frame note toggle — rendered inside ActiveFrameCard, available in both modes
function FrameNoteField({
  value, onChange,
}: {
  value: string; onChange: (note: string) => void;
}) {
  // N16 (Phase 31A): a rotation remounts this card -- a note with text
  // reopens, so it never looks like it vanished.
  const [open, setOpen] = useState(() => value.trim() !== '');
  return (
    <View style={styles.frameNoteWrapper}>
      <TouchableOpacity activeOpacity={0.6} style={styles.frameNoteToggle} onPress={() => setOpen((v) => !v)}>
        <Text style={styles.frameNoteLabel}>Frame note</Text>
        <IconSymbol
          name={open ? 'chevron.up' : 'chevron.down'}
          size={13}
          color="#8E8E93"
        />
      </TouchableOpacity>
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
        />
      )}
    </View>
  );
}

function ActiveFrameCard({
  frame,
  frameIndex,
  onNoteChange,
  compact = false,
}: {
  frame: FrameData;
  frameIndex: number;
  onNoteChange: (note: string) => void;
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
        <FrameNoteField value={frame.note} onChange={onNoteChange} />
      </View>
    );
  }

  return (
    <View style={styles.activeCard}>
      <Text style={styles.activeFrameLabel}>Frame {frameIndex + 1}</Text>
      <View style={styles.activeSlotsRow}>{slots}</View>
      <FrameNoteField value={frame.note} onChange={onNoteChange} />
    </View>
  );
}

// Per-throw note — Live mode only, shown below active card
function ThrowNoteBar({
  frame,
  onThrowNoteChange,
}: {
  frame: FrameData;
  onThrowNoteChange: (ti: number, note: string) => void;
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
      <TouchableOpacity activeOpacity={0.6} style={styles.throwNoteToggle} onPress={() => setOpen((v) => !v)}>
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

// N24 (Phase 31A): the dirty check compares frames in a normal form, so
// adding then deleting a Pins throw (pinsStanding undefined -> [] ) or typing
// then clearing a note reads as "unchanged" -- no spurious Discard prompt.
function framesKey(frames: FrameData[]): string {
  return JSON.stringify(
    frames.map((f) => {
      const ps = (f.pinsStanding ?? []).slice(0, f.throws.length);
      const notes: Record<string, string> = {};
      for (const [k, v] of Object.entries(f.throwNotes ?? {})) {
        if (v) notes[k] = v;
      }
      return {
        t: f.throws,
        n: f.note ?? '',
        tn: notes,
        p: ps.some((x) => x != null) ? ps.map((x) => x ?? null) : null,
        m: f.missTag ?? null,
      };
    })
  );
}

// Phase 31B: a miss tag belongs to a non-strike first ball; once that ball
// is deleted (or the frame is now a strike) the tag goes too.
function dropTagIfNoFirstBall(f: FrameData): FrameData {
  if (!f.missTag) return f;
  if (f.throws.length > 0 && f.throws[0] !== 'X') return f;
  const { missTag: _drop, ...rest } = f;
  return rest;
}

function emptyFrames(): FrameData[] {
  return Array.from({ length: 10 }, () => ({ throws: [], note: '', throwNotes: {} }));
}

function throwEntriesToFrameData(entries: ThrowEntry[]): FrameData[] {
  const result = emptyFrames();
  for (let i = 0; i < Math.min(entries.length, 10); i++) {
    const e = entries[i];
    result[i] = {
      throws: e.throws ?? [],
      note: e.note ?? '',
      throwNotes: e.throwNotes ?? {},
      pinsStanding: e.pinsStanding ?? undefined,
      ...(isMissTag(e.missTag) ? { missTag: e.missTag } : {}),
    };
  }
  return result;
}

// Return the index of the first incomplete frame (for positioning cursor after pre-load).
function firstIncompleteFrame(frames: FrameData[]): number {
  for (let i = 0; i < 10; i++) {
    if (!isFrameComplete(frames, i)) return i;
  }
  return 9;
}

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
    if (isFrameComplete(newFrames, currentFrame) && currentFrame < 9) {
      setCurrentFrame((p) => p + 1);
    }
  }

  // Called by PinDeck.onConfirm — records both the notation and the raw pin state.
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
    if (isFrameComplete(newFrames, currentFrame) && currentFrame < 9) {
      setCurrentFrame((p) => p + 1);
    }
  }

  function deleteLastThrow() {
    haptic.select(); // v2.1 P7 (Keypad no longer fires its own)
    pendingPinsRef.current = null;
    if (frames[currentFrame].throws.length > 0) {
      setFrames((prev) =>
        prev.map((f, i) => {
          if (i !== currentFrame) return f;
          return dropTagIfNoFirstBall({
            ...f,
            throws: f.throws.slice(0, -1),
            pinsStanding: f.pinsStanding?.slice(0, f.throws.length - 1),
          });
        })
      );
    } else if (currentFrame > 0) {
      const prevFi = currentFrame - 1;
      setFrames((prev) =>
        prev.map((f, i) => {
          if (i !== prevFi) return f;
          return dropTagIfNoFirstBall({
            ...f,
            throws: f.throws.slice(0, -1),
            pinsStanding: f.pinsStanding?.slice(0, f.throws.length - 1),
          });
        })
      );
      setCurrentFrame(prevFi);
    }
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
  // ONE "Discard Frames?" confirm guards every way out: the header Cancel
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
        });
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
    Alert.alert(
      'Discard frames?',
      'Your frame data will not be saved.',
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
  // strike. Not on the cover screen in portrait (too tight); there, tag later
  // on the open screen or in History -> Edit Frames.
  const firstBall = frames[currentFrame].throws[0];
  const showMissTags = !compact && !isGameOver && firstBall !== undefined && firstBall !== 'X';
  // v2.1 P3: space held for the rows that come and go inside a frame.
  const reserveMissSlot = !compact && !isGameOver;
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
    <Animated.View style={[styles.streakBadge, streakAnimStyle]}>
      <Text style={styles.streakText} numberOfLines={1}>🔥 {strikeStreak} in a row</Text>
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
      <View style={styles.totalCenter} pointerEvents="none">{streak}</View>
      <View style={styles.totalRight}>
        {maxScore !== null && <Text style={styles.maxLabel}>Max {maxScore}</Text>}
        <Text style={[styles.totalValue, allComplete && styles.totalValueFinal]}>
          {runningTotal !== null ? String(runningTotal) : '—'}
        </Text>
      </View>
    </View>
  );


  // The middle scrolls instead of overlapping when a short window can't fit
  // everything (Nov 10 Duo check F4: FRAME 1 / Running Total and Frame note /
  // Delete Last Throw collided on the cover screen).
  const middle = (
    <ScrollView
      style={styles.middle}
      contentContainerStyle={styles.middleContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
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
      onConfirm={(ps, notation) => {
        pendingPinsRef.current = null;
        addThrowWithPins(notation, ps);
      }}
      initialStanding={pendingPins}
      onChange={(standing) => {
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
      <View style={[styles.top, padSides]}>{controls}</View>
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
  frameNoteToggle: {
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
    borderRadius: 13,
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
    borderRadius: 10,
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
    paddingVertical: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
    backgroundColor: '#000000',
  },
  deleteRowDisabled: { opacity: 0.3 },
  deleteRowText: { fontSize: 15, fontWeight: '600', color: '#FF453A' },
  deleteRowTextDisabled: { color: '#8E8E93' },

});
