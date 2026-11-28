import { Barlow_400Regular, Barlow_500Medium, Barlow_600SemiBold } from '@expo-google-fonts/barlow';
import {
  BarlowCondensed_500Medium,
  BarlowCondensed_600SemiBold,
  BarlowCondensed_700Bold,
} from '@expo-google-fonts/barlow-condensed';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { printers } from '@/store/printers';
import { C } from '@/theme/tokens';

void SystemUI.setBackgroundColorAsync(C.base);

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    Barlow_400Regular,
    Barlow_500Medium,
    Barlow_600SemiBold,
    BarlowCondensed_500Medium,
    BarlowCondensed_600SemiBold,
    BarlowCondensed_700Bold,
  });
  const [ready, setReady] = useState(printers.loaded);

  useEffect(() => {
    void printers.load().then(() => {
      printers.setActive(AppState.currentState !== 'background');
      setReady(true);
    });
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') printers.setActive(true);
      else if (s === 'background') printers.setActive(false);
    });
    return () => sub.remove();
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      {fontsLoaded && ready ? (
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
        </Stack>
      ) : (
        <View style={{ flex: 1, backgroundColor: C.base }} />
      )}
    </SafeAreaProvider>
  );
}
