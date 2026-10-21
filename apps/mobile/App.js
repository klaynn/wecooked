import React, { useEffect } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import {
  useFonts,
  PlayfairDisplay_600SemiBold,
  PlayfairDisplay_700Bold,
  PlayfairDisplay_600SemiBold_Italic,
} from '@expo-google-fonts/playfair-display';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import {
  WorkSans_400Regular,
  WorkSans_500Medium,
  WorkSans_600SemiBold,
  WorkSans_700Bold,
} from '@expo-google-fonts/work-sans';

import RootNavigator from './src/navigation/RootNavigator';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { FavoritesProvider } from './src/context/FavoritesContext';
import { CollectionsProvider } from './src/context/CollectionsContext';
import { ShoppingListProvider } from './src/context/ShoppingListContext';
import { CookHistoryProvider } from './src/context/CookHistoryContext';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { GuestProvider } from './src/context/GuestContext';
import { SearchHistoryProvider } from './src/context/SearchHistoryContext';
import { NotificationsProvider } from './src/context/NotificationsContext';
import { NativePushProvider } from './src/context/NativePushContext';
import { MealReminderProvider } from './src/context/MealReminderContext';
import { ToastProvider } from './src/context/ToastContext';
import StaffIdleGuard from './src/components/StaffIdleGuard';
import { staffActivity } from './src/session/staffIdleMonitor';

SplashScreen.preventAutoHideAsync();

function AppGate({ fontsLoaded }) {
  const { colors, isDark } = useTheme();
  const { isReady } = useAuth();
  const ready = fontsLoaded && isReady;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) {
    return null;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.cream }}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <RootNavigator />
    </View>
  );
}

export default function App() {
  const [fontsLoaded] = useFonts({
    PlayfairDisplay_600SemiBold,
    PlayfairDisplay_700Bold,
    PlayfairDisplay_600SemiBold_Italic,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    WorkSans_400Regular,
    WorkSans_500Medium,
    WorkSans_600SemiBold,
    WorkSans_700Bold,
  });

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <GuestProvider>
          <NotificationsProvider>
            <MealReminderProvider>
            <NativePushProvider>
              <SearchHistoryProvider>
              <FavoritesProvider>
                <CollectionsProvider>
                  <ShoppingListProvider>
                    <CookHistoryProvider>
                      <ToastProvider>
                        {/* Touches keep a moderator/admin session alive; the guard only acts for those roles. */}
                        <View style={{ flex: 1 }} onTouchStart={staffActivity.markActivity}>
                          <AppGate fontsLoaded={fontsLoaded} />
                        </View>
                        <StaffIdleGuard />
                      </ToastProvider>
                    </CookHistoryProvider>
                  </ShoppingListProvider>
                </CollectionsProvider>
              </FavoritesProvider>
              </SearchHistoryProvider>
            </NativePushProvider>
            </MealReminderProvider>
          </NotificationsProvider>
          </GuestProvider>
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
