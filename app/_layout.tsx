import '@/global.css';

import { LibraryProvider } from '@/lib/library/library-provider';
import { NAV_THEME } from '@/lib/theme';
import { PortalHost } from '@rn-primitives/portal';
import { Stack } from 'expo-router';
import { ThemeProvider } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import * as React from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useUniwind } from 'uniwind';

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary,
} from 'expo-router';

export default function RootLayout() {
  const { theme } = useUniwind();
  const isDark = theme === 'dark';
  const navigationTheme = NAV_THEME[isDark ? 'dark' : 'light'];
  const backgroundColor = navigationTheme.colors.background;

  // Android paints the activity's decor view (and iOS the root view) white by
  // default. That surface peeks through for a frame during push/pop because
  // the native ScreenStack container is transparent, which shows up as a white
  // snap while transitioning in dark mode.
  React.useEffect(() => {
    void SystemUI.setBackgroundColorAsync(backgroundColor);
  }, [backgroundColor]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={navigationTheme}>
        <LibraryProvider>
          <StatusBar style={isDark ? 'light' : 'dark'} />
          <View className="bg-background flex-1">
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor },
              }}
            />
          </View>
          <PortalHost />
        </LibraryProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
