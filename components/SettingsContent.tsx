import { animateNextLayout } from '@/src/v2/motion';
import { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  SafeAreaView,
  TextInput,
  Switch,
  Keyboard,
  Platform,
  Alert,
  ActionSheetIOS,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as Updates from 'expo-updates';
import Constants from 'expo-constants';
import { haptic } from '@/src/haptics';
import { readSettingsResult, writeSettings, readBallsResult, writeBalls, readSessionsResult } from '@/src/storage';
import {
  scheduleBackup,
  restoreBackup,
  exportBackup,
  pickBackupFile,
  summarizeBackup,
  restoreFromPickedJson,
  lastBackupAt,
  exportCsv,
  inspectBackupFile,
} from '@/src/backup';
import { readCertExpiry, restartCertReminder } from '@/src/notifications';
import { confirmDestructive } from '@/src/confirm';
import DateRow from '@/components/v2/DateRow';
import EditableField from '@/components/v2/EditableField';
import { readSessions } from '@/src/storage';
import { ballWear, gamesSince, sessionsToCsv } from '@/src/extras';
import type { Session } from '@/src/types';
import { notifyDataChanged } from '@/src/dataEvents';
import { formatShortDate, parseISODate, toISODate } from '@/src/dates';
import StrengthDots from '@/components/v2/StrengthDots';
import ScalePressable from '@/components/ScalePressable';
import SegmentedControl from '@/components/v2/SegmentedControl';
import type { Settings, Ball, Season } from '@/src/types';
import { getSeasons, newlyOutside, resolveSeasonRanges } from '@/src/seasons';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Props = {
  onClose: () => void;
  /** Set here, called by SettingsSheet when the sheet is dragged down: saves
   *  whatever is still open in a field, then closes. Done does the same. */
  requestCloseRef: { current: () => void };
  /** True while a season is half edited: the sheet can't be dragged away. */
  onLockChange: (locked: boolean) => void;
};

// ---------------------------------------------------------------------------
// Sub-components: strength dots
// ---------------------------------------------------------------------------

// v2.1 P5: the five 8pt dots were separate ~24x16pt tap targets with
// overlapping slop (easy to hit the wrong one). Now the dots are one 44pt
// control that opens a 1-5 action sheet.
const STRENGTH_OPTIONS = ['1 · Weakest', '2', '3', '4', '5 · Strongest'];

function TappableStrengthDots({
  strength,
  ballName,
  onPress,
}: {
  strength: number;
  ballName: string;
  onPress: (value: number) => void;
}) {
  function choose() {
    Keyboard.dismiss();
    if (Platform.OS !== 'ios') return;
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: `${ballName} strength`,
        options: [...STRENGTH_OPTIONS, 'Cancel'],
        cancelButtonIndex: STRENGTH_OPTIONS.length,
      },
      (i) => {
        if (i < STRENGTH_OPTIONS.length && i + 1 !== strength) onPress(i + 1);
      },
    );
  }
  return (
    <TouchableOpacity activeOpacity={0.6}
      style={styles.dotsTap}
      onPress={choose}
      accessibilityRole="button"
      accessibilityLabel={`Strength ${strength} of 5`}
      accessibilityHint="Opens a list to change it"
    >
      <StrengthDots strength={strength} />
    </TouchableOpacity>
  );
}

const STRENGTH_SEGMENTS = [
  { key: '1', label: '1' },
  { key: '2', label: '2' },
  { key: '3', label: '3' },
  { key: '4', label: '4' },
  { key: '5', label: '5' },
] as const;

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

function withCare(b: Ball, field: 'resurfacedOn' | 'oilExtractedOn', v: string | null): Ball {
  return field === 'resurfacedOn' ? { ...b, resurfacedOn: v } : { ...b, oilExtractedOn: v };
}

// Phase 31B data health: "45 sessions · 140 games · 98 with frames · backed up today".
function healthLine(sessions: Session[], backupAt: string | null): string {
  let games = 0;
  let framed = 0;
  for (const s of sessions) {
    for (const g of s.games ?? []) {
      if (g.score == null) continue;
      games++;
      if (g.frames && g.frames.length > 0) framed++;
    }
  }
  let backed = 'no backup file yet';
  if (backupAt) {
    const d = new Date(backupAt);
    const today = new Date();
    const sameDay = d.toDateString() === today.toDateString();
    backed = sameDay
      ? `backed up today ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
      : `backed up ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
  }
  return `${sessionsAndGames(sessions.length, games)} · ${framed} with frames · ${backed}`;
}

// A8-13: which version and update this phone is running, to check an update or a
// rollback arrived. It's the update's own ID, not the group ID of the OTA run.
function versionLine(): string {
  const version = Constants.expoConfig?.version ?? Updates.runtimeVersion ?? '';
  if (Updates.isEmbeddedLaunch || !Updates.updateId) return `mBowl ${version} · as installed`;
  const made = Updates.createdAt
    ? ` · ${Updates.createdAt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
    : '';
  return `mBowl ${version} · update ${Updates.updateId.slice(0, 8)}${made}`;
}

const sessionsAndGames = (sessions: number, games: number) =>
  `${sessions} session${sessions === 1 ? '' : 's'} · ${games} game${games === 1 ? '' : 's'}`;

const whenText = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : 'unknown date';

export default function SettingsContent({ onClose, requestCloseRef, onLockChange }: Props) {
  const [settings, setSettings] = useState<Settings>({});
  // Export in flight — ignores a second tap so two share sheets can't stack.
  const [exporting, setExporting] = useState(false);

  const [balls, setBalls] = useState<Ball[]>([]);
  // v2.1 (review pass 2): the latest roster for callbacks that outlive a
  // render (the strength action sheet answers after a rename may have saved).
  const ballsRef = useRef<Ball[]>([]);
  useEffect(() => {
    ballsRef.current = balls;
  }, [balls]);
  const [editingBallId, setEditingBallId] = useState<string | null>(null);
  const [editingBallName, setEditingBallName] = useState('');

  const [addingBall, setAddingBall] = useState(false);
  const [newBallName, setNewBallName] = useState('');
  const [newBallStrength, setNewBallStrength] = useState(3);

  // Season editor: a single draft panel drives both add and edit. `isNew`
  // distinguishes an append from an in-place replace. Delete is edit-only.
  const [seasonDraft, setSeasonDraft] = useState<Season | null>(null);
  const [seasonDraftIsNew, setSeasonDraftIsNew] = useState(false);

  // F5 (Nov 15): whether each key read back cleanly when the sheet loaded. A
  // read that failed or came back corrupt shows defaults (empty seasons, no
  // balls) -- saving "defaults + one edit" over it would erase the real data,
  // and settings has no shadow key. So a bad read blocks saving that key.
  // The sheet is the only writer of settings + balls while it's open, so the
  // copy loaded here stays current; it is re-read after a Restore (A8).
  const settingsReadable = useRef(false);
  const ballsReadable = useRef(false);
  const [restoring, setRestoring] = useState(false);
  // Phase 31B: data health + ball care (display-only reads; ball dates save
  // through saveBallsData like every other ball change).
  const [sessionsForStats, setSessionsForStats] = useState<Session[]>([]);
  const [backupAt, setBackupAt] = useState<string | null>(null);
  // A9-16: false until both reads are in -- the first frame used to say
  // "0 sessions · no backup file yet" and "No balls in roster".
  const [healthLoaded, setHealthLoaded] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // S7: undefined = still reading, null = this build has no readable date.
  const [certEnds, setCertEnds] = useState<Date | null | undefined>(undefined);
  useEffect(() => { void readCertExpiry().then(setCertEnds); }, []);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [careEdit, setCareEdit] = useState<{ ballId: string; field: 'resurfacedOn' | 'oilExtractedOn'; date: Date; openedOn: string } | null>(null);
  async function loadHealth() {
    const [saved, at] = await Promise.all([readSessions(), lastBackupAt()]);
    setSessionsForStats(saved);
    setBackupAt(at);
    setHealthLoaded(true);
  }
  useEffect(() => { void loadHealth(); }, []);

  // D5 / F14 (Phase 31A): goal fields used to save only on blur, with the
  // settings from the last render -- tapping Done with the keyboard up could
  // close the sheet before the blur save ran. Now every keystroke schedules a
  // save of the latest value, and blur / Done / closing the sheet flushes it.
  const latestSettingsRef = useRef<Settings>({});
  const goalTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Review fix: every load / save / rollback goes through applySettings, so the
  // ref is never behind what is on screen (a goal keystroke in the first frame
  // after load must not build on {} and write a settings blob with no seasons).
  function applySettings(v: Settings) {
    latestSettingsRef.current = v;
    setSettings(v);
  }
  function setGoal(patch: Partial<Settings>) {
    const next = { ...latestSettingsRef.current, ...patch };
    latestSettingsRef.current = next;
    setSettings(next);
    if (goalTimer.current) clearTimeout(goalTimer.current);
    goalTimer.current = setTimeout(() => {
      goalTimer.current = null;
      void saveSettingsData(latestSettingsRef.current);
    }, 600);
  }
  function flushGoals() {
    if (!goalTimer.current) return;
    clearTimeout(goalTimer.current);
    goalTimer.current = null;
    void saveSettingsData(latestSettingsRef.current);
  }
  useEffect(() => () => flushGoals(), []); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadData(): Promise<void> {
    const [s, b] = await Promise.all([readSettingsResult(), readBallsResult()]);
    settingsReadable.current = s.status === 'ok' || s.status === 'missing';
    ballsReadable.current = b.status === 'ok' || b.status === 'missing';
    applySettings(s.value);
    setBalls(b.value);
    lastSavedSettings.current = s.value;
    lastSavedBalls.current = b.value;
    void loadHealth();
  }

  // Load settings + balls on mount
  useEffect(() => {
    let active = true;
    (async () => {
      const [s, b] = await Promise.all([readSettingsResult(), readBallsResult()]);
      if (!active) return;
      settingsReadable.current = s.status === 'ok' || s.status === 'missing';
      ballsReadable.current = b.status === 'ok' || b.status === 'missing';
      applySettings(s.value);
      setBalls(b.value);
      lastSavedSettings.current = s.value;
      lastSavedBalls.current = b.value;
      setLoaded(true);
    })();
    return () => { active = false; };
  }, []);

  // ---------------------------------------------------------------------------
  // Persistence helpers
  // ---------------------------------------------------------------------------

  function refuseUnreadable(what: string) {
    Alert.alert(
      `Can't save ${what}`,
      `Your saved ${what} couldn't be read, so nothing was changed (saving now could erase them). Close Settings and relaunch the app, then try again.`
    );
  }

  // The screen updates at once (controlled Switches would snap back while the
  // write is in flight) and rolls back if the save is refused or fails.
  // lastSaved* = what is on disk, the rollback target.
  const lastSavedSettings = useRef<Settings | null>(null);
  const lastSavedBalls = useRef<Ball[] | null>(null);

  async function saveSettingsData(updated: Settings) {
    if (!settingsReadable.current) {
      if (lastSavedSettings.current) applySettings(lastSavedSettings.current);
      refuseUnreadable('settings');
      return;
    }
    applySettings(updated);
    const ok = await writeSettings(updated);
    if (!ok) {
      if (lastSavedSettings.current) applySettings(lastSavedSettings.current);
      Alert.alert("Couldn't save settings", 'The phone could not save the change (storage may be full).');
      return;
    }
    lastSavedSettings.current = updated;
    scheduleBackup();
    notifyDataChanged('settings');
  }

  async function saveBallsData(updated: Ball[]) {
    if (!ballsReadable.current) {
      if (lastSavedBalls.current) setBalls(lastSavedBalls.current);
      refuseUnreadable('balls');
      return;
    }
    setBalls(updated);
    const ok = await writeBalls(updated);
    if (!ok) {
      if (lastSavedBalls.current) setBalls(lastSavedBalls.current);
      Alert.alert("Couldn't save balls", 'The phone could not save the change (storage may be full).');
      return;
    }
    lastSavedBalls.current = updated;
    scheduleBackup();
  }

  // S3: "Restore from backup" puts back the automatic file, and that file is
  // rewritten after every save -- so it normally equals what's on the phone. It
  // used to say "Your data has been restored" to someone undoing a delete, with
  // the session still gone. Now it says what the file holds and what undoes what.
  async function startRestoreFromBackup() {
    if (restoring) return;
    const file = await inspectBackupFile();
    if ('error' in file) {
      Alert.alert("Couldn't restore", file.error);
      return;
    }
    const { sessions, games, exportedAt } = file.summary;
    Alert.alert(
      'Restore from backup?',
      `The automatic backup: ${sessionsAndGames(sessions, games)}, saved ${whenText(exportedAt)}.\n\nIt is updated after every change, so it only helps when something on the phone looks damaged. To undo a delete or a wrong edit, use Restore from file… and pick a copy in On My iPhone → mBowl → Backups: "kept" is from before a delete, "edit" from before an edit.\n\nThis replaces all data on the phone. What's on it now is kept in Backups first.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          style: 'destructive',
          onPress: async () => {
            setRestoring(true);
            try {
              const result = await restoreBackup();
              if (result.success) {
                await loadData();
                haptic.success();
                Alert.alert('Backup restored', `The phone now has the ${sessionsAndGames(sessions, games)} from that backup.`);
              } else {
                Alert.alert("Couldn't restore", result.error ?? 'Something went wrong. Nothing was changed.');
              }
            } finally {
              setRestoring(false);
            }
          },
        },
      ]
    );
  }

  // A7: Restore from file… -- pick a backup .json, show what's in it, confirm.
  const pickingRef = useRef(false);
  async function startRestoreFromFile() {
    if (restoring || pickingRef.current) return; // a double tap opens one picker
    pickingRef.current = true;
    let picked: Awaited<ReturnType<typeof pickBackupFile>>;
    try {
      picked = await pickBackupFile();
    } finally {
      pickingRef.current = false;
    }
    if (picked === null) return; // cancelled
    if ('error' in picked) {
      Alert.alert("Couldn't restore", picked.error);
      return;
    }
    const summary = summarizeBackup(picked.json);
    if ('error' in summary) {
      Alert.alert("Couldn't restore", summary.error);
      return;
    }
    const { sessions, games, exportedAt } = summary.summary;
    Alert.alert(
      'Restore from this file?',
      `${picked.name}\n${sessionsAndGames(sessions, games)} · saved ${whenText(exportedAt)}\n\nThis replaces ALL data on the phone (sessions, balls, settings, reference). What's on the phone now is kept as a copy in Files → mBowl → Backups first.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          style: 'destructive',
          onPress: async () => {
            setRestoring(true);
            try {
              const result = await restoreFromPickedJson(picked.json);
              if (result.success) {
                await loadData();
                haptic.success();
                Alert.alert(
                  'Backup restored',
                  `${sessions} sessions restored. If anything still looks out of date, close and reopen the app.`
                );
              } else {
                Alert.alert("Couldn't restore", result.error ?? 'Something went wrong. Nothing was changed.');
              }
            } finally {
              setRestoring(false);
            }
          },
        },
      ]
    );
  }

  // ---------------------------------------------------------------------------
  // Ball actions
  // ---------------------------------------------------------------------------

  function toggleBall(id: string) {
    saveBallsData(balls.map(b => (b.id === id ? { ...b, active: !b.active } : b)));
  }

  // The one open rename. A blur, the keyboard's Done and closing the sheet can
  // all commit it; only the first one does.
  const renamingRef = useRef<string | null>(null);

  function startRename(ball: Ball) {
    // v2.1 P1 (review W2): a tap on another ball's name now lands while the
    // first rename is still open -- commit that one first, or its input
    // unmounts before its onBlur can save the new name.
    if (editingBallId && editingBallId !== ball.id) void commitRename(editingBallId);
    renamingRef.current = ball.id;
    setEditingBallId(ball.id);
    setEditingBallName(ball.name);
  }

  async function commitRename(id: string): Promise<void> {
    if (renamingRef.current !== id) return;
    renamingRef.current = null;
    const name = editingBallName.trim();
    // Only close this ball's field (a late blur must not close the next one).
    setEditingBallId(cur => (cur === id ? null : cur));
    const old = ballsRef.current.find(b => b.id === id)?.name;
    if (!name || !old || name === old) return;
    // S13: games store the ball's NAME, so a rename starts a new ball as far as
    // Stats, Ball care and "Start here" are concerned. Say so before doing it.
    const games = gamesSince(sessionsForStats, old, '');
    if (games > 0) {
      const go = await new Promise<boolean>(resolve =>
        Alert.alert(
          `Rename "${old}"?`,
          `${games} saved game${games === 1 ? '' : 's'} keep${games === 1 ? 's' : ''} the old name. Stats will show two balls, and Ball care and "Start here" begin again for "${name}". Renaming it back undoes this.`,
          [
            { text: 'Keep old name', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Rename', onPress: () => resolve(true) },
          ],
          { cancelable: false },
        )
      );
      if (!go) return;
    }
    await saveBallsData(ballsRef.current.map(b => (b.id === id ? { ...b, name } : b)));
  }

  function changeStrength(id: string, value: number) {
    haptic.select();
    saveBallsData(ballsRef.current.map(b => (b.id === id ? { ...b, strength: value } : b)));
  }

  async function saveCareEdit(): Promise<void> {
    if (!careEdit) return;
    const { ballId, field, date } = careEdit;
    animateNextLayout();
    setCareEdit(null);
    await saveBallsData(ballsRef.current.map(b => (b.id === ballId ? withCare(b, field, toISODate(date)) : b)));
  }

  /** False when the ball can't be added as typed (says why). */
  async function addBall(): Promise<boolean> {
    const trimmed = newBallName.trim();
    if (!trimmed) return false;
    // S13: two balls with one name would share every game.
    if (ballsRef.current.some(b => b.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      Alert.alert('Already in your roster', `There is already a ball called "${trimmed}". Give this one a different name.`);
      return false;
    }
    const newBall: Ball = {
      id: String(Date.now()),
      name: trimmed,
      short: trimmed.substring(0, 3).toUpperCase(),
      strength: newBallStrength,
      active: true,
    };
    // From the ref: closing Settings can save a rename just before this.
    const updated = [...ballsRef.current, newBall].sort((a, b) => a.strength - b.strength);
    animateNextLayout();
    setNewBallName('');
    setNewBallStrength(3);
    setAddingBall(false);
    await saveBallsData(updated);
    return true;
  }

  // ---------------------------------------------------------------------------
  // Season actions — a season save is an EXPLICIT persist. When settings.seasons
  // was absent (synthesized from defaults), the first save here materializes the
  // full list. seasonStart/seasonEnd are never touched.
  // ---------------------------------------------------------------------------

  function slugify(label: string, existingIds: string[]): string {
    const base =
      label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') ||
      `season-${Date.now()}`;
    let id = base;
    let n = 2;
    while (existingIds.includes(id)) id = `${base}-${n++}`;
    return id;
  }

  // What the open editor started from: a changed one is never dropped silently.
  const seasonOpenedRef = useRef<string>('');
  const seasonDirty = seasonDraft !== null && JSON.stringify(seasonDraft) !== seasonOpenedRef.current;
  const newBallDirty = addingBall && newBallName.trim() !== '';
  const careDirty = careEdit !== null && toISODate(careEdit.date) !== careEdit.openedOn;
  // Drag to close is off while something has its own Save button and isn't saved.
  const unsaved = seasonDirty || newBallDirty || careDirty;
  useEffect(() => { onLockChange(unsaved); }, [unsaved, onLockChange]);

  function openAddSeason() {
    animateNextLayout();
    setSeasonDraftIsNew(true);
    const blank = { id: '', label: '', short: '', start: toISODate(new Date()) };
    seasonOpenedRef.current = JSON.stringify(blank);
    setSeasonDraft(blank);
  }

  function openEditSeason(season: Season) {
    animateNextLayout();
    setSeasonDraftIsNew(false);
    seasonOpenedRef.current = JSON.stringify(season);
    setSeasonDraft({ ...season });
  }

  function closeSeasonEditor() {
    animateNextLayout();
    setSeasonDraft(null);
  }

  // V4-1: one warning for both ways nights can fall outside every season.
  function outsideNote(after: Season[]): string {
    const n = newlyOutside(sessionsForStats.map(s => s.date), getSeasons(settings), after);
    if (n === 0) return '';
    const first = resolveSeasonRanges(after)[0];
    return `${n} session${n === 1 ? '' : 's'} before ${formatShortDate(first.start)} will only show under All-Time.`;
  }

  /** Returns true when the season was saved. */
  async function saveSeasonDraft(): Promise<boolean> {
    if (!seasonDraft) return true;
    const label = seasonDraft.label.trim();
    if (!label || !seasonDraft.start) {
      Alert.alert('Name the season', 'A season needs a name before it can be saved.');
      return false;
    }
    const clash = getSeasons(settings).find(s => s.start === seasonDraft.start && (seasonDraftIsNew || s.id !== seasonDraft.id));
    if (clash) {
      Alert.alert('Same start date', `"${clash.label}" already starts on ${formatShortDate(clash.start)}. Two seasons can't start on the same day.`);
      return false;
    }
    const short = seasonDraft.short.trim() || label;
    // Phase 29: optional league-week count (Path to goal). Blank = not set.
    const weeks = typeof seasonDraft.weeks === 'number' && seasonDraft.weeks > 0 ? seasonDraft.weeks : null;

    const current = getSeasons(settings);
    let updated: Season[];
    if (seasonDraftIsNew) {
      const id = slugify(label, current.map(s => s.id));
      updated = [...current, { id, label, short, start: seasonDraft.start, weeks }];
    } else {
      updated = current.map(s =>
        s.id === seasonDraft.id ? { ...s, label, short, start: seasonDraft.start, weeks } : s,
      );
    }
    updated.sort((a, b) => a.start.localeCompare(b.start));
    const outside = outsideNote(updated);
    if (outside) {
      const go = await new Promise<boolean>(resolve =>
        Alert.alert('Move the start date?', `${outside} Nothing is deleted; moving the date back undoes it.`, [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Save', onPress: () => resolve(true) },
        ], { cancelable: false })
      );
      if (!go) return false;
    }
    haptic.tap();
    void saveSettingsData({ ...latestSettingsRef.current, seasons: updated });
    closeSeasonEditor();
    return true;
  }

  function deleteSeasonDraft() {
    if (!seasonDraft || seasonDraftIsNew) return;
    const current = getSeasons(settings);
    if (current.length <= 1) {
      Alert.alert("Can't delete this season", 'At least one season must remain.');
      return;
    }
    const updated = current.filter(s => s.id !== seasonDraft.id);
    // A7-3: a season's nights join the season BEFORE it, so the first season's
    // have nowhere to go.
    const outside = outsideNote(updated);
    confirmDestructive({
      title: `Delete "${seasonDraft.label}"?`,
      message: `${outside || 'Its sessions join the season before it.'} No session is deleted.`,
      action: 'Delete season',
      onConfirm: () => {
        void saveSettingsData({ ...latestSettingsRef.current, seasons: updated });
        closeSeasonEditor();
      },
    });
  }

  function askToSave(title: string, message: string): Promise<'stay' | 'drop' | 'save'> {
    return new Promise(resolve =>
      Alert.alert(title, message, [
        { text: 'Keep editing', style: 'cancel', onPress: () => resolve('stay') },
        { text: "Don't save", style: 'destructive', onPress: () => resolve('drop') },
        { text: 'Save', onPress: () => resolve('save') },
      ], { cancelable: false })
    );
  }

  /** Before the open season editor is replaced or closed. True = go on. */
  async function settleSeason(): Promise<boolean> {
    if (!seasonDirty) return true;
    const answer = await askToSave('Save this season?', 'You changed a season and have not saved it.');
    if (answer === 'save') return saveSeasonDraft();
    return answer === 'drop';
  }

  // Every way out of Settings (A7-5): save what is still open in a field first.
  // Whatever has its own Save button is asked about.
  const closingRef = useRef(false);
  async function requestClose() {
    if (closingRef.current) return;
    closingRef.current = true;
    try {
      Keyboard.dismiss();
      flushGoals();
      if (renamingRef.current) await commitRename(renamingRef.current);
      if (!(await settleSeason())) return;
      if (newBallDirty) {
        const answer = await askToSave(`Add "${newBallName.trim()}"?`, 'You typed a new ball and have not saved it.');
        if (answer === 'stay' || (answer === 'save' && !(await addBall()))) return;
      }
      if (careDirty) {
        const answer = await askToSave('Save the new date?', 'You changed a Ball care date and have not saved it.');
        if (answer === 'stay') return;
        if (answer === 'save') await saveCareEdit();
      }
      onClose();
    } finally {
      closingRef.current = false;
    }
  }
  requestCloseRef.current = () => void requestClose();

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const resolvedSeasons = resolveSeasonRanges(getSeasons(settings));

  function renderSeasonEditor() {
    if (!seasonDraft) return null;
    return (
      <View style={styles.seasonEditor}>
        <TextInput
          style={styles.addBallInput}
          value={seasonDraft.label}
          onChangeText={t => setSeasonDraft(d => (d ? { ...d, label: t } : d))}
          placeholder="Season name"
          placeholderTextColor="#48484A"
          returnKeyType="done"
          autoCorrect={false}
          autoFocus
        />
        <TextInput
          style={styles.addBallInput}
          value={seasonDraft.short}
          onChangeText={t => setSeasonDraft(d => (d ? { ...d, short: t } : d))}
          placeholder="Short name for the season menu, e.g. Winners 25"
          placeholderTextColor="#48484A"
          returnKeyType="done"
          autoCorrect={false}
          maxLength={16}
        />
        <DateRow
          label="Start date"
          value={parseISODate(seasonDraft.start)}
          onPick={d => setSeasonDraft(prev => (prev ? { ...prev, start: toISODate(d) } : prev))}
          labelStyle={styles.fieldLabel}
        />
        {/* Phase 29: season length for Path to goal on Stats. Saved with the
            season (Save below), so no blur-save path. */}
        <EditableField
          row
          label="League weeks"
          accessibilityLabel="League weeks in this season"
          labelStyle={styles.fieldLabel}
          inputStyle={styles.goalInput}
          value={seasonDraft.weeks != null ? String(seasonDraft.weeks) : ''}
          onChangeText={(v: string) => {
            const digits = v.replace(/[^0-9]/g, '');
            setSeasonDraft(d =>
              d ? { ...d, weeks: digits === '' ? null : Math.min(99, parseInt(digits, 10)) } : d,
            );
          }}
          keyboardType="number-pad"
          placeholder="—"
          placeholderTextColor="#48484A"
          maxLength={2}
          returnKeyType="done"
        />
        <View style={styles.seasonEditorButtons}>
          <ScalePressable
            style={[styles.saveBtn, styles.seasonSaveBtn, !seasonDraft.label.trim() && styles.saveBtnDisabled]}
            onPress={() => void saveSeasonDraft()}
            disabled={!seasonDraft.label.trim()}
          >
            <Text style={styles.saveBtnText}>{seasonDraftIsNew ? 'Add season' : 'Save'}</Text>
          </ScalePressable>
          {!seasonDraftIsNew && (
            <ScalePressable style={styles.seasonDeleteBtn} onPress={deleteSeasonDraft}>
              <Text style={styles.seasonDeleteText}>Delete</Text>
            </ScalePressable>
          )}
        </View>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.title}>Settings</Text>
        <TouchableOpacity activeOpacity={0.6}
          style={styles.headerTap}
          onPress={() => void requestClose()}
          accessibilityRole="button"
        >
          <Text style={styles.done}>Done</Text>
        </TouchableOpacity>
      </View>

      {/* v2.1 P1 / P8: the ScrollView insets itself by the keyboard, and taps
          on controls work the first time with the keyboard up. */}
      <View style={styles.kavFlex}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {/* Phase 31A: the legacy Season Start/End card is no longer shown --
            Seasons below replaced it (Phase 24). seasonStart / seasonEnd stay in
            settings untouched (weekFor() falls back to seasonStart only for a
            date before every season). */}
        {/* ----------------------------------------------------------------
            Seasons (Phase 24) — gapless. Only start is stored; each end is
            derived as the next start minus a day. Adding a season is how a
            season rolls over.
        ---------------------------------------------------------------- */}
        <View style={styles.sectionRow}>
          <Text style={styles.sectionLabel}>Seasons</Text>
          <TouchableOpacity activeOpacity={0.6}
            style={styles.addLinkTap}
            hitSlop={{ left: 12, right: 12 }}
            onPress={() => {
              if (seasonDraft && seasonDraftIsNew) closeSeasonEditor();
              else void settleSeason().then(ok => { if (ok) openAddSeason(); });
            }}
          >
            <Text style={styles.addLink}>
              {seasonDraft && seasonDraftIsNew ? 'Cancel' : 'Add season'}
            </Text>
          </TouchableOpacity>
        </View>

        {seasonDraft && seasonDraftIsNew && (
          <View style={styles.card}>{renderSeasonEditor()}</View>
        )}

        <View style={styles.card}>
          {resolvedSeasons.map((s, index) => (
            <View key={s.id}>
              {index > 0 && <View style={styles.separator} />}
              {seasonDraft && !seasonDraftIsNew && seasonDraft.id === s.id ? (
                renderSeasonEditor()
              ) : (
                <TouchableOpacity activeOpacity={0.6} style={styles.seasonRow} onPress={() => void settleSeason().then(ok => { if (ok) openEditSeason(s); })}>
                  <View style={styles.seasonRowText}>
                    <Text style={styles.seasonLabel}>{s.label}</Text>
                    <Text style={styles.seasonRange}>
                      {formatShortDate(s.start)} → {s.end ? formatShortDate(s.end) : 'open'}
                      {s.weeks ? ` · ${s.weeks} wks` : ''}
                    </Text>
                  </View>
                  <Text style={styles.seasonShort}>{s.short}</Text>
                </TouchableOpacity>
              )}
            </View>
          ))}
        </View>

        {/* ----------------------------------------------------------------
            Goals
        ---------------------------------------------------------------- */}
        <Text style={styles.sectionLabel}>Goals</Text>
        <View style={styles.card}>
          <EditableField
            row
            label="Target average"
            labelStyle={styles.fieldLabel}
            inputStyle={styles.goalInput}
            value={settings.targetAverage != null ? String(settings.targetAverage) : ''}
            onChangeText={(v: string) => {
              const digits = v.replace(/[^0-9]/g, '');
              setGoal({ targetAverage: digits === '' ? null : Math.min(300, parseInt(digits, 10)) });
            }}
            onBlur={flushGoals}
            keyboardType="number-pad"
            placeholder="—"
            placeholderTextColor="#48484A"
            maxLength={3}
            returnKeyType="done"
          />
          <EditableField
            row
            label="Target series"
            blockStyle={styles.fieldRowLast}
            labelStyle={styles.fieldLabel}
            inputStyle={styles.goalInput}
            value={settings.targetSeries != null ? String(settings.targetSeries) : ''}
            onChangeText={(v: string) => {
              const digits = v.replace(/[^0-9]/g, '');
              setGoal({ targetSeries: digits === '' ? null : Math.min(900, parseInt(digits, 10)) });
            }}
            onBlur={flushGoals}
            keyboardType="number-pad"
            placeholder="—"
            placeholderTextColor="#48484A"
            maxLength={3}
            returnKeyType="done"
          />
        </View>

        {/* ----------------------------------------------------------------
            Ball Roster
        ---------------------------------------------------------------- */}
        <View style={styles.sectionRow}>
          <Text style={styles.sectionLabel}>Ball roster</Text>
          <TouchableOpacity activeOpacity={0.6}
            style={styles.addLinkTap}
            hitSlop={{ left: 12, right: 12 }}
            onPress={() => {
              animateNextLayout();
              setAddingBall(v => !v);
            }}
          >
            <Text style={styles.addLink}>{addingBall ? 'Cancel' : 'Add ball'}</Text>
          </TouchableOpacity>
        </View>

        {/* Add Ball form */}
        {addingBall && (
          <View style={styles.card}>
            <TextInput
              style={styles.addBallInput}
              value={newBallName}
              onChangeText={setNewBallName}
              placeholder="Ball name"
              placeholderTextColor="#48484A"
              returnKeyType="done"
              autoCorrect={false}
              autoFocus
            />
            <Text style={styles.strengthTitle}>Strength</Text>
            <View style={styles.strengthRow}>
              <SegmentedControl
                segments={STRENGTH_SEGMENTS}
                value={String(newBallStrength) as (typeof STRENGTH_SEGMENTS)[number]['key']}
                onChange={(k) => setNewBallStrength(Number(k))}
                accessibilityLabel="Ball strength"
              />
            </View>
            <ScalePressable
              style={[styles.saveBtn, !newBallName.trim() && styles.saveBtnDisabled]}
              onPress={() => void addBall()}
              disabled={!newBallName.trim()}
            >
              <Text style={styles.saveBtnText}>Save ball</Text>
            </ScalePressable>
          </View>
        )}

        {/* Ball list */}
        {!loaded ? null : balls.length === 0 ? (
          <View style={[styles.card, styles.emptyCard]}>
            <Text style={styles.emptyText}>No balls in roster.</Text>
          </View>
        ) : (
          <View style={styles.card}>
            {balls.map((ball, index) => (
              <View key={ball.id}>
                {index > 0 && <View style={styles.separator} />}
                <View style={styles.ballRow}>
                  <TappableStrengthDots
                    strength={ball.strength}
                    ballName={ball.name}
                    onPress={(v) => changeStrength(ball.id, v)}
                  />

                  {editingBallId === ball.id ? (
                    <TextInput
                      style={styles.ballNameEdit}
                      value={editingBallName}
                      onChangeText={setEditingBallName}
                      onBlur={() => void commitRename(ball.id)}
                      onSubmitEditing={() => void commitRename(ball.id)}
                      autoFocus
                      returnKeyType="done"
                      autoCorrect={false}
                    />
                  ) : (
                    <TouchableOpacity activeOpacity={0.6}
                      style={styles.ballNameTap}
                      onPress={() => startRename(ball)}
                      accessibilityRole="button"
                      accessibilityLabel={ball.name}
                      accessibilityHint="Tap to rename"
                    >
                      <Text style={[styles.ballName, !ball.active && styles.ballNameDim]}>
                        {ball.name}
                      </Text>
                    </TouchableOpacity>
                  )}

                  <Switch
                    value={ball.active}
                    onValueChange={() => toggleBall(ball.id)}
                    accessibilityLabel={`${ball.name} in the ball picker`}
                    trackColor={{ false: '#38383A', true: '#00CEC9' }}
                    thumbColor="#FFFFFF"
                    ios_backgroundColor="#38383A"
                  />
                </View>
              </View>
            ))}
          </View>
        )}

        {/* ----------------------------------------------------------------
            Export Backup (Phase 26.0b) + Restore from Backup
        ---------------------------------------------------------------- */}
        {/* ----------------------------------------------------------------
            Phase 31B: Ball care -- games since the last resurface / oil
            extraction, counted from history. No thresholds; just the count.
        ---------------------------------------------------------------- */}
        {balls.some(b => b.active) && (
          <>
            <Text style={styles.sectionLabel}>Ball care</Text>
            <View style={styles.card}>
              {balls.filter(b => b.active).map((ball, index) => {
                const wear = ballWear(sessionsForStats, ball);
                return (
                  <View key={ball.id}>
                    {index > 0 && <View style={styles.separator} />}
                    <View style={styles.careBlock}>
                      <Text style={styles.careName} numberOfLines={1}>{ball.name}</Text>
                      {(['resurfacedOn', 'oilExtractedOn'] as const).map(field => {
                        const w = field === 'resurfacedOn' ? wear.resurfaced : wear.oil;
                        const editing = careEdit?.ballId === ball.id && careEdit.field === field;
                        return (
                          <View key={field}>
                            <TouchableOpacity activeOpacity={0.6}
                              style={styles.careRow}
                              onPress={() => {
                                Keyboard.dismiss();
                                animateNextLayout();
                                const from = parseISODate(ball[field]);
                                setCareEdit(editing ? null : { ballId: ball.id, field, date: from, openedOn: toISODate(from) });
                              }}
                              accessibilityRole="button"
                              accessibilityState={{ expanded: editing }}
                            >
                              <Text style={styles.careLabel}>
                                {field === 'resurfacedOn' ? 'Resurfaced' : 'Oil extracted'}
                              </Text>
                              <Text style={w ? styles.careValue : styles.valueDim}>
                                {w ? `${formatShortDate(w.date)} · ${w.games} game${w.games === 1 ? '' : 's'} since` : 'Not set'}
                              </Text>
                            </TouchableOpacity>
                            {editing && careEdit && (
                              <View style={styles.pickerWrap}>
                                <View style={styles.careActions}>
                                  {ball[field] ? (
                                    <TouchableOpacity activeOpacity={0.6}
                                      style={styles.careAction}
                                      onPress={() => {
                                        animateNextLayout();
                                        setCareEdit(null);
                                        saveBallsData(balls.map(b => (b.id === ball.id ? withCare(b, field, null) : b)));
                                      }}
                                    >
                                      <Text style={styles.careClear}>Clear</Text>
                                    </TouchableOpacity>
                                  ) : <View />}
                                  <TouchableOpacity activeOpacity={0.6}
                                    style={styles.careAction}
                                    onPress={() => {
                                      haptic.tap();
                                      void saveCareEdit();
                                    }}
                                  >
                                    <Text style={styles.pickerDoneText}>Save</Text>
                                  </TouchableOpacity>
                                </View>
                                <DateTimePicker
                                  value={careEdit.date}
                                  mode="date"
                                  display="spinner"
                                  maximumDate={new Date()}
                                  onValueChange={(_e: unknown, d: Date) =>
                                    setCareEdit(prev => (prev ? { ...prev, date: d } : prev))
                                  }
                                  textColor="#FFFFFF"
                                  style={styles.datePicker}
                                />
                              </View>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  </View>
                );
              })}
            </View>
          </>
        )}

        {/* Phase 31A: one grouped "Backup" card instead of three loose buttons. */}
        <Text style={styles.sectionLabel}>Backup</Text>
        {/* Phase 31B: data health at a glance */}
        <Text style={styles.healthLine}>{healthLoaded ? healthLine(sessionsForStats, backupAt) : ' '}</Text>
        <View style={[styles.card, styles.backupCard]}>
        <ScalePressable
          style={styles.backupRow}
          disabled={exporting}
          onPress={async () => {
            if (exporting) return;
            setExporting(true);
            haptic.tap();
            try {
              const result = await exportBackup();
              if (result.old) {
                // S2: never hand over an old file as if it were today's.
                const { sessions, games, exportedAt } = result.old;
                Alert.alert(
                  "This backup isn't up to date",
                  result.why === 'empty'
                    ? `There are no sessions on the phone right now, so mBowl kept its last backup: ${sessionsAndGames(sessions, games)}, saved ${whenText(exportedAt)}.`
                    : `Some of your saved data could not be read, so mBowl kept its last good backup: ${sessionsAndGames(sessions, games)}, saved ${whenText(exportedAt)}. Relaunch the app and export again for a new one.`,
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Share the old one',
                      onPress: async () => {
                        const again = await exportBackup(true);
                        if (!again.success) Alert.alert("Couldn't export", again.error ?? 'Something went wrong. Try again.');
                      },
                    },
                  ]
                );
              } else if (!result.success) {
                Alert.alert("Couldn't export", result.error ?? 'Something went wrong. Try again.');
              }
              void loadHealth();
            } finally {
              setExporting(false);
            }
          }}
        >
          <Text style={[styles.exportText, exporting && styles.exportTextBusy]}>
            {exporting ? 'Exporting…' : 'Export backup'}
          </Text>
        </ScalePressable>
        <View style={styles.separator} />
        <ScalePressable
          style={styles.backupRow}
          disabled={exportingCsv}
          onPress={async () => {
            if (exportingCsv) return;
            setExportingCsv(true);
            haptic.tap();
            try {
              // Read with status: never share an empty CSV because a read failed.
              const read = await readSessionsResult();
              if (read.status === 'invalid' || read.status === 'error') {
                Alert.alert("Couldn't export", "Your saved sessions couldn't be read, so no CSV was made. Relaunch the app and try again.");
                return;
              }
              if (read.value.length === 0) {
                Alert.alert('Nothing to export', 'There are no saved sessions yet.');
                return;
              }
              const result = await exportCsv(sessionsToCsv(read.value));
              if (!result.success) Alert.alert("Couldn't export", result.error ?? 'Something went wrong. Try again.');
            } finally {
              setExportingCsv(false);
            }
          }}
        >
          <Text style={[styles.exportText, exportingCsv && styles.exportTextBusy]}>
            {exportingCsv ? 'Exporting…' : 'Export games (CSV)'}
          </Text>
        </ScalePressable>
        <View style={styles.separator} />
        <TouchableOpacity activeOpacity={0.6}
          style={styles.backupRow}
          disabled={restoring}
          onPress={() => { void startRestoreFromBackup(); }}
        >
          <Text style={styles.restoreText}>Restore from backup</Text>
        </TouchableOpacity>
        <View style={styles.separator} />
        <TouchableOpacity activeOpacity={0.6}
          style={styles.backupRow}
          disabled={restoring}
          onPress={() => { void startRestoreFromFile(); }}
        >
          <Text style={[styles.restoreText, restoring && styles.exportTextBusy]}>
            {restoring ? 'Restoring…' : 'Restore from file…'}
          </Text>
        </TouchableOpacity>
        </View>

        {/* S7 + A8-13: when this copy stops opening, and what it is running. */}
        <View style={styles.footer}>
          {certEnds ? (
            <Text style={styles.footerText}>
              Certificate runs out {certEnds.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            </Text>
          ) : certEnds === null ? (
            <TouchableOpacity
              activeOpacity={0.6}
              style={styles.addLinkTap}
              accessibilityRole="button"
              onPress={async () => {
                haptic.tap();
                const ok = await restartCertReminder();
                Alert.alert(
                  ok ? 'Reminder set' : "Couldn't set the reminder",
                  ok ? 'mBowl will remind you in 6 days.' : 'Allow notifications for mBowl in iPhone Settings, then try again.',
                );
              }}
            >
              <Text style={styles.footerLink}>I refreshed the certificate today</Text>
            </TouchableOpacity>
          ) : null}
          <Text style={styles.footerText} selectable>{versionLine()}</Text>
        </View>

        <View style={styles.bottomSpacer} />
      </ScrollView>
      </View>
    </SafeAreaView>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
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
  title: {
    fontSize: 17,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  done: {
    fontSize: 17,
    fontWeight: '600',
    color: '#00CEC9',
  },
  kavFlex: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 24,
    paddingBottom: 40,
  },
  // Section
  // Phase 31A: Stats / Reference-style section headers (20/600, sentence case).
  sectionLabel: {
    fontSize: 20,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  sectionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  addLink: {
    fontSize: 17,
    color: '#00CEC9',
    fontWeight: '500',
  },
  // v2.1 P5: a 44pt tap area for the text links
  addLinkTap: { minHeight: 44, justifyContent: 'center' },
  dotsTap: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingRight: 8 },
  // Card
  card: {
    backgroundColor: '#1C1C1E',
    borderRadius: 13,
    paddingHorizontal: 16,
    marginBottom: 20,
  },
  separator: {
    height: 0.5,
    backgroundColor: '#38383A',
  },
  fieldLabel: {
    fontSize: 15,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  valueDim: {
    fontSize: 15,
    color: '#8E8E93', // A9-14
  },
  // Date picker inline
  pickerWrap: {
    paddingBottom: 8,
  },
  pickerDoneText: {
    fontSize: 15,
    color: '#00CEC9',
    fontWeight: '600',
  },
  datePicker: {
    marginBottom: 4,
  },
  // Add Ball form
  addBallInput: {
    fontSize: 16,
    color: '#FFFFFF',
    paddingVertical: 14,
    borderBottomWidth: 0.5,
    borderBottomColor: '#38383A',
  },
  strengthTitle: {
    fontSize: 13,
    color: '#8E8E93',
    fontWeight: '500',
    marginTop: 14,
    marginBottom: 10,
  },
  strengthRow: {
    marginBottom: 16,
  },
  saveBtn: {
    backgroundColor: '#00CEC9',
    borderRadius: 999,
    paddingVertical: 13,
    alignItems: 'center',
    marginBottom: 16,
  },
  saveBtnDisabled: {
    backgroundColor: '#2C2C2E',
  },
  saveBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#000000',
  },
  // Ball roster list
  ballRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4, // v2.1 P5: the strength control is 44pt tall now
    gap: 12,
  },
  // S17: the row is 52pt; the whole height of it is the name's tap area
  ballNameTap: {
    flex: 1,
    alignSelf: 'stretch',
    minHeight: 44,
    justifyContent: 'center',
  },
  ballName: {
    fontSize: 15,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  ballNameDim: {
    color: '#8E8E93',
  },
  ballNameEdit: {
    flex: 1,
    minHeight: 44,
    fontSize: 15,
    color: '#00CEC9',
    padding: 0,
    borderBottomWidth: 1,
    borderBottomColor: '#00CEC9',
  },
  footer: { alignItems: 'center', gap: 4 },
  footerText: { fontSize: 13, color: '#8E8E93', textAlign: 'center' },
  footerLink: { fontSize: 15, color: '#00CEC9' },
  headerTap: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' }, // S17
  // Empty / bottom
  emptyCard: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  emptyText: {
    color: '#8E8E93',
    fontSize: 15,
  },
  bottomSpacer: {
    height: 40,
  },

  // Goals
  fieldRowLast: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
  },
  goalInput: {
    fontSize: 17,
    fontWeight: '300',
    color: '#00CEC9',
  },

  // Seasons
  seasonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    gap: 12,
  },
  seasonRowText: {
    flex: 1,
  },
  seasonLabel: {
    fontSize: 15,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  seasonRange: {
    fontSize: 12,
    color: '#8E8E93',
    marginTop: 2,
  },
  seasonShort: {
    fontSize: 13,
    color: '#00CEC9',
    fontWeight: '500',
  },
  seasonEditor: {
    paddingVertical: 4,
  },
  seasonEditorButtons: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  seasonSaveBtn: {
    flex: 1,
    marginBottom: 0,
  },
  seasonDeleteBtn: {
    paddingHorizontal: 18,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2C2C2E',
  },
  seasonDeleteText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#FF453A',
  },

  // Restore from backup
  backupCard: { paddingVertical: 0 },
  healthLine: { fontSize: 13, color: '#8E8E93', marginBottom: 8 },
  careBlock: { paddingVertical: 8 },
  careName: { fontSize: 15, fontWeight: '600', color: '#FFFFFF', paddingVertical: 4 },
  careRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 },
  careLabel: { fontSize: 15, color: '#FFFFFF' },
  careValue: { fontSize: 15, color: '#00CEC9' },
  careActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  careAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  careClear: { fontSize: 15, color: '#FF453A' },
  backupRow: { minHeight: 50, justifyContent: 'center', paddingVertical: 14 },
  restoreText: {
    fontSize: 15,
    color: '#FF453A',
    fontWeight: '500',
  },
  exportText: {
    fontSize: 15,
    color: '#00CEC9',
    fontWeight: '500',
  },
  exportTextBusy: {
    color: '#8E8E93',
  },
});
