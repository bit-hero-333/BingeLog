import {
  DiscoverMediaItem,
  MediaProviderId,
  MediaType,
  TMDBMediaItem,
} from '@/types/media';
import { TMDBService } from '@/services/tmdb';
import { HardcoverBookSummary, HardcoverService } from '@/services/hardcover';
import { MetronBaseIssue, MetronService } from '@/services/metron';
import { MangaUpdatesSeriesSummary, MangaUpdatesService } from '@/services/mangaUpdates';
import { formatAudioDuration } from '@/utils/mediaHelpers';

export type UnifiedPersonSource = 'tmdb' | 'metron' | 'hardcover' | 'mangaupdates';

export interface UnifiedPersonBio {
  source: UnifiedPersonSource;
  label: string;
  text: string;
  url?: string | null;
}

export type UnifiedPersonWork = DiscoverMediaItem & {
  readingPosition?: number | null;
  hasAudiobook?: boolean;
};

export interface UnifiedPersonProviderIds {
  tmdb?: number;
  hardcover?: number;
  metron?: number;
  mangaupdates?: number;
}

export interface UnifiedPersonExternalLink {
  source: UnifiedPersonSource;
  label: string;
  url: string;
}

export interface UnifiedPersonProfile {
  name: string;
  imageUrl: string | null;
  countryCode?: string | null;
  bios: UnifiedPersonBio[];
  works: UnifiedPersonWork[];
  knownForMediums: string[];
  providerIds: UnifiedPersonProviderIds;
  externalLinks: UnifiedPersonExternalLink[];
  primaryRole?: string;
}

export interface ResolveUnifiedPersonParams {
  primaryProvider: MediaProviderId;
  primaryId: number | string;
  name: string;
  role?: string;
  initialImageUrl?: string | null;
  tmdbApiKey?: string;
  hardcoverApiToken?: string;
  metronApiToken?: string;
  mangaUpdatesEnabled?: boolean;
  signal?: AbortSignal;
}

export interface FetchUnifiedPersonDiscoverParams {
  name: string;
  providerIds?: UnifiedPersonProviderIds;
  targetCategory: 'all' | MediaType;
  tmdbApiKey?: string;
  hardcoverApiToken?: string;
  metronApiToken?: string;
  mangaUpdatesEnabled?: boolean;
  signal?: AbortSignal;
}

const SOURCE_LABELS: Record<UnifiedPersonSource, string> = {
  tmdb: 'TMDB',
  metron: 'Metron',
  hardcover: 'Hardcover',
  mangaupdates: 'MangaUpdates',
};

const CACHE_TTL_MS = 15 * 60 * 1000;
const profileCache = new Map<string, { expiresAt: number; data: UnifiedPersonProfile }>();

function normalizePersonName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strict exact normalized name match, allowing a two-word name-order swap
 * (e.g., "Eiichiro Oda" vs "Oda Eiichiro") so noisy partial API matches are rejected.
 */
export function isExactPersonMatch(queryName: string, candidateName: string): boolean {
  const normA = normalizePersonName(queryName);
  const normB = normalizePersonName(candidateName);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const partsA = normA.split(' ');
  const partsB = normB.split(' ');
  if (partsA.length === 2 && partsB.length === 2) {
    return partsA[0] === partsB[1] && partsA[1] === partsB[0];
  }
  return false;
}

function mapTmdbWorkToUnified(item: TMDBMediaItem): UnifiedPersonWork {
  const mediaType: MediaType = item.media_type === 'tv' || (!item.title && item.name) ? 'tv' : 'movie';
  const title = item.title || item.name || 'Untitled';
  const rawDate = item.release_date || item.first_air_date || '';
  const releaseYear = rawDate ? rawDate.slice(0, 4) : undefined;
  return {
    id: item.id,
    mediaType,
    title,
    posterPath: TMDBService.getImageUrl(item.poster_path, 'w342'),
    releaseYear,
    releaseDate: rawDate || undefined,
    voteAverage: typeof item.vote_average === 'number' && item.vote_average > 0 ? item.vote_average : undefined,
    overview: item.overview,
    externalUrl: `https://www.themoviedb.org/${mediaType}/${item.id}`,
  };
}

function mapHardcoverBookToUnified(
  book: HardcoverBookSummary,
  forceMediaType?: 'book' | 'audiobook'
): UnifiedPersonWork {
  const hasAudio = Boolean(book.hasAudiobook || (typeof book.audioSeconds === 'number' && book.audioSeconds > 0));
  const targetType: MediaType =
    forceMediaType || (hasAudio && (!book.pages || book.pages <= 0) ? 'audiobook' : 'book');
  const durStr =
    targetType === 'audiobook' && book.audioSeconds
      ? formatAudioDuration(book.audioSeconds)
      : book.pages
      ? `${book.pages} pgs`
      : '';
  return {
    id: book.id,
    mediaType: targetType,
    title: book.title,
    subtitle: [book.authors.join(', '), durStr].filter(Boolean).join(' • ') || undefined,
    posterPath: book.coverUrl,
    releaseYear: book.releaseYear ? String(book.releaseYear) : undefined,
    voteAverage:
      typeof book.rating === 'number' && book.rating > 0
        ? Math.min(10, Number((book.rating * 2).toFixed(1)))
        : undefined,
    genres: book.genres,
    authors: book.authors,
    totalPages: book.pages,
    totalAudioSeconds: book.audioSeconds,
    seriesId: book.series?.seriesId ?? null,
    seriesName: book.series?.seriesName,
    seriesPosition: book.series?.position ?? null,
    seriesBooksCount: book.series?.booksCount ?? null,
    externalUrl: book.slug ? `https://hardcover.app/books/${book.slug}` : undefined,
    readingPosition: book.series?.position ?? null,
    hasAudiobook: hasAudio,
  };
}

function groupMetronIssuesToUnified(issues: MetronBaseIssue[]): UnifiedPersonWork[] {
  const bySeries = new Map<number, { issue: MetronBaseIssue; count: number }>();
  for (const iss of issues) {
    const sid = iss.series?.id;
    if (!sid) continue;
    const prev = bySeries.get(sid);
    if (prev) {
      prev.count += 1;
      if (!prev.issue.image && iss.image) prev.issue = iss;
    } else {
      bySeries.set(sid, { issue: iss, count: 1 });
    }
  }
  return Array.from(bySeries.values()).map(({ issue, count }) => ({
    id: issue.series!.id,
    mediaType: 'comic',
    title: issue.series!.name,
    subtitle: count > 1 ? `${count} issues` : issue.number ? `Issue #${issue.number}` : undefined,
    posterPath: issue.image || null,
    releaseYear: issue.series?.year_began ? String(issue.series.year_began) : undefined,
    comicVolume: issue.series?.volume ?? null,
    externalUrl: `https://metron.cloud/series/${issue.series!.id}/`,
  }));
}

function mapMangaToUnified(m: MangaUpdatesSeriesSummary): UnifiedPersonWork {
  return {
    id: m.id,
    mediaType: 'manga',
    title: m.title,
    subtitle: [m.type, m.genres.slice(0, 2).join(', ')].filter(Boolean).join(' • ') || undefined,
    posterPath: m.coverUrl,
    releaseYear: m.year || undefined,
    voteAverage: m.bayesianRating ?? undefined,
    overview: m.description,
    genres: m.genres,
    totalChapters: m.latestChapter,
    mangaType: m.type,
    externalUrl: m.url,
  };
}

function buildKnownForMediums(
  works: UnifiedPersonWork[],
  matchedSources: Set<UnifiedPersonSource>
): string[] {
  const hasMovieOrTv = works.some((w) => w.mediaType === 'movie' || w.mediaType === 'tv');
  const hasComics = works.some((w) => w.mediaType === 'comic');
  const hasBooks = works.some((w) => w.mediaType === 'book');
  const hasAudiobooks = works.some((w) => w.mediaType === 'audiobook');
  const hasManga = works.some((w) => w.mediaType === 'manga');

  const mediums: string[] = [];
  if (hasMovieOrTv) mediums.push('Movies & TV');
  if (hasComics) mediums.push('Comics');
  if (hasBooks) mediums.push('Books');
  if (hasAudiobooks) mediums.push('Audiobooks');
  if (hasManga) mediums.push('Manga');

  if (mediums.length === 0) {
    if (matchedSources.has('tmdb')) mediums.push('Movies & TV');
    if (matchedSources.has('metron')) mediums.push('Comics');
    if (matchedSources.has('hardcover')) mediums.push('Books');
    if (matchedSources.has('mangaupdates')) mediums.push('Manga');
  }

  return mediums;
}

function interleaveByProvider(works: UnifiedPersonWork[]): UnifiedPersonWork[] {
  const buckets: UnifiedPersonWork[][] = [];
  const video = works.filter((w) => w.mediaType === 'movie' || w.mediaType === 'tv');
  const comics = works.filter((w) => w.mediaType === 'comic');
  const books = works.filter((w) => w.mediaType === 'book' || w.mediaType === 'audiobook');
  const manga = works.filter((w) => w.mediaType === 'manga');

  if (video.length > 0) buckets.push(video);
  if (comics.length > 0) buckets.push(comics);
  if (books.length > 0) buckets.push(books);
  if (manga.length > 0) buckets.push(manga);

  const out: UnifiedPersonWork[] = [];
  const maxLen = buckets.reduce((m, b) => Math.max(m, b.length), 0);
  for (let i = 0; i < maxLen; i += 1) {
    for (const bucket of buckets) {
      if (i < bucket.length) out.push(bucket[i]);
    }
  }
  return out;
}

function buildCacheKey(params: {
  name: string;
  primaryProvider?: string;
  primaryId?: number | string;
  tmdbEnabled: boolean;
  hardcoverEnabled: boolean;
  metronEnabled: boolean;
  mangaUpdatesEnabled: boolean;
}): string {
  return [
    normalizePersonName(params.name),
    params.primaryProvider || 'any',
    String(params.primaryId || ''),
    params.tmdbEnabled ? 't1' : 't0',
    params.hardcoverEnabled ? 'h1' : 'h0',
    params.metronEnabled ? 'm1' : 'm0',
    params.mangaUpdatesEnabled ? 'u1' : 'u0',
  ].join('|');
}

export async function resolveUnifiedPerson(
  params: ResolveUnifiedPersonParams
): Promise<UnifiedPersonProfile> {
  const {
    primaryProvider,
    primaryId,
    name,
    role,
    initialImageUrl,
    tmdbApiKey,
    hardcoverApiToken,
    metronApiToken,
    mangaUpdatesEnabled = false,
    signal,
  } = params;

  const tmdbEnabled = Boolean(tmdbApiKey?.trim());
  const hardcoverEnabled = Boolean(hardcoverApiToken?.trim());
  const metronEnabled = Boolean(metronApiToken?.trim());

  const cacheKey = buildCacheKey({
    name,
    primaryProvider,
    primaryId,
    tmdbEnabled,
    hardcoverEnabled,
    metronEnabled,
    mangaUpdatesEnabled,
  });

  const cached = profileCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const numericPrimaryId = Number(primaryId);
  const canUsePrimaryId = Number.isFinite(numericPrimaryId) && numericPrimaryId > 0;

  const tmdbTask = async () => {
    if (!tmdbEnabled || !tmdbApiKey) return null;
    if (primaryProvider === 'tmdb' && canUsePrimaryId) {
      return TMDBService.getPersonDetails(numericPrimaryId, tmdbApiKey);
    }
    const candidates = await TMDBService.searchPeople(name, tmdbApiKey);
    const exact = candidates.find((c) => isExactPersonMatch(name, c.name));
    if (!exact) return null;
    return TMDBService.getPersonDetails(exact.id, tmdbApiKey);
  };

  const hardcoverTask = async () => {
    if (!hardcoverEnabled || !hardcoverApiToken) return null;
    if (primaryProvider === 'hardcover' && canUsePrimaryId) {
      return HardcoverService.getAuthorDetails(numericPrimaryId, hardcoverApiToken, signal, name);
    }
    const candidates = await HardcoverService.findAuthorByName(name, hardcoverApiToken, signal);
    const exact = candidates.find((c) => isExactPersonMatch(name, c.name));
    if (!exact) return null;
    return HardcoverService.getAuthorDetails(exact.id, hardcoverApiToken, signal, exact.name);
  };

  const metronTask = async () => {
    if (!metronEnabled || !metronApiToken) return null;
    let creatorId: number | null = null;
    if (primaryProvider === 'metron' && canUsePrimaryId) {
      creatorId = numericPrimaryId;
    } else {
      const candidates = await MetronService.findCreatorByName(name, metronApiToken, signal);
      const exact = candidates.find((c) => isExactPersonMatch(name, c.name));
      if (!exact) return null;
      creatorId = exact.id;
    }
    const [detailRes, issuesRes] = await Promise.allSettled([
      MetronService.getCreatorDetails(creatorId, metronApiToken, signal),
      MetronService.getCreatorIssues(creatorId, metronApiToken, 1, signal),
    ]);
    const detail = detailRes.status === 'fulfilled' ? detailRes.value : null;
    const issues = issuesRes.status === 'fulfilled' ? issuesRes.value?.results || [] : [];
    if (!detail && issues.length === 0) return null;
    return { creatorId, detail, issues };
  };

  const mangaUpdatesTask = async () => {
    if (!mangaUpdatesEnabled) return null;
    if (primaryProvider === 'mangaupdates' && canUsePrimaryId) {
      return MangaUpdatesService.getAuthorDetails(numericPrimaryId, signal);
    }
    const candidates = await MangaUpdatesService.findAuthorByName(name, signal);
    const exact = candidates.find((c) => isExactPersonMatch(name, c.name));
    if (!exact) return null;
    return MangaUpdatesService.getAuthorDetails(exact.id, signal);
  };

  const [tmdbRes, hardcoverRes, metronRes, muRes] = await Promise.allSettled([
    tmdbTask(),
    hardcoverTask(),
    metronTask(),
    mangaUpdatesTask(),
  ]);

  const tmdbData = tmdbRes.status === 'fulfilled' ? tmdbRes.value : null;
  const hcData = hardcoverRes.status === 'fulfilled' ? hardcoverRes.value : null;
  const metronData = metronRes.status === 'fulfilled' ? metronRes.value : null;
  const muData = muRes.status === 'fulfilled' ? muRes.value : null;

  const providerIds: UnifiedPersonProviderIds = {};
  const matchedSources = new Set<UnifiedPersonSource>();
  const bios: UnifiedPersonBio[] = [];
  const externalLinks: UnifiedPersonExternalLink[] = [];
  const works: UnifiedPersonWork[] = [];
  const seenWorkKeys = new Set<string>();

  const pushWork = (w: UnifiedPersonWork) => {
    const key = `${w.mediaType}:${w.id}`;
    if (!seenWorkKeys.has(key)) {
      seenWorkKeys.add(key);
      works.push(w);
    }
  };

  if (tmdbData && tmdbData.id) {
    providerIds.tmdb = tmdbData.id;
    matchedSources.add('tmdb');
    const url = `https://www.themoviedb.org/person/${tmdbData.id}`;
    externalLinks.push({ source: 'tmdb', label: SOURCE_LABELS.tmdb, url });
    if (tmdbData.biography?.trim()) {
      bios.push({ source: 'tmdb', label: SOURCE_LABELS.tmdb, text: tmdbData.biography.trim(), url });
    }
    for (const item of tmdbData.knownWorks || []) {
      pushWork(mapTmdbWorkToUnified(item));
    }
  }

  if (metronData && metronData.creatorId) {
    providerIds.metron = metronData.creatorId;
    matchedSources.add('metron');
    const url = `https://metron.cloud/creator/${metronData.creatorId}/`;
    externalLinks.push({ source: 'metron', label: SOURCE_LABELS.metron, url });
    if (metronData.detail?.desc?.trim()) {
      bios.push({ source: 'metron', label: SOURCE_LABELS.metron, text: metronData.detail.desc.trim(), url });
    }
    for (const item of groupMetronIssuesToUnified(metronData.issues)) {
      pushWork(item);
    }
  }

  if (hcData && hcData.id) {
    providerIds.hardcover = hcData.id;
    matchedSources.add('hardcover');
    const url = hcData.slug ? `https://hardcover.app/authors/${hcData.slug}` : null;
    if (url) {
      externalLinks.push({ source: 'hardcover', label: SOURCE_LABELS.hardcover, url });
    }
    if (hcData.bio?.trim()) {
      bios.push({ source: 'hardcover', label: SOURCE_LABELS.hardcover, text: hcData.bio.trim(), url });
    }
    for (const book of hcData.works || []) {
      pushWork(mapHardcoverBookToUnified(book));
    }
  }

  if (muData && muData.id) {
    providerIds.mangaupdates = muData.id;
    matchedSources.add('mangaupdates');
    const url = muData.url || null;
    if (url) {
      externalLinks.push({ source: 'mangaupdates', label: SOURCE_LABELS.mangaupdates, url });
    }
    if (muData.bio?.trim()) {
      bios.push({ source: 'mangaupdates', label: SOURCE_LABELS.mangaupdates, text: muData.bio.trim(), url });
    }
    for (const series of muData.works || []) {
      pushWork(mapMangaToUnified(series));
    }
  }

  // Default biography card to the longest/richest bio
  bios.sort((a, b) => b.text.length - a.text.length);

  // Interleave works gently when multiple providers matched, starting with primary provider's order
  const finalWorks = works;

  const resolvedName =
    (primaryProvider === 'tmdb' && tmdbData?.name && tmdbData.name !== 'Person Details' ? tmdbData.name : null) ||
    (primaryProvider === 'metron' && metronData?.detail?.name ? metronData.detail.name : null) ||
    (primaryProvider === 'hardcover' && hcData?.name ? hcData.name : null) ||
    (primaryProvider === 'mangaupdates' && muData?.name ? muData.name : null) ||
    tmdbData?.name ||
    metronData?.detail?.name ||
    hcData?.name ||
    muData?.name ||
    name;

  const resolvedImageUrl =
    (primaryProvider === 'tmdb' ? TMDBService.getImageUrl(tmdbData?.profilePath, 'w342') : null) ||
    (primaryProvider === 'metron' ? metronData?.detail?.image : null) ||
    (primaryProvider === 'hardcover' ? hcData?.imageUrl : null) ||
    (primaryProvider === 'mangaupdates' ? muData?.imageUrl : null) ||
    TMDBService.getImageUrl(tmdbData?.profilePath, 'w342') ||
    metronData?.detail?.image ||
    hcData?.imageUrl ||
    muData?.imageUrl ||
    initialImageUrl ||
    null;

  const profile: UnifiedPersonProfile = {
    name: resolvedName,
    imageUrl: resolvedImageUrl,
    countryCode: hcData?.countryCode || null,
    bios,
    works: finalWorks,
    knownForMediums: buildKnownForMediums(finalWorks, matchedSources),
    providerIds,
    externalLinks,
    primaryRole: role,
  };

  if (matchedSources.size > 0) {
    profileCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: profile });
  }

  return profile;
}

export async function fetchUnifiedPersonWorksForDiscover(
  params: FetchUnifiedPersonDiscoverParams
): Promise<DiscoverMediaItem[]> {
  const {
    name,
    providerIds,
    targetCategory,
    tmdbApiKey,
    hardcoverApiToken,
    metronApiToken,
    mangaUpdatesEnabled = false,
    signal,
  } = params;

  const primaryProvider: MediaProviderId =
    providerIds?.tmdb
      ? 'tmdb'
      : providerIds?.metron
      ? 'metron'
      : providerIds?.hardcover
      ? 'hardcover'
      : providerIds?.mangaupdates
      ? 'mangaupdates'
      : tmdbApiKey
      ? 'tmdb'
      : hardcoverApiToken
      ? 'hardcover'
      : metronApiToken
      ? 'metron'
      : 'mangaupdates';

  const primaryId =
    (primaryProvider === 'tmdb' && providerIds?.tmdb) ||
    (primaryProvider === 'metron' && providerIds?.metron) ||
    (primaryProvider === 'hardcover' && providerIds?.hardcover) ||
    (primaryProvider === 'mangaupdates' && providerIds?.mangaupdates) ||
    0;

  const profile = await resolveUnifiedPerson({
    primaryProvider,
    primaryId,
    name,
    tmdbApiKey,
    hardcoverApiToken,
    metronApiToken,
    mangaUpdatesEnabled,
    signal,
  });

  if (targetCategory === 'all') {
    return interleaveByProvider(profile.works);
  }

  if (targetCategory === 'audiobook') {
    return profile.works
      .filter((w) => w.mediaType === 'audiobook' || (w.mediaType === 'book' && w.hasAudiobook))
      .map((w) => (w.mediaType === 'book' ? { ...w, mediaType: 'audiobook' as const } : w));
  }

  return profile.works.filter((w) => w.mediaType === targetCategory);
}
