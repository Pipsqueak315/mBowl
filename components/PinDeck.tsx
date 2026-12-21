import { useState } from 'react';
import { PIN_ROWS } from '@/src/pinLayout';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { haptic } from '@/src/haptics';
import ScalePressable from '@/components/ScalePressable';

// ---------------------------------------------------------------------------
// Pin layout
//
// Standard bowling pin numbering (index = pinNumber - 1):
//
//   7(6)  8(7)  9(8)  10(9)   ← back row   (displayed at TOP)
//     4(3)  5(4)  6(5)        ← middle row
//       2(1)  3(2)            ← front-middle
//           1(0)              ← headpin     (displayed at BOTTOM)
//
// Each inner array = one display row, top to bottom.
// Numbers are 0-based pin indices.
// ---------------------------------------------------------------------------

// PIN_ROWS lives in src/pinLayout.ts (N9).

// ---------------------------------------------------------------------------
// Throw notation computation (exported for use in log-frames when wired)
//
// pinsStanding: boolean[10] — true = pin still standing after this throw
// prevPinsStanding: boolean[10] | null/undefined — state after the prior throw
//   (null/undefined = this IS the first throw of the ball)
// ---------------------------------------------------------------------------

export function computeNotation(
  pinsStanding: boolean[],
  prevPinsStanding?: boolean[] | null,
): string {
  if (!prevPinsStanding) {
    // First throw of a ball — all 10 pins in play
    const knocked = pinsStanding.filter(s => !s).length;
    if (knocked === 10) return 'X';
    if (knocked === 0) return '—';
    return String(knocked);
  }

  // Subsequent throw — only pins that were standing before count
  const prevCount = prevPinsStanding.filter(s => s).length;
  const knocked = prevPinsStanding.filter((s, i) => s && !pinsStanding[i]).length;
  if (knocked === 0) return '—';
  if (knocked === prevCount) return '/';
  return String(knocked);
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

type PinDeckProps = {
  /**
   * Which pins were standing BEFORE this throw (10 booleans, index = pin - 1).
   * Typically all-true for a first ball. For subsequent throws, pass the
   * pinsStanding result from the previous throw.
   */
  availablePins: boolean[];

  /**
   * true  → show "Strike" quick-action (first ball of a frame / 10th-frame resets)
   * false → show "Spare" quick-action (second / third ball, clearing a leave)
   */
  isFirstThrow: boolean;

  /**
   * pinsStanding from the PREVIOUS throw in this frame.
   * Used to compute spare ("/") vs numeric notation on subsequent throws.
   */
  prevPinsStanding?: boolean[] | null;

  /**
   * Fired when the user taps Confirm.
   * @param pinsStanding  Final state of all 10 pins (true = still standing).
   * @param notation      Computed throw notation: "X", "/", "—", or "1"–"9".
   */
  onConfirm: (pinsStanding: boolean[], notation: string) => void;

  /**
   * Tighter sizing for short windows (26.5 — Duo cover screen). Pins stay at
   * 44pt, the minimum tap target; only spacing and button height shrink.
   */
  compact?: boolean;

  /**
   * Phase 28 WP2: short, wide windows (cover landscape). Strike/Spare and
   * Confirm stack in a column to the right of the pins instead of below them.
   */
  side?: boolean;

  /**
   * N16 (Phase 31A): pins already tapped for THIS throw before a remount
   * (rotation moves the deck to a new spot in the tree). Only pins that are
   * available may differ from availablePins; anything else is ignored.
   */
  initialStanding?: boolean[] | null;

  /** N16: every tap / Strike-Spare reports the working state up. */
  onChange?: (standing: boolean[]) => void;
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function PinDeck({
  availablePins,
  isFirstThrow,
  prevPinsStanding,
  onConfirm,
  compact = false,
  side = false,
  initialStanding,
  onChange,
}: PinDeckProps) {
  // Initialize: available pins start STANDING, unavailable pins start DOWN --
  // unless the parent kept this throw's taps across a remount (N16).
  const [standing, setStanding] = useState<boolean[]>(() =>
    availablePins.map((a, i) =>
      a && initialStanding && initialStanding.length === 10 ? initialStanding[i] !== false : a
    )
  );

  // Tap a pin to toggle it between standing and knocked-down.
  // Non-available pins are not interactive (already down from a prior throw).
  function togglePin(index: number) {
    if (!availablePins[index]) return;
    haptic.select(); // v2.1 P7
    const next = standing.map((s, i) => (i === index ? !s : s));
    setStanding(next);
    onChange?.(next);
  }

  // Strike / Spare quick-action: knock all currently-available pins down at once.
  function handleQuickAction() {
    haptic.tap(); // v2.1 P7: Confirm gives the strike/spare buzz
    const next = standing.map((s, i) => (availablePins[i] ? false : s));
    setStanding(next);
    onChange?.(next);
  }

  function handleConfirm() {
    const notation = computeNotation(standing, prevPinsStanding);
    onConfirm(standing, notation);
  }

  const quickLabel = isFirstThrow ? 'Strike' : 'Spare';

  return (
    <View style={[styles.container, compact && styles.containerCompact, side && styles.containerSide]}>
      {/* Pin triangle */}
      <View style={[styles.deck, compact && styles.deckCompact, side && styles.deckSide]}>
        {PIN_ROWS.map((row, rowIdx) => (
          <View key={rowIdx} style={[styles.pinRow, compact && styles.pinRowCompact]}>
            {row.map(pinIndex => {
              const available = availablePins[pinIndex];
              const isStanding = standing[pinIndex];

              return (
                <TouchableOpacity
                  key={pinIndex}
                  style={[
                    styles.pin,
                    compact && styles.pinCompact,
                    available && isStanding  && styles.pinStanding,
                    available && !isStanding && styles.pinDown,
                    !available               && styles.pinUnavailable,
                  ]}
                  onPress={() => togglePin(pinIndex)}
                  activeOpacity={available ? 0.65 : 1}
                  disabled={!available}
                  // v2.1 P37
                  accessibilityRole="button"
                  accessibilityLabel={`Pin ${pinIndex + 1}, ${available && isStanding ? 'standing' : 'down'}`}
                  accessibilityState={{ disabled: !available }}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                >
                  <Text
                    maxFontSizeMultiplier={1.4}
                    style={[
                      styles.pinLabel,
                      available && isStanding  && styles.pinLabelStanding,
                      (!isStanding || !available) && styles.pinLabelDown,
                    ]}
                  >
                    {pinIndex + 1}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ))}
      </View>

      {/* Quick-action + Confirm buttons */}
      <View style={[styles.actions, side && styles.actionsSide]}>
        {/* v2.1 P9: the two main league-night buttons scale on press like every
            other button (CLAUDE.md), instead of fading. */}
        <ScalePressable
          style={[styles.quickBtn, compact && styles.btnCompact, side && styles.btnSide]}
          onPress={handleQuickAction}
          accessibilityRole="button"
        >
          <Text style={styles.quickBtnText}>{quickLabel}</Text>
        </ScalePressable>

        <ScalePressable
          style={[styles.confirmBtn, compact && styles.btnCompact, side && styles.btnSide]}
          onPress={handleConfirm}
          accessibilityRole="button"
        >
          <Text style={styles.confirmBtnText}>Confirm</Text>
        </ScalePressable>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const PIN_SIZE = 48; // circle diameter — meets 44pt minimum tap target
const PIN_GAP  = 10; // gap between pins in the same row
const ROW_GAP  = 8;  // vertical gap between rows

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  containerCompact: { paddingVertical: 8 },
  deckCompact: { gap: 6, marginBottom: 12 },
  pinRowCompact: { gap: 8 },
  pinCompact: { width: 44, height: 44, borderRadius: 22 },
  btnCompact: { paddingVertical: 11 },
  containerSide: { flexDirection: 'row', alignItems: 'center', gap: 20, paddingHorizontal: 12 },
  deckSide: { marginBottom: 0 },
  // 132 (was 150): gives the cover-landscape info column ~18pt more (Nov 11).
  actionsSide: { flexDirection: 'column', width: 132, paddingHorizontal: 0, gap: 10 },
  btnSide: { flex: 0, paddingVertical: 14 },

  // Pin triangle
  deck: {
    alignItems: 'center',
    gap: ROW_GAP,
    marginBottom: 24,
  },
  pinRow: {
    flexDirection: 'row',
    gap: PIN_GAP,
  },

  // Base pin circle
  pin: {
    width: PIN_SIZE,
    height: PIN_SIZE,
    borderRadius: PIN_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },

  // Phase 28 WP1 (v2 look). Standing: solid white, black number.
  pinStanding: {
    backgroundColor: '#FFFFFF',
    borderColor: '#FFFFFF',
  },

  // Knocked down: faint ring, no fill.
  pinDown: {
    backgroundColor: 'transparent',
    borderColor: '#38383A',
  },

  // Unavailable (already knocked down in a prior throw): dimmer still.
  pinUnavailable: {
    backgroundColor: 'transparent',
    borderColor: '#38383A',
    opacity: 0.35,
  },

  pinLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  pinLabelStanding: {
    color: '#000000',
  },
  pinLabelDown: {
    color: '#636366',
  },

  // Buttons
  actions: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 24,
    width: '100%',
  },
  quickBtn: {
    flex: 1,
    backgroundColor: '#2C2C2E',
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
  },
  quickBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  confirmBtn: {
    flex: 1,
    backgroundColor: '#00CEC9',
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
  },
  confirmBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#000000',
  },
});
