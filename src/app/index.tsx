import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  FlatList,
  Pressable,
  ActivityIndicator,
  RefreshControl,
  Keyboard,
  useWindowDimensions,
  BackHandler,
  ScrollView,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { useMedia } from '@/context/MediaContext';
import { useAppTheme } from '@/context/ThemeContext';
import { TMDBService } from '@/services/tmdb';
import { HardcoverService } from '@/services/hardcover';
import { MetronService, detectSeriesCategory } from '@/services/metron';
import { MangaUpdatesService } from '@/services/mangaUpdates';
import { fetchUnifiedPersonWorksForDiscover } from '@/services/unifiedPersonService';
import {
  TMDBMediaItem,
  DiscoverMediaItem,
  TrackedItem,
  MediaType,
  TmdbMediaType,
  MultiDiscoverFilter,
  DEFAULT_MULTI_DISCOVER_FILTER,
  DiscoverReleaseWindow,
  ItemReminderConfig,
  POPULAR_STREAMING_PROVIDERS,
} from '@/types/media';
import { MediaCard } from '@/components/MediaCard';
import { TrackModal } from '@/components/TrackModal';
import { DiscoverFilterModal } from '@/components/DiscoverFilterModal';
import { ReleaseReminderModal } from '@/components/ReleaseReminderModal';
import { BingeRouletteModal } from '@/components/BingeRouletteModal';
import { BarcodeScannerModal } from '@/components/BarcodeScannerModal';
import { getTextScale, getHeaderScale } from '@/utils/sizing';
import { getCountryName } from '@/utils/country';
import { formatAudioDuration, isTmdbMediaType, MEDIA_TYPE_META } from '@/utils/mediaHelpers';
import { extractIsbnOrUpc } from '@/utils/storefronts';
import { getMangaUpdatesMaturityParams, isMatureContentFiltered } from '@/utils/maturity';

type DiscoverFeedTab = 'upcoming' | 'trending';
type DiscoverCategory = 'all' | 'movie' | 'tv' | 'book' | 'audiobook' | 'comic' | 'manga';

function getTitleRelevanceRank(title: string, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  const t = title.trim().toLowerCase();
  if (!q) return 0;
  if (t === q) return 0;
  if (t.startsWith(q)) return 1;
  if (t.includes(q)) return 2;
  return 3;
}

function rankAndInterleaveBuckets<T extends TMDBMediaItem | DiscoverMediaItem>(
  buckets: T[][],
  query: string
): T[] {
  const getItemTitle = (item: T): string =>
    ('title' in item && item.title) || ('name' in item && item.name) || '';

  const rankedBuckets = buckets
    .map((bucket) =>
      bucket
        .map((item, idx) => ({ item, rank: getTitleRelevanceRank(getItemTitle(item), query), idx }))
        .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.idx - b.idx))
        .map((entry) => entry.item)
    )
    .filter((b) => b.length > 0);

  const out: T[] = [];
  const maxLen = rankedBuckets.reduce((m, b) => Math.max(m, b.length), 0);
  for (let i = 0; i < maxLen; i += 1) {
    for (const bucket of rankedBuckets) {
      if (i < bucket.length) out.push(bucket[i]);
    }
  }
  return out;
}

interface CategoryOption {
  id: DiscoverCategory;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}

export default function DiscoverScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const numColumns = width >= 1100 ? 3 : width >= 700 ? 2 : 1;

  const { colors } = useAppTheme();
  const {
    apiKey,
    hardcoverApiToken,
    metronApiToken,
    mangaUpdatesEnabled,
    hasAnyConfiguredProvider,
    saveItem,
    removeItem,
    getTrackedStatus,
    isLoadingStorage,
    activeDiscoverFilter,
    setActiveDiscoverFilter,
    triggerHaptic,
    sizingConfig,
    selectedRegion,
    mySubscribedProviders,
    updateItemReminder,
    maturityFilterLevel,
  } = useMedia();

  const textScale = getTextScale(sizingConfig?.textSize);
  const headerScale = getHeaderScale(sizingConfig?.headerSize);

  const hasTmdb = Boolean(apiKey && apiKey.trim());
  const hasHardcover = Boolean(hardcoverApiToken && hardcoverApiToken.trim());
  const hasMetron = Boolean(metronApiToken && metronApiToken.trim());

  // Dynamically expose only configured/enabled provider categories
  const availableCategories = useMemo<CategoryOption[]>(() => {
    const mediaTypeCount =
      (hasTmdb ? 2 : 0) + (hasHardcover ? 2 : 0) + (hasMetron ? 1 : 0) + (mangaUpdatesEnabled ? 1 : 0);
    const list: CategoryOption[] = [];
    if (mediaTypeCount > 1) {
      list.push({ id: 'all', label: 'All', icon: 'sparkles-outline' });
    }
    if (hasTmdb) {
      list.push(
        { id: 'movie', label: 'Movies', icon: 'film-outline' },
        { id: 'tv', label: 'TV Shows', icon: 'tv-outline' }
      );
    }
    if (hasHardcover) {
      list.push(
        { id: 'book', label: 'Books', icon: 'book-outline' },
        { id: 'audiobook', label: 'Audiobooks', icon: 'headset-outline' }
      );
    }
    if (hasMetron) {
      list.push({ id: 'comic', label: 'Comics', icon: 'albums-outline' });
    }
    if (mangaUpdatesEnabled) {
      list.push({ id: 'manga', label: 'Manga', icon: 'library-outline' });
    }
    return list;
  }, [hasTmdb, hasHardcover, hasMetron, mangaUpdatesEnabled]);

  const [selectedCategory, setSelectedCategory] = useState<DiscoverCategory>('all');

  // Active top feed tab: 'trending' now (default) vs 'upcoming' drops (video categories)
  const [feedTab, setFeedTab] = useState<DiscoverFeedTab>('trending');
  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [multiFilter, setMultiFilter] = useState<MultiDiscoverFilter>(DEFAULT_MULTI_DISCOVER_FILTER);
  const [filterModalVisible, setFilterModalVisible] = useState(false);

  // Reset category to 'all' when a new unified cross-provider person filter is applied
  const [prevDiscoverFilter, setPrevDiscoverFilter] = useState(activeDiscoverFilter);
  if (activeDiscoverFilter !== prevDiscoverFilter) {
    setPrevDiscoverFilter(activeDiscoverFilter);
    if (activeDiscoverFilter?.provider === 'all') {
      setSelectedCategory('all');
    }
  }

  const effectiveCategory = useMemo<DiscoverCategory | null>(() => {
    if (availableCategories.length === 0) return null;
    if (activeDiscoverFilter) {
      const filterProvider = activeDiscoverFilter.provider || 'tmdb';
      if (filterProvider === 'all') {
        const found = availableCategories.some((c) => c.id === selectedCategory);
        return found ? selectedCategory : availableCategories[0].id;
      }
      if (filterProvider === 'hardcover' && hasHardcover) {
        return activeDiscoverFilter.mediaType === 'audiobook' ? 'audiobook' : 'book';
      }
      if (filterProvider === 'metron' && hasMetron) {
        return 'comic';
      }
      if (filterProvider === 'mangaupdates' && mangaUpdatesEnabled) {
        return 'manga';
      }
      if (filterProvider === 'tmdb' && hasTmdb) {
        return multiFilter.mediaType === 'movie'
          ? 'movie'
          : multiFilter.mediaType === 'tv'
          ? 'tv'
          : 'all';
      }
    }
    const found = availableCategories.some((c) => c.id === selectedCategory);
    return found ? selectedCategory : availableCategories[0].id;
  }, [
    availableCategories,
    activeDiscoverFilter,
    hasTmdb,
    hasHardcover,
    hasMetron,
    mangaUpdatesEnabled,
    multiFilter.mediaType,
    selectedCategory,
  ]);

  const isVideoCategory =
    effectiveCategory === 'movie' ||
    effectiveCategory === 'tv' ||
    (effectiveCategory === 'all' && hasTmdb);

  // Results & Pagination
  const [items, setItems] = useState<(TMDBMediaItem | DiscoverMediaItem)[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isFetchingNextPage, setIsFetchingNextPage] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Selected item for TrackModal
  const [activeItem, setActiveItem] = useState<TMDBMediaItem | DiscoverMediaItem | TrackedItem | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [rouletteVisible, setRouletteVisible] = useState(false);
  const [scannerVisible, setScannerVisible] = useState(false);

  // Selected item for quick ReleaseReminderModal
  const [selectedReminderItem, setSelectedReminderItem] = useState<TMDBMediaItem | null>(null);
  const [reminderModalVisible, setReminderModalVisible] = useState(false);

  // Quick timing windows list (defaults to upcoming releases)
  const TIMING_PRESETS: { id: DiscoverReleaseWindow; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { id: 'all', label: 'All Upcoming', icon: 'infinite-outline' },
    { id: 'upcoming_30', label: 'Next 30 Days', icon: 'calendar-outline' },
    { id: 'upcoming_60', label: 'Next 60 Days', icon: 'calendar-outline' },
    { id: 'upcoming_90', label: 'Next 90 Days', icon: 'calendar-outline' },
    { id: 'digital_premieres', label: 'Streaming Premieres', icon: 'tv-outline' },
    { id: 'in_theaters', label: 'In Theaters', icon: 'film-outline' },
  ];

  // Dynamically include any custom provider selected from the filter modal on the quick row
  const displayedQuickProviders = useMemo(() => {
    const list: { id: number; name: string; logoPath: string | null }[] = [...POPULAR_STREAMING_PROVIDERS];
    const existingIds = new Set(POPULAR_STREAMING_PROVIDERS.map((p) => p.id));

    if (multiFilter.selectedProviderDetails && multiFilter.selectedProviderDetails.length > 0) {
      for (const p of multiFilter.selectedProviderDetails) {
        if (!existingIds.has(p.id)) {
          list.push({
            id: p.id,
            name: p.name,
            logoPath: p.logoPath ?? null,
          });
          existingIds.add(p.id);
        }
      }
    }

    for (const id of multiFilter.selectedProviders) {
      if (!existingIds.has(id)) {
        const cached = TMDBService.getCachedProvider(id);
        list.push({
          id,
          name: cached?.name || `Provider ${id}`,
          logoPath: cached?.logoPath || '',
        });
        existingIds.add(id);
      }
    }

    return list;
  }, [multiFilter.selectedProviderDetails, multiFilter.selectedProviders]);

  // Calculate active filter count (excluding default values)
  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (multiFilter.releaseWindow !== 'all') count++;
    if (multiFilter.providerScope !== 'none') {
      if (multiFilter.providerScope === 'subscribed') count++;
      else if (multiFilter.selectedProviders.length > 0) count++;
    }
    if (multiFilter.selectedGenres.length > 0) count++;
    if (multiFilter.selectedCountries && multiFilter.selectedCountries.length > 0) count += multiFilter.selectedCountries.length;
    if (multiFilter.minRating > 0) count++;
    if (multiFilter.selectedPeople.length > 0) count += multiFilter.selectedPeople.length;
    if (multiFilter.selectedCompanies.length > 0) count += multiFilter.selectedCompanies.length;
    if (multiFilter.sortBy !== DEFAULT_MULTI_DISCOVER_FILTER.sortBy) count++;
    return count;
  }, [multiFilter]);

  const isSearchOrFilterActive =
    searchQuery.trim().length > 0 || activeFilterCount > 0 || activeDiscoverFilter !== null;

  const hasActiveCustomFilters =
    activeFilterCount > 0 || multiFilter.mediaType !== 'all';

  // Android hardware back handler: dismisses local sheets/searches before bubbling to tab history
  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        if (reminderModalVisible) {
          setReminderModalVisible(false);
          setSelectedReminderItem(null);
          return true;
        }
        if (filterModalVisible) {
          setFilterModalVisible(false);
          return true;
        }
        if (searchQuery.trim().length > 0) {
          setSearchQuery('');
          Keyboard.dismiss();
          return true;
        }
        if (activeDiscoverFilter) {
          setActiveDiscoverFilter(null);
          return true;
        }
        if (hasActiveCustomFilters) {
          setMultiFilter(DEFAULT_MULTI_DISCOVER_FILTER);
          return true;
        }
        if (feedTab === 'upcoming') {
          setFeedTab('trending');
          return true;
        }
        return false;
      };

      const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
      return () => subscription.remove();
    }, [
      reminderModalVisible,
      filterModalVisible,
      searchQuery,
      activeDiscoverFilter,
      hasActiveCustomFilters,
      feedTab,
      setActiveDiscoverFilter,
    ])
  );

  // Fetch media across TMDB (Video), Hardcover (Books & Audiobooks), Metron (Comics), and MangaUpdates (Manga)
  const fetchMedia = useCallback(
    async (pageToLoad = 1, isAppend = false) => {
      if (!effectiveCategory) {
        setItems([]);
        setIsLoading(false);
        setIsRefreshing(false);
        setIsFetchingNextPage(false);
        return;
      }

      if (!isAppend && abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const reqId = ++requestIdRef.current;

      // Unified cross-provider person filter works across All and every individual medium tab
      if (
        activeDiscoverFilter?.provider === 'all' &&
        activeDiscoverFilter.type === 'person' &&
        !searchQuery.trim()
      ) {
        if (!isAppend) {
          setIsLoading(true);
          setErrorMessage(null);
        }
        try {
          const rawWorks = await fetchUnifiedPersonWorksForDiscover({
            name: activeDiscoverFilter.name,
            providerIds: activeDiscoverFilter.providerIds,
            targetCategory: effectiveCategory,
            tmdbApiKey: apiKey || undefined,
            hardcoverApiToken: hardcoverApiToken || undefined,
            metronApiToken: metronApiToken || undefined,
            mangaUpdatesEnabled,
            signal: controller.signal,
          });
          if (reqId !== requestIdRef.current) return;
          const safeWorks = rawWorks.filter(
            (w) =>
              !isMatureContentFiltered(
                { title: w.title, genres: w.genres, mangaType: w.mangaType },
                maturityFilterLevel
              )
          );
          setItems(safeWorks);
          setPage(1);
          setTotalPages(1);
        } catch (e: unknown) {
          if (reqId !== requestIdRef.current) return;
          const err = e as Error;
          if (err?.name === 'AbortError' || err?.message === 'Aborted') return;
          setErrorMessage(err.message || 'Failed to load works for this person.');
        } finally {
          if (reqId === requestIdRef.current) {
            setIsLoading(false);
            setIsRefreshing(false);
            setIsFetchingNextPage(false);
          }
        }
        return;
      }

      // Unified "All" category text / barcode search across all configured providers
      if (effectiveCategory === 'all' && searchQuery.trim()) {
        const cleanQuery = searchQuery.trim();
        setIsLoading(true);
        setErrorMessage(null);
        try {
          const parsedCode = extractIsbnOrUpc(cleanQuery);
          const includeAdult = maturityFilterLevel === 'show_all';
          const muMaturity = getMangaUpdatesMaturityParams(maturityFilterLevel);
          const tasks: Promise<(TMDBMediaItem | DiscoverMediaItem)[]>[] = [];

          if (parsedCode) {
            if (hasHardcover && hardcoverApiToken && (parsedCode.kind === 'isbn13' || parsedCode.kind === 'isbn10')) {
              tasks.push(
                HardcoverService.searchByIsbn(parsedCode.code, hardcoverApiToken, controller.signal).then((books) =>
                  books
                    .filter(
                      (b) =>
                        !isMatureContentFiltered(
                          { title: b.title, genres: b.genres, tags: b.tags },
                          maturityFilterLevel
                        )
                    )
                    .map((book): DiscoverMediaItem => {
                      const isAudio = Boolean(
                        book.isAudiobookEdition ||
                          (book.hasAudiobook && (!book.pages || book.pages <= 0))
                      );
                      const authorsStr = book.authors.join(', ');
                      const metricStr =
                        isAudio && book.audioSeconds
                          ? formatAudioDuration(book.audioSeconds)
                          : book.pages
                          ? `${book.pages} pgs`
                          : '';
                      return {
                        id: book.id,
                        mediaType: isAudio ? 'audiobook' : 'book',
                        title: book.title,
                        subtitle: [authorsStr, metricStr].filter(Boolean).join(' • ') || undefined,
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
                        editionId: book.matchedEditionId ?? null,
                        editionFormat: book.matchedEditionFormat,
                        isbn: book.matchedIsbn,
                        seriesName: book.series?.seriesName,
                        seriesPosition: book.series?.position ?? null,
                        seriesBooksCount: book.series?.booksCount ?? null,
                        externalUrl: book.slug ? `https://hardcover.app/books/${book.slug}` : undefined,
                      };
                    })
                )
              );
            }
            if (hasMetron && metronApiToken) {
              tasks.push(
                MetronService.searchByIsbnOrUpc(
                  parsedCode.code,
                  parsedCode.kind,
                  metronApiToken,
                  controller.signal
                ).then((list) =>
                  list
                    .filter((s) => !isMatureContentFiltered({ title: s.series }, maturityFilterLevel))
                    .map((series): DiscoverMediaItem => {
                      const volPart = series.volume && series.volume > 1 ? `Vol. ${series.volume}` : null;
                      return {
                        id: series.id,
                        mediaType: 'comic',
                        title: series.series,
                        subtitle:
                          [series.publisher?.name, volPart, series.series_type?.name].filter(Boolean).join(' • ') ||
                          undefined,
                        posterPath: series.coverUrl || null,
                        releaseYear: series.year_began ? String(series.year_began) : undefined,
                        publisher: series.publisher?.name,
                        totalIssues: series.issue_count ?? null,
                        comicVolume: series.volume ?? null,
                        comicCategory: detectSeriesCategory(series.series_type?.name),
                        externalUrl: `https://metron.cloud/series/${series.id}/`,
                      };
                    })
                )
              );
            }
          } else {
            if (hasTmdb && apiKey) {
              tasks.push(
                (activeFilterCount > 0
                  ? TMDBService.searchWithFilters(
                      cleanQuery,
                      multiFilter,
                      apiKey,
                      selectedRegion,
                      mySubscribedProviders,
                      includeAdult
                    )
                  : TMDBService.searchMulti(cleanQuery, apiKey, 1, includeAdult)
                ).then((list) =>
                  list.filter(
                    (item) =>
                      !isMatureContentFiltered(
                        {
                          title: item.title || item.name,
                          isAdult: (item as TMDBMediaItem & { adult?: boolean }).adult,
                        },
                        maturityFilterLevel
                      )
                  )
                )
              );
            }
            if (hasHardcover && hardcoverApiToken) {
              tasks.push(
                HardcoverService.searchBooks(cleanQuery, hardcoverApiToken, 1, 20, {
                  excludeComics: true,
                  signal: controller.signal,
                }).then((res) =>
                  res.items
                    .filter(
                      (b) =>
                        !isMatureContentFiltered(
                          { title: b.title, genres: b.genres, tags: b.tags },
                          maturityFilterLevel
                        )
                    )
                    .map((book): DiscoverMediaItem => {
                      const isAudio = Boolean(book.hasAudiobook && (!book.pages || book.pages <= 0));
                      const authorsStr = book.authors.join(', ');
                      const seriesStr = book.series
                        ? book.series.position
                          ? `${book.series.seriesName} #${book.series.position}`
                          : book.series.seriesName
                        : '';
                      return {
                        id: book.id,
                        mediaType: isAudio ? 'audiobook' : 'book',
                        title: book.title,
                        subtitle: [authorsStr, seriesStr].filter(Boolean).join(' • ') || undefined,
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
                        seriesName: book.series?.seriesName,
                        seriesPosition: book.series?.position ?? null,
                        seriesBooksCount: book.series?.booksCount ?? null,
                        externalUrl: book.slug ? `https://hardcover.app/books/${book.slug}` : undefined,
                      };
                    })
                )
              );
            }
            if (hasMetron && metronApiToken) {
              tasks.push(
                Promise.all([
                  MetronService.searchSeries(cleanQuery, metronApiToken, 1, controller.signal),
                  MetronService.searchIssueCovers(cleanQuery, metronApiToken, controller.signal),
                ]).then(([res, coverMap]) =>
                  res.results
                    .filter((s) => !isMatureContentFiltered({ title: s.series }, maturityFilterLevel))
                    .map((series): DiscoverMediaItem => {
                      const volPart = series.volume && series.volume > 1 ? `Vol. ${series.volume}` : null;
                      return {
                        id: series.id,
                        mediaType: 'comic',
                        title: series.series,
                        subtitle:
                          [series.publisher?.name, volPart, series.series_type?.name].filter(Boolean).join(' • ') ||
                          undefined,
                        posterPath: coverMap[series.id] || null,
                        releaseYear: series.year_began ? String(series.year_began) : undefined,
                        publisher: series.publisher?.name,
                        totalIssues: series.issue_count ?? null,
                        comicVolume: series.volume ?? null,
                        comicCategory: detectSeriesCategory(series.series_type?.name),
                        externalUrl: `https://metron.cloud/series/${series.id}/`,
                      };
                    })
                )
              );
            }
            if (mangaUpdatesEnabled) {
              tasks.push(
                MangaUpdatesService.searchSeries(cleanQuery, {
                  page: 1,
                  perPage: 20,
                  excludeNovels: true,
                  excludeGenres: muMaturity.excludeGenres,
                  filterTypes: muMaturity.filterTypes,
                  signal: controller.signal,
                }).then((res) =>
                  res.items
                    .filter(
                      (m) =>
                        !isMatureContentFiltered(
                          { title: m.title, genres: m.genres, mangaType: m.type },
                          maturityFilterLevel
                        )
                    )
                    .map((m): DiscoverMediaItem => ({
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
                    }))
                )
              );
            }
          }

          const settled = await Promise.allSettled(tasks);
          if (reqId !== requestIdRef.current) return;
          const buckets = settled
            .filter((r): r is PromiseFulfilledResult<(TMDBMediaItem | DiscoverMediaItem)[]> => r.status === 'fulfilled')
            .map((r) => r.value);
          const merged = rankAndInterleaveBuckets(buckets, cleanQuery);
          setItems(merged);
          setPage(1);
          setTotalPages(1);
        } catch (e: unknown) {
          if (reqId !== requestIdRef.current) return;
          const err = e as Error;
          if (err?.name === 'AbortError' || err?.message === 'Aborted') return;
          setErrorMessage(err.message || 'Failed to search across sources.');
        } finally {
          if (reqId === requestIdRef.current) {
            setIsLoading(false);
            setIsRefreshing(false);
            setIsFetchingNextPage(false);
          }
        }
        return;
      }

      // Non-video providers: run either active entity filter or search query
      if (!isVideoCategory) {
        const cleanQuery = searchQuery.trim();
        const hasNonVideoEntityFilter = Boolean(
          activeDiscoverFilter && (activeDiscoverFilter.provider || 'tmdb') !== 'tmdb'
        );

        if (!cleanQuery && !hasNonVideoEntityFilter) {
          setItems([]);
          setPage(1);
          setTotalPages(1);
          setErrorMessage(null);
          setIsLoading(false);
          setIsRefreshing(false);
          setIsFetchingNextPage(false);
          return;
        }

        if (isAppend) {
          setIsFetchingNextPage(true);
        } else {
          setIsLoading(true);
          setErrorMessage(null);
        }

        try {
          let mapped: DiscoverMediaItem[] = [];
          let nextTotalPages = 1;

          const mapBookList = (
            books: {
              id: number;
              title: string;
              authors: string[];
              coverUrl: string | null;
              releaseYear?: number | null;
              rating?: number;
              genres: string[];
              pages: number | null;
              audioSeconds: number | null;
              hasAudiobook?: boolean;
              slug?: string;
              position?: number | null;
              series?: { seriesId: number; seriesName: string; position: number | null; booksCount?: number | null } | null;
            }[],
            targetType: 'book' | 'audiobook',
            seriesMeta?: { id: number; name: string; count?: number | null }
          ): DiscoverMediaItem[] => {
            return books.map((book) => {
              const authorsStr = book.authors.join(', ');
              const pos = book.position ?? book.series?.position ?? null;
              const sName = seriesMeta?.name ?? book.series?.seriesName;
              const seriesStr = sName ? (pos ? `${sName} #${pos}` : sName) : '';
              const metricStr =
                targetType === 'audiobook' && book.audioSeconds
                  ? formatAudioDuration(book.audioSeconds)
                  : book.pages
                  ? `${book.pages} pgs`
                  : '';
              const subtitle = [seriesStr, authorsStr, metricStr].filter(Boolean).join(' • ');
              return {
                id: book.id,
                mediaType: targetType,
                title: book.title,
                subtitle: subtitle || undefined,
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
                seriesId: seriesMeta?.id ?? book.series?.seriesId ?? null,
                seriesName: sName,
                seriesPosition: pos,
                seriesBooksCount: seriesMeta?.count ?? book.series?.booksCount ?? null,
                externalUrl: book.slug ? `https://hardcover.app/books/${book.slug}` : undefined,
              };
            });
          };

          if (!cleanQuery && hasNonVideoEntityFilter && activeDiscoverFilter) {
            if (effectiveCategory === 'book' || effectiveCategory === 'audiobook') {
              if (!hardcoverApiToken) {
                setItems([]);
                return;
              }
              if (activeDiscoverFilter.type === 'book_series') {
                const seriesRes = await HardcoverService.getSeriesDetails(
                  Number(activeDiscoverFilter.id),
                  hardcoverApiToken,
                  controller.signal
                );
                if (seriesRes) {
                  mapped = mapBookList(seriesRes.books, effectiveCategory, {
                    id: seriesRes.id,
                    name: seriesRes.name,
                    count: seriesRes.booksCount,
                  });
                }
                nextTotalPages = 1;
              } else if (activeDiscoverFilter.type === 'person') {
                const authRes = await HardcoverService.getAuthorDetails(
                  Number(activeDiscoverFilter.id),
                  hardcoverApiToken,
                  controller.signal,
                  activeDiscoverFilter.name
                );
                if (authRes) {
                  mapped = mapBookList(authRes.works, effectiveCategory);
                }
                nextTotalPages = 1;
              } else if (activeDiscoverFilter.type === 'company') {
                const pubRes = await HardcoverService.getPublisherDetails(
                  Number(activeDiscoverFilter.id),
                  hardcoverApiToken,
                  controller.signal
                );
                if (pubRes) {
                  mapped = mapBookList(pubRes.works, effectiveCategory);
                }
                nextTotalPages = 1;
              } else if (activeDiscoverFilter.type === 'genre') {
                const genreRes = await HardcoverService.searchBooksByGenre(
                  activeDiscoverFilter.name,
                  hardcoverApiToken,
                  pageToLoad,
                  controller.signal
                );
                mapped = mapBookList(genreRes.items, effectiveCategory);
                nextTotalPages = Math.max(1, Math.ceil((genreRes.found || mapped.length) / 20));
              }
            } else if (effectiveCategory === 'comic') {
              if (!metronApiToken) {
                setItems([]);
                return;
              }
              if (activeDiscoverFilter.type === 'company') {
                const res = await MetronService.getSeriesByPublisher(
                  Number(activeDiscoverFilter.id),
                  metronApiToken,
                  pageToLoad,
                  controller.signal
                );
                mapped = res.results.map((series) => ({
                  id: series.id,
                  mediaType: 'comic',
                  title: series.series,
                  subtitle: [series.publisher?.name, series.series_type?.name].filter(Boolean).join(' • ') || undefined,
                  posterPath: null,
                  releaseYear: series.year_began ? String(series.year_began) : undefined,
                  publisher: series.publisher?.name,
                  totalIssues: series.issue_count ?? null,
                  comicVolume: series.volume ?? null,
                  comicCategory: detectSeriesCategory(series.series_type?.name),
                  externalUrl: `https://metron.cloud/series/${series.id}/`,
                }));
                nextTotalPages = res.next ? pageToLoad + 1 : pageToLoad;
              } else if (activeDiscoverFilter.type === 'genre') {
                const res = await MetronService.getSeriesByGenre(
                  activeDiscoverFilter.name,
                  metronApiToken,
                  pageToLoad,
                  controller.signal
                );
                mapped = res.results.map((series) => ({
                  id: series.id,
                  mediaType: 'comic',
                  title: series.series,
                  subtitle: [series.publisher?.name, series.series_type?.name].filter(Boolean).join(' • ') || undefined,
                  posterPath: null,
                  releaseYear: series.year_began ? String(series.year_began) : undefined,
                  publisher: series.publisher?.name,
                  totalIssues: series.issue_count ?? null,
                  comicVolume: series.volume ?? null,
                  comicCategory: detectSeriesCategory(series.series_type?.name),
                  externalUrl: `https://metron.cloud/series/${series.id}/`,
                }));
                nextTotalPages = res.next ? pageToLoad + 1 : pageToLoad;
              } else {
                const res =
                  activeDiscoverFilter.type === 'character'
                    ? await MetronService.getCharacterIssues(
                        Number(activeDiscoverFilter.id),
                        metronApiToken,
                        pageToLoad,
                        controller.signal
                      )
                    : activeDiscoverFilter.type === 'arc'
                    ? await MetronService.getArcIssues(
                        Number(activeDiscoverFilter.id),
                        metronApiToken,
                        pageToLoad,
                        controller.signal
                      )
                    : await MetronService.getCreatorIssues(
                        Number(activeDiscoverFilter.id),
                        metronApiToken,
                        pageToLoad,
                        controller.signal
                      );
                const bySeries = new Map<number, { title: string; image: string | null; year?: string; count: number }>();
                for (const iss of res.results) {
                  const sid = iss.series?.id;
                  if (!sid) continue;
                  const prev = bySeries.get(sid);
                  if (prev) {
                    prev.count += 1;
                    if (!prev.image && iss.image) prev.image = iss.image;
                  } else {
                    bySeries.set(sid, {
                      title: iss.series!.name,
                      image: iss.image || null,
                      year: iss.series?.year_began ? String(iss.series.year_began) : undefined,
                      count: 1,
                    });
                  }
                }
                mapped = Array.from(bySeries.entries()).map(([sid, info]) => ({
                  id: sid,
                  mediaType: 'comic',
                  title: info.title,
                  subtitle: info.count > 1 ? `${info.count} matching issues` : undefined,
                  posterPath: info.image,
                  releaseYear: info.year,
                  externalUrl: `https://metron.cloud/series/${sid}/`,
                }));
                nextTotalPages = res.next ? pageToLoad + 1 : pageToLoad;
              }
            } else if (effectiveCategory === 'manga') {
              if (!mangaUpdatesEnabled) {
                setItems([]);
                return;
              }
              const muMaturity = getMangaUpdatesMaturityParams(maturityFilterLevel);
              const filterMuList = <
                T extends { title?: string; genres?: string[]; type?: string }
              >(
                list: T[]
              ) =>
                list.filter(
                  (m) =>
                    !isMatureContentFiltered(
                      { title: m.title, genres: m.genres, mangaType: m.type },
                      maturityFilterLevel
                    )
                );
              if (activeDiscoverFilter.type === 'person') {
                const res = await MangaUpdatesService.getAuthorDetails(
                  Number(activeDiscoverFilter.id),
                  controller.signal
                );
                if (res) {
                  mapped = filterMuList(res.works).map((m) => ({
                    id: m.id,
                    mediaType: 'manga',
                    title: m.title,
                    subtitle: [m.type, m.genres.slice(0, 2).join(', ')].filter(Boolean).join(' • ') || undefined,
                    posterPath: m.coverUrl,
                    releaseYear: m.year || undefined,
                    voteAverage: m.bayesianRating ?? undefined,
                    genres: m.genres,
                    mangaType: m.type,
                    externalUrl: m.url,
                  }));
                }
                nextTotalPages = 1;
              } else if (activeDiscoverFilter.type === 'company') {
                const res = await MangaUpdatesService.getPublisherDetails(
                  Number(activeDiscoverFilter.id),
                  controller.signal
                );
                if (res) {
                  mapped = res.works.map((m) => ({
                    id: m.id,
                    mediaType: 'manga',
                    title: m.title,
                    subtitle: [m.type, m.genres.slice(0, 2).join(', ')].filter(Boolean).join(' • ') || undefined,
                    posterPath: m.coverUrl,
                    releaseYear: m.year || undefined,
                    voteAverage: m.bayesianRating ?? undefined,
                    genres: m.genres,
                    mangaType: m.type,
                    externalUrl: m.url,
                  }));
                }
                nextTotalPages = 1;
              } else if (activeDiscoverFilter.type === 'country') {
                const res = await MangaUpdatesService.searchByType(
                  activeDiscoverFilter.code || activeDiscoverFilter.name,
                  {
                    page: pageToLoad,
                    perPage: 25,
                    excludeGenres: muMaturity.excludeGenres,
                    filterTypes: muMaturity.filterTypes,
                    signal: controller.signal,
                  }
                );
                mapped = filterMuList(res.items).map((m) => ({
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
                }));
                nextTotalPages = Math.max(1, Math.ceil(res.totalHits / res.perPage));
              } else if (activeDiscoverFilter.type === 'genre') {
                const res = await MangaUpdatesService.searchByGenre(activeDiscoverFilter.name, {
                  page: pageToLoad,
                  perPage: 25,
                  excludeGenres: muMaturity.excludeGenres,
                  filterTypes: muMaturity.filterTypes,
                  signal: controller.signal,
                });
                mapped = filterMuList(res.items).map((m) => ({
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
                }));
                nextTotalPages = Math.max(1, Math.ceil(res.totalHits / res.perPage));
              }
            }
          } else if (effectiveCategory === 'book') {
            if (!hardcoverApiToken) {
              setItems([]);
              return;
            }
            const parsedCode = extractIsbnOrUpc(cleanQuery);
            if (parsedCode && (parsedCode.kind === 'isbn13' || parsedCode.kind === 'isbn10')) {
              const isbnItems = await HardcoverService.searchByIsbn(
                parsedCode.code,
                hardcoverApiToken,
                controller.signal
              );
              const safeItems = isbnItems.filter(
                (book) =>
                  !isMatureContentFiltered(
                    { title: book.title, genres: book.genres, tags: book.tags },
                    maturityFilterLevel
                  )
              );
              mapped = safeItems.map((book) => {
                const authorsStr = book.authors.join(', ');
                const seriesStr = book.series
                  ? book.series.position
                    ? `${book.series.seriesName} #${book.series.position}`
                    : book.series.seriesName
                  : '';
                const subtitle = [authorsStr, seriesStr].filter(Boolean).join(' • ');
                return {
                  id: book.id,
                  mediaType: 'book',
                  title: book.title,
                  subtitle: subtitle || undefined,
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
                  editionId: book.matchedEditionId ?? null,
                  editionFormat: book.matchedEditionFormat,
                  isbn: book.matchedIsbn,
                  seriesName: book.series?.seriesName,
                  seriesPosition: book.series?.position ?? null,
                  seriesBooksCount: book.series?.booksCount ?? null,
                  externalUrl: book.slug ? `https://hardcover.app/books/${book.slug}` : undefined,
                };
              });
              nextTotalPages = 1;
            } else {
              const res = await HardcoverService.searchBooks(
                cleanQuery,
                hardcoverApiToken,
                pageToLoad,
                20,
                { excludeComics: true, signal: controller.signal }
              );
              const safeItems = res.items.filter(
                (book) =>
                  !isMatureContentFiltered(
                    { title: book.title, genres: book.genres, tags: book.tags },
                    maturityFilterLevel
                  )
              );
              mapped = safeItems.map((book) => {
                const authorsStr = book.authors.join(', ');
                const seriesStr = book.series
                  ? book.series.position
                    ? `${book.series.seriesName} #${book.series.position}`
                    : book.series.seriesName
                  : '';
                const subtitle = [authorsStr, seriesStr].filter(Boolean).join(' • ');
                return {
                  id: book.id,
                  mediaType: 'book',
                  title: book.title,
                  subtitle: subtitle || undefined,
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
                  seriesName: book.series?.seriesName,
                  seriesPosition: book.series?.position ?? null,
                  seriesBooksCount: book.series?.booksCount ?? null,
                  externalUrl: book.slug ? `https://hardcover.app/books/${book.slug}` : undefined,
                };
              });
              nextTotalPages = Math.max(1, Math.ceil((res.found || mapped.length) / 20));
            }
          } else if (effectiveCategory === 'audiobook') {
            if (!hardcoverApiToken) {
              setItems([]);
              return;
            }
            const parsedCode = extractIsbnOrUpc(cleanQuery);
            if (parsedCode && (parsedCode.kind === 'isbn13' || parsedCode.kind === 'isbn10')) {
              const isbnItems = await HardcoverService.searchByIsbn(
                parsedCode.code,
                hardcoverApiToken,
                controller.signal
              );
              const safeItems = isbnItems.filter(
                (book) =>
                  !isMatureContentFiltered(
                    { title: book.title, genres: book.genres, tags: book.tags },
                    maturityFilterLevel
                  )
              );
              const audioMatches = safeItems.filter(
                (b) => b.isAudiobookEdition || b.hasAudiobook || (typeof b.audioSeconds === 'number' && b.audioSeconds > 0)
              );
              const sourceList = audioMatches.length > 0 ? audioMatches : safeItems;
              mapped = sourceList.map((book) => {
                const authorsStr = book.authors.join(', ');
                const durStr =
                  typeof book.audioSeconds === 'number' && book.audioSeconds > 0
                    ? formatAudioDuration(book.audioSeconds)
                    : null;
                const subtitle = [authorsStr, durStr].filter(Boolean).join(' • ');
                return {
                  id: book.id,
                  mediaType: 'audiobook',
                  title: book.title,
                  subtitle: subtitle || undefined,
                  posterPath: book.coverUrl,
                  releaseYear: book.releaseYear ? String(book.releaseYear) : undefined,
                  voteAverage:
                    typeof book.rating === 'number' && book.rating > 0
                      ? Math.min(10, Number((book.rating * 2).toFixed(1)))
                      : undefined,
                  genres: book.genres,
                  authors: book.authors,
                  totalAudioSeconds: book.audioSeconds,
                  editionId: book.matchedEditionId ?? null,
                  editionFormat: book.matchedEditionFormat,
                  isbn: book.matchedIsbn,
                  seriesName: book.series?.seriesName,
                  seriesPosition: book.series?.position ?? null,
                  seriesBooksCount: book.series?.booksCount ?? null,
                  externalUrl: book.slug ? `https://hardcover.app/books/${book.slug}` : undefined,
                };
              });
              nextTotalPages = 1;
            } else {
              const res = await HardcoverService.searchBooks(
                cleanQuery,
                hardcoverApiToken,
                pageToLoad,
                25,
                { excludeComics: true, signal: controller.signal }
              );
              const safeItems = res.items.filter(
                (book) =>
                  !isMatureContentFiltered(
                    { title: book.title, genres: book.genres, tags: book.tags },
                    maturityFilterLevel
                  )
              );
              const audioMatches = safeItems.filter(
                (b) => b.hasAudiobook || (typeof b.audioSeconds === 'number' && b.audioSeconds > 0)
              );
              const sourceList = audioMatches.length > 0 ? audioMatches : safeItems;
              mapped = sourceList.map((book) => {
                const authorsStr = book.authors.join(', ');
                const durStr =
                  typeof book.audioSeconds === 'number' && book.audioSeconds > 0
                    ? formatAudioDuration(book.audioSeconds)
                    : null;
                const subtitle = [authorsStr, durStr].filter(Boolean).join(' • ');
                return {
                  id: book.id,
                  mediaType: 'audiobook',
                  title: book.title,
                  subtitle: subtitle || undefined,
                  posterPath: book.coverUrl,
                  releaseYear: book.releaseYear ? String(book.releaseYear) : undefined,
                  voteAverage:
                    typeof book.rating === 'number' && book.rating > 0
                      ? Math.min(10, Number((book.rating * 2).toFixed(1)))
                      : undefined,
                  genres: book.genres,
                  authors: book.authors,
                  totalAudioSeconds: book.audioSeconds,
                  seriesName: book.series?.seriesName,
                  seriesPosition: book.series?.position ?? null,
                  seriesBooksCount: book.series?.booksCount ?? null,
                  externalUrl: book.slug ? `https://hardcover.app/books/${book.slug}` : undefined,
                };
              });
              nextTotalPages = Math.max(1, Math.ceil((res.found || sourceList.length) / 25));
            }
          } else if (effectiveCategory === 'comic') {
            if (!metronApiToken) {
              setItems([]);
              return;
            }
            const parsedCode = extractIsbnOrUpc(cleanQuery);
            if (parsedCode) {
              const barcodeSeries = await MetronService.searchByIsbnOrUpc(
                parsedCode.code,
                parsedCode.kind,
                metronApiToken,
                controller.signal
              );
              mapped = barcodeSeries
                .filter(
                  (series) =>
                    !isMatureContentFiltered(
                      { title: series.series },
                      maturityFilterLevel
                    )
                )
                .map((series) => {
                  const volPart = series.volume && series.volume > 1 ? `Vol. ${series.volume}` : null;
                  const subtitle = [series.publisher?.name, volPart, series.series_type?.name]
                    .filter(Boolean)
                    .join(' • ');
                  return {
                    id: series.id,
                    mediaType: 'comic',
                    title: series.series,
                    subtitle: subtitle || undefined,
                    posterPath: series.coverUrl || null,
                    releaseYear: series.year_began ? String(series.year_began) : undefined,
                    publisher: series.publisher?.name,
                    totalIssues: series.issue_count ?? null,
                    comicVolume: series.volume ?? null,
                    comicCategory: detectSeriesCategory(series.series_type?.name),
                    externalUrl: `https://metron.cloud/series/${series.id}/`,
                  };
                });
              nextTotalPages = 1;
            } else {
              const [res, coverMap] = await Promise.all([
                MetronService.searchSeries(
                  cleanQuery,
                  metronApiToken,
                  pageToLoad,
                  controller.signal
                ),
                pageToLoad === 1
                  ? MetronService.searchIssueCovers(cleanQuery, metronApiToken, controller.signal)
                  : Promise.resolve({} as Record<number, string>),
              ]);
              mapped = res.results
                .filter(
                  (series) =>
                    !isMatureContentFiltered(
                      { title: series.series },
                      maturityFilterLevel
                    )
                )
                .map((series) => {
                  const volPart = series.volume && series.volume > 1 ? `Vol. ${series.volume}` : null;
                  const subtitle = [series.publisher?.name, volPart, series.series_type?.name]
                    .filter(Boolean)
                    .join(' • ');
                  return {
                    id: series.id,
                    mediaType: 'comic',
                    title: series.series,
                    subtitle: subtitle || undefined,
                    posterPath: coverMap[series.id] || null,
                    releaseYear: series.year_began ? String(series.year_began) : undefined,
                    publisher: series.publisher?.name,
                    totalIssues: series.issue_count ?? null,
                    comicVolume: series.volume ?? null,
                    comicCategory: detectSeriesCategory(series.series_type?.name),
                    externalUrl: `https://metron.cloud/series/${series.id}/`,
                  };
                });
              nextTotalPages = res.next ? pageToLoad + 1 : pageToLoad;
            }
          } else if (effectiveCategory === 'manga') {
            if (!mangaUpdatesEnabled) {
              setItems([]);
              return;
            }
            const muMaturity = getMangaUpdatesMaturityParams(maturityFilterLevel);
            const res = await MangaUpdatesService.searchSeries(cleanQuery, {
              page: pageToLoad,
              perPage: 25,
              excludeNovels: true,
              excludeGenres: muMaturity.excludeGenres,
              filterTypes: muMaturity.filterTypes,
              signal: controller.signal,
            });
            mapped = res.items
              .filter(
                (m) =>
                  !isMatureContentFiltered(
                    { title: m.title, genres: m.genres, mangaType: m.type },
                    maturityFilterLevel
                  )
              )
              .map((m) => {
                const subtitle = [m.type, m.genres.slice(0, 2).join(', ')].filter(Boolean).join(' • ');
                return {
                  id: m.id,
                  mediaType: 'manga',
                  title: m.title,
                  subtitle: subtitle || undefined,
                  posterPath: m.coverUrl,
                  releaseYear: m.year || undefined,
                  voteAverage: m.bayesianRating ?? undefined,
                  overview: m.description,
                  genres: m.genres,
                  totalChapters: m.latestChapter,
                  mangaType: m.type,
                  externalUrl: m.url,
                };
              });
            nextTotalPages = Math.max(1, Math.ceil(res.totalHits / res.perPage));
          }

          if (reqId !== requestIdRef.current) return;
          setItems((prev) => (isAppend ? [...prev, ...mapped] : mapped));
          setPage(pageToLoad);
          setTotalPages(nextTotalPages);
        } catch (e: unknown) {
          if (reqId !== requestIdRef.current) return;
          const err = e as Error;
          if (err?.name === 'AbortError' || err?.message === 'Aborted') return;
          setErrorMessage(err.message || 'Failed to search catalog.');
        } finally {
          if (reqId === requestIdRef.current) {
            setIsLoading(false);
            setIsRefreshing(false);
            setIsFetchingNextPage(false);
          }
        }
        return;
      }

      if (!apiKey) {
        setItems([]);
        setIsLoading(false);
        setIsRefreshing(false);
        setIsFetchingNextPage(false);
        return;
      }

      if (isAppend) {
        setIsFetchingNextPage(true);
      } else {
        setIsLoading(true);
        setErrorMessage(null);
      }

      try {
        if (activeDiscoverFilter) {
          const results = await TMDBService.discoverByEntity(
            activeDiscoverFilter.type,
            activeDiscoverFilter.id,
            apiKey,
            pageToLoad,
            selectedRegion,
            multiFilter.mediaType
          );
          if (reqId !== requestIdRef.current) return;
          setItems((prev) => (isAppend ? [...prev, ...results] : results));
          setPage(pageToLoad);
          setTotalPages(pageToLoad + 1);
          return;
        }

        const includeAdult = maturityFilterLevel === 'show_all';

        // Combined Search + Filters mode
        if (searchQuery.trim() && activeFilterCount > 0) {
          const results = await TMDBService.searchWithFilters(
            searchQuery,
            multiFilter,
            apiKey,
            selectedRegion,
            mySubscribedProviders,
            includeAdult
          );
          if (reqId !== requestIdRef.current) return;
          setItems(results);
          setPage(1);
          setTotalPages(1);
          return;
        }

        // Pure text search mode
        if (searchQuery.trim()) {
          let results: TMDBMediaItem[] = [];
          if (multiFilter.mediaType === 'all') {
            results = await TMDBService.searchMulti(searchQuery, apiKey, 1, includeAdult);
          } else {
            results = await TMDBService.searchByType(
              searchQuery,
              multiFilter.mediaType,
              apiKey,
              1,
              includeAdult
            );
          }
          if (reqId !== requestIdRef.current) return;
          setItems(results);
          setPage(1);
          setTotalPages(1);
          return;
        }

        // Active Extended Filters mode (runs regardless of underlying feedTab)
        if (activeFilterCount > 0) {
          const res = await TMDBService.advancedDiscover(
            multiFilter,
            apiKey,
            pageToLoad,
            selectedRegion,
            mySubscribedProviders,
            { upcomingOnly: false, includeAdult }
          );
          if (reqId !== requestIdRef.current) return;
          setItems((prev) => (isAppend ? [...prev, ...res.results] : res.results));
          setPage(pageToLoad);
          setTotalPages(res.totalPages || 1);
          return;
        }

        // Default Trending Now Tab Mode
        if (feedTab === 'trending') {
          const trendingType = multiFilter.mediaType === 'all' ? 'all' : multiFilter.mediaType;
          const results = await TMDBService.getTrending(trendingType, apiKey, 'day');
          if (reqId !== requestIdRef.current) return;
          setItems(results);
          setPage(1);
          setTotalPages(1);
          return;
        }

        // Upcoming Drops Tab Mode (always sorted earliest upcoming first)
        const res = await TMDBService.advancedDiscover(
          { ...multiFilter, sortBy: 'primary_release_date.asc' },
          apiKey,
          pageToLoad,
          selectedRegion,
          mySubscribedProviders,
          { upcomingOnly: true, includeAdult }
        );
        if (reqId !== requestIdRef.current) return;
        setItems((prev) => (isAppend ? [...prev, ...res.results] : res.results));
        setPage(pageToLoad);
        setTotalPages(res.totalPages || 1);
      } catch (e: unknown) {
        if (reqId !== requestIdRef.current) return;
        const err = e as Error;
        setErrorMessage(err.message || 'Failed to load media.');
      } finally {
        if (reqId === requestIdRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
          setIsFetchingNextPage(false);
        }
      }
    },
    [
      effectiveCategory,
      isVideoCategory,
      apiKey,
      hardcoverApiToken,
      metronApiToken,
      mangaUpdatesEnabled,
      hasTmdb,
      hasHardcover,
      hasMetron,
      activeDiscoverFilter,
      activeFilterCount,
      selectedRegion,
      searchQuery,
      feedTab,
      multiFilter,
      mySubscribedProviders,
      maturityFilterLevel,
    ]
  );

  // Reload on category / query / filter / tab changes with debounce
  useEffect(() => {
    let isMounted = true;
    if (!effectiveCategory) {
      return;
    }

    if (searchQuery.trim()) {
      const timer = setTimeout(() => {
        if (isMounted) fetchMedia(1, false);
      }, 420);
      return () => {
        isMounted = false;
        clearTimeout(timer);
      };
    }

    const timer = setTimeout(() => {
      if (isMounted) fetchMedia(1, false);
    }, 20);

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [effectiveCategory, searchQuery, feedTab, multiFilter, activeDiscoverFilter, fetchMedia]);

  const handleRefresh = () => {
    const hasNonVideoFilter = Boolean(
      activeDiscoverFilter && (activeDiscoverFilter.provider || 'tmdb') !== 'tmdb'
    );
    if (!effectiveCategory || (!isVideoCategory && !searchQuery.trim() && !hasNonVideoFilter)) {
      setIsRefreshing(false);
      return;
    }
    setIsRefreshing(true);
    fetchMedia(1, false);
  };

  const handleLoadMore = () => {
    if (isLoading || isFetchingNextPage || page >= totalPages) {
      return;
    }
    if (!isVideoCategory) {
      const hasNonVideoFilter = Boolean(
        activeDiscoverFilter && (activeDiscoverFilter.provider || 'tmdb') !== 'tmdb'
      );
      if (!searchQuery.trim() && !hasNonVideoFilter) return;
      fetchMedia(page + 1, true);
      return;
    }
    if (
      searchQuery.trim() ||
      (!activeDiscoverFilter && activeFilterCount === 0 && feedTab === 'trending')
    ) {
      return;
    }
    fetchMedia(page + 1, true);
  };

  const handleCategoryChange = (cat: DiscoverCategory) => {
    triggerHaptic('selection');
    setSelectedCategory(cat);
    if (activeDiscoverFilter?.provider === 'all') {
      // Keep unified cross-provider person filter so tabs narrow their works
      return;
    }
    if (cat === 'all' || cat === 'movie' || cat === 'tv') {
      const tmdbFormat: 'all' | TmdbMediaType = cat === 'all' ? 'all' : cat;
      setMultiFilter((prev) => ({ ...prev, mediaType: tmdbFormat }));
      if (activeDiscoverFilter && (activeDiscoverFilter.provider || 'tmdb') !== 'tmdb') {
        setActiveDiscoverFilter(null);
      }
    } else if (activeDiscoverFilter) {
      const prov = activeDiscoverFilter.provider || 'tmdb';
      const matchesCat =
        (prov === 'hardcover' && (cat === 'book' || cat === 'audiobook')) ||
        (prov === 'metron' && cat === 'comic') ||
        (prov === 'mangaupdates' && cat === 'manga');
      if (!matchesCat) {
        setActiveDiscoverFilter(null);
      }
    }
  };

  const handleTimingChange = (releaseWindow: DiscoverReleaseWindow) => {
    triggerHaptic('selection');
    setMultiFilter((prev) => ({ ...prev, releaseWindow }));
  };

  const handleSelectQuickProvider = (providerId: number | 'all' | 'subscribed') => {
    triggerHaptic('selection');
    if (providerId === 'all') {
      setMultiFilter((prev) => ({
        ...prev,
        providerScope: 'none',
        selectedProviders: [],
        selectedProviderDetails: [],
      }));
    } else if (providerId === 'subscribed') {
      setMultiFilter((prev) => ({
        ...prev,
        providerScope: 'subscribed',
        selectedProviders: [],
        selectedProviderDetails: [],
      }));
    } else {
      setMultiFilter((prev) => {
        const exists = prev.selectedProviders.includes(providerId);
        const nextProviders = exists
          ? prev.selectedProviders.filter((id) => id !== providerId)
          : [...prev.selectedProviders, providerId];
        const prevDetails = prev.selectedProviderDetails || [];
        let nextDetails = prevDetails;
        if (exists) {
          nextDetails = prevDetails.filter((d) => d.id !== providerId);
        } else {
          const matched = displayedQuickProviders.find((p) => p.id === providerId);
          if (matched) {
            nextDetails = [
              ...prevDetails.filter((d) => d.id !== providerId),
              { id: matched.id, name: matched.name, logoPath: matched.logoPath },
            ];
          }
        }
        return {
          ...prev,
          providerScope: nextProviders.length > 0 ? 'region' : 'none',
          selectedProviders: nextProviders,
          selectedProviderDetails: nextDetails,
        };
      });
    }
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    Keyboard.dismiss();
  };

  const handleOpenTrackModal = (item: TMDBMediaItem | DiscoverMediaItem) => {
    setActiveItem(item);
    setModalVisible(true);
  };

  const handleOpenReminderModal = (item: TMDBMediaItem) => {
    setSelectedReminderItem(item);
    setReminderModalVisible(true);
  };

  const selectedReminderExistingRecord = selectedReminderItem
    ? getTrackedStatus(
        selectedReminderItem.id,
        selectedReminderItem.media_type || 'movie'
      )
    : undefined;

  const handleSaveReminder = (item: TMDBMediaItem, config: ItemReminderConfig) => {
    const mediaType: MediaType = item.media_type || 'movie';
    const existing = getTrackedStatus(item.id, mediaType);

    if (existing) {
      updateItemReminder(item.id, mediaType, config);
    } else {
      const title = item.title || item.name || 'Untitled';
      const releaseDate = item.release_date || item.first_air_date;
      const newRecord: TrackedItem = {
        id: item.id,
        mediaType,
        title,
        posterPath: item.poster_path,
        releaseYear: releaseDate ? releaseDate.substring(0, 4) : undefined,
        releaseDate,
        voteAverage: item.vote_average,
        overview: item.overview,
        status: 'plan_to_watch',
        userScore: 0,
        rewatchCount: 0,
        addedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        reminder: config,
      };
      saveItem(newRecord);
    }
    setReminderModalVisible(false);
    setSelectedReminderItem(null);
  };

  const handleRemoveReminder = (item: TMDBMediaItem) => {
    const mediaType: MediaType = item.media_type || 'movie';
    updateItemReminder(item.id, mediaType, undefined);
    setReminderModalVisible(false);
    setSelectedReminderItem(null);
  };

  const activeExistingRecord = activeItem
    ? getTrackedStatus(
        activeItem.id,
        'status' in activeItem
          ? (activeItem as TrackedItem).mediaType
          : 'mediaType' in activeItem
          ? (activeItem as DiscoverMediaItem).mediaType
          : ((activeItem as TMDBMediaItem).media_type || 'movie')
      )
    : undefined;

  const searchPlaceholder = useMemo(() => {
    switch (effectiveCategory) {
      case 'all':
        return 'Search across all sources...';
      case 'book':
        return 'Search books, authors, or ISBN...';
      case 'audiobook':
        return 'Search audiobooks, authors, or ISBN...';
      case 'comic':
        return 'Search comic series or ISBN / UPC...';
      case 'manga':
        return 'Search manga, manhwa, manhua...';
      default:
        return 'Search anime, movies, series...';
    }
  }, [effectiveCategory]);

  const emptyNonVideoPrompt = useMemo(() => {
    switch (effectiveCategory) {
      case 'all':
        return {
          icon: 'sparkles-outline' as keyof typeof Ionicons.glyphMap,
          title: 'Search All Sources',
          sub: 'Type a title, creator, or ISBN above to search across your configured sources.',
        };
      case 'book':
        return {
          icon: MEDIA_TYPE_META.book.iconName,
          title: 'Search Books on Hardcover',
          sub: 'Type a book title or author name above to search.',
        };
      case 'audiobook':
        return {
          icon: MEDIA_TYPE_META.audiobook.iconName,
          title: 'Search Audiobooks on Hardcover',
          sub: 'Type a title or author above to search audiobook editions.',
        };
      case 'comic':
        return {
          icon: MEDIA_TYPE_META.comic.iconName,
          title: 'Search Comics on Metron',
          sub: 'Type a comic series name above to search Metron.',
        };
      case 'manga':
        return {
          icon: MEDIA_TYPE_META.manga.iconName,
          title: 'Search Manga on MangaUpdates',
          sub: 'Type a manga, manhwa, or manhua title above to search.',
        };
      default:
        return null;
    }
  }, [effectiveCategory]);

  const getReleaseWindowLabel = (w: string) => {
    switch (w) {
      case 'upcoming_30':
        return 'Next 30 Days';
      case 'upcoming_60':
        return 'Next 60 Days';
      case 'upcoming_90':
        return 'Next 90 Days';
      case 'digital_premieres':
        return 'Streaming Premieres';
      case 'in_theaters':
        return 'In Theaters';
      default:
        return 'All Releases';
    }
  };

  const getSortLabel = (s: MultiDiscoverFilter['sortBy']) => {
    switch (s) {
      case 'primary_release_date.asc':
        return 'Release Date (Earliest)';
      case 'primary_release_date.desc':
        return 'Release Date (Newest)';
      case 'vote_average.desc':
        return 'Highest Rated';
      default:
        return 'Most Popular';
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Search Header */}
      <View
        style={[
          styles.searchSection,
          { backgroundColor: colors.background, borderBottomColor: colors.cardBorder },
        ]}>
        {/* Search Row */}
        <View style={styles.topSearchRow}>
          <View
            style={[
              styles.searchBar,
              { backgroundColor: colors.card, borderColor: colors.cardBorder },
            ]}>
            <Ionicons name="search" size={18} color={colors.textSecondary} />
            <TextInput
              style={[styles.searchInput, { color: colors.text }]}
              placeholder={searchPlaceholder}
              placeholderTextColor={colors.textMuted}
              value={searchQuery}
              onChangeText={setSearchQuery}
              returnKeyType="search"
              autoCorrect={false}
            />
            {searchQuery.length > 0 && (
              <Pressable onPress={handleClearSearch} style={styles.clearBtn} hitSlop={8}>
                <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
              </Pressable>
            )}
            {(effectiveCategory === 'book' ||
              effectiveCategory === 'audiobook' ||
              effectiveCategory === 'comic' ||
              (effectiveCategory === 'all' && (hasHardcover || hasMetron))) && (
              <Pressable
                onPress={() => {
                  triggerHaptic('selection');
                  Keyboard.dismiss();
                  setScannerVisible(true);
                }}
                style={styles.clearBtn}
                hitSlop={8}
                accessibilityLabel="Scan ISBN or UPC barcode">
                <Ionicons name="barcode-outline" size={20} color={colors.primary} />
              </Pressable>
            )}
          </View>

          {isVideoCategory && (
            <>
              {/* Roulette Trigger Button */}
              <Pressable
                style={[
                  styles.rouletteTriggerBtn,
                  { backgroundColor: colors.card, borderColor: colors.cardBorder },
                ]}
                onPress={() => {
                  triggerHaptic('impact');
                  setRouletteVisible(true);
                }}
                accessibilityLabel="What should I watch next roulette">
                <Ionicons name="dice-outline" size={18} color={colors.primary} />
              </Pressable>

              {/* Filter Modal Trigger Button */}
              <Pressable
                style={[
                  styles.filterTriggerBtn,
                  { backgroundColor: colors.card, borderColor: colors.cardBorder },
                  activeFilterCount > 0 && {
                    backgroundColor: colors.primaryBg,
                    borderColor: colors.primary,
                  },
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  setFilterModalVisible(true);
                }}>
                <Ionicons
                  name={activeFilterCount > 0 ? 'filter' : 'filter-outline'}
                  size={18}
                  color={activeFilterCount > 0 ? colors.primary : colors.textSecondary}
                />
                {activeFilterCount > 0 && (
                  <View style={[styles.filterTriggerBadge, { backgroundColor: colors.primary }]}>
                    <Text style={styles.filterTriggerBadgeText}>{activeFilterCount}</Text>
                  </View>
                )}
              </Pressable>
            </>
          )}
        </View>

        {/* Discover Feed Tabs: Trending Now (left, default) vs Upcoming Drops (right) */}
        {isVideoCategory && !isSearchOrFilterActive && (
          <View style={styles.feedTabsRow}>
            <Pressable
              style={[
                styles.feedTabBtn,
                { borderColor: colors.cardBorder },
                feedTab === 'trending' && {
                  backgroundColor: colors.primary,
                  borderColor: colors.primary,
                },
              ]}
              onPress={() => {
                triggerHaptic('selection');
                setFeedTab('trending');
              }}>
              <Ionicons
                name="flame"
                size={14 * textScale}
                color={feedTab === 'trending' ? '#ffffff' : colors.textSecondary}
              />
              <Text
                style={[
                  styles.feedTabText,
                  { color: feedTab === 'trending' ? '#ffffff' : colors.textSecondary, fontSize: 12.5 * textScale },
                  feedTab === 'trending' && styles.feedTabTextActive,
                ]}>
                Trending Now
              </Text>
            </Pressable>

            <Pressable
              style={[
                styles.feedTabBtn,
                { borderColor: colors.cardBorder },
                feedTab === 'upcoming' && {
                  backgroundColor: colors.primary,
                  borderColor: colors.primary,
                },
              ]}
              onPress={() => {
                triggerHaptic('selection');
                setFeedTab('upcoming');
              }}>
              <Ionicons
                name="calendar"
                size={14 * textScale}
                color={feedTab === 'upcoming' ? '#ffffff' : colors.textSecondary}
              />
              <Text
                style={[
                  styles.feedTabText,
                  { color: feedTab === 'upcoming' ? '#ffffff' : colors.textSecondary, fontSize: 12.5 * textScale },
                  feedTab === 'upcoming' && styles.feedTabTextActive,
                ]}>
                Upcoming Drops
              </Text>
            </Pressable>
          </View>
        )}

        {/* Dynamic Category Selector (only shows configured/enabled providers) */}
        {availableCategories.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.formatScrollRow}>
            {availableCategories.map((cat) => {
              const isSelected = effectiveCategory === cat.id;
              return (
                <Pressable
                  key={cat.id}
                  style={[
                    styles.formatScrollPill,
                    { backgroundColor: colors.card, borderColor: colors.cardBorder },
                    isSelected && { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                  ]}
                  onPress={() => handleCategoryChange(cat.id)}>
                  <Ionicons
                    name={cat.icon}
                    size={13 * textScale}
                    color={isSelected ? colors.primary : colors.textSecondary}
                  />
                  <Text
                    style={[
                      styles.formatPillText,
                      { color: isSelected ? colors.primary : colors.textSecondary, fontSize: 12 * textScale },
                      isSelected && { fontWeight: '700' },
                    ]}>
                    {cat.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* Upcoming Drops Timing Sub-Bar (only in Upcoming feed when not searching/filtering) */}
        {isVideoCategory && !isSearchOrFilterActive && feedTab === 'upcoming' && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.timingScroll}>
            {TIMING_PRESETS.map((t) => {
              const isSelected = multiFilter.releaseWindow === t.id;
              return (
                <Pressable
                  key={t.id}
                  style={[
                    styles.timingPill,
                    { backgroundColor: colors.card, borderColor: colors.cardBorder },
                    isSelected && { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                  ]}
                  onPress={() => handleTimingChange(t.id)}>
                  <Ionicons
                    name={t.icon}
                    size={12 * textScale}
                    color={isSelected ? colors.primary : colors.textSecondary}
                  />
                  <Text
                    style={[
                      styles.timingPillText,
                      { color: isSelected ? colors.primary : colors.text, fontSize: 11.5 * textScale },
                      isSelected && { fontWeight: '700' },
                    ]}>
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* Streaming Providers Quick Bar */}
        {isVideoCategory && !isSearchOrFilterActive && feedTab === 'upcoming' && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.providersQuickScroll}>
            {/* All Providers option */}
            <Pressable
              style={[
                styles.quickProviderPill,
                { backgroundColor: colors.card, borderColor: colors.cardBorder },
                multiFilter.providerScope === 'none' && {
                  backgroundColor: colors.primaryBg,
                  borderColor: colors.primary,
                },
              ]}
              onPress={() => handleSelectQuickProvider('all')}>
              <Text
                style={[
                  styles.quickProviderText,
                  {
                    color: multiFilter.providerScope === 'none' ? colors.primary : colors.text,
                    fontSize: 11 * textScale,
                  },
                  multiFilter.providerScope === 'none' && { fontWeight: '700' },
                ]}>
                All Providers
              </Text>
            </Pressable>

            {/* My Subscriptions option */}
            {mySubscribedProviders.length > 0 && (
              <Pressable
                style={[
                  styles.quickProviderPill,
                  { backgroundColor: colors.card, borderColor: colors.cardBorder },
                  multiFilter.providerScope === 'subscribed' && {
                    backgroundColor: colors.primaryBg,
                    borderColor: colors.primary,
                  },
                ]}
                onPress={() => handleSelectQuickProvider('subscribed')}>
                <Ionicons
                  name="checkmark-circle"
                  size={12 * textScale}
                  color={multiFilter.providerScope === 'subscribed' ? colors.primary : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.quickProviderText,
                    {
                      color: multiFilter.providerScope === 'subscribed' ? colors.primary : colors.text,
                      fontSize: 11 * textScale,
                    },
                    multiFilter.providerScope === 'subscribed' && { fontWeight: '700' },
                  ]}>
                  My Subscriptions
                </Text>
              </Pressable>
            )}

            {/* Providers with logos (popular + custom selected from filter) */}
            {displayedQuickProviders.map((p) => {
              const isSelected =
                multiFilter.providerScope !== 'none' &&
                multiFilter.providerScope !== 'subscribed' &&
                multiFilter.selectedProviders.includes(p.id);
              const logoUrl = p.logoPath ? TMDBService.getImageUrl(p.logoPath, 'w92') : null;

              return (
                <Pressable
                  key={p.id}
                  style={[
                    styles.quickProviderPill,
                    { backgroundColor: colors.card, borderColor: colors.cardBorder },
                    isSelected && {
                      backgroundColor: colors.primaryBg,
                      borderColor: colors.primary,
                    },
                  ]}
                  onPress={() => handleSelectQuickProvider(p.id)}>
                  {logoUrl && (
                    <Image source={{ uri: logoUrl }} style={styles.quickProviderLogo} contentFit="cover" />
                  )}
                  <Text
                    style={[
                      styles.quickProviderText,
                      { color: isSelected ? colors.primary : colors.text, fontSize: 11 * textScale },
                      isSelected && { fontWeight: '700' },
                    ]}>
                    {p.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* Active Custom Filter Chips Bar */}
        {isVideoCategory && activeFilterCount > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.activeChipsScroll}>
            {/* Timing window chip (shown only when not default 'all') */}
            {multiFilter.releaseWindow !== 'all' && (
              <Pressable
                style={[styles.activeFilterChip, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                onPress={() => setMultiFilter((p) => ({ ...p, releaseWindow: 'all' }))}>
                <Ionicons name="calendar-outline" size={11} color={colors.primary} />
                <Text style={[styles.activeFilterChipText, { color: colors.primary, fontSize: 11 * textScale }]}>
                  {getReleaseWindowLabel(multiFilter.releaseWindow)}
                </Text>
                <Ionicons name="close" size={12} color={colors.primary} />
              </Pressable>
            )}

            {/* Provider chip */}
            {multiFilter.providerScope === 'subscribed' && (
              <Pressable
                style={[styles.activeFilterChip, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                onPress={() => setMultiFilter((p) => ({ ...p, providerScope: 'none' }))}>
                <Ionicons name="checkmark-circle" size={11} color={colors.primary} />
                <Text style={[styles.activeFilterChipText, { color: colors.primary, fontSize: 11 * textScale }]}>
                  My Subscriptions
                </Text>
                <Ionicons name="close" size={12} color={colors.primary} />
              </Pressable>
            )}

            {multiFilter.providerScope !== 'none' &&
              multiFilter.providerScope !== 'subscribed' &&
              multiFilter.selectedProviders.length > 0 && (
                <Pressable
                  style={[styles.activeFilterChip, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                  onPress={() =>
                    setMultiFilter((p) => ({
                      ...p,
                      providerScope: 'none',
                      selectedProviders: [],
                      selectedProviderDetails: [],
                    }))
                  }>
                  <Ionicons name="tv-outline" size={11} color={colors.primary} />
                  <Text style={[styles.activeFilterChipText, { color: colors.primary, fontSize: 11 * textScale }]}>
                    {multiFilter.selectedProviders.length === 1 && multiFilter.selectedProviderDetails?.[0]
                      ? multiFilter.selectedProviderDetails[0].name
                      : `${multiFilter.selectedProviders.length} Providers`}
                  </Text>
                  <Ionicons name="close" size={12} color={colors.primary} />
                </Pressable>
              )}

            {multiFilter.selectedGenres.length > 0 && (
              <Pressable
                style={[styles.activeFilterChip, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                onPress={() => setMultiFilter((p) => ({ ...p, selectedGenres: [] }))}>
                <Ionicons name="pricetag-outline" size={11} color={colors.primary} />
                <Text style={[styles.activeFilterChipText, { color: colors.primary, fontSize: 11 * textScale }]}>
                  {multiFilter.selectedGenres.length} Genres
                </Text>
                <Ionicons name="close" size={12} color={colors.primary} />
              </Pressable>
            )}

            {(multiFilter.selectedCountries || []).map((code) => (
              <Pressable
                key={code}
                style={[styles.activeFilterChip, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                onPress={() =>
                  setMultiFilter((p) => ({
                    ...p,
                    selectedCountries: (p.selectedCountries || []).filter((c) => c !== code),
                  }))
                }>
                <Image
                  source={{ uri: `https://flagcdn.com/w40/${code.toLowerCase()}.png` }}
                  style={{ width: 12, height: 12, borderRadius: 2 }}
                  contentFit="cover"
                />
                <Text style={[styles.activeFilterChipText, { color: colors.primary, fontSize: 11 * textScale }]}>
                  {getCountryName(code)}
                </Text>
                <Ionicons name="close" size={12} color={colors.primary} />
              </Pressable>
            ))}

            {multiFilter.minRating > 0 && (
              <Pressable
                style={[styles.activeFilterChip, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                onPress={() => setMultiFilter((p) => ({ ...p, minRating: 0 }))}>
                <Ionicons name="star" size={11} color="#fbbf24" />
                <Text style={[styles.activeFilterChipText, { color: colors.primary, fontSize: 11 * textScale }]}>
                  {multiFilter.minRating.toFixed(1)}+
                </Text>
                <Ionicons name="close" size={12} color={colors.primary} />
              </Pressable>
            )}

            {multiFilter.selectedCompanies.map((c) => (
              <Pressable
                key={c.id}
                style={[styles.activeFilterChip, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                onPress={() =>
                  setMultiFilter((p) => ({
                    ...p,
                    selectedCompanies: p.selectedCompanies.filter((item) => item.id !== c.id),
                  }))
                }>
                <Ionicons name="business-outline" size={11} color={colors.primary} />
                <Text style={[styles.activeFilterChipText, { color: colors.primary, fontSize: 11 * textScale }]}>
                  {c.name}
                </Text>
                <Ionicons name="close" size={12} color={colors.primary} />
              </Pressable>
            ))}

            {multiFilter.selectedPeople.map((peep) => (
              <Pressable
                key={peep.id}
                style={[styles.activeFilterChip, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                onPress={() =>
                  setMultiFilter((p) => ({
                    ...p,
                    selectedPeople: p.selectedPeople.filter((item) => item.id !== peep.id),
                  }))
                }>
                <Ionicons name="person-outline" size={11} color={colors.primary} />
                <Text style={[styles.activeFilterChipText, { color: colors.primary, fontSize: 11 * textScale }]}>
                  {peep.name}
                </Text>
                <Ionicons name="close" size={12} color={colors.primary} />
              </Pressable>
            ))}

            {multiFilter.sortBy !== DEFAULT_MULTI_DISCOVER_FILTER.sortBy && (
              <Pressable
                style={[styles.activeFilterChip, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                onPress={() =>
                  setMultiFilter((p) => ({
                    ...p,
                    sortBy: DEFAULT_MULTI_DISCOVER_FILTER.sortBy,
                  }))
                }>
                <Ionicons name="swap-vertical-outline" size={11} color={colors.primary} />
                <Text style={[styles.activeFilterChipText, { color: colors.primary, fontSize: 11 * textScale }]}>
                  {getSortLabel(multiFilter.sortBy)}
                </Text>
                <Ionicons name="close" size={12} color={colors.primary} />
              </Pressable>
            )}

            <Pressable
              style={[styles.resetAllChip, { borderColor: colors.cardBorder }]}
              onPress={() => setMultiFilter(DEFAULT_MULTI_DISCOVER_FILTER)}>
              <Text style={[styles.resetAllChipText, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                Clear All
              </Text>
            </Pressable>
          </ScrollView>
        )}

        {/* Entity Filter Banner from external sheets (All Providers) */}
        {activeDiscoverFilter &&
          (activeDiscoverFilter.provider === 'all' ||
            (isVideoCategory && (activeDiscoverFilter.provider || 'tmdb') === 'tmdb') ||
            (!isVideoCategory && (activeDiscoverFilter.provider || 'tmdb') !== 'tmdb')) && (
          <View style={styles.activeFilterBanner}>
            <View style={styles.activeFilterBadge}>
              {activeDiscoverFilter.type === 'country' ? (
                <Image
                  source={{ uri: `https://flagcdn.com/w40/${String(activeDiscoverFilter.code || activeDiscoverFilter.id).toLowerCase()}.png` }}
                  style={{ width: 15, height: 15, borderRadius: 2, marginRight: 6 }}
                  contentFit="cover"
                />
              ) : (
                <Ionicons
                  name={
                    activeDiscoverFilter.type === 'person'
                      ? 'person'
                      : activeDiscoverFilter.type === 'genre'
                      ? 'pricetag'
                      : activeDiscoverFilter.type === 'provider'
                      ? 'tv'
                      : activeDiscoverFilter.type === 'book_series'
                      ? 'layers'
                      : activeDiscoverFilter.type === 'character'
                      ? 'person-circle'
                      : activeDiscoverFilter.type === 'arc'
                      ? 'git-branch'
                      : 'business'
                  }
                  size={13 * textScale}
                  color="#38bdf8"
                />
              )}
              <Text style={[styles.activeFilterText, { fontSize: 12 * textScale }]}>
                {activeDiscoverFilter.type === 'country'
                  ? 'Origin:'
                  : activeDiscoverFilter.type === 'person'
                  ? isVideoCategory
                    ? 'Person:'
                    : 'Creator:'
                  : activeDiscoverFilter.type === 'genre'
                  ? 'Genre:'
                  : activeDiscoverFilter.type === 'provider'
                  ? 'Streaming on:'
                  : activeDiscoverFilter.type === 'book_series'
                  ? 'Series:'
                  : activeDiscoverFilter.type === 'character'
                  ? 'Character:'
                  : activeDiscoverFilter.type === 'arc'
                  ? 'Story Arc:'
                  : isVideoCategory
                  ? 'Studio:'
                  : 'Publisher:'}{' '}
                <Text style={styles.activeFilterName}>{activeDiscoverFilter.name}</Text>
              </Text></View>

            <Pressable style={styles.clearFilterBtn} onPress={() => setActiveDiscoverFilter(null)}>
              <Ionicons name="close-circle" size={16} color="#94a3b8" />
              <Text style={styles.clearFilterBtnText}>Clear</Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* No Provider Configured Notice */}
      {!hasAnyConfiguredProvider && !isLoadingStorage && (
        <View style={styles.noApiKeyCard}>
          <Ionicons name="key-outline" size={28} color="#38bdf8" />
          <View style={styles.noApiKeyContent}>
            <Text style={styles.noApiKeyTitle}>No Data Sources Enabled</Text>
            <Text style={styles.noApiKeySub}>
              Add an API key (TMDB, Hardcover, Metron) or enable MangaUpdates in Settings to search and discover media.
            </Text>
          </View>
          <Pressable style={styles.settingsNavBtn} onPress={() => router.push('/settings')}>
            <Text style={styles.settingsNavBtnText}>Setup</Text>
            <Ionicons name="chevron-forward" size={14} color="#ffffff" />
          </Pressable>
        </View>
      )}

      {/* Media Results List */}
      {isLoading && !isRefreshing ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            {searchQuery.trim()
              ? 'Searching titles...'
              : activeFilterCount > 0 || activeDiscoverFilter
              ? 'Applying filters...'
              : feedTab === 'trending'
              ? 'Fetching trending media...'
              : 'Finding upcoming releases...'}
          </Text>
        </View>
      ) : errorMessage ? (
        <View style={styles.centerContainer}>
          <Ionicons name="alert-circle-outline" size={40} color="#ef4444" />
          <Text style={[styles.errorTitle, { color: colors.text }]}>Unable to load titles</Text>
          <Text style={[styles.errorText, { color: colors.textSecondary }]}>{errorMessage}</Text>
          <Pressable
            style={[styles.retryBtn, { backgroundColor: colors.primary }]}
            onPress={handleRefresh}>
            <Text style={styles.retryBtnText}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          key={`discover-grid-${numColumns}`}
          data={items}
          numColumns={numColumns}
          columnWrapperStyle={numColumns > 1 ? styles.columnWrapper : undefined}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          keyExtractor={(item) =>
            `${'mediaType' in item ? item.mediaType : (item.media_type || 'm')}-${item.id}`
          }
          renderItem={({ item }) => {
            const mediaType: MediaType =
              'mediaType' in item ? item.mediaType : (item.media_type || 'movie');
            const trackedRecord = getTrackedStatus(item.id, mediaType);
            return (
              <MediaCard
                item={item}
                trackedRecord={trackedRecord}
                onPress={() => handleOpenTrackModal(item)}
                onQuickTrack={() => handleOpenTrackModal(item)}
                onSetReminder={
                  isTmdbMediaType(mediaType)
                    ? () => handleOpenReminderModal(item as TMDBMediaItem)
                    : undefined
                }
                style={numColumns > 1 ? styles.gridCard : undefined}
              />
            );
          }}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.5}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
          ListHeaderComponent={
            effectiveCategory !== null && items.length > 0 ? (
              <View style={styles.listHeader}>
                <Text style={[styles.listHeaderTitle, { color: colors.text, fontSize: 13 * headerScale }]}>
                  {activeDiscoverFilter
                    ? `${activeDiscoverFilter.type === 'book_series' ? 'Series' : 'Filtered by'}: ${activeDiscoverFilter.name} (${items.length})`
                    : searchQuery.trim() && isVideoCategory && activeFilterCount > 0
                    ? `Filtered results for "${searchQuery.trim()}" (${items.length})`
                    : searchQuery.trim()
                    ? `Results for "${searchQuery.trim()}" (${items.length})`
                    : isVideoCategory && activeFilterCount > 0
                    ? `Filtered Results (${items.length})`
                    : feedTab === 'trending'
                    ? `Trending Today (${items.length})`
                    : multiFilter.releaseWindow === 'all'
                    ? `Upcoming Releases (${items.length})`
                    : `Upcoming Releases: ${getReleaseWindowLabel(multiFilter.releaseWindow)} (${items.length})`}
                </Text>
              </View>
            ) : null
          }
          ListFooterComponent={
            isFetchingNextPage ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={[styles.footerLoaderText, { color: colors.textMuted, fontSize: 12 * textScale }]}>
                  Loading more titles...
                </Text>
              </View>
            ) : null
          }
          ListEmptyComponent={
            hasAnyConfiguredProvider ? (
              !isVideoCategory && !searchQuery.trim() && !activeDiscoverFilter && emptyNonVideoPrompt ? (
                <View style={styles.emptyContainer}>
                  <Ionicons name={emptyNonVideoPrompt.icon} size={48} color={colors.textMuted} />
                  <Text style={[styles.emptyTitle, { color: colors.text }]}>{emptyNonVideoPrompt.title}</Text>
                  <Text style={[styles.emptySub, { color: colors.textSecondary }]}>{emptyNonVideoPrompt.sub}</Text>
                </View>
              ) : (
                <View style={styles.emptyContainer}>
                  <Ionicons name="search-outline" size={48} color={colors.textMuted} />
                  <Text style={[styles.emptyTitle, { color: colors.text }]}>No titles found</Text>
                  <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
                    {searchQuery.trim() || activeDiscoverFilter || (isVideoCategory && hasActiveCustomFilters)
                      ? 'Try clearing or adjusting your search query or filters'
                      : 'Pull down to refresh'}
                  </Text>
                  {(searchQuery.trim().length > 0 || activeDiscoverFilter !== null || (isVideoCategory && hasActiveCustomFilters)) && (
                    <Pressable
                      style={[styles.emptyResetBtn, { backgroundColor: colors.primary }]}
                      onPress={() => {
                        setMultiFilter(DEFAULT_MULTI_DISCOVER_FILTER);
                        setSearchQuery('');
                        setActiveDiscoverFilter(null);
                      }}>
                      <Text style={styles.emptyResetBtnText}>Reset Filters</Text>
                    </Pressable>
                  )}
                </View>
              )
            ) : null
          }
        />
      )}

      {/* Multi-Attribute Discover Filter Modal */}
      <DiscoverFilterModal
        visible={filterModalVisible}
        filter={multiFilter}
        onClose={() => setFilterModalVisible(false)}
        onApply={(updated) => {
          setActiveDiscoverFilter(null);
          setMultiFilter(updated);
        }}
        onReset={() => {
          setActiveDiscoverFilter(null);
          setMultiFilter(DEFAULT_MULTI_DISCOVER_FILTER);
        }}
      />

      {/* Quick Release Reminder Modal */}
      {reminderModalVisible && selectedReminderItem && (
        <ReleaseReminderModal
          visible={reminderModalVisible}
          item={selectedReminderItem}
          existingRecord={selectedReminderExistingRecord}
          targetDate={selectedReminderItem.release_date || selectedReminderItem.first_air_date}
          onClose={() => {
            setReminderModalVisible(false);
            setSelectedReminderItem(null);
          }}
          onSaveReminder={(config) => handleSaveReminder(selectedReminderItem, config)}
          onRemoveReminder={() => handleRemoveReminder(selectedReminderItem)}
        />
      )}

      {/* Track / Edit Modal */}
      <TrackModal
        visible={modalVisible}
        item={activeItem}
        existingRecord={activeExistingRecord}
        onClose={() => {
          setModalVisible(false);
          setActiveItem(null);
        }}
        onSave={(record) => {
          saveItem(record);
        }}
        onRemove={(id, mediaType) => {
          removeItem(id, mediaType);
        }}
      />

      {/* Binge Roulette Modal */}
      <BingeRouletteModal
        visible={rouletteVisible}
        onClose={() => setRouletteVisible(false)}
        onSelectItem={(item) => {
          setActiveItem(item);
          setModalVisible(true);
        }}
        initialFormat={multiFilter.mediaType}
      />

      {/* ISBN / UPC Barcode Scanner Modal */}
      <BarcodeScannerModal
        visible={scannerVisible}
        onClose={() => setScannerVisible(false)}
        onScanned={(code) => {
          setScannerVisible(false);
          setActiveDiscoverFilter(null);
          setSearchQuery(code);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  searchSection: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  topSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    fontSize: 14,
    height: '100%',
  },
  clearBtn: {
    padding: 4,
  },
  rouletteTriggerBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterTriggerBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterTriggerBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterTriggerBadgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800',
  },
  feedTabsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  feedTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  feedTabText: {
    fontWeight: '600',
  },
  feedTabTextActive: {
    fontWeight: '800',
  },
  formatScrollRow: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 1,
  },
  formatScrollPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  formatPillText: {
    fontWeight: '600',
  },
  timingScroll: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 2,
  },
  timingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  timingPillText: {
    fontWeight: '600',
  },
  providersQuickScroll: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 2,
  },
  quickProviderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  quickProviderLogo: {
    width: 16,
    height: 16,
    borderRadius: 3,
  },
  quickProviderText: {
    fontWeight: '600',
  },
  activeChipsScroll: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 2,
  },
  activeFilterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
  },
  activeFilterChipText: {
    fontWeight: '700',
  },
  resetAllChip: {
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
  },
  resetAllChipText: {
    fontWeight: '700',
  },
  activeFilterBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(56, 189, 248, 0.08)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.25)',
  },
  activeFilterBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  activeFilterText: {
    color: '#94a3b8',
    fontWeight: '500',
  },
  activeFilterName: {
    color: '#38bdf8',
    fontWeight: '700',
  },
  clearFilterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingLeft: 8,
  },
  clearFilterBtnText: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600',
  },
  listContent: {
    padding: 12,
    paddingBottom: 24,
  },
  listHeader: {
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  listHeaderTitle: {
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  columnWrapper: {
    gap: 12,
    justifyContent: 'space-between',
  },
  gridCard: {
    flex: 1,
  },
  footerLoader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 18,
  },
  footerLoaderText: {
    fontWeight: '600',
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 10,
  },
  loadingText: {
    fontSize: 14,
    fontWeight: '500',
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  errorText: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  retryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    marginTop: 6,
  },
  retryBtnText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 13,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 48,
    paddingHorizontal: 24,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  emptyResetBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 8,
    marginTop: 8,
  },
  emptyResetBtnText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 13,
  },
  noApiKeyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    margin: 16,
    padding: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(56, 189, 248, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.25)',
    gap: 12,
  },
  noApiKeyContent: {
    flex: 1,
  },
  noApiKeyTitle: {
    color: '#38bdf8',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  noApiKeySub: {
    color: '#94a3b8',
    fontSize: 12,
    lineHeight: 16,
  },
  settingsNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#38bdf8',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  settingsNavBtnText: {
    color: '#0d0f15',
    fontSize: 12,
    fontWeight: '700',
  },
});
