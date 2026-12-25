// v2.1 P34: a date row with iOS's own compact picker -- tap the date, pick a
// day in the calendar, tap away. Replaces the spinner that unfolded inside the
// form and needed its own Done button.
//
// Only `onValueChange` is used: the picker's old `onChange` also fires when the
// calendar is closed without choosing, which would count as "Marcus picked this
// date" (and overwrite a typed week, or mark an edit as changed).
import { Keyboard, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { color } from '@/src/v2/theme';

export default function DateRow({
  label,
  value,
  onPick,
  showWeekday = false,
  style,
  labelStyle,
}: {
  label: string;
  value: Date;
  onPick: (d: Date) => void;
  /** The compact picker shows no weekday; league night is easier to spot with one. */
  showWeekday?: boolean;
  style?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
}) {
  return (
    // The picker is a native control: a tap on it never reaches a JS onPress.
    <View style={[styles.row, style]} onTouchStart={() => Keyboard.dismiss()}>
      <Text style={[styles.label, labelStyle]}>{label}</Text>
      <View style={styles.right}>
        {showWeekday && (
          <Text style={styles.weekday}>{value.toLocaleDateString('en-US', { weekday: 'short' })}</Text>
        )}
        <DateTimePicker
          value={value}
          mode="date"
          display="compact"
          themeVariant="dark"
          accentColor={color.teal}
          onValueChange={(_e: unknown, d: Date) => onPick(d)}
          accessibilityLabel={label}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 },
  label: { fontSize: 17, color: color.white },
  right: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  weekday: { fontSize: 15, color: color.dim },
});
