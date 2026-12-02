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
  sendingBackNewCount?: number;
  sendingBackUpdatedCount?: number;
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
 * Format topic name for ephemeral ntfy channel (Device A -> Device B)
 */
function getTopicName(code: string): string {
  const clean = normalizeSyncCode(code);
  return `bingelog_sync_${clean}`;
}

/**
 * Format reply topic name for ephemeral ntfy return channel (Device B -> Device A)
 */
function getReplyTopicName(code: string): string {
  const clean = normalizeSyncCode(code);
  return `bingelog_sync_${clean}_reply`;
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
    version: '0.35.0',
    timestamp: new Date().toISOString(),
    deviceLabel: deviceLabel || 'BingeLog Device',
    itemCount: trackedItems.length,
    trackedItems,
    settings,
  };
}

async function sendRelayPayloadToTopic(
  topic: string,
  payload: SyncPayload,
  titlePrefix: string
): Promise<{ success: boolean; error?: string }> {
  try {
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
                ? `${titlePrefix} (${payload.itemCount} items, part ${part}/${total})`
                : `${titlePrefix} (${payload.itemCount} items)`,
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

/**
 * Send compressed (and automatically chunked if huge) payload through ephemeral relay (ntfy.sh)
 */
export async function sendRelayPayload(
  code: string,
  payload: SyncPayload
): Promise<{ success: boolean; error?: string }> {
  return sendRelayPayloadToTopic(getTopicName(code), payload, 'BingeLog Sync');
}

/**
 * Send merged library back to sender over companion reply channel
 */
export async function sendRelayReply(
  code: string,
  payload: SyncPayload
): Promise<{ success: boolean; error?: string }> {
  return sendRelayPayloadToTopic(getReplyTopicName(code), payload, 'BingeLog Sync Reply');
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

type FetchTopicResult =
  | { status: 'empty' }
  | { status: 'incomplete'; collected: number; total: number }
  | { status: 'ready'; payload: SyncPayload }
  | { status: 'error'; error: string };

async function fetchRelayPayloadFromTopic(
  topic: string,
  timeoutMs: number
): Promise<FetchTopicResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `${NTFY_BASE_URL}/${topic}/json?poll=1`;

    const res = await fetchWithRetry(url, { method: 'GET', signal: controller.signal }, 1, timeoutMs);

    if (!res.ok) {
      return {
        status: 'error',
        error: formatRelayError(new Error(`Failed to connect to relay (HTTP ${res.status})`), res.status),
      };
    }

    const rawText = await res.text();
    if (!rawText.trim()) {
      return { status: 'empty' };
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
      return { status: 'empty' };
    }

    const latestMsg = messageEvents[messageEvents.length - 1];
    let latestData: any = null;
    try {
      latestData = await extractRelayMessageJson(latestMsg, controller.signal);
    } catch {
      return { status: 'error', error: 'Payload is not valid JSON.' };
    }

    if (!latestData) {
      return { status: 'empty' };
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
            status: 'incomplete',
            collected: collectedParts.size,
            total: latestData.total,
          };
        }

        let assembled = '';
        for (let p = 1; p <= latestData.total; p++) {
          const chunk = collectedParts.get(p);
          if (!chunk) {
            return {
              status: 'incomplete',
              collected: collectedParts.size,
              total: latestData.total,
            };
          }
          assembled += chunk;
        }
        combinedCompressed = assembled;
      }

      const decompressedJson = LZString.decompressFromBase64(combinedCompressed);
      if (!decompressedJson) {
        return { status: 'error', error: 'Failed to decompress sync payload.' };
      }

      try {
        const parsedPayload = JSON.parse(decompressedJson);
        const validated = validateAndReturnPayload(parsedPayload);
        return validated.success && validated.payload
          ? { status: 'ready', payload: validated.payload }
          : { status: 'error', error: validated.error || 'Invalid sync payload.' };
      } catch {
        return { status: 'error', error: 'Decompressed payload is not valid JSON.' };
      }
    }

    // Legacy uncompressed format (backwards compatibility with older clients)
    const validated = validateAndReturnPayload(latestData);
    return validated.success && validated.payload
      ? { status: 'ready', payload: validated.payload }
      : { status: 'error', error: validated.error || 'Invalid sync payload.' };
  } catch (err: any) {
    return {
      status: 'error',
      error: formatRelayError(err),
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Fetch payload from ephemeral relay (ntfy.sh), supporting compressed/chunked v2 and legacy raw v1
 */
export async function fetchRelayPayload(
  code: string,
  timeoutMs = 25000
): Promise<{ success: boolean; payload?: SyncPayload; error?: string }> {
  const result = await fetchRelayPayloadFromTopic(getTopicName(code), timeoutMs);
  if (result.status === 'ready') {
    return { success: true, payload: result.payload };
  }
  if (result.status === 'empty') {
    return {
      success: false,
      error: 'No data found for this sync code. Make sure the sender is waiting.',
    };
  }
  if (result.status === 'incomplete') {
    return {
      success: false,
      error: `Incomplete sync batch (${result.collected}/${result.total} parts received). Ask sender to Retry.`,
    };
  }
  return { success: false, error: result.error };
}

/**
 * Non-blocking poll on companion reply channel so sender receives merged library back automatically
 */
export async function pollRelayReply(
  code: string,
  timeoutMs = 8000
): Promise<{ found: boolean; payload?: SyncPayload; error?: string }> {
  const result = await fetchRelayPayloadFromTopic(getReplyTopicName(code), timeoutMs);
  if (result.status === 'ready') {
    return { found: true, payload: result.payload };
  }
  if (result.status === 'empty' || result.status === 'incomplete') {
    return { found: false };
  }
  return { found: false, error: result.error };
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

function computePairCounts(a: TrackedItem, b: TrackedItem) {
  const aEpKeys = new Set(a.watchedEpisodeKeys || []);
  const bEpKeys = new Set(b.watchedEpisodeKeys || []);
  let aHasExtraEps = false;
  for (const k of aEpKeys) {
    if (!bEpKeys.has(k)) {
      aHasExtraEps = true;
      break;
    }
  }
  let bHasExtraEps = false;
  for (const k of bEpKeys) {
    if (!aEpKeys.has(k)) {
      bHasExtraEps = true;
      break;
    }
  }

  const aHasHigherProgress =
    (a.currentProgress || 0) > (b.currentProgress || 0) ||
    (a.minutesWatched || 0) > (b.minutesWatched || 0) ||
    (a.rewatchCount || 0) > (b.rewatchCount || 0) ||
    aHasExtraEps;

  const bHasHigherProgress =
    (b.currentProgress || 0) > (a.currentProgress || 0) ||
    (b.minutesWatched || 0) > (a.minutesWatched || 0) ||
    (b.rewatchCount || 0) > (a.rewatchCount || 0) ||
    bHasExtraEps;

  const isStatusChange = a.status !== b.status;
  const isScoreChange = a.userScore !== b.userScore;
  const isNotesChange = (a.notes || '').trim() !== (b.notes || '').trim();
  const isEpisodeRatingDiff =
    JSON.stringify(a.episodeRatings || {}) !== JSON.stringify(b.episodeRatings || {});
  const isSeasonRatingDiff =
    JSON.stringify(a.seasonRatings || {}) !== JSON.stringify(b.seasonRatings || {});
  const anyMetadataDiff =
    isStatusChange || isScoreChange || isNotesChange || isEpisodeRatingDiff || isSeasonRatingDiff;

  const aTs = Date.parse(a.updatedAt || '') || 0;
  const bTs = Date.parse(b.updatedAt || '') || 0;

  return {
    incomingUpdatesLocal: bHasHigherProgress || (anyMetadataDiff && bTs >= aTs),
    localUpdatesIncoming: aHasHigherProgress || (anyMetadataDiff && aTs > bTs),
  };
}

/**
 * Compare local and incoming items symmetrically to show a clear bidirectional diff
 */
export function compareLibraries(
  localItems: TrackedItem[],
  incomingItems: TrackedItem[]
): SyncDiffSummary {
  const localMap = new Map<string, TrackedItem>();
  localItems.forEach((i) => localMap.set(`${i.mediaType}_${i.id}`, i));

  const incomingMap = new Map<string, TrackedItem>();
  incomingItems.forEach((i) => incomingMap.set(`${i.mediaType}_${i.id}`, i));

  let newItemsCount = 0;
  let updatedItemsCount = 0;
  let unchangedItemsCount = 0;
  let sendingBackUpdatedCount = 0;
  const newItemsTitles: string[] = [];
  const updatedItemsTitles: string[] = [];

  for (const inc of incomingItems) {
    const key = `${inc.mediaType}_${inc.id}`;
    const existing = localMap.get(key);

    if (!existing) {
      newItemsCount++;
      newItemsTitles.push(inc.title);
    } else {
      const { incomingUpdatesLocal, localUpdatesIncoming } = computePairCounts(existing, inc);
      if (incomingUpdatesLocal) {
        updatedItemsCount++;
        updatedItemsTitles.push(inc.title);
      } else {
        unchangedItemsCount++;
      }
      if (localUpdatesIncoming) {
        sendingBackUpdatedCount++;
      }
    }
  }

  let sendingBackNewCount = 0;
  for (const local of localItems) {
    if (!incomingMap.has(`${local.mediaType}_${local.id}`)) {
      sendingBackNewCount++;
    }
  }

  return {
    totalIncoming: incomingItems.length,
    newItemsCount,
    updatedItemsCount,
    unchangedItemsCount,
    newItemsTitles,
    updatedItemsTitles,
    sendingBackNewCount,
    sendingBackUpdatedCount,
  };
}

function mergeSeasonArrays(
  olderSeasons?: TrackedItem['seasons'],
  newerSeasons?: TrackedItem['seasons']
): TrackedItem['seasons'] {
  if (!newerSeasons || newerSeasons.length === 0) return olderSeasons;
  if (!olderSeasons || olderSeasons.length === 0) return newerSeasons;

  const olderMap = new Map<number, (typeof olderSeasons)[number]>();
  for (const s of olderSeasons) olderMap.set(s.seasonNumber, s);

  const merged = newerSeasons.map((s) => {
    const prev = olderMap.get(s.seasonNumber);
    if (prev && (!s.episodes || s.episodes.length === 0) && prev.episodes && prev.episodes.length > 0) {
      return { ...s, episodes: prev.episodes };
    }
    return s;
  });

  const seen = new Set(merged.map((s) => s.seasonNumber));
  for (const s of olderSeasons) {
    if (!seen.has(s.seasonNumber)) merged.push(s);
  }
  return merged;
}

function pickEarliestIso(a?: string | null, b?: string | null): string | null | undefined {
  if (!a) return b;
  if (!b) return a;
  const aTs = Date.parse(a);
  const bTs = Date.parse(b);
  if (isNaN(aTs)) return b;
  if (isNaN(bTs)) return a;
  return aTs <= bTs ? a : b;
}

/**
 * Symmetrically merge local and incoming libraries using updatedAt timestamps for conflicts
 * while safely unioning watch progress, episode histories, and individual ratings from both sides.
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
      const existingTs = Date.parse(existing.updatedAt || '') || 0;
      const incomingTs = Date.parse(inc.updatedAt || '') || 0;
      const older = incomingTs >= existingTs ? existing : inc;
      const newer = incomingTs >= existingTs ? inc : existing;

      // Union additive watch history & individual ratings (newer wins on overlapping key)
      const mergedWatchedKeys = new Set<string>([
        ...(older.watchedEpisodeKeys || []),
        ...(newer.watchedEpisodeKeys || []),
      ]);

      const mergedEpisodesHistory = {
        ...(older.watchedEpisodesHistory || {}),
        ...(newer.watchedEpisodesHistory || {}),
      };

      const mergedSeasonsHistory = {
        ...(older.watchedSeasonsHistory || {}),
        ...(newer.watchedSeasonsHistory || {}),
      };

      const mergedEpisodeRatings = {
        ...(older.episodeRatings || {}),
        ...(newer.episodeRatings || {}),
      };

      const mergedSeasonRatings = {
        ...(older.seasonRatings || {}),
        ...(newer.seasonRatings || {}),
      };

      const progress = Math.max(
        existing.currentProgress || 0,
        inc.currentProgress || 0,
        mergedWatchedKeys.size
      );

      const rewatch = Math.max(existing.rewatchCount || 0, inc.rewatchCount || 0);
      const minutes = Math.max(existing.minutesWatched || 0, inc.minutesWatched || 0);
      const onHoldDays = Math.max(existing.onHoldDays || 0, inc.onHoldDays || 0);

      // Scalar preferences resolve symmetrically with fresher timestamp winning
      const score = newer.userScore > 0 ? newer.userScore : older.userScore;
      const notes = newer.notes && newer.notes.trim() ? newer.notes : older.notes;

      let status = newer.status || older.status;
      let isAlsoPlannedFromStatus = false;
      if (existing.status !== inc.status) {
        if (older.status === 'completed' && newer.status === 'plan_to_watch') {
          status = 'completed';
          isAlsoPlannedFromStatus = true;
        } else if (incomingTs === existingTs) {
          if (inc.status === 'completed' || existing.status === 'completed') {
            status = 'completed';
          } else if (inc.status === 'watching' || existing.status === 'watching') {
            status = 'watching';
          }
        }
      }

      const maxTs = Math.max(existingTs, incomingTs);

      map.set(key, {
        ...older,
        ...newer,
        status,
        userScore: score,
        notes,
        seasons: mergeSeasonArrays(older.seasons, newer.seasons),
        currentProgress: progress > 0 ? progress : undefined,
        watchedEpisodeKeys: mergedWatchedKeys.size > 0 ? Array.from(mergedWatchedKeys) : undefined,
        watchedEpisodesHistory: Object.keys(mergedEpisodesHistory).length > 0 ? mergedEpisodesHistory : undefined,
        watchedSeasonsHistory: Object.keys(mergedSeasonsHistory).length > 0 ? mergedSeasonsHistory : undefined,
        episodeRatings: Object.keys(mergedEpisodeRatings).length > 0 ? mergedEpisodeRatings : undefined,
        seasonRatings: Object.keys(mergedSeasonRatings).length > 0 ? mergedSeasonRatings : undefined,
        minutesWatched: minutes > 0 ? minutes : undefined,
        rewatchCount: rewatch > 0 ? rewatch : undefined,
        startedAt: pickEarliestIso(existing.startedAt, inc.startedAt),
        finishedAt: newer.finishedAt || older.finishedAt,
        isAlsoPlanned:
          status === 'completed'
            ? Boolean(isAlsoPlannedFromStatus || newer.isAlsoPlanned || older.isAlsoPlanned)
            : undefined,
        onHoldDays: onHoldDays > 0 ? onHoldDays : undefined,
        onHoldStartedAt: newer.onHoldStartedAt || older.onHoldStartedAt,
        updatedAt: maxTs > 0 ? new Date(maxTs).toISOString() : new Date().toISOString(),
      });
    }
  }

  return Array.from(map.values());
}
