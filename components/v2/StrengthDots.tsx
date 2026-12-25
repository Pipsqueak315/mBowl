// A ball's strength as five dots (v2.1 P43: was three copies -- the Log and
// Edit ball pickers and the Settings roster).
import { StyleSheet, View } from 'react-native';
import { color } from '@/src/v2/theme';

export default function StrengthDots({ strength }: { strength: number }) {
  return (
    <View style={styles.row}>
      {[1, 2, 3, 4, 5].map((i) => (
        <View key={i} style={[styles.dot, i <= strength ? styles.filled : styles.empty]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 4 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  filled: { backgroundColor: color.teal },
  empty: { backgroundColor: color.border },
});
