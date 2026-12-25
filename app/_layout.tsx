import { DarkTheme, ThemeProvider } from 'expo-router/react-navigation';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import 'react-native-reanimated';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { initStorage } from '../src/launch';
import { scheduleBackup } from '../src/backup';
import { notifyDataChanged } from '../src/dataEvents';
import { scheduleCertReminder } from '../src/notifications';

// M2 (Nov 11 audit): no `unstable_settings.anchor` here. In expo-router 58 the
// anchor seeds the root stack as [(tabs), index]; app/index.tsx's Redirect then
// REPLACEs index with a NEW (tabs) route, so every cold launch mounted two tab
// navigators (two LogPages, the hidden one answering Live game taps). Without
// an anchor the seeded state is just [index] and the Redirect leaves exactly
// one (tabs). app/index.tsx stays -- Expo Go needs it.

// 27.0 M1: app.json allows every orientation (native). The JS portrait lock
// that held the app upright until the Phase 28 landscape layouts existed was
// removed Nov 11 (Marcus: no rotation folded or unfolded) -- the app now
// follows the phone, and iOS's own Rotation Lock (Control Center) is the
// switch. expo-screen-orientation stays in the binary, unused.

// v2.1 P35: pure black behind everything (the stock dark theme is a hair
// lighter), so nothing flashes on rotate, fold or a sheet opening.
const THEME = { ...DarkTheme, colors: { ...DarkTheme.colors, background: '#000000' } };

export default function RootLayout() {
  useEffect(() => {
    void initStorage().then(({ skipBackup, recovered }) => {
      if (recovered) notifyDataChanged('restore');
      // v2.1 P13: the launch backup waits until the first screen has settled.
      if (!skipBackup) setTimeout(scheduleBackup, 2000);
      void scheduleCertReminder();
    });
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#000000' }}>
      <ThemeProvider value={THEME}>
        <Stack>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          {/* SDK 58: iOS 26+ stack headers default to transparent Liquid Glass
              with content underneath. Log Frames keeps an opaque header (D5):
              its layout starts below it. */}
          <Stack.Screen name="log-frames" options={{ title: 'Log Frames', headerTransparent: false }} />
        </Stack>
        <StatusBar style="light" />
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
