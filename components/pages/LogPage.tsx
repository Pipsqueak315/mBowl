import { animateNextLayout } from '@/src/v2/motion';
import { framesParam } from '@/src/framesParam';
import { useState, useLayoutEffect, useEffect, useRef, useCallback } from 'react';
import SettingsSheet from '@/components/v2/SettingsSheet';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TextInput,
  Keyboard,
  Alert,
  AppState,
} from 'react-native';
import { useSideInsets } from '@/src/v2/page';
import SwipeRow, { closeOpenSwipeRow } from '@/components/v2/SwipeRow';
import DateRow from '@/components/v2/DateRow';
import EditableField from '@/components/v2/EditableField';
import { confirmDestructive } from '@/src/confirm';
import { warnIfDraftNotSaved } from '@/src/draftWarning';
import { framedScore, sameThrows } from '@/src/scoring';
import { color, motion } from '@/src/v2/theme';
import Animated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { useNavigation, useFocusEffect } from 'expo-router/react-navigation';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useIsFocused } from 'expo-router';
import { haptic } from '@/src/haptics';

import HeaderIconButton from '@/components/v2/HeaderIconButton';
import { IconSymbol } from '@/components/ui/icon-symbol';
import ScalePressable from '@/components/ScalePressable';
import { FrameGrid } from '@/components/FrameGrid';
import SegmentedControl from '@/components/v2/SegmentedControl';
import { useLayoutClass } from '@/src/v2/layout';
import {
  readSessionsResult,
  readSessions,
  writeSessions,
  revertSessionsCache,
  readBalls,
  readDraft,
  writeDraft,
  readSettings,
  readFramesInProgress,
  clearFramesInProgress,
  draftKeyState,
  KEYS,
} from '@/src/storage';
import { writeBackup } from '@/src/backup';
import { notifyDataChanged, onDataChanged } from '@/src/dataEvents';
import GameExtrasFields from '@/components/GameExtrasFields';
import {
  DEFAULT_HOUSE,
  DRILL_LABELS,
  DRILL_TARGETS,
  emptyDrill,
  drillShots,
  gameExtrasFromForm,
  gameExtrasHaveContent,
  gameExtrasInvalid,
  lastHouse,
  normalizeDrill,
  startHere,
  isCondition,
} from '@/src/extras';
import {
  notifyDraftChanged,
  onLiveGameRequest,
  hasLiveGameRequest,
  clearLiveGameRequest,
  firstUnscoredGame,
} from '@/src/v2/liveGame';
import type { ThrowEntry, Ball, DraftData, Settings, Session, LaneCondition, DrillCounts, DrillTarget } from '@/src/types';
import { formDateStep, formatDayDate, shouldAskAboutDate, toISODate, weekFor } from '@/src/dates';
import {
  CONDITION_SEGMENTS,
  MADE_CUT_SEGMENTS,
  SESSION_TYPE_SEGMENTS,
  cleanScore,
  pickerBalls,
  type MadeCut,
  type SessionType,
} from '@/src/sessionForm';
import StrengthDots from '@/components/v2/StrengthDots';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeGame(): Game {
  return { id: String(Date.now() + Math.random()), score: '', ball: '', notes: '' };
}

// Does this draft hold anything a user would want restored? Date and week are
// auto-initialised on mount/reset, so they are NOT content — a form carrying
// only those is the empty skeleton. The auto-save effect uses this to refuse
// persisting an empty draft, which is the single guard behind S5 and S6:
//   S5 — post-submit resetForm() must not recreate a phantom empty draft.
//   S6 — mount setWeek() must not overwrite the real persisted draft (still in
//        pendingDraft memory) with the empty form while Resume is pending.
// Returning false here makes auto-save SKIP (never writeDraft(null)), so an
// existing persisted draft is preserved, not deleted.
function draftHasContent(d: DraftData): boolean {
  if (d.opponent?.trim()) return true;
  if (d.sessionNotes?.trim()) return true;
  if (d.tournamentName?.trim()) return true;
  if (d.tournamentFormat?.trim()) return true;
  if (d.tournamentPattern?.trim()) return true;
  if (d.placement?.trim()) return true;
  if (d.madeCut && d.madeCut !== 'N/A') return true;
  if (d.sessionType && d.sessionType !== 'league') return true;
  for (const g of d.games ?? []) {
    if (g.score) return true;
    if (g.ball) return true;
    if (g.notes?.trim()) return true;
    if (g.frames && g.frames.length > 0) return true;
    if (gameExtrasHaveContent(g)) return true; // Phase 31B
  }
  // Phase 31B: a lane condition or a drill shot is content; the house is not
  // (it is pre-filled from the last session).
  if (d.condition) return true;
  if (drillShots(d.drill) > 0) return true;
  return false;
}

// F7 (Nov 15): does the form hold anything tied to the night it was bowled --
// a score, ball, frames, game or session notes? Typing only the opponent (or
// the session type / tournament name) a day early to get ahead is prep, not
// bowling, so S19's date/week refresh may still move that form's date to today.
function draftHasGameContent(d: Pick<DraftData, 'games' | 'sessionNotes' | 'drill'>): boolean {
  if (d.sessionNotes?.trim()) return true;
  if (drillShots(d.drill) > 0) return true; // Phase 31B: drill shots belong to their night
  for (const g of d.games ?? []) {
    if (g.score || g.ball || g.notes?.trim()) return true;
    if (g.frames && g.frames.length > 0) return true;
    if (gameExtrasHaveContent(g)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Game = {
  id: string; score: string; ball: string; notes: string; frames?: ThrowEntry[]; calculatedScore?: number;
  // Phase 31B (optional form strings)
  speed?: string; feet?: string; target?: string; switchFrame?: string; switchBall?: string;
};
type GameField = 'score' | 'ball' | 'notes' | 'speed' | 'feet' | 'target' | 'switchFrame' | 'switchBall';

const DRILL_SEGMENTS = [
  { key: 'tenPin', label: '10 pin' },
  { key: 'sevenPin', label: '7 pin' },
  { key: 'single', label: 'Single' },
  { key: 'multi', label: 'Multi' },
] as const satisfies readonly { key: DrillTarget; label: string }[];

type GameRowProps = {
  game: Game;
  index: number;
  onChange: (field: GameField, value: string) => void;
  onPickBall: () => void;
  onPickSwitchBall: () => void;
  history: Session[];
  onLogFrames: () => void;
  /** v2.1 P1: true when Marcus already chose to keep this score over the calculated one (asked once). */
  isOverrideAccepted: (score: string) => boolean;
  onAcceptOverride: (score: string) => void;
  /** Undefined while it's the only game. */
  onRemove?: () => void;
  /** Edge-to-edge card background (Phase 28 polish): corner + padding styles. */
  cardStyle?: import('react-native').StyleProp<import('react-native').ViewStyle>;
};

function GameRow({ game, index, onChange, onPickBall, onPickSwitchBall, history, onLogFrames, isOverrideAccepted, onAcceptOverride, onRemove, cardStyle }: GameRowProps) {
  function handleScoreEndEditing() {
    // S12: a framed game can't lose its score (it would drop out of half the
    // stats). Cleared by accident -> the frames' own score comes back.
    if (game.score === '') {
      const framed = game.calculatedScore ?? framedScore(game.frames);
      if (framed != null) onChange('score', String(framed));
      return;
    }
    if (game.calculatedScore === undefined) return;
    const entered = parseInt(game.score, 10);
    if (isNaN(entered) || entered === game.calculatedScore) return;
    if (isOverrideAccepted(game.score)) return; // v2.1: asked once, like the Edit sheet
    Alert.alert(
      'Override calculated score?',
      `This game has a calculated score of ${game.calculatedScore} from frame data. Replace with ${entered}?`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => onChange('score', String(game.calculatedScore)) },
        { text: 'Override', style: 'destructive', onPress: () => onAcceptOverride(game.score) },
      ]
    );
  }

  return (
    <View style={[styles.gameCard, cardStyle]}>
      <Text
        style={styles.gameLabel}
        // P37: the swipe action, for VoiceOver
        accessibilityActions={onRemove ? [{ name: 'remove', label: 'Remove game' }] : undefined}
        onAccessibilityAction={(e: { nativeEvent: { actionName: string } }) => {
          if (e.nativeEvent.actionName === 'remove') onRemove?.();
        }}
      >
        Game {index + 1}
      </Text>

      {/* Score */}
      <EditableField
        row
        label="Score"
        accessibilityLabel={`Game ${index + 1} score`}
        labelStyle={styles.fieldLabel}
        inputStyle={styles.scoreInput}
        value={game.score}
        onChangeText={(v: string) => onChange('score', cleanScore(v))}
        onEndEditing={handleScoreEndEditing}
        keyboardType="number-pad"
        placeholder="—"
        placeholderTextColor="#48484A"
        maxLength={3}
        returnKeyType="done"
        selectTextOnFocus
      />

      {/* Ball */}
      <TouchableOpacity activeOpacity={0.6} style={styles.ballRow} onPress={onPickBall}>
        <Text style={styles.fieldLabel}>Ball</Text>
        <Text style={game.ball ? styles.fieldValueTeal : styles.fieldValueDim}>
          {game.ball || 'Select...'}
        </Text>
      </TouchableOpacity>

      {/* Phase 31B: line, speed, ball switch (collapsed) + "start here" */}
      <GameExtrasFields
        value={game}
        onChange={(f, v) => onChange(f, v)}
        onPickSwitchBall={onPickSwitchBall}
        startHere={game.ball ? startHere(history, game.ball) : null}
        ballName={game.ball}
      />

      {/* Inline mini scorecard — shown when frame data exists */}
      {game.frames && game.frames.length > 0 && (
        <View style={styles.miniScorecardWrapper}>
          <FrameGrid frames={game.frames} variant="compact" />
        </View>
      )}

      {/* Log / Edit Frames button */}
      <TouchableOpacity activeOpacity={0.6}
        style={styles.logFramesButton}
        onPress={onLogFrames}
      >
        <View>
          <Text style={styles.logFramesText}>
            {game.frames && game.frames.length > 0 ? 'Edit frames' : 'Log frames'}
          </Text>
          <Text style={styles.logFramesStatus}>
            {game.frames && game.frames.length > 0 ? 'Frames logged' : 'No frames yet'}
          </Text>
        </View>
        <IconSymbol name="chevron.right" size={14} color="#8E8E93" />
      </TouchableOpacity>

      {/* Game notes */}
      <TextInput
        style={styles.gameNotesInput}
        value={game.notes}
        onChangeText={(v) => onChange('notes', v)}
        placeholder="Game notes"
        placeholderTextColor="#48484A"
        multiline
      />
    </View>
  );
}

/** v2.1 P2: the Resume card starts this far below its resting place. */
const RESUME_SHEET_START = 420;

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------

export default function LogPage() {
  // Phase 28: pad by the side safe areas so nothing sits under the Duo's tab
  // rail or status column (Nov 10 Duo check F1/F2).
  const sideInsets = useSideInsets();
  const navigation = useNavigation();
  const initialized = useRef(false);
  // Loaded settings, for the week suggestion (seasons) without a settings state
  const settingsRef = useRef<Settings | null>(null);
  // Debounce handle for draft auto-save
  const draftSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Core form
  const [sessionType, setSessionType] = useState<SessionType>('league');
  const [date, setDate] = useState(() => new Date());
  const [week, setWeek] = useState(() => String(weekFor(new Date(), null)));
  // League / Makeup
  const [opponent, setOpponent] = useState('');
  // Tournament
  const [tournamentName, setTournamentName] = useState('');
  const [tournamentFormat, setTournamentFormat] = useState('');
  const [tournamentPattern, setTournamentPattern] = useState('');
  const [madeCut, setMadeCut] = useState<MadeCut>('N/A');
  const [placement, setPlacement] = useState('');
  // Games
  const [games, setGames] = useState<Game[]>([makeGame()]);
  // Session notes
  const [sessionNotes, setSessionNotes] = useState('');
  // Phase 31B: house + lane condition (every type), spare drill (Practice).
  const [house, setHouse] = useState(DEFAULT_HOUSE);
  const [condition, setCondition] = useState<LaneCondition | null>(null);
  const [drill, setDrill] = useState<DrillCounts | null>(null);
  const [drillTarget, setDrillTarget] = useState<DrillTarget>('tenPin');
  const drillUndo = useRef<Array<{ t: DrillTarget; made: boolean }>>([]);
  // Saved sessions, for "start here" and the house default (display only).
  const [history, setHistory] = useState<Session[]>([]);
  const defaultHouseRef = useRef(DEFAULT_HOUSE);
  // Ball picker target: the game's ball, or its mid-game switch ball.
  const ballPickerFieldRef = useRef<'ball' | 'switchBall'>('ball');
  // Ball picker
  const [ballPickerOpen, setBallPickerOpen] = useState(false);
  const [ballPickerForGameId, setBallPickerForGameId] = useState<string | null>(null);
  const [availableBalls, setAvailableBalls] = useState<Ball[]>([]);
  // Draft resume
  const [draftResumeVisible, setDraftResumeVisible] = useState(false);
  // Scores Marcus already chose to keep over the calculated one, by game id
  // (review pass 2: without this the hold stayed on after "Override").
  const acceptedOverrideRef = useRef<Record<string, string>>({});
  // v2.1 P2: Resume sheet slide-up (the Modal itself fades).
  const resumeSheetY = useSharedValue(RESUME_SHEET_START);
  const resumeSheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: resumeSheetY.value }] }));
  // Slides in alongside the fade, started from state (review W5: onShow could
  // be missed and leave the card off-screen behind the blur).
  useEffect(() => {
    if (!draftResumeVisible) return;
    resumeSheetY.value = RESUME_SHEET_START;
    resumeSheetY.value = withSpring(0, motion.spring);
  }, [draftResumeVisible, resumeSheetY]);
  const [pendingDraft, setPendingDraft] = useState<DraftData | null>(null);
  // Settings modal
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettingsRef = useRef<() => void>(() => {});
  // Used by Manage Balls → Settings transition to avoid setTimeout timing hack
  const pendingOpenSettings = useRef(false);
  // Phase 28 WP7: set once the mount-time draft check has finished, so a Live
  // game request never acts on the empty form a pending draft is about to
  // replace.
  const [ready, setReady] = useState(false);
  // Cover landscape: details and games side by side (Phase 28 WP3).
  const wide = useLayoutClass().layout === 'compactWide';
  // Rounded groups are inset-grouped cards (Nov 10 polish): the same margin on
  // both sides, inside the safe areas -- iOS never runs a ROUNDED card under the
  // rail, only plain (square) backgrounds like History's list rows.
  const [liveTick, setLiveTick] = useState(0);
  // S24: the form as the last render saw it, for an immediate (not debounced)
  // draft write when a Log Frames result lands.
  const latestDraftRef = useRef<DraftData | null>(null);
  // N17: one-time token for the Log Frames screen this page opened; only a
  // result carrying it is taken (a leftover from before a relaunch is not).
  const openTokenRef = useRef<string | null>(null);
  // S24: a game left open in Log Frames when the app died -- reopened once the
  // form is ready (after Resume, or straight away for Game 1 with no draft).
  const [resumeFramesIdx, setResumeFramesIdx] = useState<number | null>(null);

  // ---- Mount: load balls + check for draft --------------------------------
  useEffect(() => {
    async function load() {
      const [balls, draft, settingsData, saved] = await Promise.all([readBalls(), readDraft(), readSettings(), readSessions()]);
      setHistory(saved);
      defaultHouseRef.current = lastHouse(saved);
      setHouse(defaultHouseRef.current);
      if (balls) {
        setAvailableBalls(pickerBalls(balls));
      }
      if (draft) {
        setPendingDraft(draft);
        setDraftResumeVisible(true);
      } else {
        // S24: Game 1 was open in Log Frames when the app died, before the form
        // had anything worth a draft. The fresh form's Game 1 is that game.
        // Its id becomes the fresh form's Game 1 id, so Log Frames loads it.
        // (Any other leftover is left alone: it can only load into its own
        // game id, and a failed draft read must not delete it.)
        // Only when there really is no draft -- a draft that failed to read
        // must not be replaced by a fresh form's Game 1.
        const inProgress = (await draftKeyState()) === 'missing' ? await readFramesInProgress() : null;
        if (inProgress && inProgress.gameIndex === 0) {
          setGames((prev) => [{ ...prev[0], id: inProgress.gameId }, ...prev.slice(1)]);
          setResumeFramesIdx(0);
        }
      }
      // Recalculate week using actual season start now that settings are loaded
      settingsRef.current = settingsData ?? null;
      setWeek(String(weekFor(new Date(), settingsRef.current)));
    }
    // A3-7: whatever goes wrong above, the page must still start -- without
    // these two, auto-save, Resume and Live game would silently stay off.
    async function init() {
      try {
        await load();
      } catch (e) {
        console.error('[log] start-up failed', e);
      } finally {
        initialized.current = true;
        setReady(true);
      }
    }
    void init();
  }, []);

  // ---- S19 / S10: keep the form's date and week right -----------------------
  // `date` used to be set only at mount, on resume and in resetForm, so if the
  // app sat in memory from one league night to the next, Submit saved last
  // week's date (and weekFor() suggested last week's week).
  //
  // On focus, on coming back to the app and when Settings closes: re-read the
  // settings, then, for a date left over from an earlier night (src/dates.ts,
  // formDateIsStale) that Marcus didn't pick himself:
  //   - something was bowled (score, ball, frames, notes): the date stays.
  //   - an empty form: moved to today, quietly.
  //   - only prep typed (an opponent): ASK. It could be prepped the day before
  //     (today is right) or a night being entered late (the old date is right),
  //     and only Marcus knows. "Keep" pins it.
  // Resume asks the same question for a draft. Same day: only an untouched week
  // suggestion is re-computed (season dates may have changed).
  const dateUserSetRef = useRef(false);
  const dateSetAtRef = useRef(Date.now());
  const askingDateRef = useRef(false);
  const liveFormRef = useRef({ hasContent: false, hasPrep: false, blocked: true, date: new Date(), week: '' });
  // S24 review fix: the current form, every render (the auto-save effect skips
  // its first run, so it can't be the only place this is kept current).
  latestDraftRef.current = {
    sessionType,
    date: date.toISOString(),
    week,
    opponent,
    tournamentName,
    tournamentFormat,
    tournamentPattern,
    madeCut,
    placement,
    games,
    sessionNotes,
    house,
    condition,
    drill,
  };
  liveFormRef.current = {
    // F7: only game content pins the date; an opponent typed ahead does not.
    hasContent: draftHasGameContent({ games, sessionNotes, drill }),
    hasPrep: draftHasContent(latestDraftRef.current),
    blocked: draftResumeVisible || pendingDraft !== null,
    date,
    week,
  };
  const setDateToToday = useCallback(() => {
    const now = new Date();
    dateSetAtRef.current = now.getTime();
    dateUserSetRef.current = false;
    setDate(now);
    setWeek(String(weekFor(now, settingsRef.current)));
  }, []);
  // S10. Resolves true for today, false to keep the old date.
  const askAboutDate = useCallback((old: Date): Promise<boolean> => {
    const day = old.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    return new Promise((resolve) =>
      Alert.alert(
        "Use today's date?",
        `This session is dated ${formatDayDate(old)}, and nothing has been bowled in it yet.`,
        [
          { text: `Keep ${day}`, onPress: () => resolve(false) },
          { text: 'Use today', isPreferred: true, onPress: () => resolve(true) },
        ],
        { cancelable: false },
      )
    );
  }, []);
  /** Asks (once at a time) and applies the answer. */
  const settleDate = useCallback(async (old: Date): Promise<void> => {
    if (askingDateRef.current) return;
    askingDateRef.current = true;
    const today = await askAboutDate(old);
    askingDateRef.current = false;
    if (today) setDateToToday();
    else dateUserSetRef.current = true; // pinned: never asked or moved again
  }, [askAboutDate, setDateToToday]);
  const refreshFormDate = useCallback(async (canAsk = true) => {
    const prevSettings = settingsRef.current;
    // readSettings() never throws (read() catches; a failed read gives the
    // defaults) -- same exposure as the mount read, untouched forms only.
    const fresh = await readSettings();
    settingsRef.current = fresh;
    // A game with throws in it is open in Log Frames, or its frames are on their
    // way back: that night is being bowled. An EMPTY one left open since an
    // earlier day doesn't hold the date (review, Dec 24).
    if (openTokenRef.current !== null) {
      const open = await readFramesInProgress();
      if (open?.frames.some((fr) => fr.throws.length > 0)) return;
    }
    const f = liveFormRef.current;
    if (!initialized.current || f.blocked || f.hasContent || dateUserSetRef.current) return;
    const now = new Date();
    if (toISODate(f.date) === toISODate(now)) {
      // Confirmed current: the 12h limit counts from the LAST time the date was
      // seen to be today, so a night that crosses midnight stays put.
      dateSetAtRef.current = now.getTime();
    } else {
      const step = formDateStep({
        date: f.date, lastCurrentAt: dateSetAtRef.current, now, bowled: false, prep: f.hasPrep, pinned: false,
      });
      if (step === 'move') setDateToToday();
      // Only over the Log page or its own Log Frames screen, never over another
      // tab or a sheet that is still closing; the next focus asks instead.
      if (step === 'ask' && canAsk && (navigation.isFocused() || openTokenRef.current !== null)) {
        await settleDate(f.date);
      }
      return;
    }
    if (f.week === String(weekFor(f.date, prevSettings))) {
      const next = String(weekFor(f.date, fresh));
      if (next !== f.week) setWeek(next);
    }
  }, [navigation, setDateToToday, settleDate]);
  useFocusEffect(
    useCallback(() => {
      void refreshFormDate();
    }, [refreshFormDate])
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshFormDate();
    });
    return () => sub.remove();
  }, [refreshFormDate]);

  // Phase 31B: keep "start here" / the house default current after a save or
  // restore anywhere (display-only read).
  // v2.1 P16: only for changes that touch sessions, and not our own Submit
  // (it updates the history here directly).
  useEffect(() => onDataChanged((source) => {
    if (source !== 'history' && source !== 'restore') return;
    void readSessions().then((saved) => {
      setHistory(saved);
      defaultHouseRef.current = lastHouse(saved);
    });
  }), []);

  // ---- Reload balls (+ S19 settings) when Settings modal closes -----------
  const wasSettingsOpen = useRef(false);
  useEffect(() => {
    const justClosed = wasSettingsOpen.current && !settingsOpen;
    wasSettingsOpen.current = settingsOpen;
    if (justClosed) {
      let active = true;
      readBalls().then(b => {
        if (active && b) setAvailableBalls(pickerBalls(b));
      });
      void refreshFormDate(false);
      return () => { active = false; };
    }
  }, [settingsOpen, refreshFormDate]);

  // ---- Read frame result when returning from log-frames -------------------
  useFocusEffect(
    useCallback(() => {
      let active = true;
      const tokenAtFocus = openTokenRef.current;
      AsyncStorage.getItem(KEYS.FRAME_RESULT).then(async (raw) => {
        if (!active) return;
        if (!raw) {
          // Log Frames was left without saving. (A Live game request can have
          // opened the next one already: that token stays.)
          if (openTokenRef.current === tokenAtFocus) openTokenRef.current = null;
          return;
        }
        // N17 / F9 (Nov 15): take only the result this page asked for. A
        // History result is left for History; anything else (unparseable, a
        // leftover from before a relaunch, a token that isn't ours) is removed
        // -- after a kill the game in progress (S24) brings the frames back.
        let result: { gameIndex: number; score: number; frames: ThrowEntry[]; source?: string; token?: string | null };
        try {
          result = JSON.parse(raw);
        } catch {
          void AsyncStorage.removeItem(KEYS.FRAME_RESULT);
          return;
        }
        if (result.source === 'history') return;
        if (!openTokenRef.current || result.token !== openTokenRef.current) {
          void AsyncStorage.removeItem(KEYS.FRAME_RESULT);
          return;
        }
        openTokenRef.current = null;
        void AsyncStorage.removeItem(KEYS.FRAME_RESULT);
        // v2.1 (review pass 3): new frames = a new calculated score, so a kept
        // override from before no longer counts.
        // A4-3: unless no ball changed (only a tag, a note or pins) -- then a
        // score Marcus chose over the frames' own stays.
        const target = latestDraftRef.current?.games[result.gameIndex];
        const keepScore = !!target && target.score !== '' && sameThrows(target.frames, result.frames);
        if (target && !keepScore) delete acceptedOverrideRef.current[target.id];
        const apply = (list: Game[]) =>
          list.map((g, i) =>
            i === result.gameIndex
              ? { ...g, score: keepScore ? g.score : String(result.score), frames: result.frames, calculatedScore: result.score }
              : g
          );
        setGames(apply);
        // S24: put the scored game in the draft NOW (not after the 400 ms
        // auto-save), then drop the game in progress -- a kill in between
        // keeps the in-progress copy, so the game is never only in memory.
        const base = latestDraftRef.current;
        const ok = base ? await writeDraft({ ...base, games: apply(base.games) }) : false;
        if (ok) {
          notifyDraftChanged();
          // Only this game's entry (never another game's unsaved frames).
          await clearFramesInProgress(base?.games[result.gameIndex]?.id ?? '-');
        }
      });
      return () => { active = false; };
    }, [])
  );

  // ---- Auto-save draft on every form change (debounced 400ms) -------------
  useEffect(() => {
    if (!initialized.current) return;
    const draft: DraftData = {
      sessionType,
      date: date.toISOString(),
      week,
      opponent,
      tournamentName,
      tournamentFormat,
      tournamentPattern,
      madeCut,
      placement,
      games,
      sessionNotes,
      house,
      condition,
      drill,
    };
    if (draftSaveTimer.current) clearTimeout(draftSaveTimer.current);
    draftSaveTimer.current = setTimeout(() => {
      // Only persist a draft the user has actually put content into. Skipping an
      // empty form here (rather than writing it, or clearing to null) is the one
      // guard that fixes both S5 and S6 — see draftHasContent above.
      if (!draftHasContent(draft)) return;
      void writeDraft(draft).then((ok) => {
        warnIfDraftNotSaved(ok); // A10-11
        notifyDraftChanged();
      });
    }, 400);
    return () => {
      if (draftSaveTimer.current) clearTimeout(draftSaveTimer.current);
    };
  }, [
    sessionType, date, week, opponent,
    tournamentName, tournamentFormat, tournamentPattern, madeCut, placement,
    games, sessionNotes, house, condition, drill,
  ]);

  // ---- Header gear icon ---------------------------------------------------
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <HeaderIconButton
          icon="gearshape"
          onPress={() => openSettingsRef.current()}
          accessibilityLabel="Settings"
        />
      ),
    });
  }, [navigation]);

  // ---- Helpers ------------------------------------------------------------

  const pickDate = (picked: Date) => {
    dateUserSetRef.current = true; // S19: never auto-move a picked date
    setDate(picked);
    setWeek(String(weekFor(picked, settingsRef.current)));
  };

  // v2.1 P1 (review B1): with the keyboard up, a tap now reaches Submit / Ball
  // / Log frames directly. Closing the keyboard ends the score edit, which can
  // ask "Override calculated score?". When that question is coming, the tap
  // only closes the keyboard (the old behaviour), so the answer lands before
  // anything is saved or opened.
  function holdForScoreOverride(): boolean {
    if (!Keyboard.isVisible()) return false;
    const pending = games.some((g) => {
      if (g.calculatedScore === undefined || g.score === '') return false;
      if (acceptedOverrideRef.current[g.id] === g.score) return false;
      const entered = parseInt(g.score, 10);
      return !isNaN(entered) && entered !== g.calculatedScore;
    });
    if (pending) Keyboard.dismiss();
    return pending;
  }

  // The gear (header options are set once, so it goes through a ref). Same as
  // every tap that opens a sheet: answer a score question first, then close the
  // keyboard (A7-7).
  openSettingsRef.current = () => {
    if (holdForScoreOverride()) return;
    Keyboard.dismiss();
    setSettingsOpen(true);
  };

  const addGame = () => {
    animateNextLayout();
    setGames((prev) => [...prev, makeGame()]);
  };

  const confirmRemove = (id: string) => {
    const n = games.findIndex((g) => g.id === id) + 1;
    confirmDestructive({
      title: `Remove game ${n}?`,
      message: 'Its score, ball and frames will be removed from this session.',
      action: 'Remove game',
      onConfirm: () => {
        animateNextLayout();
        setGames((prev) => prev.filter((g) => g.id !== id));
      },
    });
  };

  const updateGame = (id: string, field: GameField, value: string) =>
    setGames((prev) => prev.map((g) => (g.id === id ? { ...g, [field]: value } : g)));

  const openBallPicker = (gameId: string, field: 'ball' | 'switchBall' = 'ball') => {
    if (holdForScoreOverride()) return;
    Keyboard.dismiss(); // v2.1 P1: taps reach buttons with the keyboard up, so close it here
    ballPickerFieldRef.current = field;
    setBallPickerForGameId(gameId);
    readBalls().then(b => {
      if (b) setAvailableBalls(pickerBalls(b));
    });
    setBallPickerOpen(true);
  };

  const selectBall = (ballName: string) => {
    if (ballPickerForGameId) updateGame(ballPickerForGameId, ballPickerFieldRef.current, ballName);
    haptic.select();
    setBallPickerOpen(false);
    setBallPickerForGameId(null);
  };

  // Phase 31B spare drill: one tap per shot; Undo walks back this sitting's taps.
  function logDrillShot(made: boolean) {
    if (made) haptic.mark(); else haptic.tap();
    drillUndo.current.push({ t: drillTarget, made });
    setDrill((prev) => {
      const base = prev ?? emptyDrill();
      const cur = base[drillTarget];
      return { ...base, [drillTarget]: made ? { ...cur, made: cur.made + 1 } : { ...cur, missed: cur.missed + 1 } };
    });
  }
  function undoDrillShot() {
    const last = drillUndo.current.pop();
    if (!last) return;
    haptic.select();
    setDrill((prev) => {
      if (!prev) return prev;
      const cur = prev[last.t];
      const next = {
        ...prev,
        [last.t]: last.made
          ? { ...cur, made: Math.max(0, cur.made - 1) }
          : { ...cur, missed: Math.max(0, cur.missed - 1) },
      };
      return drillShots(next) > 0 ? next : null;
    });
  }

  function resetForm() {
    submitIdRef.current = null;
    clearLiveGameRequest(); // v2.1 (review pass 3): a new form has no live game
    acceptedOverrideRef.current = {};
    const now = new Date();
    dateUserSetRef.current = false;
    dateSetAtRef.current = now.getTime();
    setSessionType('league');
    setDate(now);
    setWeek(String(weekFor(now, settingsRef.current)));
    setOpponent('');
    setTournamentName('');
    setTournamentFormat('');
    setTournamentPattern('');
    setMadeCut('N/A');
    setPlacement('');
    setGames([makeGame()]);
    setSessionNotes('');
    setHouse(defaultHouseRef.current);
    setCondition(null);
    setDrill(null);
    drillUndo.current = [];
  }

  // ---- Draft resume -------------------------------------------------------

  const resumingRef = useRef(false);
  async function resumeDraft() {
    if (!pendingDraft || resumingRef.current) return;
    resumingRef.current = true;
    try {
      await applyDraft(pendingDraft);
    } finally {
      resumingRef.current = false;
    }
  }

  async function applyDraft(d: DraftData) {
    // S24: was one of its games open in Log Frames when the app died? Then that
    // night had started, whatever the draft itself holds.
    const inProgress = await readFramesInProgress();
    const started = !!inProgress && (d.games ?? []).some((g) => g.id === inProgress.gameId);
    // S10: a draft from an earlier day with nothing bowled in it: ask, while the
    // Resume sheet is still up (an alert raised as it closes may never show).
    const now = new Date();
    const parsed = new Date(d.date);
    const saved = Number.isNaN(parsed.getTime()) ? now : parsed;
    const bowled = started || draftHasGameContent(d);
    let moveToToday = false;
    let pinned = bowled;
    if (shouldAskAboutDate(saved, bowled, now)) {
      moveToToday = await askAboutDate(saved);
      pinned = !moveToToday;
    } else if (toISODate(saved) > toISODate(now)) {
      pinned = true; // a date still to come was picked
    }
    dateUserSetRef.current = pinned;
    dateSetAtRef.current = now.getTime();
    setSessionType(d.sessionType);
    setDate(moveToToday ? now : saved);
    setWeek(moveToToday ? String(weekFor(now, settingsRef.current)) : d.week ?? '');
    setOpponent(d.opponent ?? '');
    setTournamentName(d.tournamentName ?? '');
    setTournamentFormat(d.tournamentFormat ?? '');
    setTournamentPattern(d.tournamentPattern ?? '');
    setMadeCut(d.madeCut ?? 'N/A');
    setPlacement(d.placement ?? '');
    const resumedGames = d.games?.length ? d.games : [makeGame()];
    setGames(resumedGames);
    setSessionNotes(d.sessionNotes ?? '');
    setHouse(d.house?.trim() ? d.house : defaultHouseRef.current);
    setCondition(isCondition(d.condition) ? d.condition : null);
    setDrill(normalizeDrill(d.drill));
    drillUndo.current = [];
    setDraftResumeVisible(false);
    setPendingDraft(null);
    // S24: a game that was open in Log Frames when the app died reopens.
    if (inProgress) {
      const idx = resumedGames.findIndex((g) => g.id === inProgress.gameId);
      if (idx >= 0) setResumeFramesIdx(idx);
      else void clearFramesInProgress(); // its game isn't in this draft
    }
  }

  // v2.1 P2: Discard on the Resume sheet deleted the draft and the game in
  // progress in one tap, 12pt under Resume. Now it asks first, as an iOS
  // action sheet with the destructive button in red.
  function confirmDiscardDraft() {
    if (resumingRef.current) return;
    confirmDestructive({
      title: 'Discard this session?',
      message: 'The games, scores and frames in this unfinished session will be deleted.',
      action: 'Discard session',
      onConfirm: () => void discardDraft(),
    });
  }

  async function discardDraft() {
    // A Live game request was for the draft's game; the draft is gone.
    clearLiveGameRequest();
    await writeDraft(null);
    await clearFramesInProgress(); // S24: its game in progress goes with it
    notifyDraftChanged();
    setDraftResumeVisible(false);
    setPendingDraft(null);
  }

  // ---- Submit -------------------------------------------------------------

  // S18: Submit is in flight. A second tap during the awaits below would build
  // a second session (new Date.now() id) and save the same night twice.
  const submittingRef = useRef(false);
  // Review fix (Nov 15): one session id per form, kept across a failed Submit,
  // so a retry replaces -- never duplicates -- an attempt that may still sit in
  // AsyncStorage's memory cache. Cleared when the form resets.
  const submitIdRef = useRef<number | null>(null);

  // On SUCCESS the guard stays set until this page is focused again (cleared
  // in the Live/focus effect below): a second tap can land after the save but
  // before React draws the cleared form, and that stale handler still holds
  // the old games. Early returns (alerts, refused read) release it at once.
  async function handleSubmit() {
    if (holdForScoreOverride()) return;
    Keyboard.dismiss(); // v2.1 P1
    if (submittingRef.current) return;
    submittingRef.current = true;
    let saved = false;
    try {
      saved = await submitSession(games);
    } finally {
      if (!saved) submittingRef.current = false;
    }
  }

  async function submitSession(formGames: Game[]): Promise<boolean> {
    // S12: Submit tapped with a framed game's score just cleared.
    const games = formGames.map((g) => {
      const framed = g.score === '' ? framedScore(g.frames) : null;
      return framed != null ? { ...g, score: String(framed) } : g;
    });
    const hasScore = games.some((g) => g.score !== '');
    // Phase 31B: a Practice night can be drill-only.
    const drillOnly = sessionType === 'practice' && drillShots(drill) > 0;
    if (!hasScore && !drillOnly) {
      Alert.alert('No scores entered', 'Enter at least one score before submitting.');
      return false;
    }
    // Phase 31B: say so instead of silently dropping a number that can't be
    // saved (speed 8-30 mph, boards 1-39, switch frame 2-10).
    const badGame = games.findIndex((g) => gameExtrasInvalid(g).length > 0);
    if (badGame >= 0) {
      Alert.alert(
        'Check game ' + (badGame + 1),
        `${gameExtrasInvalid(games[badGame]).join(', ')} can't be saved. Fix or clear it, then submit.`
      );
      return false;
    }
    if (sessionType === 'league' && !opponent.trim()) {
      Alert.alert('Opponent required', 'Enter an opponent name for League sessions.');
      return false;
    }
    // Asked last, after every other check, so it never repeats on a retry.
    if (drill && drillShots(drill) > 0 && sessionType !== 'practice') {
      const go = await new Promise<boolean>((resolve) =>
        Alert.alert(
          'Drop the spare drill?',
          'Drill counts are saved with Practice sessions. Switch the type back to Practice to keep them, or submit without them.',
          [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Submit without drill', style: 'destructive', onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) }
        )
      );
      if (!go) return false;
    }

    const session = {
      id: (submitIdRef.current ??= Date.now()),
      type: sessionType,
      date: toISODate(date),
      week: (sessionType === 'league' || sessionType === 'makeup')
        ? parseInt(week, 10) || null
        : null,
      opponent: (sessionType === 'league' || sessionType === 'makeup')
        ? opponent.trim() || null
        : null,
      name: sessionType === 'tournament' ? tournamentName.trim() || null : null,
      format: sessionType === 'tournament' ? tournamentFormat.trim() || null : null,
      pattern: sessionType === 'tournament' ? tournamentPattern.trim() || null : null,
      madeCut: sessionType === 'tournament' ? madeCut : null,
      placement: sessionType === 'tournament' ? placement.trim() || null : null,
      games: games.map((g, i) => ({
        game: i + 1,
        score: g.score ? parseInt(g.score, 10) : null,
        ball: g.ball || null,
        frames: g.frames
          ? g.frames.map((f) => ({
              throws: f.throws,
              note: f.note || null,
              throwNotes: f.throwNotes ?? {},
              pinsStanding: f.pinsStanding ?? null,
              ...(f.missTag ? { missTag: f.missTag } : {}),
            }))
          : null,
        notes: g.notes.trim() || null,
        ...gameExtrasFromForm(g),
      })),
      notes: sessionNotes.trim() || null,
      // Phase 31B (optional; absent when blank)
      ...(house.trim() ? { house: house.trim() } : {}),
      ...(condition ? { condition } : {}),
      ...(sessionType === 'practice' && drillShots(drill) > 0 ? { drill } : {}),
    };

    // writeSessions is a full replace — `existing` becomes the entire store.
    // A failed or corrupt read reports [], and appending to that would erase
    // every saved session. Refuse instead; the draft is left untouched so the
    // just-entered session survives, and the shadow-key restore on next launch
    // repairs the store.
    const existingRead = await readSessionsResult();
    if (existingRead.status === 'invalid' || existingRead.status === 'error') {
      Alert.alert(
        'Could not save session',
        // F12: if relaunching never helps (primary AND shadow unreadable), the
        // way out is a restore -- say so instead of looping on "relaunch".
        'Your saved sessions could not be read. This session was not saved, because saving now would overwrite your history. Your entry is kept as a draft. Relaunch the app and try again; if this keeps happening, use Settings → Restore from file… with your latest export, then submit again.'
      );
      return false;
    }
    // N20 (folded into S18): disarm the pending draft auto-save before the
    // draft is cleared, or it can fire after writeDraft(null) and put the
    // just-submitted form back as a phantom draft. Done here, not at the top:
    // on the early returns above the form stays as-is and its pending save
    // should still land.
    if (draftSaveTimer.current) {
      clearTimeout(draftSaveTimer.current);
      draftSaveTimer.current = null;
    }
    // S22: writeSessions reports failure now (disk full, storage error). On a
    // failed write the session is NOT saved: keep the form, put the draft back
    // on disk (its pending auto-save was just disarmed above), and say so --
    // no haptic, no navigate, no clearing.
    const others = existingRead.value.filter((s) => s.id !== session.id);
    const saved = await writeSessions([session, ...others]);
    if (!saved) {
      void revertSessionsCache(others);
      const draft: DraftData = {
        sessionType,
        date: date.toISOString(),
        week,
        opponent,
        tournamentName,
        tournamentFormat,
        tournamentPattern,
        madeCut,
        placement,
        games,
        sessionNotes,
        house,
        condition,
        drill,
      };
      await writeDraft(draft);
      notifyDraftChanged();
      Alert.alert(
        "Couldn't save session",
        'The phone could not save this session (storage may be full). Your session is still in the form -- free up some space, then tap Submit again.'
      );
      return false;
    }
    void writeBackup();
    if (house.trim()) defaultHouseRef.current = house.trim();
    notifyDataChanged('log');
    await writeDraft(null);
    await clearFramesInProgress(); // S24: nothing in progress outlives its session
    notifyDraftChanged();
    haptic.success(); // v2.1 P7: after the write landed

    submitIdRef.current = null;
    // Before resetForm, which fills the new form's house from this ref: after a
    // backfilled night it must be the latest-dated house, not the one just saved.
    const nowSaved = [session, ...others];
    setHistory(nowSaved);
    defaultHouseRef.current = lastHouse(nowSaved);
    resetForm();
    router.navigate('/(tabs)/stats');
    return true;
  }

  // ---- Render -------------------------------------------------------------

  // Open Log Frames for one game -- the game row and the Live game button
  // both come through here.
  // Guards a double tap (row or Live button) from stacking two Log Frames
  // screens; cleared when this page is focused again.
  const openingFramesRef = useRef(false);
  function openLogFrames(index: number) {
    if (holdForScoreOverride()) return;
    Keyboard.dismiss(); // v2.1 P1
    const game = games[index];
    if (!game || openingFramesRef.current) return;
    openingFramesRef.current = true;
    // v2.1 (review pass 3): any open of Log Frames answers a pending Live game
    // request -- a held request must never re-fire on a later Log focus.
    clearLiveGameRequest();
    // The Live game button can open a game in the same moment this page comes
    // back, before the focus check above has run, and once a game has frames its
    // date is never questioned again. So the date is settled here first.
    const f = liveFormRef.current;
    const step = formDateStep({
      date: f.date, lastCurrentAt: dateSetAtRef.current, now: new Date(),
      bowled: f.hasContent, prep: f.hasPrep, pinned: dateUserSetRef.current,
    });
    if (step === 'ask') {
      void settleDate(f.date).then(() => pushLogFrames(game, index));
      return;
    }
    if (step === 'move') setDateToToday();
    pushLogFrames(game, index);
  }
  function pushLogFrames(game: Game, index: number) {
    const token = String(Date.now()) + Math.random().toString(36).slice(2, 8);
    openTokenRef.current = token;
    router.push({
      pathname: '/log-frames',
      params: {
        source: 'log',
        token,
        gameId: game.id,
        gameIndex: String(index),
        priorScores: games.slice(0, index).map((g) => parseInt(g.score, 10) || 0).join(','),
        ...(game.frames && game.frames.length > 0
          ? { initialFrames: framesParam(game.frames) }
          : {}),
      },
    });
  }

  // ---- Live game button (Phase 28 WP7) --------------------------------------
  // The button (any tab) asks; this page answers once the draft is loaded and
  // any resume prompt is settled, using its own game list.
  // M2: only the FOCUSED Log page answers. A Log page that isn't on screen
  // (e.g. a stale second copy) must never take the request -- it would open
  // Log Frames for its own empty form and then stay latched.
  const isFocused = useIsFocused();
  useEffect(() => onLiveGameRequest(() => setLiveTick((t) => t + 1)), []);
  useFocusEffect(
    useCallback(() => {
      openingFramesRef.current = false;
      submittingRef.current = false; // S18: re-arm Submit after a successful save
      // Only re-render the form when a Live game request is actually waiting
      // (Nov 10 polish: an unconditional bump re-rendered the whole Log page on
      // every tab switch).
      if (hasLiveGameRequest()) setLiveTick((t) => t + 1);
    }, [])
  );
  // S24: reopen the game that was open in Log Frames when the app died, once
  // the form holds the resumed draft and the page is on screen.
  useEffect(() => {
    if (resumeFramesIdx === null || !isFocused || !ready || draftResumeVisible) return;
    const idx = resumeFramesIdx;
    setResumeFramesIdx(null);
    if (idx < games.length) openLogFrames(idx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeFramesIdx, isFocused, ready, draftResumeVisible]);

  useEffect(() => {
    if (!isFocused || !ready || draftResumeVisible || !hasLiveGameRequest()) return;
    // v2.1 (review pass 2): if the score-override hold stops the open, keep
    // the request so the next tap (or focus) still opens the game.
    if (holdForScoreOverride()) return;
    clearLiveGameRequest();
    const idx = firstUnscoredGame(games);
    if (idx >= 0) openLogFrames(idx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveTick, ready, draftResumeVisible, isFocused]);

  const showWeek = sessionType === 'league' || sessionType === 'makeup';
  const showOpponent = sessionType === 'league' || sessionType === 'makeup';
  const showTournament = sessionType === 'tournament';

  const pickerGame = ballPickerForGameId ? games.find((g) => g.id === ballPickerForGameId) : undefined;
  const currentBallForPicker =
    (ballPickerFieldRef.current === 'switchBall' ? pickerGame?.switchBall : pickerGame?.ball) ?? '';

  return (
    <>
      {/* v2.1 P1 / P8: no KeyboardAvoidingView with a hard-coded 88pt offset --
          the ScrollView insets itself by the real keyboard height on every
          screen and orientation, and a tap on a button with the keyboard up
          now works the first time (keyboardShouldPersistTaps). */}
      <View style={styles.flex}>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingLeft: 16 + sideInsets.left, paddingRight: 16 + sideInsets.right },
          ]}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={false}
          onScrollBeginDrag={closeOpenSwipeRow} // P32 / A9-10
        >
          <View style={wide ? styles.wideCols : undefined}>
          <View style={wide ? styles.wideCol : undefined}>
          {/* ---- Type selector (Phase 28 WP3: v2 segmented control) ---- */}
          <View style={styles.typeBar}>
            <SegmentedControl
              segments={SESSION_TYPE_SEGMENTS}
              value={sessionType}
              onChange={setSessionType}
              accessibilityLabel="Session type"
            />
          </View>

          {/* ---- Details: one grouped list (Phase 28 WP3) ---- */}
          <View style={styles.detailsGroup}>
          {/* ---- Date (v2.1 P34: the native compact picker) ---- */}
          <DateRow label="Date" value={date} onPick={pickDate} showWeekday style={styles.groupRowFirst} />

          {/* ---- Week (League / Makeup) ---- */}
          {showWeek && (
            <EditableField
              row
              label="Week"
              blockStyle={styles.groupRow}
              labelStyle={styles.fieldLabel}
              inputStyle={styles.rowInput}
              value={week}
              onChangeText={setWeek}
              keyboardType="number-pad"
              placeholder="—"
              placeholderTextColor="#48484A"
              returnKeyType="done"
              selectTextOnFocus
            />
          )}

          {/* ---- Opponent (League / Makeup) ---- */}
          {showOpponent && (
            <EditableField
              row
              label={
                <>
                  Opponent
                  {sessionType === 'league' && <Text style={styles.required}> *</Text>}
                </>
              }
              accessibilityLabel={sessionType === 'league' ? 'Opponent, required' : 'Opponent'}
              blockStyle={styles.groupRow}
              labelStyle={styles.fieldLabel}
              inputStyle={styles.rowInput}
              value={opponent}
              onChangeText={setOpponent}
              placeholder={sessionType === 'league' ? 'Required' : 'Optional'}
              placeholderTextColor="#48484A"
              returnKeyType="done"
              autoCorrect={false}
            />
          )}

          {/* ---- Tournament fields ---- */}
          {showTournament && (
            <>
              <EditableField
                row
                label="Name"
                blockStyle={styles.groupRow}
                labelStyle={styles.fieldLabel}
                inputStyle={styles.rowInput}
                value={tournamentName}
                onChangeText={setTournamentName}
                placeholder="Tournament name"
                placeholderTextColor="#48484A"
                returnKeyType="done"
                autoCorrect={false}
              />
              <EditableField
                row
                label="Format"
                blockStyle={styles.groupRow}
                labelStyle={styles.fieldLabel}
                inputStyle={styles.rowInput}
                value={tournamentFormat}
                onChangeText={setTournamentFormat}
                placeholder="e.g. Match Play"
                placeholderTextColor="#48484A"
                returnKeyType="done"
                autoCorrect={false}
              />
              <EditableField
                row
                label="Pattern"
                blockStyle={styles.groupRow}
                labelStyle={styles.fieldLabel}
                inputStyle={styles.rowInput}
                value={tournamentPattern}
                onChangeText={setTournamentPattern}
                placeholder="e.g. Chameleon 39'"
                placeholderTextColor="#48484A"
                returnKeyType="done"
                autoCorrect={false}
              />
              <View style={[styles.groupRow, styles.segmentRow]}>
                <Text style={styles.fieldLabel}>Made cut</Text>
                <View style={styles.madeCutBar}>
                  <SegmentedControl
                    segments={MADE_CUT_SEGMENTS}
                    value={madeCut}
                    onChange={setMadeCut}
                    accessibilityLabel="Made cut"
                  />
                </View>
              </View>
              <EditableField
                row
                label="Placement"
                blockStyle={styles.groupRow}
                labelStyle={styles.fieldLabel}
                inputStyle={styles.rowInput}
                value={placement}
                onChangeText={setPlacement}
                placeholder="e.g. 3rd"
                placeholderTextColor="#48484A"
                returnKeyType="done"
                autoCorrect={false}
              />
            </>
          )}

          {/* ---- Phase 31B: house + lanes (every session type) ---- */}
          <EditableField
            row
            label="House"
            blockStyle={styles.groupRow}
            labelStyle={styles.fieldLabel}
            inputStyle={styles.rowInput}
            value={house}
            onChangeText={setHouse}
            placeholder={DEFAULT_HOUSE}
            placeholderTextColor="#48484A"
            returnKeyType="done"
            autoCorrect={false}
          />
          <View style={styles.groupRow}>
            <View style={styles.laneRow}>
              <Text style={styles.fieldLabel}>Lanes</Text>
              <View style={styles.laneBar}>
                <SegmentedControl
                  segments={CONDITION_SEGMENTS}
                  value={condition ?? ''}
                  onChange={(k) => setCondition(k === '' ? null : k)}
                  accessibilityLabel="Lane condition"
                />
              </View>
            </View>
          </View>

          </View>
          </View>

          <View style={wide ? styles.wideCol : undefined}>
          {/* ---- Games ---- */}
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Games</Text>
            <TouchableOpacity activeOpacity={0.6} style={styles.linkTap} onPress={addGame} accessibilityRole="button">
              <Text style={styles.addGameText}>Add game</Text>
            </TouchableOpacity>
          </View>
          {games.map((game, index) => (
            <SwipeRow
              key={game.id}
              radius={13}
              style={styles.gameSwipe}
              actions={
                games.length > 1
                  ? [{ label: 'Remove', tint: color.bad, onPress: () => confirmRemove(game.id) }]
                  : []
              }
            >
              <GameRow
                game={game}
                index={index}
                onChange={(f, v) => updateGame(game.id, f, v)}
                onPickBall={() => openBallPicker(game.id)}
                onPickSwitchBall={() => openBallPicker(game.id, 'switchBall')}
                history={history}
                onLogFrames={() => openLogFrames(index)}
                isOverrideAccepted={(score) => acceptedOverrideRef.current[game.id] === score}
                onAcceptOverride={(score) => {
                  acceptedOverrideRef.current[game.id] = score;
                }}
                onRemove={games.length > 1 ? () => confirmRemove(game.id) : undefined}
              />
            </SwipeRow>
          ))}

          {/* ---- Phase 31B: spare drill (Practice) ---- */}
          {sessionType === 'practice' && (
            <>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Spare drill</Text>
                {drillUndo.current.length > 0 && (
                  <TouchableOpacity activeOpacity={0.6} style={styles.linkTap} onPress={undoDrillShot} accessibilityRole="button">
                    <Text style={styles.addGameText}>Undo</Text>
                  </TouchableOpacity>
                )}
              </View>
              <View style={[styles.card, styles.drillCard]}>
                <SegmentedControl
                  segments={DRILL_SEGMENTS}
                  value={drillTarget}
                  onChange={setDrillTarget}
                  accessibilityLabel="Drill target"
                />
                <View style={styles.drillButtons}>
                  <ScalePressable style={[styles.drillBtn, styles.drillMade]} onPress={() => logDrillShot(true)}>
                    <Text style={styles.drillBtnText}>Made</Text>
                  </ScalePressable>
                  <ScalePressable style={[styles.drillBtn, styles.drillMissed]} onPress={() => logDrillShot(false)}>
                    <Text style={styles.drillBtnTextLight}>Missed</Text>
                  </ScalePressable>
                </View>
                {DRILL_TARGETS.filter((t) => drill && drill[t].made + drill[t].missed > 0).map((t) => {
                  const c = drill![t];
                  const shots = c.made + c.missed;
                  return (
                    <View key={t} style={styles.drillLine}>
                      <Text style={styles.drillLabel}>{DRILL_LABELS[t]}</Text>
                      <Text style={styles.drillValue}>
                        {c.made}/{shots} · {Math.round((c.made / shots) * 100)}%
                      </Text>
                    </View>
                  );
                })}
              </View>
            </>
          )}
          </View>
          </View>

          {/* ---- Session notes ---- */}
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Notes</Text>
          </View>
          <View style={styles.card}>
            <TextInput
              style={styles.sessionNotesInput}
              value={sessionNotes}
              onChangeText={setSessionNotes}
              placeholder="Optional notes about this session"
              placeholderTextColor="#48484A"
              multiline
              textAlignVertical="top"
            />
          </View>

          {/* ---- Submit ---- */}
          <ScalePressable style={styles.submitButton} onPress={handleSubmit}>
            <Text style={styles.submitText}>Submit session</Text>
          </ScalePressable>

          <View style={styles.bottomSpacer} />
        </ScrollView>
      </View>

      {/* ================================================================
          Ball Picker Modal
      ================================================================ */}
      <Modal
        visible={ballPickerOpen}
        animationType="slide"
        supportedOrientations={['portrait', 'landscape']}
        presentationStyle="pageSheet"
        allowSwipeDismissal
        onRequestClose={() => setBallPickerOpen(false)}
        onDismiss={() => {
          if (pendingOpenSettings.current) {
            pendingOpenSettings.current = false;
            setSettingsOpen(true);
          }
        }}
      >
        <SafeAreaView style={styles.modal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Select ball</Text>
            <TouchableOpacity activeOpacity={0.6} style={styles.linkTap} accessibilityRole="button" onPress={() => setBallPickerOpen(false)}>
              <Text style={styles.doneText}>Cancel</Text>
            </TouchableOpacity>
          </View>
          <ScrollView>
            {availableBalls.length === 0 ? (
              <View style={styles.ballPickerEmpty}>
                <Text style={styles.ballPickerEmptyText}>
                  No balls configured.{'\n'}Tap Manage balls below to add your arsenal.
                </Text>
              </View>
            ) : (
              availableBalls.map((ball) => {
                const selected = ball.name === currentBallForPicker;
                return (
                  <TouchableOpacity activeOpacity={0.6}
                    key={ball.id}
                    style={styles.ballPickerRow}
                    onPress={() => selectBall(ball.name)}
                  >
                    <StrengthDots strength={ball.strength} />
                    <Text style={styles.ballPickerName}>{ball.name}</Text>
                    {selected && (
                      <IconSymbol name="checkmark" size={16} color="#00CEC9" />
                    )}
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
          <View style={styles.manageBallsRow}>
            <TouchableOpacity activeOpacity={0.6}
              style={styles.manageBallsTap}
              accessibilityRole="button"
              onPress={() => {
                pendingOpenSettings.current = true;
                setBallPickerOpen(false);
              }}
            >
              <Text style={styles.manageBallsText}>Manage balls</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>

      {/* ================================================================
          Draft Resume Sheet
      ================================================================ */}
      {/* v2.1 P2: the blurred backdrop fades in and only the card slides up
          (the whole Modal used to slide, blur included). */}
      <Modal
        visible={draftResumeVisible}
        transparent
        animationType="fade"
        supportedOrientations={['portrait', 'landscape']}
        onRequestClose={() => {}}
      >
        <BlurView intensity={60} tint="dark" style={styles.resumeOverlay}>
          <Animated.View style={[styles.resumeSheet, resumeSheetStyle]}>
            <View style={styles.resumeColumn}>
            <Text style={styles.resumeTitle}>Resume session?</Text>
            <Text style={styles.resumeSubtitle}>
              You have an unfinished session in progress.
            </Text>
            <ScalePressable style={styles.resumeButton} onPress={() => void resumeDraft()}>
              <Text style={styles.resumeButtonText}>Resume</Text>
            </ScalePressable>
            <ScalePressable style={styles.discardButton} onPress={confirmDiscardDraft}>
              <Text style={styles.discardButtonText}>Discard</Text>
            </ScalePressable>
            </View>
          </Animated.View>
        </BlurView>
      </Modal>

      {/* ================================================================
          Settings Modal
      ================================================================ */}
      <SettingsSheet visible={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#000000' },
  scrollContent: { paddingTop: 12 },

  // Phase 28 WP3 layout
  wideCols: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  wideCol: { flex: 1 },
  detailsGroup: {
    backgroundColor: '#1C1C1E',
    borderRadius: 13,
    overflow: 'hidden',
    marginBottom: 20,
  },
  groupRowFirst: { paddingHorizontal: 16 },
  groupRow: {
    paddingHorizontal: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 44, // same with and without a link on the right
    marginBottom: 2,
    paddingHorizontal: 4,
  },
  sectionTitle: { fontSize: 20, fontWeight: '600', color: '#FFFFFF' },
  logFramesStatus: { fontSize: 13, color: '#8E8E93', marginTop: 2 },

  // Type bar
  typeBar: { marginBottom: 16 },

  // Card
  card: {
    backgroundColor: '#1C1C1E',
    borderRadius: 13,
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  // S16: the input side of an EditableField row (44pt tall; the row gives the height)
  rowInput: { fontSize: 15, color: '#00CEC9' },
  segmentRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48, paddingVertical: 4 },
  // S17: text links with a full 44pt tap area
  linkTap: { minHeight: 44, justifyContent: 'center', paddingLeft: 12 },
  fieldLabel: { fontSize: 17, color: '#FFFFFF', fontWeight: '400' },
  fieldValueTeal: { fontSize: 17, color: '#00CEC9' },
  fieldValueDim: { fontSize: 17, color: '#8E8E93' },
  required: { color: '#FF453A' },

  // Inline text input (right-aligned, in fieldRow)

  // Date picker

  // Week

  // Made Cut
  madeCutBar: { width: 170 },
  // Phase 31B
  laneRow: { paddingVertical: 10, gap: 8 },
  laneBar: { alignSelf: 'stretch' },
  drillCard: { paddingVertical: 16, gap: 12 },
  drillButtons: { flexDirection: 'row', gap: 10 },
  drillBtn: { flex: 1, minHeight: 52, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  drillMade: { backgroundColor: '#00CEC9' },
  drillMissed: { backgroundColor: '#2C2C2E' },
  drillBtnText: { fontSize: 17, fontWeight: '600', color: '#000000' },
  drillBtnTextLight: { fontSize: 17, fontWeight: '600', color: '#FFFFFF' },
  drillLine: { flexDirection: 'row', justifyContent: 'space-between', minHeight: 28, alignItems: 'center' },
  drillLabel: { fontSize: 15, color: '#FFFFFF' },
  drillValue: { fontSize: 15, color: '#8E8E93', fontVariant: ['tabular-nums'] },


  // Game card
  gameCard: {
    backgroundColor: '#1C1C1E',
    padding: 16,
  },
  gameSwipe: { marginBottom: 10 },
  gameLabel: {
    fontSize: 17,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  scoreInput: {
    fontVariant: ['tabular-nums'], // v2.1 P10
    fontSize: 28,
    fontWeight: '300',
    color: '#FFFFFF',
  },
  ballRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 48,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
    marginBottom: 4,
  },
  logFramesButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#2C2C2E',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 12,
  },
  logFramesText: { fontSize: 15, color: '#FFFFFF' },

  // Mini scorecard
  miniScorecardWrapper: {
    marginBottom: 10,
  },
  gameNotesInput: {
    fontSize: 14,
    color: '#8E8E93',
    minHeight: 32,
    padding: 0,
  },

  // Swipe delete

  // Add game (section header action)
  addGameText: { fontSize: 17, color: '#00CEC9', fontWeight: '500' },

  // Session notes
  sessionNotesInput: {
    fontSize: 15,
    color: '#FFFFFF',
    minHeight: 80,
    paddingVertical: 14,
    textAlignVertical: 'top',
  },

  // Submit
  submitButton: {
    backgroundColor: '#00CEC9',
    borderRadius: 999,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 8,
  },
  submitText: { fontSize: 17, fontWeight: '600', color: '#000000' },

  // Bottom spacer
  bottomSpacer: { height: 40 },


  // Shared modal chrome
  modal: { flex: 1, backgroundColor: '#1C1C1E' },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#38383A',
  },
  modalTitle: { fontSize: 17, fontWeight: '600', color: '#FFFFFF' },
  doneText: { color: '#00CEC9', fontSize: 17, fontWeight: '600' },

  // Ball picker empty state
  ballPickerEmpty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 24,
  },
  ballPickerEmptyText: {
    color: '#8E8E93',
    fontSize: 15,
    textAlign: 'center',
    lineHeight: 22,
  },

  // Ball picker rows
  ballPickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#38383A',
    gap: 12,
  },
  ballPickerName: { flex: 1, fontSize: 15, color: '#FFFFFF' },

  // Manage Balls footer in ball picker
  manageBallsTap: { minHeight: 44, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  manageBallsRow: {
    paddingHorizontal: 16,
    paddingVertical: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
    alignItems: 'center',
  },
  manageBallsText: { fontSize: 15, color: '#00CEC9', fontWeight: '500' },

  // Draft resume sheet
  resumeOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  resumeSheet: {
    backgroundColor: '#1C1C1E',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 24,
    paddingBottom: 48,
  },
  // A9-16: on the open screen the buttons stretched to ~900pt
  resumeColumn: { gap: 12, width: '100%', maxWidth: 632, alignSelf: 'center' },
  resumeTitle: { fontSize: 20, fontWeight: '600', color: '#FFFFFF', textAlign: 'center' },
  resumeSubtitle: { fontSize: 15, color: '#8E8E93', textAlign: 'center', marginBottom: 8 },
  resumeButton: {
    backgroundColor: '#00CEC9',
    borderRadius: 999,
    paddingVertical: 15,
    alignItems: 'center',
  },
  resumeButtonText: { fontSize: 17, fontWeight: '600', color: '#000000' },
  discardButton: {
    borderRadius: 13,
    paddingVertical: 15,
    alignItems: 'center',
  },
  discardButtonText: { fontSize: 17, fontWeight: '500', color: '#FF453A' },
});
