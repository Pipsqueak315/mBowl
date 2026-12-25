import { useState, useEffect, useRef } from 'react';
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
} from 'react-native';
import DateRow from '@/components/v2/DateRow';
import EditableField from '@/components/v2/EditableField';
import { framedScore } from '@/src/scoring';
import { haptic } from '@/src/haptics';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { readBalls } from '@/src/storage';
import type { ThrowEntry, GameEntry, Ball, Session, LaneCondition } from '@/src/types';
import GameExtrasFields from '@/components/GameExtrasFields';
import SegmentedControl from '@/components/v2/SegmentedControl';
import {
  CONDITION_SEGMENTS,
  MADE_CUT_SEGMENTS,
  SESSION_TYPE_SEGMENTS,
  cleanScore,
  pickerBalls,
  type MadeCut,
  type SessionType,
} from '@/src/sessionForm';
import { parseISODate, toISODate } from '@/src/dates';
import StrengthDots from '@/components/v2/StrengthDots';
import { gameExtrasFromForm, gameExtrasToForm, gameExtrasInvalid, isCondition, DEFAULT_HOUSE, drillShots, normalizeDrill } from '@/src/extras';

// Phase 31B: the per-game extras are rebuilt from the form, so an old copy of
// any of them never rides along after Marcus clears it.
const EXTRA_KEYS = ['speed', 'feet', 'target', 'switchFrame', 'switchBall'] as const;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type EditableSession = Session;

type EditGame = {
  game: number;
  score: string;
  ball: string;
  notes: string;
  frames: ThrowEntry[] | null;
  // Phase 31B form strings
  speed: string;
  feet: string;
  target: string;
  switchFrame: string;
  switchBall: string;
};
// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

export default function EditSessionModal({
  session,
  visible,
  onClose,
  onSave,
  onEditFrames,
  initiallyDirty = false,
}: {
  session: EditableSession | null;
  visible: boolean;
  onClose: () => void;
  onSave: (updated: EditableSession) => void;
  /** Receives the live form state, plus the current dirty flag so a cancelled
   *  frame edit can restore it, so in-progress edits survive the frame editor. */
  onEditFrames?: (gameIndex: number, liveSession: EditableSession, wasDirty: boolean) => void;
  /** True when `session` already carries unsaved edits (e.g. returning from the
   *  frame editor) — keeps Cancel guarded instead of silently discarding them. */
  initiallyDirty?: boolean;
}) {
  const [sessionType, setSessionType] = useState<SessionType>('league');
  const [dateStr, setDateStr] = useState('');
  const [week, setWeek] = useState('');
  const [opponent, setOpponent] = useState('');
  const [tournamentName, setTournamentName] = useState('');
  const [tournamentFormat, setTournamentFormat] = useState('');
  const [tournamentPattern, setTournamentPattern] = useState('');
  const [madeCut, setMadeCut] = useState<MadeCut>('N/A');
  const [placement, setPlacement] = useState('');
  const [games, setGames] = useState<EditGame[]>([]);
  const [sessionNotes, setSessionNotes] = useState('');
  const [ballPickerOpen, setBallPickerOpen] = useState(false);
  const [ballPickerForIndex, setBallPickerForIndex] = useState<number | null>(null);
  const ballPickerFieldRef = useRef<'ball' | 'switchBall'>('ball');
  // Phase 31B
  const [house, setHouse] = useState('');
  const [condition, setCondition] = useState<LaneCondition | null>(null);
  const [availableBalls, setAvailableBalls] = useState<Ball[]>([]);
  // State, not a ref (P28): it decides whether the sheet may be dragged away.
  const [dirty, setDirty] = useState(false);
  const savedScoresRef = useRef<string[]>([]);
  // Mirrored so the populate effect can read the latest value without taking it
  // as a dependency — re-running that effect would wipe the edits it guards.
  const initiallyDirtyRef = useRef(initiallyDirty);
  initiallyDirtyRef.current = initiallyDirty;

  // Populate state from session whenever modal opens
  useEffect(() => {
    if (!session || !visible) return;
    let active = true;
    // Normally a fresh open starts clean, but a session handed back from the
    // frame editor already carries unsaved edits — stay dirty so Cancel warns.
    setDirty(initiallyDirtyRef.current);
    setSessionType(session.type);
    setDateStr(session.date);
    setWeek(session.week != null ? String(session.week) : '');
    setOpponent(session.opponent ?? '');
    setTournamentName(session.name ?? '');
    setTournamentFormat(session.format ?? '');
    setTournamentPattern(session.pattern ?? '');
    setMadeCut((session.madeCut as MadeCut) ?? 'N/A');
    setPlacement(session.placement ?? '');
    // F11: each game's score as it was saved, for the override confirm below.
    savedScoresRef.current = session.games.map(g => (g.score != null ? String(g.score) : ''));
    setGames(
      session.games.map(g => ({
        game: g.game,
        score: g.score != null ? String(g.score) : '',
        ball: g.ball ?? '',
        notes: g.notes ?? '',
        frames: g.frames ?? null,
        ...gameExtrasToForm(g),
      }))
    );
    setSessionNotes(session.notes ?? '');
    setHouse(session.house ?? '');
    setCondition(isCondition(session.condition) ? session.condition : null);
    readBalls().then(b => {
      if (active) setAvailableBalls(pickerBalls(b));
    });
    return () => { active = false; };
  }, [session, visible]);

  const markDirty = () => setDirty(true);

  function handleCancel() {
    if (dirty) {
      Alert.alert('Discard changes?', 'Your edits to this session will be lost.', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: onClose },
      ]);
    } else {
      onClose();
    }
  }

  // Snapshot the live form state as a Session. Used by Save, and by Edit Frames
  // so in-progress field edits survive the round trip to the frame editor.
  function buildSession(formGames: EditGame[] = games): EditableSession | null {
    if (!session) return null;
    return {
      // Phase 31B: start from the saved session so any field this sheet does
      // not edit (drill counts, anything newer) is carried, never dropped.
      ...session,
      id: session.id,
      type: sessionType,
      date: dateStr,
      week:
        sessionType === 'league' || sessionType === 'makeup'
          ? parseInt(week, 10) || null
          : null,
      opponent:
        sessionType === 'league' || sessionType === 'makeup'
          ? opponent.trim() || null
          : null,
      name: sessionType === 'tournament' ? tournamentName.trim() || null : null,
      format: sessionType === 'tournament' ? tournamentFormat.trim() || null : null,
      pattern: sessionType === 'tournament' ? tournamentPattern.trim() || null : null,
      madeCut: sessionType === 'tournament' ? madeCut : null,
      placement: sessionType === 'tournament' ? placement.trim() || null : null,
      games: formGames.map((g, i) => {
        const saved: Partial<GameEntry> = { ...(session.games[i] ?? {}) };
        for (const k of EXTRA_KEYS) delete saved[k];
        return {
          ...saved,
          game: g.game,
          score: g.score ? parseInt(g.score, 10) : null,
          ball: g.ball || null,
          frames: g.frames,
          notes: g.notes.trim() || null,
          ...gameExtrasFromForm(g),
        };
      }),
      notes: sessionNotes.trim() || null,
      house: house.trim() || null,
      condition,
      // Kept whatever the type (a type change must never delete drill counts).
      drill: session.drill ?? null,
    };
  }

  // F11 (Nov 15): typing a new score on a game that has frames used to save
  // silently, so the score (average) and the frames (strike %, leaves) then
  // disagreed. Same confirm the Log form uses: keep the frame score or override.
  /**
   * v2.1 P1: with the keyboard up, a tap reaches Edit frames / Ball directly.
   * Closing the keyboard ends the score edit, which can ask "Override saved
   * score?" -- when that question is coming, the tap only closes the keyboard
   * so the answer lands before the sheet moves on.
   */
  function holdForScoreOverride(): boolean {
    if (!Keyboard.isVisible()) return false;
    const pending = games.some((g, i) => {
      const saved = savedScoresRef.current[i] ?? '';
      return !!g.frames && g.frames.length > 0 && g.score !== '' && g.score !== saved;
    });
    if (pending) Keyboard.dismiss();
    return pending;
  }

  function confirmScoreOverride(i: number) {
    const g = games[i];
    const saved = savedScoresRef.current[i] ?? '';
    if (!g || !g.frames || g.frames.length === 0) return;
    if (g.score === '') {
      // S12: cleared by accident. A framed game never saves without a score.
      const back = saved || String(framedScore(g.frames) ?? '');
      if (back) setGames(prev => prev.map((gm, idx) => (idx === i ? { ...gm, score: back } : gm)));
      return;
    }
    if (g.score === saved) return;
    Alert.alert(
      'Override saved score?',
      `This game has frame data and was saved as ${saved || 'no score'}. Save ${g.score} instead? The frames stay as they are.`,
      [
        {
          text: 'Cancel',
          style: 'cancel',
          onPress: () =>
            setGames(prev => prev.map((gm, idx) => (idx === i ? { ...gm, score: saved } : gm))),
        },
        {
          text: 'Override',
          style: 'destructive',
          // Asked once: the new score is now the one to compare against.
          onPress: () => {
            savedScoresRef.current[i] = g.score;
          },
        },
      ]
    );
  }

  function handleSave() {
    if (!session) return;
    // v2.1 (review pass 2, pre-existing): with the score field focused, let
    // "Override saved score?" be answered before saving.
    if (holdForScoreOverride()) return;
    // S12: Save tapped with a framed game's score just cleared.
    const filled = games.map((g, i) => {
      if (g.score !== '' || !g.frames || g.frames.length === 0) return g;
      return { ...g, score: savedScoresRef.current[i] || String(framedScore(g.frames) ?? '') };
    });
    const hasScore = filled.some(g => g.score !== '');
    if (!hasScore && !(sessionType === 'practice' && drillShots(normalizeDrill(session.drill)) > 0)) {
      Alert.alert('No scores entered', 'Enter at least one score before saving.');
      return;
    }
    const bad = games.findIndex(g => gameExtrasInvalid(g).length > 0);
    if (bad >= 0) {
      Alert.alert(
        'Check game ' + games[bad].game,
        `${gameExtrasInvalid(games[bad]).join(', ')} can't be saved. Fix or clear it, then save.`
      );
      return;
    }
    const updated = buildSession(filled);
    if (!updated) return;

    // v2.1 P7: the success haptic fires in History once the save landed.
    onSave(updated);
  }

  const showWeek = sessionType === 'league' || sessionType === 'makeup';
  const showOpponent = sessionType === 'league' || sessionType === 'makeup';
  const showTournament = sessionType === 'tournament';

  if (!session) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      supportedOrientations={['portrait', 'landscape']}
      presentationStyle="pageSheet"
      // P28: follows the finger. With unsaved edits it springs back instead, and
      // the drag asks "Discard changes?" (iOS calls onRequestClose for it).
      allowSwipeDismissal={!dirty}
      onRequestClose={handleCancel}
    >
      <SafeAreaView style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity activeOpacity={0.6}
            onPress={handleCancel}
            style={styles.headerTap}
            accessibilityRole="button"
          >
            <Text style={styles.cancelBtn}>Cancel</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Edit session</Text>
          <TouchableOpacity activeOpacity={0.6}
            onPress={handleSave}
            style={styles.headerTap}
            accessibilityRole="button"
          >
            <Text style={styles.saveBtn}>Save</Text>
          </TouchableOpacity>
        </View>

        {/* v2.1 P1 / P8: the ScrollView insets itself by the keyboard (a
            KeyboardAvoidingView inside a pageSheet measured the wrong height),
            and a tap on a control with the keyboard up works the first time. */}
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.content}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            showsVerticalScrollIndicator={false}
          >
            {/* Session type */}
            <View style={styles.typeBar}>
              <SegmentedControl
                segments={SESSION_TYPE_SEGMENTS}
                value={sessionType}
                onChange={(k) => {
                  setSessionType(k);
                  markDirty();
                }}
                accessibilityLabel="Session type"
              />
            </View>

            {/* Date */}
            <DateRow
              label="Date"
              value={parseISODate(dateStr)}
              onPick={(d) => {
                setDateStr(toISODate(d));
                markDirty();
              }}
              showWeekday
              style={styles.card}
              labelStyle={styles.fieldLabel}
            />

            {/* Week */}
            {showWeek && (
              <View style={styles.card}>
                <EditableField
                  row
                  label="Week"
                  labelStyle={styles.fieldLabel}
                  inputStyle={styles.rowInput}
                  value={week}
                  onChangeText={(v: string) => {
                    setWeek(v);
                    markDirty();
                  }}
                  keyboardType="number-pad"
                  placeholder="—"
                  placeholderTextColor="#48484A"
                  returnKeyType="done"
                  selectTextOnFocus
                />
              </View>
            )}

            {/* Opponent */}
            {showOpponent && (
              <View style={styles.card}>
                <EditableField
                  row
                  label="Opponent"
                  labelStyle={styles.fieldLabel}
                  inputStyle={styles.rowInput}
                  value={opponent}
                  onChangeText={(v: string) => {
                    setOpponent(v);
                    markDirty();
                  }}
                  placeholder="Optional"
                  placeholderTextColor="#48484A"
                  returnKeyType="done"
                  autoCorrect={false}
                />
              </View>
            )}

            {/* Tournament fields */}
            {showTournament && (
              <>
                <View style={styles.card}>
                  <EditableField
                    row
                    label="Name"
                    labelStyle={styles.fieldLabel}
                    inputStyle={styles.rowInput}
                    value={tournamentName}
                    onChangeText={(v: string) => {
                      setTournamentName(v);
                      markDirty();
                    }}
                    placeholder="Tournament name"
                    placeholderTextColor="#48484A"
                    returnKeyType="done"
                    autoCorrect={false}
                  />
                </View>
                <View style={styles.card}>
                  <EditableField
                    row
                    label="Format"
                    labelStyle={styles.fieldLabel}
                    inputStyle={styles.rowInput}
                    value={tournamentFormat}
                    onChangeText={(v: string) => {
                      setTournamentFormat(v);
                      markDirty();
                    }}
                    placeholder="e.g. Match Play"
                    placeholderTextColor="#48484A"
                    returnKeyType="done"
                    autoCorrect={false}
                  />
                </View>
                <View style={styles.card}>
                  <EditableField
                    row
                    label="Pattern"
                    labelStyle={styles.fieldLabel}
                    inputStyle={styles.rowInput}
                    value={tournamentPattern}
                    onChangeText={(v: string) => {
                      setTournamentPattern(v);
                      markDirty();
                    }}
                    placeholder="e.g. Chameleon 39'"
                    placeholderTextColor="#48484A"
                    returnKeyType="done"
                    autoCorrect={false}
                  />
                </View>
                <View style={[styles.card, styles.segmentRow]}>
                  <Text style={styles.fieldLabel}>Made cut</Text>
                  <View style={styles.madeCutBar}>
                    <SegmentedControl
                      segments={MADE_CUT_SEGMENTS}
                      value={madeCut}
                      onChange={(k) => {
                        setMadeCut(k);
                        markDirty();
                      }}
                      accessibilityLabel="Made cut"
                    />
                  </View>
                </View>
                <View style={styles.card}>
                  <EditableField
                    row
                    label="Placement"
                    labelStyle={styles.fieldLabel}
                    inputStyle={styles.rowInput}
                    value={placement}
                    onChangeText={(v: string) => {
                      setPlacement(v);
                      markDirty();
                    }}
                    placeholder="e.g. 3rd"
                    placeholderTextColor="#48484A"
                    returnKeyType="done"
                    autoCorrect={false}
                  />
                </View>
              </>
            )}

            {/* Phase 31B: house + lanes */}
            <View style={styles.card}>
                <EditableField
                  row
                  label="House"
                  labelStyle={styles.fieldLabel}
                  inputStyle={styles.rowInput}
                  value={house}
                  onChangeText={(v: string) => {
                    setHouse(v);
                    markDirty();
                  }}
                  placeholder={DEFAULT_HOUSE}
                  placeholderTextColor="#48484A"
                  returnKeyType="done"
                  autoCorrect={false}
                />
              <View style={styles.laneRow}>
                <Text style={styles.fieldLabel}>Lanes</Text>
                <SegmentedControl
                  segments={CONDITION_SEGMENTS}
                  value={condition ?? ''}
                  onChange={k => {
                    setCondition(k === '' ? null : k);
                    markDirty();
                  }}
                  accessibilityLabel="Lane condition"
                />
              </View>
            </View>

            {/* Games */}
            {games.map((g, i) => (
              <View key={g.game} style={styles.gameCard}>
                <Text style={styles.gameLabel}>Game {g.game}</Text>

                {/* Score */}
                <EditableField
                  row
                  label="Score"
                  accessibilityLabel={`Game ${g.game} score`}
                  blockStyle={styles.scoreRow}
                  labelStyle={styles.fieldLabel}
                  inputStyle={styles.scoreInput}
                  value={g.score}
                  onChangeText={(v: string) => {
                    const val = cleanScore(v);
                    setGames(prev =>
                      prev.map((gm, idx) => (idx === i ? { ...gm, score: val } : gm))
                    );
                    markDirty();
                  }}
                  onEndEditing={() => confirmScoreOverride(i)}
                  keyboardType="number-pad"
                  placeholder="—"
                  placeholderTextColor="#48484A"
                  maxLength={3}
                  returnKeyType="done"
                  selectTextOnFocus
                />

                {/* Ball */}
                <TouchableOpacity activeOpacity={0.6}
                  style={styles.ballRow}
                  onPress={() => {
                    if (holdForScoreOverride()) return;
                    Keyboard.dismiss(); // v2.1 P1
                    ballPickerFieldRef.current = 'ball';
                    setBallPickerForIndex(i);
                    setBallPickerOpen(true);
                  }}
                >
                  <Text style={styles.fieldLabel}>Ball</Text>
                  <Text style={g.ball ? styles.fieldValueTeal : styles.fieldValueDim}>
                    {g.ball || 'Select...'}
                  </Text>
                </TouchableOpacity>

                {/* Phase 31B: line, speed, ball switch */}
                <GameExtrasFields
                  value={g}
                  onChange={(field, v) => {
                    setGames(prev => prev.map((gm, idx) => (idx === i ? { ...gm, [field]: v } : gm)));
                    markDirty();
                  }}
                  onPickSwitchBall={() => {
                    if (holdForScoreOverride()) return;
                    ballPickerFieldRef.current = 'switchBall';
                    setBallPickerForIndex(i);
                    setBallPickerOpen(true);
                  }}
                />

                {/* Frame data edit button */}
                {onEditFrames && (
                  <TouchableOpacity activeOpacity={0.6}
                    style={styles.editFramesButton}
                    onPress={() => {
                      // v2.1 P1: with the keyboard up, closing it can run the
                      // score field's "Override Saved Score?" check. When that
                      // question is pending, this tap only closes the keyboard so
                      // the answer lands before the sheet closes.
                      if (holdForScoreOverride()) return;
                      Keyboard.dismiss();
                      const live = buildSession();
                      if (live) onEditFrames(i, live, dirty);
                    }}
                  >
                    <Text style={styles.editFramesText}>
                      {g.frames && g.frames.length > 0 ? 'Edit frames' : 'Log frames'}
                    </Text>
                    <IconSymbol name="chevron.right" size={14} color="#8E8E93" />
                  </TouchableOpacity>
                )}

                {/* Game notes */}
                <TextInput
                  style={styles.gameNotesInput}
                  value={g.notes}
                  onChangeText={v => {
                    setGames(prev =>
                      prev.map((gm, idx) => (idx === i ? { ...gm, notes: v } : gm))
                    );
                    markDirty();
                  }}
                  placeholder="Game notes..."
                  placeholderTextColor="#48484A"
                  multiline
                />
              </View>
            ))}

            {/* Session notes */}
            <View style={styles.card}>
              <TextInput
                style={styles.sessionNotesInput}
                value={sessionNotes}
                onChangeText={v => {
                  setSessionNotes(v);
                  markDirty();
                }}
                placeholder="Session notes..."
                placeholderTextColor="#48484A"
                multiline
              />
            </View>

            <View style={styles.bottomSpacer} />
          </ScrollView>

        {/* Ball picker modal */}
        <Modal
          visible={ballPickerOpen}
          animationType="slide"
          supportedOrientations={['portrait', 'landscape']}
          presentationStyle="pageSheet"
          allowSwipeDismissal
          onRequestClose={() => setBallPickerOpen(false)}
        >
          <SafeAreaView style={styles.ballPickerContainer}>
            <View style={styles.ballPickerHeader}>
              <Text style={styles.ballPickerTitle}>Select ball</Text>
              <TouchableOpacity activeOpacity={0.6}
                onPress={() => setBallPickerOpen(false)}
                style={styles.headerTap}
                accessibilityRole="button"
              >
                <Text style={styles.saveBtn}>Cancel</Text>
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={styles.ballPickerContent}>
              {availableBalls.length === 0 ? (
                <Text style={styles.noBallsText}>
                  No active balls. Add balls in Settings.
                </Text>
              ) : (
                availableBalls.map(ball => {
                  const isSelected =
                    ballPickerForIndex !== null &&
                    games[ballPickerForIndex]?.[ballPickerFieldRef.current] === ball.name;
                  return (
                    <TouchableOpacity activeOpacity={0.6}
                      key={ball.id}
                      style={[
                        styles.ballPickerRow,
                        isSelected && styles.ballPickerRowSelected,
                      ]}
                      onPress={() => {
                        if (ballPickerForIndex !== null) {
                          setGames(prev =>
                            prev.map((g, idx) =>
                              idx === ballPickerForIndex
                                ? { ...g, [ballPickerFieldRef.current]: ball.name }
                                : g
                            )
                          );
                          markDirty();
                        }
                        haptic.select();
                        setBallPickerOpen(false);
                        setBallPickerForIndex(null);
                      }}
                    >
                      <StrengthDots strength={ball.strength} />
                      <Text style={styles.ballPickerName}>{ball.name}</Text>
                      {isSelected && (
                        <IconSymbol name="checkmark" size={16} color="#00CEC9" />
                      )}
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      </SafeAreaView>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  laneRow: {
    paddingVertical: 10,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
  },
  flex: { flex: 1 },
  container: { flex: 1, backgroundColor: '#000000' },

  // Header
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: '#38383A',
    backgroundColor: '#000000',
  },
  title: { fontSize: 17, fontWeight: '600', color: '#FFFFFF' },
  cancelBtn: { fontSize: 17, fontWeight: '500', color: '#8E8E93' },
  saveBtn: { fontSize: 17, fontWeight: '600', color: '#00CEC9' },

  headerTap: { minHeight: 44, minWidth: 44, justifyContent: 'center' }, // S17

  // Scroll content
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 40 },
  bottomSpacer: { height: 40 },

  // Type bar
  typeBar: { marginBottom: 16 },

  // Card
  card: {
    backgroundColor: '#1C1C1E',
    borderRadius: 13,
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  fieldLabel: { fontSize: 15, color: '#FFFFFF', fontWeight: '500' },
  fieldValueTeal: { fontSize: 15, color: '#00CEC9' },
  fieldValueDim: { fontSize: 15, color: '#8E8E93' },
  // S16: the input side of an EditableField row
  rowInput: { fontSize: 15, color: '#00CEC9' },
  segmentRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48 },

  // Date picker

  // Inputs

  // Game card
  gameCard: {
    backgroundColor: '#1C1C1E',
    borderRadius: 13,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 4,
    marginBottom: 12,
  },
  // v2.1 P11: sentence case like the Log form's game cards (no tiny all-caps)
  gameLabel: {
    fontSize: 17,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  scoreRow: {
    borderBottomWidth: 0.5,
    borderBottomColor: '#38383A',
  },
  scoreInput: {
    fontVariant: ['tabular-nums'], // v2.1 P10
    fontSize: 22,
    fontWeight: '300',
    color: '#00CEC9',
  },
  ballRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 46,
    borderBottomWidth: 0.5,
    borderBottomColor: '#38383A',
  },
  editFramesButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#2C2C2E',
    borderRadius: 10,
    paddingHorizontal: 14,
    minHeight: 44,
    marginBottom: 8,
  },
  editFramesText: { fontSize: 15, color: '#FFFFFF' },
  gameNotesInput: {
    fontSize: 14,
    color: '#8E8E93',
    paddingVertical: 10,
    minHeight: 36,
  },

  // Session notes
  sessionNotesInput: {
    fontSize: 14,
    color: '#8E8E93',
    paddingVertical: 14,
    minHeight: 56,
  },

  // Tournament Made Cut (v2.1 P5: segmented control, same width as the Log form)
  madeCutBar: { width: 170 },

  // Ball picker
  ballPickerContainer: { flex: 1, backgroundColor: '#000000' },
  ballPickerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: '#38383A',
  },
  ballPickerTitle: { fontSize: 17, fontWeight: '600', color: '#FFFFFF' },
  ballPickerContent: { paddingHorizontal: 16, paddingTop: 8 },
  ballPickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    gap: 12,
    borderBottomWidth: 0.5,
    borderBottomColor: '#38383A',
  },
  ballPickerRowSelected: { backgroundColor: '#1C1C1E' },
  ballPickerName: { flex: 1, fontSize: 16, color: '#FFFFFF', fontWeight: '500' },
  noBallsText: {
    color: '#8E8E93',
    fontSize: 15,
    textAlign: 'center',
    marginTop: 40,
  },
});
