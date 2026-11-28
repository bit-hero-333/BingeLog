import LZString from 'lz-string';
import { TrackedItem, SizingConfig, DateFormatOption } from '@/types/media';
import { HapticIntensity } from '@/services/haptics';

export interface SyncSettingsPayload {
  showSeasonEpisodeImages?: boolean;
  showActorImages?: boolean;
  showAllCast?: boolean;
  showSeasonSpecials?: boolean;
  sizingConfig?: SizingConfig;
  hapticIntensity?: HapticIntensity;
  dateFormat?: DateFormatOption;
}

export interface SyncPayload {
  app: 'BingeLog';
  version: string;
  timestamp: string;
  deviceLabel?: string;
  itemCount: number;
  trackedItems: TrackedItem[];
  settings?: SyncSettingsPayload;
}

export interface SyncDiffSummary {
  totalIncoming: number;
  newItemsCount: number;
  updatedItemsCount: number;
  unchangedItemsCount: number;
  newItemsTitles: string[];
  updatedItemsTitles: string[];
}

export interface ChunkPayload {
  id: string;
  idx: number;
  total: number;
  data: string;
}

const NTFY_BASE_URL = 'https://ntfy.sh';
const RELAY_CHUNK_MAX_BYTES = 900_000;
const RELAY_PROTOCOL_VERSION = 2;

interface RelayEnvelope {
  blRelay: typeof RELAY_PROTOCOL_VERSION;
  codec: 'lz-b64';
  batchId: string;
  part: number;
  total: number;
  data: string;
}

function isRelayEnvelope(value: unknown): value is RelayEnvelope {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<RelayEnvelope>;
  return (
    v.blRelay === RELAY_PROTOCOL_VERSION &&
    v.codec === 'lz-b64' &&
    typeof v.batchId === 'string' &&
    typeof v.part === 'number' &&
    typeof v.total === 'number' &&
    typeof v.data === 'string'
  );
}

function formatRelayError(err: unknown, status?: number): string {
  if (status === 413) {
    return 'Library payload exceeded relay size limit.';
  }
  if (status === 429) {
    return 'Relay rate limit reached. Wait a moment and tap Retry.';
  }
  if (status && status >= 500) {
    return `Relay server temporarily unavailable (HTTP ${status}). Tap Retry.`;
  }
  if (err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError') {
    return 'Connection timed out. Check your internet connection and tap Retry.';
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  if (
    lower.includes('streamresetexception') ||
    lower.includes('stream was reset') ||
    lower.includes('network request failed') ||
    lower.includes('econnreset')
  ) {
    return 'Relay upload connection was interrupted. Check Wi-Fi and tap Retry.';
  }
  return msg || 'Unknown network relay error';
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  retries = 2,
  timeoutMs = 20000
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const externalSignal = init.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timeoutId);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);

      if (response.status >= 500 && attempt < retries) {
        lastErr = new Error(`Relay returned status ${response.status}`);
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      return response;
    } catch (err) {
      clearTimeout(timeoutId);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      lastErr = err;
      if (externalSignal?.aborted || attempt === retries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Relay request failed');
}

/**
 * Generate a clean 6-digit sync PIN like "482-915"
 */
export function generateSyncCode(): string {
  const part1 = Math.floor(100 + Math.random() * 900);
  const part2 = Math.floor(100 + Math.random() * 900);
  return `${part1}-${part2}`;
}

/**
 * Normalize sync code (removes dashes and spaces, uppercase)
 */
export function normalizeSyncCode(code: string): string {
  return code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

/**
 * Format topic name for ephemeral ntfy channel
 */
function getTopicName(code: string): string {
  const clean = normalizeSyncCode(code);
  return `bingelog_sync_${clean}`;
}

/**
 * Build the full sync payload from current state
 */
export function buildSyncPayload(
  trackedItems: TrackedItem[],
  settings?: SyncSettingsPayload,
  deviceLabel?: string
): SyncPayload {
  return {
    app: 'BingeLog',
    version: '0.33.2',
    timestamp: new Date().toISOString(),
    deviceLabel: deviceLabel || 'BingeLog Device',
    itemCount: trackedItems.length,
    trackedItems,
    settings,
  };
}

/**
 * Send compressed (and automatically chunked if huge) payload through ephemeral relay (ntfy.sh)
 */
export async function sendRelayPayload(
  code: string,
  payload: SyncPayload
): Promise<{ success: boolean; error?: string }> {
  try {
    const topic = getTopicName(code);
    const jsonStr = JSON.stringify(payload);
    const compressed = LZString.compressToBase64(jsonStr);

    const parts: string[] = [];
    if (compressed.length <= RELAY_CHUNK_MAX_BYTES) {
      parts.push(compressed);
    } else {
      for (let i = 0; i < compressed.length; i += RELAY_CHUNK_MAX_BYTES) {
        parts.push(compressed.slice(i, i + RELAY_CHUNK_MAX_BYTES));
      }
    }

    const total = parts.length;
    const batchId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    for (let idx = 0; idx < total; idx++) {
      const part = idx + 1;
      const envelope: RelayEnvelope = {
        blRelay: RELAY_PROTOCOL_VERSION,
        codec: 'lz-b64',
        batchId,
        part,
        total,
        data: parts[idx],
      };

      const response = await fetchWithRetry(
        `${NTFY_BASE_URL}/${topic}`,
        {
          method: 'POST',
          headers: {
            Title:
              total > 1
                ? `BingeLog Sync (${payload.itemCount} items, part ${part}/${total})`
                : `BingeLog Sync (${payload.itemCount} items)`,
            Filename: total > 1 ? `bingelog-sync-p${part}.json` : 'bingelog-sync.json',
            Priority: 'high',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(envelope),
        },
        2,
        20000
      );

      if (!response.ok) {
        return {
          success: false,
          error: formatRelayError(new Error(`Relay returned status ${response.status}`), response.status),
        };
      }
    }

    return { success: true };
  } catch (err) {
    console.error('Failed to send relay payload', err);
    return {
      success: false,
      error: formatRelayError(err),
    };
  }
}

async function extractRelayMessageJson(msg: any, signal: AbortSignal): Promise<any> {
  if (msg.attachment?.url) {
    const attachRes = await fetchWithRetry(msg.attachment.url, { method: 'GET', signal }, 2, 20000);
    if (!attachRes.ok) {
      throw new Error(`Failed to download sync attachment (HTTP ${attachRes.status}).`);
    }
    return attachRes.json();
  }

  if (msg.message) {
    return JSON.parse(msg.message);
  }

  return null;
}

/**
 * Fetch payload from ephemeral relay (ntfy.sh), supporting compressed/chunked v2 and legacy raw v1
 */
export async function fetchRelayPayload(
  code: string,
  timeoutMs = 25000
): Promise<{ success: boolean; payload?: SyncPayload; error?: string }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const topic = getTopicName(code);
    const url = `${NTFY_BASE_URL}/${topic}/json?poll=1`;

    const res = await fetchWithRetry(url, { method: 'GET', signal: controller.signal }, 1, timeoutMs);

    if (!res.ok) {
      return {
        success: false,
        error: formatRelayError(new Error(`Failed to connect to relay (HTTP ${res.status})`), res.status),
      };
    }

    const rawText = await res.text();
    if (!rawText.trim()) {
      return { success: false, error: 'No data found for this sync code. Make sure the sender is waiting.' };
    }

    // ntfy /json endpoint returns newline-delimited JSON objects (oldest -> newest)
    const lines = rawText.trim().split('\n');
    const messageEvents: any[] = [];

    for (const line of lines) {
      try {
        const parsed = JSON.parse(line);
        if (parsed.event === 'message') {
          messageEvents.push(parsed);
        }
      } catch {
        continue;
      }
    }

    if (messageEvents.length === 0) {
      return { success: false, error: 'No sync message found on this channel.' };
    }

    const latestMsg = messageEvents[messageEvents.length - 1];
    let latestData: any = null;
    try {
      latestData = await extractRelayMessageJson(latestMsg, controller.signal);
    } catch {
      return { success: false, error: 'Payload is not valid JSON.' };
    }

    if (!latestData) {
      return { success: false, error: 'No usable sync payload in relay message.' };
    }

    // Compressed v2 envelope (single or multi-part)
    if (isRelayEnvelope(latestData)) {
      let combinedCompressed = latestData.data;

      if (latestData.total > 1) {
        const collectedParts = new Map<number, string>();
        collectedParts.set(latestData.part, latestData.data);

        for (let i = messageEvents.length - 2; i >= 0 && collectedParts.size < latestData.total; i--) {
          try {
            const candidate = await extractRelayMessageJson(messageEvents[i], controller.signal);
            if (isRelayEnvelope(candidate) && candidate.batchId === latestData.batchId) {
              collectedParts.set(candidate.part, candidate.data);
            }
          } catch {
            continue;
          }
        }

        if (collectedParts.size < latestData.total) {
          return {
            success: false,
            error: `Incomplete sync batch (${collectedParts.size}/${latestData.total} parts received). Ask sender to Retry.`,
          };
        }

        let assembled = '';
        for (let p = 1; p <= latestData.total; p++) {
          const chunk = collectedParts.get(p);
          if (!chunk) {
            return { success: false, error: 'Missing sync chunk part. Ask sender to Retry.' };
          }
          assembled += chunk;
        }
        combinedCompressed = assembled;
      }

      const decompressedJson = LZString.decompressFromBase64(combinedCompressed);
      if (!decompressedJson) {
        return { success: false, error: 'Failed to decompress sync payload.' };
      }

      try {
        const parsedPayload = JSON.parse(decompressedJson);
        return validateAndReturnPayload(parsedPayload);
      } catch {
        return { success: false, error: 'Decompressed payload is not valid JSON.' };
      }
    }

    // Legacy uncompressed format (backwards compatibility with older clients)
    return validateAndReturnPayload(latestData);
  } catch (err: any) {
    return {
      success: false,
      error: formatRelayError(err),
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function validateAndReturnPayload(data: any): { success: boolean; payload?: SyncPayload; error?: string } {
  if (!data || typeof data !== 'object') {
    return { success: false, error: 'Invalid sync payload structure.' };
  }
  if (!Array.isArray(data.trackedItems)) {
    return { success: false, error: 'Payload missing trackedItems array.' };
  }
  return { success: true, payload: data as SyncPayload };
}

/**
 * Compress payload for offline QR transfer
 */
export function compressPayloadForQr(payload: SyncPayload): string {
  // Minimize field overhead for QR density
  const minimal = {
    a: 'BL',
    t: payload.timestamp,
    d: payload.deviceLabel,
    i: payload.trackedItems.map((item) => ({
      id: item.id,
      m: item.mediaType,
      t: item.title,
      p: item.posterPath,
      y: item.releaseYear,
      v: item.voteAverage,
      o: item.overview,
      s: item.status,
      sc: item.userScore,
      cp: item.currentProgress,
      tp: item.totalProgress,
      te: item.totalEpisodes,
      ts: item.totalSeasons,
      wk: item.watchedEpisodeKeys,
      rm: item.runtimeMinutes,
      mw: item.minutesWatched,
      rc: item.rewatchCount,
      ad: item.addedAt,
      sa: item.startedAt,
      fa: item.finishedAt,
      lw: item.lastWatchedAt,
      ua: item.updatedAt,
      n: item.notes,
      iap: item.isAlsoPlanned ? 1 : 0,
      ohd: item.onHoldDays,
      ohs: item.onHoldStartedAt,
      eh: item.watchedEpisodesHistory,
      sh: item.watchedSeasonsHistory,
      er: item.episodeRatings && Object.keys(item.episodeRatings).length > 0 ? item.episodeRatings : undefined,
      sr: item.seasonRatings && Object.keys(item.seasonRatings).length > 0 ? item.seasonRatings : undefined,
    })),
    s: payload.settings,
  };

  const jsonStr = JSON.stringify(minimal);
  return LZString.compressToEncodedURIComponent(jsonStr);
}

/**
 * Decompress offline QR string back to SyncPayload
 */
export function decompressQrPayload(compressedStr: string): SyncPayload | null {
  try {
    const jsonStr = LZString.decompressFromEncodedURIComponent(compressedStr);
    if (!jsonStr) return null;
    const raw = JSON.parse(jsonStr);

    // If minimized format
    if (raw.a === 'BL' && Array.isArray(raw.i)) {
      const trackedItems: TrackedItem[] = raw.i.map((item: any) => ({
        id: item.id,
        mediaType: item.m,
        title: item.t,
        posterPath: item.p,
        releaseYear: item.y,
        voteAverage: item.v,
        overview: item.o,
        status: item.s,
        userScore: item.sc,
        currentProgress: item.cp,
        totalProgress: item.tp,
        totalEpisodes: item.te,
        totalSeasons: item.ts,
        watchedEpisodeKeys: item.wk,
        runtimeMinutes: item.rm,
        minutesWatched: item.mw,
        rewatchCount: item.rc,
        addedAt: item.ad || new Date().toISOString(),
        startedAt: item.sa,
        finishedAt: item.fa,
        lastWatchedAt: item.lw,
        updatedAt: item.ua || new Date().toISOString(),
        notes: item.n,
        isAlsoPlanned: (item as any).iap === 1,
        onHoldDays: (item as any).ohd,
        onHoldStartedAt: (item as any).ohs,
        watchedEpisodesHistory: (item as any).eh,
        watchedSeasonsHistory: (item as any).sh,
        episodeRatings: (item as any).er,
        seasonRatings: (item as any).sr,
      }));

      return {
        app: 'BingeLog',
        version: '0.1.12',
        timestamp: raw.t || new Date().toISOString(),
        deviceLabel: raw.d,
        itemCount: trackedItems.length,
        trackedItems,
        settings: raw.s,
      };
    }

    // Direct full SyncPayload
    if (raw.app === 'BingeLog' && Array.isArray(raw.trackedItems)) {
      return raw as SyncPayload;
    }

    return null;
  } catch (err) {
    console.error('Failed to decompress QR payload', err);
    return null;
  }
}

/**
 * Split large compressed QR strings into animated frames
 */
export function createQrChunks(compressed: string, maxChunkSize = 1400): ChunkPayload[] {
  if (compressed.length <= maxChunkSize) {
    return [{ id: 'single', idx: 0, total: 1, data: compressed }];
  }

  const chunkId = Math.random().toString(36).substring(2, 7);
  const total = Math.ceil(compressed.length / maxChunkSize);
  const chunks: ChunkPayload[] = [];

  for (let i = 0; i < total; i++) {
    const slice = compressed.substring(i * maxChunkSize, (i + 1) * maxChunkSize);
    chunks.push({
      id: chunkId,
      idx: i,
      total,
      data: slice,
    });
  }

  return chunks;
}

/**
 * Encode chunk into QR URL string format
 */
export function formatChunkQrString(chunk: ChunkPayload): string {
  if (chunk.total === 1) {
    return `bingelog-offline://${chunk.data}`;
  }
  return `bingelog-chunk://${chunk.id}/${chunk.idx + 1}/${chunk.total}/${chunk.data}`;
}

/**
 * Compare local and incoming items to give a clear user diff
 */
export function compareLibraries(
  localItems: TrackedItem[],
  incomingItems: TrackedItem[]
): SyncDiffSummary {
  const localMap = new Map<string, TrackedItem>();
  localItems.forEach((i) => localMap.set(`${i.mediaType}_${i.id}`, i));

  let newItemsCount = 0;
  let updatedItemsCount = 0;
  let unchangedItemsCount = 0;
  const newItemsTitles: string[] = [];
  const updatedItemsTitles: string[] = [];

  for (const inc of incomingItems) {
    const key = `${inc.mediaType}_${inc.id}`;
    const existing = localMap.get(key);

    if (!existing) {
      newItemsCount++;
      newItemsTitles.push(inc.title);
    } else {
      // Check if incoming has newer progress or dates
      const hasProgressDiff =
        (inc.currentProgress || 0) > (existing.currentProgress || 0) ||
        (inc.minutesWatched || 0) > (existing.minutesWatched || 0) ||
        (inc.rewatchCount || 0) > (existing.rewatchCount || 0);

      const isStatusChange = inc.status !== existing.status;
      const isScoreChange = inc.userScore !== existing.userScore;
      const isEpisodeRatingDiff =
        JSON.stringify(inc.episodeRatings || {}) !== JSON.stringify(existing.episodeRatings || {});
      const isSeasonRatingDiff =
        JSON.stringify(inc.seasonRatings || {}) !== JSON.stringify(existing.seasonRatings || {});

      if (hasProgressDiff || isStatusChange || isScoreChange || isEpisodeRatingDiff || isSeasonRatingDiff) {
        updatedItemsCount++;
        updatedItemsTitles.push(inc.title);
      } else {
        unchangedItemsCount++;
      }
    }
  }

  return {
    totalIncoming: incomingItems.length,
    newItemsCount,
    updatedItemsCount,
    unchangedItemsCount,
    newItemsTitles,
    updatedItemsTitles,
  };
}

/**
 * Merge incoming items into existing library with intelligent conflict resolution
 */
export function mergeLibraries(
  localItems: TrackedItem[],
  incomingItems: TrackedItem[]
): TrackedItem[] {
  const map = new Map<string, TrackedItem>();
  localItems.forEach((i) => map.set(`${i.mediaType}_${i.id}`, { ...i }));

  for (const inc of incomingItems) {
    const key = `${inc.mediaType}_${inc.id}`;
    const existing = map.get(key);

    if (!existing) {
      map.set(key, { ...inc, updatedAt: inc.updatedAt || new Date().toISOString() });
    } else {
      // Merge watched episode keys and timestamps
      const mergedWatchedKeys = new Set<string>([
        ...(existing.watchedEpisodeKeys || []),
        ...(inc.watchedEpisodeKeys || []),
      ]);

      const mergedEpisodesHistory = {
        ...(existing.watchedEpisodesHistory || {}),
        ...(inc.watchedEpisodesHistory || {}),
      };

      const mergedSeasonsHistory = {
        ...(existing.watchedSeasonsHistory || {}),
        ...(inc.watchedSeasonsHistory || {}),
      };

      const mergedEpisodeRatings = {
        ...(existing.episodeRatings || {}),
        ...(inc.episodeRatings || {}),
      };

      const mergedSeasonRatings = {
        ...(existing.seasonRatings || {}),
        ...(inc.seasonRatings || {}),
      };

      const progress = Math.max(
        existing.currentProgress || 0,
        inc.currentProgress || 0,
        mergedWatchedKeys.size
      );

      const rewatch = Math.max(existing.rewatchCount || 0, inc.rewatchCount || 0);
      const minutes = Math.max(existing.minutesWatched || 0, inc.minutesWatched || 0);

      // Keep latest non-empty score and notes if incoming has them
      const score = inc.userScore > 0 ? inc.userScore : existing.userScore;
      const notes = inc.notes && inc.notes.trim() ? inc.notes : existing.notes;

      // Status resolution
      let status = existing.status;
      if (inc.status === 'completed' || existing.status === 'completed') {
        status = 'completed';
      } else if (inc.status === 'watching' || existing.status === 'watching') {
        status = 'watching';
      } else {
        status = inc.status || existing.status;
      }

      map.set(key, {
        ...existing,
        ...inc,
        status,
        userScore: score,
        notes,
        currentProgress: progress > 0 ? progress : undefined,
        watchedEpisodeKeys: mergedWatchedKeys.size > 0 ? Array.from(mergedWatchedKeys) : undefined,
        watchedEpisodesHistory: Object.keys(mergedEpisodesHistory).length > 0 ? mergedEpisodesHistory : undefined,
        watchedSeasonsHistory: Object.keys(mergedSeasonsHistory).length > 0 ? mergedSeasonsHistory : undefined,
        episodeRatings: Object.keys(mergedEpisodeRatings).length > 0 ? mergedEpisodeRatings : undefined,
        seasonRatings: Object.keys(mergedSeasonRatings).length > 0 ? mergedSeasonRatings : undefined,
        minutesWatched: minutes > 0 ? minutes : undefined,
        rewatchCount: rewatch > 0 ? rewatch : undefined,
        startedAt: inc.startedAt || existing.startedAt,
        finishedAt: inc.finishedAt || existing.finishedAt,
        isAlsoPlanned: status === 'completed' ? Boolean(inc.isAlsoPlanned ?? existing.isAlsoPlanned) : undefined,
        onHoldDays: Math.max(inc.onHoldDays || 0, existing.onHoldDays || 0) || undefined,
        onHoldStartedAt: inc.onHoldStartedAt || existing.onHoldStartedAt,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  return Array.from(map.values());
}
