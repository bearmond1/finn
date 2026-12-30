import { useEffect } from 'react';
import { DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { AppState } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { ToastHost } from '@/components/ui/toast-host';
import { processAutoSubmitRecurring } from '@/db/repo';
import { initLocationLifecycle } from '@/services/location';
import { syncWatchedSmsSenders } from '@/services/sms-sync';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {

  useEffect(() => {
    const cleanupLocation = initLocationLifecycle();
    syncWatchedSmsSenders();
    try {
      processAutoSubmitRecurring();
    } catch (e) {
      console.error('Error processing recurring rules on startup:', e);
    }

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        try {
          processAutoSubmitRecurring();
        } catch (e) {
          console.error('Error processing recurring rules on resume:', e);
        }
      }
    });

    return () => {
      cleanupLocation();
      sub.remove();
    };
  }, []);

  return (
    <ThemeProvider value={DefaultTheme}>
      <StatusBar style="dark" />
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
        <Stack.Screen
          name="recurring"
          options={{
            headerShown: true,
            title: 'Recurring Transactions',
            headerBackTitle: 'Back',
          }}
        />
        <Stack.Screen
          name="transactions"
          options={{
            headerShown: true,
            title: 'All Transactions',
            headerBackTitle: 'Back',
          }}
        />
      </Stack>
      <ToastHost />
    </ThemeProvider>
  );
}
