import '@/global.css';

import { LibraryProvider } from '@/lib/library/library-provider';
import { NAV_THEME } from '@/lib/theme';
import { PortalHost } from '@rn-primitives/portal';
import { Stack } from 'expo-router';
import { ThemeProvider } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import { useUniwind } from 'uniwind';

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary,
} from 'expo-router';

export default function RootLayout() {
  const { theme } = useUniwind();
  const isDark = theme === 'dark';

  return (
    <ThemeProvider value={NAV_THEME[theme ?? 'light']}>
      <LibraryProvider>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: isDark ? '#0a0a0a' : '#ffffff' },
          }}
        />
        <PortalHost />
      </LibraryProvider>
    </ThemeProvider>
  );
}
