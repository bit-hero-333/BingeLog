import LZString from 'lz-string';
import { TrackedItem, MediaType, SizingConfig, DateFormatOption } from '@/types/media';
import { HapticIntensity } from '@/services/haptics';
import { DeletedItemsMap, pruneDeletedItemsBySize } from '@/services/storage';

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
  deletedItems?: DeletedItemsMap;
  settings?: SyncSettingsPayload;
}

export interface SyncManifestEntry {
  key: string;
  id: number;
  mediaType: MediaType;
  title: string;
  checksum: string;
  updatedAt: string;
}

export interface SyncManifestPayload {
  app: 'BingeLog';
  kind: 'manifest';
  version: string;
  timestamp: string;
  sessionId?: string;
  deviceLabel?: string;
  itemCount: number;
  manifest: SyncManifestEntry[];
  deletedItems: DeletedItemsMap;
  settings?: SyncSettingsPayload;
}

export interface SyncChangesRequestPayload {
  app: 'BingeLog';
  kind: 'sync_request';
  version: string;
  timestamp: string;
  sessionId?: string;
  mode: 'merge' | 'replace';
  needKeys: string[];
  itemsForA: TrackedItem[];
  deletedItems: DeletedItemsMap;
}

export interface SyncChangesResponsePayload {
  app: 'BingeLog';
  kind: 'sync_response';
  version: string;
  timestamp: string;
  sessionId?: string;
  itemsForB: TrackedItem[];
  deletedItems: DeletedItemsMap;
}

export interface SyncDiffSummary {
  totalIncoming: number;
  newItemsCount: number;
  updatedItemsCount: number;
  unchangedItemsCount: number;
  removedItemsCount: number;
  newItemsTitles: string[];
  updatedItemsTitles: string[];
  removedItemsTitles: string[];
  sendingBackNewCount?: number;
  sendingBackUpdatedCount?: number;
  sendingBackRemovedCount?: number;
  needKeysForMerge?: string[];
  needKeysForReplace?: string[];
  itemsForA?: TrackedItem[];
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
 * Format third-step sync topic name for ephemeral ntfy channel (Device A -> Device B changed items)
 */
function getChangesTopicName(code: string): string {
  const clean = normalizeSyncCode(code);
  return `bingelog_sync_${clean}_sync2`;
}

function fnv1a32(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function sortedRecordEntries(rec?: Record<string, unknown>): [string, unknown][] {
  if (!rec) return [];
  return Object.keys(rec)
    .sort()
    .map((k) => [k, rec[k]]);
}

/**
 * Computes a deterministic 16-char content checksum across all synced fields of a TrackedItem.
 * Any change to status, scores, notes, episode checks, timestamps, or individual ratings changes the checksum.
 */
export function computeItemChecksum(item: TrackedItem): string {
  const canonical = JSON.stringify({
    id: item.id,
    m: item.mediaType,
    t: item.title || '',
    p: item.posterPath || '',
    y: item.releaseYear || '',
    s: item.status,
    sc: item.userScore || 0,
    cp: item.currentProgress || 0,
    tp: item.totalProgress || 0,
    te: item.totalEpisodes || 0,
    ts: item.totalSeasons || 0,
    rm: item.runtimeMinutes || 0,
    mw: item.minutesWatched || 0,
    sw: item.secondsWatched || 0,
    rc: item.rewatchCount || 0,
    iap: item.isAlsoPlanned ? 1 : 0,
    ohd: item.onHoldDays || 0,
    ohs: item.onHoldStartedAt || '',
    ad: item.addedAt || '',
    sa: item.startedAt || '',
    fa: item.finishedAt || '',
    lw: item.lastWatchedAt || '',
    ua: item.updatedAt || '',
    n: (item.notes || '').trim(),
    wk: [...(item.watchedEpisodeKeys || [])].sort(),
    eh: sortedRecordEntries(item.watchedEpisodesHistory),
    sh: sortedRecordEntries(item.watchedSeasonsHistory),
    er: sortedRecordEntries(item.episodeRatings),
    sr: sortedRecordEntries(item.seasonRatings),
    se: (item.seasons || []).map((sec) => [sec.seasonNumber, sec.episodes?.length || 0]),
    ...(item.authors?.length ? { au: item.authors } : {}),
    ...(item.narrators?.length ? { na: item.narrators } : {}),
    ...(item.pagesRead != null ? { pr: item.pagesRead } : {}),
    ...(item.totalPages != null ? { tpg: item.totalPages } : {}),
    ...(item.listenedSeconds != null ? { ls: item.listenedSeconds } : {}),
    ...(item.totalAudioSeconds != null ? { tas: item.totalAudioSeconds } : {}),
    ...(item.editionId != null ? { eid: item.editionId } : {}),
    ...(item.editionFormat ? { ef: item.editionFormat } : {}),
    ...(item.isbn ? { isbn: item.isbn } : {}),
    ...(item.seriesName ? { sn: item.seriesName } : {}),
    ...(item.seriesPosition != null ? { sp: item.seriesPosition } : {}),
    ...(item.seriesBooksCount != null ? { sbc: item.seriesBooksCount } : {}),
    ...(item.publisher ? { pub: item.publisher } : {}),
    ...(item.comicCategory ? { cc: item.comicCategory } : {}),
    ...(item.totalIssues != null ? { ti: item.totalIssues } : {}),
    ...(item.readIssueKeys?.length ? { rik: [...item.readIssueKeys].sort() } : {}),
    ...(item.readIssuesHistory && Object.keys(item.readIssuesHistory).length > 0
      ? { rih: sortedRecordEntries(item.readIssuesHistory) }
      : {}),
    ...(item.issueRatings && Object.keys(item.issueRatings).length > 0
      ? { ir: sortedRecordEntries(item.issueRatings) }
      : {}),
    ...(item.comicVolume != null ? { cv: item.comicVolume } : {}),
    ...(item.chaptersRead != null ? { cr: item.chaptersRead } : {}),
    ...(item.totalChapters != null ? { tc: item.totalChapters } : {}),
    ...(item.volumesRead != null ? { vr: item.volumesRead } : {}),
    ...(item.totalVolumes != null ? { tvl: item.totalVolumes } : {}),
    ...(item.mangaType ? { mt: item.mangaType } : {}),
    ...(item.mangaStatus ? { ms: item.mangaStatus } : {}),
    ...(item.seriesId != null ? { sid: item.seriesId } : {}),
    ...(item.originCountry ? { oc: item.originCountry } : {}),
    ...(item.externalUrl ? { eu: item.externalUrl } : {}),
  });

  return `${fnv1a32(canonical, 0x811c9dc5)}${fnv1a32(canonical, 0x9e3779b9)}`;
}

/**
 * Build the compact Option B manifest payload (item keys, checksums, updatedAt, deletion tombstones)
 */
export function buildSyncManifestPayload(
  trackedItems: TrackedItem[],
  deletedItems: DeletedItemsMap = {},
  settings?: SyncSettingsPayload,
  deviceLabel?: string,
  sessionId?: string
): SyncManifestPayload {
  const manifest: SyncManifestEntry[] = trackedItems.map((item) => ({
    key: `${item.mediaType}_${item.id}`,
    id: item.id,
    mediaType: item.mediaType,
    title: item.title,
    checksum: computeItemChecksum(item),
    updatedAt: item.updatedAt || '',
  }));

  return {
    app: 'BingeLog',
    kind: 'manifest',
    version: '0.46.1',
    timestamp: new Date().toISOString(),
    ...(sessionId ? { sessionId } : {}),
    deviceLabel: deviceLabel || 'BingeLog Device',
    itemCount: trackedItems.length,
    manifest,
    deletedItems,
    settings,
  };
}

/**
 * Build the full sync payload from current state (used for Offline QR and legacy fallback)
 */
export function buildSyncPayload(
  trackedItems: TrackedItem[],
  settings?: SyncSettingsPayload,
  deviceLabel?: string,
  deletedItems?: DeletedItemsMap
): SyncPayload {
  return {
    app: 'BingeLog',
    version: '0.46.1',
    timestamp: new Date().toISOString(),
    deviceLabel: deviceLabel || 'BingeLog Device',
    itemCount: trackedItems.length,
    trackedItems,
    ...(deletedItems && Object.keys(deletedItems).length > 0 ? { deletedItems } : {}),
    settings,
  };
}

async function sendRelayObjectToTopic(
  topic: string,
  obj: object,
  titlePrefix: string,
  summaryLabel: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const jsonStr = JSON.stringify(obj);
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
                ? `${titlePrefix} (${summaryLabel}, part ${part}/${total})`
                : `${titlePrefix} (${summaryLabel})`,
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
 * Send Option B compact manifest over primary relay topic (Device A -> Device B)
 */
export async function sendRelayManifest(
  code: string,
  manifest: SyncManifestPayload
): Promise<{ success: boolean; error?: string }> {
  return sendRelayObjectToTopic(
    getTopicName(code),
    manifest,
    'BingeLog Manifest',
    `${manifest.itemCount} items`
  );
}

/**
 * Send two-way sync request & Device B's changed items over reply topic (Device B -> Device A)
 */
export async function sendRelayChangesRequest(
  code: string,
  request: SyncChangesRequestPayload
): Promise<{ success: boolean; error?: string }> {
  return sendRelayObjectToTopic(
    getReplyTopicName(code),
    request,
    'BingeLog Sync Request',
    `${request.needKeys.length} needed, ${request.itemsForA.length} sent`
  );
}

/**
 * Send resolved changed items back to Device B over sync2 topic (Device A -> Device B)
 */
export async function sendRelayChangesResponse(
  code: string,
  response: SyncChangesResponsePayload
): Promise<{ success: boolean; error?: string }> {
  return sendRelayObjectToTopic(
    getChangesTopicName(code),
    response,
    'BingeLog Sync Response',
    `${response.itemsForB.length} items`
  );
}

/**
 * Send compressed (and automatically chunked if huge) full payload through ephemeral relay (ntfy.sh)
 */
export async function sendRelayPayload(
  code: string,
  payload: SyncPayload
): Promise<{ success: boolean; error?: string }> {
  return sendRelayObjectToTopic(
    getTopicName(code),
    payload,
    'BingeLog Sync',
    `${payload.itemCount} items`
  );
}

/**
 * Send legacy full merged library back to sender over companion reply channel
 */
export async function sendRelayReply(
  code: string,
  payload: SyncPayload
): Promise<{ success: boolean; error?: string }> {
  return sendRelayObjectToTopic(
    getReplyTopicName(code),
    payload,
    'BingeLog Sync Reply',
    `${payload.itemCount} items`
  );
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

type FetchObjectResult =
  | { status: 'empty' }
  | { status: 'incomplete'; collected: number; total: number }
  | { status: 'ready'; data: any }
  | { status: 'error'; error: string };

interface RelayFetchOptions {
  sinceUnixSec?: number;
  expectedSessionId?: string;
}

async function fetchRelayObjectFromTopic(
  topic: string,
  timeoutMs: number,
  options?: RelayFetchOptions
): Promise<FetchObjectResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const sinceQuery =
      options?.sinceUnixSec != null && Number.isFinite(options.sinceUnixSec)
        ? `&since=${Math.max(0, Math.floor(options.sinceUnixSec))}`
        : '';
    const url = `${NTFY_BASE_URL}/${topic}/json?poll=1${sinceQuery}`;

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
        const parsedObj = JSON.parse(decompressedJson);
        if (
          options?.expectedSessionId &&
          typeof parsedObj?.sessionId === 'string' &&
          parsedObj.sessionId !== options.expectedSessionId
        ) {
          return { status: 'empty' };
        }
        return { status: 'ready', data: parsedObj };
      } catch {
        return { status: 'error', error: 'Decompressed payload is not valid JSON.' };
      }
    }

    // Uncompressed JSON object (legacy clients)
    if (
      options?.expectedSessionId &&
      typeof latestData?.sessionId === 'string' &&
      latestData.sessionId !== options.expectedSessionId
    ) {
      return { status: 'empty' };
    }
    return { status: 'ready', data: latestData };
  } catch (err: any) {
    return {
      status: 'error',
      error: formatRelayError(err),
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function isManifestPayload(data: any): data is SyncManifestPayload {
  return Boolean(data && typeof data === 'object' && data.kind === 'manifest' && Array.isArray(data.manifest));
}

function isSyncRequestPayload(data: any): data is SyncChangesRequestPayload {
  return Boolean(
    data &&
      typeof data === 'object' &&
      data.kind === 'sync_request' &&
      Array.isArray(data.needKeys) &&
      Array.isArray(data.itemsForA)
  );
}

function isSyncResponsePayload(data: any): data is SyncChangesResponsePayload {
  return Boolean(data && typeof data === 'object' && data.kind === 'sync_response' && Array.isArray(data.itemsForB));
}

/**
 * Fetch initial relay message from Channel 1 (supports manifest and legacy full snapshot)
 */
export async function fetchRelayInitial(
  code: string,
  timeoutMs = 25000
): Promise<{
  success: boolean;
  kind?: 'manifest' | 'full';
  manifest?: SyncManifestPayload;
  payload?: SyncPayload;
  error?: string;
}> {
  const result = await fetchRelayObjectFromTopic(getTopicName(code), timeoutMs);
  if (result.status === 'ready') {
    if (isManifestPayload(result.data)) {
      return { success: true, kind: 'manifest', manifest: result.data };
    }
    const validated = validateAndReturnPayload(result.data);
    if (validated.success && validated.payload) {
      return { success: true, kind: 'full', payload: validated.payload };
    }
    return { success: false, error: validated.error || 'Invalid sync payload.' };
  }
  if (result.status === 'empty') {
    return {
      success: false,
      error: 'No data found for this sync code. Make sure the other device has its code open.',
    };
  }
  if (result.status === 'incomplete') {
    return {
      success: false,
      error: `Incomplete sync batch (${result.collected}/${result.total} parts received). Tap Retry on the other device.`,
    };
  }
  return { success: false, error: result.error };
}

/**
 * Fetch payload from ephemeral relay (legacy wrapper preserving existing API)
 */
export async function fetchRelayPayload(
  code: string,
  timeoutMs = 25000
): Promise<{ success: boolean; payload?: SyncPayload; error?: string }> {
  const res = await fetchRelayInitial(code, timeoutMs);
  if (res.success && res.kind === 'full' && res.payload) {
    return { success: true, payload: res.payload };
  }
  if (res.success && res.kind === 'manifest') {
    return { success: false, error: 'Received manifest instead of full payload.' };
  }
  return { success: false, error: res.error };
}

/**
 * Non-blocking poll on Channel 2 (_reply): receives two-way sync request or legacy full snapshot
 */
export async function pollRelayReply(
  code: string,
  timeoutMs = 8000,
  options?: RelayFetchOptions
): Promise<{
  found: boolean;
  kind?: 'sync_request' | 'full';
  request?: SyncChangesRequestPayload;
  payload?: SyncPayload;
  error?: string;
}> {
  const result = await fetchRelayObjectFromTopic(getReplyTopicName(code), timeoutMs, options);
  if (result.status === 'ready') {
    if (isSyncRequestPayload(result.data)) {
      return { found: true, kind: 'sync_request', request: result.data };
    }
    const validated = validateAndReturnPayload(result.data);
    if (validated.success && validated.payload) {
      return { found: true, kind: 'full', payload: validated.payload };
    }
    return { found: false, error: validated.error || 'Invalid reply payload.' };
  }
  if (result.status === 'empty' || result.status === 'incomplete') {
    return { found: false };
  }
  return { found: false, error: result.error };
}

/**
 * Non-blocking poll on Channel 3 (_sync2): Device B receives requested changed items from Device A
 */
export async function pollRelayChangesResponse(
  code: string,
  timeoutMs = 10000,
  options?: RelayFetchOptions
): Promise<{
  found: boolean;
  response?: SyncChangesResponsePayload;
  error?: string;
}> {
  const result = await fetchRelayObjectFromTopic(getChangesTopicName(code), timeoutMs, options);
  if (result.status === 'ready') {
    if (isSyncResponsePayload(result.data)) {
      return { found: true, response: result.data };
    }
    return { found: false, error: 'Invalid sync response structure.' };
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
      sw: item.secondsWatched,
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
      ...(item.authors?.length ? { au: item.authors } : {}),
      ...(item.narrators?.length ? { na: item.narrators } : {}),
      ...(item.pagesRead != null ? { pr: item.pagesRead } : {}),
      ...(item.totalPages != null ? { tpg: item.totalPages } : {}),
      ...(item.listenedSeconds != null ? { ls: item.listenedSeconds } : {}),
      ...(item.totalAudioSeconds != null ? { tas: item.totalAudioSeconds } : {}),
      ...(item.editionId != null ? { eid: item.editionId } : {}),
      ...(item.editionFormat ? { ef: item.editionFormat } : {}),
      ...(item.isbn ? { isbn: item.isbn } : {}),
      ...(item.seriesName ? { sn: item.seriesName } : {}),
      ...(item.seriesPosition != null ? { sp: item.seriesPosition } : {}),
      ...(item.seriesBooksCount != null ? { sbc: item.seriesBooksCount } : {}),
      ...(item.publisher ? { pub: item.publisher } : {}),
      ...(item.comicCategory ? { cc: item.comicCategory } : {}),
      ...(item.totalIssues != null ? { ti: item.totalIssues } : {}),
      ...(item.readIssueKeys?.length ? { rik: item.readIssueKeys } : {}),
      ...(item.readIssuesHistory && Object.keys(item.readIssuesHistory).length > 0
        ? { rih: item.readIssuesHistory }
        : {}),
      ...(item.issueRatings && Object.keys(item.issueRatings).length > 0
        ? { ir: item.issueRatings }
        : {}),
      ...(item.comicVolume != null ? { cv: item.comicVolume } : {}),
      ...(item.chaptersRead != null ? { cr: item.chaptersRead } : {}),
      ...(item.totalChapters != null ? { tc: item.totalChapters } : {}),
      ...(item.volumesRead != null ? { vr: item.volumesRead } : {}),
      ...(item.totalVolumes != null ? { tvl: item.totalVolumes } : {}),
      ...(item.mangaType ? { mt: item.mangaType } : {}),
      ...(item.mangaStatus ? { ms: item.mangaStatus } : {}),
      ...(item.seriesId != null ? { sid: item.seriesId } : {}),
      ...(item.originCountry ? { oc: item.originCountry } : {}),
      ...(item.externalUrl ? { eu: item.externalUrl } : {}),
    })),
    ...(payload.deletedItems && Object.keys(payload.deletedItems).length > 0
      ? { del: payload.deletedItems }
      : {}),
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
        secondsWatched: (item as any).sw,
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
        ...(Array.isArray((item as any).au) ? { authors: (item as any).au } : {}),
        ...(Array.isArray((item as any).na) ? { narrators: (item as any).na } : {}),
        ...((item as any).pr != null ? { pagesRead: (item as any).pr } : {}),
        ...((item as any).tpg != null ? { totalPages: (item as any).tpg } : {}),
        ...((item as any).ls != null ? { listenedSeconds: (item as any).ls } : {}),
        ...((item as any).tas != null ? { totalAudioSeconds: (item as any).tas } : {}),
        ...((item as any).eid != null ? { editionId: (item as any).eid } : {}),
        ...((item as any).ef ? { editionFormat: (item as any).ef } : {}),
        ...((item as any).isbn ? { isbn: (item as any).isbn } : {}),
        ...((item as any).sn ? { seriesName: (item as any).sn } : {}),
        ...((item as any).sp != null ? { seriesPosition: (item as any).sp } : {}),
        ...((item as any).sbc != null ? { seriesBooksCount: (item as any).sbc } : {}),
        ...((item as any).pub ? { publisher: (item as any).pub } : {}),
        ...((item as any).cc ? { comicCategory: (item as any).cc } : {}),
        ...((item as any).ti != null ? { totalIssues: (item as any).ti } : {}),
        ...(Array.isArray((item as any).rik) ? { readIssueKeys: (item as any).rik } : {}),
        ...((item as any).rih ? { readIssuesHistory: (item as any).rih } : {}),
        ...((item as any).ir ? { issueRatings: (item as any).ir } : {}),
        ...((item as any).cv != null ? { comicVolume: (item as any).cv } : {}),
        ...((item as any).cr != null ? { chaptersRead: (item as any).cr } : {}),
        ...((item as any).tc != null ? { totalChapters: (item as any).tc } : {}),
        ...((item as any).vr != null ? { volumesRead: (item as any).vr } : {}),
        ...((item as any).tvl != null ? { totalVolumes: (item as any).tvl } : {}),
        ...((item as any).mt ? { mangaType: (item as any).mt } : {}),
        ...((item as any).ms ? { mangaStatus: (item as any).ms } : {}),
        ...((item as any).sid != null ? { seriesId: (item as any).sid } : {}),
        ...((item as any).oc ? { originCountry: (item as any).oc } : {}),
        ...((item as any).eu ? { externalUrl: (item as any).eu } : {}),
      }));

      return {
        app: 'BingeLog',
        version: '0.46.1',
        timestamp: raw.t || new Date().toISOString(),
        deviceLabel: raw.d,
        itemCount: trackedItems.length,
        trackedItems,
        ...(raw.del && typeof raw.del === 'object' ? { deletedItems: raw.del as DeletedItemsMap } : {}),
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

  const aIssueKeys = new Set(a.readIssueKeys || []);
  const bIssueKeys = new Set(b.readIssueKeys || []);
  let aHasExtraIssues = false;
  for (const k of aIssueKeys) {
    if (!bIssueKeys.has(k)) {
      aHasExtraIssues = true;
      break;
    }
  }
  let bHasExtraIssues = false;
  for (const k of bIssueKeys) {
    if (!aIssueKeys.has(k)) {
      bHasExtraIssues = true;
      break;
    }
  }

  const aHasHigherProgress =
    (a.currentProgress || 0) > (b.currentProgress || 0) ||
    (a.minutesWatched || 0) > (b.minutesWatched || 0) ||
    (a.secondsWatched || 0) > (b.secondsWatched || 0) ||
    (a.pagesRead || 0) > (b.pagesRead || 0) ||
    (a.listenedSeconds || 0) > (b.listenedSeconds || 0) ||
    (a.chaptersRead || 0) > (b.chaptersRead || 0) ||
    (a.volumesRead || 0) > (b.volumesRead || 0) ||
    (a.rewatchCount || 0) > (b.rewatchCount || 0) ||
    aHasExtraEps ||
    aHasExtraIssues;

  const bHasHigherProgress =
    (b.currentProgress || 0) > (a.currentProgress || 0) ||
    (b.minutesWatched || 0) > (a.minutesWatched || 0) ||
    (b.secondsWatched || 0) > (a.secondsWatched || 0) ||
    (b.pagesRead || 0) > (a.pagesRead || 0) ||
    (b.listenedSeconds || 0) > (a.listenedSeconds || 0) ||
    (b.chaptersRead || 0) > (a.chaptersRead || 0) ||
    (b.volumesRead || 0) > (a.volumesRead || 0) ||
    (b.rewatchCount || 0) > (a.rewatchCount || 0) ||
    bHasExtraEps ||
    bHasExtraIssues;

  const isStatusChange = a.status !== b.status;
  const isScoreChange = a.userScore !== b.userScore;
  const isNotesChange = (a.notes || '').trim() !== (b.notes || '').trim();
  const isEpisodeRatingDiff =
    JSON.stringify(a.episodeRatings || {}) !== JSON.stringify(b.episodeRatings || {});
  const isSeasonRatingDiff =
    JSON.stringify(a.seasonRatings || {}) !== JSON.stringify(b.seasonRatings || {});
  const isIssueRatingDiff =
    JSON.stringify(a.issueRatings || {}) !== JSON.stringify(b.issueRatings || {});
  const isEditionDiff = (a.editionId || 0) !== (b.editionId || 0);
  const anyMetadataDiff =
    isStatusChange ||
    isScoreChange ||
    isNotesChange ||
    isEpisodeRatingDiff ||
    isSeasonRatingDiff ||
    isIssueRatingDiff ||
    isEditionDiff;

  const aTs = Date.parse(a.updatedAt || '') || 0;
  const bTs = Date.parse(b.updatedAt || '') || 0;

  return {
    incomingUpdatesLocal: bHasHigherProgress || (anyMetadataDiff && bTs >= aTs),
    localUpdatesIncoming: aHasHigherProgress || (anyMetadataDiff && aTs > bTs),
  };
}

/**
 * Merge two deletion tombstone maps, keeping the latest deletion timestamp per key.
 */
export function mergeDeletedItems(
  a?: DeletedItemsMap,
  b?: DeletedItemsMap
): DeletedItemsMap {
  const merged: DeletedItemsMap = {};
  for (const map of [a, b]) {
    if (!map) continue;
    for (const [key, ts] of Object.entries(map)) {
      if (typeof ts !== 'string' || !ts) continue;
      const prevTs = merged[key];
      if (!prevTs || (Date.parse(ts) || 0) > (Date.parse(prevTs) || 0)) {
        merged[key] = ts;
      }
    }
  }
  return pruneDeletedItemsBySize(merged);
}

/**
 * Option B diff computation: compares Device A's compact manifest & deletion log against Device B's local state.
 * Computes exact keys needed from A and items on B that need to be sent to A, skipping all identical titles.
 */
export function compareManifestWithLocal(
  localItems: TrackedItem[],
  localDeletedItems: DeletedItemsMap,
  manifestPayload: SyncManifestPayload
): SyncDiffSummary {
  const localMap = new Map<string, TrackedItem>();
  for (const item of localItems) {
    localMap.set(`${item.mediaType}_${item.id}`, item);
  }

  const manifestMap = new Map<string, SyncManifestEntry>();
  for (const entry of manifestPayload.manifest) {
    manifestMap.set(entry.key, entry);
  }

  const aDeleted = manifestPayload.deletedItems || {};
  const bDeleted = localDeletedItems || {};

  let newItemsCount = 0;
  let updatedItemsCount = 0;
  let unchangedItemsCount = 0;
  let removedItemsCount = 0;
  let sendingBackNewCount = 0;
  let sendingBackUpdatedCount = 0;
  let sendingBackRemovedCount = 0;

  const newItemsTitles: string[] = [];
  const updatedItemsTitles: string[] = [];
  const removedItemsTitles: string[] = [];
  const needKeysForMerge: string[] = [];
  const needKeysForReplace: string[] = [];
  const itemsForA: TrackedItem[] = [];

  for (const entry of manifestPayload.manifest) {
    const existing = localMap.get(entry.key);

    if (!existing) {
      needKeysForReplace.push(entry.key);
      const bDelTs = Date.parse(bDeleted[entry.key] || '') || 0;
      const aUpdTs = Date.parse(entry.updatedAt || '') || 0;
      if (bDelTs > aUpdTs) {
        sendingBackRemovedCount++;
      } else {
        newItemsCount++;
        newItemsTitles.push(entry.title);
        needKeysForMerge.push(entry.key);
      }
    } else {
      const localChecksum = computeItemChecksum(existing);
      if (localChecksum === entry.checksum) {
        unchangedItemsCount++;
      } else {
        updatedItemsCount++;
        updatedItemsTitles.push(existing.title || entry.title);
        sendingBackUpdatedCount++;
        needKeysForMerge.push(entry.key);
        needKeysForReplace.push(entry.key);
        itemsForA.push(existing);
      }
    }
  }

  for (const local of localItems) {
    const key = `${local.mediaType}_${local.id}`;
    if (!manifestMap.has(key)) {
      const aDelTs = Date.parse(aDeleted[key] || '') || 0;
      const bUpdTs = Date.parse(local.updatedAt || '') || 0;
      if (aDelTs > bUpdTs) {
        removedItemsCount++;
        removedItemsTitles.push(local.title);
      } else {
        sendingBackNewCount++;
        itemsForA.push(local);
      }
    }
  }

  return {
    totalIncoming: manifestPayload.itemCount,
    newItemsCount,
    updatedItemsCount,
    unchangedItemsCount,
    removedItemsCount,
    newItemsTitles,
    updatedItemsTitles,
    removedItemsTitles,
    sendingBackNewCount,
    sendingBackUpdatedCount,
    sendingBackRemovedCount,
    needKeysForMerge,
    needKeysForReplace,
    itemsForA,
  };
}

/**
 * Compare local and incoming items symmetrically (used for Offline QR & legacy full payloads)
 */
export function compareLibraries(
  localItems: TrackedItem[],
  incomingItems: TrackedItem[],
  localDeletedItems: DeletedItemsMap = {},
  incomingDeletedItems: DeletedItemsMap = {}
): SyncDiffSummary {
  const localMap = new Map<string, TrackedItem>();
  localItems.forEach((i) => localMap.set(`${i.mediaType}_${i.id}`, i));

  const incomingMap = new Map<string, TrackedItem>();
  incomingItems.forEach((i) => incomingMap.set(`${i.mediaType}_${i.id}`, i));

  let newItemsCount = 0;
  let updatedItemsCount = 0;
  let unchangedItemsCount = 0;
  let removedItemsCount = 0;
  let sendingBackUpdatedCount = 0;
  let sendingBackRemovedCount = 0;
  const newItemsTitles: string[] = [];
  const updatedItemsTitles: string[] = [];
  const removedItemsTitles: string[] = [];

  for (const inc of incomingItems) {
    const key = `${inc.mediaType}_${inc.id}`;
    const existing = localMap.get(key);

    if (!existing) {
      const bDelTs = Date.parse(localDeletedItems[key] || '') || 0;
      const aUpdTs = Date.parse(inc.updatedAt || '') || 0;
      if (bDelTs > aUpdTs) {
        sendingBackRemovedCount++;
      } else {
        newItemsCount++;
        newItemsTitles.push(inc.title);
      }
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
    const key = `${local.mediaType}_${local.id}`;
    if (!incomingMap.has(key)) {
      const aDelTs = Date.parse(incomingDeletedItems[key] || '') || 0;
      const bUpdTs = Date.parse(local.updatedAt || '') || 0;
      if (aDelTs > bUpdTs) {
        removedItemsCount++;
        removedItemsTitles.push(local.title);
      } else {
        sendingBackNewCount++;
      }
    }
  }

  return {
    totalIncoming: incomingItems.length,
    newItemsCount,
    updatedItemsCount,
    unchangedItemsCount,
    removedItemsCount,
    newItemsTitles,
    updatedItemsTitles,
    removedItemsTitles,
    sendingBackNewCount,
    sendingBackUpdatedCount,
    sendingBackRemovedCount,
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

      const mergedReadIssueKeys = new Set<string>([
        ...(older.readIssueKeys || []),
        ...(newer.readIssueKeys || []),
      ]);

      const mergedReadIssuesHistory = {
        ...(older.readIssuesHistory || {}),
        ...(newer.readIssuesHistory || {}),
      };

      const mergedIssueRatings = {
        ...(older.issueRatings || {}),
        ...(newer.issueRatings || {}),
      };

      const progress = Math.max(
        existing.currentProgress || 0,
        inc.currentProgress || 0,
        mergedWatchedKeys.size
      );

      const rewatch = Math.max(existing.rewatchCount || 0, inc.rewatchCount || 0);
      const minutes = Math.max(existing.minutesWatched || 0, inc.minutesWatched || 0);
      const secondsWatched = Math.max(existing.secondsWatched || 0, inc.secondsWatched || 0);
      const onHoldDays = Math.max(existing.onHoldDays || 0, inc.onHoldDays || 0);

      const totalPages =
        newer.totalPages != null && newer.totalPages > 0 ? newer.totalPages : older.totalPages;
      const totalAudioSeconds =
        newer.totalAudioSeconds != null && newer.totalAudioSeconds > 0
          ? newer.totalAudioSeconds
          : older.totalAudioSeconds;
      const totalChapters =
        newer.totalChapters != null && newer.totalChapters > 0
          ? newer.totalChapters
          : older.totalChapters;
      const totalVolumes =
        newer.totalVolumes != null && newer.totalVolumes > 0
          ? newer.totalVolumes
          : older.totalVolumes;

      let pagesRead = Math.max(existing.pagesRead || 0, inc.pagesRead || 0);
      let listenedSeconds = Math.max(existing.listenedSeconds || 0, inc.listenedSeconds || 0);
      let chaptersRead = Math.max(existing.chaptersRead || 0, inc.chaptersRead || 0);
      const volumesRead = Math.max(existing.volumesRead || 0, inc.volumesRead || 0);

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

      if (status === 'completed') {
        if (newer.mediaType === 'book' && pagesRead === 0 && totalPages && totalPages > 0) {
          pagesRead = totalPages;
        }
        if (
          newer.mediaType === 'audiobook' &&
          listenedSeconds === 0 &&
          totalAudioSeconds &&
          totalAudioSeconds > 0
        ) {
          listenedSeconds = totalAudioSeconds;
        }
        if (
          newer.mediaType === 'manga' &&
          chaptersRead === 0 &&
          totalChapters &&
          totalChapters > 0
        ) {
          chaptersRead = totalChapters;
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
        secondsWatched: secondsWatched > 0 ? secondsWatched : undefined,
        totalPages,
        pagesRead: pagesRead > 0 ? pagesRead : newer.pagesRead ?? older.pagesRead,
        totalAudioSeconds,
        listenedSeconds:
          listenedSeconds > 0 ? listenedSeconds : newer.listenedSeconds ?? older.listenedSeconds,
        editionId: newer.editionId ?? older.editionId,
        editionFormat: newer.editionFormat || older.editionFormat,
        isbn: newer.isbn || older.isbn,
        readIssueKeys:
          mergedReadIssueKeys.size > 0 ? Array.from(mergedReadIssueKeys) : undefined,
        readIssuesHistory:
          Object.keys(mergedReadIssuesHistory).length > 0 ? mergedReadIssuesHistory : undefined,
        issueRatings:
          Object.keys(mergedIssueRatings).length > 0 ? mergedIssueRatings : undefined,
        totalChapters,
        chaptersRead: chaptersRead > 0 ? chaptersRead : newer.chaptersRead ?? older.chaptersRead,
        totalVolumes,
        volumesRead: volumesRead > 0 ? volumesRead : newer.volumesRead ?? older.volumesRead,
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

/**
 * Deletion-aware bidirectional library merge.
 * If an item has a deletion tombstone strictly newer than its resolved updatedAt, the deletion wins and removes it.
 * Otherwise, any surviving item clears older deletion tombstones for its key.
 */
export function mergeLibrariesWithDeletions(
  localItems: TrackedItem[],
  localDeletedItems: DeletedItemsMap,
  incomingItems: TrackedItem[],
  incomingDeletedItems: DeletedItemsMap
): { items: TrackedItem[]; deletedItems: DeletedItemsMap; removedCount: number } {
  const mergedItems = mergeLibraries(localItems, incomingItems);
  const mergedDeleted = mergeDeletedItems(localDeletedItems, incomingDeletedItems);

  let removedCount = 0;
  const survivingItems: TrackedItem[] = [];
  const resolvedDeleted: DeletedItemsMap = { ...mergedDeleted };

  for (const item of mergedItems) {
    const key = `${item.mediaType}_${item.id}`;
    const deletedIso = resolvedDeleted[key];
    if (deletedIso) {
      const deletedTs = Date.parse(deletedIso) || 0;
      const itemTs = Date.parse(item.updatedAt || '') || 0;
      if (deletedTs > itemTs) {
        removedCount++;
        continue;
      }
      // Surviving edit/re-addition is newer or equal: retire stale tombstone
      delete resolvedDeleted[key];
    }
    survivingItems.push(item);
  }

  return {
    items: survivingItems,
    deletedItems: pruneDeletedItemsBySize(resolvedDeleted),
    removedCount,
  };
}
