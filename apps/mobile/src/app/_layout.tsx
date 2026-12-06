import { useEffect } from 'react';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useColorScheme } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { initLocationLifecycle } from '@/services/location';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = useColorScheme();

  useEffect(() => {
    return initLocationLifecycle();
  }, []);

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <AnimatedSplashOverlay />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen
          name="transaction/[id]"
          options={{
            headerShown: true,
            title: 'Transaction Details',
            headerBackTitle: 'Back',
          }}
        />
        <Stack.Screen
          name="account/[id]"
          options={{
            headerShown: true,
            title: 'Account Details',
            headerBackTitle: 'Back',
          }}
        />
        <Stack.Screen
          name="map"
          options={{
            headerShown: true,
            title: 'Spending Map (3 km)',
            headerBackTitle: 'Back',
          }}
        />
      </Stack>
    </ThemeProvider>
  );
}
