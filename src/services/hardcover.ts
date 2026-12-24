import { AppState, AppStateStatus } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { getCurrentAppVersion } from '@/services/updateService';

const HARDCOVER_GRAPHQL_URL = 'https://api.hardcover.app/v1/graphql';
const BURST_WINDOW_MS = 62_000;
const CONSERVATIVE_PER_MIN_CAP = 55; // Safe headroom under Hardcover's 60 req/min limit
const MIN_REQUEST_SPACING_MS = 1_150;
const BACKGROUND_PACE_MS = 2_000;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RATE_LIMIT_RETRIES = 3;
const FREE_DAILY_LIMIT = 5_000;

const DAY_MS = 24 * 60 * 60 * 1000;
export const HARDCOVER_CACHE_TTL = {
  SEARCH: 30 * 60 * 1000,
  BOOK_DETAIL: 30 * DAY_MS,
  SERIES_DETAIL: 7 * DAY_MS,
  ENTITY_DETAIL: 30 * DAY_MS,
  CROSS_LINK_MISS: 7 * DAY_MS,
} as const;

export type HardcoverPriorityLane = 'interactive' | 'background';

export interface HardcoverQuotaInfo {
  dayKey: string; // UTC YYYY-MM-DD
  dailyCount: number;
  dailyLimit: number;
  remainingEstimate: number;
  blockedUntilMs: number | null;
  updatedAt: string;
}

export interface HardcoverTestResult {
  valid: boolean;
  message: string;
  username?: string;
  quota?: HardcoverQuotaInfo;
}

export interface HardcoverSeriesRef {
  seriesId: number;
  seriesName: string;
  position: number | null;
  booksCount?: number | null;
}

export interface HardcoverContributorRef {
  id: number;
  name: string;
  role: string;
  slug?: string;
  imageUrl?: string | null;
}

export interface HardcoverPublisherRef {
  id: number;
  name: string;
  slug?: string;
}

export interface HardcoverPlatformLink {
  platformName: string;
  url: string;
  externalId?: string;
  countryCode?: string | null;
}

export interface HardcoverIsbnBookResult extends HardcoverBookSummary {
  matchedEditionId?: number;
  matchedEditionFormat?: string;
  matchedIsbn?: string;
  isAudiobookEdition?: boolean;
}

export interface HardcoverEditionInfo {
  id: number;
  title?: string;
  subtitle?: string;
  editionFormat?: string;
  readingFormat?: string;
  editionInformation?: string;
  language?: string | null;
  usersCount?: number | null;
  pages: number | null;
  audioSeconds: number | null;
  narrators: string[];
  narratorRefs?: HardcoverContributorRef[];
  publisher?: HardcoverPublisherRef | null;
  countryCode?: string | null;
  countryName?: string | null;
  platformLinks?: HardcoverPlatformLink[];
  isbn13?: string;
  isbn10?: string;
  asin?: string;
  releaseDate?: string;
  coverUrl: string | null;
}

export interface HardcoverBookSummary {
  id: number;
  title: string;
  subtitle?: string;
  slug?: string;
  authors: string[];
  releaseYear?: number | null;
  pages: number | null;
  audioSeconds: number | null;
  hasAudiobook?: boolean;
  rating?: number;
  ratingsCount?: number;
  series?: HardcoverSeriesRef | null;
  genres: string[];
  tags: string[];
  coverUrl: string | null;
}

export interface HardcoverBookDetail extends HardcoverBookSummary {
  description: string;
  releaseDate?: string;
  contributors: HardcoverContributorRef[];
  publishers: HardcoverPublisherRef[];
  originCountry?: string | null;
  platformLinks: HardcoverPlatformLink[];
  editions: HardcoverEditionInfo[];
  audiobookEditions: HardcoverEditionInfo[];
}

export interface HardcoverAuthorDetail {
  id: number;
  name: string;
  slug?: string;
  bio?: string;
  bornDate?: string | null;
  deathDate?: string | null;
  location?: string | null;
  countryCode?: string | null;
  booksCount?: number;
  imageUrl?: string | null;
  works: HardcoverBookSummary[];
}

export interface HardcoverSeriesDetail {
  id: number;
  name: string;
  slug?: string;
  description?: string;
  booksCount?: number | null;
  isCompleted?: boolean;
  books: (HardcoverBookSummary & { position?: number | null })[];
}

export interface HardcoverPublisherDetail {
  id: number;
  name: string;
  slug?: string;
  editionsCount?: number | null;
  works: HardcoverBookSummary[];
}

export interface HardcoverSearchResult {
  items: HardcoverBookSummary[];
  found: number;
  page: number;
}

export class HardcoverDailyLimitError extends Error {
  retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message?: string) {
    super(
      message ||
        `Hardcover API limit reached. Resets in ${Math.max(1, Math.ceil(retryAfterSeconds / 60))} minutes.`
    );
    this.name = 'HardcoverDailyLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function normalizeHardcoverToken(rawToken: string): string {
  return rawToken.trim().replace(/^Bearer\s+/i, '').trim();
}

const COMIC_TAG_NAMES = new Set([
  'comics',
  'comic',
  'comic book',
  'comic books',
  'graphic novels',
  'graphic novel',
  'manga',
  'sequential art',
  'webcomics',
]);

/**
 * Detect whether a Hardcover book's genres or tags mark it as a comic/graphic novel/manga
 * so Comics stay handled exclusively by Metron.
 */
export function isHardcoverComicTags(values: string[]): boolean {
  if (!Array.isArray(values) || values.length === 0) return false;
  return values.some((val) => {
    const clean = (val || '').trim().toLowerCase();
    if (!clean) return false;
    if (COMIC_TAG_NAMES.has(clean)) return true;
    return clean.includes('graphic novel') || clean.includes('comic book') || clean === 'manga';
  });
}

// ============================================================================
// Local File + Memory Cache (Excluded from AsyncStorage & Device Sync)
// ============================================================================

interface CacheEnvelope<T> {
  cacheKey: string;
  expiresAt: number;
  data: T;
}

const QUOTA_FILENAME = '_quota.json';
const memoryCache = new Map<string, CacheEnvelope<unknown>>();

function getUtcDayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function getCacheDir(): Directory | null {
  try {
    const dir = new Directory(Paths.cache, 'hardcover_cache');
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
// Singleton HardcoverRequestScheduler
// ============================================================================

interface GraphqlResponse<T> {
  data?: T;
  errors?: { message?: string }[];
}

interface QueuedGraphqlTask<T> {
  cacheKey: string;
  query: string;
  variables?: Record<string, unknown>;
  token: string;
  lane: HardcoverPriorityLane;
  signal?: AbortSignal;
  attempts: number;
  resolve: (res: { status: number; payload: GraphqlResponse<T> | null; quota: HardcoverQuotaInfo }) => void;
  reject: (err: unknown) => void;
}

class HardcoverRequestScheduler {
  private interactiveQueue: QueuedGraphqlTask<unknown>[] = [];
  private backgroundQueue: QueuedGraphqlTask<unknown>[] = [];
  private inFlightByKey = new Map<string, Promise<unknown>>();
  private sendTimestamps: number[] = [];
  private lastSendMs = 0;
  private isDraining = false;
  private drainTimer: ReturnType<typeof setTimeout> | null = null;
  private appState: AppStateStatus = AppState.currentState || 'active';
  private quota: HardcoverQuotaInfo | null = null;
  private quotaLoaded = false;

  constructor() {
    AppState.addEventListener('change', (nextState) => {
      const wasBackground = this.appState !== 'active';
      this.appState = nextState;
      if (wasBackground && nextState === 'active') {
        this.scheduleDrain(50);
      }
    });
  }

  private defaultQuota(dayKey = getUtcDayKey()): HardcoverQuotaInfo {
    return {
      dayKey,
      dailyCount: 0,
      dailyLimit: FREE_DAILY_LIMIT,
      remainingEstimate: FREE_DAILY_LIMIT,
      blockedUntilMs: null,
      updatedAt: new Date().toISOString(),
    };
  }

  async getQuota(): Promise<HardcoverQuotaInfo> {
    const today = getUtcDayKey();
    if (this.quotaLoaded && this.quota) {
      if (this.quota.dayKey !== today) {
        const rolled = this.defaultQuota(today);
        void this.persistQuota(rolled);
        return rolled;
      }
      return this.quota;
    }

    this.quotaLoaded = true;
    try {
      const dir = getCacheDir();
      if (!dir) {
        this.quota = this.defaultQuota(today);
        return this.quota;
      }
      const file = new File(dir, QUOTA_FILENAME);
      if (!file.exists) {
        this.quota = this.defaultQuota(today);
        return this.quota;
      }
      const text = await file.text();
      if (!text) {
        this.quota = this.defaultQuota(today);
        return this.quota;
      }
      const parsed = JSON.parse(text) as HardcoverQuotaInfo;
      if (!parsed || parsed.dayKey !== today) {
        const rolled = this.defaultQuota(today);
        await this.persistQuota(rolled);
        return rolled;
      }
      this.quota = parsed;
      return parsed;
    } catch {
      this.quota = this.defaultQuota(today);
      return this.quota;
    }
  }

  private async persistQuota(next: HardcoverQuotaInfo): Promise<void> {
    this.quota = next;
    this.quotaLoaded = true;
    try {
      const dir = getCacheDir();
      if (!dir) return;
      const file = new File(dir, QUOTA_FILENAME);
      if (file.exists) {
        file.delete();
      }
      file.create();
      file.write(JSON.stringify(next));
    } catch {
      // Non-fatal
    }
  }

  private async incrementDailyCount(blockedUntilMs: number | null = null): Promise<HardcoverQuotaInfo> {
    const current = await this.getQuota();
    const nextCount = current.dailyCount + 1;
    const next: HardcoverQuotaInfo = {
      dayKey: current.dayKey,
      dailyCount: nextCount,
      dailyLimit: FREE_DAILY_LIMIT,
      remainingEstimate: Math.max(0, FREE_DAILY_LIMIT - nextCount),
      blockedUntilMs: blockedUntilMs ?? current.blockedUntilMs,
      updatedAt: new Date().toISOString(),
    };
    await this.persistQuota(next);
    return next;
  }

  async executeQuery<T>(options: {
    cacheKey: string;
    query: string;
    variables?: Record<string, unknown>;
    token: string;
    lane?: HardcoverPriorityLane;
    ttlMs?: number;
    skipCache?: boolean;
    skipCacheWhen?: (data: T) => boolean;
    signal?: AbortSignal;
  }): Promise<{ status: number; data: T | null; errors?: string[]; quota: HardcoverQuotaInfo; fromCache: boolean }> {
    const {
      cacheKey,
      query,
      variables,
      token,
      lane = 'interactive',
      ttlMs = 0,
      skipCache = false,
      skipCacheWhen,
      signal,
    } = options;

    if (signal?.aborted) {
      throw new Error('Aborted');
    }

    if (!skipCache && ttlMs > 0) {
      const cached = await readCacheEnvelope<T>(cacheKey);
      if (cached) {
        return {
          status: 200,
          data: cached.data,
          quota: await this.getQuota(),
          fromCache: true,
        };
      }
    }

    let sharedPromise = this.inFlightByKey.get(cacheKey) as
      | Promise<{ status: number; payload: GraphqlResponse<T> | null; quota: HardcoverQuotaInfo }>
      | undefined;

    if (!sharedPromise) {
      sharedPromise = new Promise<{
        status: number;
        payload: GraphqlResponse<T> | null;
        quota: HardcoverQuotaInfo;
      }>((resolve, reject) => {
        const task: QueuedGraphqlTask<T> = {
          cacheKey,
          query,
          variables,
          token: normalizeHardcoverToken(token),
          lane,
          signal,
          attempts: 0,
          resolve,
          reject,
        };
        if (lane === 'interactive') {
          this.interactiveQueue.push(task as QueuedGraphqlTask<unknown>);
        } else {
          this.backgroundQueue.push(task as QueuedGraphqlTask<unknown>);
        }
        this.scheduleDrain(0);
      }).finally(() => {
        this.inFlightByKey.delete(cacheKey);
      });

      if (!signal) {
        this.inFlightByKey.set(cacheKey, sharedPromise);
      }
    }

    const res = await sharedPromise;
    const errorMsgs = Array.isArray(res.payload?.errors)
      ? res.payload!.errors!.map((e) => e.message).filter((m): m is string => Boolean(m))
      : undefined;

    const data = res.payload?.data ?? null;
    if (res.status >= 200 && res.status < 300 && data !== null && (!errorMsgs || errorMsgs.length === 0) && ttlMs > 0) {
      const shouldSkip = skipCacheWhen ? skipCacheWhen(data) : false;
      if (!shouldSkip) {
        await writeCacheEnvelope(cacheKey, data, ttlMs);
      }
    }

    return {
      status: res.status,
      data,
      errors: errorMsgs,
      quota: res.quota,
      fromCache: false,
    };
  }

  private scheduleDrain(delayMs: number) {
    if (this.drainTimer) {
      clearTimeout(this.drainTimer);
      this.drainTimer = null;
    }
    this.drainTimer = setTimeout(() => {
      this.drainTimer = null;
      void this.drainNext();
    }, Math.max(0, delayMs));
  }

  private nextEligibleDelayMs(lane: HardcoverPriorityLane): number {
    const nowPerf = performance.now();
    const nowWall = Date.now();

    while (this.sendTimestamps.length > 0 && nowPerf - this.sendTimestamps[0] > BURST_WINDOW_MS) {
      this.sendTimestamps.shift();
    }

    let waitMs = 0;
    const blockedUntil = this.quota?.blockedUntilMs;
    if (blockedUntil && blockedUntil > nowWall) {
      waitMs = Math.max(waitMs, blockedUntil - nowWall);
    }

    if (this.sendTimestamps.length >= CONSERVATIVE_PER_MIN_CAP) {
      const oldestResetWait = BURST_WINDOW_MS - (nowPerf - this.sendTimestamps[0]) + 100;
      waitMs = Math.max(waitMs, oldestResetWait);
    }

    const spacing = lane === 'background' ? BACKGROUND_PACE_MS : MIN_REQUEST_SPACING_MS;
    if (this.lastSendMs > 0) {
      const elapsed = nowPerf - this.lastSendMs;
      if (elapsed < spacing) {
        waitMs = Math.max(waitMs, spacing - elapsed);
      }
    }

    return waitMs;
  }

  private async drainNext(): Promise<void> {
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

    const nextTask = !useBackground
      ? this.interactiveQueue.shift()
      : this.backgroundQueue.shift();

    if (!nextTask) return;

    this.isDraining = true;
    try {
      const quotaSnapshot = await this.getQuota();
      if (quotaSnapshot.blockedUntilMs && Date.now() < quotaSnapshot.blockedUntilMs) {
        const secs = Math.max(60, Math.ceil((quotaSnapshot.blockedUntilMs - Date.now()) / 1000));
        if (secs > 120) {
          nextTask.reject(new HardcoverDailyLimitError(secs));
          return;
        }
      }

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

      const sendNow = performance.now();
      this.lastSendMs = sendNow;
      this.sendTimestamps.push(sendNow);

      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, REQUEST_TIMEOUT_MS);

      const onExternalAbort = () => controller.abort();
      nextTask.signal?.addEventListener('abort', onExternalAbort);

      try {
        const response = await fetch(HARDCOVER_GRAPHQL_URL, {
          method: 'POST',
          credentials: 'omit',
          headers: {
            Authorization: `Bearer ${nextTask.token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': `BingeLog/${getCurrentAppVersion()} (Android; ReactNative)`,
          },
          body: JSON.stringify({
            query: nextTask.query,
            variables: nextTask.variables || {},
          }),
          signal: controller.signal,
        });

        const updatedQuota = await this.incrementDailyCount();

        if (response.status === 429) {
          const retryRaw = response.headers.get('Retry-After') || response.headers.get('retry-after');
          const retrySeconds = retryRaw ? Number.parseInt(retryRaw, 10) : 60;
          const validRetry = Number.isFinite(retrySeconds) && retrySeconds > 0 ? retrySeconds : 60;

          if (validRetry > 120) {
            await this.persistQuota({
              ...updatedQuota,
              blockedUntilMs: Date.now() + validRetry * 1000,
            });
            nextTask.reject(new HardcoverDailyLimitError(validRetry));
            return;
          }

          nextTask.attempts += 1;
          if (nextTask.attempts > MAX_RATE_LIMIT_RETRIES) {
            nextTask.reject(new Error('Hardcover rate limit exceeded after retries.'));
            return;
          }

          const cooldownMs = validRetry * 1000;
          await this.persistQuota({ ...updatedQuota, blockedUntilMs: Date.now() + cooldownMs });
          if (nextTask.lane === 'interactive') {
            this.interactiveQueue.unshift(nextTask);
          } else {
            this.backgroundQueue.unshift(nextTask);
          }
          this.scheduleDrain(cooldownMs);
          return;
        }

        let payload: GraphqlResponse<unknown> | null = null;
        const text = await response.text();
        if (text) {
          try {
            payload = JSON.parse(text) as GraphqlResponse<unknown>;
          } catch {
            payload = null;
          }
        }

        nextTask.resolve({
          status: response.status,
          payload,
          quota: updatedQuota,
        });
      } catch (err) {
        if (timedOut) {
          nextTask.reject(new Error('Request to Hardcover timed out.'));
        } else {
          nextTask.reject(err);
        }
      } finally {
        clearTimeout(timer);
        nextTask.signal?.removeEventListener('abort', onExternalAbort);
      }
    } finally {
      this.isDraining = false;
      if (this.interactiveQueue.length > 0 || (this.backgroundQueue.length > 0 && this.appState === 'active')) {
        this.scheduleDrain(10);
      }
    }
  }
}

const scheduler = new HardcoverRequestScheduler();

// ============================================================================
// GraphQL Queries & Normalizers
// ============================================================================

const VERIFY_TOKEN_QUERY = `
  query VerifyHardcoverToken {
    me {
      id
      username
    }
  }
`;

const SEARCH_BOOKS_QUERY = `
  query SearchBooks($query: String!, $perPage: Int!, $page: Int!) {
    search(
      query: $query
      query_type: "Book"
      per_page: $perPage
      page: $page
    ) {
      results
    }
  }
`;

const SEARCH_BY_ISBN_QUERY = `
  query SearchByIsbn($isbn: String!) {
    editions(
      where: {
        _or: [
          { isbn_13: { _eq: $isbn } }
          { isbn_10: { _eq: $isbn } }
        ]
      }
      limit: 10
    ) {
      id
      edition_format
      pages
      audio_seconds
      isbn_13
      isbn_10
      image {
        url
      }
      reading_format {
        format
      }
      book {
        id
        title
        subtitle
        slug
        description
        pages
        release_year
        rating
        ratings_count
        cached_tags
        image {
          url
        }
        contributions {
          contribution
          author {
            id
            name
          }
        }
        book_series {
          position
          series {
            id
            name
            books_count
          }
        }
      }
    }
  }
`;

const BOOK_DETAIL_QUERY = `
  query GetBookDetails($id: Int!) {
    books(where: { id: { _eq: $id } }, limit: 1) {
      id
      title
      subtitle
      slug
      description
      pages
      release_date
      release_year
      rating
      ratings_count
      cached_tags
      image {
        url
      }
      contributions {
        contribution
        author {
          id
          name
          slug
          image {
            url
          }
        }
      }
      book_series {
        position
        series {
          id
          name
          slug
          books_count
        }
      }
      book_mappings(limit: 12) {
        external_id
        platform {
          id
          name
          url
        }
      }
      editions(order_by: { users_count: desc }, limit: 25) {
        id
        title
        subtitle
        edition_format
        edition_information
        users_count
        pages
        audio_seconds
        isbn_13
        isbn_10
        asin
        release_date
        image {
          url
        }
        reading_format {
          format
        }
        language {
          language
        }
        publisher {
          id
          name
          slug
        }
        country {
          id
          name
          code2
        }
        book_mappings(limit: 8) {
          external_id
          platform {
            id
            name
            url
          }
        }
        contributions {
          contribution
          author {
            id
            name
            slug
            image {
              url
            }
          }
        }
      }
    }
  }
`;

const BOOK_DETAIL_FALLBACK_QUERY = `
  query GetBookDetailsBasic($id: Int!) {
    books(where: { id: { _eq: $id } }, limit: 1) {
      id
      title
      subtitle
      slug
      description
      pages
      release_date
      release_year
      rating
      ratings_count
      cached_tags
      image {
        url
      }
      contributions {
        contribution
        author {
          id
          name
          slug
          image {
            url
          }
        }
      }
      book_series {
        position
        series {
          id
          name
          slug
          books_count
        }
      }
      editions(order_by: { users_count: desc }, limit: 25) {
        id
        title
        subtitle
        edition_format
        edition_information
        users_count
        pages
        audio_seconds
        isbn_13
        isbn_10
        asin
        release_date
        image {
          url
        }
        reading_format {
          format
        }
        language {
          language
        }
        publisher {
          id
          name
          slug
        }
        contributions {
          contribution
          author {
            id
            name
            slug
            image {
              url
            }
          }
        }
      }
    }
  }
`;

const AUTHOR_SEARCH_QUERY = `
  query FindAuthorByName($name: String!) {
    authors(where: { name: { _ilike: $name } }, limit: 8) {
      id
      name
      slug
    }
  }
`;

const AUTHOR_DETAIL_QUERY = `
  query GetAuthorDetails($id: Int!) {
    authors(where: { id: { _eq: $id } }, limit: 1) {
      id
      name
      slug
      bio
      born_date
      death_date
      location
      books_count
      image {
        url
      }
      country {
        code2
        name
      }
      contributions(limit: 40, order_by: { id: desc }) {
        contribution
        book {
          id
          title
          subtitle
          slug
          pages
          audio_seconds
          release_year
          rating
          ratings_count
          cached_tags
          image {
            url
          }
          contributions {
            contribution
            author {
              id
              name
            }
          }
        }
      }
    }
  }
`;

const AUTHOR_DETAIL_FALLBACK_QUERY = `
  query GetAuthorDetailsBasic($id: Int!) {
    authors(where: { id: { _eq: $id } }, limit: 1) {
      id
      name
      slug
      bio
      born_date
      death_date
      location
      books_count
      image {
        url
      }
      contributions(limit: 40, order_by: { id: desc }) {
        contribution
        book {
          id
          title
          subtitle
          slug
          pages
          audio_seconds
          release_year
          rating
          ratings_count
          cached_tags
          image {
            url
          }
          contributions {
            contribution
            author {
              id
              name
            }
          }
        }
      }
    }
  }
`;

const SERIES_DETAIL_QUERY = `
  query GetSeriesDetails($id: Int!) {
    series(where: { id: { _eq: $id } }, limit: 1) {
      id
      name
      slug
      description
      books_count
      is_completed
      book_series(order_by: { position: asc }) {
        position
        book {
          id
          title
          subtitle
          slug
          pages
          audio_seconds
          release_year
          rating
          ratings_count
          cached_tags
          image {
            url
          }
          contributions {
            contribution
            author {
              id
              name
            }
          }
        }
      }
    }
  }
`;

const PUBLISHER_DETAIL_QUERY = `
  query GetPublisherDetails($id: Int!) {
    publishers(where: { id: { _eq: $id } }, limit: 1) {
      id
      name
      slug
      editions_count
      editions(order_by: { users_count: desc }, limit: 40) {
        book {
          id
          title
          subtitle
          slug
          pages
          audio_seconds
          release_year
          rating
          ratings_count
          cached_tags
          image {
            url
          }
          contributions {
            contribution
            author {
              id
              name
            }
          }
        }
      }
    }
  }
`;

interface RawGraphqlBookSummary {
  id: number;
  title?: string | null;
  subtitle?: string | null;
  slug?: string | null;
  pages?: number | null;
  audio_seconds?: number | null;
  release_year?: number | null;
  rating?: number | null;
  ratings_count?: number | null;
  cached_tags?: unknown;
  image?: { url?: string | null } | null;
  contributions?: { contribution?: string | null; author?: { id: number; name: string } | null }[];
}

function normalizeGraphqlBookSummary(raw: RawGraphqlBookSummary): HardcoverBookSummary | null {
  if (!raw || !raw.id) return null;
  const { genres, tags } = extractCachedTags(raw.cached_tags);
  const authors = (raw.contributions || [])
    .filter((c) => {
      const role = (c.contribution || '').toLowerCase();
      return !role || role.includes('author') || role.includes('writer');
    })
    .map((c) => c.author?.name)
    .filter((n): n is string => Boolean(n));

  return {
    id: raw.id,
    title: raw.title || 'Untitled Book',
    subtitle: raw.subtitle || undefined,
    slug: raw.slug || undefined,
    authors: Array.from(new Set(authors)),
    releaseYear: typeof raw.release_year === 'number' ? raw.release_year : null,
    pages: typeof raw.pages === 'number' && raw.pages > 0 ? raw.pages : null,
    audioSeconds: typeof raw.audio_seconds === 'number' && raw.audio_seconds > 0 ? raw.audio_seconds : null,
    hasAudiobook: typeof raw.audio_seconds === 'number' && raw.audio_seconds > 0,
    rating: typeof raw.rating === 'number' ? raw.rating : undefined,
    ratingsCount: typeof raw.ratings_count === 'number' ? raw.ratings_count : undefined,
    genres,
    tags,
    coverUrl: raw.image?.url || null,
  };
}

function buildPlatformLink(
  platformName?: string | null,
  platformUrl?: string | null,
  externalId?: string | null,
  countryCode?: string | null
): HardcoverPlatformLink | null {
  const name = (platformName || '').trim();
  if (!name) return null;
  const ext = (externalId || '').trim();
  const baseUrl = (platformUrl || '').trim();
  const lower = name.toLowerCase();

  let targetUrl = '';
  if (/^https?:\/\//i.test(ext)) {
    targetUrl = ext;
  } else if (lower.includes('audible') && ext) {
    targetUrl = `https://www.audible.com/pd/${encodeURIComponent(ext)}`;
  } else if (lower.includes('amazon') && ext) {
    targetUrl = `https://www.amazon.com/dp/${encodeURIComponent(ext)}`;
  } else if (lower.includes('goodreads') && ext) {
    targetUrl = `https://www.goodreads.com/book/show/${encodeURIComponent(ext)}`;
  } else if (lower.includes('storygraph') && ext) {
    targetUrl = `https://app.thestorygraph.com/books/${encodeURIComponent(ext)}`;
  } else if (lower.includes('open library') || lower.includes('openlibrary')) {
    if (ext) targetUrl = `https://openlibrary.org/books/${encodeURIComponent(ext)}`;
  } else if (lower.includes('google') && ext) {
    targetUrl = `https://books.google.com/books?id=${encodeURIComponent(ext)}`;
  } else if (lower.includes('librarything') && ext) {
    targetUrl = `https://www.librarything.com/work/${encodeURIComponent(ext)}`;
  } else if (lower.includes('bookshop') && ext) {
    targetUrl = `https://bookshop.org/a/${encodeURIComponent(ext)}`;
  } else if (lower.includes('kobo') && ext) {
    targetUrl = `https://www.kobo.com/ebook/${encodeURIComponent(ext)}`;
  } else if (/^https?:\/\//i.test(baseUrl)) {
    targetUrl = baseUrl;
  }

  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return null;
  return {
    platformName: name,
    url: targetUrl,
    externalId: ext || undefined,
    ...(countryCode ? { countryCode } : {}),
  };
}

function normalizeMatchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/['"`’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractCachedTags(rawCachedTags: unknown): { genres: string[]; tags: string[] } {
  const genres: string[] = [];
  const tags: string[] = [];
  if (!rawCachedTags || typeof rawCachedTags !== 'object') {
    return { genres, tags };
  }

  const obj = rawCachedTags as Record<string, unknown>;
  const pullNames = (arr: unknown, target: string[]) => {
    if (!Array.isArray(arr)) return;
    for (const entry of arr) {
      if (typeof entry === 'string') {
        target.push(entry);
      } else if (entry && typeof entry === 'object' && typeof (entry as { tag?: string }).tag === 'string') {
        target.push((entry as { tag: string }).tag);
      } else if (entry && typeof entry === 'object' && typeof (entry as { name?: string }).name === 'string') {
        target.push((entry as { name: string }).name);
      }
    }
  };

  pullNames(obj.Genre ?? obj.genre ?? obj.Genres ?? obj.genres, genres);
  pullNames(obj.Tag ?? obj.tag ?? obj.Tags ?? obj.tags, tags);
  return { genres, tags };
}

function normalizeSearchDocument(doc: Record<string, unknown>): HardcoverBookSummary | null {
  const numericId = Number(doc.id);
  if (!Number.isFinite(numericId) || numericId <= 0) return null;

  const genres = Array.isArray(doc.genres) ? doc.genres.filter((x): x is string => typeof x === 'string') : [];
  const tags = Array.isArray(doc.tags) ? doc.tags.filter((x): x is string => typeof x === 'string') : [];
  const authors = Array.isArray(doc.author_names)
    ? doc.author_names.filter((x): x is string => typeof x === 'string')
    : [];

  let coverUrl: string | null = null;
  if (doc.image && typeof doc.image === 'object' && typeof (doc.image as { url?: string }).url === 'string') {
    coverUrl = (doc.image as { url: string }).url;
  } else if (typeof doc.image_url === 'string') {
    coverUrl = doc.image_url;
  }

  const hasAudioFlag =
    Boolean(doc.has_audiobook) ||
    (Array.isArray(doc.reading_formats) &&
      doc.reading_formats.some((f) => String(f).toLowerCase().includes('audio'))) ||
    (typeof doc.audio_seconds === 'number' && doc.audio_seconds > 0);

  let series: HardcoverSeriesRef | null = null;
  if (Array.isArray(doc.series_names) && doc.series_names.length > 0 && typeof doc.series_names[0] === 'string') {
    series = {
      seriesId: 0,
      seriesName: doc.series_names[0],
      position: typeof doc.series_position === 'number' ? doc.series_position : null,
    };
  }

  return {
    id: numericId,
    title: typeof doc.title === 'string' && doc.title ? doc.title : 'Untitled Book',
    subtitle: typeof doc.subtitle === 'string' ? doc.subtitle : undefined,
    slug: typeof doc.slug === 'string' ? doc.slug : undefined,
    authors,
    releaseYear: typeof doc.release_year === 'number' ? doc.release_year : null,
    pages: typeof doc.pages === 'number' && doc.pages > 0 ? doc.pages : null,
    audioSeconds: typeof doc.audio_seconds === 'number' && doc.audio_seconds > 0 ? doc.audio_seconds : null,
    hasAudiobook: hasAudioFlag,
    rating: typeof doc.rating === 'number' ? doc.rating : undefined,
    ratingsCount: typeof doc.ratings_count === 'number' ? doc.ratings_count : undefined,
    series,
    genres,
    tags,
    coverUrl,
  };
}

// ============================================================================
// Public Hardcover Service API
// ============================================================================

export const HardcoverService = {
  /**
   * Read local daily request usage snapshot without making a live API call.
   */
  async getDailyUsage(): Promise<HardcoverQuotaInfo> {
    return scheduler.getQuota();
  },

  /**
   * Clear locally cached Hardcover responses & reset quota snapshot.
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
   * Verify a Hardcover Bearer API token via lightweight `query { me { id username } }`.
   */
  async testApiToken(token: string): Promise<HardcoverTestResult> {
    const cleanToken = normalizeHardcoverToken(token);
    if (!cleanToken) {
      return { valid: false, message: 'Please enter a Hardcover API token.' };
    }

    try {
      interface MeData {
        me?: { id?: number; username?: string } | { id?: number; username?: string }[];
      }

      const res = await scheduler.executeQuery<MeData>({
        cacheKey: `verify_${hashString(cleanToken)}`,
        query: VERIFY_TOKEN_QUERY,
        token: cleanToken,
        lane: 'interactive',
        skipCache: true,
      });

      if (res.status === 401 || res.status === 403) {
        return {
          valid: false,
          message: `Invalid or expired Hardcover token (HTTP ${res.status}).`,
          quota: res.quota,
        };
      }

      if (res.status < 200 || res.status >= 300) {
        return {
          valid: false,
          message: `Hardcover returned HTTP ${res.status}.`,
          quota: res.quota,
        };
      }

      if (res.errors && res.errors.length > 0) {
        return {
          valid: false,
          message: `Hardcover error: ${res.errors[0]}`,
          quota: res.quota,
        };
      }

      const meField = res.data?.me;
      const userObj = Array.isArray(meField) ? meField[0] : meField;
      if (userObj && (userObj.id || userObj.username)) {
        const username = userObj.username ? `@${userObj.username}` : 'account verified';
        return {
          valid: true,
          message: `Connected to Hardcover (${username}). Today: ${res.quota.dailyCount.toLocaleString()} / ${res.quota.dailyLimit.toLocaleString()} requests.`,
          username: userObj.username,
          quota: res.quota,
        };
      }

      return {
        valid: false,
        message: 'Could not verify Hardcover account with this token.',
        quota: res.quota,
      };
    } catch (err) {
      if (err instanceof HardcoverDailyLimitError) {
        return { valid: false, message: err.message };
      }
      const msg = err instanceof Error ? err.message : 'Network error connecting to Hardcover.';
      return { valid: false, message: msg };
    }
  },

  /**
   * Search prose books & audiobooks on Hardcover, excluding comics/graphic novels/manga by default.
   */
  async searchBooks(
    query: string,
    token: string,
    page: number = 1,
    perPage: number = 20,
    options?: { excludeComics?: boolean; signal?: AbortSignal }
  ): Promise<HardcoverSearchResult> {
    const trimmedQuery = query.trim();
    const cleanToken = normalizeHardcoverToken(token);
    if (!trimmedQuery || !cleanToken) {
      return { items: [], found: 0, page };
    }

    const excludeComics = options?.excludeComics !== false;
    const clampedPerPage = Math.max(1, Math.min(30, perPage));
    const cacheKey = `hc_search_${trimmedQuery.toLowerCase()}_p${page}_n${clampedPerPage}`;

    interface RawSearchData {
      search?: {
        results?: string | { found?: number; hits?: { document?: Record<string, unknown> }[] };
      };
    }

    const res = await scheduler.executeQuery<RawSearchData>({
      cacheKey,
      query: SEARCH_BOOKS_QUERY,
      variables: { query: trimmedQuery, perPage: clampedPerPage, page },
      token: cleanToken,
      lane: 'interactive',
      ttlMs: HARDCOVER_CACHE_TTL.SEARCH,
      skipCacheWhen: (d) => {
        const raw = typeof d.search?.results === 'string' ? JSON.parse(d.search.results) : d.search?.results;
        const hits = Array.isArray(raw?.hits) ? raw.hits : [];
        return hits.length === 0;
      },
      signal: options?.signal,
    });

    if (res.status < 200 || res.status >= 300 || !res.data?.search?.results) {
      throw new Error(`Hardcover search failed (HTTP ${res.status})`);
    }

    let parsedResults = res.data.search.results;
    if (typeof parsedResults === 'string') {
      parsedResults = JSON.parse(parsedResults) as {
        found?: number;
        hits?: { document?: Record<string, unknown> }[];
      };
    }

    const hits = Array.isArray(parsedResults?.hits) ? parsedResults.hits : [];
    const normalized = hits
      .map((h) => (h?.document ? normalizeSearchDocument(h.document) : null))
      .filter((item): item is HardcoverBookSummary => item !== null);

    const filtered = excludeComics
      ? normalized.filter((item) => !isHardcoverComicTags([...item.genres, ...item.tags]))
      : normalized;

    return {
      items: filtered,
      found: typeof parsedResults?.found === 'number' ? parsedResults.found : filtered.length,
      page,
    };
  },

  /**
   * Fetch full book & audiobook edition details in a single GraphQL request,
   * falling back automatically if optional permission-restricted fields fail.
   */
  async getBookDetails(
    bookId: number,
    token: string,
    signal?: AbortSignal
  ): Promise<HardcoverBookDetail | null> {
    const cleanToken = normalizeHardcoverToken(token);
    if (!bookId || !cleanToken) return null;

    interface RawContribution {
      contribution?: string | null;
      author?: {
        id: number;
        name: string;
        slug?: string | null;
        image?: { url?: string | null } | null;
      } | null;
    }

    interface RawBookMapping {
      external_id?: string | null;
      platform?: { id: number; name?: string | null; url?: string | null } | null;
    }

    interface RawEdition {
      id: number;
      title?: string;
      subtitle?: string | null;
      edition_format?: string;
      edition_information?: string | null;
      users_count?: number | null;
      pages?: number | null;
      audio_seconds?: number | null;
      isbn_13?: string | null;
      isbn_10?: string | null;
      asin?: string | null;
      release_date?: string | null;
      image?: { url?: string | null } | null;
      reading_format?: { format?: string | null } | null;
      language?: { language?: string | null } | null;
      publisher?: { id: number; name?: string | null; slug?: string | null } | null;
      country?: { id?: number; name?: string | null; code2?: string | null } | null;
      book_mappings?: RawBookMapping[];
      contributions?: RawContribution[];
    }

    interface RawBook {
      id: number;
      title: string;
      subtitle?: string | null;
      slug?: string | null;
      description?: string | null;
      pages?: number | null;
      release_date?: string | null;
      release_year?: number | null;
      rating?: number | null;
      ratings_count?: number | null;
      cached_tags?: unknown;
      image?: { url?: string | null } | null;
      contributions?: RawContribution[];
      book_series?: {
        position?: number | null;
        series?: { id: number; name: string; slug?: string | null; books_count?: number | null } | null;
      }[];
      book_mappings?: RawBookMapping[];
      editions?: RawEdition[];
    }

    const cacheKey = `hc_book_v2_${bookId}`;
    let res = await scheduler.executeQuery<{ books?: RawBook[] }>({
      cacheKey,
      query: BOOK_DETAIL_QUERY,
      variables: { id: bookId },
      token: cleanToken,
      lane: 'interactive',
      ttlMs: HARDCOVER_CACHE_TTL.BOOK_DETAIL,
      signal,
    });

    if (res.errors && res.errors.length > 0 && !res.data?.books?.[0]) {
      res = await scheduler.executeQuery<{ books?: RawBook[] }>({
        cacheKey,
        query: BOOK_DETAIL_FALLBACK_QUERY,
        variables: { id: bookId },
        token: cleanToken,
        lane: 'interactive',
        ttlMs: HARDCOVER_CACHE_TTL.BOOK_DETAIL,
        skipCache: true,
        signal,
      });
      if (res.status >= 200 && res.status < 300 && res.data?.books?.[0]) {
        await writeCacheEnvelope(cacheKey, res.data, HARDCOVER_CACHE_TTL.BOOK_DETAIL);
      }
    }

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Hardcover book detail failed (HTTP ${res.status})`);
    }

    const raw = res.data?.books?.[0];
    if (!raw) return null;

    const { genres, tags } = extractCachedTags(raw.cached_tags);

    const contributorMap = new Map<string, HardcoverContributorRef>();
    const addContributor = (c: RawContribution, defaultRole: string) => {
      if (!c?.author?.id || !c.author.name) return;
      const role = (c.contribution || '').trim() || defaultRole;
      const key = `${c.author.id}:${role.toLowerCase()}`;
      if (!contributorMap.has(key)) {
        contributorMap.set(key, {
          id: c.author.id,
          name: c.author.name,
          role,
          slug: c.author.slug || undefined,
          imageUrl: c.author.image?.url || null,
        });
      }
    };

    (raw.contributions || []).forEach((c) => addContributor(c, 'Author'));

    const authors = (raw.contributions || [])
      .filter((c) => {
        const role = (c.contribution || '').toLowerCase();
        return !role || role.includes('author') || role.includes('writer');
      })
      .map((c) => c.author?.name)
      .filter((n): n is string => Boolean(n));

    const publisherMap = new Map<number, HardcoverPublisherRef>();
    const platformLinkMap = new Map<string, HardcoverPlatformLink>();

    const registerMapping = (m: RawBookMapping) => {
      const link = buildPlatformLink(m.platform?.name, m.platform?.url, m.external_id);
      if (link && !platformLinkMap.has(link.url)) {
        platformLinkMap.set(link.url, link);
      }
    };

    (raw.book_mappings || []).forEach(registerMapping);

    const editions: HardcoverEditionInfo[] = (raw.editions || []).map((ed) => {
      const narratorRefs: HardcoverContributorRef[] = [];
      const narrators: string[] = [];
      (ed.contributions || []).forEach((c) => {
        const roleLower = (c.contribution || '').toLowerCase();
        if (roleLower.includes('narrator') && c.author?.id && c.author.name) {
          narrators.push(c.author.name);
          narratorRefs.push({
            id: c.author.id,
            name: c.author.name,
            role: c.contribution || 'Narrator',
            slug: c.author.slug || undefined,
            imageUrl: c.author.image?.url || null,
          });
          addContributor(c, 'Narrator');
        }
      });

      let pubRef: HardcoverPublisherRef | null = null;
      if (ed.publisher?.id && ed.publisher.name) {
        pubRef = {
          id: ed.publisher.id,
          name: ed.publisher.name,
          slug: ed.publisher.slug || undefined,
        };
        if (!publisherMap.has(pubRef.id)) {
          publisherMap.set(pubRef.id, pubRef);
        }
      }

      const code2 = ed.country?.code2?.trim().toUpperCase() || null;

      const edLinks: HardcoverPlatformLink[] = [];
      (ed.book_mappings || []).forEach((m) => {
        const link = buildPlatformLink(m.platform?.name, m.platform?.url, m.external_id, code2);
        if (link) {
          edLinks.push(link);
          const mapKey = `${link.url}_${code2 || ''}`;
          if (!platformLinkMap.has(mapKey)) {
            platformLinkMap.set(mapKey, link);
          }
        }
      });

      if (ed.asin) {
        const fmt = `${ed.edition_format || ''} ${ed.reading_format?.format || ''}`.toLowerCase();
        const isAud = Boolean(ed.audio_seconds) || fmt.includes('audio') || fmt.includes('listen');
        const asinLink = buildPlatformLink(
          isAud ? 'Audible' : 'Amazon',
          undefined,
          ed.asin,
          code2
        );
        if (asinLink) {
          edLinks.push(asinLink);
          const mapKey = `${asinLink.url}_${code2 || ''}`;
          if (!platformLinkMap.has(mapKey)) {
            platformLinkMap.set(mapKey, asinLink);
          }
        }
      }

      return {
        id: ed.id,
        title: ed.title,
        subtitle: ed.subtitle || undefined,
        editionFormat: ed.edition_format,
        readingFormat: ed.reading_format?.format || undefined,
        editionInformation: ed.edition_information?.trim() || undefined,
        language: ed.language?.language?.trim() || null,
        usersCount: typeof ed.users_count === 'number' ? ed.users_count : null,
        pages: typeof ed.pages === 'number' && ed.pages > 0 ? ed.pages : null,
        audioSeconds:
          typeof ed.audio_seconds === 'number' && ed.audio_seconds > 0 ? ed.audio_seconds : null,
        narrators: Array.from(new Set(narrators)),
        narratorRefs,
        publisher: pubRef,
        countryCode: code2,
        countryName: ed.country?.name || null,
        platformLinks: edLinks,
        isbn13: ed.isbn_13 || undefined,
        isbn10: ed.isbn_10 || undefined,
        asin: ed.asin || undefined,
        releaseDate: ed.release_date || undefined,
        coverUrl: ed.image?.url || null,
      };
    });

    if (raw.slug) {
      const hcUrl = `https://hardcover.app/books/${raw.slug}`;
      if (!platformLinkMap.has(hcUrl)) {
        platformLinkMap.set(hcUrl, { platformName: 'Hardcover', url: hcUrl });
      }
    }

    const originCountry =
      editions.find((ed) => ed.countryCode && ed.countryCode.length === 2)?.countryCode || null;

    const audiobookEditions = editions.filter((ed) => {
      const fmt = `${ed.editionFormat || ''} ${ed.readingFormat || ''}`.toLowerCase();
      return Boolean(ed.audioSeconds) || fmt.includes('audio') || fmt.includes('listen');
    });

    const firstAudioDuration = audiobookEditions.find((ed) => ed.audioSeconds)?.audioSeconds ?? null;
    const primarySeries = raw.book_series?.[0];

    return {
      id: raw.id,
      title: raw.title,
      subtitle: raw.subtitle || undefined,
      slug: raw.slug || undefined,
      description: raw.description || '',
      authors: Array.from(new Set(authors)),
      contributors: Array.from(contributorMap.values()),
      publishers: Array.from(publisherMap.values()),
      originCountry,
      platformLinks: Array.from(platformLinkMap.values()),
      releaseDate: raw.release_date || undefined,
      releaseYear: typeof raw.release_year === 'number' ? raw.release_year : null,
      pages: typeof raw.pages === 'number' && raw.pages > 0 ? raw.pages : null,
      audioSeconds: firstAudioDuration,
      hasAudiobook: audiobookEditions.length > 0,
      rating: typeof raw.rating === 'number' ? raw.rating : undefined,
      ratingsCount: typeof raw.ratings_count === 'number' ? raw.ratings_count : undefined,
      series: primarySeries?.series
        ? {
            seriesId: primarySeries.series.id,
            seriesName: primarySeries.series.name,
            position: typeof primarySeries.position === 'number' ? primarySeries.position : null,
            booksCount: primarySeries.series.books_count ?? null,
          }
        : null,
      genres,
      tags,
      coverUrl: raw.image?.url || null,
      editions,
      audiobookEditions,
    };
  },

  /**
   * Search Hardcover authors by exact/case-insensitive name for cross-provider person resolution.
   */
  async findAuthorByName(
    name: string,
    token: string,
    signal?: AbortSignal
  ): Promise<{ id: number; name: string; slug?: string }[]> {
    const cleanName = name.trim();
    const cleanToken = normalizeHardcoverToken(token);
    if (!cleanName || !cleanToken) return [];

    const cacheKey = `hc_author_search_${cleanName.toLowerCase()}`;
    const res = await scheduler.executeQuery<{
      authors?: { id: number; name: string; slug?: string | null }[];
    }>({
      cacheKey,
      query: AUTHOR_SEARCH_QUERY,
      variables: { name: cleanName },
      token: cleanToken,
      lane: 'interactive',
      ttlMs: HARDCOVER_CACHE_TTL.ENTITY_DETAIL,
      signal,
    });

    if (res.status < 200 || res.status >= 300 || !Array.isArray(res.data?.authors)) {
      return [];
    }

    return res.data.authors
      .filter((a) => a && typeof a.id === 'number' && typeof a.name === 'string')
      .map((a) => ({ id: a.id, name: a.name, slug: a.slug || undefined }));
  },

  /**
   * Fetch author / narrator bio, portrait, and bibliography for EntityModal & Discover.
   */
  async getAuthorDetails(
    authorId: number,
    token: string,
    signal?: AbortSignal,
    fallbackName?: string
  ): Promise<HardcoverAuthorDetail | null> {
    const cleanToken = normalizeHardcoverToken(token);
    if (!authorId || !cleanToken) return null;

    interface RawAuthor {
      id: number;
      name: string;
      slug?: string | null;
      bio?: string | null;
      born_date?: string | null;
      death_date?: string | null;
      location?: string | null;
      books_count?: number | null;
      image?: { url?: string | null } | null;
      country?: { code2?: string | null; name?: string | null } | null;
      contributions?: { contribution?: string | null; book?: RawGraphqlBookSummary | null }[];
    }

    const cacheKey = `hc_author_${authorId}`;
    let res = await scheduler.executeQuery<{ authors?: RawAuthor[] }>({
      cacheKey,
      query: AUTHOR_DETAIL_QUERY,
      variables: { id: authorId },
      token: cleanToken,
      lane: 'interactive',
      ttlMs: HARDCOVER_CACHE_TTL.ENTITY_DETAIL,
      signal,
    });

    if (res.errors && res.errors.length > 0 && !res.data?.authors?.[0]) {
      res = await scheduler.executeQuery<{ authors?: RawAuthor[] }>({
        cacheKey,
        query: AUTHOR_DETAIL_FALLBACK_QUERY,
        variables: { id: authorId },
        token: cleanToken,
        lane: 'interactive',
        ttlMs: HARDCOVER_CACHE_TTL.ENTITY_DETAIL,
        skipCache: true,
        signal,
      });
      if (res.status >= 200 && res.status < 300 && res.data?.authors?.[0]) {
        await writeCacheEnvelope(cacheKey, res.data, HARDCOVER_CACHE_TTL.ENTITY_DETAIL);
      }
    }

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Hardcover author lookup failed (HTTP ${res.status})`);
    }

    const raw = res.data?.authors?.[0];
    if (!raw) return null;

    const worksMap = new Map<number, HardcoverBookSummary>();
    for (const c of raw.contributions || []) {
      if (!c?.book) continue;
      const summary = normalizeGraphqlBookSummary(c.book);
      if (summary && !isHardcoverComicTags([...summary.genres, ...summary.tags]) && !worksMap.has(summary.id)) {
        worksMap.set(summary.id, summary);
      }
    }

    let works = Array.from(worksMap.values());
    if (works.length === 0 && (raw.name || fallbackName)) {
      try {
        const searchFallback = await this.searchBooks(raw.name || fallbackName || '', cleanToken, 1, 15, {
          excludeComics: true,
          signal,
        });
        works = searchFallback.items;
      } catch {
        // Non-fatal
      }
    }

    return {
      id: raw.id,
      name: raw.name,
      slug: raw.slug || undefined,
      bio: raw.bio || undefined,
      bornDate: raw.born_date || null,
      deathDate: raw.death_date || null,
      location: raw.location || null,
      countryCode: raw.country?.code2?.trim().toUpperCase() || null,
      booksCount: typeof raw.books_count === 'number' ? raw.books_count : works.length,
      imageUrl: raw.image?.url || null,
      works,
    };
  },

  /**
   * Fetch all books in a Hardcover series ordered by reading position.
   */
  async getSeriesDetails(
    seriesId: number,
    token: string,
    signal?: AbortSignal
  ): Promise<HardcoverSeriesDetail | null> {
    const cleanToken = normalizeHardcoverToken(token);
    if (!seriesId || !cleanToken) return null;

    interface RawSeries {
      id: number;
      name: string;
      slug?: string | null;
      description?: string | null;
      books_count?: number | null;
      is_completed?: boolean | null;
      book_series?: { position?: number | null; book?: RawGraphqlBookSummary | null }[];
    }

    const res = await scheduler.executeQuery<{ series?: RawSeries[] }>({
      cacheKey: `hc_series_${seriesId}`,
      query: SERIES_DETAIL_QUERY,
      variables: { id: seriesId },
      token: cleanToken,
      lane: 'interactive',
      ttlMs: HARDCOVER_CACHE_TTL.SERIES_DETAIL,
      signal,
    });

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Hardcover series lookup failed (HTTP ${res.status})`);
    }

    const raw = res.data?.series?.[0];
    if (!raw) return null;

    const booksMap = new Map<number, HardcoverBookSummary & { position?: number | null }>();
    for (const bs of raw.book_series || []) {
      if (!bs?.book) continue;
      const summary = normalizeGraphqlBookSummary(bs.book);
      if (!summary) continue;
      const existing = booksMap.get(summary.id);
      if (!existing) {
        booksMap.set(summary.id, {
          ...summary,
          position: typeof bs.position === 'number' ? bs.position : null,
          series: {
            seriesId: raw.id,
            seriesName: raw.name,
            position: typeof bs.position === 'number' ? bs.position : null,
            booksCount: raw.books_count ?? null,
          },
        });
      }
    }

    const books = Array.from(booksMap.values()).sort(
      (a, b) => (a.position ?? 9999) - (b.position ?? 9999)
    );

    return {
      id: raw.id,
      name: raw.name,
      slug: raw.slug || undefined,
      description: raw.description || undefined,
      booksCount: raw.books_count ?? books.length,
      isCompleted: Boolean(raw.is_completed),
      books,
    };
  },

  /**
   * Fetch publisher info & notable published books from Hardcover.
   */
  async getPublisherDetails(
    publisherId: number,
    token: string,
    signal?: AbortSignal
  ): Promise<HardcoverPublisherDetail | null> {
    const cleanToken = normalizeHardcoverToken(token);
    if (!publisherId || !cleanToken) return null;

    interface RawPublisher {
      id: number;
      name?: string | null;
      slug?: string | null;
      editions_count?: number | null;
      editions?: { book?: RawGraphqlBookSummary | null }[];
    }

    const res = await scheduler.executeQuery<{ publishers?: RawPublisher[] }>({
      cacheKey: `hc_publisher_${publisherId}`,
      query: PUBLISHER_DETAIL_QUERY,
      variables: { id: publisherId },
      token: cleanToken,
      lane: 'interactive',
      ttlMs: HARDCOVER_CACHE_TTL.ENTITY_DETAIL,
      signal,
    });

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Hardcover publisher lookup failed (HTTP ${res.status})`);
    }

    const raw = res.data?.publishers?.[0];
    if (!raw) return null;

    const worksMap = new Map<number, HardcoverBookSummary>();
    for (const ed of raw.editions || []) {
      if (!ed?.book) continue;
      const summary = normalizeGraphqlBookSummary(ed.book);
      if (summary && !isHardcoverComicTags([...summary.genres, ...summary.tags]) && !worksMap.has(summary.id)) {
        worksMap.set(summary.id, summary);
      }
    }

    return {
      id: raw.id,
      name: raw.name || 'Publisher',
      slug: raw.slug || undefined,
      editionsCount: raw.editions_count ?? null,
      works: Array.from(worksMap.values()),
    };
  },

  /**
   * Search Hardcover books prioritizing items tagged with the selected genre name.
   */
  async searchBooksByGenre(
    genreName: string,
    token: string,
    page: number = 1,
    signal?: AbortSignal
  ): Promise<HardcoverSearchResult> {
    const res = await this.searchBooks(genreName, token, page, 20, {
      excludeComics: true,
      signal,
    });
    const targetLower = genreName.trim().toLowerCase();
    const sorted = [...res.items].sort((a, b) => {
      const aMatch = [...a.genres, ...a.tags].some((g) => g.toLowerCase() === targetLower) ? 1 : 0;
      const bMatch = [...b.genres, ...b.tags].some((g) => g.toLowerCase() === targetLower) ? 1 : 0;
      return bMatch - aMatch;
    });
    return { ...res, items: sorted };
  },

  /**
   * Cross-provider purchase/storefront link lookup via Hardcover for Comics & Manga
   * when the user has configured a Hardcover API token.
   */
  async findCrossProviderPurchaseLinks(
    title: string,
    token: string,
    options?: { isbn?: string | null; signal?: AbortSignal }
  ): Promise<{ hardcoverUrl?: string; links: HardcoverPlatformLink[] } | null> {
    const cleanToken = normalizeHardcoverToken(token);
    const cleanTitle = title.trim();
    const cleanIsbn = options?.isbn?.trim() || '';
    if (!cleanToken || (!cleanTitle && !cleanIsbn)) return null;

    const cacheKey = `hc_crosslinks_${hashString(`${cleanIsbn}|${cleanTitle.toLowerCase()}`)}`;
    const cached = await readCacheEnvelope<{ hardcoverUrl?: string; links: HardcoverPlatformLink[] } | null>(cacheKey);
    if (cached) {
      return cached.data;
    }

    try {
      const searchRes = await this.searchBooks(cleanIsbn || cleanTitle, cleanToken, 1, 5, {
        excludeComics: false,
        signal: options?.signal,
      });

      const normTarget = normalizeMatchText(cleanTitle);
      const matched =
        searchRes.items.find((item) => {
          const normItem = normalizeMatchText(item.title);
          return normItem === normTarget || normItem.startsWith(normTarget) || normTarget.startsWith(normItem);
        }) || (cleanIsbn ? searchRes.items[0] : undefined);

      if (!matched) {
        await writeCacheEnvelope(cacheKey, null, HARDCOVER_CACHE_TTL.CROSS_LINK_MISS);
        return null;
      }

      const detail = await this.getBookDetails(matched.id, cleanToken, options?.signal);
      if (!detail) {
        await writeCacheEnvelope(cacheKey, null, HARDCOVER_CACHE_TTL.CROSS_LINK_MISS);
        return null;
      }

      const hardcoverUrl = detail.slug ? `https://hardcover.app/books/${detail.slug}` : undefined;
      const payload = {
        hardcoverUrl,
        links: detail.platformLinks,
      };
      await writeCacheEnvelope(cacheKey, payload, HARDCOVER_CACHE_TTL.BOOK_DETAIL);
      return payload;
    } catch {
      return null;
    }
  },

  /**
   * Look up books/audiobooks by exact ISBN-10 or ISBN-13 via Hardcover editions table,
   * falling back to standard text search if no direct edition match exists.
   */
  async searchByIsbn(
    isbn: string,
    token: string,
    signal?: AbortSignal
  ): Promise<HardcoverIsbnBookResult[]> {
    const cleanIsbn = isbn.replace(/[\s-]+/g, '').toUpperCase();
    const cleanToken = normalizeHardcoverToken(token);
    if (!cleanIsbn || !cleanToken) return [];

    interface RawEditionLookupItem {
      id: number;
      edition_format?: string;
      pages?: number | null;
      audio_seconds?: number | null;
      isbn_13?: string | null;
      isbn_10?: string | null;
      image?: { url?: string | null } | null;
      reading_format?: { format?: string | null } | null;
      book?: {
        id: number;
        title?: string;
        subtitle?: string;
        slug?: string;
        description?: string;
        pages?: number | null;
        release_year?: number | null;
        rating?: number | null;
        ratings_count?: number | null;
        cached_tags?: unknown;
        image?: { url?: string | null } | null;
        contributions?: { contribution?: string; author?: { id: number; name?: string } | null }[];
        book_series?: {
          position?: number | null;
          series?: { id: number; name?: string; books_count?: number | null } | null;
        }[];
      } | null;
    }

    try {
      const res = await scheduler.executeQuery<{ editions?: RawEditionLookupItem[] }>({
        cacheKey: `hc_isbn_${cleanIsbn}`,
        query: SEARCH_BY_ISBN_QUERY,
        variables: { isbn: cleanIsbn },
        token: cleanToken,
        lane: 'interactive',
        ttlMs: HARDCOVER_CACHE_TTL.SEARCH,
        skipCacheWhen: (d) => !Array.isArray(d?.editions) || d.editions.length === 0,
        signal,
      });

      const editions = Array.isArray(res.data?.editions) ? res.data.editions : [];
      if (res.status >= 200 && res.status < 300 && editions.length > 0) {
        const results: HardcoverIsbnBookResult[] = [];
        const seenKeys = new Set<string>();

        for (const ed of editions) {
          const bk = ed.book;
          if (!bk || !bk.id || !bk.title) continue;
          const fmt = `${ed.edition_format || ''} ${ed.reading_format?.format || ''}`.toLowerCase();
          const isAudiobookEdition =
            Boolean(ed.audio_seconds && ed.audio_seconds > 0) ||
            fmt.includes('audio') ||
            fmt.includes('listen');
          const key = `${bk.id}_${ed.id}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);

          const authors = Array.from(
            new Set(
              (bk.contributions || [])
                .filter((c) => {
                  const role = (c.contribution || '').toLowerCase();
                  return !role || role.includes('author') || role.includes('writer');
                })
                .map((c) => c.author?.name?.trim())
                .filter((n): n is string => Boolean(n))
            )
          );
          const { genres, tags } = extractCachedTags(bk.cached_tags);
          const primarySeries = (bk.book_series || []).find((s) => s.series?.id && s.series?.name);

          results.push({
            id: bk.id,
            title: bk.title,
            subtitle: bk.subtitle || undefined,
            slug: bk.slug || undefined,
            authors,
            releaseYear: typeof bk.release_year === 'number' ? bk.release_year : null,
            pages: typeof ed.pages === 'number' && ed.pages > 0 ? ed.pages : bk.pages ?? null,
            audioSeconds:
              typeof ed.audio_seconds === 'number' && ed.audio_seconds > 0
                ? ed.audio_seconds
                : null,
            hasAudiobook: isAudiobookEdition,
            rating: typeof bk.rating === 'number' ? bk.rating : undefined,
            ratingsCount: typeof bk.ratings_count === 'number' ? bk.ratings_count : undefined,
            series: primarySeries?.series
              ? {
                  seriesId: primarySeries.series.id,
                  seriesName: primarySeries.series.name || '',
                  position: typeof primarySeries.position === 'number' ? primarySeries.position : null,
                  booksCount: primarySeries.series.books_count ?? null,
                }
              : null,
            genres,
            tags,
            coverUrl: ed.image?.url || bk.image?.url || null,
            matchedEditionId: ed.id,
            matchedEditionFormat: ed.edition_format || ed.reading_format?.format || undefined,
            matchedIsbn: ed.isbn_13 || ed.isbn_10 || cleanIsbn,
            isAudiobookEdition,
          });
        }

        if (results.length > 0) return results;
      }
    } catch {
      // Fall through to text search
    }

    const fallback = await this.searchBooks(cleanIsbn, cleanToken, 1, 10, {
      excludeComics: false,
      signal,
    });
    return fallback.items.map((item) => ({ ...item, matchedIsbn: cleanIsbn }));
  },
};
