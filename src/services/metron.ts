import { AppState, AppStateStatus } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { getCurrentAppVersion } from '@/services/updateService';

const METRON_BASE_URL = 'https://metron.cloud/api/';
const BURST_WINDOW_MS = 62_000; // +2s slack over Metron's 60s window for TLS/auth boundary jitter
const DEFAULT_INTERACTIVE_PACE_MS = 3_200;
const BACKGROUND_BULK_PACE_MS = 4_300; // ~70% burst utilization (~14 req/min)
const REQUEST_TIMEOUT_MS = 18_000;
const MAX_RATE_LIMIT_RETRIES = 3;

const DAY_MS = 24 * 60 * 60 * 1000;
export const METRON_CACHE_TTL = {
  SERIES_TYPE: 30 * DAY_MS,
  ISSUE_DETAIL: 30 * DAY_MS,
  COMPLETED_SERIES: 30 * DAY_MS,
  ONGOING_SERIES: 1 * DAY_MS,
  SEARCH: 30 * 60 * 1000,
} as const;

export type MetronPriorityLane = 'interactive' | 'background';
export type ComicSeriesCategory = 'single_issue' | 'collected' | 'one_shot';

export interface MetronRateLimitInfo {
  burstLimit: number | null;
  burstRemaining: number | null;
  burstReset: number | null; // Unix epoch seconds (UTC)
  sustainedLimit: number | null;
  sustainedRemaining: number | null;
  sustainedReset: number | null; // Unix epoch seconds (UTC)
  blockedUntilMs: number | null; // Wall-clock timestamp (Date.now()) if daily/burst blocked
  updatedAt: string;
}

export interface MetronTestResult {
  valid: boolean;
  message: string;
  rateLimit?: MetronRateLimitInfo;
}

export interface MetronBaseSeries {
  id: number;
  series: string;
  volume?: number;
  year_began?: number | null;
  year_end?: number | null;
  issue_count?: number;
  publisher?: { id: number; name: string } | null;
  series_type?: { id: number; name: string } | null;
  cv_id?: number | null;
  gcd_id?: number | null;
  modified?: string;
}

export interface MetronSeriesDetail {
  id: number;
  name: string;
  volume?: number;
  year_began?: number | null;
  year_end?: number | null;
  desc?: string;
  issue_count?: number;
  language?: string | null;
  genres?: { id: number; name: string }[];
  status?: string;
  publisher?: { id: number; name: string } | null;
  imprint?: { id: number; name: string } | null;
  series_type?: { id: number; name: string } | null;
  associated?: { id: number; series: string }[];
  resource_url?: string | null;
  modified?: string;
}

export interface MetronCreatorDetail {
  id: number;
  name: string;
  birth?: string | null;
  death?: string | null;
  desc?: string;
  image?: string | null;
  alias?: string[];
  resource_url?: string | null;
}

export interface MetronCharacterDetail {
  id: number;
  name: string;
  alias?: string[];
  desc?: string;
  image?: string | null;
  creators?: { id: number; name: string }[];
  teams?: { id: number; name: string }[];
  universes?: { id: number; name: string }[];
  resource_url?: string | null;
}

export interface MetronPublisherDetail {
  id: number;
  name: string;
  founded?: number | null;
  country?: string | null;
  desc?: string;
  image?: string | null;
  resource_url?: string | null;
}

export interface MetronArcDetail {
  id: number;
  name: string;
  desc?: string;
  image?: string | null;
  resource_url?: string | null;
}

export interface MetronBaseIssue {
  id: number;
  number: string;
  issue: string;
  cover_date?: string | null;
  store_date?: string | null;
  foc_date?: string | null;
  image?: string | null;
  cover_hash?: string | null;
  series?: {
    id: number;
    name: string;
    volume?: number;
    year_began?: number | null;
  };
  modified?: string;
}

export interface MetronIssueDetail {
  id: number;
  number: string;
  issue: string;
  collectionTitle: string; // Raw JSON `title`
  storyTitles: string[]; // Raw JSON `name` (array of story titles)
  desc?: string;
  page: number | null;
  price?: string | null;
  sku?: string | null;
  rating?: { id: number; name: string } | null;
  coverDate: string | null;
  storeDate: string | null;
  effectiveReleaseDate: string | null;
  image: string | null;
  isbn?: string | null;
  upc?: string | null;
  series?: {
    id: number;
    name: string;
    volume?: number;
    year_began?: number | null;
  } | null;
  credits?: {
    id: number;
    creator: string;
    role: { id: number; name: string }[];
  }[];
  characters?: { id: number; name: string; modified?: string }[];
  teams?: { id: number; name: string; modified?: string }[];
  universes?: { id: number; name: string }[];
  arcs?: { id: number; name: string }[];
  resourceUrl?: string | null;
  modified?: string;
}

export interface MetronPaginatedResponse<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export class MetronDailyLimitError extends Error {
  retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message?: string) {
    super(
      message ||
        `Metron daily API limit reached. Resets in ${Math.max(1, Math.ceil(retryAfterSeconds / 60))} minutes.`
    );
    this.name = 'MetronDailyLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function detectSeriesCategory(seriesTypeName?: string | null): ComicSeriesCategory {
  const lower = (seriesTypeName || '').toLowerCase();
  if (lower.includes('one-shot') || lower.includes('one shot')) {
    return 'one_shot';
  }
  if (
    lower.includes('trade paperback') ||
    lower.includes('tpb') ||
    lower.includes('hardcover') ||
    lower.includes('omnibus') ||
    lower.includes('graphic novel') ||
    lower.includes('compendium') ||
    lower.includes('deluxe') ||
    lower.includes('absolute')
  ) {
    return 'collected';
  }
  return 'single_issue';
}

function parseIssueNumberParts(numStr?: string | null): { numeric: number | null; suffix: string } {
  const raw = (numStr || '').trim();
  if (!raw) return { numeric: null, suffix: '' };
  if (raw === '1/2') return { numeric: 0.5, suffix: '' };

  const match = raw.match(/^(-?\d+(?:\.\d+)?)\s*(.*)$/);
  if (match) {
    return {
      numeric: parseFloat(match[1]),
      suffix: (match[2] || '').toLowerCase(),
    };
  }
  return { numeric: null, suffix: raw.toLowerCase() };
}

/**
 * Natural issue-number comparator supporting non-integer numbers ("0", "1/2", "1.1", "1A", "Annual 1")
 * with date and numeric ID tie-breakers.
 */
export function compareComicIssueNumbers(a: MetronBaseIssue, b: MetronBaseIssue): number {
  const pa = parseIssueNumberParts(a.number);
  const pb = parseIssueNumberParts(b.number);

  if (pa.numeric !== null && pb.numeric !== null) {
    if (pa.numeric !== pb.numeric) return pa.numeric - pb.numeric;
    if (pa.suffix !== pb.suffix) return pa.suffix.localeCompare(pb.suffix);
  } else if (pa.numeric !== null) {
    return -1;
  } else if (pb.numeric !== null) {
    return 1;
  }

  const dateA = a.store_date || a.cover_date || '';
  const dateB = b.store_date || b.cover_date || '';
  if (dateA && dateB && dateA !== dateB) {
    return dateA.localeCompare(dateB);
  }

  return a.id - b.id;
}

// ============================================================================
// URL Builder & Deterministic Cache Keying
// ============================================================================

function buildMetronRequest(
  path: string,
  params?: Record<string, string | number | boolean | undefined>
): { url: string; cacheKey: string } {
  let cleanPath = path.trim().replace(/^\/+/, '');
  if (!cleanPath.endsWith('/')) {
    cleanPath = `${cleanPath}/`;
  }

  const sortedEntries: [string, string][] = [];
  if (params) {
    for (const key of Object.keys(params).sort()) {
      const value = params[key];
      if (value !== undefined && value !== null && String(value) !== '') {
        sortedEntries.push([key, String(value)]);
      }
    }
  }

  const queryString = sortedEntries
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const url = queryString
    ? `${METRON_BASE_URL}${cleanPath}?${queryString}`
    : `${METRON_BASE_URL}${cleanPath}`;

  const cacheKey = queryString ? `${cleanPath}?${queryString}` : cleanPath;
  return { url, cacheKey };
}

function hashString(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function cacheKeyToFilename(cacheKey: string, listPrefix?: string): string {
  const safeSlug = cacheKey
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  const prefixTag = listPrefix
    ? `lp_${listPrefix.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32)}__`
    : '';
  return `${prefixTag}${safeSlug}_${hashString(cacheKey)}.json`;
}

// ============================================================================
// Local File + Memory Cache (Excluded from AsyncStorage & Device Sync)
// ============================================================================

interface CacheEnvelope<T> {
  cacheKey: string;
  listPrefix?: string;
  expiresAt: number;
  data: T;
}

const RATE_LIMIT_FILENAME = '_ratelimit.json';
const memoryCache = new Map<string, CacheEnvelope<unknown>>();

function getCacheDir(): Directory | null {
  try {
    const dir = new Directory(Paths.cache, 'metron_cache');
    if (!dir.exists) {
      dir.create({ intermediates: true, idempotent: true });
    }
    return dir;
  } catch {
    return null;
  }
}

async function readCacheEnvelope<T>(
  cacheKey: string,
  listPrefix?: string
): Promise<CacheEnvelope<T> | null> {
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
    const file = new File(dir, cacheKeyToFilename(cacheKey, listPrefix));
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

async function writeCacheEnvelope<T>(
  cacheKey: string,
  data: T,
  ttlMs: number,
  listPrefix?: string
): Promise<void> {
  if (ttlMs <= 0) return;
  const envelope: CacheEnvelope<T> = {
    cacheKey,
    listPrefix,
    expiresAt: Date.now() + ttlMs,
    data,
  };
  memoryCache.set(cacheKey, envelope);

  try {
    const dir = getCacheDir();
    if (!dir) return;
    const file = new File(dir, cacheKeyToFilename(cacheKey, listPrefix));
    if (file.exists) {
      file.delete();
    }
    file.create();
    file.write(JSON.stringify(envelope));
  } catch {
    // Non-fatal cache write failure
  }
}

async function invalidateListPrefix(listPrefix: string): Promise<void> {
  for (const [key, val] of memoryCache.entries()) {
    if (val.listPrefix === listPrefix) {
      memoryCache.delete(key);
    }
  }
  try {
    const dir = getCacheDir();
    if (!dir || !dir.exists) return;
    const tag = `lp_${listPrefix.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32)}__`;
    for (const entry of dir.list()) {
      if (entry instanceof File && entry.name.startsWith(tag)) {
        try {
          entry.delete();
        } catch {
          // Ignore individual file error
        }
      }
    }
  } catch {
    // Non-fatal
  }
}

function parseIntHeader(headers: Headers, name: string): number | null {
  const val = headers.get(name) ?? headers.get(name.toLowerCase());
  if (!val) return null;
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) ? n : null;
}

// ============================================================================
// Singleton MetronRequestScheduler (Two Lanes, In-Flight Dedup, Pacing)
// ============================================================================

interface QueuedTask<T> {
  url: string;
  token: string;
  lane: MetronPriorityLane;
  signal?: AbortSignal;
  attempts: number;
  resolve: (result: { status: number; data: T | null; headers: Headers; rateLimit: MetronRateLimitInfo }) => void;
  reject: (err: unknown) => void;
}

class MetronRequestScheduler {
  private interactiveQueue: QueuedTask<unknown>[] = [];
  private backgroundQueue: QueuedTask<unknown>[] = [];
  private inFlightByKey = new Map<string, Promise<unknown>>();
  private sendTimestamps: number[] = []; // performance.now() timestamps
  private lastSendMs = 0;
  private isDraining = false;
  private drainTimer: ReturnType<typeof setTimeout> | null = null;
  private appState: AppStateStatus = AppState.currentState || 'active';
  private rateLimit: MetronRateLimitInfo | null = null;
  private rateLimitLoaded = false;

  constructor() {
    AppState.addEventListener('change', (nextState) => {
      const wasBackground = this.appState !== 'active';
      this.appState = nextState;
      if (wasBackground && nextState === 'active') {
        this.scheduleDrain(50);
      }
    });
  }

  async getRateLimit(): Promise<MetronRateLimitInfo | null> {
    if (this.rateLimitLoaded) return this.rateLimit;
    this.rateLimitLoaded = true;
    try {
      const dir = getCacheDir();
      if (!dir) return null;
      const file = new File(dir, RATE_LIMIT_FILENAME);
      if (!file.exists) return null;
      const text = await file.text();
      if (!text) return null;
      this.rateLimit = JSON.parse(text) as MetronRateLimitInfo;
      return this.rateLimit;
    } catch {
      return null;
    }
  }

  private async persistRateLimit(info: MetronRateLimitInfo): Promise<void> {
    this.rateLimit = info;
    this.rateLimitLoaded = true;
    try {
      const dir = getCacheDir();
      if (!dir) return;
      const file = new File(dir, RATE_LIMIT_FILENAME);
      if (file.exists) {
        file.delete();
      }
      file.create();
      file.write(JSON.stringify(info));
    } catch {
      // Non-fatal
    }
  }

  private updateRateLimitFromHeaders(headers: Headers): MetronRateLimitInfo {
    const burstLimit = parseIntHeader(headers, 'X-RateLimit-Burst-Limit') ?? this.rateLimit?.burstLimit ?? null;
    const burstRemaining = parseIntHeader(headers, 'X-RateLimit-Burst-Remaining');
    const burstReset = parseIntHeader(headers, 'X-RateLimit-Burst-Reset');
    const sustainedLimit =
      parseIntHeader(headers, 'X-RateLimit-Sustained-Limit') ?? this.rateLimit?.sustainedLimit ?? null;
    const sustainedRemaining = parseIntHeader(headers, 'X-RateLimit-Sustained-Remaining');
    const sustainedReset = parseIntHeader(headers, 'X-RateLimit-Sustained-Reset');

    const next: MetronRateLimitInfo = {
      burstLimit,
      burstRemaining: burstRemaining ?? this.rateLimit?.burstRemaining ?? null,
      burstReset: burstReset ?? this.rateLimit?.burstReset ?? null,
      sustainedLimit,
      sustainedRemaining: sustainedRemaining ?? this.rateLimit?.sustainedRemaining ?? null,
      sustainedReset: sustainedReset ?? this.rateLimit?.sustainedReset ?? null,
      blockedUntilMs: this.rateLimit?.blockedUntilMs ?? null,
      updatedAt: new Date().toISOString(),
    };

    if (next.sustainedRemaining !== null && next.sustainedRemaining > 0 && next.blockedUntilMs) {
      if (Date.now() >= next.blockedUntilMs) {
        next.blockedUntilMs = null;
      }
    }

    void this.persistRateLimit(next);
    return next;
  }

  async executeCached<T>(options: {
    path: string;
    params?: Record<string, string | number | boolean | undefined>;
    token: string;
    lane?: MetronPriorityLane;
    ttlMs?: number;
    listPrefix?: string;
    isPageOne?: boolean;
    skipCache?: boolean;
    skipCacheWhenEmpty?: boolean;
    signal?: AbortSignal;
  }): Promise<{ status: number; data: T | null; rateLimit: MetronRateLimitInfo | null; fromCache: boolean }> {
    const {
      path,
      params,
      token,
      lane = 'interactive',
      ttlMs = 0,
      listPrefix,
      isPageOne = false,
      skipCache = false,
      skipCacheWhenEmpty = false,
      signal,
    } = options;

    if (signal?.aborted) {
      throw new Error('Aborted');
    }

    const { url, cacheKey } = buildMetronRequest(path, params);

    // 1. Always check local cache BEFORE entering pacing gate
    if (!skipCache && ttlMs > 0) {
      const cached = await readCacheEnvelope<T>(cacheKey, listPrefix);
      if (cached) {
        return {
          status: 200,
          data: cached.data,
          rateLimit: await this.getRateLimit(),
          fromCache: true,
        };
      }
    }

    // 2. Coalesce concurrent requests with the same canonical cacheKey
    let sharedPromise = this.inFlightByKey.get(cacheKey) as
      | Promise<{ status: number; data: T | null; headers: Headers; rateLimit: MetronRateLimitInfo }>
      | undefined;

    if (!sharedPromise) {
      sharedPromise = new Promise<{
        status: number;
        data: T | null;
        headers: Headers;
        rateLimit: MetronRateLimitInfo;
      }>((resolve, reject) => {
        const task: QueuedTask<T> = {
          url,
          token: token.trim(),
          lane,
          signal,
          attempts: 0,
          resolve,
          reject,
        };
        if (lane === 'interactive') {
          this.interactiveQueue.push(task as QueuedTask<unknown>);
        } else {
          this.backgroundQueue.push(task as QueuedTask<unknown>);
        }
        this.scheduleDrain(0);
      }).finally(() => {
        this.inFlightByKey.delete(cacheKey);
      });

      // Only cache non-aborted in-flight fetches in dedup map when no per-caller abort exists
      if (!signal) {
        this.inFlightByKey.set(cacheKey, sharedPromise);
      }
    }

    const res = await sharedPromise;

    if (res.status >= 200 && res.status < 300 && res.data !== null && ttlMs > 0) {
      const maybeList = res.data as unknown as { count?: number; results?: unknown[] };
      const isEmptyList =
        skipCacheWhenEmpty &&
        typeof maybeList === 'object' &&
        maybeList !== null &&
        Array.isArray(maybeList.results) &&
        (maybeList.count === 0 || maybeList.results.length === 0);

      if (!isEmptyList) {
        if (isPageOne && listPrefix) {
          await invalidateListPrefix(listPrefix);
        }
        await writeCacheEnvelope(cacheKey, res.data, ttlMs, listPrefix);
      }
    }

    return {
      status: res.status,
      data: res.data,
      rateLimit: res.rateLimit,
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

  private nextEligibleDelayMs(lane: MetronPriorityLane): number {
    const nowPerf = performance.now();
    const nowWall = Date.now();

    // Remove timestamps older than 62s rolling window
    while (this.sendTimestamps.length > 0 && nowPerf - this.sendTimestamps[0] > BURST_WINDOW_MS) {
      this.sendTimestamps.shift();
    }

    let waitMs = 0;

    // Respect shared blockedUntil cooldown if active
    const blockedUntil = this.rateLimit?.blockedUntilMs;
    if (blockedUntil && blockedUntil > nowWall) {
      waitMs = Math.max(waitMs, blockedUntil - nowWall);
    }

    const conservativeBurstCap = Math.min(this.rateLimit?.burstLimit ?? 20, 20);
    if (this.sendTimestamps.length >= conservativeBurstCap) {
      const oldestResetWait = BURST_WINDOW_MS - (nowPerf - this.sendTimestamps[0]) + 100;
      waitMs = Math.max(waitMs, oldestResetWait);
    }

    const queuedBackground = this.backgroundQueue.length;
    const nearBurstLimit =
      this.rateLimit?.burstRemaining !== null &&
      this.rateLimit?.burstRemaining !== undefined &&
      this.rateLimit.burstRemaining <= 2;

    const minSpacing =
      lane === 'background' && (queuedBackground > 15 || nearBurstLimit)
        ? BACKGROUND_BULK_PACE_MS
        : Math.max(DEFAULT_INTERACTIVE_PACE_MS, Math.ceil(BURST_WINDOW_MS / conservativeBurstCap));

    if (this.lastSendMs > 0) {
      const elapsedSinceLast = nowPerf - this.lastSendMs;
      if (elapsedSinceLast < minSpacing) {
        waitMs = Math.max(waitMs, minSpacing - elapsedSinceLast);
      }
    }

    return waitMs;
  }

  private async drainNext(): Promise<void> {
    if (this.isDraining) return;

    // Prune aborted tasks before dispatching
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
    if (useBackground && this.appState !== 'active') {
      // Wait for foreground return before running background queue
      return;
    }

    const nextTask = !useBackground
      ? this.interactiveQueue.shift()
      : this.backgroundQueue.shift();

    if (!nextTask) return;

    this.isDraining = true;
    try {
      await this.getRateLimit();

      // Fail fast if daily quota is already known to be exhausted and reset hasn't passed
      if (
        this.rateLimit?.sustainedRemaining === 0 &&
        this.rateLimit.sustainedReset &&
        Date.now() < this.rateLimit.sustainedReset * 1000
      ) {
        const secs = Math.max(60, Math.ceil(this.rateLimit.sustainedReset - Date.now() / 1000));
        nextTask.reject(new MetronDailyLimitError(secs));
        return;
      }

      const waitMs = this.nextEligibleDelayMs(nextTask.lane);
      if (waitMs > 0) {
        // Put task back at head of its lane and wait cleanly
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

      // Record monotonic send timestamp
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
        const response = await fetch(nextTask.url, {
          method: 'GET',
          credentials: 'omit',
          headers: {
            Authorization: `Bearer ${nextTask.token}`,
            'User-Agent': `BingeLog/${getCurrentAppVersion()} (Android; ReactNative)`,
            Accept: 'application/json',
          },
          signal: controller.signal,
        });

        const updatedRl = this.updateRateLimitFromHeaders(response.headers);

        if (response.status === 429) {
          const retryRaw = response.headers.get('Retry-After') || response.headers.get('retry-after');
          const retrySeconds = retryRaw ? Number.parseInt(retryRaw, 10) : 60;
          const validRetry = Number.isFinite(retrySeconds) && retrySeconds > 0 ? retrySeconds : 60;

          if (updatedRl.sustainedRemaining === 0 || validRetry > 120) {
            const blockedUntil = Date.now() + validRetry * 1000;
            await this.persistRateLimit({ ...updatedRl, blockedUntilMs: blockedUntil });
            nextTask.reject(new MetronDailyLimitError(validRetry));
            return;
          }

          nextTask.attempts += 1;
          if (nextTask.attempts > MAX_RATE_LIMIT_RETRIES) {
            nextTask.reject(new Error(`Metron rate limit exceeded after ${MAX_RATE_LIMIT_RETRIES} retries.`));
            return;
          }

          const cooldownMs = validRetry * 1000;
          await this.persistRateLimit({ ...updatedRl, blockedUntilMs: Date.now() + cooldownMs });
          if (nextTask.lane === 'interactive') {
            this.interactiveQueue.unshift(nextTask);
          } else {
            this.backgroundQueue.unshift(nextTask);
          }
          this.scheduleDrain(cooldownMs);
          return;
        }

        let parsedData: unknown = null;
        if (response.status !== 204 && response.status !== 304) {
          const text = await response.text();
          if (text) {
            try {
              parsedData = JSON.parse(text);
            } catch {
              parsedData = null;
            }
          }
        }

        nextTask.resolve({
          status: response.status,
          data: parsedData,
          headers: response.headers,
          rateLimit: updatedRl,
        });
      } catch (err) {
        if (timedOut) {
          nextTask.reject(new Error('Request to Metron timed out.'));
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

const scheduler = new MetronRequestScheduler();

// ============================================================================
// Public Metron Service API
// ============================================================================

interface RawMetronIssue {
  id: number;
  number?: string;
  issue?: string;
  title?: string;
  name?: string[];
  desc?: string;
  page?: number | null;
  price?: string | null;
  sku?: string | null;
  rating?: { id: number; name: string } | null;
  cover_date?: string | null;
  store_date?: string | null;
  image?: string | null;
  isbn?: string | null;
  upc?: string | null;
  series?: {
    id: number;
    name: string;
    volume?: number;
    year_began?: number | null;
  } | null;
  credits?: { id: number; creator: string; role: { id: number; name: string }[] }[];
  characters?: { id: number; name: string; modified?: string }[];
  teams?: { id: number; name: string; modified?: string }[];
  universes?: { id: number; name: string }[];
  arcs?: { id: number; name: string }[];
  resource_url?: string | null;
  modified?: string;
}

function normalizeMetronIssueDetail(raw: RawMetronIssue): MetronIssueDetail {
  return {
    id: raw.id,
    number: raw.number || '',
    issue: raw.issue || '',
    collectionTitle: raw.title || '',
    storyTitles: Array.isArray(raw.name) ? raw.name : [],
    desc: raw.desc,
    page: typeof raw.page === 'number' ? raw.page : null,
    price: raw.price ?? null,
    sku: raw.sku ?? null,
    rating: raw.rating ?? null,
    coverDate: raw.cover_date ?? null,
    storeDate: raw.store_date ?? null,
    effectiveReleaseDate: raw.store_date ?? raw.cover_date ?? null,
    image: raw.image ?? null,
    isbn: raw.isbn ?? null,
    upc: raw.upc ?? null,
    series: raw.series ?? null,
    credits: Array.isArray(raw.credits) ? raw.credits : [],
    characters: Array.isArray(raw.characters) ? raw.characters : [],
    teams: Array.isArray(raw.teams) ? raw.teams : [],
    universes: Array.isArray(raw.universes) ? raw.universes : [],
    arcs: Array.isArray(raw.arcs) ? raw.arcs : [],
    resourceUrl: raw.resource_url ?? null,
    modified: raw.modified,
  };
}

export const MetronService = {
  /**
   * Read the last observed Metron quota & cooldown state without making a live request.
   */
  async getSavedRateLimit(): Promise<MetronRateLimitInfo | null> {
    return scheduler.getRateLimit();
  },

  /**
   * Non-counting cache peek for future batch estimation.
   */
  async peekSeriesCache(seriesId: number): Promise<MetronSeriesDetail | null> {
    const { cacheKey } = buildMetronRequest(`series/${seriesId}/`);
    const env = await readCacheEnvelope<MetronSeriesDetail>(cacheKey);
    return env ? env.data : null;
  },

  /**
   * Clear all locally cached Metron responses (including rate-limit snapshot).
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
   * Lightweight Step-1 verifier hitting GET /api/series_type/ live so Settings
   * immediately verifies auth and captures live X-RateLimit-* headers.
   */
  async testApiToken(token: string): Promise<MetronTestResult> {
    const trimmed = token.trim();
    if (!trimmed) {
      return { valid: false, message: 'Please enter a Metron API token.' };
    }

    try {
      const res = await scheduler.executeCached<{ results?: unknown[] }>({
        path: 'series_type/',
        token: trimmed,
        lane: 'interactive',
        ttlMs: METRON_CACHE_TTL.SERIES_TYPE,
        skipCache: true,
      });

      if (res.status >= 200 && res.status < 300) {
        const rl = res.rateLimit;
        const quotaNote =
          rl?.sustainedLimit && rl?.sustainedRemaining !== null
            ? ` ${rl.sustainedRemaining.toLocaleString()} / ${rl.sustainedLimit.toLocaleString()} daily requests remaining.`
            : '';
        return {
          valid: true,
          message: `Connected to Metron.${quotaNote}`,
          rateLimit: rl || undefined,
        };
      }

      if (res.status === 401 || res.status === 403) {
        return {
          valid: false,
          message: 'Invalid or revoked Metron API token (HTTP ' + res.status + ').',
        };
      }

      return {
        valid: false,
        message: `Metron returned HTTP ${res.status}.`,
      };
    } catch (err) {
      if (err instanceof MetronDailyLimitError) {
        return { valid: false, message: err.message };
      }
      const msg = err instanceof Error ? err.message : 'Network error connecting to Metron.';
      return { valid: false, message: msg };
    }
  },

  /**
   * Search series using Metron's `q` parameter (searches name and alt_names).
   */
  async searchSeries(
    query: string,
    token: string,
    page: number = 1,
    signal?: AbortSignal
  ): Promise<MetronPaginatedResponse<MetronBaseSeries>> {
    const trimmedQuery = query.trim();
    const trimmedToken = token.trim();
    if (!trimmedQuery || !trimmedToken) {
      return { count: 0, next: null, previous: null, results: [] };
    }

    const listPrefix = `search_${trimmedQuery.toLowerCase()}`;
    const res = await scheduler.executeCached<MetronPaginatedResponse<MetronBaseSeries>>({
      path: 'series/',
      params: { q: trimmedQuery, page },
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.SEARCH,
      listPrefix,
      isPageOne: page === 1,
      skipCacheWhenEmpty: true,
      signal,
    });

    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron search failed (HTTP ${res.status})`);
    }
    return res.data;
  },

  /**
   * Fetch Issue #1 covers matching a series name query in 1 cached request
   * so comic search results on Discover can display series cover art.
   */
  async searchIssueCovers(
    query: string,
    token: string,
    signal?: AbortSignal
  ): Promise<Record<number, string>> {
    const trimmedQuery = query.trim();
    const trimmedToken = token.trim();
    if (!trimmedQuery || !trimmedToken) return {};
    try {
      const res = await scheduler.executeCached<MetronPaginatedResponse<MetronBaseIssue>>({
        path: 'issue/',
        params: { series_name: trimmedQuery, number: '1' },
        token: trimmedToken,
        lane: 'interactive',
        ttlMs: METRON_CACHE_TTL.SEARCH,
        skipCacheWhenEmpty: true,
        signal,
      });
      if (res.status < 200 || res.status >= 300 || !res.data?.results) {
        return {};
      }
      const map: Record<number, string> = {};
      for (const issue of res.data.results) {
        if (issue?.series?.id && issue.image && !map[issue.series.id]) {
          map[issue.series.id] = issue.image;
        }
      }
      return map;
    } catch {
      return {};
    }
  },

  /**
   * Fetch series details by numeric Metron series ID.
   */
  async getSeriesDetails(
    seriesId: number,
    token: string,
    signal?: AbortSignal,
    lane: MetronPriorityLane = 'interactive'
  ): Promise<MetronSeriesDetail | null> {
    const trimmedToken = token.trim();
    if (!seriesId || !trimmedToken) return null;

    const res = await scheduler.executeCached<MetronSeriesDetail>({
      path: `series/${seriesId}/`,
      token: trimmedToken,
      lane,
      ttlMs: METRON_CACHE_TTL.ONGOING_SERIES,
      signal,
    });

    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron series details failed (HTTP ${res.status})`);
    }

    // Upgrade TTL if series is marked completed or one-shot
    const statusLower = (res.data.status || '').toLowerCase();
    const cat = detectSeriesCategory(res.data.series_type?.name);
    if (statusLower === 'completed' || cat === 'one_shot') {
      const { cacheKey } = buildMetronRequest(`series/${seriesId}/`);
      await writeCacheEnvelope(cacheKey, res.data, METRON_CACHE_TTL.COMPLETED_SERIES);
    }

    return res.data;
  },

  /**
   * Fetch paginated issues for a series (cover art + issue checklist + store dates).
   */
  async getSeriesIssueList(
    seriesId: number,
    token: string,
    page: number = 1,
    isCompleted: boolean = false,
    signal?: AbortSignal,
    lane: MetronPriorityLane = 'interactive'
  ): Promise<MetronPaginatedResponse<MetronBaseIssue>> {
    const trimmedToken = token.trim();
    if (!seriesId || !trimmedToken) {
      return { count: 0, next: null, previous: null, results: [] };
    }

    const listPrefix = `series_issues_${seriesId}`;
    const res = await scheduler.executeCached<MetronPaginatedResponse<MetronBaseIssue>>({
      path: `series/${seriesId}/issue_list/`,
      params: { page },
      token: trimmedToken,
      lane,
      ttlMs: isCompleted ? METRON_CACHE_TTL.COMPLETED_SERIES : METRON_CACHE_TTL.ONGOING_SERIES,
      listPrefix,
      isPageOne: page === 1,
      skipCacheWhenEmpty: true,
      signal,
    });

    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron issue list failed (HTTP ${res.status})`);
    }

    return res.data;
  },

  /**
   * Non-counting cache peek for cached individual issue metadata.
   */
  async peekIssueCache(issueId: number): Promise<MetronIssueDetail | null> {
    if (!issueId) return null;
    const { cacheKey } = buildMetronRequest(`issue/${issueId}/`);
    const env = await readCacheEnvelope<RawMetronIssue>(cacheKey);
    return env?.data ? normalizeMetronIssueDetail(env.data) : null;
  },

  /**
   * Fetch full detail for an individual issue (deferred until user taps an issue).
   */
  async getIssueDetails(
    issueId: number,
    token: string,
    signal?: AbortSignal
  ): Promise<MetronIssueDetail | null> {
    const trimmedToken = token.trim();
    if (!issueId || !trimmedToken) return null;

    const res = await scheduler.executeCached<RawMetronIssue>({
      path: `issue/${issueId}/`,
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.ISSUE_DETAIL,
      signal,
    });

    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron issue detail failed (HTTP ${res.status})`);
    }

    return normalizeMetronIssueDetail(res.data);
  },

  /**
   * Fetch Metron publisher metadata (includes ISO-2 `country` code, founded year, logo).
   */
  async getPublisherDetails(
    publisherId: number,
    token: string,
    signal?: AbortSignal
  ): Promise<MetronPublisherDetail | null> {
    const trimmedToken = token.trim();
    if (!publisherId || !trimmedToken) return null;
    const res = await scheduler.executeCached<MetronPublisherDetail>({
      path: `publisher/${publisherId}/`,
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.ISSUE_DETAIL,
      signal,
    });
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron publisher lookup failed (HTTP ${res.status})`);
    }
    return res.data;
  },

  /**
   * Search Metron comic creators by name for cross-provider person resolution.
   */
  async findCreatorByName(
    name: string,
    token: string,
    signal?: AbortSignal
  ): Promise<{ id: number; name: string }[]> {
    const cleanName = name.trim();
    const trimmedToken = token.trim();
    if (!cleanName || !trimmedToken) return [];

    const res = await scheduler.executeCached<MetronPaginatedResponse<{ id: number; name: string }>>({
      path: 'creator/',
      params: { name: cleanName },
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.ISSUE_DETAIL,
      skipCacheWhenEmpty: true,
      signal,
    });

    if (res.status < 200 || res.status >= 300 || !Array.isArray(res.data?.results)) {
      return [];
    }

    return res.data.results
      .filter((c) => c && typeof c.id === 'number' && typeof c.name === 'string')
      .map((c) => ({ id: c.id, name: c.name }));
  },

  /**
   * Fetch comic creator bio, portrait, birth/death, and aliases on demand.
   */
  async getCreatorDetails(
    creatorId: number,
    token: string,
    signal?: AbortSignal
  ): Promise<MetronCreatorDetail | null> {
    const trimmedToken = token.trim();
    if (!creatorId || !trimmedToken) return null;
    const res = await scheduler.executeCached<MetronCreatorDetail>({
      path: `creator/${creatorId}/`,
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.ISSUE_DETAIL,
      signal,
    });
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron creator lookup failed (HTTP ${res.status})`);
    }
    return res.data;
  },

  /**
   * Fetch comic character bio, image, aliases, teams, creators, and universes on demand.
   */
  async getCharacterDetails(
    characterId: number,
    token: string,
    signal?: AbortSignal
  ): Promise<MetronCharacterDetail | null> {
    const trimmedToken = token.trim();
    if (!characterId || !trimmedToken) return null;
    const res = await scheduler.executeCached<MetronCharacterDetail>({
      path: `character/${characterId}/`,
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.ISSUE_DETAIL,
      signal,
    });
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron character lookup failed (HTTP ${res.status})`);
    }
    return res.data;
  },

  /**
   * Fetch comic story arc details on demand.
   */
  async getArcDetails(
    arcId: number,
    token: string,
    signal?: AbortSignal
  ): Promise<MetronArcDetail | null> {
    const trimmedToken = token.trim();
    if (!arcId || !trimmedToken) return null;
    const res = await scheduler.executeCached<MetronArcDetail>({
      path: `arc/${arcId}/`,
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.ISSUE_DETAIL,
      signal,
    });
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron story arc lookup failed (HTTP ${res.status})`);
    }
    return res.data;
  },

  async getSeriesByPublisher(
    publisherId: number,
    token: string,
    page: number = 1,
    signal?: AbortSignal
  ): Promise<MetronPaginatedResponse<MetronBaseSeries>> {
    const trimmedToken = token.trim();
    if (!publisherId || !trimmedToken) {
      return { count: 0, next: null, previous: null, results: [] };
    }
    const res = await scheduler.executeCached<MetronPaginatedResponse<MetronBaseSeries>>({
      path: 'series/',
      params: { publisher_id: publisherId, page },
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.SEARCH,
      listPrefix: `pub_series_${publisherId}`,
      isPageOne: page === 1,
      skipCacheWhenEmpty: true,
      signal,
    });
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron publisher series failed (HTTP ${res.status})`);
    }
    return res.data;
  },

  async getSeriesByGenre(
    genreName: string,
    token: string,
    page: number = 1,
    signal?: AbortSignal
  ): Promise<MetronPaginatedResponse<MetronBaseSeries>> {
    const trimmedToken = token.trim();
    const cleanGenre = genreName.trim();
    if (!cleanGenre || !trimmedToken) {
      return { count: 0, next: null, previous: null, results: [] };
    }
    const res = await scheduler.executeCached<MetronPaginatedResponse<MetronBaseSeries>>({
      path: 'series/',
      params: { genre: cleanGenre, page },
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.SEARCH,
      listPrefix: `genre_series_${cleanGenre.toLowerCase()}`,
      isPageOne: page === 1,
      skipCacheWhenEmpty: true,
      signal,
    });
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron genre series failed (HTTP ${res.status})`);
    }
    return res.data;
  },

  async getCreatorIssues(
    creatorId: number,
    token: string,
    page: number = 1,
    signal?: AbortSignal
  ): Promise<MetronPaginatedResponse<MetronBaseIssue>> {
    const trimmedToken = token.trim();
    if (!creatorId || !trimmedToken) {
      return { count: 0, next: null, previous: null, results: [] };
    }
    let res = await scheduler.executeCached<MetronPaginatedResponse<MetronBaseIssue>>({
      path: `creator/${creatorId}/issue_list/`,
      params: { page },
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.ISSUE_DETAIL,
      listPrefix: `creator_issues_${creatorId}`,
      isPageOne: page === 1,
      skipCacheWhenEmpty: true,
      signal,
    });
    if (res.status === 404) {
      res = await scheduler.executeCached<MetronPaginatedResponse<MetronBaseIssue>>({
        path: 'issue/',
        params: { creators_id: creatorId, page },
        token: trimmedToken,
        lane: 'interactive',
        ttlMs: METRON_CACHE_TTL.ISSUE_DETAIL,
        listPrefix: `creator_issues_fb_${creatorId}`,
        isPageOne: page === 1,
        skipCacheWhenEmpty: true,
        signal,
      });
    }
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron creator issues failed (HTTP ${res.status})`);
    }
    return res.data;
  },

  async getCharacterIssues(
    characterId: number,
    token: string,
    page: number = 1,
    signal?: AbortSignal
  ): Promise<MetronPaginatedResponse<MetronBaseIssue>> {
    const trimmedToken = token.trim();
    if (!characterId || !trimmedToken) {
      return { count: 0, next: null, previous: null, results: [] };
    }
    const res = await scheduler.executeCached<MetronPaginatedResponse<MetronBaseIssue>>({
      path: `character/${characterId}/issue_list/`,
      params: { page },
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.ISSUE_DETAIL,
      listPrefix: `char_issues_${characterId}`,
      isPageOne: page === 1,
      skipCacheWhenEmpty: true,
      signal,
    });
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron character issues failed (HTTP ${res.status})`);
    }
    return res.data;
  },

  async getArcIssues(
    arcId: number,
    token: string,
    page: number = 1,
    signal?: AbortSignal
  ): Promise<MetronPaginatedResponse<MetronBaseIssue>> {
    const trimmedToken = token.trim();
    if (!arcId || !trimmedToken) {
      return { count: 0, next: null, previous: null, results: [] };
    }
    const res = await scheduler.executeCached<MetronPaginatedResponse<MetronBaseIssue>>({
      path: `arc/${arcId}/issue_list/`,
      params: { page },
      token: trimmedToken,
      lane: 'interactive',
      ttlMs: METRON_CACHE_TTL.ISSUE_DETAIL,
      listPrefix: `arc_issues_${arcId}`,
      isPageOne: page === 1,
      skipCacheWhenEmpty: true,
      signal,
    });
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Metron arc issues failed (HTTP ${res.status})`);
    }
    return res.data;
  },

  /**
   * Look up comic series by issue ISBN or UPC barcode.
   */
  async searchByIsbnOrUpc(
    code: string,
    kind: 'isbn13' | 'isbn10' | 'upc',
    token: string,
    signal?: AbortSignal
  ): Promise<(MetronBaseSeries & { coverUrl?: string | null })[]> {
    const cleanCode = code.replace(/[\s-]+/g, '').toUpperCase();
    const trimmedToken = token.trim();
    if (!cleanCode || !trimmedToken) return [];

    const queryByParam = async (paramName: 'isbn' | 'upc') => {
      const res = await scheduler.executeCached<MetronPaginatedResponse<MetronBaseIssue>>({
        path: 'issue/',
        params: { [paramName]: cleanCode },
        token: trimmedToken,
        lane: 'interactive',
        ttlMs: METRON_CACHE_TTL.SEARCH,
        skipCacheWhenEmpty: true,
        signal,
      });
      if (res.status < 200 || res.status >= 300 || !Array.isArray(res.data?.results)) {
        return [];
      }
      return res.data.results;
    };

    let issues = await queryByParam(kind === 'upc' ? 'upc' : 'isbn');
    if (issues.length === 0 && kind === 'isbn13') {
      issues = await queryByParam('upc');
    } else if (issues.length === 0 && kind === 'upc') {
      issues = await queryByParam('isbn');
    }

    const bySeries = new Map<number, MetronBaseSeries & { coverUrl?: string | null }>();
    for (const issue of issues) {
      if (!issue.series?.id) continue;
      if (!bySeries.has(issue.series.id)) {
        bySeries.set(issue.series.id, {
          id: issue.series.id,
          series: issue.series.name,
          volume: issue.series.volume,
          year_began: issue.series.year_began ?? null,
          coverUrl: issue.image || null,
        });
      }
    }

    return Array.from(bySeries.values());
  },
};
