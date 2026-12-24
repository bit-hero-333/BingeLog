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
  ENTITY_PROFILE: 30 * DAY_MS,
  ENTITY_SERIES: 1 * DAY_MS,
} as const;

export type MangaUpdatesPriorityLane = 'interactive' | 'background';

export interface MangaUpdatesAuthorRef {
  id: number | null;
  name: string;
  type: string;
  imageUrl?: string | null;
}

export interface MangaUpdatesPublisherRef {
  id: number | null;
  name: string;
  type: string;
  notes?: string;
  url?: string;
}

export interface MangaUpdatesPublicationRef {
  name: string;
  publisherName?: string;
  publisherId?: number | null;
}

export interface MangaUpdatesOfficialLink {
  group: string;
  label: string;
  url: string;
}

export interface MangaUpdatesRelatedSeriesRef {
  id: number;
  title: string;
  relationType?: string;
}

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
  authors: MangaUpdatesAuthorRef[];
  publishers: MangaUpdatesPublisherRef[];
  publications: MangaUpdatesPublicationRef[];
  relatedSeries: MangaUpdatesRelatedSeriesRef[];
  originCountry: string | null;
  cleanDescription: string;
  officialLinks: MangaUpdatesOfficialLink[];
  categories: string[];
  associatedTitles: string[];
  licensed: boolean;
  lastUpdated: string | null;
}

export interface MangaUpdatesAuthorDetail {
  id: number;
  name: string;
  actualName?: string;
  imageUrl?: string | null;
  birthday?: string | null;
  birthplace?: string | null;
  status?: string | null;
  genres?: string[];
  totalSeries?: number;
  bio?: string;
  url?: string;
  works: MangaUpdatesSeriesSummary[];
}

export interface MangaUpdatesPublisherDetail {
  id: number;
  name: string;
  type?: string;
  info?: string;
  site?: string | null;
  totalSeries?: number;
  url?: string;
  works: MangaUpdatesSeriesSummary[];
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

const MANGA_TYPE_ORIGIN_MAP: Record<string, string> = {
  manga: 'JP',
  manhwa: 'KR',
  manhua: 'CN',
  filipino: 'PH',
  indonesian: 'ID',
  thai: 'TH',
  vietnamese: 'VN',
  malaysian: 'MY',
  french: 'FR',
  spanish: 'ES',
  german: 'DE',
  italian: 'IT',
  nordic: 'SE',
  oel: 'US',
};

/**
 * Derive ISO 3166-1 alpha-2 origin country from MangaUpdates `type` field when unambiguous.
 */
export function getMangaOriginCountry(type?: string | null): string | null {
  const clean = (type || '').trim().toLowerCase();
  return MANGA_TYPE_ORIGIN_MAP[clean] || null;
}

/**
 * Extract structured `**Official Japanese:**` / `**Official Translations:**` link blocks
 * out of MangaUpdates descriptions so they render cleanly in "Where to Read" without bloating the synopsis.
 */
export function parseMangaDescriptionLinks(rawDescription: string): {
  cleanDescription: string;
  officialLinks: MangaUpdatesOfficialLink[];
} {
  if (!rawDescription || !rawDescription.trim()) {
    return { cleanDescription: rawDescription || '', officialLinks: [] };
  }

  const lines = rawDescription.replace(/\r\n/g, '\n').split('\n');
  const keptLines: string[] = [];
  const officialLinks: MangaUpdatesOfficialLink[] = [];
  const seenUrls = new Set<string>();

  let currentGroup: string | null = null;
  let pendingBlankLines: string[] = [];

  const extractLinksFromLine = (line: string, group: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    // Detect context like "Read for FREE on Manga Plus ([English](url), [French](url))"
    const parenRegex = /([A-Za-z0-9][A-Za-z0-9 +&'/-]{1,30})\s*\(([^)]*\[[^\]]+\]\([^)]+\)[^)]*)\)/g;
    const matchedRanges: { start: number; end: number }[] = [];
    let pMatch: RegExpExecArray | null;
    while ((pMatch = parenRegex.exec(trimmed)) !== null) {
      let platformCtx = pMatch[1].trim();
      platformCtx = platformCtx.replace(/^Read\s+(?:for\s+FREE\s+)?on\s+/i, '').trim();
      const inner = pMatch[2];
      const innerLinkRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
      let lMatch: RegExpExecArray | null;
      while ((lMatch = innerLinkRegex.exec(inner)) !== null) {
        const url = lMatch[2].trim();
        if (!seenUrls.has(url)) {
          seenUrls.add(url);
          const lbl = lMatch[1].trim();
          officialLinks.push({
            group,
            label: platformCtx ? `${platformCtx} (${lbl})` : lbl,
            url,
          });
        }
      }
      matchedRanges.push({ start: pMatch.index, end: pMatch.index + pMatch[0].length });
    }

    // Extract any standalone [Label](https://...) outside paren blocks
    const linkRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
    let match: RegExpExecArray | null;
    while ((match = linkRegex.exec(trimmed)) !== null) {
      const idx = match.index;
      const inRange = matchedRanges.some((r) => idx >= r.start && idx <= r.end);
      if (inRange) continue;
      const url = match[2].trim();
      if (!seenUrls.has(url)) {
        seenUrls.add(url);
        officialLinks.push({
          group,
          label: match[1].trim(),
          url,
        });
      }
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    const headerMatch = trimmed.match(/^\*\*(Official\s+[^*:]+):?\*\*\s*(.*)$/i);
    if (headerMatch) {
      currentGroup = headerMatch[1].trim();
      pendingBlankLines = [];
      if (headerMatch[2]) {
        extractLinksFromLine(headerMatch[2], currentGroup);
      }
      continue;
    }

    if (currentGroup) {
      if (!trimmed) {
        pendingBlankLines.push(line);
        continue;
      }

      const hasMarkdownLink = /\[[^\]]+\]\(https?:\/\/[^)]+\)/i.test(trimmed);
      const isNoteOrHeading =
        /^(?:Note:|Notes:|Awards?:|Winner|\*\*[^*]+:\*\*)/i.test(trimmed) ||
        (!hasMarkdownLink && trimmed.length > 40);

      if (hasMarkdownLink && !isNoteOrHeading) {
        pendingBlankLines = [];
        extractLinksFromLine(trimmed, currentGroup);
        continue;
      }

      // End of official links section
      currentGroup = null;
      if (pendingBlankLines.length > 0 && keptLines.length > 0) {
        keptLines.push(...pendingBlankLines);
      }
      pendingBlankLines = [];
    }

    keptLines.push(line);
  }

  const cleanDescription = keptLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanDescription, officialLinks };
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

  const yearStr =
    typeof raw.year === 'string' && raw.year.trim()
      ? raw.year.trim()
      : typeof raw.year === 'number' && Number.isFinite(raw.year)
      ? String(raw.year)
      : null;

  return {
    id,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Untitled Series',
    url: typeof raw.url === 'string' && raw.url ? raw.url : `https://www.mangaupdates.com/series.html?id=${id}`,
    type: typeof raw.type === 'string' && raw.type ? raw.type : 'Manga',
    year: yearStr,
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

  const authors: MangaUpdatesAuthorRef[] = Array.isArray(raw.authors)
    ? raw.authors
        .map((a) => {
          const obj = a as { author_id?: number; id?: number; name?: string; type?: string };
          if (typeof obj?.name !== 'string' || !obj.name.trim()) return null;
          const rawId = Number(obj.author_id ?? obj.id);
          return {
            id: Number.isFinite(rawId) && rawId > 0 ? rawId : null,
            name: obj.name.trim(),
            type: typeof obj.type === 'string' ? obj.type.trim() : 'Author',
          };
        })
        .filter((x): x is MangaUpdatesAuthorRef => Boolean(x))
    : [];

  const publishers: MangaUpdatesPublisherRef[] = Array.isArray(raw.publishers)
    ? raw.publishers
        .map((p): MangaUpdatesPublisherRef | null => {
          const obj = p as {
            publisher_id?: number;
            id?: number;
            publisher_name?: string;
            name?: string;
            type?: string;
            notes?: string;
            url?: string;
          };
          const pubName = obj?.publisher_name || obj?.name;
          if (typeof pubName !== 'string' || !pubName.trim()) return null;
          const rawId = Number(obj.publisher_id ?? obj.id);
          return {
            id: Number.isFinite(rawId) && rawId > 0 ? rawId : null,
            name: pubName.trim(),
            type: typeof obj.type === 'string' ? obj.type.trim() : 'Publisher',
            notes: typeof obj.notes === 'string' && obj.notes.trim() ? obj.notes.trim() : undefined,
            url: typeof obj.url === 'string' && obj.url.trim() ? obj.url.trim() : undefined,
          };
        })
        .filter((x): x is MangaUpdatesPublisherRef => Boolean(x))
    : [];

  const rawPubs = Array.isArray(raw.publications)
    ? raw.publications
    : raw.publications && typeof raw.publications === 'object'
    ? [raw.publications]
    : [];
  const publications: MangaUpdatesPublicationRef[] = rawPubs
    .map((pub): MangaUpdatesPublicationRef | null => {
      const obj = pub as { publication_name?: string; name?: string; publisher_name?: string; publisher_id?: number };
      const pubName = (obj?.publication_name || obj?.name || '').trim();
      if (!pubName) return null;
      const pubId = Number(obj?.publisher_id);
      return {
        name: pubName,
        publisherName: typeof obj?.publisher_name === 'string' ? obj.publisher_name.trim() : undefined,
        publisherId: Number.isFinite(pubId) && pubId > 0 ? pubId : null,
      };
    })
    .filter((x): x is MangaUpdatesPublicationRef => Boolean(x));

  const relatedSeries: MangaUpdatesRelatedSeriesRef[] = Array.isArray(raw.related_series)
    ? raw.related_series
        .map((rel): MangaUpdatesRelatedSeriesRef | null => {
          const obj = rel as { related_series_id?: number; series_id?: number; related_series_name?: string; title?: string; relation_type?: string };
          const relId = Number(obj?.related_series_id ?? obj?.series_id);
          const relTitle = (obj?.related_series_name || obj?.title || '').trim();
          if (!Number.isFinite(relId) || relId <= 0 || !relTitle) return null;
          return {
            id: relId,
            title: relTitle,
            relationType: typeof obj?.relation_type === 'string' ? obj.relation_type.trim() : undefined,
          };
        })
        .filter((x): x is MangaUpdatesRelatedSeriesRef => Boolean(x))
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

  const { cleanDescription, officialLinks } = parseMangaDescriptionLinks(base.description);

  return {
    ...base,
    status: statusText,
    volumesCount: parseVolumesCountFromStatus(statusText),
    authors,
    publishers,
    publications,
    relatedSeries,
    originCountry: getMangaOriginCountry(base.type),
    cleanDescription,
    officialLinks,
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
      excludeGenres?: string[];
      filterTypes?: string[];
      signal?: AbortSignal;
      lane?: MangaUpdatesPriorityLane;
    }
  ): Promise<MangaUpdatesSearchResult> {
    const cleanQuery = query.trim();
    const page = options?.page ?? 1;
    const perPage = options?.perPage ?? 25;
    const excludeNovels = options?.excludeNovels ?? true;
    const excludeGenres = [...(options?.excludeGenres || [])].sort();
    const filterTypes = [...(options?.filterTypes || [])].sort();

    if (!cleanQuery) {
      return { items: [], totalHits: 0, page, perPage };
    }

    const filterSuffix = `${excludeGenres.length ? `_eg_${excludeGenres.join(',')}` : ''}${filterTypes.length ? `_ft_${filterTypes.join(',')}` : ''}`;
    const cacheKey = `mu_search_${cleanQuery.toLowerCase()}_p${page}_n${perPage}_${excludeNovels ? 'no_novel' : 'all'}${filterSuffix}`;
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
      body: {
        search: cleanQuery,
        page,
        perpage: perPage,
        ...(excludeGenres.length > 0 ? { exclude_genre: excludeGenres } : {}),
        ...(filterTypes.length > 0 ? { filter_types: filterTypes } : {}),
      },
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

    const cacheKey = `mu_series_v2_${seriesId}`;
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

  /**
   * Search MangaUpdates authors by name for cross-provider person resolution.
   */
  async findAuthorByName(
    name: string,
    signal?: AbortSignal
  ): Promise<{ id: number; name: string }[]> {
    const cleanName = name.trim();
    if (!cleanName) return [];

    const cacheKey = `mu_author_search_${cleanName.toLowerCase()}`;
    const cached = await readCacheEnvelope<{ id: number; name: string }[]>(cacheKey);
    if (cached) {
      return cached.data;
    }

    const res = await scheduler.request<{
      results?: { record?: { id?: number; name?: string } }[];
    }>({
      cacheKey,
      endpoint: '/authors/search',
      method: 'POST',
      body: { search: cleanName, perpage: 10 },
      lane: 'interactive',
      signal,
    });

    if (res.status < 200 || res.status >= 300 || !Array.isArray(res.data?.results)) {
      return [];
    }

    const matches = res.data.results
      .map((entry) => entry?.record)
      .filter((r): r is { id: number; name: string } => Boolean(r && Number.isFinite(r.id) && typeof r.name === 'string' && r.name.trim()))
      .map((r) => ({ id: Number(r.id), name: r.name.trim() }));

    await writeCacheEnvelope(cacheKey, matches, MANGAUPDATES_CACHE_TTL.ENTITY_PROFILE);
    return matches;
  },

  /**
   * Fetch lightweight MangaUpdates author profile (portrait, bio, native name, birthday).
   */
  async getAuthorProfile(
    authorId: number,
    signal?: AbortSignal
  ): Promise<Omit<MangaUpdatesAuthorDetail, 'works'> | null> {
    if (!Number.isFinite(authorId) || authorId <= 0) return null;

    const cacheKey = `mu_author_profile_${authorId}`;
    const cached = await readCacheEnvelope<Omit<MangaUpdatesAuthorDetail, 'works'>>(cacheKey);
    if (cached) {
      return cached.data;
    }

    const res = await scheduler.request<Record<string, unknown>>({
      cacheKey,
      endpoint: `/authors/${authorId}`,
      method: 'GET',
      lane: 'interactive',
      signal,
    });

    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`MangaUpdates author lookup failed (HTTP ${res.status}).`);
    }

    const raw = res.data;
    const bday =
      raw.birthday && typeof raw.birthday === 'object'
        ? (raw.birthday as { as_string?: string | null }).as_string || null
        : null;
    const stats =
      raw.stats && typeof raw.stats === 'object'
        ? (raw.stats as { total_series?: number }).total_series
        : undefined;

    const profile: Omit<MangaUpdatesAuthorDetail, 'works'> = {
      id: Number(raw.id) || authorId,
      name: typeof raw.name === 'string' && raw.name ? raw.name : 'Unknown Author',
      actualName: typeof raw.actualname === 'string' && raw.actualname ? raw.actualname : undefined,
      imageUrl: extractCoverUrl(raw.image),
      birthday: bday,
      birthplace: typeof raw.birthplace === 'string' && raw.birthplace ? raw.birthplace : null,
      status: typeof raw.status === 'string' && raw.status ? raw.status : null,
      genres: normalizeGenres(raw.genres),
      totalSeries: typeof stats === 'number' ? stats : undefined,
      bio: typeof raw.comments === 'string' ? raw.comments : undefined,
      url: typeof raw.url === 'string' ? raw.url : undefined,
    };

    await writeCacheEnvelope(cacheKey, profile, MANGAUPDATES_CACHE_TTL.ENTITY_PROFILE);
    return profile;
  },

  /**
   * Fetch full author profile + bibliography for EntityModal & Discover.
   */
  async getAuthorDetails(
    authorId: number,
    signal?: AbortSignal
  ): Promise<MangaUpdatesAuthorDetail | null> {
    if (!Number.isFinite(authorId) || authorId <= 0) return null;

    const cacheKey = `mu_author_full_${authorId}`;
    const cached = await readCacheEnvelope<MangaUpdatesAuthorDetail>(cacheKey);
    if (cached) {
      return cached.data;
    }

    const [profile, seriesRes] = await Promise.all([
      this.getAuthorProfile(authorId, signal),
      scheduler.request<{ series_list?: Record<string, unknown>[] }>({
        cacheKey: `mu_author_series_${authorId}`,
        endpoint: `/authors/${authorId}/series`,
        method: 'POST',
        body: { orderby: 'year' },
        lane: 'interactive',
        signal,
      }),
    ]);

    if (!profile) return null;

    const rawList = Array.isArray(seriesRes.data?.series_list) ? seriesRes.data.series_list : [];
    const works: MangaUpdatesSeriesSummary[] = [];
    const seen = new Set<number>();
    for (const entry of rawList.slice(0, 60)) {
      const normalized = normalizeSeriesRecord(entry);
      if (normalized && !seen.has(normalized.id)) {
        seen.add(normalized.id);
        works.push(normalized);
      }
    }

    const full: MangaUpdatesAuthorDetail = {
      ...profile,
      works,
    };
    await writeCacheEnvelope(cacheKey, full, MANGAUPDATES_CACHE_TTL.ENTITY_SERIES);
    return full;
  },

  /**
   * Fetch full publisher info + series list for EntityModal & Discover.
   */
  async getPublisherDetails(
    publisherId: number,
    signal?: AbortSignal
  ): Promise<MangaUpdatesPublisherDetail | null> {
    if (!Number.isFinite(publisherId) || publisherId <= 0) return null;

    const cacheKey = `mu_pub_full_${publisherId}`;
    const cached = await readCacheEnvelope<MangaUpdatesPublisherDetail>(cacheKey);
    if (cached) {
      return cached.data;
    }

    const [pubRes, seriesRes] = await Promise.all([
      scheduler.request<Record<string, unknown>>({
        cacheKey: `mu_pub_profile_${publisherId}`,
        endpoint: `/publishers/${publisherId}`,
        method: 'GET',
        lane: 'interactive',
        signal,
      }),
      scheduler.request<{ series_list?: Record<string, unknown>[] }>({
        cacheKey: `mu_pub_series_${publisherId}`,
        endpoint: `/publishers/${publisherId}/series`,
        method: 'GET',
        lane: 'interactive',
        signal,
      }),
    ]);

    if (pubRes.status === 404 || !pubRes.data) return null;
    if (pubRes.status < 200 || pubRes.status >= 300) {
      throw new Error(`MangaUpdates publisher lookup failed (HTTP ${pubRes.status}).`);
    }

    const raw = pubRes.data;
    const stats =
      raw.stats && typeof raw.stats === 'object'
        ? (raw.stats as { total_series?: number }).total_series
        : undefined;

    const rawList = Array.isArray(seriesRes.data?.series_list) ? seriesRes.data.series_list : [];
    const works: MangaUpdatesSeriesSummary[] = [];
    const seen = new Set<number>();
    for (const entry of rawList.slice(0, 60)) {
      const normalized = normalizeSeriesRecord(entry);
      if (normalized && !seen.has(normalized.id)) {
        seen.add(normalized.id);
        works.push(normalized);
      }
    }

    const full: MangaUpdatesPublisherDetail = {
      id: Number(raw.publisher_id ?? raw.id) || publisherId,
      name: typeof raw.name === 'string' && raw.name ? raw.name : 'Publisher',
      type: typeof raw.type === 'string' ? raw.type : undefined,
      info: typeof raw.info === 'string' ? raw.info : undefined,
      site: typeof raw.site === 'string' && raw.site.trim() ? raw.site.trim() : null,
      totalSeries: typeof stats === 'number' ? stats : works.length,
      url: typeof raw.url === 'string' ? raw.url : undefined,
      works,
    };

    await writeCacheEnvelope(cacheKey, full, MANGAUPDATES_CACHE_TTL.ENTITY_SERIES);
    return full;
  },

  /**
   * Search MangaUpdates series filtered by genre name.
   */
  async searchByGenre(
    genre: string,
    options?: {
      page?: number;
      perPage?: number;
      excludeGenres?: string[];
      filterTypes?: string[];
      signal?: AbortSignal;
    }
  ): Promise<MangaUpdatesSearchResult> {
    const cleanGenre = genre.trim();
    const page = options?.page ?? 1;
    const perPage = options?.perPage ?? 25;
    if (!cleanGenre) {
      return { items: [], totalHits: 0, page, perPage };
    }

    const excludeGenres = (options?.excludeGenres || [])
      .filter((g) => g.toLowerCase() !== cleanGenre.toLowerCase())
      .sort();
    const filterTypes = [...(options?.filterTypes || [])].sort();
    const filterSuffix = `${excludeGenres.length ? `_eg_${excludeGenres.join(',')}` : ''}${filterTypes.length ? `_ft_${filterTypes.join(',')}` : ''}`;

    const cacheKey = `mu_genre_${cleanGenre.toLowerCase()}_p${page}_n${perPage}${filterSuffix}`;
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
      body: {
        included_genres: [cleanGenre],
        page,
        perpage: perPage,
        stype: 'title',
        ...(excludeGenres.length > 0 ? { exclude_genre: excludeGenres } : {}),
        ...(filterTypes.length > 0 ? { filter_types: filterTypes } : {}),
      },
      lane: 'interactive',
      signal: options?.signal,
    });

    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`MangaUpdates genre search failed (HTTP ${res.status}).`);
    }

    const rawItems = Array.isArray(res.data.results) ? res.data.results : [];
    const items: MangaUpdatesSeriesSummary[] = [];
    for (const entry of rawItems) {
      if (!entry?.record || typeof entry.record !== 'object') continue;
      const normalized = normalizeSeriesRecord(entry.record);
      if (!normalized || isMangaUpdatesProseNovelType(normalized.type)) continue;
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
   * Search MangaUpdates series filtered by series type (e.g. Manga, Manhwa, Manhua).
   */
  async searchByType(
    mangaType: string,
    options?: {
      page?: number;
      perPage?: number;
      excludeGenres?: string[];
      filterTypes?: string[];
      signal?: AbortSignal;
    }
  ): Promise<MangaUpdatesSearchResult> {
    const cleanType = mangaType.trim();
    const page = options?.page ?? 1;
    const perPage = options?.perPage ?? 25;
    if (!cleanType) {
      return { items: [], totalHits: 0, page, perPage };
    }

    const excludeGenres = [...(options?.excludeGenres || [])].sort();
    const filterTypes = (options?.filterTypes || [])
      .filter((t) => t.toLowerCase() !== cleanType.toLowerCase())
      .sort();
    const filterSuffix = `${excludeGenres.length ? `_eg_${excludeGenres.join(',')}` : ''}${filterTypes.length ? `_ft_${filterTypes.join(',')}` : ''}`;

    const cacheKey = `mu_type_${cleanType.toLowerCase()}_p${page}_n${perPage}${filterSuffix}`;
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
      body: {
        type: [cleanType],
        page,
        perpage: perPage,
        ...(excludeGenres.length > 0 ? { exclude_genre: excludeGenres } : {}),
        ...(filterTypes.length > 0 ? { filter_types: filterTypes } : {}),
      },
      lane: 'interactive',
      signal: options?.signal,
    });

    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`MangaUpdates type search failed (HTTP ${res.status}).`);
    }

    const rawItems = Array.isArray(res.data.results) ? res.data.results : [];
    const items: MangaUpdatesSeriesSummary[] = [];
    for (const entry of rawItems) {
      if (!entry?.record || typeof entry.record !== 'object') continue;
      const normalized = normalizeSeriesRecord(entry.record);
      if (!normalized || isMangaUpdatesProseNovelType(normalized.type)) continue;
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
};
