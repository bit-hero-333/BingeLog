import { AppState, AppStateStatus } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { getCurrentAppVersion } from '@/services/updateService';

const MANGAUPDATES_BASE_URL = 'https://api.mangaupdates.com/v1';
const INTERACTIVE_PACE_MS = 650; // Safe margin under ~2 req/s search guideline
const BACKGROUND_PACE_MS = 1_500;
const REQUEST_TIMEOUT_MS = 18_000;
const MAX_RATE_LIMIT_RETRIES = 3;

const DAY_MS = 24 * 60 * 60 * 1000;
export const MANGAUPDATES_CACHE_TTL = {
  SEARCH: 30 * 60 * 1000,
  ONGOING_SERIES: 1 * DAY_MS,
  COMPLETED_SERIES: 30 * DAY_MS,
} as const;

export type MangaUpdatesPriorityLane = 'interactive' | 'background';

export interface MangaUpdatesTestResult {
  valid: boolean;
  message: string;
}

export interface MangaUpdatesSeriesSummary {
  id: number;
  title: string;
  url: string;
  type: string;
  year: string | null;
  description: string;
  genres: string[];
  coverUrl: string | null;
  latestChapter: number | null;
  bayesianRating: number | null;
  completed: boolean;
}

export interface MangaUpdatesSeriesDetail extends MangaUpdatesSeriesSummary {
  status: string;
  volumesCount: number | null;
  authors: { name: string; type: string }[];
  publishers: { name: string; type: string }[];
  categories: string[];
  associatedTitles: string[];
  licensed: boolean;
  lastUpdated: string | null;
}

export interface MangaUpdatesSearchResult {
  items: MangaUpdatesSeriesSummary[];
  totalHits: number;
  page: number;
  perPage: number;
}

const PROSE_NOVEL_TYPES = new Set(['novel', 'light novel']);

/**
 * Detect whether a MangaUpdates type string represents a prose novel so Books stay handled by Hardcover.
 */
export function isMangaUpdatesProseNovelType(type?: string | null): boolean {
  const clean = (type || '').trim().toLowerCase();
  return PROSE_NOVEL_TYPES.has(clean);
}

/**
 * Extract volume count from status strings such as "116 Volumes (Ongoing)" or "42 Volumes (Complete)".
 */
export function parseVolumesCountFromStatus(status?: string | null): number | null {
  if (!status || typeof status !== 'string') return null;
  const match = status.match(/(\d+)\s+Volumes?\b/i);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

// ============================================================================
// Local File + Memory Cache (Excluded from AsyncStorage & Device Sync)
// ============================================================================

interface CacheEnvelope<T> {
  cacheKey: string;
  expiresAt: number;
  data: T;
}

const memoryCache = new Map<string, CacheEnvelope<unknown>>();

function getCacheDir(): Directory | null {
  try {
    const dir = new Directory(Paths.cache, 'mangaupdates_cache');
    if (!dir.exists) {
      dir.create({ intermediates: true, idempotent: true });
    }
    return dir;
  } catch {
    return null;
  }
}

function hashString(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function cacheKeyToFilename(cacheKey: string): string {
  const safeSlug = cacheKey
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return `${safeSlug}_${hashString(cacheKey)}.json`;
}

async function readCacheEnvelope<T>(cacheKey: string): Promise<CacheEnvelope<T> | null> {
  const now = Date.now();
  const mem = memoryCache.get(cacheKey);
  if (mem) {
    if (mem.expiresAt > now) {
      return mem as CacheEnvelope<T>;
    }
    memoryCache.delete(cacheKey);
  }

  try {
    const dir = getCacheDir();
    if (!dir) return null;
    const file = new File(dir, cacheKeyToFilename(cacheKey));
    if (!file.exists) return null;
    const text = await file.text();
    if (!text) return null;
    const parsed = JSON.parse(text) as CacheEnvelope<T>;
    if (!parsed || typeof parsed.expiresAt !== 'number' || parsed.expiresAt <= now) {
      try {
        file.delete();
      } catch {
        // Ignore cleanup failure
      }
      return null;
    }
    memoryCache.set(cacheKey, parsed);
    return parsed;
  } catch {
    return null;
  }
}

async function writeCacheEnvelope<T>(cacheKey: string, data: T, ttlMs: number): Promise<void> {
  if (ttlMs <= 0) return;
  const envelope: CacheEnvelope<T> = {
    cacheKey,
    expiresAt: Date.now() + ttlMs,
    data,
  };
  memoryCache.set(cacheKey, envelope);

  try {
    const dir = getCacheDir();
    if (!dir) return;
    const file = new File(dir, cacheKeyToFilename(cacheKey));
    if (file.exists) {
      file.delete();
    }
    file.create();
    file.write(JSON.stringify(envelope));
  } catch {
    // Non-fatal cache write failure
  }
}

// ============================================================================
// Singleton MangaUpdatesRequestScheduler
// ============================================================================

interface QueuedRequestTask<T> {
  cacheKey: string;
  endpoint: string;
  method: 'GET' | 'POST';
  body?: Record<string, unknown>;
  lane: MangaUpdatesPriorityLane;
  signal?: AbortSignal;
  attempts: number;
  resolve: (res: { status: number; data: T | null }) => void;
  reject: (err: unknown) => void;
}

class MangaUpdatesRequestScheduler {
  private interactiveQueue: QueuedRequestTask<unknown>[] = [];
  private backgroundQueue: QueuedRequestTask<unknown>[] = [];
  private inFlightByKey = new Map<string, Promise<unknown>>();
  private lastSendMs = 0;
  private isDraining = false;
  private drainTimer: ReturnType<typeof setTimeout> | null = null;
  private appState: AppStateStatus = AppState.currentState || 'active';

  constructor() {
    AppState.addEventListener('change', (nextState) => {
      const wasBackground = this.appState !== 'active';
      this.appState = nextState;
      if (wasBackground && nextState === 'active') {
        this.scheduleDrain(50);
      }
    });
  }

  private nextEligibleDelayMs(lane: MangaUpdatesPriorityLane): number {
    const now = performance.now();
    const minSpace = lane === 'background' ? BACKGROUND_PACE_MS : INTERACTIVE_PACE_MS;
    const elapsed = now - this.lastSendMs;
    return this.lastSendMs === 0 ? 0 : Math.max(0, minSpace - elapsed);
  }

  private scheduleDrain(delayMs: number) {
    if (this.drainTimer) {
      clearTimeout(this.drainTimer);
      this.drainTimer = null;
    }
    this.drainTimer = setTimeout(() => {
      this.drainTimer = null;
      void this.drain();
    }, Math.max(10, Math.ceil(delayMs)));
  }

  private async drain(): Promise<void> {
    if (this.isDraining) return;

    this.interactiveQueue = this.interactiveQueue.filter((t) => {
      if (t.signal?.aborted) {
        t.reject(new Error('Aborted'));
        return false;
      }
      return true;
    });
    this.backgroundQueue = this.backgroundQueue.filter((t) => {
      if (t.signal?.aborted) {
        t.reject(new Error('Aborted'));
        return false;
      }
      return true;
    });

    const useBackground = this.interactiveQueue.length === 0;
    if (useBackground && this.appState !== 'active') return;

    const nextTask = !useBackground ? this.interactiveQueue.shift() : this.backgroundQueue.shift();
    if (!nextTask) return;

    this.isDraining = true;
    try {
      const waitMs = this.nextEligibleDelayMs(nextTask.lane);
      if (waitMs > 0) {
        if (nextTask.lane === 'interactive') {
          this.interactiveQueue.unshift(nextTask);
        } else {
          this.backgroundQueue.unshift(nextTask);
        }
        this.scheduleDrain(waitMs);
        return;
      }

      if (nextTask.signal?.aborted) {
        nextTask.reject(new Error('Aborted'));
        return;
      }

      this.lastSendMs = performance.now();

      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, REQUEST_TIMEOUT_MS);

      const onExternalAbort = () => controller.abort();
      nextTask.signal?.addEventListener('abort', onExternalAbort);

      try {
        const headers: Record<string, string> = {
          Accept: 'application/json',
          'User-Agent': `BingeLog/${getCurrentAppVersion()} (+https://github.com/bit-hero-333/BingeLog)`,
        };
        if (nextTask.method === 'POST') {
          headers['Content-Type'] = 'application/json';
        }

        const response = await fetch(`${MANGAUPDATES_BASE_URL}${nextTask.endpoint}`, {
          method: nextTask.method,
          credentials: 'omit',
          headers,
          body: nextTask.method === 'POST' ? JSON.stringify(nextTask.body || {}) : undefined,
          signal: controller.signal,
        });

        if (response.status === 429 || response.status === 503) {
          nextTask.attempts += 1;
          if (nextTask.attempts > MAX_RATE_LIMIT_RETRIES) {
            nextTask.reject(
              new Error(`MangaUpdates temporarily unavailable (HTTP ${response.status}).`)
            );
            return;
          }

          const retryRaw = response.headers.get('Retry-After') || response.headers.get('retry-after');
          const parsedRetry = retryRaw ? Number.parseInt(retryRaw, 10) : NaN;
          const retrySeconds =
            Number.isFinite(parsedRetry) && parsedRetry > 0
              ? Math.min(parsedRetry, 60)
              : 4 * Math.pow(2, nextTask.attempts - 1);

          if (nextTask.lane === 'interactive') {
            this.interactiveQueue.unshift(nextTask);
          } else {
            this.backgroundQueue.unshift(nextTask);
          }
          this.scheduleDrain(retrySeconds * 1000);
          return;
        }

        let data: unknown = null;
        try {
          const text = await response.text();
          if (text) {
            data = JSON.parse(text);
          }
        } catch {
          data = null;
        }

        nextTask.resolve({ status: response.status, data });
      } catch (err) {
        if (nextTask.signal?.aborted) {
          nextTask.reject(new Error('Aborted'));
        } else if (timedOut) {
          nextTask.reject(new Error('MangaUpdates request timed out.'));
        } else {
          nextTask.reject(err);
        }
      } finally {
        clearTimeout(timer);
        nextTask.signal?.removeEventListener('abort', onExternalAbort);
      }
    } finally {
      this.isDraining = false;
      const hasInteractive = this.interactiveQueue.length > 0;
      const hasBackground = this.backgroundQueue.length > 0 && this.appState === 'active';
      if ((hasInteractive || hasBackground) && !this.drainTimer) {
        this.scheduleDrain(hasInteractive ? INTERACTIVE_PACE_MS : BACKGROUND_PACE_MS);
      }
    }
  }

  request<T>(params: {
    cacheKey: string;
    endpoint: string;
    method: 'GET' | 'POST';
    body?: Record<string, unknown>;
    lane?: MangaUpdatesPriorityLane;
    signal?: AbortSignal;
  }): Promise<{ status: number; data: T | null }> {
    const existing = this.inFlightByKey.get(params.cacheKey);
    if (existing) {
      return existing as Promise<{ status: number; data: T | null }>;
    }

    const promise = new Promise<{ status: number; data: T | null }>((resolve, reject) => {
      if (params.signal?.aborted) {
        reject(new Error('Aborted'));
        return;
      }
      const task: QueuedRequestTask<T> = {
        cacheKey: params.cacheKey,
        endpoint: params.endpoint,
        method: params.method,
        body: params.body,
        lane: params.lane || 'interactive',
        signal: params.signal,
        attempts: 0,
        resolve,
        reject,
      };
      if (task.lane === 'background') {
        this.backgroundQueue.push(task as QueuedRequestTask<unknown>);
      } else {
        this.interactiveQueue.push(task as QueuedRequestTask<unknown>);
      }
      if (!this.isDraining && !this.drainTimer) {
        void this.drain();
      }
    }).finally(() => {
      this.inFlightByKey.delete(params.cacheKey);
    });

    this.inFlightByKey.set(params.cacheKey, promise);
    return promise;
  }
}

const scheduler = new MangaUpdatesRequestScheduler();

// ============================================================================
// Response Normalization Helpers
// ============================================================================

function normalizeGenres(rawGenres: unknown): string[] {
  if (!Array.isArray(rawGenres)) return [];
  const list: string[] = [];
  for (const item of rawGenres) {
    if (typeof item === 'string' && item.trim()) {
      list.push(item.trim());
    } else if (item && typeof item === 'object') {
      const genreName = (item as { genre?: string; name?: string }).genre || (item as { name?: string }).name;
      if (typeof genreName === 'string' && genreName.trim()) {
        list.push(genreName.trim());
      }
    }
  }
  return list;
}

function extractCoverUrl(rawImage: unknown): string | null {
  if (!rawImage || typeof rawImage !== 'object') return null;
  const img = rawImage as { url?: { original?: string | null; thumb?: string | null } | string | null };
  if (typeof img.url === 'string' && img.url.trim()) {
    return img.url.trim();
  }
  if (img.url && typeof img.url === 'object') {
    if (typeof img.url.original === 'string' && img.url.original.trim()) {
      return img.url.original.trim();
    }
    if (typeof img.url.thumb === 'string' && img.url.thumb.trim()) {
      return img.url.thumb.trim();
    }
  }
  return null;
}

function normalizeSeriesRecord(raw: Record<string, unknown>): MangaUpdatesSeriesSummary | null {
  const id = Number(raw.series_id ?? raw.id);
  if (!Number.isFinite(id) || id <= 0) return null;

  return {
    id,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Untitled Series',
    url: typeof raw.url === 'string' && raw.url ? raw.url : `https://www.mangaupdates.com/series.html?id=${id}`,
    type: typeof raw.type === 'string' && raw.type ? raw.type : 'Manga',
    year: typeof raw.year === 'string' && raw.year.trim() ? raw.year.trim() : null,
    description: typeof raw.description === 'string' ? raw.description : '',
    genres: normalizeGenres(raw.genres),
    coverUrl: extractCoverUrl(raw.image),
    latestChapter:
      typeof raw.latest_chapter === 'number' && Number.isFinite(raw.latest_chapter)
        ? raw.latest_chapter
        : null,
    bayesianRating:
      typeof raw.bayesian_rating === 'number' && Number.isFinite(raw.bayesian_rating) && raw.bayesian_rating > 0
        ? raw.bayesian_rating
        : null,
    completed: Boolean(raw.completed),
  };
}

function normalizeSeriesDetail(raw: Record<string, unknown>): MangaUpdatesSeriesDetail | null {
  const base = normalizeSeriesRecord(raw);
  if (!base) return null;

  const statusText = typeof raw.status === 'string' ? raw.status.trim() : '';

  const authors = Array.isArray(raw.authors)
    ? raw.authors
        .map((a) => {
          const obj = a as { name?: string; type?: string };
          if (typeof obj?.name !== 'string' || !obj.name.trim()) return null;
          return {
            name: obj.name.trim(),
            type: typeof obj.type === 'string' ? obj.type.trim() : 'Author',
          };
        })
        .filter((x): x is { name: string; type: string } => Boolean(x))
    : [];

  const publishers = Array.isArray(raw.publishers)
    ? raw.publishers
        .map((p) => {
          const obj = p as { publisher_name?: string; name?: string; type?: string };
          const pubName = obj?.publisher_name || obj?.name;
          if (typeof pubName !== 'string' || !pubName.trim()) return null;
          return {
            name: pubName.trim(),
            type: typeof obj.type === 'string' ? obj.type.trim() : 'Publisher',
          };
        })
        .filter((x): x is { name: string; type: string } => Boolean(x))
    : [];

  const categories = Array.isArray(raw.categories)
    ? raw.categories
        .slice(0, 25)
        .map((c) => {
          if (typeof c === 'string') return c.trim();
          const obj = c as { category?: string; name?: string };
          return (obj?.category || obj?.name || '').trim();
        })
        .filter((x) => x.length > 0)
    : [];

  const associatedTitles = Array.isArray(raw.associated)
    ? raw.associated
        .map((a) => {
          if (typeof a === 'string') return a.trim();
          const obj = a as { title?: string };
          return (obj?.title || '').trim();
        })
        .filter((x) => x.length > 0)
    : [];

  const lastUpdatedObj =
    raw.last_updated && typeof raw.last_updated === 'object'
      ? (raw.last_updated as { as_rfc3339?: string })
      : null;

  return {
    ...base,
    status: statusText,
    volumesCount: parseVolumesCountFromStatus(statusText),
    authors,
    publishers,
    categories,
    associatedTitles,
    licensed: Boolean(raw.licensed),
    lastUpdated: typeof lastUpdatedObj?.as_rfc3339 === 'string' ? lastUpdatedObj.as_rfc3339 : null,
  };
}

// ============================================================================
// Public MangaUpdates Service API
// ============================================================================

export const MangaUpdatesService = {
  /**
   * Clear locally cached MangaUpdates responses from memory and disk.
   */
  async clearCache(): Promise<void> {
    memoryCache.clear();
    try {
      const dir = getCacheDir();
      if (dir && dir.exists) {
        dir.delete();
      }
    } catch {
      // Non-fatal
    }
  },

  /**
   * Verify connectivity to MangaUpdates' public API without requiring an account or key.
   */
  async testConnection(): Promise<MangaUpdatesTestResult> {
    try {
      const res = await scheduler.request<{
        results?: unknown[];
        total_hits?: number;
        reason?: string;
      }>({
        cacheKey: 'mu_connection_test',
        endpoint: '/series/search',
        method: 'POST',
        body: { search: 'One Piece', perpage: 1 },
        lane: 'interactive',
      });

      if (res.status >= 200 && res.status < 300 && res.data && Array.isArray(res.data.results)) {
        return {
          valid: true,
          message: 'Connected to MangaUpdates public API.',
        };
      }

      const reason = res.data?.reason;
      return {
        valid: false,
        message: reason || `Connection check returned HTTP ${res.status}.`,
      };
    } catch (err) {
      return {
        valid: false,
        message: err instanceof Error ? err.message : 'Unable to reach MangaUpdates.',
      };
    }
  },

  /**
   * Search manga/manhwa/manhua series via POST /v1/series/search.
   * Excludes prose novel types by default so prose books stay handled by Hardcover.
   */
  async searchSeries(
    query: string,
    options?: {
      page?: number;
      perPage?: number;
      excludeNovels?: boolean;
      signal?: AbortSignal;
      lane?: MangaUpdatesPriorityLane;
    }
  ): Promise<MangaUpdatesSearchResult> {
    const cleanQuery = query.trim();
    const page = options?.page ?? 1;
    const perPage = options?.perPage ?? 25;
    const excludeNovels = options?.excludeNovels ?? true;

    if (!cleanQuery) {
      return { items: [], totalHits: 0, page, perPage };
    }

    const cacheKey = `mu_search_${cleanQuery.toLowerCase()}_p${page}_n${perPage}_${excludeNovels ? 'no_novel' : 'all'}`;
    const cached = await readCacheEnvelope<MangaUpdatesSearchResult>(cacheKey);
    if (cached) {
      return cached.data;
    }

    const res = await scheduler.request<{
      total_hits?: number;
      page?: number;
      per_page?: number;
      results?: { record?: Record<string, unknown> }[];
    }>({
      cacheKey,
      endpoint: '/series/search',
      method: 'POST',
      body: { search: cleanQuery, page, perpage: perPage },
      lane: options?.lane || 'interactive',
      signal: options?.signal,
    });

    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`MangaUpdates search failed (HTTP ${res.status}).`);
    }

    const rawItems = Array.isArray(res.data.results) ? res.data.results : [];
    const items: MangaUpdatesSeriesSummary[] = [];

    for (const entry of rawItems) {
      if (!entry?.record || typeof entry.record !== 'object') continue;
      const normalized = normalizeSeriesRecord(entry.record);
      if (!normalized) continue;
      if (excludeNovels && isMangaUpdatesProseNovelType(normalized.type)) continue;
      items.push(normalized);
    }

    const result: MangaUpdatesSearchResult = {
      items,
      totalHits: typeof res.data.total_hits === 'number' ? res.data.total_hits : items.length,
      page: typeof res.data.page === 'number' ? res.data.page : page,
      perPage: typeof res.data.per_page === 'number' ? res.data.per_page : perPage,
    };

    await writeCacheEnvelope(cacheKey, result, MANGAUPDATES_CACHE_TTL.SEARCH);
    return result;
  },

  /**
   * Fetch full metadata for a MangaUpdates series via GET /v1/series/{id}.
   */
  async getSeriesDetail(
    seriesId: number,
    options?: {
      forceRefresh?: boolean;
      signal?: AbortSignal;
      lane?: MangaUpdatesPriorityLane;
    }
  ): Promise<MangaUpdatesSeriesDetail | null> {
    if (!Number.isFinite(seriesId) || seriesId <= 0) return null;

    const cacheKey = `mu_series_${seriesId}`;
    if (!options?.forceRefresh) {
      const cached = await readCacheEnvelope<MangaUpdatesSeriesDetail>(cacheKey);
      if (cached) {
        return cached.data;
      }
    }

    const res = await scheduler.request<Record<string, unknown>>({
      cacheKey,
      endpoint: `/series/${seriesId}`,
      method: 'GET',
      lane: options?.lane || 'interactive',
      signal: options?.signal,
    });

    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`MangaUpdates series lookup failed (HTTP ${res.status}).`);
    }

    const detail = normalizeSeriesDetail(res.data);
    if (!detail) return null;

    const ttl = detail.completed
      ? MANGAUPDATES_CACHE_TTL.COMPLETED_SERIES
      : MANGAUPDATES_CACHE_TTL.ONGOING_SERIES;
    await writeCacheEnvelope(cacheKey, detail, ttl);
    return detail;
  },
};
