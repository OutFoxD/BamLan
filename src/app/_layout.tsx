// One import per weight: importing the package root bundles all 36 font files.
import { Barlow_400Regular } from '@expo-google-fonts/barlow/400Regular';
import { Barlow_500Medium } from '@expo-google-fonts/barlow/500Medium';
import { Barlow_600SemiBold } from '@expo-google-fonts/barlow/600SemiBold';
import { BarlowCondensed_500Medium } from '@expo-google-fonts/barlow-condensed/500Medium';
import { BarlowCondensed_600SemiBold } from '@expo-google-fonts/barlow-condensed/600SemiBold';
import { BarlowCondensed_700Bold } from '@expo-google-fonts/barlow-condensed/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useState } from 'react';
import { AppState, Platform, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { IncomingFiles } from '@/components/IncomingFiles';
import { findHelper, subscribeHelper } from '@/lib/net/bridge';
import { loadAppearance } from '@/store/appearance';
import { startAppUpdates } from '@/store/appUpdate';
import { loadNotifySettings } from '@/store/notifySettings';
import { printers } from '@/store/printers';
import { startPrintWatch } from '@/store/printWatch';
import { C, themedStyles, useTheme } from '@/theme/tokens';

const appearance = loadAppearance();
const notifySettings = loadNotifySettings();

/**
 * Browser version: another site could show BamLan in a hidden frame and trick clicks onto
 * its buttons (GitHub Pages can't send the header that forbids that), so it only runs as
 * the page itself.
 */
const framed = (() => {
  try {
    return Platform.OS === 'web' && typeof window !== 'undefined' && window.top !== window.self;
  } catch {
    return true;
  }
})();

export default function RootLayout() {
  if (framed) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#1B1A20' }}>
        <Text style={{ color: '#EFE6DA', fontSize: 16, textAlign: 'center' }}>
          BamLan only runs in its own tab. Open protofox.at/bamlan directly.
        </Text>
      </View>
    );
  }
  return <App />;
}

function App() {
  const [fontsLoaded] = useFonts({
    Barlow_400Regular,
    Barlow_500Medium,
    Barlow_600SemiBold,
    BarlowCondensed_500Medium,
    BarlowCondensed_600SemiBold,
    BarlowCondensed_700Bold,
  });
  const [ready, setReady] = useState(printers.loaded);
  useTheme();

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(C.base);
  });

  useEffect(() => {
    void Promise.all([printers.load(), appearance, notifySettings]).then(() => {
      printers.setActive(AppState.currentState !== 'background');
      startPrintWatch();
      setReady(true);
      void startAppUpdates();
    });
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') printers.setActive(true);
      else if (s === 'background') printers.setActive(false);
    });
    return () => sub.remove();
  }, []);

  // Browser version: printers are reached through the BamLan helper. Once it's found (now
  // or after "Connect"), every printer tries again right away.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let was = '';
    const off = subscribeHelper((s) => {
      if (s.status === 'found' && was !== 'found') printers.setActive(true);
      was = s.status;
    });
    void findHelper();
    return off;
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style={C.bar} />
      {fontsLoaded && ready ? <IncomingFiles /> : null}
      {fontsLoaded && ready ? (
        <View style={Platform.OS === 'web' ? desktop.outer : desktop.none}>
          <View style={Platform.OS === 'web' ? desktop.column : desktop.none}>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: C.base },
                animation: 'slide_from_right',
              }}
            >
              <Stack.Screen name="index" />
              <Stack.Screen name="printer/[id]" />
              <Stack.Screen name="edit" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
              <Stack.Screen name="about" />
              <Stack.Screen name="settings" />
              <Stack.Screen name="firmware" />
              <Stack.Screen name="files" />
              <Stack.Screen name="debug" />
              <Stack.Screen name="models" />
              <Stack.Screen name="printables" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
              <Stack.Screen name="slice" />
              <Stack.Screen name="model" />
            </Stack>
          </View>
        </View>
      ) : (
        <View style={{ flex: 1, backgroundColor: C.base }} />
      )}
    </SafeAreaProvider>
  );
}

// Browser version on a wide screen: the app keeps a phone-like column in the middle.
const desktop = themedStyles(() => ({
  none: { flex: 1 },
  outer: { flex: 1, backgroundColor: C.base },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: C.line,
  },
}));
