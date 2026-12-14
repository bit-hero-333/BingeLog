import { Ionicons } from '@expo/vector-icons';
import {
  MediaProviderId,
  MediaStatus,
  MediaType,
  TmdbMediaType,
  TrackedItem,
} from '@/types/media';
import { formatRuntime } from '@/utils/date';

const TMDB_IMAGE_BASE_URL = 'https://image.tmdb.org/t/p';

export const ALL_MEDIA_TYPES: readonly MediaType[] = [
  'movie',
  'tv',
  'book',
  'audiobook',
  'comic',
  'manga',
];

export interface MediaTypeMeta {
  label: string;
  pluralLabel: string;
  shortLabel: string;
  iconName: keyof typeof Ionicons.glyphMap;
  provider: MediaProviderId;
}

export const MEDIA_TYPE_META: Record<MediaType, MediaTypeMeta> = {
  movie: {
    label: 'Movie',
    pluralLabel: 'Movies',
    shortLabel: 'Movie',
    iconName: 'film-outline',
    provider: 'tmdb',
  },
  tv: {
    label: 'TV Show',
    pluralLabel: 'TV Shows',
    shortLabel: 'TV',
    iconName: 'tv-outline',
    provider: 'tmdb',
  },
  book: {
    label: 'Book',
    pluralLabel: 'Books',
    shortLabel: 'Book',
    iconName: 'book-outline',
    provider: 'hardcover',
  },
  audiobook: {
    label: 'Audiobook',
    pluralLabel: 'Audiobooks',
    shortLabel: 'Audio',
    iconName: 'headset-outline',
    provider: 'hardcover',
  },
  comic: {
    label: 'Comic',
    pluralLabel: 'Comics',
    shortLabel: 'Comic',
    iconName: 'albums-outline',
    provider: 'metron',
  },
  manga: {
    label: 'Manga',
    pluralLabel: 'Manga',
    shortLabel: 'Manga',
    iconName: 'library-outline',
    provider: 'mangaupdates',
  },
};

export function isValidMediaType(value: unknown): value is MediaType {
  return typeof value === 'string' && (ALL_MEDIA_TYPES as readonly string[]).includes(value);
}

export function isTmdbMediaType(type: MediaType | string | undefined): type is TmdbMediaType {
  return type === 'movie' || type === 'tv';
}

/**
 * Resolve any cover or poster path cleanly across TMDB relative paths and full external URLs
 * returned by Hardcover, Metron, and MangaUpdates.
 */
export function getMediaCoverUrl(
  path: string | null | undefined,
  size: 'w92' | 'w154' | 'w185' | 'w342' | 'w500' | 'original' = 'w342'
): string | null {
  if (!path) return null;
  const trimmed = path.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return `${TMDB_IMAGE_BASE_URL}/${size}${trimmed}`;
}

/**
 * Format duration in seconds for audiobook progress (e.g. "4h 20m", "45m", "0m").
 */
export function formatAudioDuration(totalSeconds: number | null | undefined): string {
  if (typeof totalSeconds !== 'number' || !Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '0m';
  }
  const totalMinutes = Math.round(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h`;
  return `${minutes}m`;
}

/**
 * Return context-appropriate status labels while keeping internal MediaStatus keys intact
 * for backup and device-sync compatibility.
 */
export function getStatusLabel(
  status: MediaStatus,
  mediaType?: MediaType | 'all',
  options?: { short?: boolean; hasNonVideoTypes?: boolean }
): string {
  const short = Boolean(options?.short);

  if (status === 'completed') return 'Completed';
  if (status === 'on_hold') return 'On Hold';
  if (status === 'dropped') return 'Dropped';

  if (mediaType === 'audiobook') {
    if (status === 'watching') return short ? 'Listening' : 'Currently Listening';
    if (status === 'plan_to_watch') return short ? 'Plan' : 'Plan to Listen';
  }

  if (mediaType === 'book' || mediaType === 'comic' || mediaType === 'manga') {
    if (status === 'watching') return short ? 'Reading' : 'Currently Reading';
    if (status === 'plan_to_watch') return short ? 'Plan' : 'Plan to Read';
  }

  if (mediaType === 'all' && options?.hasNonVideoTypes) {
    if (status === 'watching') return short ? 'Active' : 'In Progress';
    if (status === 'plan_to_watch') return short ? 'Plan' : 'Planned';
  }

  if (status === 'watching') return short ? 'Watching' : 'Currently Watching';
  return short ? 'Plan' : 'Plan to Watch';
}

/**
 * Determine which media types are active based on currently configured providers.
 */
export function getConfiguredMediaTypes(config: {
  apiKey: string | null;
  hardcoverApiToken: string | null;
  metronApiToken: string | null;
  mangaUpdatesEnabled: boolean;
}): MediaType[] {
  const types: MediaType[] = [];
  if (config.apiKey && config.apiKey.trim().length > 0) {
    types.push('movie', 'tv');
  }
  if (config.hardcoverApiToken && config.hardcoverApiToken.trim().length > 0) {
    types.push('book', 'audiobook');
  }
  if (config.metronApiToken && config.metronApiToken.trim().length > 0) {
    types.push('comic');
  }
  if (config.mangaUpdatesEnabled) {
    types.push('manga');
  }
  return types;
}

/**
 * Build a concise, human-readable progress string for any tracked media type.
 */
export function getMediaProgressSummary(item: TrackedItem): string {
  switch (item.mediaType) {
    case 'tv': {
      const watched = item.currentProgress || 0;
      return item.totalEpisodes ? `Ep ${watched}/${item.totalEpisodes}` : `Ep ${watched}`;
    }
    case 'movie': {
      if (
        item.status !== 'completed' &&
        typeof item.minutesWatched === 'number' &&
        item.minutesWatched > 0 &&
        typeof item.runtimeMinutes === 'number' &&
        item.runtimeMinutes > 0
      ) {
        return `${item.minutesWatched}m / ${item.runtimeMinutes}m`;
      }
      if (item.runtimeMinutes) {
        return formatRuntime(item.runtimeMinutes);
      }
      return '';
    }
    case 'book': {
      const read = item.pagesRead ?? 0;
      if (item.totalPages && item.totalPages > 0) {
        return read > 0 || item.status === 'watching'
          ? `${read}/${item.totalPages} pgs`
          : `${item.totalPages} pgs`;
      }
      if (read > 0) {
        return `${read} pgs`;
      }
      return '';
    }
    case 'audiobook': {
      const listened = item.listenedSeconds ?? 0;
      if (item.totalAudioSeconds && item.totalAudioSeconds > 0) {
        return listened > 0 || item.status === 'watching'
          ? `${formatAudioDuration(listened)} / ${formatAudioDuration(item.totalAudioSeconds)}`
          : formatAudioDuration(item.totalAudioSeconds);
      }
      if (listened > 0) {
        return formatAudioDuration(listened);
      }
      return '';
    }
    case 'comic': {
      const readCount = item.readIssueKeys?.length ?? item.currentProgress ?? 0;
      if (item.totalIssues && item.totalIssues > 0) {
        return `${readCount}/${item.totalIssues} issues`;
      }
      if (readCount > 0) {
        return `${readCount} issues`;
      }
      return '';
    }
    case 'manga': {
      const chRead = item.chaptersRead ?? 0;
      const volRead = item.volumesRead ?? 0;
      if (item.totalChapters && item.totalChapters > 0) {
        return `Ch. ${chRead}/${item.totalChapters}`;
      }
      if (chRead > 0) {
        return `Ch. ${chRead}`;
      }
      if (item.totalVolumes && item.totalVolumes > 0) {
        return `Vol. ${volRead}/${item.totalVolumes}`;
      }
      if (volRead > 0) {
        return `Vol. ${volRead}`;
      }
      return '';
    }
    default:
      return '';
  }
}
