import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  Pressable,
  ScrollView,
  ActivityIndicator,
  Switch,
  Linking,
  Modal,
  ColorValue,
} from 'react-native';
import { AppAlert as Alert } from '@/components/AppDialog';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useMedia } from '@/context/MediaContext';
import { useAppTheme } from '@/context/ThemeContext';
import { TMDBService } from '@/services/tmdb';
import { HardcoverService, HardcoverQuotaInfo } from '@/services/hardcover';
import { MetronService, MetronRateLimitInfo } from '@/services/metron';
import { MangaUpdatesService } from '@/services/mangaUpdates';
import { StorageService, AutoBackupInfo } from '@/services/storage';
import {
  getStorageMetrics,
  formatBytes,
  clearImageCache,
  exportWatchlistBackup,
  pickAndParseBackupFile,
  StorageMetrics,
} from '@/services/storageMetrics';
import {
  THEME_PRESET_METAS,
  QUICK_ACCENTS,
  isDynamicThemeSupported,
  getThemePresetMeta,
} from '@/constants/theme';
import { CC_BY_SA_4_LEGAL_CODE } from '@/constants/ccBySa4License';
import {
  DensityPreset,
  ElementScale,
  SIZING_PRESETS,
  DATE_FORMAT_OPTIONS,
  POPULAR_REGIONS,
  POPULAR_TIMEZONES,
  POPULAR_STREAMING_PROVIDERS,
  ProviderDisplayStrategy,
  StreamingRegionStrategy,
  MaturityFilterLevel,
  ReadingPlatformDisplayStrategy,
  READING_PLATFORMS,
  EntitySelection,
  WatchProvider,
  MediaStatus,
  STATUS_CONFIG,
  NOTIFICATION_TIMING_CONFIGS,
} from '@/types/media';
import { calculateAgeFromIsoDate, isUserAdultVerified } from '@/utils/maturity';
import {
  getTextScale,
  getHeaderScale,
  getButtonScale,
  getProviderScale,
} from '@/utils/sizing';
import { getTodayFormatted, formatDate, formatTimeWithSeconds } from '@/utils/date';
import { SyncModal } from '@/components/SyncModal';
import { EntityModal } from '@/components/EntityModal';
import { ColorWheelModal, ColorWheelIcon, isLightColor } from '@/components/ColorWheelModal';
import { DatePickerModal } from '@/components/DatePickerModal';
import { router } from 'expo-router';
import { AchievementsEngine } from '@/services/achievementsEngine';
import { useAppUpdater } from '@/context/UpdateContext';
import {
  UPDATE_CHECK_INTERVAL_OPTIONS,
  getCurrentAppVersion,
} from '@/services/updateService';

const SCALES: ElementScale[] = ['small', 'medium', 'large', 'xlarge'];

const SCALE_LABELS: Record<ElementScale, string> = {
  small: 'Small',
  medium: 'Normal',
  large: 'Large',
  xlarge: 'Extra Large',
};

const ROW_SCALE_LABELS: Record<ElementScale, string> = {
  small: 'Compact',
  medium: 'Normal',
  large: 'Roomy',
  xlarge: 'Spacious',
};

const ALERT_STATUS_ITEMS: { status: MediaStatus; desc: string }[] = [
  { status: 'watching', desc: 'New episodes airing for shows you are currently watching' },
  { status: 'plan_to_watch', desc: 'Upcoming movie premieres and planned shows starting to air' },
  { status: 'completed', desc: 'Completed shows airing a new season or special episode' },
  { status: 'on_hold', desc: 'Shows currently on hold airing new episodes' },
  { status: 'dropped', desc: 'Dropped shows airing new episodes' },
];

function StatusColorSwitch({
  value,
  onValueChange,
  activeColor,
  inactiveBg,
  borderColor,
}: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  activeColor: ColorValue;
  inactiveBg: ColorValue;
  borderColor: ColorValue;
}) {
  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      hitSlop={8}
      style={{
        width: 48,
        height: 28,
        borderRadius: 14,
        padding: 3,
        backgroundColor: value ? activeColor : inactiveBg,
        borderWidth: 1.5,
        borderColor: value ? activeColor : borderColor,
        justifyContent: 'center',
        alignItems: value ? 'flex-end' : 'flex-start',
      }}>
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: 10,
          backgroundColor: '#ffffff',
          elevation: 2,
          shadowColor: '#000000',
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.25,
          shadowRadius: 2,
        }}
      />
    </Pressable>
  );
}

export default function SettingsScreen() {
  const {
    apiKey,
    setApiKey,
    removeApiKey,
    hardcoverApiToken,
    setHardcoverApiToken,
    removeHardcoverApiToken,
    metronApiToken,
    setMetronApiToken,
    removeMetronApiToken,
    mangaUpdatesEnabled,
    setMangaUpdatesEnabled,
    trackedItems,
    deletedItems,
    clearData,
    importTrackedItems,
    restoreFromAutoBackup,
    showSeasonEpisodeImages,
    setShowSeasonEpisodeImages,
    showActorImages,
    setShowActorImages,
    showAllCast,
    setShowAllCast,
    showSeasonSpecials,
    setShowSeasonSpecials,
    showTrailers,
    setShowTrailers,
    sizingConfig,
    setSizingConfig,
    hapticIntensity,
    setHapticIntensity,
    triggerHaptic,
    dateFormat,
    setDateFormat,
    timeFormat,
    setTimeFormat,
    regionMode,
    setRegionMode,
    selectedRegion,
    setSelectedRegion,
    timezoneMode,
    setTimezoneMode,
    selectedTimezone,
    setSelectedTimezone,
    remindersEnabled,
    setRemindersEnabled,
    deviceNotificationsEnabled,
    setDeviceNotificationsEnabled,
    notificationTiming,
    setNotificationTiming,
    notificationStatuses,
    toggleNotificationStatus,
    notificationPermissionStatus,
    requestNotificationPermission,
    sendTestNotification,
    scheduledNotificationsCount,
    refreshScheduledNotifications,
    streamingDisplayStrategy,
    setStreamingDisplayStrategy,
    mySubscribedProviders,
    toggleSubscribedProvider,
    setMySubscribedProviders,
    streamingRegionStrategy,
    setStreamingRegionStrategy,
    customStreamingRegion,
    setCustomStreamingRegion,
    readingPlatformsStrategy,
    setReadingPlatformsStrategy,
    myReadingPlatforms,
    toggleReadingPlatform,
    maturityFilterLevel,
    setMaturityFilterLevel,
    hideDoujinshi,
    setHideDoujinshi,
    userBirthdate,
    setUserBirthdate,
  } = useMedia();

  // Collapsible Accordion Sections State
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    appearance: false,
    vibrations: false,
    regional: false,
    streaming: false,
    maturity: false,
    notifications: false,
    storage: false,
    api: false,
    about: false,
  });

  const {
    mode,
    isDark,
    preset,
    colors,
    accentOverride,
    amoledAccent,
    setMode,
    setPreset,
    setCustomAccent,
  } = useAppTheme();

  const {
    isUpdaterSupported,
    availableUpdate,
    updateAvailable,
    isCheckingUpdate,
    lastCheckedAt,
    checkError,
    manualCheckStatus,
    checkIntervalHours,
    setCheckIntervalHours,
    checkNow,
    openUpdateModal,
  } = useAppUpdater();

  const currentAppVersion = getCurrentAppVersion();

  const textScale = getTextScale(sizingConfig?.textSize);
  const headerScale = getHeaderScale(sizingConfig?.headerSize);
  const buttonScale = getButtonScale(sizingConfig?.buttonSize);
  const providerScale = getProviderScale(sizingConfig?.providerSize);

  // Dynamic Typography & Scaling Styles for live preview in Settings
  const dynTypography = useMemo(
    () => ({
      cardTitle: { fontSize: Math.round(15.5 * headerScale) },
      accordionSubtitle: { fontSize: Math.round(11.5 * textScale) },
      cardDescription: { fontSize: Math.round(12.5 * textScale), lineHeight: Math.round(18 * textScale) },
      subControlLabel: { fontSize: Math.round(11 * textScale) },
      subControlSubtext: { fontSize: Math.round(11 * textScale) },
      sliderTitle: { fontSize: Math.round(13 * textScale) },
      sliderValueText: { fontSize: Math.round(11.5 * textScale) },
      settingsOverviewText: { fontSize: Math.round(13 * textScale) },
      toggleAllBtnText: {
        fontSize: Math.round(11 * buttonScale),
        includeFontPadding: false,
        textAlignVertical: 'center' as const,
      },
      toggleAllBtn: {
        paddingVertical: Math.max(5, Math.round(6 * buttonScale)),
        paddingHorizontal: Math.max(8, Math.round(12 * buttonScale)),
      },
      presetBtn: { paddingVertical: Math.max(9, Math.round(10 * buttonScale)) },
      presetBtnText: {
        fontSize: Math.round(12 * buttonScale),
        lineHeight: Math.round(16 * buttonScale),
        includeFontPadding: false,
        textAlignVertical: 'center' as const,
      },
      modeSegmentBtn: { paddingVertical: Math.max(7, Math.round(8 * buttonScale)) },
      modeSegmentText: {
        fontSize: Math.round(11.5 * buttonScale),
        includeFontPadding: false,
        textAlignVertical: 'center' as const,
      },
      stepBtn: { width: Math.round(38 * buttonScale), height: Math.round(38 * buttonScale) },
      stepperBox: { minHeight: Math.round(38 * buttonScale) },
      smallActionBtn: {
        paddingVertical: Math.max(5, Math.round(6 * buttonScale)),
        paddingHorizontal: Math.max(8, Math.round(12 * buttonScale)),
      },
      smallActionBtnText: {
        fontSize: Math.round(10.5 * buttonScale),
        includeFontPadding: false,
        textAlignVertical: 'center' as const,
      },
      providerGridLogo: {
        width: Math.round(32 * providerScale),
        height: Math.round(32 * providerScale),
      },
    }),
    [textScale, headerScale, buttonScale, providerScale]
  );

  // Streaming Provider Catalog State
  const [providerBrowseScope, setProviderBrowseScope] = useState<'set_region' | 'other_regions' | 'all_worldwide'>('set_region');
  const [providerBrowsedOtherRegion, setProviderBrowsedOtherRegion] = useState<string>(() => {
    if ((selectedRegion || 'US').toUpperCase() === 'US') return 'GB';
    return 'US';
  });
  const [providerSearchQuery, setProviderSearchQuery] = useState<string>('');
  const [fetchedProviders, setFetchedProviders] = useState<WatchProvider[]>([]);
  const [isLoadingProviders, setIsLoadingProviders] = useState<boolean>(false);
  const [selectedEntityForModal, setSelectedEntityForModal] = useState<EntitySelection | null>(null);

  useEffect(() => {
    let isMounted = true;
    if (!expandedSections.streaming) return;

    const loadProviders = async () => {
      setIsLoadingProviders(true);
      try {
        let region: string | undefined;
        if (providerBrowseScope === 'set_region') {
          region = selectedRegion || 'US';
        } else if (providerBrowseScope === 'other_regions') {
          region = providerBrowsedOtherRegion;
        } else {
          region = undefined; // All worldwide
        }

        const list = await TMDBService.getWatchProvidersList(apiKey || '', region);
        if (isMounted) {
          setFetchedProviders(list);
        }
      } catch {
        if (isMounted) {
          setFetchedProviders(
            POPULAR_STREAMING_PROVIDERS.map((p) => ({
              id: p.id,
              name: p.name,
              logoPath: p.logoPath,
            }))
          );
        }
      } finally {
        if (isMounted) {
          setIsLoadingProviders(false);
        }
      }
    };

    void loadProviders();

    return () => {
      isMounted = false;
    };
  }, [
    expandedSections.streaming,
    providerBrowseScope,
    providerBrowsedOtherRegion,
    selectedRegion,
    apiKey,
  ]);

  const filteredCatalogProviders = useMemo(() => {
    const query = providerSearchQuery.trim().toLowerCase();
    if (!query) return fetchedProviders;
    return fetchedProviders.filter((p) => p.name.toLowerCase().includes(query));
  }, [fetchedProviders, providerSearchQuery]);

  const [isSendingTestNotif, setIsSendingTestNotif] = useState(false);
  const [showTimingStrategyModal, setShowTimingStrategyModal] = useState(false);
  const currentGlobalTimingConfig =
    NOTIFICATION_TIMING_CONFIGS.find((c) => c.id === (notificationTiming === 'both' ? 'release_and_advance' : notificationTiming)) ||
    NOTIFICATION_TIMING_CONFIGS[0];

  const handleSendTestNotification = async (delaySeconds = 10) => {
    triggerHaptic('selection');
    setIsSendingTestNotif(true);
    try {
      const ok = await sendTestNotification(delaySeconds);
      if (ok) {
        triggerHaptic('success');
        Alert.alert(
          'Test Notification Scheduled',
          `A test reminder will trigger in ${delaySeconds} seconds. Lock your screen or switch out of the app now to test background delivery, lock screen banners, and sound.`
        );
      } else {
        triggerHaptic('warning');
        Alert.alert(
          'Permission Needed',
          'Notification permissions are not enabled. Tap "Grant Permission" below or enable notifications in system settings.'
        );
      }
    } catch {
      Alert.alert('Error', 'Failed to dispatch test notification.');
    } finally {
      setIsSendingTestNotif(false);
    }
  };

  const toggleSection = (key: string) => {
    triggerHaptic('selection');
    setExpandedSections((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const allExpanded = Object.values(expandedSections).every(Boolean);
  const toggleAllSections = () => {
    triggerHaptic('selection');
    const next = !allExpanded;
    setExpandedSections({
      appearance: next,
      vibrations: next,
      regional: next,
      streaming: next,
      notifications: next,
      storage: next,
      api: next,
      about: next,
    });
  };

  const [customKey, setCustomKey] = useState<string | null>(null);
  const inputKey = customKey !== null ? customKey : (apiKey || '');
  const [showKey, setShowKey] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ valid: boolean; message: string } | null>(null);

  const [customHardcoverToken, setCustomHardcoverToken] = useState<string | null>(null);
  const inputHardcoverToken = customHardcoverToken !== null ? customHardcoverToken : (hardcoverApiToken || '');
  const [showHardcoverToken, setShowHardcoverToken] = useState(false);
  const [isTestingHardcover, setIsTestingHardcover] = useState(false);
  const [hardcoverTestResult, setHardcoverTestResult] = useState<{ valid: boolean; message: string } | null>(null);
  const [hardcoverQuota, setHardcoverQuota] = useState<HardcoverQuotaInfo | null>(null);

  const [customMetronToken, setCustomMetronToken] = useState<string | null>(null);
  const inputMetronToken = customMetronToken !== null ? customMetronToken : (metronApiToken || '');
  const [showMetronToken, setShowMetronToken] = useState(false);
  const [isTestingMetron, setIsTestingMetron] = useState(false);
  const [metronTestResult, setMetronTestResult] = useState<{ valid: boolean; message: string } | null>(null);
  const [metronRateLimit, setMetronRateLimit] = useState<MetronRateLimitInfo | null>(null);

  const [isTestingMangaUpdates, setIsTestingMangaUpdates] = useState(false);
  const [mangaUpdatesTestResult, setMangaUpdatesTestResult] = useState<{ valid: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!expandedSections.api) return;
    let mounted = true;
    void Promise.all([
      MetronService.getSavedRateLimit(),
      HardcoverService.getDailyUsage(),
    ]).then(([rl, hcQuota]) => {
      if (!mounted) return;
      if (rl) setMetronRateLimit(rl);
      setHardcoverQuota(hcQuota);
    });
    return () => {
      mounted = false;
    };
  }, [expandedSections.api]);

  // Storage Metrics & Backup State
  const [storageMetrics, setStorageMetrics] = useState<StorageMetrics | null>(null);
  const [autoBackupInfo, setAutoBackupInfo] = useState<AutoBackupInfo | null>(null);
  const [isLoadingStorageMetrics, setIsLoadingStorageMetrics] = useState(false);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isRestoringAutoBackup, setIsRestoringAutoBackup] = useState(false);
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [showLicenseModal, setShowLicenseModal] = useState(false);
  const [showCcLicenseModal, setShowCcLicenseModal] = useState(false);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [showColorWheelModal, setShowColorWheelModal] = useState(false);
  const [showBirthdateModal, setShowBirthdateModal] = useState(false);

  // Preview mode toggle within live preview card (allows previewing opposite mode)
  const [previewOppositeMode, setPreviewOppositeMode] = useState(false);

  const handleSaveKey = async () => {
    if (!inputKey.trim()) {
      Alert.alert('Empty Key', 'Please enter a valid TMDB API key or Access Token.');
      return;
    }

    setIsTesting(true);
    setTestResult(null);

    const result = await TMDBService.testApiKey(inputKey.trim());
    setIsTesting(false);
    setTestResult(result);

    if (result.valid) {
      await setApiKey(inputKey.trim());
      Alert.alert('Success', 'TMDB API Key verified and saved successfully!');
    } else {
      Alert.alert('Verification Failed', result.message);
    }
  };

  const handleRemoveKey = () => {
    Alert.alert(
      'Remove API Key',
      'Are you sure you want to remove your TMDB API Key? Searching and posters will be disabled until a new key is added.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            await removeApiKey();
            setCustomKey('');
            setTestResult(null);
          },
        },
      ]
    );
  };

  const handleSaveMetronToken = async () => {
    if (!inputMetronToken.trim()) {
      Alert.alert('Empty Token', 'Please enter your Metron API token.');
      return;
    }

    setIsTestingMetron(true);
    setMetronTestResult(null);

    const result = await MetronService.testApiToken(inputMetronToken.trim());
    setIsTestingMetron(false);
    setMetronTestResult({ valid: result.valid, message: result.message });
    if (result.rateLimit) {
      setMetronRateLimit(result.rateLimit);
    }

    if (result.valid) {
      await setMetronApiToken(inputMetronToken.trim());
      triggerHaptic('success');
      Alert.alert('Success', 'Metron API token verified and saved.');
    } else {
      triggerHaptic('warning');
      Alert.alert('Verification Failed', result.message);
    }
  };

  const handleRemoveMetronToken = () => {
    Alert.alert(
      'Remove Metron Token',
      'Remove your saved Metron API token from this device?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            await removeMetronApiToken();
            setCustomMetronToken('');
            setMetronTestResult(null);
          },
        },
      ]
    );
  };

  const handleSaveHardcoverToken = async () => {
    if (!inputHardcoverToken.trim()) {
      Alert.alert('Empty Token', 'Please enter your Hardcover API token.');
      return;
    }

    setIsTestingHardcover(true);
    setHardcoverTestResult(null);

    const result = await HardcoverService.testApiToken(inputHardcoverToken.trim());
    setIsTestingHardcover(false);
    setHardcoverTestResult({ valid: result.valid, message: result.message });
    if (result.quota) {
      setHardcoverQuota(result.quota);
    }

    if (result.valid) {
      await setHardcoverApiToken(inputHardcoverToken.trim());
      triggerHaptic('success');
      Alert.alert('Success', 'Hardcover API token verified and saved.');
    } else {
      triggerHaptic('warning');
      Alert.alert('Verification Failed', result.message);
    }
  };

  const handleRemoveHardcoverToken = () => {
    Alert.alert(
      'Remove Hardcover Token',
      'Remove your saved Hardcover API token from this device?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            await removeHardcoverApiToken();
            setCustomHardcoverToken('');
            setHardcoverTestResult(null);
          },
        },
      ]
    );
  };

  const handleTestMangaUpdatesConnection = async () => {
    setIsTestingMangaUpdates(true);
    setMangaUpdatesTestResult(null);

    const result = await MangaUpdatesService.testConnection();
    setIsTestingMangaUpdates(false);
    setMangaUpdatesTestResult({ valid: result.valid, message: result.message });

    if (result.valid) {
      triggerHaptic('success');
    } else {
      triggerHaptic('warning');
    }
  };

  const handleClearAllData = () => {
    Alert.alert(
      'Clear All Media',
      `Are you sure you want to delete all ${trackedItems.length} items from your list? This action cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: async () => {
            await clearData();
            void loadStorageMetrics();
            Alert.alert('Cleared', 'All tracked media has been removed.');
          },
        },
      ]
    );
  };

  const loadStorageMetrics = useCallback(async () => {
    setIsLoadingStorageMetrics(true);
    try {
      const [metrics, backupInfo] = await Promise.all([
        getStorageMetrics(trackedItems.length),
        StorageService.getAutoBackupInfo(),
      ]);
      setStorageMetrics(metrics);
      setAutoBackupInfo(backupInfo);
    } catch (err) {
      console.warn('Failed to calculate storage metrics', err);
    } finally {
      setIsLoadingStorageMetrics(false);
    }
  }, [trackedItems.length]);

  useEffect(() => {
    void loadStorageMetrics();
  }, [loadStorageMetrics]);

  const handleClearImageCache = () => {
    Alert.alert(
      'Clear Image Cache',
      'This will remove all downloaded poster, backdrop, and actor images from device storage. Images will reload automatically when viewing items.\n\nYour tracked movies, TV shows, and watch progress will NOT be affected.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Cache',
          style: 'destructive',
          onPress: async () => {
            setIsClearingCache(true);
            try {
              const res = await clearImageCache();
              setMetronRateLimit(null);
              setHardcoverQuota(null);
              await loadStorageMetrics();
              if (res.success) {
                Alert.alert(
                  'Cache Cleared',
                  `Successfully freed ${formatBytes(res.freedBytes)} of internal storage!`
                );
              } else {
                Alert.alert('Notice', 'Image cache was cleared.');
              }
            } catch {
              Alert.alert('Error', 'Failed to clear cache.');
            } finally {
              setIsClearingCache(false);
            }
          },
        },
      ]
    );
  };

  const handleExportBackup = () => {
    if (trackedItems.length === 0) {
      Alert.alert('No Items to Export', 'You do not have any tracked media in your library yet.');
      return;
    }

    const executeExport = async (mode: 'files' | 'share') => {
      setIsExporting(true);
      try {
        const res = await exportWatchlistBackup(
          trackedItems,
          {
            showSeasonEpisodeImages,
            showActorImages,
            showAllCast,
            showSeasonSpecials,
            showTrailers,
            sizingConfig,
          },
          mode,
          deletedItems
        );

        if (res.canceled) {
          return;
        }

        if (res.success) {
          void AchievementsEngine.recordExtraStat('backupCount');
          if (mode === 'files') {
            Alert.alert('Backup Saved', res.message || 'Backup file saved to your device storage.');
          }
        } else if (res.message) {
          Alert.alert('Export Notice', res.message);
        }
      } catch {
        Alert.alert('Export Failed', 'An error occurred while creating the backup.');
      } finally {
        setIsExporting(false);
      }
    };

    Alert.alert(
      'Save Watchlist Backup',
      'Save the backup JSON file directly to a folder in your device Files app, or share it via another app:',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Share File...',
          onPress: () => void executeExport('share'),
        },
        {
          text: 'Save to Files',
          onPress: () => void executeExport('files'),
        },
      ]
    );
  };

  const handleImportBackup = async () => {
    setShowRestoreModal(false);
    setIsImporting(true);
    try {
      const res = await pickAndParseBackupFile();
      if (res.canceled) {
        return;
      }

      if (!res.success || !res.items) {
        Alert.alert('Import Failed', res.error || 'Could not parse backup file.');
        return;
      }

      const backupCount = res.items.length;
      Alert.alert(
        'Restore Watchlist Backup',
        `Found ${backupCount} media ${backupCount === 1 ? 'item' : 'items'} in the backup file.\n\nHow would you like to restore?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Merge with Library',
            onPress: async () => {
              const count = await importTrackedItems(res.items!, 'merge', res.deletedItems);
              await loadStorageMetrics();
              Alert.alert('Restore Complete', `Your library now contains ${count} items.`);
            },
          },
          {
            text: 'Replace Library',
            style: 'destructive',
            onPress: () => {
              Alert.alert(
                'Confirm Overwrite',
                `This will overwrite all ${trackedItems.length} current items with the ${backupCount} items from the backup file.\n\nAre you sure?`,
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Replace All',
                    style: 'destructive',
                    onPress: async () => {
                      const count = await importTrackedItems(res.items!, 'replace', res.deletedItems);
                      await loadStorageMetrics();
                      Alert.alert('Library Replaced', `Successfully restored ${count} items.`);
                    },
                  },
                ]
              );
            },
          },
        ]
      );
    } catch {
      Alert.alert('Import Failed', 'Failed to import backup file.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleRestoreAutoBackupSnapshot = async (source: 'latest' | 'prev') => {
    setShowRestoreModal(false);
    setIsRestoringAutoBackup(true);
    try {
      const count = await restoreFromAutoBackup(source);
      await loadStorageMetrics();
      if (count > 0) {
        Alert.alert('Restore Complete', `Successfully restored ${count} items from the local auto-backup.`);
      } else {
        Alert.alert('Restore Notice', 'Could not restore items from the selected snapshot.');
      }
    } catch {
      Alert.alert('Restore Failed', 'An error occurred while restoring the automatic backup.');
    } finally {
      setIsRestoringAutoBackup(false);
    }
  };

  const handleStepSizing = (
    key:
      | 'textSize'
      | 'headerSize'
      | 'castSize'
      | 'tagSize'
      | 'rowDensity'
      | 'seasonEpisodeSize'
      | 'posterSize'
      | 'posterGridSize'
      | 'cardSize'
      | 'buttonSize'
      | 'providerSize'
      | 'ratingSize'
      | 'statsCardSize'
      | 'achievementSize'
      | 'tabBarSize'
      | 'modalPaddingSize',
    delta: number
  ) => {
    const currentVal = sizingConfig[key] || 'medium';
    const currentIndex = SCALES.indexOf(currentVal);
    const nextIndex = Math.max(0, Math.min(SCALES.length - 1, currentIndex + delta));
    void setSizingConfig({
      ...sizingConfig,
      [key]: SCALES[nextIndex],
      preset: 'default',
    });
  };

  const handleApplyPreset = (densityPreset: DensityPreset) => {
    void setSizingConfig(SIZING_PRESETS[densityPreset]);
  };

  const renderSliderControlRow = (
    key:
      | 'textSize'
      | 'headerSize'
      | 'castSize'
      | 'tagSize'
      | 'rowDensity'
      | 'seasonEpisodeSize'
      | 'posterSize'
      | 'posterGridSize'
      | 'cardSize'
      | 'buttonSize'
      | 'providerSize'
      | 'ratingSize'
      | 'statsCardSize'
      | 'achievementSize'
      | 'tabBarSize'
      | 'modalPaddingSize',
    title: string,
    description: string,
    valueText: string
  ) => {
    const currentVal = (sizingConfig[key] || 'medium') as ElementScale;
    const isMin = currentVal === 'small';
    const isMax = currentVal === 'xlarge';

    return (
      <View key={key} style={styles.sliderControlRow}>
        <View style={styles.sliderInfo}>
          <Text style={[styles.sliderTitle, dynTypography.sliderTitle, { color: colors.text }]}>{title}</Text>
          <Text style={[styles.sliderDesc, { color: colors.textSecondary, fontSize: Math.round(11 * textScale), lineHeight: Math.round(15 * textScale) }]}>
            {description}
          </Text>
          <Text style={[styles.sliderValueText, dynTypography.sliderValueText, { color: colors.primary }]}>
            {valueText}
          </Text>
        </View>
        <View style={[styles.stepperBox, dynTypography.stepperBox, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
          <Pressable
            style={[styles.stepBtn, dynTypography.stepBtn, isMin && styles.stepBtnDisabled]}
            onPress={() => handleStepSizing(key, -1)}
            disabled={isMin}>
            <Ionicons name="remove" size={Math.max(13, Math.round(16 * buttonScale))} color={colors.text} />
          </Pressable>
          <View style={styles.stepLevelPipContainer}>
            {SCALES.map((scale, i) => (
              <View
                key={scale}
                style={[
                  styles.stepPip,
                  { backgroundColor: colors.cardBorder },
                  SCALES.indexOf(currentVal) >= i && [styles.stepPipActive, { backgroundColor: colors.primary }],
                ]}
              />
            ))}
          </View>
          <Pressable
            style={[styles.stepBtn, dynTypography.stepBtn, isMax && styles.stepBtnDisabled]}
            onPress={() => handleStepSizing(key, 1)}
            disabled={isMax}>
            <Ionicons name="add" size={Math.max(13, Math.round(16 * buttonScale))} color={colors.text} />
          </Pressable>
        </View>
      </View>
    );
  };

  // Preview sizing values
  const previewTextSize =
    sizingConfig.textSize === 'small'
      ? 11
      : sizingConfig.textSize === 'large'
      ? 14
      : sizingConfig.textSize === 'xlarge'
      ? 16
      : 12.5;

  const previewAvatarSize =
    sizingConfig.castSize === 'small'
      ? 36
      : sizingConfig.castSize === 'large'
      ? 54
      : sizingConfig.castSize === 'xlarge'
      ? 64
      : 44;

  const previewTagFontSize =
    sizingConfig.tagSize === 'small'
      ? 10
      : sizingConfig.tagSize === 'large'
      ? 12.5
      : sizingConfig.tagSize === 'xlarge'
      ? 14
      : 11;

  const previewTagPadV =
    sizingConfig.tagSize === 'small'
      ? 2
      : sizingConfig.tagSize === 'large'
      ? 5
      : sizingConfig.tagSize === 'xlarge'
      ? 7
      : 3;

  const previewTagPadH =
    sizingConfig.tagSize === 'small'
      ? 6
      : sizingConfig.tagSize === 'large'
      ? 10
      : sizingConfig.tagSize === 'xlarge'
      ? 12
      : 8;

  const previewRowPadV =
    sizingConfig.rowDensity === 'small'
      ? 6
      : sizingConfig.rowDensity === 'large'
      ? 12
      : sizingConfig.rowDensity === 'xlarge'
      ? 15
      : 8;

  const previewSeasonHeaderSize =
    sizingConfig.seasonEpisodeSize === 'small'
      ? 13
      : sizingConfig.seasonEpisodeSize === 'large'
      ? 17
      : sizingConfig.seasonEpisodeSize === 'xlarge'
      ? 19
      : 15;

  const previewEpisodeTitleSize =
    sizingConfig.seasonEpisodeSize === 'small'
      ? 12
      : sizingConfig.seasonEpisodeSize === 'large'
      ? 15.5
      : sizingConfig.seasonEpisodeSize === 'xlarge'
      ? 17.5
      : 14;

  const previewEpisodeStillWidth =
    sizingConfig.seasonEpisodeSize === 'small'
      ? 56
      : sizingConfig.seasonEpisodeSize === 'large'
      ? 84
      : sizingConfig.seasonEpisodeSize === 'xlarge'
      ? 104
      : 70;

  const previewEpisodeStillHeight = Math.round(previewEpisodeStillWidth * (9 / 16));

  const previewCheckboxSize =
    sizingConfig.seasonEpisodeSize === 'small'
      ? 18
      : sizingConfig.seasonEpisodeSize === 'large'
      ? 26
      : sizingConfig.seasonEpisodeSize === 'xlarge'
      ? 30
      : 22;

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.contentContainer}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={false}>
      {/* Top Overview Bar */}
      <View style={styles.topActionsRow}>
        <Text style={[styles.settingsOverviewText, dynTypography.settingsOverviewText, { color: colors.textSecondary }]}>
          App Preferences
        </Text>
        <Pressable
          style={[styles.toggleAllBtn, dynTypography.toggleAllBtn, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
          onPress={toggleAllSections}>
          <Ionicons
            name={allExpanded ? 'contract-outline' : 'expand-outline'}
            size={Math.round(14 * buttonScale)}
            color={colors.primary}
          />
          <Text style={[styles.toggleAllBtnText, dynTypography.toggleAllBtnText, { color: colors.primary }]}>
            {allExpanded ? 'Collapse All' : 'Expand All'}
          </Text>
        </Pressable>
      </View>

      {/* ============================================================== */}
      {/* 1. APPEARANCE SECTION */}
      {/* ============================================================== */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Pressable
          style={styles.accordionHeader}
          onPress={() => toggleSection('appearance')}>
          <View style={styles.accordionLeft}>
            <Ionicons name="color-palette-outline" size={Math.round(20 * headerScale)} color={colors.primary} />
            <View style={styles.accordionTextGroup}>
              <Text style={[styles.cardTitle, dynTypography.cardTitle, { color: colors.text }]}>Appearance</Text>
              <Text style={[styles.accordionSubtitle, dynTypography.accordionSubtitle, { color: colors.textSecondary }]}>
                {mode === 'dark' ? 'Dark' : 'Light'} • {getThemePresetMeta(preset, mode).label} • Size: {(sizingConfig.preset || 'default').replace(/^./, (c) => c.toUpperCase())}
              </Text>
            </View>
          </View>
          <Ionicons
            name={expandedSections.appearance ? 'chevron-up' : 'chevron-down'}
            size={Math.round(18 * headerScale)}
            color={colors.textSecondary}
          />
        </Pressable>

        {expandedSections.appearance && (
          <View style={[styles.accordionContent, { borderTopColor: colors.cardBorder }]}>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary }]}>
              Customize theme colors, light or dark mode, element sizes, and display options.
            </Text>

        {/* Mode Selector: Dark vs Light */}
        <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>MODE</Text>
        <View style={[styles.modeSegmentContainer, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
          <Pressable
            style={[
              styles.modeSegmentBtn,
              dynTypography.modeSegmentBtn,
              mode === 'dark' && [styles.modeSegmentBtnActive, { backgroundColor: colors.primary }],
            ]}
            onPress={() => setMode('dark')}>
            <Ionicons
              name="moon"
              size={Math.round(15 * buttonScale)}
              color={mode === 'dark' ? '#ffffff' : colors.textSecondary}
            />
            <Text
              style={[
                styles.modeSegmentText,
                dynTypography.modeSegmentText,
                { color: mode === 'dark' ? '#ffffff' : colors.textSecondary },
              ]}>
              Dark Mode
            </Text>
          </Pressable>

          <Pressable
            style={[
              styles.modeSegmentBtn,
              dynTypography.modeSegmentBtn,
              mode === 'light' && [styles.modeSegmentBtnActive, { backgroundColor: colors.primary }],
            ]}
            onPress={() => setMode('light')}>
            <Ionicons
              name="sunny"
              size={Math.round(16 * buttonScale)}
              color={mode === 'light' ? '#ffffff' : colors.textSecondary}
            />
            <Text
              style={[
                styles.modeSegmentText,
                dynTypography.modeSegmentText,
                { color: mode === 'light' ? '#ffffff' : colors.textSecondary },
              ]}>
              Light Mode
            </Text>
          </Pressable>
        </View>

        {/* Curated Presets Grid */}
        <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary, marginTop: 16 }]}>
          COLOR PRESETS
        </Text>
        <View style={styles.presetsGrid}>
          {THEME_PRESET_METAS.map((p) => {
            const isSelected = preset === p.id;
            const isDynamicSupported = isDynamicThemeSupported();
            const isDynamic = p.id === 'dynamic';
            const meta = getThemePresetMeta(p.id, mode);
            const defaultAccent = mode === 'light' && p.lightAccentPreview ? p.lightAccentPreview : p.accentPreview;
            const dotAccent = p.id === 'amoled' && amoledAccent ? amoledAccent : defaultAccent;

            return (
              <Pressable
                key={p.id}
                style={[
                  styles.presetChip,
                  { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                  isSelected && { borderColor: colors.primary, backgroundColor: colors.cardSelected },
                ]}
                onPress={() => {
                  if (isDynamic && !isDynamicSupported) {
                    Alert.alert(
                      'Android 12+ Required',
                      'Dynamic wallpaper colors require Android 12 (API 31) or newer.'
                    );
                    return;
                  }
                  triggerHaptic('selection');
                  setPreset(p.id);
                }}>
                <View style={styles.presetColorPreview}>
                  <View
                    style={[
                      styles.presetBgDot,
                      { backgroundColor: isDark ? p.darkBgPreview : p.lightBgPreview },
                    ]}
                  />
                  <View
                    style={[
                      styles.presetAccentDot,
                      { backgroundColor: dotAccent },
                    ]}
                  />
                </View>

                <View style={styles.presetChipContent}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text
                      style={[
                        styles.presetChipLabel,
                        { color: isSelected ? colors.primary : colors.text },
                      ]}>
                      {meta.label}
                    </Text>
                    {isDynamic && (
                      <View
                        style={{
                          backgroundColor: isDynamicSupported ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                          paddingHorizontal: 6,
                          paddingVertical: 1,
                          borderRadius: 6,
                        }}>
                        <Text
                          style={{
                            fontSize: 9.5,
                            fontWeight: '700',
                            color: isDynamicSupported ? '#22c55e' : '#ef4444',
                          }}>
                          {isDynamicSupported ? 'Monet' : '12+ Only'}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text style={[styles.presetChipDesc, { color: colors.textMuted }]}>
                    {meta.description}
                  </Text>
                </View>

                {isSelected && (
                  <Ionicons name="checkmark-circle" size={18} color={colors.primary} />
                )}
              </Pressable>
            );
          })}
        </View>

        {/* Quick Accent Color Palette */}
        <Text style={[styles.subControlLabel, { color: colors.textSecondary, marginTop: 16 }]}>
          QUICK ACCENT COLORS
        </Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.accentPaletteScroll}>
          {QUICK_ACCENTS.map((item) => {
            const isChosen =
              typeof colors.primary === 'string' && colors.primary.toLowerCase() === item.hex.toLowerCase();

            return (
              <Pressable
                key={item.hex}
                style={[
                  styles.paletteCircle,
                  { backgroundColor: item.hex },
                  isChosen && styles.paletteCircleChosen,
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  void setCustomAccent(item.hex);
                }}>
                {isChosen && (
                  <Ionicons
                    name="checkmark"
                    size={16}
                    color={isLightColor(item.hex) ? '#0f172a' : '#ffffff'}
                  />
                )}
              </Pressable>
            );
          })}

          {(() => {
            const activeCustomAccent = preset === 'amoled' ? amoledAccent : accentOverride;
            const matchesQuickSwatch = Boolean(
              activeCustomAccent &&
                QUICK_ACCENTS.some((q) => q.hex.toLowerCase() === activeCustomAccent.toLowerCase())
            );
            const isCustomWheelColor = Boolean(activeCustomAccent && !matchesQuickSwatch);
            return (
              <Pressable
                style={[
                  styles.paletteCircle,
                  isCustomWheelColor && {
                    borderWidth: 2.5,
                    borderColor: typeof colors.primary === 'string' ? colors.primary : '#ffffff',
                  },
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  setShowColorWheelModal(true);
                }}>
                <ColorWheelIcon size={36} />
              </Pressable>
            );
          })()}
        </ScrollView>

        {/* Theme Live Preview Card */}
        <View
          style={[
            styles.themeLivePreviewBox,
            {
              backgroundColor: previewOppositeMode ? (isDark ? '#f8fafc' : '#0d1017') : colors.cardSelected,
              borderColor: colors.cardBorder,
            },
          ]}>
          <View style={styles.previewHeaderRow}>
            <Text style={[styles.previewBoxTitle, { color: colors.primary }]}>
              THEME LIVE PREVIEW {previewOppositeMode ? (isDark ? '(LIGHT PREVIEW)' : '(DARK PREVIEW)') : `(${mode.toUpperCase()})`}
            </Text>
            <Pressable
              style={[styles.previewToggleModeBtn, { borderColor: colors.cardBorder }]}
              onPress={() => setPreviewOppositeMode(!previewOppositeMode)}>
              <Ionicons
                name={previewOppositeMode ? 'eye' : 'eye-outline'}
                size={13}
                color={colors.textSecondary}
              />
              <Text style={[styles.previewToggleModeText, { color: colors.textSecondary }]}>
                {previewOppositeMode ? 'Show Current' : `Preview ${isDark ? 'Light' : 'Dark'}`}
              </Text>
            </Pressable>
          </View>

          {/* Sample Interactive Component Preview */}
          <View style={styles.previewComponentsColumn}>
            {/* Sample Watchlist Card */}
            <View
              style={[
                styles.sampleMediaCardPreview,
                {
                  backgroundColor: previewOppositeMode ? (isDark ? '#ffffff' : '#161b26') : colors.card,
                  borderColor: colors.cardBorder,
                },
              ]}>
              <View style={[styles.samplePosterThumb, { backgroundColor: colors.inputBg }]}>
                <Ionicons name="film" size={16} color={colors.primary} />
              </View>
              <View style={styles.sampleMediaInfo}>
                <Text
                  style={[
                    styles.sampleMediaTitle,
                    { color: previewOppositeMode ? (isDark ? '#0f172a' : '#f8fafc') : colors.text },
                  ]}
                  numberOfLines={1}>
                  Sample Media Title (Preview)
                </Text>
                <View style={styles.sampleBadgesRow}>
                  <View style={[styles.sampleStatusPill, { backgroundColor: colors.primaryBg }]}>
                    <Text style={[styles.sampleStatusPillText, { color: colors.primary }]}>
                      Watching • 8/24
                    </Text>
                  </View>
                  <View style={styles.sampleRatingTag}>
                    <Ionicons name="star" size={11} color="#f59e0b" />
                    <Text style={[styles.sampleRatingText, { color: colors.textSecondary }]}>8.4</Text>
                  </View>
                </View>
              </View>
            </View>

            <View style={styles.sampleButtonsRow}>
              <View style={[styles.samplePrimaryBtn, { backgroundColor: colors.primary }]}>
                <Ionicons name="checkmark" size={14} color="#ffffff" />
                <Text style={styles.samplePrimaryBtnText}>Save to List</Text>
              </View>
              <View style={[styles.sampleSecondaryBtn, { borderColor: colors.cardBorder, backgroundColor: colors.inputBg }]}>
                <Text style={[styles.sampleSecondaryBtnText, { color: colors.textSecondary }]}>Cancel</Text>
              </View>
            </View>
          </View>
        </View>

        <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 18 }]} />

        {/* Element Sizes & Density */}
        <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>SIZE PRESETS</Text>
        <View style={styles.presetButtonsRow}>
          {(['compact', 'default', 'large'] as DensityPreset[]).map((p) => {
            const isSelected = sizingConfig.preset === p;
            return (
              <Pressable
                key={p}
                style={[
                  styles.presetBtn,
                  dynTypography.presetBtn,
                  { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                  isSelected && { backgroundColor: colors.primary, borderColor: colors.primary },
                ]}
                onPress={() => handleApplyPreset(p)}>
                <Text
                  style={[
                    styles.presetBtnText,
                    dynTypography.presetBtnText,
                    { color: isSelected ? '#ffffff' : colors.textSecondary },
                    isSelected && styles.presetBtnTextActive,
                  ]}>
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder }]} />

        <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>ELEMENT SIZES</Text>
        {renderSliderControlRow(
          'textSize',
          'Body Text & Synopsis',
          'Descriptions, reviews, notes, and general reading text',
          SCALE_LABELS[sizingConfig.textSize]
        )}
        {renderSliderControlRow(
          'headerSize',
          'Headers & Titles',
          'Page titles, section headings, and media titles',
          SCALE_LABELS[sizingConfig.headerSize || 'medium']
        )}
        {renderSliderControlRow(
          'cardSize',
          'Media Cards',
          'Spacing and inner padding on list and search cards',
          SCALE_LABELS[sizingConfig.cardSize || 'medium']
        )}
        {renderSliderControlRow(
          'posterSize',
          'List & Detail Posters',
          'Poster artwork size on cards and detail pages',
          SCALE_LABELS[sizingConfig.posterSize || 'medium']
        )}
        {renderSliderControlRow(
          'posterGridSize',
          'Watchlist Grid Columns',
          'Adjusts poster size and column count in grid view',
          SCALE_LABELS[sizingConfig.posterGridSize || sizingConfig.posterSize || 'medium']
        )}
        {renderSliderControlRow(
          'castSize',
          'Cast Photos',
          'Actor portrait size and spacing in cast lists',
          SCALE_LABELS[sizingConfig.castSize]
        )}
        {renderSliderControlRow(
          'tagSize',
          'Tags & Status Badges',
          'Genre pills, status labels, and release countdown chips',
          SCALE_LABELS[sizingConfig.tagSize]
        )}
        {renderSliderControlRow(
          'ratingSize',
          'Rating Stars & Scores',
          'Score badges on cards, grid posters, and episode rows',
          SCALE_LABELS[sizingConfig.ratingSize || 'medium']
        )}
        {renderSliderControlRow(
          'providerSize',
          'Streaming Logos',
          'Service icons on detail screens and settings',
          SCALE_LABELS[sizingConfig.providerSize || 'medium']
        )}
        {renderSliderControlRow(
          'seasonEpisodeSize',
          'Season & Episode Lists',
          'Season titles, episode rows, thumbnails, and checkboxes',
          SCALE_LABELS[sizingConfig.seasonEpisodeSize || 'medium']
        )}
        {renderSliderControlRow(
          'rowDensity',
          'Episode Row Spacing',
          'Vertical breathing room between episode rows',
          ROW_SCALE_LABELS[sizingConfig.rowDensity]
        )}
        {renderSliderControlRow(
          'buttonSize',
          'Buttons & Controls',
          'Height and padding of action buttons and steppers',
          SCALE_LABELS[sizingConfig.buttonSize || 'medium']
        )}
        {renderSliderControlRow(
          'statsCardSize',
          'Stats & Insight Cards',
          'Card padding and numbers on the Stats tab',
          SCALE_LABELS[sizingConfig.statsCardSize || 'medium']
        )}
        {renderSliderControlRow(
          'achievementSize',
          'Achievements & Badges',
          'Trophy badge size, card padding, and progress bars',
          SCALE_LABELS[sizingConfig.achievementSize || 'medium']
        )}
        {renderSliderControlRow(
          'tabBarSize',
          'Bottom Navigation Bar',
          'Height, icon size, and labels on the bottom tab bar',
          SCALE_LABELS[sizingConfig.tabBarSize || 'medium']
        )}
        {renderSliderControlRow(
          'modalPaddingSize',
          'Pop-up Sheet Spacing',
          'Inner margins inside detail sheets and sync pop-ups',
          SCALE_LABELS[sizingConfig.modalPaddingSize || 'medium']
        )}

        {/* Live Interactive Sizing Preview Box */}
        <View style={[styles.previewBox, { backgroundColor: colors.cardSelected, borderColor: colors.cardBorder }]}>
          <Text style={[styles.previewBoxTitle, { color: colors.primary, fontSize: Math.round(11 * headerScale) }]}>SIZING LIVE PREVIEW</Text>

          {/* Sample Tag Pill */}
          <View style={styles.previewTagRow}>
            <View
              style={[
                styles.sampleTag,
                {
                  paddingVertical: previewTagPadV,
                  paddingHorizontal: previewTagPadH,
                  backgroundColor: colors.inputBg,
                  borderColor: colors.cardBorder,
                },
              ]}>
              <Text style={[styles.sampleTagText, { fontSize: previewTagFontSize, color: colors.text }]}>
                Sci-Fi & Fantasy
              </Text>
              <Ionicons name="search" size={9} color={colors.textSecondary} />
            </View>
          </View>

          {/* Sample Synopsis */}
          <Text style={[styles.sampleSynopsis, { fontSize: previewTextSize, color: colors.textSecondary }]}>
            Sample synopsis text scaling dynamically with your chosen settings.
          </Text>

          {/* Sample Cast Avatar */}
          <View style={styles.sampleCastCard}>
            <View
              style={[
                styles.sampleCastAvatar,
                {
                  width: previewAvatarSize,
                  height: previewAvatarSize,
                  borderRadius: previewAvatarSize / 2,
                  backgroundColor: colors.inputBg,
                },
              ]}>
              <Ionicons
                name="person"
                size={Math.max(14, previewAvatarSize * 0.4)}
                color={colors.textMuted}
              />
            </View>
            <Text style={[styles.sampleCastName, { color: colors.text }]}>Sample Actor</Text>
          </View>

          {/* Sample Season Header Preview */}
          <View style={[styles.sampleSeasonHeader, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Ionicons name="layers-outline" size={16} color={colors.primary} />
            <Text style={[styles.sampleSeasonHeaderText, { fontSize: previewSeasonHeaderSize, color: colors.text }]}>
              Season 1 (Preview)
            </Text>
            <Text style={[styles.sampleSeasonMeta, { color: colors.textSecondary }]}>1 / 8 watched</Text>
          </View>

          {/* Sample Episode Row Preview */}
          <View
            style={[
              styles.sampleEpisodeRow,
              { paddingVertical: previewRowPadV, borderColor: colors.cardBorder },
            ]}>
            <View
              style={[
                styles.sampleCheckbox,
                {
                  width: previewCheckboxSize,
                  height: previewCheckboxSize,
                  borderRadius: Math.round(previewCheckboxSize / 4),
                  backgroundColor: colors.success,
                  borderColor: colors.success,
                },
              ]}>
              <Ionicons name="checkmark" size={Math.max(10, previewCheckboxSize - 10)} color="#ffffff" />
            </View>
            {showSeasonEpisodeImages && (
              <View
                style={[
                  styles.sampleStillThumb,
                  {
                    width: previewEpisodeStillWidth,
                    height: previewEpisodeStillHeight,
                    backgroundColor: colors.inputBg,
                  },
                ]}>
                <Ionicons name="image-outline" size={14} color={colors.textMuted} />
              </View>
            )}
            <Text
              style={[
                styles.sampleEpisodeText,
                { fontSize: previewEpisodeTitleSize, color: colors.text },
              ]}
              numberOfLines={1}>
              1. Pilot Episode
            </Text>
            <View style={[styles.sampleBadge, { backgroundColor: colors.primaryBg }]}>
              <Text style={[styles.sampleBadgeText, { color: colors.primary }]}>Watched</Text>
            </View>
          </View>
        </View>

        {/* Display Options */}
        <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder }]} />
        <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>DISPLAY OPTIONS</Text>

        <View style={styles.toggleRow}>
          <View style={styles.toggleTextContainer}>
            <Text style={[styles.toggleLabel, { color: colors.text }]}>Episode Thumbnails</Text>
            <Text style={[styles.toggleDescription, { color: colors.textSecondary }]}>
              Show preview images for episodes and seasons.
            </Text>
          </View>
          <Switch
            value={showSeasonEpisodeImages}
            onValueChange={(val) => {
              void setShowSeasonEpisodeImages(val);
            }}
            trackColor={{ false: '#334155', true: colors.primary }}
            thumbColor="#ffffff"
          />
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.toggleTextContainer}>
            <Text style={[styles.toggleLabel, { color: colors.text }]}>Cast Photos</Text>
            <Text style={[styles.toggleDescription, { color: colors.textSecondary }]}>
              Show actor photos in the cast row and detail sheets.
            </Text>
          </View>
          <Switch
            value={showActorImages}
            onValueChange={(val) => {
              void setShowActorImages(val);
            }}
            trackColor={{ false: '#334155', true: colors.primary }}
            thumbColor="#ffffff"
          />
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.toggleTextContainer}>
            <Text style={[styles.toggleLabel, { color: colors.text }]}>Full Cast List</Text>
            <Text style={[styles.toggleDescription, { color: colors.textSecondary }]}>
              Show all listed actors instead of only the top 10.
            </Text>
          </View>
          <Switch
            value={showAllCast}
            onValueChange={(val) => {
              void setShowAllCast(val);
            }}
            trackColor={{ false: '#334155', true: colors.primary }}
            thumbColor="#ffffff"
          />
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.toggleTextContainer}>
            <Text style={[styles.toggleLabel, { color: colors.text }]}>Season Specials (Season 0)</Text>
            <Text style={[styles.toggleDescription, { color: colors.textSecondary }]}>
              Include bonus episodes in season lists. Excluded from regular totals.
            </Text>
          </View>
          <Switch
            value={showSeasonSpecials}
            onValueChange={(val) => {
              void setShowSeasonSpecials(val);
            }}
            trackColor={{ false: '#334155', true: colors.primary }}
            thumbColor="#ffffff"
          />
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.toggleTextContainer}>
            <Text style={[styles.toggleLabel, { color: colors.text }]}>Official Trailers (YouTube)</Text>
            <Text style={[styles.toggleDescription, { color: colors.textSecondary }]}>
              Show official trailer links on detail pages. Off by default to avoid spoilers.
            </Text>
          </View>
          <Switch
            value={showTrailers}
            onValueChange={(val) => {
              triggerHaptic('selection');
              void setShowTrailers(val);
            }}
            trackColor={{ false: '#334155', true: colors.primary }}
            thumbColor="#ffffff"
          />
        </View>
          </View>
        )}
      </View>

      {/* ============================================================== */}
      {/* 2. VIBRATIONS SECTION */}
      {/* ============================================================== */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Pressable
          style={styles.accordionHeader}
          onPress={() => toggleSection('vibrations')}>
          <View style={styles.accordionLeft}>
            <MaterialCommunityIcons name="vibrate" size={Math.round(20 * headerScale)} color={colors.primary} />
            <View style={styles.accordionTextGroup}>
              <Text style={[styles.cardTitle, dynTypography.cardTitle, { color: colors.text }]}>Vibrations</Text>
              <Text style={[styles.accordionSubtitle, dynTypography.accordionSubtitle, { color: colors.textSecondary }]}>
                {hapticIntensity === 'off'
                  ? 'Off'
                  : hapticIntensity.charAt(0).toUpperCase() + hapticIntensity.slice(1)}
              </Text>
            </View>
          </View>
          <Ionicons
            name={expandedSections.vibrations ? 'chevron-up' : 'chevron-down'}
            size={Math.round(18 * headerScale)}
            color={colors.textSecondary}
          />
        </Pressable>

        {expandedSections.vibrations && (
          <View style={[styles.accordionContent, { borderTopColor: colors.cardBorder }]}>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary }]}>
              Choose how strong vibrations feel when tapping buttons, checkmarks, or steppers.
            </Text>

            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>VIBRATION STRENGTH</Text>
            <View style={[styles.modeSegmentContainer, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              {(
                [
                  { id: 'off', label: 'Off', dots: 0 },
                  { id: 'light', label: 'Light', dots: 1 },
                  { id: 'medium', label: 'Medium', dots: 2 },
                  { id: 'heavy', label: 'Heavy', dots: 3 },
                ] as const
              ).map((opt) => {
                const isSelected = hapticIntensity === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    style={[
                      styles.modeSegmentBtn,
                      dynTypography.modeSegmentBtn,
                      isSelected && [styles.modeSegmentBtnActive, { backgroundColor: colors.primary }],
                    ]}
                    onPress={() => {
                      void setHapticIntensity(opt.id);
                    }}>
                    {opt.dots === 0 ? (
                      <Ionicons
                        name="close-circle-outline"
                        size={Math.round(14 * buttonScale)}
                        color={isSelected ? '#ffffff' : colors.textSecondary}
                      />
                    ) : (
                      <View style={styles.hapticDotsRow}>
                        {Array.from({ length: opt.dots }).map((_, i) => (
                          <View
                            key={i}
                            style={[
                              styles.hapticDot,
                              { backgroundColor: isSelected ? '#ffffff' : colors.textSecondary },
                            ]}
                          />
                        ))}
                      </View>
                    )}
                    <Text
                      style={[
                        styles.modeSegmentText,
                        dynTypography.modeSegmentText,
                        { color: isSelected ? '#ffffff' : colors.textSecondary },
                      ]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.hapticHintRow, { backgroundColor: colors.cardSelected, borderColor: colors.cardBorder }]}>
              <Ionicons name="information-circle-outline" size={Math.round(16 * textScale)} color={colors.primary} />
              <Text style={[styles.hapticHintText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                {hapticIntensity === 'off'
                  ? 'All vibrations are turned off.'
                  : hapticIntensity === 'light'
                  ? 'Gentle taps on buttons and toggles.'
                  : hapticIntensity === 'medium'
                  ? 'Balanced vibration for everyday taps (Default).'
                  : 'Stronger vibration for key actions.'}
              </Text>
            </View>
          </View>
        )}
      </View>

      {/* ============================================================== */}
      {/* 3. DATE, TIME & REGION SECTION */}
      {/* ============================================================== */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Pressable
          style={styles.accordionHeader}
          onPress={() => toggleSection('regional')}>
          <View style={styles.accordionLeft}>
            <Ionicons name="globe-outline" size={Math.round(20 * headerScale)} color={colors.primary} />
            <View style={styles.accordionTextGroup}>
              <Text style={[styles.cardTitle, dynTypography.cardTitle, { color: colors.text }]}>Date, Time & Region</Text>
              <Text style={[styles.accordionSubtitle, dynTypography.accordionSubtitle, { color: colors.textSecondary }]}>
                {dateFormat} • {timeFormat === '24h' ? '24h' : '12h'} • {selectedRegion}
              </Text>
            </View>
          </View>
          <Ionicons
            name={expandedSections.regional ? 'chevron-up' : 'chevron-down'}
            size={Math.round(18 * headerScale)}
            color={colors.textSecondary}
          />
        </Pressable>

        {expandedSections.regional && (
          <View style={[styles.accordionContent, { borderTopColor: colors.cardBorder }]}>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary }]}>
              Set date and clock formats, release countdowns, movie region, and local timezone.
            </Text>

            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>DATE FORMAT</Text>

            <View style={styles.dateFormatList}>
              {DATE_FORMAT_OPTIONS.map((opt) => {
                const isSelected = dateFormat === opt.id;
                const liveSample = getTodayFormatted(opt.id);
                return (
                  <Pressable
                    key={opt.id}
                    style={[
                      styles.dateFormatOptionRow,
                      {
                        backgroundColor: isSelected ? colors.cardSelected : colors.inputBg,
                        borderColor: isSelected ? colors.primary : colors.cardBorder,
                      },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      void setDateFormat(opt.id);
                    }}>
                    <View style={styles.dateFormatTextContainer}>
                      <View style={styles.dateFormatTitleRow}>
                        <Text style={[styles.dateFormatName, { color: colors.text, fontSize: 13.5 * textScale }]}>{opt.label}</Text>
                        <View style={[styles.dateFormatBadge, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}>
                          <Text style={[styles.dateFormatBadgeText, { color: colors.primary, fontSize: 10.5 * textScale }]}>
                            {opt.description}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.dateFormatSample, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                        Today: <Text style={{ color: colors.primary, fontWeight: '700' }}>{liveSample}</Text>
                      </Text>
                    </View>

                    <View
                      style={[
                        styles.radioCircle,
                        {
                          borderColor: isSelected ? colors.primary : colors.cardBorder,
                          backgroundColor: isSelected ? colors.primary : 'transparent',
                        },
                      ]}>
                      {isSelected && <Ionicons name="checkmark" size={12} color="#ffffff" />}
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {/* Time / Clock Display Format Selector */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary, marginTop: 18 }]}>
              CLOCK FORMAT
            </Text>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary, marginBottom: 8 }]}>
              Choose 24-hour or 12-hour AM/PM time across schedules and countdowns.
            </Text>
            <View style={[styles.modeSegmentContainer, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <Pressable
                style={[
                  styles.modeSegmentBtn,
                  dynTypography.modeSegmentBtn,
                  timeFormat === '24h' && [styles.modeSegmentBtnActive, { backgroundColor: colors.primary }],
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  void setTimeFormat('24h');
                }}>
                <Text
                  style={[
                    styles.modeSegmentText,
                    dynTypography.modeSegmentText,
                    { color: timeFormat === '24h' ? '#ffffff' : colors.textSecondary },
                  ]}>
                  24-Hour (21:00)
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.modeSegmentBtn,
                  dynTypography.modeSegmentBtn,
                  timeFormat === '12h' && [styles.modeSegmentBtnActive, { backgroundColor: colors.primary }],
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  void setTimeFormat('12h');
                }}>
                <Text
                  style={[
                    styles.modeSegmentText,
                    dynTypography.modeSegmentText,
                    { color: timeFormat === '12h' ? '#ffffff' : colors.textSecondary },
                  ]}>
                  12-Hour (09:00 PM)
                </Text>
              </Pressable>
            </View>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginTop: 18, marginBottom: 4 }]} />

            {/* Upcoming Release Badges Toggle */}
            <View style={styles.toggleRow}>
              <View style={styles.toggleTextContainer}>
                <Text style={[styles.toggleLabel, { color: colors.text, fontSize: 13.5 * textScale }]}>Release Countdowns</Text>
                <Text style={[styles.toggleDescription, dynTypography.cardDescription, { color: colors.textSecondary }]}>
                  Show countdown badges like &ldquo;Today&rdquo;, &ldquo;Tomorrow&rdquo;, or &ldquo;In 4 days&rdquo; on upcoming movies and episodes.
                </Text>
              </View>
              <Switch
                value={remindersEnabled}
                onValueChange={(val) => {
                  triggerHaptic('selection');
                  void setRemindersEnabled(val);
                }}
                trackColor={{ false: colors.cardBorder, true: colors.primary }}
                thumbColor="#ffffff"
              />
            </View>

            {/* Region Mode Toggle */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary, marginTop: 16 }]}>
              MOVIE RELEASE REGION
            </Text>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary, marginBottom: 8 }]}>
              Matches cinema and digital movie release dates to your country.
            </Text>
            <View style={[styles.modeSegmentContainer, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <Pressable
                style={[
                  styles.modeSegmentBtn,
                  dynTypography.modeSegmentBtn,
                  regionMode === 'auto' && [styles.modeSegmentBtnActive, { backgroundColor: colors.primary }],
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  void setRegionMode('auto');
                }}>
                <Ionicons
                  name="locate-outline"
                  size={Math.round(15 * buttonScale)}
                  color={regionMode === 'auto' ? '#ffffff' : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.modeSegmentText,
                    dynTypography.modeSegmentText,
                    { color: regionMode === 'auto' ? '#ffffff' : colors.textSecondary },
                  ]}>
                  Auto (System)
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.modeSegmentBtn,
                  dynTypography.modeSegmentBtn,
                  regionMode === 'manual' && [styles.modeSegmentBtnActive, { backgroundColor: colors.primary }],
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  void setRegionMode('manual');
                }}>
                <Ionicons
                  name="options-outline"
                  size={Math.round(15 * buttonScale)}
                  color={regionMode === 'manual' ? '#ffffff' : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.modeSegmentText,
                    dynTypography.modeSegmentText,
                    { color: regionMode === 'manual' ? '#ffffff' : colors.textSecondary },
                  ]}>
                  Manual Selection
                </Text>
              </Pressable>
            </View>

            {/* Popular Regions Selector */}
            {regionMode === 'manual' && (
              <View style={{ marginTop: 12 }}>
                <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary, marginBottom: 8 }]}>
                  Selected: <Text style={{ color: colors.primary, fontWeight: '700' }}>{selectedRegion}</Text> - {POPULAR_REGIONS.find((r) => r.code === selectedRegion)?.name || 'Custom'}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {POPULAR_REGIONS.map((reg) => {
                    const isSelected = selectedRegion === reg.code;
                    return (
                      <Pressable
                        key={reg.code}
                        style={[
                          styles.regionChip,
                          {
                            backgroundColor: isSelected ? colors.primaryBg : colors.inputBg,
                            borderColor: isSelected ? colors.primary : colors.cardBorder,
                          },
                        ]}
                        onPress={() => {
                          triggerHaptic('selection');
                          void setSelectedRegion(reg.code);
                        }}>
                        <Text
                          style={[
                            styles.regionChipCode,
                            { color: isSelected ? colors.primary : colors.text, fontSize: 12 * textScale },
                          ]}>
                          {reg.code}
                        </Text>
                        <Text
                          style={[
                            styles.regionChipName,
                            { color: isSelected ? colors.primary : colors.textSecondary, fontSize: 10 * textScale },
                          ]}>
                          {reg.name}
                        </Text>
                        {isSelected && (
                          <Ionicons name="checkmark-circle" size={Math.round(14 * textScale)} color={colors.primary} />
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {/* Timezone Mode Toggle */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary, marginTop: 20 }]}>
              TIMEZONE
            </Text>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary, marginBottom: 8 }]}>
              Keeps episode air dates and &ldquo;Today / Tomorrow&rdquo; labels matched to your clock.
            </Text>
            <View style={[styles.modeSegmentContainer, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <Pressable
                style={[
                  styles.modeSegmentBtn,
                  dynTypography.modeSegmentBtn,
                  timezoneMode === 'auto' && [styles.modeSegmentBtnActive, { backgroundColor: colors.primary }],
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  void setTimezoneMode('auto');
                }}>
                <Ionicons
                  name="time-outline"
                  size={Math.round(15 * buttonScale)}
                  color={timezoneMode === 'auto' ? '#ffffff' : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.modeSegmentText,
                    dynTypography.modeSegmentText,
                    { color: timezoneMode === 'auto' ? '#ffffff' : colors.textSecondary },
                  ]}>
                  Auto (System)
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.modeSegmentBtn,
                  dynTypography.modeSegmentBtn,
                  timezoneMode === 'manual' && [styles.modeSegmentBtnActive, { backgroundColor: colors.primary }],
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  void setTimezoneMode('manual');
                }}>
                <Ionicons
                  name="options-outline"
                  size={Math.round(15 * buttonScale)}
                  color={timezoneMode === 'manual' ? '#ffffff' : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.modeSegmentText,
                    dynTypography.modeSegmentText,
                    { color: timezoneMode === 'manual' ? '#ffffff' : colors.textSecondary },
                  ]}>
                  Manual Selection
                </Text>
              </Pressable>
            </View>

            {/* Timezones Selector */}
            {timezoneMode === 'manual' && (
              <View style={{ marginTop: 12 }}>
                <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary, marginBottom: 8 }]}>
                  Active Timezone: <Text style={{ color: colors.primary, fontWeight: '700' }}>{selectedTimezone}</Text>
                </Text>
                <View style={{ gap: 6 }}>
                  {POPULAR_TIMEZONES.map((tz) => {
                    const isSelected = selectedTimezone === tz.id;
                    return (
                      <Pressable
                        key={tz.id}
                        style={[
                          styles.tzRow,
                          {
                            backgroundColor: isSelected ? colors.primaryBg : colors.inputBg,
                            borderColor: isSelected ? colors.primary : colors.cardBorder,
                          },
                        ]}
                        onPress={() => {
                          triggerHaptic('selection');
                          void setSelectedTimezone(tz.id);
                        }}>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.tzLabel, { color: isSelected ? colors.primary : colors.text, fontSize: 13 * textScale }]}>
                            {tz.label}
                          </Text>
                          <Text style={[styles.tzId, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                            {tz.id}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.radioCircle,
                            {
                              borderColor: isSelected ? colors.primary : colors.cardBorder,
                              backgroundColor: isSelected ? colors.primary : 'transparent',
                            },
                          ]}>
                          {isSelected && <Ionicons name="checkmark" size={12} color="#ffffff" />}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}
          </View>
        )}
      </View>

      {/* ============================================================== */}
      {/* 4. STREAMING SERVICES SECTION */}
      {/* ============================================================== */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Pressable
          style={styles.accordionHeader}
          onPress={() => toggleSection('streaming')}>
          <View style={styles.accordionLeft}>
            <Ionicons name="play-circle-outline" size={Math.round(20 * headerScale)} color={colors.primary} />
            <View style={styles.accordionTextGroup}>
              <Text style={[styles.cardTitle, dynTypography.cardTitle, { color: colors.text }]}>
                Streaming Services
              </Text>
              <Text style={[styles.accordionSubtitle, dynTypography.accordionSubtitle, { color: colors.textSecondary }]}>
                {streamingDisplayStrategy === 'all'
                  ? 'All Services'
                  : streamingDisplayStrategy === 'subscribed'
                  ? 'Subscribed Only'
                  : 'Hidden'}{' '}
                • {mySubscribedProviders.length} Subscribed
              </Text>
            </View>
          </View>
          <Ionicons
            name={expandedSections.streaming ? 'chevron-up' : 'chevron-down'}
            size={Math.round(18 * headerScale)}
            color={colors.textSecondary}
          />
        </Pressable>

        {expandedSections.streaming && (
          <View style={[styles.accordionContent, { borderTopColor: colors.cardBorder }]}>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary }]}>
              Choose how streaming availability appears and pick the services you subscribe to.
            </Text>

            {/* Strategy 1: Display Mode */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>
              AVAILABILITY DISPLAY
            </Text>
            <View style={styles.providerStrategyRow}>
              {(
                [
                  { id: 'all', label: 'All Providers', desc: 'Show all, highlight subscribed' },
                  { id: 'subscribed', label: 'Subscribed Only', desc: 'Only show your services' },
                  { id: 'none', label: 'Hidden', desc: 'Hide availability cards' },
                ] as { id: ProviderDisplayStrategy; label: string; desc: string }[]
              ).map((opt) => {
                const isSelected = streamingDisplayStrategy === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    style={[
                      styles.strategyBtn,
                      { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                      isSelected && { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      void setStreamingDisplayStrategy(opt.id);
                    }}>
                    <View style={styles.strategyRadioRow}>
                      <View
                        style={[
                          styles.radioCircle,
                          { borderColor: colors.cardBorder },
                          isSelected && { borderColor: colors.primary },
                        ]}>
                        {isSelected && <View style={[styles.radioDot, { backgroundColor: colors.primary }]} />}
                      </View>
                      <Text
                        style={[
                          styles.strategyBtnTitle,
                          { color: isSelected ? colors.primary : colors.text, fontSize: 13 * textScale },
                        ]}>
                        {opt.label}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.strategyBtnDesc,
                        { color: colors.textSecondary, fontSize: 11 * textScale },
                      ]}>
                      {opt.desc}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder }]} />

            {/* Strategy 2: Streaming Region Preference */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>
              STREAMING REGION
            </Text>
            <View style={styles.streamingRegionOptionsRow}>
              {(
                [
                  { id: 'match_region', label: 'Follow App Region', desc: `Use ${selectedRegion}` },
                  { id: 'custom', label: 'Custom Region', desc: customStreamingRegion || 'US' },
                  { id: 'worldwide', label: 'Worldwide Overview', desc: 'All countries by default' },
                ] as { id: StreamingRegionStrategy; label: string; desc: string }[]
              ).map((opt) => {
                const isSelected = streamingRegionStrategy === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    style={[
                      styles.regionStrategyPill,
                      { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                      isSelected && { backgroundColor: colors.primary, borderColor: colors.primary },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      void setStreamingRegionStrategy(opt.id);
                    }}>
                    <Text
                      style={[
                        styles.regionStrategyPillText,
                        { color: isSelected ? '#ffffff' : colors.textSecondary, fontSize: 11 * textScale },
                      ]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {streamingRegionStrategy === 'custom' && (
              <View style={styles.customRegionContainer}>
                <Text style={[styles.customRegionLabel, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                  SELECT CUSTOM STREAMING REGION:
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.regionPillsScroll}>
                  {POPULAR_REGIONS.map((r) => {
                    const isSelected = (customStreamingRegion || 'US').toUpperCase() === r.code;
                    return (
                      <Pressable
                        key={r.code}
                        style={[
                          styles.regionChip,
                          { backgroundColor: isSelected ? colors.primaryBg : colors.inputBg, borderColor: isSelected ? colors.primary : colors.cardBorder },
                        ]}
                        onPress={() => {
                          triggerHaptic('selection');
                          void setCustomStreamingRegion(r.code);
                        }}>
                        <Text style={[styles.regionChipCode, { color: isSelected ? colors.primary : colors.text, fontSize: 12 * textScale }]}>
                          {r.code}
                        </Text>
                        <Text style={[styles.regionChipName, { color: colors.textSecondary, fontSize: 10 * textScale }]}>
                          {r.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder }]} />

            {/* Scope Tabs */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>
              BROWSE CATALOG
            </Text>
            <View style={styles.providerScopeTabsRow}>
              <Pressable
                style={[
                  styles.providerScopeTab,
                  { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                  providerBrowseScope === 'set_region' && { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  setProviderBrowseScope('set_region');
                }}>
                <Ionicons
                  name="location"
                  size={12 * textScale}
                  color={providerBrowseScope === 'set_region' ? colors.primary : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.providerScopeTabText,
                    {
                      color: providerBrowseScope === 'set_region' ? colors.primary : colors.textSecondary,
                      fontSize: 11 * textScale,
                    },
                  ]}>
                  Set Region ({selectedRegion})
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.providerScopeTab,
                  { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                  providerBrowseScope === 'other_regions' && { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  setProviderBrowseScope('other_regions');
                }}>
                <Ionicons
                  name="flag-outline"
                  size={12 * textScale}
                  color={providerBrowseScope === 'other_regions' ? colors.primary : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.providerScopeTabText,
                    {
                      color: providerBrowseScope === 'other_regions' ? colors.primary : colors.textSecondary,
                      fontSize: 11 * textScale,
                    },
                  ]}>
                  Other Regions ({providerBrowsedOtherRegion})
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.providerScopeTab,
                  { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                  providerBrowseScope === 'all_worldwide' && { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  setProviderBrowseScope('all_worldwide');
                }}>
                <Ionicons
                  name="globe-outline"
                  size={12 * textScale}
                  color={providerBrowseScope === 'all_worldwide' ? colors.primary : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.providerScopeTabText,
                    {
                      color: providerBrowseScope === 'all_worldwide' ? colors.primary : colors.textSecondary,
                      fontSize: 11 * textScale,
                    },
                  ]}>
                  All Worldwide
                </Text>
              </Pressable>
            </View>

            {/* Other Region Selector Chips if in other_regions mode */}
            {providerBrowseScope === 'other_regions' && (
              <View style={{ marginBottom: 12 }}>
                <Text style={[styles.customRegionLabel, { color: colors.textSecondary, fontSize: 11 * textScale, marginBottom: 6 }]}>
                  SELECT REGION TO BROWSE SERVICES:
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.regionPillsScroll}>
                  {POPULAR_REGIONS.map((r) => {
                    const isSelected = providerBrowsedOtherRegion === r.code;
                    return (
                      <Pressable
                        key={`browse-other-${r.code}`}
                        style={[
                          styles.regionChip,
                          {
                            backgroundColor: isSelected ? colors.primaryBg : colors.inputBg,
                            borderColor: isSelected ? colors.primary : colors.cardBorder,
                          },
                        ]}
                        onPress={() => {
                          triggerHaptic('selection');
                          setProviderBrowsedOtherRegion(r.code);
                        }}>
                        <Text style={[styles.regionChipCode, { color: isSelected ? colors.primary : colors.text, fontSize: 12 * textScale }]}>
                          {r.code}
                        </Text>
                        <Text style={[styles.regionChipName, { color: colors.textSecondary, fontSize: 10 * textScale }]}>
                          {r.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            {/* Search Filter Bar */}
            <View style={[styles.providerSearchBox, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <Ionicons name="search" size={14 * textScale} color={colors.textSecondary} />
              <TextInput
                style={[styles.providerSearchInput, { color: colors.text, fontSize: 12 * textScale }]}
                placeholder="Filter providers by name..."
                placeholderTextColor={colors.textMuted}
                value={providerSearchQuery}
                onChangeText={setProviderSearchQuery}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {providerSearchQuery.length > 0 && (
                <Pressable onPress={() => setProviderSearchQuery('')} style={{ padding: 4 }}>
                  <Ionicons name="close-circle" size={16 * textScale} color={colors.textSecondary} />
                </Pressable>
              )}
            </View>

            {/* Subscriptions Header with Select All / Select None */}
            <View style={styles.subSectionHeaderRow}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary, marginBottom: 2 }]}>
                  MY SUBSCRIBED SERVICES ({mySubscribedProviders.length})
                </Text>
                <Text style={[styles.subControlSubtext, dynTypography.subControlSubtext, { color: colors.textMuted }]}>
                  Showing {filteredCatalogProviders.length} {providerBrowseScope === 'all_worldwide' ? 'worldwide' : `in ${providerBrowseScope === 'set_region' ? selectedRegion : providerBrowsedOtherRegion}`}
                </Text>
              </View>
              <View style={styles.quickSelectActions}>
                <Pressable
                  style={[styles.smallActionBtn, dynTypography.smallActionBtn, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
                  onPress={() => {
                    triggerHaptic('selection');
                    const targetIds = filteredCatalogProviders.map((p) => p.id);
                    const combined = new Set([...mySubscribedProviders, ...targetIds]);
                    void setMySubscribedProviders(Array.from(combined));
                  }}>
                  <Text style={[styles.smallActionBtnText, dynTypography.smallActionBtnText, { color: colors.primary }]}>Select All</Text>
                </Pressable>
                <Pressable
                  style={[styles.smallActionBtn, dynTypography.smallActionBtn, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
                  onPress={() => {
                    triggerHaptic('selection');
                    const targetIds = new Set(filteredCatalogProviders.map((p) => p.id));
                    void setMySubscribedProviders(mySubscribedProviders.filter((id) => !targetIds.has(id)));
                  }}>
                  <Text style={[styles.smallActionBtnText, dynTypography.smallActionBtnText, { color: colors.textSecondary }]}>Select None</Text>
                </Pressable>
              </View>
            </View>

            {/* Provider Grid in Scrollable Container */}
            {isLoadingProviders ? (
              <View style={{ padding: 24, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={{ color: colors.textSecondary, fontSize: 12 * textScale }}>Loading TMDB provider catalog...</Text>
              </View>
            ) : filteredCatalogProviders.length === 0 ? (
              <View style={{ padding: 20, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: colors.textSecondary, fontSize: 12 * textScale, textAlign: 'center' }}>
                  No providers found matching &ldquo;{providerSearchQuery}&rdquo;
                </Text>
              </View>
            ) : (
              <ScrollView
                style={{ maxHeight: 420 }}
                nestedScrollEnabled={true}
                showsVerticalScrollIndicator={true}
                contentContainerStyle={{ paddingVertical: 4 }}>
                <View style={styles.providersGrid}>
                  {filteredCatalogProviders.map((prov) => {
                    const isSubscribed = mySubscribedProviders.includes(prov.id);
                    const logoUrl = TMDBService.getImageUrl(prov.logoPath, 'w92');

                    return (
                      <Pressable
                        key={`my-prov-${prov.id}`}
                        style={[
                          styles.providerSelectCard,
                          {
                            backgroundColor: isSubscribed ? colors.primaryBg : colors.inputBg,
                            borderColor: isSubscribed ? colors.primary : colors.cardBorder,
                          },
                        ]}
                        onPress={() => {
                          triggerHaptic('selection');
                          void toggleSubscribedProvider(prov.id);
                        }}
                        onLongPress={() => {
                          triggerHaptic('impact');
                          setSelectedEntityForModal({
                            type: 'provider',
                            id: prov.id,
                            name: prov.name,
                            profilePath: prov.logoPath,
                          });
                        }}>
                        <View style={styles.providerCardHeader}>
                          {logoUrl ? (
                            <Image source={{ uri: logoUrl }} style={[styles.providerGridLogo, dynTypography.providerGridLogo]} contentFit="cover" />
                          ) : (
                            <View style={[styles.providerGridLogo, dynTypography.providerGridLogo, { backgroundColor: colors.cardBorder, alignItems: 'center', justifyContent: 'center' }]}>
                              <Ionicons name="tv-outline" size={Math.round(16 * providerScale)} color={colors.textSecondary} />
                            </View>
                          )}
                          <View
                            style={[
                              styles.providerCheckbox,
                              {
                                backgroundColor: isSubscribed ? colors.primary : 'transparent',
                                borderColor: isSubscribed ? colors.primary : colors.cardBorder,
                              },
                            ]}>
                            {isSubscribed && <Ionicons name="checkmark" size={11} color="#ffffff" />}
                          </View>
                        </View>
                        <Text
                          style={[
                            styles.providerGridName,
                            {
                              color: isSubscribed ? colors.primary : colors.text,
                              fontSize: Math.max(10, Math.round(11 * textScale)),
                            },
                          ]}
                          numberOfLines={2}>
                          {prov.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            )}

            <Text style={[styles.providerHoldHint, { color: colors.textMuted, fontSize: 10 * textScale }]}>
              Tap service card to checkmark subscription • Hold down to inspect service details & catalog
            </Text>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginTop: 14 }]} />

            {/* Reading & Book Storefronts */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>
              READING & BOOK STOREFRONTS
            </Text>
            <View style={styles.streamingRegionOptionsRow}>
              {(
                [
                  { id: 'all', label: 'All Storefronts' },
                  { id: 'selected', label: 'Selected Only' },
                  { id: 'none', label: 'Hidden' },
                ] as { id: ReadingPlatformDisplayStrategy; label: string }[]
              ).map((opt) => {
                const isSelected = readingPlatformsStrategy === opt.id;
                return (
                  <Pressable
                    key={`rp-strat-${opt.id}`}
                    style={[
                      styles.regionStrategyPill,
                      { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                      isSelected && { backgroundColor: colors.primary, borderColor: colors.primary },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      void setReadingPlatformsStrategy(opt.id);
                    }}>
                    <Text
                      style={[
                        styles.regionStrategyPillText,
                        { color: isSelected ? '#ffffff' : colors.textSecondary, fontSize: 11 * textScale },
                      ]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {readingPlatformsStrategy === 'selected' && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                {READING_PLATFORMS.map((rp) => {
                  const active = myReadingPlatforms.includes(rp.id);
                  return (
                    <Pressable
                      key={`rp-chip-${rp.id}`}
                      style={[
                        {
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          paddingVertical: 7,
                          paddingHorizontal: 10,
                          borderRadius: 10,
                          borderWidth: 1,
                          backgroundColor: active ? colors.primaryBg : colors.inputBg,
                          borderColor: active ? colors.primary : colors.cardBorder,
                        },
                      ]}
                      onPress={() => {
                        triggerHaptic('selection');
                        void toggleReadingPlatform(rp.id);
                      }}>
                      <Ionicons
                        name={active ? 'checkbox' : 'square-outline'}
                        size={14}
                        color={active ? colors.primary : colors.textMuted}
                      />
                      <Text
                        style={{
                          fontSize: 12 * textScale,
                          fontWeight: active ? '600' : '500',
                          color: active ? colors.primary : colors.text,
                        }}>
                        {rp.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        )}
      </View>

      {/* ============================================================== */}
      {/* 4B. CONTENT & MATURITY FILTER SECTION */}
      {/* ============================================================== */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Pressable
          style={styles.accordionHeader}
          onPress={() => toggleSection('maturity')}>
          <View style={styles.accordionLeft}>
            <Ionicons name="shield-checkmark-outline" size={Math.round(20 * headerScale)} color={colors.primary} />
            <View style={styles.accordionTextGroup}>
              <Text style={[styles.cardTitle, dynTypography.cardTitle, { color: colors.text }]}>
                Content & Maturity
              </Text>
              <Text style={[styles.accordionSubtitle, dynTypography.accordionSubtitle, { color: colors.textSecondary }]}>
                {maturityFilterLevel === 'strict'
                  ? 'Hide 16+ & 18+'
                  : maturityFilterLevel === 'hide_18'
                  ? 'Hide 18+ Only'
                  : 'Show All'}
                {hideDoujinshi || maturityFilterLevel === 'strict' ? ' • Doujinshi Hidden' : ''}
              </Text>
            </View>
          </View>
          <Ionicons
            name={expandedSections.maturity ? 'chevron-up' : 'chevron-down'}
            size={Math.round(18 * headerScale)}
            color={colors.textSecondary}
          />
        </Pressable>

        {expandedSections.maturity && (
          <View style={[styles.accordionContent, { borderTopColor: colors.cardBorder }]}>
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>
              SEARCH MATURITY FILTER
            </Text>
            <View style={styles.providerStrategyRow}>
              {(
                [
                  { id: 'strict', label: 'Hide 16+ & 18+', desc: 'Strict family filter' },
                  { id: 'hide_18', label: 'Hide 18+ Only', desc: 'Default filter' },
                  {
                    id: 'show_all',
                    label: 'Show All',
                    desc: isUserAdultVerified(userBirthdate) ? '18+ unlocked' : 'Requires 18+ age check',
                  },
                ] as { id: MaturityFilterLevel; label: string; desc: string }[]
              ).map((opt) => {
                const isSelected = maturityFilterLevel === opt.id;
                return (
                  <Pressable
                    key={`mat-${opt.id}`}
                    style={[
                      styles.strategyBtn,
                      { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                      isSelected && { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      if (opt.id === 'show_all' && !isUserAdultVerified(userBirthdate)) {
                        setShowBirthdateModal(true);
                        return;
                      }
                      void setMaturityFilterLevel(opt.id);
                    }}>
                    <View style={styles.strategyRadioRow}>
                      <Text
                        style={[
                          styles.strategyBtnTitle,
                          { color: isSelected ? colors.primary : colors.text, fontSize: 12 * textScale },
                        ]}>
                        {opt.label}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.strategyBtnDesc,
                        { color: colors.textSecondary, fontSize: 11 * textScale },
                      ]}>
                      {opt.desc}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder }]} />

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                paddingVertical: 4,
              }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 13.5 * textScale, fontWeight: '600', color: colors.text }}>
                  Hide Doujinshi
                </Text>
                <Text style={{ fontSize: 11.5 * textScale, color: colors.textSecondary }}>
                  {maturityFilterLevel === 'strict'
                    ? 'Locked ON while Hide 16+ & 18+ is active.'
                    : 'Exclude self-published doujinshi results from search.'}
                </Text>
              </View>
              <Switch
                value={maturityFilterLevel === 'strict' ? true : hideDoujinshi}
                disabled={maturityFilterLevel === 'strict'}
                onValueChange={(val) => {
                  triggerHaptic('selection');
                  void setHideDoujinshi(val);
                }}
                trackColor={{ false: colors.cardBorder, true: colors.primary }}
                thumbColor="#ffffff"
              />
            </View>

            {userBirthdate ? (
              <View
                style={{
                  marginTop: 10,
                  paddingVertical: 8,
                  paddingHorizontal: 10,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: colors.cardBorder,
                  backgroundColor: colors.inputBg,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                  <Ionicons name="checkmark-circle-outline" size={16} color={colors.primary} />
                  <Text style={{ fontSize: 12 * textScale, color: colors.text }}>
                    Birthdate verified on device ({calculateAgeFromIsoDate(userBirthdate) ?? '--'} yrs)
                  </Text>
                </View>
                <Pressable
                  style={{
                    paddingVertical: 4,
                    paddingHorizontal: 10,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: colors.cardBorder,
                    backgroundColor: colors.card,
                  }}
                  onPress={() => {
                    triggerHaptic('selection');
                    void setUserBirthdate(null);
                  }}>
                  <Text style={{ fontSize: 11.5 * textScale, fontWeight: '600', color: colors.textSecondary }}>
                    Clear
                  </Text>
                </Pressable>
              </View>
            ) : null}

            <View style={[styles.stepItem, { marginTop: 12 }]}>
              <Ionicons
                name="information-circle-outline"
                size={18}
                color={colors.primary}
                style={styles.stepInfoIcon}
              />
              <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                Your birthdate and content filter preferences stay strictly on this device. They are never uploaded, synced across devices, or included in backups.
              </Text>
            </View>
          </View>
        )}
      </View>

      {/* ============================================================== */}
      {/* 5. ALERTS SECTION */}
      {/* ============================================================== */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Pressable
          style={styles.accordionHeader}
          onPress={() => toggleSection('notifications')}>
          <View style={styles.accordionLeft}>
            <Ionicons name="notifications-outline" size={Math.round(20 * headerScale)} color={colors.primary} />
            <View style={styles.accordionTextGroup}>
              <Text style={[styles.cardTitle, dynTypography.cardTitle, { color: colors.text }]}>Alerts</Text>
              <Text style={[styles.accordionSubtitle, dynTypography.accordionSubtitle, { color: colors.textSecondary }]}>
                {deviceNotificationsEnabled
                  ? `Active • ${scheduledNotificationsCount} scheduled`
                  : 'Off'}
              </Text>
            </View>
          </View>
          <Ionicons
            name={expandedSections.notifications ? 'chevron-up' : 'chevron-down'}
            size={Math.round(18 * headerScale)}
            color={colors.textSecondary}
          />
        </Pressable>

        {expandedSections.notifications && (
          <View style={[styles.accordionContent, { borderTopColor: colors.cardBorder }]}>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary }]}>
              Get local device alerts when tracked movies premiere or new TV episodes air.
            </Text>

            {/* Master Toggle */}
            <View style={styles.toggleRow}>
              <View style={styles.toggleTextContainer}>
                <Text style={[styles.toggleLabel, { color: colors.text, fontSize: 13.5 * textScale }]}>Release Alerts</Text>
                <Text style={[styles.toggleDescription, dynTypography.cardDescription, { color: colors.textSecondary }]}>
                  Automatically schedule release alerts on this device.
                </Text>
              </View>
              <StatusColorSwitch
                value={deviceNotificationsEnabled}
                onValueChange={(val) => {
                  triggerHaptic('selection');
                  void setDeviceNotificationsEnabled(val);
                }}
                activeColor={colors.primary}
                inactiveBg={colors.inputBg}
                borderColor={colors.cardBorder}
              />
            </View>

            {deviceNotificationsEnabled && (
              <>
                {/* Per-Status Alert Switches */}
                <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary, marginTop: 14 }]}>
                  ALERTS BY STATUS
                </Text>
                <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary, marginBottom: 8 }]}>
                  Choose which list statuses schedule alerts automatically. Custom per-title alerts stay separate.
                </Text>

                <View
                  style={{
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.cardBorder,
                    backgroundColor: colors.inputBg,
                    overflow: 'hidden',
                  }}>
                  {ALERT_STATUS_ITEMS.map((entry, idx) => {
                    const stConfig = STATUS_CONFIG[entry.status];
                    const isEnabled = Boolean(notificationStatuses[entry.status]);
                    const isLast = idx === ALERT_STATUS_ITEMS.length - 1;
                    return (
                      <Pressable
                        key={entry.status}
                        onPress={() => {
                          triggerHaptic('selection');
                          void toggleNotificationStatus(entry.status);
                        }}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingHorizontal: 14,
                          paddingVertical: 12,
                          borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
                          borderBottomColor: colors.divider,
                          gap: 12,
                        }}>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <View
                              style={{
                                width: 9,
                                height: 9,
                                borderRadius: 4.5,
                                backgroundColor: stConfig.color,
                              }}
                            />
                            <Text
                              style={{
                                color: isEnabled ? stConfig.color : colors.text,
                                fontSize: Math.round(13.5 * textScale),
                                fontWeight: '700',
                                includeFontPadding: false,
                              }}>
                              {stConfig.label}
                            </Text>
                          </View>
                          <Text
                            style={{
                              color: colors.textSecondary,
                              fontSize: Math.round(11.5 * textScale),
                              lineHeight: Math.round(16 * textScale),
                              marginTop: 3,
                            }}>
                            {entry.desc}
                          </Text>
                        </View>

                        <StatusColorSwitch
                          value={isEnabled}
                          onValueChange={() => {
                            triggerHaptic('selection');
                            void toggleNotificationStatus(entry.status);
                          }}
                          activeColor={stConfig.color}
                          inactiveBg={colors.card}
                          borderColor={colors.cardBorder}
                        />
                      </Pressable>
                    );
                  })}
                </View>
                {/* Permission status banner */}
                {notificationPermissionStatus === 'granted' ? (
                  <View style={[styles.notifPermBanner, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                    <Ionicons name="checkmark-circle-outline" size={20} color="#22c55e" />
                    <View style={styles.notifPermTextWrap}>
                      <Text style={[styles.notifPermTitle, { color: colors.text, fontSize: 13 * textScale }]}>
                        Notification Permissions Active
                      </Text>
                      <Text style={[styles.notifPermDesc, { color: colors.textSecondary, fontSize: 11.5 * textScale }]}>
                        BingeLog is authorized to show release reminders on this device.
                      </Text>
                    </View>
                  </View>
                ) : (
                  <View style={[styles.notifPermBanner, { backgroundColor: 'rgba(245, 158, 11, 0.1)', borderColor: '#f59e0b' }]}>
                    <Ionicons name="warning-outline" size={20} color="#f59e0b" />
                    <View style={styles.notifPermTextWrap}>
                      <Text style={[styles.notifPermTitle, { color: colors.text, fontSize: 13 * textScale }]}>
                        Notification Permission Needed
                      </Text>
                      <Text style={[styles.notifPermDesc, { color: colors.textSecondary, fontSize: 11.5 * textScale }]}>
                        Your device has not authorized alerts for BingeLog yet.
                      </Text>
                    </View>
                    <Pressable
                      style={[styles.notifPermBtn, dynTypography.smallActionBtn, { backgroundColor: colors.primary }]}
                      onPress={() => {
                        triggerHaptic('selection');
                        void requestNotificationPermission();
                      }}>
                      <Text style={[styles.notifPermBtnText, dynTypography.smallActionBtnText]}>Authorize</Text>
                    </Pressable>
                  </View>
                )}

                {/* Scheduled Reminders Summary Card */}
                <View style={[styles.notifSummaryCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder, marginTop: 12 }]}>
                  <View style={styles.notifSummaryHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Ionicons name="calendar-outline" size={Math.round(16 * textScale)} color={colors.primary} />
                      <Text style={[styles.notifSummaryTitle, { color: colors.text, fontSize: 13 * textScale }]}>
                        {scheduledNotificationsCount} {scheduledNotificationsCount === 1 ? 'Alert' : 'Alerts'} Scheduled
                      </Text>
                    </View>
                    <Pressable
                      style={[styles.refreshRemindersBtn, dynTypography.smallActionBtn, { borderColor: colors.cardBorder, backgroundColor: colors.card }]}
                      onPress={() => {
                        triggerHaptic('selection');
                        void refreshScheduledNotifications().then(() => {
                          triggerHaptic('success');
                        });
                      }}>
                      <Ionicons name="sync-outline" size={Math.round(13 * buttonScale)} color={colors.primary} />
                      <Text style={[styles.refreshRemindersBtnText, dynTypography.smallActionBtnText, { color: colors.primary }]}>Refresh</Text>
                    </Pressable>
                  </View>
                  <Text style={[styles.notifSummaryDesc, dynTypography.cardDescription, { color: colors.textSecondary }]}>
                    Set individual alerts on any upcoming movie or episode from its details sheet.
                  </Text>
                </View>

                {/* Default Alert Timing Strategy */}
                <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary, marginTop: 16 }]}>
                  DEFAULT TIMING
                </Text>
                <Pressable
                  style={[styles.dropdownTrigger, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setShowTimingStrategyModal(true);
                  }}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={[styles.dropdownTriggerTitle, { color: colors.text, fontSize: 13.5 * textScale }]}>
                      {currentGlobalTimingConfig.label}
                    </Text>
                    <Text style={[styles.dropdownTriggerDesc, dynTypography.cardDescription, { color: colors.textSecondary }]}>
                      {currentGlobalTimingConfig.description}
                    </Text>
                  </View>
                  <Ionicons name="chevron-down" size={Math.round(18 * buttonScale)} color={colors.textSecondary} />
                </Pressable>

                {/* Test Notification Button */}
                <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary, marginTop: 16 }]}>
                  TEST ALERTS
                </Text>
                <Pressable
                  style={[
                    styles.testNotifBtn,
                    dynTypography.presetBtn,
                    { backgroundColor: colors.cardSelected, borderColor: colors.primary },
                  ]}
                  onPress={() => handleSendTestNotification(10)}
                  disabled={isSendingTestNotif}>
                  {isSendingTestNotif ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <>
                      <Ionicons name="paper-plane-outline" size={Math.round(16 * buttonScale)} color={colors.primary} />
                      <Text style={[styles.testNotifBtnText, dynTypography.presetBtnText, { color: colors.primary }]}>
                        Send Test Alert (10s Delay)
                      </Text>
                    </>
                  )}
                </Pressable>
                <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textMuted, marginTop: 6 }]}>
                  Sends a test alert in 10 seconds so you can lock your screen or leave the app to verify delivery.
                </Text>
              </>
            )}
          </View>
        )}
      </View>

      {/* 6. DATA MANAGEMENT SECTION */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Pressable
          style={styles.accordionHeader}
          onPress={() => toggleSection('storage')}>
          <View style={styles.accordionLeft}>
            <Ionicons name="folder-outline" size={Math.round(20 * headerScale)} color={colors.primary} />
            <View style={styles.accordionTextGroup}>
              <Text style={[styles.cardTitle, dynTypography.cardTitle, { color: colors.text }]}>Data Management</Text>
              <Text style={[styles.accordionSubtitle, dynTypography.accordionSubtitle, { color: colors.textSecondary }]}>
                {storageMetrics ? `${formatBytes(storageMetrics.totalAppStorageBytes)} • ${trackedItems.length} items` : `${trackedItems.length} items`}
              </Text>
            </View>
          </View>
          <View style={styles.accordionRight}>
            <Pressable
              style={[styles.refreshStorageBtn, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
              onPress={(e) => {
                e.stopPropagation();
                void loadStorageMetrics();
              }}
              disabled={isLoadingStorageMetrics}>
              {isLoadingStorageMetrics ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons name="refresh-outline" size={Math.round(16 * buttonScale)} color={colors.primary} />
              )}
            </Pressable>
            <Ionicons
              name={expandedSections.storage ? 'chevron-up' : 'chevron-down'}
              size={Math.round(18 * headerScale)}
              color={colors.textSecondary}
            />
          </View>
        </Pressable>

        {expandedSections.storage && (
          <View style={[styles.accordionContent, { borderTopColor: colors.cardBorder }]}>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary }]}>
              Check app storage usage, sync with another device, manage backups, or clear cached images.
            </Text>

            {/* Device Internal Storage Gauge */}
            <View style={[styles.deviceStorageBox, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <View style={styles.deviceStorageHeader}>
                <View style={styles.deviceStorageLabelRow}>
                  <Ionicons name="phone-portrait-outline" size={Math.round(16 * textScale)} color={colors.primary} />
                  <Text style={[styles.deviceStorageTitle, { color: colors.text, fontSize: 13 * textScale }]}>Internal Storage</Text>
                </View>
                <Text style={[styles.deviceStoragePercent, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  {storageMetrics?.deviceTotalBytes ? `${storageMetrics.deviceUsedPercent}% used` : 'Calculating...'}
                </Text>
              </View>

              {/* Progress Bar */}
              <View style={[styles.storageBarTrack, { backgroundColor: colors.cardBorder }]}>
                <View
                  style={[
                    styles.storageBarFill,
                    {
                      backgroundColor: colors.primary,
                      width: `${Math.min(100, Math.max(2, storageMetrics?.deviceUsedPercent || 0))}%`,
                    },
                  ]}
                />
              </View>

              <View style={styles.deviceStorageFooter}>
                <Text style={[styles.deviceStorageFootText, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                  {storageMetrics?.deviceTotalBytes
                    ? `${formatBytes(storageMetrics.deviceUsedBytes)} used of ${formatBytes(storageMetrics.deviceTotalBytes)}`
                    : 'Reading device storage...'}
                </Text>
                <Text style={[styles.deviceStorageFootText, { color: colors.primary, fontWeight: '700', fontSize: 11 * textScale }]}>
                  {storageMetrics?.deviceFreeBytes
                    ? `${formatBytes(storageMetrics.deviceFreeBytes)} free`
                    : ''}
                </Text>
              </View>
            </View>

            {/* BingeLog Data Breakdown */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary, marginTop: 14 }]}>
              BINGELOG STORAGE BREAKDOWN
            </Text>

            <View style={[styles.breakdownContainer, { borderColor: colors.cardBorder }]}>
              {/* Saved Media Library */}
              <View style={[styles.breakdownRow, { borderBottomColor: colors.cardBorder }]}>
                <View style={styles.breakdownIconWrap}>
                  <Ionicons name="film-outline" size={Math.round(18 * textScale)} color={colors.primary} />
                </View>
                <View style={styles.breakdownTextWrap}>
                  <Text style={[styles.breakdownTitle, { color: colors.text, fontSize: 13 * textScale }]}>Tracked Library</Text>
                  <Text style={[styles.breakdownSubtitle, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                    {trackedItems.length} {trackedItems.length === 1 ? 'item' : 'items'} saved with watch progress
                  </Text>
                </View>
                <Text style={[styles.breakdownSize, { color: colors.text, fontSize: 12 * textScale }]}>
                  {formatBytes(storageMetrics?.librarySizeBytes || 0)}
                </Text>
              </View>

              {/* Preferences & Config */}
              <View style={[styles.breakdownRow, { borderBottomColor: colors.cardBorder }]}>
                <View style={styles.breakdownIconWrap}>
                  <Ionicons name="options-outline" size={Math.round(18 * textScale)} color={colors.primary} />
                </View>
                <View style={styles.breakdownTextWrap}>
                  <Text style={[styles.breakdownTitle, { color: colors.text, fontSize: 13 * textScale }]}>Settings & Themes</Text>
                  <Text style={[styles.breakdownSubtitle, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                    Appearance, sizes, and app preferences
                  </Text>
                </View>
                <Text style={[styles.breakdownSize, { color: colors.text, fontSize: 12 * textScale }]}>
                  {formatBytes(storageMetrics?.configSizeBytes || 0)}
                </Text>
              </View>

              {/* Image Cache */}
              <View style={styles.breakdownRow}>
                <View style={styles.breakdownIconWrap}>
                  <Ionicons name="image-outline" size={Math.round(18 * textScale)} color={colors.primary} />
                </View>
                <View style={styles.breakdownTextWrap}>
                  <Text style={[styles.breakdownTitle, { color: colors.text, fontSize: 13 * textScale }]}>Image Cache</Text>
                  <Text style={[styles.breakdownSubtitle, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                    Downloaded posters, backdrops, actor photos
                  </Text>
                </View>
                <Text style={[styles.breakdownSize, { color: colors.text, fontSize: 12 * textScale }]}>
                  {formatBytes(storageMetrics?.imageCacheSizeBytes || 0)}
                </Text>
              </View>
            </View>

            {/* Clear Image Cache Button */}
            <Pressable
              style={[
                styles.clearCacheBtn,
                dynTypography.presetBtn,
                { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                isClearingCache && styles.btnDisabled,
              ]}
              onPress={handleClearImageCache}
              disabled={isClearingCache}>
              {isClearingCache ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons name="brush-outline" size={Math.round(16 * buttonScale)} color={colors.primary} />
              )}
              <Text style={[styles.clearCacheBtnText, dynTypography.presetBtnText, { color: colors.primary }]}>
                Clear Image Cache
              </Text>
            </Pressable>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 14 }]} />

            {/* Device-to-Device Sync */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>
              DEVICE SYNC
            </Text>
            <Text style={[styles.backupDesc, dynTypography.cardDescription, { color: colors.textSecondary }]}>
              Sync your library directly with another device using a 6-digit code or QR code.
            </Text>

            <Pressable
              style={[styles.syncDeviceBtn, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
              onPress={() => {
                triggerHaptic('selection');
                setShowSyncModal(true);
              }}>
              <Ionicons name="sync-circle" size={Math.round(24 * buttonScale)} color={colors.primary} />
              <View style={styles.syncDeviceBtnTextWrap}>
                <Text style={[styles.syncDeviceBtnTitle, { color: colors.primary, fontSize: 14 * textScale }]}>Sync with Nearby Device</Text>
                <Text style={[styles.syncDeviceBtnSub, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                  Instant 6-digit relay • Offline camera QR
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={Math.round(16 * textScale)} color={colors.primary} />
            </Pressable>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 14 }]} />

            {/* Backup & Restore Section */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>
              BACKUPS
            </Text>
            <Text style={[styles.backupDesc, dynTypography.cardDescription, { color: colors.textSecondary }]}>
              Export your list, ratings, and progress to a file, or restore from a saved backup.
            </Text>

            {autoBackupInfo?.latestExists && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  marginBottom: 10,
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  borderRadius: 8,
                  backgroundColor: colors.inputBg,
                  borderWidth: 1,
                  borderColor: colors.cardBorder,
                }}>
                <Ionicons name="shield-checkmark-outline" size={Math.round(14 * textScale)} color="#10b981" />
                <Text
                  style={{
                    flex: 1,
                    color: colors.textSecondary,
                    fontSize: Math.round(11 * textScale),
                    includeFontPadding: false,
                  }}
                  numberOfLines={1}>
                  Auto-Backup active: {autoBackupInfo.latestItemCount} items
                  {autoBackupInfo.latestSavedAt
                    ? ` • ${formatDate(autoBackupInfo.latestSavedAt, dateFormat)} ${formatTimeWithSeconds(autoBackupInfo.latestSavedAt, timeFormat)}`
                    : ''}
                </Text>
              </View>
            )}

            <View style={styles.backupButtonsRow}>
              <Pressable
                style={[
                  styles.backupBtn,
                  dynTypography.presetBtn,
                  { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                  (isExporting || trackedItems.length === 0) && styles.btnDisabled,
                ]}
                onPress={handleExportBackup}
                disabled={isExporting || trackedItems.length === 0}>
                {isExporting ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Ionicons name="save-outline" size={Math.round(16 * buttonScale)} color={colors.primary} />
                )}
                <Text style={[styles.backupBtnText, dynTypography.presetBtnText, { color: colors.primary }]}>Save Backup</Text>
              </Pressable>

              <Pressable
                style={[
                  styles.backupBtn,
                  dynTypography.presetBtn,
                  { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                  (isImporting || isRestoringAutoBackup) && styles.btnDisabled,
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  setShowRestoreModal(true);
                }}
                disabled={isImporting || isRestoringAutoBackup}>
                {isImporting || isRestoringAutoBackup ? (
                  <ActivityIndicator size="small" color={colors.text} />
                ) : (
                  <Ionicons name="refresh-outline" size={Math.round(16 * buttonScale)} color={colors.text} />
                )}
                <Text style={[styles.backupBtnText, dynTypography.presetBtnText, { color: colors.text }]}>Restore Backup</Text>
              </Pressable>
            </View>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 14 }]} />

            {/* Danger Zone: Clear All Tracked Data */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: '#ef4444' }]}>DANGER ZONE</Text>
            <Pressable
              style={[
                styles.clearBtn,
                dynTypography.presetBtn,
                trackedItems.length === 0 && styles.btnDisabled,
              ]}
              onPress={handleClearAllData}
              disabled={trackedItems.length === 0}>
              <Ionicons name="trash-outline" size={Math.round(16 * buttonScale)} color="#ef4444" />
              <Text style={[styles.clearBtnText, dynTypography.presetBtnText]}>Clear All Tracked Data</Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* ============================================================== */}
      {/* 7. API SETTINGS SECTION */}
      {/* ============================================================== */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Pressable
          style={styles.accordionHeader}
          onPress={() => toggleSection('api')}>
          <View style={styles.accordionLeft}>
            <Ionicons name="key-outline" size={Math.round(20 * headerScale)} color={colors.primary} />
            <View style={styles.accordionTextGroup}>
              <Text style={[styles.cardTitle, dynTypography.cardTitle, { color: colors.text }]}>API Settings</Text>
              <Text style={[styles.accordionSubtitle, dynTypography.accordionSubtitle, { color: colors.textSecondary }]}>
                {[
                  apiKey ? 'TMDB' : null,
                  hardcoverApiToken ? 'Hardcover' : null,
                  metronApiToken ? 'Metron' : null,
                  mangaUpdatesEnabled ? 'MangaUpdates' : null,
                ]
                  .filter(Boolean)
                  .join(' • ') || 'None configured'}
              </Text>
            </View>
          </View>
          <Ionicons
            name={expandedSections.api ? 'chevron-up' : 'chevron-down'}
            size={Math.round(18 * headerScale)}
            color={colors.textSecondary}
          />
        </Pressable>

        {expandedSections.api && (
          <View style={[styles.accordionContent, { borderTopColor: colors.cardBorder }]}>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary }]}>
              Add your personal API keys. All credentials stay strictly on this device.
            </Text>

            {/* 1. TMDB */}
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary, marginTop: 4 }]}>
              TMDB (MOVIES & TV SHOWS)
            </Text>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary, marginBottom: 8 }]}>
              Enter your TMDB API Key (v3) or Read Access Token (v4).
            </Text>

            <View style={[styles.inputContainer, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <TextInput
                style={[styles.input, { color: colors.text, fontSize: 13 * textScale }]}
                placeholder="Paste your TMDB key or token here..."
                placeholderTextColor={colors.textMuted}
                value={inputKey}
                onChangeText={(text) => {
                  setCustomKey(text);
                  setTestResult(null);
                }}
                secureTextEntry={!showKey}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Pressable
                style={styles.eyeBtn}
                onPress={() => setShowKey(!showKey)}>
                <Ionicons
                  name={showKey ? 'eye-off-outline' : 'eye-outline'}
                  size={Math.round(18 * buttonScale)}
                  color={colors.textSecondary}
                />
              </Pressable>
            </View>

            {testResult && (
              <View
                style={[
                  styles.testResultBox,
                  testResult.valid ? styles.testResultSuccess : styles.testResultError,
                ]}>
                <Ionicons
                  name={testResult.valid ? 'checkmark-circle' : 'alert-circle'}
                  size={Math.round(16 * textScale)}
                  color={testResult.valid ? '#22c55e' : '#ef4444'}
                />
                <Text
                  style={[
                    styles.testResultText,
                    { fontSize: 12 * textScale },
                    testResult.valid ? styles.testResultSuccessText : styles.testResultErrorText,
                  ]}>
                  {testResult.message}
                </Text>
              </View>
            )}

            <View style={styles.buttonRow}>
              <Pressable
                style={[styles.saveBtn, dynTypography.presetBtn, { backgroundColor: colors.primary }, isTesting && styles.btnDisabled]}
                onPress={handleSaveKey}
                disabled={isTesting}>
                {isTesting ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <>
                    <Ionicons name="checkmark-sharp" size={Math.round(16 * buttonScale)} color="#ffffff" />
                    <Text style={[styles.saveBtnText, dynTypography.presetBtnText]}>Verify & Save Key</Text>
                  </>
                )}
              </Pressable>

              {apiKey && (
                <Pressable
                  style={[styles.removeBtn, dynTypography.presetBtn]}
                  onPress={handleRemoveKey}>
                  <Ionicons name="trash-outline" size={Math.round(16 * buttonScale)} color="#ef4444" />
                  <Text style={[styles.removeBtnText, dynTypography.presetBtnText]}>Remove</Text>
                </Pressable>
              )}
            </View>

            {/* Guide: How to get TMDB Key */}
            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 14 }]} />
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>HOW TO GET YOUR API KEY</Text>
            <View style={styles.stepList}>
              <View style={styles.stepItem}>
                <Text style={[styles.stepNumber, { backgroundColor: colors.inputBg, color: colors.primary }]}>1</Text>
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Go to{' '}
                  <Text
                    style={[styles.bold, { color: colors.primary, textDecorationLine: 'underline' }]}
                    onPress={() => void Linking.openURL('https://www.themoviedb.org')}>
                    themoviedb.org
                  </Text>{' '}
                  and create an account.
                </Text>
              </View>

              <View style={styles.stepItem}>
                <Text style={[styles.stepNumber, { backgroundColor: colors.inputBg, color: colors.primary }]}>2</Text>
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Click your avatar in the top-right corner → <Text style={[styles.bold, { color: colors.text }]}>Settings</Text> →{' '}
                  <Text style={[styles.bold, { color: colors.text }]}>API</Text>.
                </Text>
              </View>

              <View style={styles.stepItem}>
                <Text style={[styles.stepNumber, { backgroundColor: colors.inputBg, color: colors.primary }]}>3</Text>
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Click <Text style={[styles.bold, { color: colors.text }]}>Create</Text> (choose Developer) and accept the terms.
                </Text>
              </View>

              <View style={styles.stepItem}>
                <Text style={[styles.stepNumber, { backgroundColor: colors.inputBg, color: colors.primary }]}>4</Text>
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Copy your <Text style={[styles.bold, { color: colors.text }]}>API Key (v3)</Text> or <Text style={[styles.bold, { color: colors.text }]}>API Read Access Token</Text> and paste it above.
                </Text>
              </View>

              <View style={styles.stepItem}>
                <Ionicons name="information-circle-outline" size={18} color={colors.primary} style={styles.stepInfoIcon} />
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Review TMDB&apos;s{' '}
                  <Text
                    style={[styles.bold, { color: colors.primary, textDecorationLine: 'underline' }]}
                    onPress={() => void Linking.openURL('https://www.themoviedb.org/api-terms-of-use')}>
                    API Terms of Use
                  </Text>{' '}
                  for usage guidelines.
                </Text>
              </View>
            </View>

            {/* 2. HARDCOVER */}
            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 18 }]} />
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>
              HARDCOVER (BOOKS & AUDIOBOOKS)
            </Text>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary, marginBottom: 8 }]}>
              Primary source for books and audiobooks.
            </Text>

            <View style={[styles.inputContainer, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <TextInput
                style={[styles.input, { color: colors.text, fontSize: 13 * textScale }]}
                placeholder="Paste your Hardcover API token..."
                placeholderTextColor={colors.textMuted}
                value={inputHardcoverToken}
                onChangeText={(text) => {
                  setCustomHardcoverToken(text);
                  setHardcoverTestResult(null);
                }}
                secureTextEntry={!showHardcoverToken}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Pressable
                style={styles.eyeBtn}
                onPress={() => setShowHardcoverToken(!showHardcoverToken)}>
                <Ionicons
                  name={showHardcoverToken ? 'eye-off-outline' : 'eye-outline'}
                  size={Math.round(18 * buttonScale)}
                  color={colors.textSecondary}
                />
              </Pressable>
            </View>

            {hardcoverQuota && (hardcoverApiToken || hardcoverQuota.dailyCount > 0) && (
              <View
                style={[
                  styles.testResultBox,
                  { backgroundColor: colors.primaryBg, marginBottom: 10 },
                ]}>
                <Ionicons name="speedometer-outline" size={Math.round(16 * textScale)} color={colors.primary} />
                <Text style={[styles.testResultText, { color: colors.text, fontSize: 12 * textScale }]}>
                  Today (this device): {hardcoverQuota.dailyCount.toLocaleString()} / {hardcoverQuota.dailyLimit.toLocaleString()} used • 60/min max
                </Text>
              </View>
            )}

            {hardcoverTestResult && (
              <View
                style={[
                  styles.testResultBox,
                  hardcoverTestResult.valid ? styles.testResultSuccess : styles.testResultError,
                ]}>
                <Ionicons
                  name={hardcoverTestResult.valid ? 'checkmark-circle' : 'alert-circle'}
                  size={Math.round(16 * textScale)}
                  color={hardcoverTestResult.valid ? '#22c55e' : '#ef4444'}
                />
                <Text
                  style={[
                    styles.testResultText,
                    { fontSize: 12 * textScale },
                    hardcoverTestResult.valid ? styles.testResultSuccessText : styles.testResultErrorText,
                  ]}>
                  {hardcoverTestResult.message}
                </Text>
              </View>
            )}

            <View style={styles.buttonRow}>
              <Pressable
                style={[styles.saveBtn, dynTypography.presetBtn, { backgroundColor: colors.primary }, isTestingHardcover && styles.btnDisabled]}
                onPress={handleSaveHardcoverToken}
                disabled={isTestingHardcover}>
                {isTestingHardcover ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <>
                    <Ionicons name="checkmark-sharp" size={Math.round(16 * buttonScale)} color="#ffffff" />
                    <Text style={[styles.saveBtnText, dynTypography.presetBtnText]}>Verify & Save Token</Text>
                  </>
                )}
              </Pressable>

              {hardcoverApiToken && (
                <Pressable
                  style={[styles.removeBtn, dynTypography.presetBtn]}
                  onPress={handleRemoveHardcoverToken}>
                  <Ionicons name="trash-outline" size={Math.round(16 * buttonScale)} color="#ef4444" />
                  <Text style={[styles.removeBtnText, dynTypography.presetBtnText]}>Remove</Text>
                </Pressable>
              )}
            </View>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 14 }]} />
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>HOW TO GET YOUR HARDCOVER TOKEN</Text>
            <View style={styles.stepList}>
              <View style={styles.stepItem}>
                <Text style={[styles.stepNumber, { backgroundColor: colors.inputBg, color: colors.primary }]}>1</Text>
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Sign in at{' '}
                  <Text
                    style={[styles.bold, { color: colors.primary, textDecorationLine: 'underline' }]}
                    onPress={() => void Linking.openURL('https://hardcover.app/account/api')}>
                    hardcover.app/account/api
                  </Text>
                  .
                </Text>
              </View>
              <View style={styles.stepItem}>
                <Text style={[styles.stepNumber, { backgroundColor: colors.inputBg, color: colors.primary }]}>2</Text>
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Copy your <Text style={[styles.bold, { color: colors.text }]}>Hardcover API Key</Text>.
                </Text>
              </View>
              <View style={styles.stepItem}>
                <Text style={[styles.stepNumber, { backgroundColor: colors.inputBg, color: colors.primary }]}>3</Text>
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Paste it above and tap <Text style={[styles.bold, { color: colors.text }]}>Verify & Save Token</Text>.
                </Text>
              </View>
              <View style={styles.stepItem}>
                <Ionicons name="information-circle-outline" size={18} color={colors.primary} style={styles.stepInfoIcon} />
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Standard accounts have daily API request limits. Visit{' '}
                  <Text
                    style={[styles.bold, { color: colors.primary, textDecorationLine: 'underline' }]}
                    onPress={() => void Linking.openURL('https://hardcover.app')}>
                    hardcover.app
                  </Text>{' '}
                  for quota and plan details.
                </Text>
              </View>
            </View>

            {/* 3. METRON */}
            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 18 }]} />
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>
              METRON (COMICS)
            </Text>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary, marginBottom: 8 }]}>
              Bearer API token from{' '}
              <Text
                style={[styles.bold, { color: colors.primary, textDecorationLine: 'underline' }]}
                onPress={() => void Linking.openURL('https://metron.cloud')}>
                metron.cloud
              </Text>{' '}
              for comic series, issues, cover art, and release dates.
            </Text>

            <View style={[styles.inputContainer, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <TextInput
                style={[styles.input, { color: colors.text, fontSize: 13 * textScale }]}
                placeholder="Paste your Metron API token..."
                placeholderTextColor={colors.textMuted}
                value={inputMetronToken}
                onChangeText={(text) => {
                  setCustomMetronToken(text);
                  setMetronTestResult(null);
                }}
                secureTextEntry={!showMetronToken}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Pressable
                style={styles.eyeBtn}
                onPress={() => setShowMetronToken(!showMetronToken)}>
                <Ionicons
                  name={showMetronToken ? 'eye-off-outline' : 'eye-outline'}
                  size={Math.round(18 * buttonScale)}
                  color={colors.textSecondary}
                />
              </Pressable>
            </View>

            {metronRateLimit?.sustainedLimit && metronRateLimit.sustainedRemaining !== null && (
              <View
                style={[
                  styles.testResultBox,
                  { backgroundColor: colors.primaryBg, marginBottom: 10 },
                ]}>
                <Ionicons name="speedometer-outline" size={Math.round(16 * textScale)} color={colors.primary} />
                <Text style={[styles.testResultText, { color: colors.text, fontSize: 12 * textScale }]}>
                  Daily quota: {metronRateLimit.sustainedRemaining.toLocaleString()} / {metronRateLimit.sustainedLimit.toLocaleString()} remaining
                  {metronRateLimit.burstLimit ? ` • ${metronRateLimit.burstLimit}/min burst` : ''}
                </Text>
              </View>
            )}

            {metronTestResult && (
              <View
                style={[
                  styles.testResultBox,
                  metronTestResult.valid ? styles.testResultSuccess : styles.testResultError,
                ]}>
                <Ionicons
                  name={metronTestResult.valid ? 'checkmark-circle' : 'alert-circle'}
                  size={Math.round(16 * textScale)}
                  color={metronTestResult.valid ? '#22c55e' : '#ef4444'}
                />
                <Text
                  style={[
                    styles.testResultText,
                    { fontSize: 12 * textScale },
                    metronTestResult.valid ? styles.testResultSuccessText : styles.testResultErrorText,
                  ]}>
                  {metronTestResult.message}
                </Text>
              </View>
            )}

            <View style={styles.buttonRow}>
              <Pressable
                style={[styles.saveBtn, dynTypography.presetBtn, { backgroundColor: colors.primary }, isTestingMetron && styles.btnDisabled]}
                onPress={handleSaveMetronToken}
                disabled={isTestingMetron}>
                {isTestingMetron ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <>
                    <Ionicons name="checkmark-sharp" size={Math.round(16 * buttonScale)} color="#ffffff" />
                    <Text style={[styles.saveBtnText, dynTypography.presetBtnText]}>Verify & Save Token</Text>
                  </>
                )}
              </Pressable>

              {metronApiToken && (
                <Pressable
                  style={[styles.removeBtn, dynTypography.presetBtn]}
                  onPress={handleRemoveMetronToken}>
                  <Ionicons name="trash-outline" size={Math.round(16 * buttonScale)} color="#ef4444" />
                  <Text style={[styles.removeBtnText, dynTypography.presetBtnText]}>Remove</Text>
                </Pressable>
              )}
            </View>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 14 }]} />
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>HOW TO GET YOUR METRON TOKEN</Text>
            <View style={styles.stepList}>
              <View style={styles.stepItem}>
                <Text style={[styles.stepNumber, { backgroundColor: colors.inputBg, color: colors.primary }]}>1</Text>
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Sign in at{' '}
                  <Text
                    style={[styles.bold, { color: colors.primary, textDecorationLine: 'underline' }]}
                    onPress={() => void Linking.openURL('https://metron.cloud')}>
                    metron.cloud
                  </Text>
                  .
                </Text>
              </View>
              <View style={styles.stepItem}>
                <Text style={[styles.stepNumber, { backgroundColor: colors.inputBg, color: colors.primary }]}>2</Text>
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Open your <Text style={[styles.bold, { color: colors.text }]}>Account / Profile</Text> page and generate or copy your <Text style={[styles.bold, { color: colors.text }]}>API Token</Text>.
                </Text>
              </View>
              <View style={styles.stepItem}>
                <Text style={[styles.stepNumber, { backgroundColor: colors.inputBg, color: colors.primary }]}>3</Text>
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Paste the token above and tap <Text style={[styles.bold, { color: colors.text }]}>Verify & Save Token</Text> to check connection and live quota.
                </Text>
              </View>
              <View style={styles.stepItem}>
                <Ionicons name="information-circle-outline" size={18} color={colors.primary} style={styles.stepInfoIcon} />
                <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  Standard accounts have per-minute and daily API limits. Visit{' '}
                  <Text
                    style={[styles.bold, { color: colors.primary, textDecorationLine: 'underline' }]}
                    onPress={() => void Linking.openURL('https://metron.cloud')}>
                    metron.cloud
                  </Text>{' '}
                  for current quota details.
                </Text>
              </View>
            </View>

            {/* 4. MANGAUPDATES */}
            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 18 }]} />
            <Text style={[styles.subControlLabel, dynTypography.subControlLabel, { color: colors.textSecondary }]}>
              MANGAUPDATES (MANGA)
            </Text>
            <Text style={[styles.cardDescription, dynTypography.cardDescription, { color: colors.textSecondary, marginBottom: 8 }]}>
              Manga, manhwa, and manhua metadata, chapters, volumes, and cover art from{' '}
              <Text
                style={[styles.bold, { color: colors.primary, textDecorationLine: 'underline' }]}
                onPress={() => void Linking.openURL('https://www.mangaupdates.com')}>
                mangaupdates.com
              </Text>
              .
            </Text>

            <View style={styles.toggleRow}>
              <View style={styles.toggleTextContainer}>
                <Text style={[styles.toggleLabel, { color: colors.text }]}>Enable MangaUpdates</Text>
                <Text style={[styles.toggleDescription, { color: colors.textSecondary }]}>
                  Include Manga in Discover using the public MangaUpdates API.
                </Text>
              </View>
              <Switch
                value={mangaUpdatesEnabled}
                onValueChange={(val) => {
                  triggerHaptic('selection');
                  void setMangaUpdatesEnabled(val);
                }}
                trackColor={{ false: '#334155', true: colors.primary }}
                thumbColor="#ffffff"
              />
            </View>

            {mangaUpdatesTestResult && (
              <View
                style={[
                  styles.testResultBox,
                  mangaUpdatesTestResult.valid ? styles.testResultSuccess : styles.testResultError,
                  { marginTop: 10 },
                ]}>
                <Ionicons
                  name={mangaUpdatesTestResult.valid ? 'checkmark-circle' : 'alert-circle'}
                  size={Math.round(16 * textScale)}
                  color={mangaUpdatesTestResult.valid ? '#22c55e' : '#ef4444'}
                />
                <Text
                  style={[
                    styles.testResultText,
                    { fontSize: 12 * textScale },
                    mangaUpdatesTestResult.valid ? styles.testResultSuccessText : styles.testResultErrorText,
                  ]}>
                  {mangaUpdatesTestResult.message}
                </Text>
              </View>
            )}

            <View style={[styles.buttonRow, { marginTop: 10 }]}>
              <Pressable
                style={[styles.saveBtn, dynTypography.presetBtn, { backgroundColor: colors.primary }, isTestingMangaUpdates && styles.btnDisabled]}
                onPress={handleTestMangaUpdatesConnection}
                disabled={isTestingMangaUpdates}>
                {isTestingMangaUpdates ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <>
                    <Ionicons name="checkmark-sharp" size={Math.round(16 * buttonScale)} color="#ffffff" />
                    <Text style={[styles.saveBtnText, dynTypography.presetBtnText]}>Test Connection</Text>
                  </>
                )}
              </Pressable>
            </View>

            <View style={[styles.stepItem, { marginTop: 12 }]}>
              <Ionicons name="information-circle-outline" size={18} color={colors.primary} style={styles.stepInfoIcon} />
              <Text style={[styles.stepText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                No account or API key is required for public metadata. Visit{' '}
                <Text
                  style={[styles.bold, { color: colors.primary, textDecorationLine: 'underline' }]}
                  onPress={() => void Linking.openURL('https://api.mangaupdates.com/')}>
                  api.mangaupdates.com
                </Text>{' '}
                for rate limits and usage guidelines.
              </Text>
            </View>
          </View>
        )}
      </View>

      {/* ============================================================== */}
      {/* 8. ABOUT SECTION */}
      {/* ============================================================== */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <Pressable
          style={styles.accordionHeader}
          onPress={() => toggleSection('about')}>
          <View style={styles.accordionLeft}>
            <View style={{ position: 'relative' }}>
              <Ionicons name="information-circle-outline" size={Math.round(20 * headerScale)} color={colors.primary} />
              {updateAvailable && (
                <View
                  style={[
                    styles.updateDotBadge,
                    { borderColor: colors.card },
                  ]}
                />
              )}
            </View>
            <View style={styles.accordionTextGroup}>
              <Text style={[styles.cardTitle, dynTypography.cardTitle, { color: colors.text }]}>About</Text>
              <Text
                style={[
                  styles.accordionSubtitle,
                  dynTypography.accordionSubtitle,
                  { color: updateAvailable ? '#ef4444' : colors.textSecondary },
                ]}>
                {updateAvailable && availableUpdate
                  ? `Version ${currentAppVersion} • Update v${availableUpdate.version} ready`
                  : `Version ${currentAppVersion} • Open Source`}
              </Text>
            </View>
          </View>
          <Ionicons
            name={expandedSections.about ? 'chevron-up' : 'chevron-down'}
            size={Math.round(18 * headerScale)}
            color={colors.textSecondary}
          />
        </Pressable>

        {expandedSections.about && (
          <View style={[styles.accordionContent, { borderTopColor: colors.cardBorder }]}>
            {/* App Info */}
            <View style={styles.appTitleBadgeRow}>
              <Text selectable style={[styles.infoTitle, { color: colors.text }]}>BingeLog</Text>
            </View>

            <Text selectable style={[styles.infoSub, { color: colors.textSecondary }]}>
              Media tracker for Movies, TV Shows, Books, Audiobooks, and Comics.
            </Text>

            <Text selectable style={[styles.infoAiCredit, { color: colors.textSecondary }]}>
              Crafted with Google DeepMind Antigravity & Gemini assistance as an independent personal tracking project.
            </Text>

            {/* In-App Updater (Android GitHub Releases) */}
            {isUpdaterSupported && (
              <View
                style={[
                  styles.updaterCard,
                  { backgroundColor: colors.cardSelected, borderColor: colors.cardBorder },
                ]}>
                {updateAvailable && availableUpdate ? (
                  <Pressable
                    style={({ pressed }) => [
                      styles.updateActionBtn,
                      {
                        backgroundColor: colors.primaryBg,
                        borderColor: colors.primary,
                        opacity: pressed ? 0.8 : 1,
                      },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      openUpdateModal();
                    }}>
                    <View style={styles.updateActionLeft}>
                      <View style={styles.updateDotInline} />
                      <View style={styles.updateActionTextCol}>
                        <Text style={[styles.updateActionTitle, { color: colors.text }]}>
                          Update Available (v{availableUpdate.version})
                        </Text>
                        <Text style={[styles.updateActionSub, { color: colors.textSecondary }]}>
                          Tap to view release notes, download, and install
                        </Text>
                      </View>
                    </View>
                    <Ionicons name="cloud-download-outline" size={18} color={colors.primary} />
                  </Pressable>
                ) : (
                  <Pressable
                    disabled={isCheckingUpdate}
                    style={({ pressed }) => [
                      styles.updateActionBtn,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.cardBorder,
                        opacity: pressed || isCheckingUpdate ? 0.75 : 1,
                      },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      void checkNow({ silent: false, openModalIfFound: true });
                    }}>
                    <View style={styles.updateActionLeft}>
                      {isCheckingUpdate ? (
                        <ActivityIndicator size="small" color={colors.primary} />
                      ) : (
                        <Ionicons name="refresh-outline" size={18} color={colors.primary} />
                      )}
                      <View style={styles.updateActionTextCol}>
                        <Text style={[styles.updateActionTitle, { color: colors.text }]}>
                          {isCheckingUpdate ? 'Checking for Updates...' : 'Check for Updates'}
                        </Text>
                        <Text
                          style={[
                            styles.updateActionSub,
                            {
                              color:
                                manualCheckStatus === 'error'
                                  ? '#f87171'
                                  : manualCheckStatus === 'up_to_date'
                                  ? '#10b981'
                                  : colors.textSecondary,
                            },
                          ]}>
                          {manualCheckStatus === 'error' && checkError
                            ? checkError
                            : manualCheckStatus === 'up_to_date'
                            ? `You are up to date (v${currentAppVersion})`
                            : lastCheckedAt
                            ? `Last checked ${formatDate(lastCheckedAt, dateFormat)}`
                            : 'Check GitHub Releases for a newer APK'}
                        </Text>
                      </View>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                  </Pressable>
                )}

                <View style={styles.autoCheckSection}>
                  <Text style={[styles.autoCheckLabel, { color: colors.textSecondary }]}>
                    Auto-Check Frequency
                  </Text>
                  <View style={styles.autoCheckPillsRow}>
                    {UPDATE_CHECK_INTERVAL_OPTIONS.map((opt) => {
                      const active = checkIntervalHours === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          style={({ pressed }) => [
                            styles.autoCheckPill,
                            {
                              backgroundColor: active ? colors.primaryBg : colors.card,
                              borderColor: active ? colors.primary : colors.cardBorder,
                              opacity: pressed ? 0.75 : 1,
                            },
                          ]}
                          onPress={() => {
                            triggerHaptic('selection');
                            void setCheckIntervalHours(opt.value);
                          }}>
                          <Text
                            style={[
                              styles.autoCheckPillText,
                              { color: active ? colors.primary : colors.textSecondary },
                            ]}>
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </View>
            )}

            {/* GitHub Project Link */}
            <Pressable
              style={({ pressed }) => [
                styles.githubButton,
                {
                  backgroundColor: colors.cardSelected,
                  borderColor: colors.cardBorder,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
              onPress={() => void Linking.openURL('https://github.com/bit-hero-333/BingeLog')}>
              <View style={[styles.githubIconBadge, { backgroundColor: colors.card }]}>
                <Ionicons name="logo-github" size={18} color={colors.text} />
              </View>
              <View style={styles.githubButtonTextCol}>
                <Text style={[styles.githubButtonTitle, { color: colors.text }]}>
                  GitHub Repository
                </Text>
                <Text style={[styles.githubButtonSub, { color: colors.textSecondary }]}>
                  bit-hero-333/BingeLog • Source & Releases
                </Text>
              </View>
              <Ionicons name="open-outline" size={16} color={colors.primary} />
            </Pressable>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 12 }]} />

            {/* TMDB Legal Attribution */}
            <View style={styles.tmdbAttributionHeader}>
              <Image
                source={require('@/assets/images/tmdb/tmdb-logo-short.png')}
                style={styles.tmdbLogoImage}
                contentFit="contain"
              />
            </View>

            <Text selectable style={[styles.tmdbLegalText, { color: colors.textSecondary }]}>
              This product uses the TMDB API but is not endorsed or certified by TMDB.
            </Text>

            <Text selectable style={[styles.tmdbMetaText, { color: colors.textMuted }]}>
              All movie and TV metadata, posters, backdrops, and cast information are provided courtesy of{' '}
              <Text
                style={{ color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' }}
                onPress={() => void Linking.openURL('https://www.themoviedb.org')}>
                The Movie Database (TMDB)
              </Text>
              .
            </Text>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, width: '100%', marginVertical: 12 }]} />

            {/* Hardcover Attribution */}
            <View style={styles.tmdbAttributionHeader}>
              <Image
                source={
                  isDark
                    ? require('@/assets/images/hardcover/hardcover-logo-dark.png')
                    : require('@/assets/images/hardcover/hardcover-logo-light.png')
                }
                style={styles.hardcoverLogoImage}
                contentFit="contain"
              />
            </View>

            <Text selectable style={[styles.tmdbMetaText, { color: colors.textMuted, marginTop: 2 }]}>
              Book and audiobook metadata provided by{' '}
              <Text
                style={{ color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' }}
                onPress={() => void Linking.openURL('https://hardcover.app')}>
                Hardcover
              </Text>
              . Support their independent platform via{' '}
              <Text
                style={{ color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' }}
                onPress={() => void Linking.openURL('https://hardcover.app/supporter')}>
                Hardcover Supporter
              </Text>
              .
            </Text>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, width: '100%', marginVertical: 12 }]} />

            {/* Metron Attribution */}
            <View style={styles.tmdbAttributionHeader}>
              <Image
                source={
                  isDark
                    ? require('@/assets/images/metron/metron-logo-dark.png')
                    : require('@/assets/images/metron/metron-logo-light.png')
                }
                style={styles.metronLogoImage}
                contentFit="contain"
              />
            </View>

            <Text selectable style={[styles.tmdbMetaText, { color: colors.textMuted, marginTop: 2 }]}>
              Comic metadata and cover images courtesy of{' '}
              <Text
                style={{ color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' }}
                onPress={() => void Linking.openURL('https://metron.cloud')}>
                Metron Project
              </Text>
              , licensed under{' '}
              <Text
                style={{ color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' }}
                onPress={() => {
                  triggerHaptic('selection');
                  setShowCcLicenseModal(true);
                }}>
                CC BY-SA 4.0
              </Text>
              . Support Metron on{' '}
              <Text
                style={{ color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' }}
                onPress={() => void Linking.openURL('https://opencollective.com/metron')}>
                Open Collective
              </Text>
              .
            </Text>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, width: '100%', marginVertical: 12 }]} />

            {/* MangaUpdates Attribution */}
            <View style={styles.tmdbAttributionHeader}>
              <Image
                source={require('@/assets/images/mangaupdates/mangaupdates-logo.png')}
                style={styles.mangaUpdatesLogoImage}
                contentFit="contain"
              />
            </View>

            <Text selectable style={[styles.tmdbMetaText, { color: colors.textMuted, marginTop: 2 }]}>
              Manga metadata and cover images provided by{' '}
              <Text
                style={{ color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' }}
                onPress={() => void Linking.openURL('https://www.mangaupdates.com')}>
                MangaUpdates
              </Text>
              .
            </Text>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, width: '100%', marginVertical: 12 }]} />

            <Text selectable style={[styles.flaticonAttributionText, { color: colors.textMuted, marginTop: 0 }]}>
              App icon:{' '}
              <Text
                style={{ color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' }}
                onPress={() => void Linking.openURL('https://www.flaticon.com/free-icons/watchlist')}>
                Watchlist icons created by Osama Wajid Khan - Flaticon
              </Text>
            </Text>

            <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, width: '100%', marginVertical: 12 }]} />

            <Text selectable style={[styles.disclaimerText, { color: colors.textMuted }]}>
              Independent hobby project. Not affiliated with, endorsed by, or associated with{' '}
              <Text
                style={{ color: colors.primary, textDecorationLine: 'underline' }}
                onPress={() => void Linking.openURL('https://www.themoviedb.org')}>
                TMDB
              </Text>
              ,{' '}
              <Text
                style={{ color: colors.primary, textDecorationLine: 'underline' }}
                onPress={() => void Linking.openURL('https://hardcover.app')}>
                Hardcover
              </Text>
              , the{' '}
              <Text
                style={{ color: colors.primary, textDecorationLine: 'underline' }}
                onPress={() => void Linking.openURL('https://metron.cloud')}>
                Metron Project
              </Text>
              , or{' '}
              <Text
                style={{ color: colors.primary, textDecorationLine: 'underline' }}
                onPress={() => void Linking.openURL('https://www.mangaupdates.com')}>
                MangaUpdates
              </Text>
              . Released under the{' '}
              <Text
                style={{ color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' }}
                onPress={() => {
                  triggerHaptic('selection');
                  setShowLicenseModal(true);
                }}>
                MIT License
              </Text>
              . All trademarks, logos, and copyrights belong to their respective owners.
            </Text>

            <Text selectable style={[styles.infoVersion, { color: colors.primary, fontSize: 11 * textScale }]}>
              Version {currentAppVersion} • Build 85 • Expo SDK 57
            </Text>
          </View>
        )}
      </View>

      {/* Device-to-Device Sync Modal */}
      <SyncModal
        visible={showSyncModal}
        onClose={() => setShowSyncModal(false)}
        onSyncComplete={() => {
          void AchievementsEngine.recordExtraStat('syncCount');
          void getStorageMetrics(trackedItems.length).then((metrics) => setStorageMetrics(metrics));
        }}
      />

      {/* Provider Details Sheet */}
      <EntityModal
        visible={!!selectedEntityForModal}
        entity={selectedEntityForModal}
        onClose={() => setSelectedEntityForModal(null)}
        onFilterInDiscover={(filter) => {
          setSelectedEntityForModal(null);
          router.push({
            pathname: '/(tabs)/discover',
            params: {
              filterType: filter.type,
              filterId: String(filter.id),
              filterName: filter.name,
            },
          });
        }}
      />

      {/* Color Wheel Accent Picker Modal */}
      <ColorWheelModal
        visible={showColorWheelModal}
        initialColor={
          typeof colors.primary === 'string'
            ? colors.primary
            : amoledAccent || accentOverride || '#a855f7'
        }
        onClose={() => setShowColorWheelModal(false)}
        onApply={(hex) => {
          setShowColorWheelModal(false);
          void setCustomAccent(hex);
        }}
      />

      {/* Local-Only Age Verification Birthdate Picker */}
      <DatePickerModal
        visible={showBirthdateModal}
        title="Verify Birthdate (18+)"
        initialDate={userBirthdate || undefined}
        dateFormat="YYYY-MM-DD"
        onClose={() => setShowBirthdateModal(false)}
        onSelectDate={(pickedIso) => {
          setShowBirthdateModal(false);
          const age = calculateAgeFromIsoDate(pickedIso);
          if (age !== null && age >= 18) {
            triggerHaptic('success');
            void setUserBirthdate(pickedIso).then(() => setMaturityFilterLevel('show_all'));
          } else {
            triggerHaptic('warning');
            Alert.alert(
              'Age Requirement',
              'You must be at least 18 years old to unlock Show All.'
            );
          }
        }}
        onClearDate={
          userBirthdate
            ? () => {
                setShowBirthdateModal(false);
                void setUserBirthdate(null);
              }
            : undefined
        }
      />

      {/* Global Strategy Selection Modal */}
      <Modal
        visible={showTimingStrategyModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowTimingStrategyModal(false)}>
        <View style={styles.dialogOverlay}>
          <Pressable style={styles.backdrop} onPress={() => setShowTimingStrategyModal(false)} />
          <View style={[styles.strategySheet, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={[styles.strategyHeader, { borderBottomColor: colors.divider }]}>
              <Text style={[styles.strategyHeaderTitle, { color: colors.text }]}>Default Alert Strategy</Text>
              <Pressable onPress={() => setShowTimingStrategyModal(false)} hitSlop={8}>
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView style={styles.strategyScroll} showsVerticalScrollIndicator={false}>
              {NOTIFICATION_TIMING_CONFIGS.map((config) => {
                const isSelected = currentGlobalTimingConfig.id === config.id;
                return (
                  <Pressable
                    key={config.id}
                    style={[
                      styles.strategyOptionItem,
                      { borderBottomColor: colors.divider },
                      isSelected && { backgroundColor: colors.cardSelected },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      void setNotificationTiming(config.id);
                      setShowTimingStrategyModal(false);
                    }}>
                    <View style={{ flex: 1, paddingRight: 12 }}>
                      <Text style={[styles.strategyOptionTitle, { color: isSelected ? colors.primary : colors.text }]}>
                        {config.label}
                      </Text>
                      <Text style={[styles.strategyOptionDesc, { color: colors.textSecondary }]}>
                        {config.description}
                      </Text>
                    </View>
                    {isSelected ? (
                      <Ionicons name="checkmark-circle" size={20} color={colors.primary} />
                    ) : (
                      <Ionicons name="ellipse-outline" size={20} color={colors.cardBorder} />
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Unified Restore Backup Modal */}
      <Modal
        visible={showRestoreModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowRestoreModal(false)}>
        <View style={styles.dialogOverlay}>
          <Pressable style={styles.backdrop} onPress={() => setShowRestoreModal(false)} />
          <View style={[styles.strategySheet, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={[styles.strategyHeader, { borderBottomColor: colors.divider }]}>
              <Text style={[styles.strategyHeaderTitle, { color: colors.text }]}>Restore Watchlist Backup</Text>
              <Pressable onPress={() => setShowRestoreModal(false)} hitSlop={8}>
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>

            <View style={{ padding: 14, gap: 10 }}>
              <Pressable
                style={({ pressed }) => [
                  {
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    padding: 14,
                    borderRadius: 12,
                    borderWidth: 1,
                    backgroundColor: colors.primaryBg,
                    borderColor: colors.primary,
                  },
                  pressed && { opacity: 0.8 },
                ]}
                onPress={() => void handleImportBackup()}>
                <Ionicons name="folder-open-outline" size={22} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.primary, fontSize: 14, fontWeight: '700', includeFontPadding: false }}>
                    Choose Backup File...
                  </Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 11.5, marginTop: 2 }}>
                    Select a saved .json backup file from your device Files app
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.primary} />
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  {
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    padding: 14,
                    borderRadius: 12,
                    borderWidth: 1,
                    backgroundColor: colors.inputBg,
                    borderColor: colors.cardBorder,
                  },
                  !autoBackupInfo?.latestExists && { opacity: 0.5 },
                  pressed && autoBackupInfo?.latestExists && { opacity: 0.8 },
                ]}
                disabled={!autoBackupInfo?.latestExists}
                onPress={() => void handleRestoreAutoBackupSnapshot('latest')}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={22}
                  color={autoBackupInfo?.latestExists ? '#10b981' : colors.textMuted}
                />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontSize: 14, fontWeight: '700', includeFontPadding: false }}>
                    Auto-Backup (Latest)
                  </Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 11.5, marginTop: 2 }}>
                    {autoBackupInfo?.latestExists
                      ? `${autoBackupInfo.latestItemCount} items${
                          autoBackupInfo.latestSavedAt
                            ? ` • ${formatDate(autoBackupInfo.latestSavedAt, dateFormat)} ${formatTimeWithSeconds(autoBackupInfo.latestSavedAt, timeFormat)}`
                            : ''
                        }`
                      : 'No local auto-backup saved yet'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
              </Pressable>

              {autoBackupInfo?.prevExists && (
                <Pressable
                  style={({ pressed }) => [
                    {
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      padding: 14,
                      borderRadius: 12,
                      borderWidth: 1,
                      backgroundColor: colors.inputBg,
                      borderColor: colors.cardBorder,
                    },
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => void handleRestoreAutoBackupSnapshot('prev')}>
                  <Ionicons name="time-outline" size={22} color={colors.primary} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontSize: 14, fontWeight: '700', includeFontPadding: false }}>
                      Auto-Backup (Previous)
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 11.5, marginTop: 2 }}>
                      {`${autoBackupInfo.prevItemCount} items${
                        autoBackupInfo.prevSavedAt
                          ? ` • ${formatDate(autoBackupInfo.prevSavedAt, dateFormat)} ${formatTimeWithSeconds(autoBackupInfo.prevSavedAt, timeFormat)}`
                          : ''
                      }`}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
                </Pressable>
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* MIT License Modal */}
      <Modal
        visible={showLicenseModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowLicenseModal(false)}>
        <View style={styles.dialogOverlay}>
          <Pressable style={styles.backdrop} onPress={() => setShowLicenseModal(false)} />
          <View style={[styles.strategySheet, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={[styles.strategyHeader, { borderBottomColor: colors.divider }]}>
              <Text style={[styles.strategyHeaderTitle, { color: colors.text }]}>MIT License</Text>
              <Pressable onPress={() => setShowLicenseModal(false)} hitSlop={8}>
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ padding: 16, gap: 12 }}>
              <Text selectable style={{ color: colors.text, fontSize: 13, fontWeight: '700' }}>
                MIT License — Copyright (c) 2026 BingeLog Contributors
              </Text>
              <Text selectable style={{ color: colors.textSecondary, fontSize: 12.5, lineHeight: 19 }}>
                Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the &quot;Software&quot;), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
              </Text>
              <Text selectable style={{ color: colors.textSecondary, fontSize: 12.5, lineHeight: 19 }}>
                The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
              </Text>
              <Text selectable style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18, fontWeight: '600' }}>
                THE SOFTWARE IS PROVIDED &quot;AS IS&quot;, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
              </Text>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* CC BY-SA 4.0 License Modal */}
      <Modal
        visible={showCcLicenseModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowCcLicenseModal(false)}>
        <View style={styles.dialogOverlay}>
          <Pressable style={styles.backdrop} onPress={() => setShowCcLicenseModal(false)} />
          <View style={[styles.strategySheet, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={[styles.strategyHeader, { borderBottomColor: colors.divider }]}>
              <Text style={[styles.strategyHeaderTitle, { color: colors.text }]}>CC BY-SA 4.0 License</Text>
              <Pressable onPress={() => setShowCcLicenseModal(false)} hitSlop={8}>
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ padding: 16, gap: 12 }}>
              <Text selectable style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>
                {CC_BY_SA_4_LEGAL_CODE}
              </Text>
              <View style={{ borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 12, gap: 8 }}>
                <Pressable
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
                  onPress={() => {
                    triggerHaptic('selection');
                    void Linking.openURL('https://creativecommons.org/licenses/by-sa/4.0/legalcode.en');
                  }}>
                  <Ionicons name="open-outline" size={14} color={colors.primary} />
                  <Text style={{ color: colors.primary, fontSize: 12.5, fontWeight: '700', textDecorationLine: 'underline' }}>
                    Official Legal Code
                  </Text>
                </Pressable>
                <Pressable
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
                  onPress={() => {
                    triggerHaptic('selection');
                    void Linking.openURL('https://creativecommons.org/legal-code-errata/');
                  }}>
                  <Ionicons name="open-outline" size={14} color={colors.primary} />
                  <Text style={{ color: colors.primary, fontSize: 12.5, fontWeight: '700', textDecorationLine: 'underline' }}>
                    Legal Code Errata
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  dropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 6,
  },
  dropdownTriggerTitle: {
    fontWeight: '700',
  },
  dropdownTriggerDesc: {
    fontSize: 11.5,
    marginTop: 2,
    lineHeight: 16,
  },
  strategyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  strategyHeaderTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  strategySheet: {
    width: '90%',
    maxHeight: '80%',
    borderRadius: 16,
    borderWidth: 1,
    paddingBottom: 16,
    overflow: 'hidden',
  },
  strategyScroll: {
    maxHeight: 460,
  },
  strategyOptionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  strategyOptionTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  strategyOptionDesc: {
    fontSize: 11.5,
    marginTop: 2,
    lineHeight: 15,
  },

  container: {
    flex: 1,
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 40,
    gap: 16,
  },
  card: {
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
  },
  topActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
    marginBottom: 4,
  },
  settingsOverviewText: {
    fontSize: 12,
    fontWeight: '500',
    flex: 1,
  },
  toggleAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
  },
  toggleAllBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  accordionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  accordionTextGroup: {
    flex: 1,
  },
  accordionSubtitle: {
    fontSize: 12,
    marginTop: 2,
    fontWeight: '500',
  },
  accordionRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  accordionContent: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: 1,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  cardDescription: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 14,
  },
  cardDivider: {
    height: 1,
    marginVertical: 14,
  },
  subControlLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  modeSegmentContainer: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 4,
    gap: 6,
  },
  modeSegmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    borderRadius: 8,
  },
  modeSegmentBtnActive: {},
  modeSegmentText: {
    fontSize: 13,
    fontWeight: '700',
  },
  presetsGrid: {
    gap: 8,
  },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 12,
  },
  presetColorPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    width: 32,
    height: 32,
    position: 'relative',
    justifyContent: 'center',
  },
  presetBgDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  presetAccentDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    position: 'absolute',
    right: 0,
    bottom: 0,
    borderWidth: 1.5,
    borderColor: '#ffffff',
  },
  presetChipContent: {
    flex: 1,
  },
  presetChipLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
  presetChipDesc: {
    fontSize: 11,
    marginTop: 2,
  },
  accentPaletteScroll: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 6,
  },
  paletteCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paletteCircleChosen: {
    borderWidth: 3,
    borderColor: '#ffffff',
  },
  themeLivePreviewBox: {
    marginTop: 16,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
  },
  previewHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  previewToggleModeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  previewToggleModeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  previewComponentsColumn: {
    gap: 10,
  },
  sampleMediaCardPreview: {
    flexDirection: 'row',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    gap: 10,
    alignItems: 'center',
  },
  samplePosterThumb: {
    width: 36,
    height: 50,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sampleMediaInfo: {
    flex: 1,
  },
  sampleMediaTitle: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  sampleBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sampleStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  sampleStatusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  sampleRatingTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sampleRatingText: {
    fontSize: 11,
    fontWeight: '600',
  },
  sampleButtonsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  samplePrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  samplePrimaryBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  sampleSecondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  sampleSecondaryBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  resetThemeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 14,
    paddingVertical: 8,
  },
  resetThemeBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  presetButtonsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 1,
  },
  presetBtnActive: {},
  presetBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  presetBtnTextActive: {
    color: '#ffffff',
    fontWeight: '700',
  },
  sliderControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  sliderInfo: {
    flex: 1,
    flexShrink: 1,
    marginRight: 12,
  },
  sliderTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  sliderDesc: {
    fontSize: 11,
    marginTop: 2,
  },
  sliderValueText: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 3,
  },
  stepperBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    padding: 3,
    gap: 6,
  },
  stepBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnDisabled: {
    opacity: 0.3,
  },
  stepLevelPipContainer: {
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 4,
  },
  stepPip: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  stepPipActive: {},
  previewBox: {
    marginTop: 14,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
  },
  previewBoxTitle: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 10,
  },
  previewTagRow: {
    flexDirection: 'row',
    marginBottom: 8,
  },
  sampleTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  sampleTagText: {
    fontWeight: '600',
  },
  sampleSynopsis: {
    lineHeight: 18,
    marginBottom: 10,
  },
  sampleCastCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  sampleCastAvatar: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  sampleCastName: {
    fontSize: 11,
    fontWeight: '600',
  },
  sampleSeasonHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 8,
  },
  sampleSeasonHeaderText: {
    fontWeight: '700',
    flex: 1,
  },
  sampleSeasonMeta: {
    fontSize: 11,
  },
  sampleEpisodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopWidth: 1,
    paddingTop: 8,
  },
  sampleCheckbox: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  sampleStillThumb: {
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sampleEpisodeText: {
    flex: 1,
    fontWeight: '600',
  },
  sampleBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  sampleBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  toggleTextContainer: {
    flex: 1,
    marginRight: 16,
  },
  toggleLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  toggleDescription: {
    fontSize: 12,
    marginTop: 2,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  input: {
    flex: 1,
    height: 44,
    fontSize: 13,
  },
  eyeBtn: {
    padding: 6,
  },
  testResultBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 10,
    borderRadius: 8,
    marginBottom: 12,
  },
  testResultSuccess: {
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
  },
  testResultError: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
  },
  testResultText: {
    fontSize: 12,
    flex: 1,
  },
  testResultSuccessText: {
    color: '#22c55e',
  },
  testResultErrorText: {
    color: '#ef4444',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  saveBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  btnDisabled: {
    opacity: 0.6,
  },
  saveBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  removeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#ef4444',
  },
  removeBtnText: {
    color: '#ef4444',
    fontSize: 13,
    fontWeight: '600',
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  stepList: {
    gap: 10,
  },
  stepItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  stepNumber: {
    width: 20,
    height: 20,
    borderRadius: 10,
    textAlign: 'center',
    lineHeight: 20,
    fontSize: 11,
    fontWeight: '700',
  },
  stepInfoIcon: {
    width: 20,
    textAlign: 'center',
    marginTop: 1,
  },
  stepText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
  bold: {
    fontWeight: '700',
  },
  dataRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  dataLabel: {
    fontSize: 14,
  },
  dataValue: {
    fontSize: 16,
    fontWeight: '700',
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#ef4444',
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
  },
  clearBtnText: {
    color: '#ef4444',
    fontSize: 14,
    fontWeight: '700',
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  cardHeaderWithAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  refreshStorageBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deviceStorageBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 10,
    marginBottom: 4,
  },
  deviceStorageHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  deviceStorageLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  deviceStorageTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  deviceStoragePercent: {
    fontSize: 12,
    fontWeight: '600',
  },
  storageBarTrack: {
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
    width: '100%',
    marginBottom: 8,
  },
  storageBarFill: {
    height: '100%',
    borderRadius: 4,
  },
  deviceStorageFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  deviceStorageFootText: {
    fontSize: 11,
  },
  breakdownContainer: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    marginTop: 6,
    marginBottom: 10,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderBottomWidth: 1,
  },
  breakdownIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  breakdownTextWrap: {
    flex: 1,
  },
  breakdownTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  breakdownSubtitle: {
    fontSize: 11,
    marginTop: 2,
  },
  breakdownSize: {
    fontSize: 13,
    fontWeight: '700',
    marginLeft: 8,
  },
  clearCacheBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 4,
  },
  clearCacheBtnText: {
    fontSize: 13,
    fontWeight: '700',
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  backupDesc: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 4,
    marginBottom: 10,
  },
  backupButtonsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  backupBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  backupBtnText: {
    fontSize: 13,
    fontWeight: '700',
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  infoCard: {
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    alignItems: 'center',
  },
  tmdbAttributionHeader: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    marginBottom: 6,
  },
  tmdbLogoImage: {
    width: 140,
    height: 20,
  },
  hardcoverLogoImage: {
    width: 156,
    height: 26,
  },
  metronLogoImage: {
    width: 152,
    height: 43,
  },
  mangaUpdatesLogoImage: {
    width: 40,
    height: 40,
    borderRadius: 8,
  },
  tmdbLegalText: {
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    fontWeight: '600',
    paddingHorizontal: 8,
  },
  tmdbMetaText: {
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    paddingHorizontal: 8,
    marginTop: 6,
  },
  appTitleBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  vibeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    borderWidth: 1,
  },
  vibeBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  infoTitle: {
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  infoSub: {
    fontSize: 12,
    marginTop: 4,
    textAlign: 'center',
  },
  infoAiCredit: {
    fontSize: 11,
    lineHeight: 16,
    marginTop: 6,
    textAlign: 'center',
    fontStyle: 'italic',
    paddingHorizontal: 8,
  },
  disclaimerText: {
    fontSize: 10,
    lineHeight: 15,
    textAlign: 'center',
    paddingHorizontal: 6,
  },
  infoVersion: {
    fontSize: 11,
    marginTop: 10,
    fontWeight: '700',
    textAlign: 'center',
    alignSelf: 'center',
    width: '100%',
  },
  githubButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    width: '100%',
  },
  githubIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  githubButtonTextCol: {
    flex: 1,
  },
  githubButtonTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  githubButtonSub: {
    fontSize: 11,
    marginTop: 1,
  },
  updateDotBadge: {
    position: 'absolute',
    top: -1,
    right: -2,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#ef4444',
    borderWidth: 1.5,
  },
  updaterCard: {
    width: '100%',
    marginTop: 12,
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    gap: 10,
  },
  updateActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  updateActionLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  updateDotInline: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#ef4444',
  },
  updateActionTextCol: {
    flex: 1,
  },
  updateActionTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  updateActionSub: {
    fontSize: 11,
    marginTop: 1,
  },
  autoCheckSection: {
    gap: 6,
  },
  autoCheckLabel: {
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 2,
  },
  autoCheckPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  autoCheckPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  autoCheckPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  flaticonAttributionText: {
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    paddingHorizontal: 8,
    marginTop: 8,
  },
  hapticDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    height: 14,
  },
  hapticDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  hapticHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  hapticHintText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
  },
  dateFormatList: {
    gap: 8,
    marginTop: 6,
  },
  dateFormatOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  dateFormatTextContainer: {
    flex: 1,
    marginRight: 10,
  },
  dateFormatTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 3,
  },
  dateFormatName: {
    fontSize: 14,
    fontWeight: '700',
  },
  dateFormatBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  dateFormatBadgeText: {
    fontSize: 10,
    fontWeight: '600',
  },
  dateFormatSample: {
    fontSize: 12,
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncDeviceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  syncDeviceBtnTextWrap: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
  },
  syncDeviceBtnTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  syncDeviceBtnSub: {
    fontSize: 11,
    marginTop: 2,
  },
  regionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  regionChipCode: {
    fontSize: 12,
    fontWeight: '700',
  },
  regionChipName: {
    fontSize: 12,
  },
  tzRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  tzLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  tzId: {
    fontSize: 11,
    marginTop: 2,
  },
  notifPermBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 12,
    gap: 10,
  },
  notifPermTextWrap: {
    flex: 1,
  },
  notifPermTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  notifPermDesc: {
    fontSize: 11,
    marginTop: 2,
  },
  notifPermBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  notifPermBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  notifSummaryCard: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 14,
    gap: 6,
  },
  notifSummaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  notifSummaryTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  notifSummaryDesc: {
    fontSize: 12,
    lineHeight: 17,
  },
  refreshRemindersBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  refreshRemindersBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  testNotifBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 4,
  },
  testNotifBtnText: {
    fontSize: 13,
    fontWeight: '700',
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  notifAdvanceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
    marginBottom: 6,
  },
  notifAdvanceChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  notifAdvanceChipActive: {
    borderWidth: 1.5,
  },
  notifAdvanceChipText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  notifGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
    marginBottom: 6,
  },
  notifHourChip: {
    width: '31%',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  notifHourChipActive: {
    borderWidth: 1.5,
  },
  notifHourChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  notifHourChipSub: {
    fontSize: 9.5,
    marginTop: 2,
  },
  notifStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 6,
  },
  notifStepperLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  notifStepperWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  notifStepperBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifStepperDisplay: {
    minWidth: 70,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  notifStepperText: {
    fontSize: 13,
    fontWeight: '700',
  },
  settingsCustomTimeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 6,
  },
  settingsCustomTimeCardActive: {
    borderWidth: 1.5,
  },
  settingsCustomTimeInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  settingsCustomTimeLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  settingsCustomTimeSub: {
    fontSize: 11,
    marginTop: 1,
  },
  settingsTimeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  settingsTimeBadgeText: {
    fontSize: 13,
    fontWeight: '700',
  },
  dialogOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  customDaysDialog: {
    width: '84%',
    maxWidth: 340,
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
  },
  customDaysTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 6,
  },
  customDaysDesc: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  customDaysInput: {
    borderWidth: 1.5,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 20,
  },
  dialogButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
  },
  dialogBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
  dialogBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  providerStrategyRow: {
    gap: 8,
    marginBottom: 8,
  },
  strategyBtn: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    gap: 4,
  },
  strategyRadioRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  radioDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  strategyBtnTitle: {
    fontWeight: '700',
  },
  strategyBtnDesc: {
    paddingLeft: 26,
  },
  streamingRegionOptionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  regionStrategyPill: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
  },
  regionStrategyPillText: {
    fontWeight: '700',
  },
  customRegionContainer: {
    marginTop: 8,
    marginBottom: 8,
  },
  customRegionLabel: {
    fontWeight: '700',
    marginBottom: 8,
    letterSpacing: 0.5,
  },
  regionPillsScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 4,
  },
  subSectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  subControlSubtext: {
    marginTop: 2,
  },
  quickSelectActions: {
    flexDirection: 'row',
    gap: 6,
  },
  smallActionBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
  },
  smallActionBtnText: {
    fontWeight: '700',
  },
  providersGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  providerSelectCard: {
    width: '31%',
    flexGrow: 1,
    padding: 8,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    gap: 6,
  },
  providerCardHeader: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  providerGridLogo: {
    width: 32,
    height: 32,
    borderRadius: 8,
  },
  providerCheckbox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  providerGridName: {
    fontWeight: '600',
    textAlign: 'center',
  },
  providerScopeTabsRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 10,
    flexWrap: 'wrap',
  },
  providerScopeTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  providerScopeTabText: {
    fontWeight: '700',
  },
  providerSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 10,
  },
  providerSearchInput: {
    flex: 1,
    padding: 0,
  },
  providerHoldHint: {
    textAlign: 'center',
    marginTop: 10,
    fontStyle: 'italic',
  },
});


