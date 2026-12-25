// A8-6: one page that fails to draw must not take the others down. On the open
// screen Log sits beside Stats, and an error while drawing Stats used to close
// the whole app -- again on every launch until the phone was folded.
//
// No known input triggers this. It's a safety net: the page shows a short
// message and a way to try again; the page next to it, the tabs and everything
// saved are untouched. A Log form that has to be redrawn comes back as a draft.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import ScalePressable from '@/components/ScalePressable';
import { color, primaryButton, primaryButtonText } from '@/src/v2/theme';

type Props = { children: ReactNode };
type State = { failed: boolean };

export default class PageBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[page] could not be drawn', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View style={styles.page}>
        <Text style={styles.title}>This page hit a problem</Text>
        <Text style={styles.body}>Your saved sessions are not affected.</Text>
        <ScalePressable
          style={[primaryButton, styles.button]}
          onPress={() => this.setState({ failed: false })}
          accessibilityRole="button"
        >
          <Text style={primaryButtonText}>Try again</Text>
        </ScalePressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bg, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 8 },
  title: { fontSize: 20, fontWeight: '600', color: color.white, textAlign: 'center' },
  body: { fontSize: 15, color: color.dim, textAlign: 'center' },
  button: { marginTop: 12 },
});
