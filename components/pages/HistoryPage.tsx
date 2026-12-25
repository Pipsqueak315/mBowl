import { framesParam } from '@/src/framesParam';
import { CONDITION_LABELS, DRILL_LABELS, DRILL_TARGETS, formatLine, isCondition, normalizeDrill, MISS_LABELS, frameNoteLines, isMissTag } from '@/src/extras';
import type { MissTag } from '@/src/types';
import { useState, useLayoutEffect, useCallback, useRef, useEffect } from 'react';
import SettingsSheet from '@/components/v2/SettingsSheet';
import { emptyCopy } from '@/src/emptyCopy';
import { confirmDestructive } from '@/src/confirm';
import { sameThrows } from '@/src/scoring';
import EditSessionModal, { type EditableSession } from '@/components/EditSessionModal';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  Pressable,
  StyleSheet,
  Alert,
  ActivityIndicator,
  Platform,
  type ViewInstance,
} from 'react-native';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from 'expo-router/react-navigation';
import { haptic } from '@/src/haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { readSessions, readSessionsResult, writeSessions, revertSessionsCache, readSettings, KEYS } from '@/src/storage';
import { writeBackup } from '@/src/backup';
import { calcFrameStats } from '@/src/stats';
import { scoreColor, seriesColor } from '@/src/bands';
import { formatShortDate, todayISO } from '@/src/dates';
import { notifyDataChanged, onDataChanged } from '@/src/dataEvents';
import type { ThrowEntry, GameEntry, Session, Settings } from '@/src/types';
import HeaderIconButton from '@/components/v2/HeaderIconButton';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { FrameGrid } from '@/components/FrameGrid';
import FilterHeader from '@/components/v2/FilterHeader';
import { useSideInsets, usePageVisible } from '@/src/v2/page';
import SwipeRow, { closeOpenSwipeRow } from '@/components/v2/SwipeRow';
import { animateNextLayout } from '@/src/v2/motion';
import { color } from '@/src/v2/theme';
import { filterSessions, ALL_TIME, type SeasonSelection, type TypeFilter } from '@/src/sessionFilter';
import { getSeasons, currentSeason, resolveSeasonRanges, seasonForDate } from '@/src/seasons';

// History's session-type filter is the shared TypeFilter. The season selector
// is wired in Part 4; until then History calls filterSessions with ALL_TIME —
// type-only, identical to the pre-Part-0 inline filter.
type FilterType = TypeFilter;

/** iOS system blue (dark) for the neutral swipe action. */
const SWIPE_EDIT = '#0A84FF';


function sessionAvg(games: GameEntry[]): number {
  const scored = games.filter(g => g.score != null);
  if (!scored.length) return 0;
  return scored.reduce((sum, g) => sum + (g.score as number), 0) / scored.length;
}

function seriesTotal(games: GameEntry[]): number {
  return games.reduce((sum, g) => sum + (g.score ?? 0), 0);
}

// A4-6: the series colors are for three games; a two- or four-game night is
// judged by what three games at its average would be.
function nightColor(avg: number): string {
  return seriesColor(Math.round(avg * 3));
}

function typeBadgeColor(type: Session['type']): string {
  switch (type) {
    case 'league': return '#00CEC9';
    case 'makeup': return '#FF9F0A';
    case 'practice': return '#8E8E93';
    case 'tournament': return '#FFD60A';
  }
}

function typeBadgeTextColor(type: Session['type']): string {
  // A9-14: white on teal / orange / yellow is about 2:1, black over 10:1.
  return type === 'practice' ? '#FFFFFF' : '#000000';
}

function typeLabel(type: Session['type']): string {
  switch (type) {
    case 'league': return 'League';
    case 'makeup': return 'Makeup';
    case 'practice': return 'Practice';
    case 'tournament': return 'Tournament';
  }
}

function MadeCutBadge({ madeCut }: { madeCut: string | null }) {
  if (!madeCut || madeCut === 'N/A') {
    return (
      <View style={[styles.madeCutBadge, { backgroundColor: '#48484A' }]}>
        <Text style={styles.madeCutText}>N/A</Text>
      </View>
    );
  }
  if (madeCut === 'Yes') {
    return (
      <View style={[styles.madeCutBadge, { backgroundColor: '#30D158' }]}>
        <Text style={[styles.madeCutText, styles.madeCutTextDark]}>Made cut</Text>
      </View>
    );
  }
  return (
    <View style={[styles.madeCutBadge, { backgroundColor: '#FF453A' }]}>
      <Text style={styles.madeCutText}>Missed cut</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Share card — rendered off-screen, captured with captureRef
// ---------------------------------------------------------------------------

// Fixed logical width (26.5): the shared image is the same on every phone and
// every Duo state. Was Dimensions.get('window') captured once at load — wrong
// after a fold/unfold, and a 951pt-wide image on the Duo's inner screen.
const SHARE_CARD_WIDTH = 390;

function ShareCardView({ session }: { session: Session }) {
  const avg = sessionAvg(session.games);
  const series = seriesTotal(session.games);
  const isPractice = session.type === 'practice';
  const frameStats = calcFrameStats(session.games);
  const hasFrames = session.games.some(g => g.frames && g.frames.length === 10);

  return (
    <View style={sc.card}>
      {/* Header row */}
      <View style={sc.headerRow}>
        <Text style={sc.date}>{formatShortDate(session.date)}</Text>
        <View style={[sc.badge, { backgroundColor: typeBadgeColor(session.type) }]}>
          <Text style={[sc.badgeText, { color: typeBadgeTextColor(session.type) }]}>
            {typeLabel(session.type)}
          </Text>
        </View>
      </View>

      {/* Tournament info */}
      {session.type === 'tournament' && (session.name || session.madeCut || session.placement) && (
        <View style={sc.tournRow}>
          {session.name ? <Text style={sc.tournName}>{session.name}</Text> : null}
          {session.madeCut && session.madeCut !== 'N/A' ? (
            <View style={[sc.madeCutBadge, { backgroundColor: session.madeCut === 'Yes' ? '#30D158' : '#FF453A' }]}>
              <Text style={[sc.madeCutText, session.madeCut === 'Yes' && { color: '#000000' }]}>
                {session.madeCut === 'Yes' ? 'Made cut' : 'Missed cut'}
              </Text>
            </View>
          ) : null}
          {session.placement ? <Text style={sc.placement}>Finish: {session.placement}</Text> : null}
        </View>
      )}

      {/* Per-game scores */}
      <View style={sc.gamesRow}>
        {session.games.filter(g => g.score != null).map((g, i) => (
          <View key={i} style={sc.gameItem}>
            <Text style={[sc.gameScore, { color: scoreColor(g.score as number, avg) }]}>
              {g.score}
            </Text>
            {g.ball ? <Text style={sc.gameBall} numberOfLines={2}>{g.ball}</Text> : null}
          </View>
        ))}
      </View>

      {/* Series total — own row below scores */}
      {!isPractice && (
        <View style={sc.seriesRow}>
          <Text style={sc.seriesLabel}>Series</Text>
          <Text style={[sc.seriesScore, { color: nightColor(avg) }]}>{series}</Text>
        </View>
      )}

      {/* Frame grid per game */}
      {hasFrames && (
        <View style={sc.framesSection}>
          {session.games.map((g, i) =>
            g.frames && g.frames.length === 10 ? (
              <View key={i} style={sc.gameFrameRow}>
                <Text style={sc.gameFrameLabel}>G{g.game}</Text>
                <View style={{ flex: 1 }}>
                  <FrameGrid frames={g.frames} variant="full" />
                </View>
              </View>
            ) : null
          )}
        </View>
      )}

      {/* Key stats */}
      {frameStats && (
        <View style={sc.statsRow}>
          <View style={sc.statItem}>
            <Text style={sc.statValue}>{frameStats.strikes}</Text>
            <Text style={sc.statLabel}>Strikes</Text>
          </View>
          <View style={sc.statDivider} />
          <View style={sc.statItem}>
            <Text style={sc.statValue}>
              {frameStats.sparesPct != null ? `${Math.round(frameStats.sparesPct)}%` : 'N/A'}
            </Text>
            <Text style={sc.statLabel}>Spare %</Text>
          </View>
          <View style={sc.statDivider} />
          <View style={sc.statItem}>
            <Text style={sc.statValue}>{frameStats.opens}</Text>
            <Text style={sc.statLabel}>Opens</Text>
          </View>
        </View>
      )}

      {/* Watermark */}
      <Text style={sc.watermark}>mBowl</Text>
    </View>
  );
}

// Share card styles (inline, self-contained — never references outer `styles`)
const sc = StyleSheet.create({
  card: {
    width: SHARE_CARD_WIDTH,
    backgroundColor: '#1C1C1E',
    borderRadius: 13,
    padding: 16,
    gap: 12,
    overflow: 'hidden',
  },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  date: { fontSize: 15, fontWeight: '500', color: '#FFFFFF' },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeText: { fontSize: 11, fontWeight: '600' },
  tournRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  tournName: { fontSize: 13, color: '#FFFFFF', fontWeight: '500' },
  madeCutBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 5 },
  madeCutText: { fontSize: 10, fontWeight: '600', color: '#FFFFFF' },
  placement: { fontSize: 12, color: '#8E8E93' },
  // A9-11: games share the width and wrap after four, so long ball names no
  // longer run off the shared image.
  gamesRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 10 },
  gameItem: { flexGrow: 1, flexShrink: 1, flexBasis: '20%', alignItems: 'center', gap: 3 },
  gameScore: { fontSize: 28, fontWeight: '400' },
  gameBall: { fontSize: 10, color: '#8E8E93', textAlign: 'center' },
  seriesRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'flex-end', gap: 6 },
  seriesScore: { fontSize: 22, fontWeight: '400' },
  seriesLabel: { fontSize: 11, color: '#8E8E93' },
  framesSection: { gap: 6 },
  gameFrameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  gameFrameLabel: { fontSize: 10, fontWeight: '500', color: '#8E8E93', width: 16 },
  statsRow: {
    flexDirection: 'row',
    backgroundColor: '#2C2C2E',
    borderRadius: 10,
    paddingVertical: 10,
  },
  statItem: { flex: 1, alignItems: 'center' },
  statValue: { fontSize: 17, fontWeight: '300', color: '#FFFFFF' },
  statLabel: { fontSize: 10, color: '#8E8E93', marginTop: 2 },
  statDivider: { width: 1, backgroundColor: '#38383A', marginVertical: 4 },
  watermark: { fontSize: 10, color: '#00CEC9', textAlign: 'right', opacity: 0.6 },
});

function SessionCard({
  session,
  onDelete,
  onEdit,
  seasonShort,
}: {
  session: Session;
  onDelete: (id: number | string) => void;
  onEdit: (session: Session) => void;
  seasonShort?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [sharing, setSharing] = useState(false);
  // Plain iOS list row (Nov 10 polish): the row runs edge to edge on black,
  // text stays inside the side safe areas (the Duo's rail + clock column).
  const side = useSideInsets();
  const shareCardRef = useRef<ViewInstance>(null);
  const avg = sessionAvg(session.games);
  const series = seriesTotal(session.games);
  const isPractice = session.type === 'practice';
  const frameStats = expanded ? calcFrameStats(session.games) : null;

  // P32: the share card is built only while sharing (it used to sit off-screen
  // under every open row). handleShare mounts it; its first layout takes the
  // picture. The refs stop a second tap and a second layout.
  const sharingRef = useRef(false);
  const capturingRef = useRef(false);

  async function handleShare() {
    if (Platform.OS !== 'ios' || sharingRef.current) return;
    sharingRef.current = true;
    haptic.tap(); // v2.1 P7: on the tap, not after the share sheet closes
    const canShare = await Sharing.isAvailableAsync().catch(() => false);
    if (canShare) setSharing(true);
    else sharingRef.current = false;
  }

  async function captureAndShare() {
    if (!sharingRef.current || capturingRef.current) return;
    capturingRef.current = true;
    let uri: string | null = null;
    try {
      // Laid out now; two frames later it is drawn too.
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      uri = await captureRef(shareCardRef, { format: 'png', quality: 1 });
    } catch (e) {
      console.error('[history] share card failed', e);
      Alert.alert("Couldn't make the image", 'Try sharing this session again.');
    }
    try {
      if (uri) await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png' });
    } catch {
      // the share sheet was closed -- nothing to say
    } finally {
      sharingRef.current = false;
      capturingRef.current = false;
      setSharing(false);
    }
  }

  const confirmDelete = () =>
    confirmDestructive({
      title: 'Delete this session?',
      message: 'Its games and frames will be removed from History and Stats.',
      action: 'Delete session',
      onConfirm: () => onDelete(session.id),
    });

  return (
    <SwipeRow
      trailingBleed={side.right}
      actions={[
        { label: 'Edit', tint: SWIPE_EDIT, onPress: () => onEdit(session) },
        { label: 'Delete', tint: color.bad, onPress: confirmDelete },
      ]}
    >
      {/* Opaque highlight on press (never an opacity fade: the swipe actions
          live behind the row and would show through). */}
      <Pressable
        // Like a UITableView cell: a short delay so starting a scroll doesn't
        // flash the highlight; a quick tap still registers.
        unstable_pressDelay={60}
        onPress={() => {
          animateNextLayout();
          setExpanded((e) => !e);
        }}
        // P37 / A9-13: a row is one element for VoiceOver, so the swipe actions
        // and the Share button inside it are offered as actions.
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityActions={[
          { name: 'edit', label: 'Edit' },
          { name: 'share', label: 'Share' },
          { name: 'delete', label: 'Delete' },
        ]}
        onAccessibilityAction={(e: { nativeEvent: { actionName: string } }) => {
          const action = e.nativeEvent.actionName;
          if (action === 'edit') onEdit(session);
          else if (action === 'share') void handleShare();
          else if (action === 'delete') confirmDelete();
        }}
        style={({ pressed }) => [
          styles.card,
          { paddingLeft: 16 + side.left, paddingRight: 16 + side.right },
          pressed && styles.cardPressed,
        ]}
      >
        {/* Collapsed header (Phase 28 WP5): date + "League · Week 6" on the
            left; game scores in grey, the series in white with a band dot,
            and a chevron on the right. */}
        <View style={styles.cardHeader}>
          <View style={styles.cardLeft}>
            <Text style={styles.cardDate}>{formatShortDate(session.date)}</Text>
            <Text style={styles.cardSub} numberOfLines={1}>
              {[
                typeLabel(session.type),
                session.week != null ? `Week ${session.week}` : null,
                seasonShort ?? null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>

          <View style={styles.cardRight}>
            <View style={styles.scoresRow}>
              {session.games.filter(g => g.score != null).map((g, i) => (
                <Text key={i} style={styles.gameScore}>
                  {g.score}
                </Text>
              ))}
            </View>
            {!isPractice && (
              <View style={styles.seriesWrap}>
                <View style={[styles.seriesDot, { backgroundColor: nightColor(avg) }]} />
                <Text style={styles.seriesTotal}>{series}</Text>
              </View>
            )}
            <IconSymbol
              name={expanded ? 'chevron.down' : 'chevron.right'}
              size={13}
              color="#48484A"
            />
          </View>
        </View>

        {/* Expanded content */}
        {expanded && (
          <View style={styles.expandedContent}>
            <View style={styles.expandDivider} />

            {/* Per-game rows */}
            {session.games.map((g, i) => (
              <View key={i} style={styles.gameRow}>
                <View style={styles.gameRowHeader}>
                  <Text style={styles.gameLabel}>Game {g.game}</Text>
                  <Text
                    style={[styles.gameExpandScore, { color: g.score == null ? '#8E8E93' : scoreColor(g.score, avg) }]}
                  >
                    {g.score ?? '—'}
                  </Text>
                  {g.ball ? (
                    <Text style={styles.gameBall}>{g.ball}</Text>
                  ) : null}
                </View>
                {gameExtrasLine(g) ? (
                  <Text style={styles.gameExtras}>{gameExtrasLine(g)}</Text>
                ) : null}
                {g.notes ? (
                  <Text style={styles.gameNotes}>{g.notes}</Text>
                ) : null}
                {g.frames && g.frames.length === 10 ? (
                  <FrameGrid frames={g.frames} variant="full" />
                ) : null}
                {/* A2-7 (Marcus, Dec 24): notes typed in Log Frames */}
                {frameNoteLines(g).map((line, k) => (
                  <Text key={k} style={styles.gameNotes}>{line}</Text>
                ))}
              </View>
            ))}

            {/* Key stats row */}
            {frameStats ? (
              <View style={styles.statsRow}>
                <View style={styles.statItem}>
                  <Text style={styles.statValue}>{frameStats.strikes}</Text>
                  <Text style={styles.statLabel}>Strikes</Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statItem}>
                  <Text style={styles.statValue}>
                    {frameStats.sparesPct != null
                      ? `${Math.round(frameStats.sparesPct)}%`
                      : 'N/A'}
                  </Text>
                  <Text style={styles.statLabel}>Spare %</Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statItem}>
                  <Text style={styles.statValue}>{frameStats.opens}</Text>
                  <Text style={styles.statLabel}>Opens</Text>
                </View>
              </View>
            ) : null}

            {/* Phase 31B: house / lanes, spare drill */}
            {sessionExtrasLine(session) ? (
              <Text style={styles.gameExtras}>{sessionExtrasLine(session)}</Text>
            ) : null}
            {drillLine(session) ? (
              <Text style={styles.gameExtras}>{drillLine(session)}</Text>
            ) : null}

            {/* Tournament extras */}
            {session.type === 'tournament' ? (
              <View style={styles.tournamentBlock}>
                {session.name ? (
                  <Text style={styles.tournamentName}>{session.name}</Text>
                ) : null}
                <View style={styles.tournamentMeta}>
                  <MadeCutBadge madeCut={session.madeCut} />
                  {session.placement ? (
                    <Text style={styles.tournamentPlacement}>
                      Finish: {session.placement}
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : null}

            {/* Session notes */}
            {session.notes ? (
              <Text style={styles.sessionNotes}>{session.notes}</Text>
            ) : null}

            {/* Share button */}
            <TouchableOpacity
              style={styles.shareButton}
              onPress={handleShare}
              disabled={sharing}
              activeOpacity={0.7}
            >
              {/* N1 (Phase 31A): native spinner while the card is captured. */}
              {sharing ? (
                <ActivityIndicator size="small" color="#00CEC9" />
              ) : (
                <IconSymbol name="square.and.arrow.up" size={14} color="#00CEC9" />
              )}
              <Text style={styles.shareButtonText}>Share</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* The share card, off-screen, only while sharing (P32) */}
        {sharing && (
          <View
            ref={shareCardRef}
            onLayout={() => void captureAndShare()}
            accessibilityElementsHidden
            style={[styles.offScreenCapture, { width: SHARE_CARD_WIDTH }]}
            collapsable={false}
          >
            <ShareCardView session={session} />
          </View>
        )}
      </Pressable>
    </SwipeRow>
  );
}

// Phase 31B: one dim line per game / session for the optional extras.
function gameExtrasLine(g: GameEntry): string {
  const parts: string[] = [];
  if (g.feet != null || g.target != null) parts.push(`Line ${formatLine(g.feet, g.target)}`);
  if (g.speed != null) parts.push(`${g.speed} mph`);
  if (g.switchFrame != null) parts.push(`Switched f${g.switchFrame}${g.switchBall ? ` to ${g.switchBall}` : ''}`);
  const tags: Record<MissTag, number> = { yank: 0, fast: 0, target: 0 };
  let any = false;
  for (const f of g.frames ?? []) {
    if (isMissTag(f?.missTag)) { tags[f.missTag]++; any = true; }
  }
  if (any) {
    parts.push(
      (Object.keys(tags) as MissTag[]).filter((t) => tags[t] > 0).map((t) => `${MISS_LABELS[t]} ×${tags[t]}`).join(', ')
    );
  }
  return parts.join(' · ');
}

function sessionExtrasLine(s: Session): string {
  const parts: string[] = [];
  if (s.house?.trim()) parts.push(s.house.trim());
  if (isCondition(s.condition)) parts.push(CONDITION_LABELS[s.condition]);
  return parts.join(' · ');
}

function drillLine(s: Session): string {
  const d = normalizeDrill(s.drill);
  if (!d) return '';
  const parts = DRILL_TARGETS.filter((t) => d[t].made + d[t].missed > 0).map(
    (t) => `${DRILL_LABELS[t]} ${d[t].made}/${d[t].made + d[t].missed}`
  );
  return `Spare drill: ${parts.join(' · ')}`;
}

export default function HistoryPage({ embedded = false }: { embedded?: boolean }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [filter, setFilter] = useState<FilterType>('all');
  const [settings, setSettings] = useState<Settings>({});
  // Season selection — non-persistent, reset to the current season each focus
  // (matching Stats), except when coming back from our own Edit Frames round
  // trip (N27, Phase 31A). The type filter is kept across focuses.
  const [seasonSel, setSeasonSel] = useState<SeasonSelection>(ALL_TIME);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<Session | null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  // True when editingSession carries unsaved edits returned from the frame editor
  const [editModalDirty, setEditModalDirty] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // A8: bumped when saved data changes while this page stays focused (a
  // Restore from the Settings sheet, an edit in the other pane) -- re-runs the
  // focus load below so the list on screen is never a stale copy.
  const [dataTick, setDataTick] = useState(0);
  // v2.1 P6: true = the next load resets the season filter to the current
  // season (a focus, or a Restore -- review W7).
  const resetSeasonRef = useRef(true);
  useEffect(() => onDataChanged((source) => {
    if (source === 'restore') resetSeasonRef.current = true;
    // v2.1 P16: Reference text isn't shown here.
    if (source !== 'history' && source !== 'reference') setDataTick(n => n + 1);
  }), []);
  // One History write at a time (a fast second swipe-delete or Save).
  const writingRef = useRef(false);
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const sideInsets = useSideInsets();
  // Hidden second page of a folded pair: skip the reload (see usePageVisible).
  const visible = usePageVisible();
  // The stored list last put on screen (v2.1 P15: storage returns the same
  // object while nothing changed), so an unchanged refocus rebuilds nothing.
  const shownRef = useRef<Session[] | null>(null);

  // Tracks a pending frame-edit: live session snapshot + game index + whether the
  // modal already had unsaved edits, used to reopen the modal on return either way
  const pendingFrameEditRef = useRef<{
    session: Session;
    gameIndex: number;
    wasDirty: boolean;
    // N17: one-time token passed to Log Frames and echoed in its result.
    token: string;
  } | null>(null);
  // When set, triggers a router.push after the edit modal state update has been applied
  const shouldPushFramesRef = useRef<{
    gameIndex: number;
    priorScores: string;
    initialFrames: string;
  } | null>(null);

  useLayoutEffect(() => {
    // The embedded copy (second page of an open-screen pair) leaves the header
    // to the page that owns the screen.
    if (embedded) return;
    navigation.setOptions({
      headerRight: () => (
        <HeaderIconButton
          icon="gearshape"
          onPress={() => setSettingsOpen(true)}
          accessibilityLabel="Settings"
        />
      ),
    });
  }, [navigation, embedded]);

  // Push to log-frames once editModalOpen has settled to false (avoids navigating over an open modal)
  useEffect(() => {
    if (!editModalOpen && shouldPushFramesRef.current) {
      const { gameIndex, priorScores, initialFrames } = shouldPushFramesRef.current;
      shouldPushFramesRef.current = null;
      router.push({
        pathname: '/log-frames',
        params: {
          source: 'history',
          token: pendingFrameEditRef.current?.token ?? '',
          gameIndex: String(gameIndex),
          priorScores,
          initialFrames,
        },
      });
    }
  }, [editModalOpen]);

  // v2.1 P6: set on every focus (this effect's deps never change, so it runs
  // on focus only); the load below resets the season filter once per focus.
  useFocusEffect(
    useCallback(() => {
      resetSeasonRef.current = true;
    }, []),
  );

  useFocusEffect(
    useCallback(() => {
      // A hidden page still finishes a frame edit it started (the FRAME_RESULT
      // hand-off below); otherwise it waits until it's on screen.
      if (!visible && !pendingFrameEditRef.current) return;
      let active = true;
      const load = async () => {
        // Nov 10 polish: no spinner on refocus. The list stays up while storage
        // is re-read (the spinner only shows on the very first load), and the
        // list is only rebuilt when the data actually changed. Before, every tab
        // switch blanked the list, showed a spinner and rebuilt every row --
        // that's what made switching feel quick one time and slow the next.
        const [raw, settingsData] = await Promise.all([readSessions(), readSettings()]);
        if (!active) return;
        if (raw !== shownRef.current) {
          shownRef.current = raw;
          // Copy first: storage's object is shared, never sorted in place.
          setSessions([...raw].sort((a, b) => b.date.localeCompare(a.date)));
        }
        setSettings(settingsData);
        // v2.1 P6: reset the season on a real focus only. This load also
        // re-runs on a data change (a Settings save, a Submit on the other
        // page), which used to snap a picked season back to the current one.
        {
          const loadedSeasons = getSeasons(settingsData);
          const cur = currentSeason(loadedSeasons, todayISO());
          const fallback = cur ? cur.id : ALL_TIME;
          if (!pendingFrameEditRef.current && resetSeasonRef.current) {
            setSeasonSel(fallback);
          } else {
            // A season deleted in Settings while History stays open (review W7).
            setSeasonSel((prev) =>
              prev === ALL_TIME || loadedSeasons.some((x) => x.id === prev) ? prev : fallback,
            );
          }
        }
        resetSeasonRef.current = false;
        setLoaded(true);

        // Only act when WE sent the user to the frame editor. The Log tab consumes
        // this same key unguarded, so an unguarded read here would swallow its result.
        const pending = pendingFrameEditRef.current;
        if (!pending) return;

        const resultRaw = await AsyncStorage.getItem(KEYS.FRAME_RESULT);
        if (!active) return; // leave the ref set — a later focus retries cleanly
        pendingFrameEditRef.current = null;

        // No result means the editor was left without saving — Cancel, swipe-back,
        // or hardware back. Reopen on the in-progress edits instead of dropping the
        // user back on the list with their edits silently gone.
        let reopenWith: Session = pending.session;
        let dirty = pending.wasDirty;

        // N17 / F9 (Nov 15): only our own result counts. A Log result is left
        // for the Log page; an unparseable one or one with another token is a
        // leftover -- removed, and treated as "left without saving".
        let result: { gameIndex: number; score: number; frames: ThrowEntry[]; source?: string; token?: string | null } | null = null;
        if (resultRaw) {
          try {
            const parsed = JSON.parse(resultRaw);
            if (parsed?.source !== 'log') {
              if (parsed?.token === pending.token) result = parsed;
              await AsyncStorage.removeItem(KEYS.FRAME_RESULT);
            }
          } catch {
            await AsyncStorage.removeItem(KEYS.FRAME_RESULT);
          }
        }

        if (result) {
          const r = result;
          reopenWith = {
            ...pending.session,
            // A4-3: no ball changed (a tag, a note) -> a score Marcus chose over
            // the frames' own stays. A blank one is filled from the frames.
            games: pending.session.games.map((g, i) =>
              i === r.gameIndex
                ? { ...g, score: g.score != null && sameThrows(g.frames, r.frames) ? g.score : r.score, frames: r.frames }
                : g
            ),
          };
          // Frames just changed and nothing is persisted yet — Cancel must confirm.
          dirty = true;
        }

        if (active) {
          // N21 (Phase 31A): focus fires while Log Frames is still sliding
          // away; presenting the sheet mid-pop could double-present it. Wait
          // for the pop (~350ms) before reopening. Data is already in hand.
          setEditingSession(reopenWith);
          setEditModalDirty(dirty);
          reopenTimer = setTimeout(() => {
            reopenTimer = null;
            setEditModalOpen(true);
          }, 400);
        }
      };
      let reopenTimer: ReturnType<typeof setTimeout> | null = null;
      load();
      return () => {
        active = false;
        // Blurred before the sheet came back: show it now rather than lose the
        // in-progress edit (the next focus would not reopen it).
        if (reopenTimer) {
          clearTimeout(reopenTimer);
          reopenTimer = null;
          setEditModalOpen(true);
        }
      };
    }, [visible, dataTick])
  );

  // S21 / F4 / F10 (Nov 15): History writes used to apply the change to the
  // list held in memory (loaded with display-only readSessions()) inside a
  // setSessions updater. After a Restore without a relaunch -- or a read that
  // failed and left the list [] -- that wrote a stale or empty list over the
  // real store, the shadow and then the backup file. Now every write: fresh
  // read with status -> refuse on invalid/error -> apply to the fresh list ->
  // write outside any updater (updaters must be pure) -> show what was saved.
  // Returns true when the change is on disk.
  const writeFreshSessions = useCallback(async (
    change: (fresh: Session[]) => Session[] | null,
    what: string,
  ): Promise<boolean> => {
    if (writingRef.current) return false;
    writingRef.current = true;
    try {
      const fresh = await readSessionsResult();
      if (fresh.status === 'invalid' || fresh.status === 'error') {
        Alert.alert(
          `Could not ${what}`,
          'Your saved sessions could not be read, so nothing was changed (saving now could overwrite your history). Relaunch the app and try again.'
        );
        return false;
      }
      const next = change(fresh.value);
      if (next === null) return false;
      const ok = await writeSessions(next);
      if (!ok) {
        void revertSessionsCache(fresh.value); // keep the in-memory cache = disk
        Alert.alert(`Could not ${what}`, 'The phone could not save the change (storage may be full). Nothing was changed.');
        return false;
      }
      shownRef.current = null; // the next focus load always redraws from disk
      if (next.length < fresh.value.length) animateNextLayout(); // a deleted row closes up (A9-10)
      setSessions([...next].sort((a, b) => b.date.localeCompare(a.date)));
      void writeBackup();
      notifyDataChanged('history');
      return true;
    } finally {
      writingRef.current = false;
    }
  }, []);

  const handleDelete = useCallback((id: number | string) => {
    void writeFreshSessions((fresh) => {
      // Not in the store (e.g. the primary read back missing): nothing to
      // delete -- and writing [] would blank the shadow, the one copy left.
      if (!fresh.some((s) => s.id === id)) {
        Alert.alert('Could not delete this session', "It isn't in your saved history any more. Relaunch the app to refresh the list.");
        return null;
      }
      return fresh.filter((s) => s.id !== id);
    }, 'delete this session');
  }, [writeFreshSessions]);

  const handleEdit = useCallback((session: Session) => {
    setEditingSession(session);
    setEditModalOpen(true);
    setEditModalDirty(false);
  }, []);

  const handleSaveEdit = useCallback(async (updated: EditableSession) => {
    const saved = await writeFreshSessions((fresh) => {
      if (!fresh.some(s => s.id === updated.id)) {
        // The session isn't in the store any more (restored or deleted since
        // the sheet opened). Don't resurrect it or drop the edit silently.
        Alert.alert(
          'Could not save changes',
          'This session is no longer in your saved history (it may have been restored or deleted). Nothing was changed.'
        );
        return null;
      }
      return fresh.map(s => s.id === updated.id ? (updated as Session) : s);
    }, 'save changes');
    // On failure the sheet stays open with the edits, so nothing typed is lost.
    if (!saved) return;
    haptic.success(); // v2.1 P7: after the write landed
    setEditModalOpen(false);
    setEditingSession(null);
    setEditModalDirty(false);
  }, [writeFreshSessions]);

  // liveSession is the modal's in-progress state, not the pre-edit snapshot —
  // carrying it through the round trip is what preserves unsaved field edits.
  // wasDirty rides along so a cancelled trip restores the modal's dirty state
  // exactly, rather than inventing one.
  const handleEditFrames = useCallback((
    gameIndex: number,
    liveSession: EditableSession,
    wasDirty: boolean,
  ) => {
    // A4-5: a second tap while the first is opening Log Frames would swap the
    // token, and the finished frames would then be turned away.
    if (pendingFrameEditRef.current) return;
    const game = liveSession.games[gameIndex];
    const priorScores = liveSession.games
      .slice(0, gameIndex)
      .map(g => g.score ?? 0)
      .join(',');
    const initialFrames = game?.frames ? framesParam(game.frames) : '';
    pendingFrameEditRef.current = {
      session: liveSession,
      gameIndex,
      wasDirty,
      token: String(Date.now()) + Math.random().toString(36).slice(2, 8),
    };
    shouldPushFramesRef.current = { gameIndex, priorScores, initialFrames };
    setEditModalOpen(false);
  }, []);

  const seasons = getSeasons(settings);
  const empty = emptyCopy(
    filter,
    seasonSel === ALL_TIME ? null : seasons.find((x) => x.id === seasonSel)?.label ?? null,
    sessions.length > 0,
    'Log your first session to see it here.',
  );
  // Season pills: most-recent season first, then All-Time (matches Stats).
  const seasonPills = [...resolveSeasonRanges(seasons)]
    .reverse()
    .map(r => ({ key: r.id, label: r.short }));
  seasonPills.push({ key: ALL_TIME, label: 'All-Time' });
  const seasonShortById: Record<string, string> = {};
  for (const s of seasons) seasonShortById[s.id] = s.short;
  const seasonShortForDate = (date: string): string | undefined => {
    const id = seasonForDate(date, seasons);
    return id ? seasonShortById[id] : undefined;
  };

  const filtered = filterSessions(sessions, seasonSel, seasons, filter);
  // Average of every scored game in the list (Phase 28 WP5 list header).
  const listScores = filtered.flatMap((x) =>
    x.games.map((g) => g.score).filter((v): v is number => v != null)
  );
  const listAvg = listScores.length
    ? listScores.reduce((a, b) => a + b, 0) / listScores.length
    : null;

  return (
    <>
      {/* Content is inset by the side safe areas (the Duo's tab rail + clock
          column, Nov 10 check F1/F2); session rows' backgrounds run to the
          screen edge under the rail (plain iOS list). */}
      <View style={styles.container}>
        {/* Phase 28 WP5: season menu + type segmented control (replaces the pills). */}
        <View style={[styles.filterHeader, { paddingLeft: 16 + sideInsets.left, paddingRight: 16 + sideInsets.right }]}>
          <FilterHeader
            seasonOptions={seasonPills}
            season={seasonSel}
            onSeasonChange={setSeasonSel}
            type={filter}
            onTypeChange={setFilter}
          />
        </View>

        {/* Sessions list or empty state */}
        {!loaded ? (
          <View style={styles.emptyState}>
            <ActivityIndicator size="large" color="#8E8E93" />
          </View>
        ) : filtered.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>{empty.title}</Text>
            <Text style={styles.emptySubtitle}>{empty.subtitle}</Text>
          </View>
        ) : (
          <FlatList
            onScrollBeginDrag={closeOpenSwipeRow}
            ListHeaderComponent={
              filtered.length > 0 ? (
                <View style={[styles.listHeader, { paddingLeft: 16 + sideInsets.left, paddingRight: 16 + sideInsets.right }]}>
                  <Text style={styles.listHeaderTitle}>
                    {seasonSel === ALL_TIME
                      ? 'All-Time'
                      : seasons.find((x) => x.id === seasonSel)?.label ?? 'Sessions'}
                  </Text>
                  {listAvg != null && (
                    <Text style={styles.listHeaderAvg}>{listAvg.toFixed(1)} avg</Text>
                  )}
                </View>
              ) : undefined
            }
            data={filtered}
            keyExtractor={(item) => String(item.id)}
            ItemSeparatorComponent={() => (
              <View style={[styles.rowSeparator, { marginLeft: 16 + sideInsets.left }]} />
            )}
            renderItem={({ item }) => (
              <SessionCard
                session={item}
                onDelete={handleDelete}
                onEdit={handleEdit}
                seasonShort={seasonSel === ALL_TIME ? seasonShortForDate(item.date) : undefined}
              />
            )}
            contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 16 }]}
            showsVerticalScrollIndicator={false}
          />
        )}
      </View>

      <SettingsSheet visible={settingsOpen} onClose={() => setSettingsOpen(false)} />

      {/* Edit session modal */}
      <EditSessionModal
        session={editingSession}
        visible={editModalOpen}
        onClose={() => {
          setEditModalOpen(false);
          setEditingSession(null);
          setEditModalDirty(false);
        }}
        onSave={handleSaveEdit}
        onEditFrames={handleEditFrames}
        initiallyDirty={editModalDirty}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },

  // Filter header (Phase 28 WP5)
  filterHeader: { paddingTop: 12 },

  // List
  listContent: {
    paddingBottom: 32,
  },
  rowSeparator: { height: StyleSheet.hairlineWidth, backgroundColor: '#38383A' },

  // Empty state
  // v2.1 P12: same look as Stats' empty state (they sit side by side on the open screen)
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 32,
  },
  emptyTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '600',
    textAlign: 'center',
  },
  emptySubtitle: {
    color: '#8E8E93',
    fontSize: 15,
    textAlign: 'center',
  },

  // Card
  card: {
    backgroundColor: '#000000',
    paddingVertical: 14,
  },
  cardPressed: { backgroundColor: '#1C1C1E' },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  cardLeft: {
    flex: 1,
    gap: 2,
  },
  cardDate: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '400',
  },
  cardSub: {
    color: '#8E8E93',
    fontSize: 13,
    fontWeight: '400',
  },
  listHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingTop: 4,
    paddingBottom: 8,
  },
  listHeaderTitle: { color: '#FFFFFF', fontSize: 20, fontWeight: '600', flexShrink: 1 },
  listHeaderAvg: { color: '#8E8E93', fontSize: 15, fontVariant: ['tabular-nums'] },
  seriesWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 4 },
  seriesDot: { width: 7, height: 7, borderRadius: 3.5 },
  cardRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'center',
  },
  scoresRow: {
    flexDirection: 'row',
    gap: 8,
  },
  gameScore: {
    fontSize: 15,
    fontWeight: '400',
    color: '#8E8E93',
    fontVariant: ['tabular-nums'],
  },
  seriesTotal: {
    fontSize: 22,
    fontWeight: '300',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },

  // Expanded
  expandedContent: {
    marginTop: 12,
  },
  expandDivider: {
    height: 0.5,
    backgroundColor: '#38383A',
    marginBottom: 12,
  },
  gameRow: {
    marginBottom: 12,
    gap: 4,
  },
  gameRowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  // v2.1 P11: no tiny all-caps labels (theme.ts)
  gameLabel: {
    color: '#8E8E93',
    fontSize: 13,
    fontWeight: '500',
    flex: 0,
  },
  gameExpandScore: {
    fontVariant: ['tabular-nums'], // v2.1 P10
    fontSize: 18,
    fontWeight: '400',
  },
  gameBall: {
    color: '#8E8E93',
    fontSize: 13,
    flex: 1,
    textAlign: 'right',
  },
  gameExtras: { fontSize: 13, color: '#8E8E93', marginTop: 2, marginBottom: 2 },
  gameNotes: {
    color: '#8E8E93',
    fontSize: 13,
    fontStyle: 'italic',
  },

  // Stats row
  statsRow: {
    flexDirection: 'row',
    backgroundColor: '#2C2C2E',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 8,
    marginBottom: 12,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
  },
  statValue: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '300',
  },
  statLabel: {
    color: '#8E8E93',
    fontSize: 11,
    marginTop: 2,
  },
  statDivider: {
    width: 0.5,
    backgroundColor: '#38383A',
  },

  // Tournament block
  tournamentBlock: {
    marginBottom: 12,
    gap: 6,
  },
  tournamentName: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '500',
  },
  tournamentMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  madeCutBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  madeCutText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  madeCutTextDark: { color: '#000000' },
  tournamentPlacement: {
    color: '#8E8E93',
    fontSize: 13,
  },

  // Session notes
  sessionNotes: {
    color: '#8E8E93',
    fontSize: 13,
    fontStyle: 'italic',
  },

  // Share
  shareButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44, // S17
    marginTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#38383A',
  },
  shareButtonText: { fontSize: 14, fontWeight: '600', color: '#00CEC9' },
  offScreenCapture: {
    position: 'absolute',
    left: -10000,
    backgroundColor: '#1C1C1E',
  },

});
