import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DownloadTask } from 'expo-file-system';
import {
  AppUpdateInfo,
  ENABLE_IN_APP_UPDATER,
  UpdateCheckIntervalHours,
  UpdateDownloadProgress,
  checkForGitHubUpdate,
  cleanupCachedApks,
  compareSemver,
  createApkDownload,
  getCachedApkFile,
  getCurrentAppVersion,
  installApkFile,
} from '@/services/updateService';

const STORAGE_KEY_INTERVAL_HOURS = '@pmt_update_check_interval_hours';
const STORAGE_KEY_LAST_CHECKED_AT = '@pmt_update_last_checked_at';
const STORAGE_KEY_CACHED_INFO = '@pmt_update_cached_info';

const VALID_INTERVALS = new Set<number>([-1, 0, 6, 12, 24, 72, 168]);

export type ManualUpdateCheckStatus = 'idle' | 'up_to_date' | 'update_found' | 'error';

interface UpdateContextType {
  isUpdaterSupported: boolean;
  availableUpdate: AppUpdateInfo | null;
  updateAvailable: boolean;
  isCheckingUpdate: boolean;
  lastCheckedAt: string | null;
  checkError: string | null;
  manualCheckStatus: ManualUpdateCheckStatus;
  checkIntervalHours: UpdateCheckIntervalHours;
  setCheckIntervalHours: (hours: UpdateCheckIntervalHours) => Promise<void>;
  checkNow: (opts?: { silent?: boolean; openModalIfFound?: boolean }) => Promise<AppUpdateInfo | null>;
  isModalVisible: boolean;
  openUpdateModal: () => void;
  closeUpdateModal: () => void;
  isDownloading: boolean;
  downloadProgress: UpdateDownloadProgress | null;
  downloadError: string | null;
  isApkReadyToInstall: boolean;
  startDownloadAndInstall: () => Promise<void>;
  cancelDownload: () => void;
}

const UpdateContext = createContext<UpdateContextType | undefined>(undefined);

export function UpdateProvider({ children }: { children: React.ReactNode }) {
  const isUpdaterSupported = ENABLE_IN_APP_UPDATER && Platform.OS === 'android';

  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateInfo | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState<boolean>(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [manualCheckStatus, setManualCheckStatus] = useState<ManualUpdateCheckStatus>('idle');
  const [checkIntervalHours, setCheckIntervalHoursState] = useState<UpdateCheckIntervalHours>(12);

  const [isModalVisible, setIsModalVisible] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<boolean>(false);
  const [downloadProgress, setDownloadProgress] = useState<UpdateDownloadProgress | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [isApkReadyToInstall, setIsApkReadyToInstall] = useState<boolean>(false);

  const activeTaskRef = useRef<DownloadTask | null>(null);
  const checkInFlightRef = useRef<boolean>(false);
  const isCancelledRef = useRef<boolean>(false);

  const syncReadyState = useCallback((update: AppUpdateInfo | null) => {
    if (!update) {
      setIsApkReadyToInstall(false);
      return;
    }
    setIsApkReadyToInstall(getCachedApkFile(update) !== null);
  }, []);

  const checkNow = useCallback(
    async (opts?: { silent?: boolean; openModalIfFound?: boolean }): Promise<AppUpdateInfo | null> => {
      if (!isUpdaterSupported) return null;
      if (checkInFlightRef.current) return null;

      const silent = Boolean(opts?.silent);
      const openModalIfFound = Boolean(opts?.openModalIfFound);
      checkInFlightRef.current = true;
      setIsCheckingUpdate(true);
      if (!silent) {
        setCheckError(null);
      }

      try {
        const result = await checkForGitHubUpdate();
        setLastCheckedAt(result.checkedAt);
        await AsyncStorage.setItem(STORAGE_KEY_LAST_CHECKED_AT, result.checkedAt);

        if (result.hasUpdate && result.update) {
          setAvailableUpdate(result.update);
          syncReadyState(result.update);
          setCheckError(null);
          await AsyncStorage.setItem(STORAGE_KEY_CACHED_INFO, JSON.stringify(result.update));
          cleanupCachedApks(result.update.apkName);
          if (!silent) {
            setManualCheckStatus('update_found');
          }
          if (openModalIfFound) {
            setDownloadError(null);
            setIsModalVisible(true);
          }
          return result.update;
        }

        setAvailableUpdate(null);
        setIsApkReadyToInstall(false);
        setCheckError(null);
        await AsyncStorage.removeItem(STORAGE_KEY_CACHED_INFO);
        cleanupCachedApks();
        if (!silent) {
          setManualCheckStatus('up_to_date');
        }
        return null;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to check for updates.';
        if (!silent) {
          setCheckError(message);
          setManualCheckStatus('error');
        }
        return null;
      } finally {
        checkInFlightRef.current = false;
        setIsCheckingUpdate(false);
      }
    },
    [isUpdaterSupported, syncReadyState]
  );

  // Initialize updater state on mount and run background auto-check if due
  useEffect(() => {
    if (!isUpdaterSupported) return;

    let mounted = true;
    const init = async () => {
      try {
        const [intervalRaw, lastRaw, cachedRaw] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEY_INTERVAL_HOURS),
          AsyncStorage.getItem(STORAGE_KEY_LAST_CHECKED_AT),
          AsyncStorage.getItem(STORAGE_KEY_CACHED_INFO),
        ]);

        if (!mounted) return;

        let parsedInterval: UpdateCheckIntervalHours = 12;
        if (intervalRaw !== null) {
          const num = Number(intervalRaw);
          if (VALID_INTERVALS.has(num)) {
            parsedInterval = num as UpdateCheckIntervalHours;
          }
        }
        setCheckIntervalHoursState(parsedInterval);

        if (lastRaw) {
          setLastCheckedAt(lastRaw);
        }

        const currentVersion = getCurrentAppVersion();
        let validCached: AppUpdateInfo | null = null;
        if (cachedRaw) {
          try {
            const parsed = JSON.parse(cachedRaw) as AppUpdateInfo;
            if (
              parsed &&
              typeof parsed.version === 'string' &&
              typeof parsed.apkUrl === 'string' &&
              compareSemver(parsed.version, currentVersion) > 0
            ) {
              validCached = parsed;
            }
          } catch {
            // Ignore malformed cached payload
          }
        }

        if (validCached) {
          setAvailableUpdate(validCached);
          syncReadyState(validCached);
          cleanupCachedApks(validCached.apkName);
        } else {
          await AsyncStorage.removeItem(STORAGE_KEY_CACHED_INFO);
          cleanupCachedApks();
        }

        // Trigger silent check on startup when configured interval has elapsed
        if (parsedInterval !== -1) {
          const lastTs = lastRaw ? Date.parse(lastRaw) : NaN;
          const elapsedMs = Number.isFinite(lastTs) ? Date.now() - lastTs : Infinity;
          const thresholdMs = parsedInterval * 3600 * 1000;
          if (parsedInterval === 0 || elapsedMs >= thresholdMs) {
            void checkNow({ silent: true });
          }
        }
      } catch {
        // Non-blocking startup initialization
      }
    };

    void init();

    return () => {
      mounted = false;
    };
  }, [isUpdaterSupported, checkNow, syncReadyState]);

  const setCheckIntervalHours = useCallback(async (hours: UpdateCheckIntervalHours) => {
    setCheckIntervalHoursState(hours);
    try {
      await AsyncStorage.setItem(STORAGE_KEY_INTERVAL_HOURS, String(hours));
    } catch {
      // Best-effort persistence
    }
  }, []);

  const openUpdateModal = useCallback(() => {
    if (!isUpdaterSupported || !availableUpdate) return;
    setDownloadError(null);
    syncReadyState(availableUpdate);
    setIsModalVisible(true);
  }, [isUpdaterSupported, availableUpdate, syncReadyState]);

  const closeUpdateModal = useCallback(() => {
    setIsModalVisible(false);
  }, []);

  const startDownloadAndInstall = useCallback(async () => {
    if (!isUpdaterSupported || !availableUpdate || isDownloading) return;

    setDownloadError(null);

    const existingFile = getCachedApkFile(availableUpdate);
    if (existingFile) {
      try {
        setIsApkReadyToInstall(true);
        await installApkFile(existingFile);
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to open Android installer.';
        setDownloadError(msg);
        return;
      }
    }

    isCancelledRef.current = false;
    setIsDownloading(true);
    setDownloadProgress({
      bytesWritten: 0,
      totalBytes: availableUpdate.apkSize || 0,
      percent: 0,
    });

    const { task, destFile } = createApkDownload(availableUpdate, (progress) => {
      setDownloadProgress(progress);
    });
    activeTaskRef.current = task;

    try {
      const downloaded = await task.downloadAsync();
      activeTaskRef.current = null;

      if (isCancelledRef.current || !downloaded) {
        if (destFile.exists) {
          try {
            destFile.delete();
          } catch {
            // Ignore cleanup failure
          }
        }
        setIsDownloading(false);
        setDownloadProgress(null);
        return;
      }

      setIsDownloading(false);
      setIsApkReadyToInstall(true);
      setDownloadProgress({
        bytesWritten: downloaded.size || availableUpdate.apkSize || 0,
        totalBytes: downloaded.size || availableUpdate.apkSize || 0,
        percent: 100,
      });

      await installApkFile(downloaded);
    } catch (err) {
      activeTaskRef.current = null;
      if (destFile.exists) {
        try {
          destFile.delete();
        } catch {
          // Ignore partial download cleanup failure
        }
      }
      setIsDownloading(false);
      setDownloadProgress(null);
      syncReadyState(availableUpdate);
      if (!isCancelledRef.current) {
        const msg = err instanceof Error ? err.message : 'Download failed. Please try again.';
        setDownloadError(msg);
      }
    }
  }, [isUpdaterSupported, availableUpdate, isDownloading, syncReadyState]);

  const cancelDownload = useCallback(() => {
    isCancelledRef.current = true;
    try {
      activeTaskRef.current?.cancel();
    } catch {
      // Ignore cancel errors
    }
    activeTaskRef.current = null;
    setIsDownloading(false);
    setDownloadProgress(null);
    setDownloadError(null);
  }, []);

  const value = useMemo<UpdateContextType>(
    () => ({
      isUpdaterSupported,
      availableUpdate,
      updateAvailable: isUpdaterSupported && availableUpdate !== null,
      isCheckingUpdate,
      lastCheckedAt,
      checkError,
      manualCheckStatus,
      checkIntervalHours,
      setCheckIntervalHours,
      checkNow,
      isModalVisible,
      openUpdateModal,
      closeUpdateModal,
      isDownloading,
      downloadProgress,
      downloadError,
      isApkReadyToInstall,
      startDownloadAndInstall,
      cancelDownload,
    }),
    [
      isUpdaterSupported,
      availableUpdate,
      isCheckingUpdate,
      lastCheckedAt,
      checkError,
      manualCheckStatus,
      checkIntervalHours,
      setCheckIntervalHours,
      checkNow,
      isModalVisible,
      openUpdateModal,
      closeUpdateModal,
      isDownloading,
      downloadProgress,
      downloadError,
      isApkReadyToInstall,
      startDownloadAndInstall,
      cancelDownload,
    ]
  );

  return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>;
}

export function useAppUpdater(): UpdateContextType {
  const ctx = useContext(UpdateContext);
  if (!ctx) {
    throw new Error('useAppUpdater must be used inside UpdateProvider');
  }
  return ctx;
}
