import { Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import { Directory, File, Paths, DownloadTask } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';

/**
 * Single feature flag to disable or strip the in-app GitHub updater
 * (e.g., for future Google Play Store builds where self-updating is restricted).
 */
export const ENABLE_IN_APP_UPDATER = true;

export const GITHUB_REPO_OWNER = 'bit-hero-333';
export const GITHUB_REPO_NAME = 'BingeLog';
export const ANDROID_PACKAGE_NAME = 'com.enes.personalmediatracker';

export type UpdateCheckIntervalHours = -1 | 0 | 6 | 12 | 24 | 72 | 168;

export const UPDATE_CHECK_INTERVAL_OPTIONS: {
  value: UpdateCheckIntervalHours;
  label: string;
  description: string;
}[] = [
  { value: -1, label: 'Off', description: 'Manual check only' },
  { value: 0, label: 'Launch', description: 'Check every launch' },
  { value: 6, label: '6h', description: 'Every 6 hours' },
  { value: 12, label: '12h', description: 'Every 12 hours' },
  { value: 24, label: '24h', description: 'Once a day' },
  { value: 72, label: '3d', description: 'Every 3 days' },
  { value: 168, label: '7d', description: 'Once a week' },
];

export interface AppUpdateInfo {
  version: string;
  tagName: string;
  name: string;
  notes: string;
  publishedAt: string;
  apkName: string;
  apkUrl: string;
  apkSize: number;
  htmlUrl: string;
}

export interface UpdateDownloadProgress {
  bytesWritten: number;
  totalBytes: number;
  percent: number;
}

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GitHubReleaseItem {
  tag_name?: string;
  name?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

export function getCurrentAppVersion(): string {
  return Constants.expoConfig?.version || '0.39.1';
}

export function parseSemver(version: string): [number, number, number] {
  const cleaned = version.trim().replace(/^v/i, '').split(/[-+]/)[0];
  const parts = cleaned.split('.').map((p) => {
    const n = parseInt(p, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) {
      return pa[i] - pb[i];
    }
  }
  return 0;
}

function sanitizeApkFilename(filename: string): string {
  const base = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.toLowerCase().endsWith('.apk') ? base : `${base}.apk`;
}

function getUpdatesDir(): Directory {
  return new Directory(Paths.cache, 'updates');
}

/**
 * Removes cached APK files in the updates cache directory.
 * Optionally keeps a single filename (such as the currently cached update).
 */
export function cleanupCachedApks(keepFilename?: string): void {
  try {
    const dir = getUpdatesDir();
    if (!dir.exists) return;
    const entries = dir.list();
    for (const entry of entries) {
      if (entry instanceof File) {
        if (keepFilename && entry.name === keepFilename) {
          continue;
        }
        if (entry.name.toLowerCase().endsWith('.apk')) {
          try {
            entry.delete();
          } catch {
            // Best-effort cleanup
          }
        }
      }
    }
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Returns a fully downloaded cached APK File if it exists and matches expected size.
 */
export function getCachedApkFile(update: AppUpdateInfo): File | null {
  try {
    const dir = getUpdatesDir();
    if (!dir.exists) return null;
    const filename = sanitizeApkFilename(update.apkName);
    const file = new File(dir, filename);
    if (!file.exists) return null;
    const size = file.size || 0;
    if (size <= 0) return null;
    if (update.apkSize > 0 && size !== update.apkSize) {
      return null;
    }
    return file;
  } catch {
    return null;
  }
}

/**
 * Fetches GitHub releases and checks for a newer published version with an attached APK.
 * Releases without an APK asset are ignored so in-progress builds are not surfaced prematurely.
 */
export async function checkForGitHubUpdate(): Promise<{
  hasUpdate: boolean;
  update: AppUpdateInfo | null;
  checkedAt: string;
}> {
  const checkedAt = new Date().toISOString();
  const url = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases?per_page=10`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      if (response.status === 403 || response.status === 429) {
        throw new Error('GitHub API rate limit reached. Try again later.');
      }
      throw new Error(`Update check failed (HTTP ${response.status}).`);
    }

    const releases = (await response.json()) as GitHubReleaseItem[];
    if (!Array.isArray(releases)) {
      return { hasUpdate: false, update: null, checkedAt };
    }

    const currentVersion = getCurrentAppVersion();
    let bestUpdate: AppUpdateInfo | null = null;

    for (const release of releases) {
      if (release.draft || release.prerelease || !release.tag_name) continue;
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const apkAsset = assets.find(
        (asset) =>
          typeof asset.name === 'string' &&
          asset.name.toLowerCase().endsWith('.apk') &&
          typeof asset.browser_download_url === 'string' &&
          asset.browser_download_url.length > 0
      );
      if (!apkAsset || !apkAsset.name || !apkAsset.browser_download_url) continue;

      const version = release.tag_name.trim().replace(/^v/i, '');
      if (compareSemver(version, currentVersion) <= 0) continue;

      if (!bestUpdate || compareSemver(version, bestUpdate.version) > 0) {
        bestUpdate = {
          version,
          tagName: release.tag_name.trim(),
          name: (release.name || release.tag_name).trim(),
          notes: (release.body || '').trim(),
          publishedAt: release.published_at || '',
          apkName: apkAsset.name,
          apkUrl: apkAsset.browser_download_url,
          apkSize: typeof apkAsset.size === 'number' ? apkAsset.size : 0,
          htmlUrl: release.html_url || `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`,
        };
      }
    }

    return {
      hasUpdate: bestUpdate !== null,
      update: bestUpdate,
      checkedAt,
    };
  } catch (err) {
    if (err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError') {
      throw new Error('Update check timed out. Check your connection.');
    }
    throw err instanceof Error ? err : new Error('Could not check for updates.');
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Prepares the cache directory and returns an Expo DownloadTask for the target APK.
 */
export function createApkDownload(
  update: AppUpdateInfo,
  onProgress: (progress: UpdateDownloadProgress) => void
): { task: DownloadTask; destFile: File } {
  const dir = getUpdatesDir();
  dir.create({ intermediates: true, idempotent: true });
  cleanupCachedApks();

  const filename = sanitizeApkFilename(update.apkName);
  const destFile = new File(dir, filename);
  if (destFile.exists) {
    try {
      destFile.delete();
    } catch {
      // Ignore if already absent
    }
  }

  const task = File.createDownloadTask(update.apkUrl, destFile, {
    onProgress: ({ bytesWritten, totalBytes }) => {
      const effectiveTotal = totalBytes > 0 ? totalBytes : update.apkSize;
      const percent =
        effectiveTotal > 0 ? Math.min(100, Math.round((bytesWritten / effectiveTotal) * 100)) : 0;
      onProgress({
        bytesWritten,
        totalBytes: effectiveTotal,
        percent,
      });
    },
  });

  return { task, destFile };
}

/**
 * Launches Android's native Package Installer for a downloaded APK file.
 */
export async function installApkFile(file: File): Promise<void> {
  if (Platform.OS !== 'android') {
    throw new Error('In-app APK installation is only supported on Android.');
  }
  const contentUri = file.contentUri;
  if (!contentUri) {
    throw new Error('Could not resolve APK content URI for installation.');
  }
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    type: 'application/vnd.android.package-archive',
    flags: 1, // Intent.FLAG_GRANT_READ_URI_PERMISSION
  });
}

/**
 * Opens Android settings for "Install unknown apps" for BingeLog.
 */
export async function openUnknownSourcesSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await IntentLauncher.startActivityAsync(
      IntentLauncher.ActivityAction.MANAGE_UNKNOWN_APP_SOURCES,
      {
        data: `package:${ANDROID_PACKAGE_NAME}`,
      }
    );
  } catch {
    await Linking.openSettings();
  }
}
