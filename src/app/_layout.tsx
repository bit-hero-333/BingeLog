import React, { useEffect } from 'react';
import { Platform, BackHandler, ToastAndroid, View } from 'react-native';
import { Tabs, router, useNavigation } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { MediaProvider, useMedia } from '@/context/MediaContext';
import { ThemeProvider, useAppTheme } from '@/context/ThemeContext';
import { UpdateProvider, useAppUpdater } from '@/context/UpdateContext';
import { AppDialogHost } from '@/components/AppDialog';
import { UpdateModal } from '@/components/UpdateModal';
import { getTabBarScale } from '@/utils/sizing';

function TabLayoutContent() {
  const { trackedItems, sizingConfig, configuredMediaTypes } = useMedia();
  const { isDark, colors } = useAppTheme();
  const { updateAvailable } = useAppUpdater();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const tabBarScale = getTabBarScale(sizingConfig?.tabBarSize);
  const hasNonVideoLibrary =
    configuredMediaTypes.some((t) => t !== 'movie' && t !== 'tv') ||
    trackedItems.some((i) => i.mediaType !== 'movie' && i.mediaType !== 'tv');

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    let lastBackPress = 0;
    const backSubscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // If navigation can go back in tab history, pop previous page
      if (navigation.canGoBack()) {
        navigation.goBack();
        return true;
      }

      // Root level double back to exit
      const now = Date.now();
      if (now - lastBackPress < 2000) {
        BackHandler.exitApp();
        return true;
      }
      lastBackPress = now;
      ToastAndroid.show('Press back again to exit', ToastAndroid.SHORT);
      return true;
    });

    return () => {
      backSubscription.remove();
    };
  }, [navigation]);

  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(() => {
      try {
        router.navigate('/mylist');
      } catch {
        // Safe fallback
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // Dynamic bottom padding so Android gesture bar or hardware navigation never overlaps icons
  const bottomInset = insets.bottom > 0 ? insets.bottom : 8;
  const tabHeight = Math.round(56 * tabBarScale) + bottomInset;
  const tabPadTop = Math.max(4, Math.round(8 * tabBarScale));

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Tabs
        backBehavior="history"
        screenOptions={{
          headerStyle: {
            backgroundColor: colors.headerBg,
          },
          headerTintColor: colors.text,
          headerTitleStyle: {
            fontWeight: '800',
            fontSize: 18,
            letterSpacing: 0.3,
          },
          headerShadowVisible: false,
          tabBarStyle: {
            backgroundColor: colors.tabBg,
            borderTopColor: colors.tabBorder,
            borderTopWidth: 1,
            height: tabHeight,
            paddingBottom: bottomInset,
            paddingTop: tabPadTop,
          },
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: colors.textMuted,
          tabBarLabelStyle: {
            fontSize: Math.round(11 * tabBarScale),
            fontWeight: '600',
          },
        }}>
        <Tabs.Screen
          name="index"
          options={{
            title: 'Discover',
            headerTitle: 'BingeLog',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="compass-outline" size={Math.round(size * tabBarScale)} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="mylist"
          options={{
            title: 'My List',
            headerTitle: hasNonVideoLibrary ? 'My Library' : 'My Watchlist',
            tabBarBadge: trackedItems.length > 0 ? trackedItems.length : undefined,
            tabBarBadgeStyle: {
              backgroundColor: colors.primary,
              color: '#ffffff',
              fontSize: 10,
              fontWeight: '700',
            },
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="bookmark-outline" size={Math.round(size * tabBarScale)} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="stats"
          options={{
            title: 'Stats',
            headerTitle: 'Media Insights',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="stats-chart-outline" size={Math.round(size * tabBarScale)} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="settings"
          options={{
            title: 'Settings',
            headerTitle: 'App Settings',
            tabBarIcon: ({ color, size }) => (
              <View style={{ position: 'relative' }}>
                <Ionicons name="settings-outline" size={Math.round(size * tabBarScale)} color={color} />
                {updateAvailable && (
                  <View
                    style={{
                      position: 'absolute',
                      top: -1,
                      right: -3,
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: '#ef4444',
                      borderWidth: 1.5,
                      borderColor: colors.tabBg,
                    }}
                  />
                )}
              </View>
            ),
          }}
        />
        <Tabs.Screen
          name="achievements"
          options={{
            href: null,
            headerShown: false,
            tabBarStyle: { display: 'none' },
          }}
        />
      </Tabs>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <MediaProvider>
          <UpdateProvider>
            <TabLayoutContent />
            <AppDialogHost />
            <UpdateModal />
          </UpdateProvider>
        </MediaProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
