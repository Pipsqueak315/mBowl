// v2.1 P5 (Nov 24 audit): a labelled text field where the whole block -- the
// label and the text -- is the tap target. The Reference fields were 20pt-tall
// TextInputs under a label that did nothing when tapped, well under the 44pt
// rule. Tapping the label (or anywhere in the block) now puts the cursor in
// the field.
//
// `row` (S16, Dec 24): label left, value right, at least 44pt tall -- the
// Week / Opponent / House / score / goal rows on Log, Edit and Settings. The
// input fills the row's height, so tapping beside the text works too.
import { useRef, type ComponentRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput } from 'react-native';
import type { StyleProp, TextInputProps, TextStyle, ViewStyle } from 'react-native';

type Props = Omit<TextInputProps, 'style'> & {
  /** Text, or text with a nested <Text> (Opponent's red asterisk). */
  label: ReactNode;
  row?: boolean;
  blockStyle?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
  inputStyle?: StyleProp<TextStyle>;
};

export default function EditableField({ label, row = false, blockStyle, labelStyle, inputStyle, ...input }: Props) {
  const ref = useRef<ComponentRef<typeof TextInput>>(null);
  return (
    <Pressable
      style={[row && styles.row, blockStyle]}
      onPress={() => ref.current?.focus()}
      accessible={false}
    >
      <Text style={labelStyle}>{label}</Text>
      <TextInput
        ref={ref}
        // A label that isn't plain text needs its own accessibilityLabel in `input`.
        accessibilityLabel={typeof label === 'string' ? label : undefined}
        {...input}
        style={[row && styles.rowInput, inputStyle]}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
  },
  rowInput: {
    flex: 1,
    alignSelf: 'stretch',
    minHeight: 44,
    marginLeft: 16,
    padding: 0,
    textAlign: 'right',
  },
});
