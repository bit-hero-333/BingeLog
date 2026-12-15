import React, { useState, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  Pressable,
  RefreshControl,
  useWindowDimensions,
  ScrollView,
  Modal,
  BackHandler,
  Keyboard,
  LayoutAnimation,
  Platform,
  UIManager,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { useMedia } from '@/context/MediaContext';
import { useAppTheme } from '@/context/ThemeContext';
import { TrackedItem, MediaType } from '@/types/media';
import { TMDBService } from '@/services/tmdb';
import { HardcoverService } from '@/services/hardcover';
import { MetronService, detectSeriesCategory } from '@/services/metron';
import { MangaUpdatesService } from '@/services/mangaUpdates';
import { MediaCard } from '@/components/MediaCard';
import { MediaPosterGridCard } from '@/components/MediaPosterGridCard';
import { ReleaseCalendarModal } from '@/components/ReleaseCalendarModal';
import { StatsHeader } from '@/components/StatsHeader';
import { StatusFilterChips, FilterStatus } from '@/components/StatusFilterChips';
import { TrackModal } from '@/components/TrackModal';
import { BingeRouletteModal } from '@/components/BingeRouletteModal';
import { getCountdownInfo } from '@/utils/date';
import { getTextScale, getHeaderScale, getButtonScale } from '@/utils/sizing';
import { ALL_MEDIA_TYPES, isTmdbMediaType, MEDIA_TYPE_META } from '@/utils/mediaHelpers';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

type MediaTypeFilter = 'all' | MediaType;

type SortOption =
  | 'updated'
  | 'added'
  | 'title_asc'
  | 'title_desc'
  | 'score_desc'
  | 'score_asc'
  | 'release_desc'
  | 'release_asc'
  | 'upcoming';

interface SortOptionConfig {
  id: SortOption;
  label: string;
  shortLabel: string;
  icon: keyof typeof Ionicons.glyphMap;
}

const SORT_OPTIONS: SortOptionConfig[] = [
  { id: 'updated', label: 'Recently Updated', shortLabel: 'Recent', icon: 'time-outline' },
  { id: 'added', label: 'Date Added (Newest)', shortLabel: 'Added', icon: 'calendar-outline' },
  { id: 'title_asc', label: 'Title (A → Z)', shortLabel: 'A → Z', icon: 'text-outline' },
  { id: 'title_desc', label: 'Title (Z → A)', shortLabel: 'Z → A', icon: 'text-outline' },
  { id: 'score_desc', label: 'User Score (Highest)', shortLabel: 'Score ↓', icon: 'star' },
  { id: 'score_asc', label: 'User Score (Lowest)', shortLabel: 'Score ↑', icon: 'star-outline' },
  { id: 'release_desc', label: 'Release Year (Newest)', shortLabel: 'Year ↓', icon: 'film-outline' },
  { id: 'release_asc', label: 'Release Year (Oldest)', shortLabel: 'Year ↑', icon: 'film-outline' },
  { id: 'upcoming', label: 'Upcoming Release (Earliest)', shortLabel: 'Upcoming', icon: 'calendar-outline' },
];

export default function MyListScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();

  const {
    trackedItems,
    saveItems,
    saveItem,
    removeItem,
    apiKey,
    hardcoverApiToken,
    metronApiToken,
    mangaUpdatesEnabled,
    configuredMediaTypes,
    hasAnyConfiguredProvider,
    triggerHaptic,
    selectedRegion,
    selectedTimezone,
    sizingConfig,
    myListViewMode,
    setMyListViewMode,
  } = useMedia();
  const { colors } = useAppTheme();

  const textScale = getTextScale(sizingConfig?.textSize);
  const headerScale = getHeaderScale(sizingConfig?.headerSize);
  const buttonScale = getButtonScale(sizingConfig?.buttonSize);

  const effectiveNumColumns = useMemo(() => {
    if (myListViewMode === 'grid') {
      const gridSize = sizingConfig?.posterGridSize ?? sizingConfig?.posterSize ?? 'medium';
      if (gridSize === 'small') {
        if (width >= 1100) return 6;
        if (width >= 700) return 5;
        return 4;
      }
      if (gridSize === 'xlarge') {
        if (width >= 1100) return 3;
        if (width >= 700) return 3;
        return 2;
      }
      if (gridSize === 'large') {
        if (width >= 1100) return 4;
        if (width >= 700) return 3;
        return 2;
      }
      if (width >= 1100) return 5;
      if (width >= 700) return 4;
      return 3;
    }
    return width >= 1100 ? 3 : width >= 700 ? 2 : 1;
  }, [myListViewMode, sizingConfig?.posterGridSize, sizingConfig?.posterSize, width]);

  const gridCardWidth = useMemo(() => {
    const gridHorizontalPadding = 24;
    const gridGap = 10;
    return Math.floor(
      (width - gridHorizontalPadding - gridGap * (effectiveNumColumns - 1)) / effectiveNumColumns
    );
  }, [width, effectiveNumColumns]);

  const [mediaTypeFilter, setMediaTypeFilter] = useState<MediaTypeFilter>('all');
  const [isMediaTypeDropdownOpen, setIsMediaTypeDropdownOpen] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState<FilterStatus>('all');
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('updated');
  const [sortModalVisible, setSortModalVisible] = useState(false);

  // Pull-to-refresh metadata sync state
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshBanner, setRefreshBanner] = useState<string | null>(null);

  // Modal state
  const [activeItem, setActiveItem] = useState<TrackedItem | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [rouletteVisible, setRouletteVisible] = useState(false);
  const [calendarVisible, setCalendarVisible] = useState(false);

  // Back gesture handler: dismisses local modals and search before tab navigation
  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        if (calendarVisible) {
          setCalendarVisible(false);
          return true;
        }
        if (sortModalVisible) {
          setSortModalVisible(false);
          return true;
        }
        if (isMediaTypeDropdownOpen) {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setIsMediaTypeDropdownOpen(false);
          return true;
        }
        if (filterQuery.trim().length > 0) {
          setFilterQuery('');
          Keyboard.dismiss();
          return true;
        }
        return false;
      };

      const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
      return () => subscription.remove();
    }, [calendarVisible, sortModalVisible, isMediaTypeDropdownOpen, filterQuery])
  );

  // Per-media-type counts across library
  const typeCounts = useMemo<Record<MediaType, number>>(() => {
    const counts: Record<MediaType, number> = {
      movie: 0,
      tv: 0,
      book: 0,
      audiobook: 0,
      comic: 0,
      manga: 0,
    };
    trackedItems.forEach((i) => {
      if (counts[i.mediaType] !== undefined) {
        counts[i.mediaType]++;
      }
    });
    return counts;
  }, [trackedItems]);

  // Show configured providers plus any type that already has tracked library items
  const availableMediaTypeOptions = useMemo(() => {
    const opts: {
      id: MediaTypeFilter;
      label: string;
      count: number;
      icon: keyof typeof Ionicons.glyphMap;
    }[] = [
      {
        id: 'all',
        label: 'All Titles',
        count: trackedItems.length,
        icon: 'layers-outline',
      },
    ];
    for (const type of ALL_MEDIA_TYPES) {
      if (configuredMediaTypes.includes(type) || typeCounts[type] > 0) {
        const meta = MEDIA_TYPE_META[type];
        opts.push({
          id: type,
          label: meta.pluralLabel,
          count: typeCounts[type],
          icon: meta.iconName,
        });
      }
    }
    return opts;
  }, [trackedItems.length, configuredMediaTypes, typeCounts]);

  const effectiveMediaTypeFilter = useMemo<MediaTypeFilter>(() => {
    if (mediaTypeFilter === 'all') return 'all';
    const valid = availableMediaTypeOptions.some((o) => o.id === mediaTypeFilter);
    return valid ? mediaTypeFilter : 'all';
  }, [mediaTypeFilter, availableMediaTypeOptions]);

  const hasNonVideoInScope = useMemo(() => {
    if (effectiveMediaTypeFilter === 'all') {
      return (
        trackedItems.some((i) => !isTmdbMediaType(i.mediaType)) ||
        configuredMediaTypes.some((t) => !isTmdbMediaType(t))
      );
    }
    return !isTmdbMediaType(effectiveMediaTypeFilter);
  }, [effectiveMediaTypeFilter, trackedItems, configuredMediaTypes]);

  // Live upcoming releases count across watchlist
  const upcomingCount = useMemo(() => {
    return trackedItems.filter((i) => {
      const dateStr =
        i.mediaType === 'movie'
          ? i.regionalReleaseDate || i.releaseDate
          : i.nextAirDate || i.nextEpisode?.airDate;
      if (!dateStr) return false;
      return getCountdownInfo(dateStr, selectedTimezone).isUpcoming;
    }).length;
  }, [trackedItems, selectedTimezone]);

  // Status counts & stats dynamically scoped to effectiveMediaTypeFilter
  const { statusCounts, scopedStats } = useMemo(() => {
    const baseItems =
      effectiveMediaTypeFilter === 'all'
        ? trackedItems
        : trackedItems.filter((i) => i.mediaType === effectiveMediaTypeFilter);

    const counts: Record<FilterStatus, number> = {
      all: baseItems.length,
      watching: 0,
      plan_to_watch: 0,
      completed: 0,
      on_hold: 0,
      dropped: 0,
    };

    let scoredSum = 0;
    let scoredCount = 0;

    baseItems.forEach((i) => {
      if (counts[i.status] !== undefined) {
        counts[i.status]++;
      }
      if (i.status === 'completed' && i.isAlsoPlanned) {
        counts.plan_to_watch++;
      }
      if (i.userScore > 0) {
        scoredSum += i.userScore;
        scoredCount++;
      }
    });

    const meanScore =
      scoredCount > 0 ? Math.round((scoredSum / scoredCount) * 10) / 10 : 0;

    return {
      statusCounts: counts,
      scopedStats: {
        total: baseItems.length,
        watching: counts.watching,
        planToWatch: counts.plan_to_watch,
        completed: counts.completed,
        onHold: counts.on_hold,
        dropped: counts.dropped,
        meanScore,
      },
    };
  }, [trackedItems, effectiveMediaTypeFilter]);

  // Unique genres in current library / media type selection
  const availableGenres = useMemo(() => {
    const baseItems =
      effectiveMediaTypeFilter === 'all'
        ? trackedItems
        : trackedItems.filter((i) => i.mediaType === effectiveMediaTypeFilter);

    const genreMap = new Map<string, number>();
    baseItems.forEach((item) => {
      item.genres?.forEach((g) => {
        genreMap.set(g, (genreMap.get(g) || 0) + 1);
      });
    });

    return Array.from(genreMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  }, [trackedItems, effectiveMediaTypeFilter]);

  // Filtered & sorted items
  const displayedItems = useMemo(() => {
    let result = [...trackedItems];

    // Filter by Media Type
    if (effectiveMediaTypeFilter !== 'all') {
      result = result.filter((i) => i.mediaType === effectiveMediaTypeFilter);
    }

    // Filter by status
    if (selectedStatus !== 'all') {
      if (selectedStatus === 'plan_to_watch') {
        result = result.filter(
          (i) => i.status === 'plan_to_watch' || (i.status === 'completed' && Boolean(i.isAlsoPlanned))
        );
      } else {
        result = result.filter((i) => i.status === selectedStatus);
      }
    }

    // Filter by genre
    if (selectedGenre) {
      result = result.filter((i) => i.genres?.includes(selectedGenre));
    }

    // Filter by query across title, authors, narrators, publisher, and series name
    if (filterQuery.trim()) {
      const q = filterQuery.toLowerCase();
      result = result.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          Boolean(i.authors?.some((a) => a.toLowerCase().includes(q))) ||
          Boolean(i.narrators?.some((n) => n.toLowerCase().includes(q))) ||
          Boolean(i.publisher?.toLowerCase().includes(q)) ||
          Boolean(i.seriesName?.toLowerCase().includes(q))
      );
    }

    // Sort
    result.sort((a, b) => {
      switch (sortBy) {
        case 'upcoming': {
          const getDateMs = (i: TrackedItem) => {
            const d =
              i.mediaType === 'movie'
                ? i.regionalReleaseDate || i.releaseDate
                : i.nextAirDate || i.nextEpisode?.airDate;
            if (!d) return 9999999999999;
            const t = new Date(d).getTime();
            return isNaN(t) ? 9999999999999 : t;
          };
          return getDateMs(a) - getDateMs(b);
        }
        case 'title_asc':
          return a.title.localeCompare(b.title);
        case 'title_desc':
          return b.title.localeCompare(a.title);
        case 'score_desc':
          return (b.userScore || 0) - (a.userScore || 0);
        case 'score_asc':
          return (a.userScore || 0) - (b.userScore || 0);
        case 'release_desc': {
          const yearA = parseInt(a.releaseYear || '0', 10);
          const yearB = parseInt(b.releaseYear || '0', 10);
          return yearB - yearA;
        }
        case 'release_asc': {
          const yearA = parseInt(a.releaseYear || '9999', 10);
          const yearB = parseInt(b.releaseYear || '9999', 10);
          return yearA - yearB;
        }
        case 'added':
          return new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime();
        case 'updated':
        default:
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      }
    });

    return result;
  }, [trackedItems, effectiveMediaTypeFilter, selectedStatus, selectedGenre, filterQuery, sortBy]);

  const handleRefresh = async () => {
    if (!hasAnyConfiguredProvider) {
      setRefreshBanner('Configure a data source in Settings to sync');
      setTimeout(() => setRefreshBanner(null), 3500);
      return;
    }

    setIsRefreshing(true);
    setRefreshBanner(null);

    try {
      const activeTitles = trackedItems.filter((i) => {
        const isActiveStatus =
          i.status === 'watching' ||
          i.status === 'plan_to_watch' ||
          (i.status === 'completed' && Boolean(i.isAlsoPlanned));
        if (!isActiveStatus) return false;
        if (isTmdbMediaType(i.mediaType)) return Boolean(apiKey);
        if (i.mediaType === 'book' || i.mediaType === 'audiobook') return Boolean(hardcoverApiToken);
        if (i.mediaType === 'comic') return Boolean(metronApiToken);
        if (i.mediaType === 'manga') return Boolean(mangaUpdatesEnabled);
        return false;
      });

      if (activeTitles.length === 0) {
        setRefreshBanner('No active titles to sync');
        setTimeout(() => setRefreshBanner(null), 2500);
        return;
      }

      const updatedItems: TrackedItem[] = [];
      for (const item of activeTitles) {
        try {
          if (isTmdbMediaType(item.mediaType) && apiKey) {
            const details = await TMDBService.getMediaDetails(
              item.id,
              item.mediaType,
              apiKey,
              selectedRegion
            );
            updatedItems.push({
              ...item,
              totalEpisodes: details.numberOfEpisodes ?? item.totalEpisodes,
              totalSeasons: details.numberOfSeasons ?? item.totalSeasons,
              totalProgress:
                item.mediaType === 'tv' && details.numberOfEpisodes
                  ? details.numberOfEpisodes
                  : item.totalProgress,
              seasons:
                details.seasons && details.seasons.length > 0 ? details.seasons : item.seasons,
              tagline: details.tagline || item.tagline,
              releaseDate: details.releaseDate || item.releaseDate,
              regionalReleaseDate: details.regionalReleaseDate || item.regionalReleaseDate,
              regionalReleaseType: details.regionalReleaseType || item.regionalReleaseType,
              nextAirDate: details.nextAirDate || item.nextAirDate,
              nextEpisode: details.nextEpisode || item.nextEpisode,
              originCountry: details.originCountry || item.originCountry,
              originCountries: details.originCountries || item.originCountries,
              lastSyncedAt: new Date().toISOString(),
            });
          } else if (
            (item.mediaType === 'book' || item.mediaType === 'audiobook') &&
            hardcoverApiToken
          ) {
            const details = await HardcoverService.getBookDetails(item.id, hardcoverApiToken);
            if (details) {
              const firstAudio =
                (item.editionId
                  ? details.audiobookEditions.find((e) => e.id === item.editionId)
                  : undefined) || details.audiobookEditions[0];
              updatedItems.push({
                ...item,
                posterPath: item.posterPath || details.coverUrl || null,
                overview: item.overview || details.description || undefined,
                authors: details.authors.length > 0 ? details.authors : item.authors,
                genres: details.genres.length > 0 ? details.genres : item.genres,
                seriesName: details.series?.seriesName || item.seriesName,
                seriesPosition: details.series?.position ?? item.seriesPosition,
                seriesBooksCount: details.series?.booksCount ?? item.seriesBooksCount,
                totalPages:
                  item.mediaType === 'book' ? item.totalPages ?? details.pages : item.totalPages,
                totalAudioSeconds:
                  item.mediaType === 'audiobook'
                    ? item.totalAudioSeconds ?? firstAudio?.audioSeconds ?? details.audioSeconds
                    : item.totalAudioSeconds,
                narrators:
                  item.mediaType === 'audiobook' && (!item.narrators || item.narrators.length === 0)
                    ? firstAudio?.narrators || item.narrators
                    : item.narrators,
                externalUrl:
                  item.externalUrl ||
                  (details.slug ? `https://hardcover.app/books/${details.slug}` : undefined),
                lastSyncedAt: new Date().toISOString(),
              });
            }
          } else if (item.mediaType === 'comic' && metronApiToken) {
            const [seriesRes, issuesRes] = await Promise.all([
              MetronService.getSeriesDetails(item.id, metronApiToken, undefined, 'background'),
              !item.posterPath
                ? MetronService.getSeriesIssueList(
                    item.id,
                    metronApiToken,
                    1,
                    false,
                    undefined,
                    'background'
                  )
                : Promise.resolve(null),
            ]);
            const firstCover = issuesRes?.results?.find((iss) => Boolean(iss.image))?.image;
            if (seriesRes || firstCover) {
              updatedItems.push({
                ...item,
                posterPath: item.posterPath || firstCover || null,
                overview: seriesRes?.desc || item.overview,
                publisher: seriesRes?.publisher?.name || item.publisher,
                totalIssues:
                  typeof seriesRes?.issue_count === 'number'
                    ? seriesRes.issue_count
                    : item.totalIssues,
                comicCategory: seriesRes?.series_type?.name
                  ? detectSeriesCategory(seriesRes.series_type.name)
                  : item.comicCategory,
                genres:
                  seriesRes?.genres && seriesRes.genres.length > 0
                    ? seriesRes.genres.map((g) => g.name)
                    : item.genres,
                externalUrl: item.externalUrl || `https://metron.cloud/series/${item.id}/`,
                lastSyncedAt: new Date().toISOString(),
              });
            }
          } else if (item.mediaType === 'manga' && mangaUpdatesEnabled) {
            const detail = await MangaUpdatesService.getSeriesDetail(item.id, {
              lane: 'background',
            });
            if (detail) {
              const engOrOrigPub =
                detail.publishers.find((p) => p.type === 'English') || detail.publishers[0];
              updatedItems.push({
                ...item,
                posterPath: item.posterPath || detail.coverUrl || null,
                overview: detail.description || item.overview,
                genres: detail.genres.length > 0 ? detail.genres : item.genres,
                authors:
                  detail.authors.length > 0 ? detail.authors.map((a) => a.name) : item.authors,
                publisher: engOrOrigPub?.name || item.publisher,
                totalChapters: detail.latestChapter ?? item.totalChapters,
                totalVolumes: detail.volumesCount ?? item.totalVolumes,
                mangaStatus: detail.status || item.mangaStatus,
                mangaType: detail.type || item.mangaType,
                externalUrl: detail.url || item.externalUrl,
                lastSyncedAt: new Date().toISOString(),
              });
            }
          }
        } catch {
          // Skip silently on item error
        }
      }

      if (updatedItems.length > 0) {
        await saveItems(updatedItems);
        setRefreshBanner(`Synced ${updatedItems.length} active title${updatedItems.length > 1 ? 's' : ''}!`);
      } else {
        setRefreshBanner('Metadata is up to date');
      }
      setTimeout(() => setRefreshBanner(null), 3500);
    } catch (e) {
      console.warn('Failed to refresh list', e);
      setRefreshBanner('Sync failed');
      setTimeout(() => setRefreshBanner(null), 3000);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleCardPress = (item: TrackedItem) => {
    triggerHaptic('selection');
    setActiveItem(item);
    setModalVisible(true);
  };

  const activeSortLabel = useMemo(() => {
    const found = SORT_OPTIONS.find((s) => s.id === sortBy);
    return found ? found.shortLabel : 'Recent';
  }, [sortBy]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Subheader / Search & Sort bar */}
      <View style={[styles.topControlSection, { backgroundColor: colors.background }]}>
        <View style={[styles.searchBar, { backgroundColor: colors.card, borderColor: colors.cardBorder, minHeight: Math.max(36, Math.round(38 * buttonScale)) }]}>
          <Ionicons name="search" size={Math.round(16 * textScale)} color={colors.textSecondary} />
          <TextInput
            style={[styles.searchInput, { color: colors.text, fontSize: Math.round(13 * textScale) }]}
            placeholder="Filter your list..."
            placeholderTextColor={colors.textMuted}
            value={filterQuery}
            onChangeText={setFilterQuery}
          />
          {filterQuery.length > 0 && (
            <Pressable onPress={() => setFilterQuery('')} style={styles.clearBtn}>
              <Ionicons name="close-circle" size={Math.round(16 * textScale)} color={colors.textSecondary} />
            </Pressable>
          )}
        </View>

        <Pressable
          style={[
            styles.rouletteButton,
            {
              backgroundColor: colors.card,
              borderColor: colors.cardBorder,
              minHeight: Math.max(36, Math.round(38 * buttonScale)),
              minWidth: Math.max(36, Math.round(38 * buttonScale)),
            },
          ]}
          onPress={() => {
            triggerHaptic('impact');
            setRouletteVisible(true);
          }}
          accessibilityLabel="What should I watch next roulette">
          <Ionicons name="dice-outline" size={Math.round(18 * textScale)} color={colors.primary} />
        </Pressable>

        <Pressable
          style={[styles.sortButton, { backgroundColor: colors.card, borderColor: colors.cardBorder, minHeight: Math.max(36, Math.round(38 * buttonScale)) }]}
          onPress={() => {
            triggerHaptic('selection');
            setSortModalVisible(true);
          }}>
          <Ionicons name="swap-vertical" size={Math.round(14 * textScale)} color={colors.primary} />
          <Text style={[styles.sortButtonText, { color: colors.primary, fontSize: Math.round(12 * textScale) }]}>{activeSortLabel}</Text>
        </Pressable>
      </View>

      {/* Media Type, Release Calendar & View Controls */}
      <View style={styles.mediaTypeSection}>
        <View style={styles.mediaTypeRow}>
          <Pressable
            style={[
              styles.mediaTypeDropdownBtn,
              { backgroundColor: colors.card, borderColor: colors.cardBorder, minHeight: Math.max(36, Math.round(38 * buttonScale)) },
              effectiveMediaTypeFilter !== 'all' && { borderColor: colors.primary, backgroundColor: colors.primaryBg },
            ]}
            onPress={() => {
              triggerHaptic('selection');
              LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
              setIsMediaTypeDropdownOpen((prev) => !prev);
            }}>
            <Ionicons
              name={
                effectiveMediaTypeFilter === 'all'
                  ? 'layers-outline'
                  : MEDIA_TYPE_META[effectiveMediaTypeFilter].iconName
              }
              size={Math.round(14 * textScale)}
              color={effectiveMediaTypeFilter !== 'all' ? colors.primary : colors.textSecondary}
            />
            <Text
              style={[
                styles.mediaTypeDropdownText,
                { color: effectiveMediaTypeFilter !== 'all' ? colors.primary : colors.text, fontSize: Math.round(12.5 * textScale) },
              ]}
              numberOfLines={1}>
              {effectiveMediaTypeFilter === 'all'
                ? `All (${trackedItems.length})`
                : `${MEDIA_TYPE_META[effectiveMediaTypeFilter].pluralLabel} (${typeCounts[effectiveMediaTypeFilter]})`}
            </Text>
            <Ionicons
              name={isMediaTypeDropdownOpen ? 'chevron-up' : 'chevron-down'}
              size={Math.round(13 * textScale)}
              color={effectiveMediaTypeFilter !== 'all' ? colors.primary : colors.textSecondary}
            />
          </Pressable>

          <Pressable
            style={[
              styles.calendarBtn,
              {
                backgroundColor: colors.card,
                borderColor: colors.cardBorder,
                minHeight: Math.max(36, Math.round(38 * buttonScale)),
              },
            ]}
            onPress={() => {
              triggerHaptic('selection');
              setCalendarVisible(true);
            }}
            accessibilityLabel="Open release calendar">
            <Ionicons
              name="calendar-outline"
              size={Math.round(14 * textScale)}
              color={colors.primary}
            />
            <Text
              style={[
                styles.calendarBtnText,
                { color: colors.primary, fontSize: Math.round(12 * textScale) },
              ]}
              numberOfLines={1}>
              {upcomingCount > 0 ? `Calendar (${upcomingCount})` : 'Calendar'}
            </Text>
          </Pressable>

          <Pressable
            style={[
              styles.rouletteButton,
              {
                backgroundColor: myListViewMode === 'grid' ? colors.primaryBg : colors.card,
                borderColor: myListViewMode === 'grid' ? colors.primary : colors.cardBorder,
                minHeight: Math.max(36, Math.round(38 * buttonScale)),
                minWidth: Math.max(36, Math.round(38 * buttonScale)),
              },
            ]}
            onPress={() => {
              triggerHaptic('selection');
              void setMyListViewMode(myListViewMode === 'grid' ? 'list' : 'grid');
            }}
            accessibilityLabel="Toggle watchlist view mode">
            <Ionicons
              name={myListViewMode === 'grid' ? 'list-outline' : 'grid-outline'}
              size={Math.round(17 * textScale)}
              color={myListViewMode === 'grid' ? colors.primary : colors.textSecondary}
            />
          </Pressable>
        </View>

        {isMediaTypeDropdownOpen && (
          <View
            style={[
              styles.inlineMediaTypeDropdown,
              { backgroundColor: colors.card, borderColor: colors.cardBorder },
            ]}>
            {availableMediaTypeOptions.map((opt, idx, arr) => {
              const isSelected = effectiveMediaTypeFilter === opt.id;
              const isLast = idx === arr.length - 1;
              return (
                <Pressable
                  key={opt.id}
                  style={[
                    styles.inlineMediaTypeOption,
                    !isLast && { borderBottomWidth: 1, borderBottomColor: colors.divider },
                    isSelected && { backgroundColor: colors.primaryBg },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setMediaTypeFilter(opt.id);
                    setSelectedGenre(null);
                    setIsMediaTypeDropdownOpen(false);
                  }}>
                  <View style={styles.inlineMediaTypeOptionLeft}>
                    <Ionicons
                      name={opt.icon}
                      size={Math.round(16 * textScale)}
                      color={isSelected ? colors.primary : colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.inlineMediaTypeOptionLabel,
                        {
                          color: isSelected ? colors.primary : colors.text,
                          fontSize: Math.round(13 * textScale),
                        },
                        isSelected && { fontWeight: '700' },
                      ]}>
                      {opt.label}
                    </Text>
                    <Text
                      style={[
                        styles.inlineMediaTypeOptionCount,
                        {
                          color: isSelected ? colors.primary : colors.textSecondary,
                          fontSize: Math.round(12 * textScale),
                        },
                      ]}>
                      ({opt.count})
                    </Text>
                  </View>

                  {isSelected && (
                    <Ionicons
                      name="checkmark-circle"
                      size={Math.round(18 * textScale)}
                      color={colors.primary}
                    />
                  )}
                </Pressable>
              );
            })}
          </View>
        )}
      </View>

      {/* Sync Banner notification */}
      {refreshBanner ? (
        <View style={[styles.bannerContainer, { backgroundColor: colors.cardSelected, borderColor: colors.primary }]}>
          <Ionicons name="cloud-done-outline" size={14} color={colors.primary} />
          <Text style={[styles.bannerText, { color: colors.text }]}>{refreshBanner}</Text>
        </View>
      ) : null}

      {/* Status Filter Chips */}
      <View style={[styles.chipsSection, { borderBottomColor: colors.cardBorder }]}>
        <StatusFilterChips
          selectedStatus={selectedStatus}
          onSelect={setSelectedStatus}
          counts={statusCounts}
          mediaType={effectiveMediaTypeFilter}
          hasNonVideoTypes={hasNonVideoInScope}
        />
      </View>

      {/* Optional Genre Filter Chips */}
      {availableGenres.length > 0 && (
        <View style={[styles.genreChipsRowContainer, { borderBottomColor: colors.divider }]}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.genreScrollContent}>
            <Pressable
              style={[
                styles.genreChip,
                { backgroundColor: selectedGenre === null ? colors.primaryBg : colors.card, borderColor: selectedGenre === null ? colors.primary : colors.cardBorder },
              ]}
              onPress={() => {
                triggerHaptic('selection');
                setSelectedGenre(null);
              }}>
              <Text
                style={[
                  styles.genreChipText,
                  { color: selectedGenre === null ? colors.primary : colors.textSecondary, fontWeight: selectedGenre === null ? '700' : '500', fontSize: Math.round(12 * textScale) },
                ]}>
                All Genres
              </Text>
            </Pressable>

            {availableGenres.map(({ name, count }) => {
              const isSelected = selectedGenre === name;
              return (
                <Pressable
                  key={name}
                  style={[
                    styles.genreChip,
                    {
                      backgroundColor: isSelected ? colors.primaryBg : colors.card,
                      borderColor: isSelected ? colors.primary : colors.cardBorder,
                    },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setSelectedGenre(isSelected ? null : name);
                  }}>
                  <Text
                    style={[
                      styles.genreChipText,
                      { color: isSelected ? colors.primary : colors.textSecondary, fontWeight: isSelected ? '700' : '500', fontSize: Math.round(12 * textScale) },
                    ]}>
                    {name} ({count})
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}

      {/* Main List */}
      <FlatList
        key={`mylist-${myListViewMode}-${effectiveNumColumns}`}
        data={displayedItems}
        numColumns={effectiveNumColumns}
        columnWrapperStyle={
          effectiveNumColumns > 1
            ? myListViewMode === 'grid'
              ? { gap: 10, justifyContent: 'flex-start' }
              : styles.columnWrapper
            : undefined
        }
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        keyExtractor={(item) => `${item.mediaType}-${item.id}`}
        renderItem={({ item }) =>
          myListViewMode === 'grid' ? (
            <MediaPosterGridCard
              item={item}
              width={gridCardWidth}
              onPress={() => handleCardPress(item)}
            />
          ) : (
            <MediaCard
              item={item}
              trackedRecord={item}
              onPress={() => handleCardPress(item)}
              style={effectiveNumColumns > 1 ? styles.gridCard : undefined}
            />
          )
        }
        contentContainerStyle={[
          styles.listContent,
          myListViewMode === 'grid' && { paddingHorizontal: 12 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
        ListHeaderComponent={
          scopedStats.total > 0 ? (
            <StatsHeader
              total={scopedStats.total}
              watching={scopedStats.watching}
              planToWatch={scopedStats.planToWatch}
              completed={scopedStats.completed}
              onHold={scopedStats.onHold}
              dropped={scopedStats.dropped}
              meanScore={scopedStats.meanScore}
              mediaType={effectiveMediaTypeFilter}
              hasNonVideoTypes={hasNonVideoInScope}
            />
          ) : null
        }
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons name="bookmark-outline" size={52} color={colors.textMuted} />
            <Text style={[styles.emptyTitle, { color: colors.text, fontSize: Math.round(17 * headerScale) }]} selectable={true}>
              {trackedItems.length === 0
                ? 'Your list is empty'
                : 'No matching titles found'}
            </Text>
            <Text style={[styles.emptySub, { color: colors.textSecondary, fontSize: Math.round(13 * textScale) }]} selectable={true}>
              {trackedItems.length === 0
                ? 'Explore titles in Discover and add them to your library.'
                : 'Try changing your filters, genre selection, or search keyword.'}
            </Text>

            {trackedItems.length === 0 && (
              <Pressable
                style={[styles.discoverBtn, { backgroundColor: colors.primary, minHeight: Math.max(38, Math.round(40 * buttonScale)) }]}
                onPress={() => router.push('/')}>
                <Ionicons name="compass-outline" size={Math.round(16 * textScale)} color="#ffffff" />
                <Text style={[styles.discoverBtnText, { fontSize: Math.round(14 * textScale) }]}>Explore Titles</Text>
              </Pressable>
            )}
          </View>
        }
      />

      {/* Sort Options Modal */}
      <Modal
        visible={sortModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSortModalVisible(false)}>
        <Pressable style={styles.sortModalBackdrop} onPress={() => setSortModalVisible(false)}>
          <Pressable
            style={[styles.sortModalCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
            onPress={(e) => e.stopPropagation()}>
            <View style={[styles.sortModalHeader, { borderBottomColor: colors.divider }]}>
              <View style={styles.sortModalHeaderTitleRow}>
                <Ionicons name="swap-vertical" size={Math.round(18 * headerScale)} color={colors.primary} />
                <Text style={[styles.sortModalTitle, { color: colors.text, fontSize: Math.round(16 * headerScale) }]} selectable={true}>Sort Library</Text>
              </View>
              <Pressable
                onPress={() => setSortModalVisible(false)}
                hitSlop={8}
                style={styles.sortModalCloseBtn}>
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>

            <ScrollView style={styles.sortOptionsList} showsVerticalScrollIndicator={false}>
              {SORT_OPTIONS.map((opt) => {
                const isSelected = sortBy === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    style={[
                      styles.sortOptionRow,
                      { borderBottomColor: colors.divider },
                      isSelected && { backgroundColor: colors.primaryBg },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      setSortBy(opt.id);
                      setSortModalVisible(false);
                    }}>
                    <View style={styles.sortOptionLeft}>
                      <Ionicons
                        name={opt.icon}
                        size={Math.round(17 * textScale)}
                        color={isSelected ? colors.primary : colors.textSecondary}
                      />
                      <Text
                        style={[
                          styles.sortOptionLabel,
                          { color: isSelected ? colors.primary : colors.text, fontSize: Math.round(13.5 * textScale) },
                          isSelected && { fontWeight: '700' },
                        ]}>
                        {opt.label}
                      </Text>
                    </View>

                    {isSelected && (
                      <Ionicons name="checkmark-circle" size={19} color={colors.primary} />
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Track / Edit Modal */}
      <TrackModal
        visible={modalVisible}
        item={activeItem}
        existingRecord={activeItem || undefined}
        onClose={() => {
          setModalVisible(false);
          setActiveItem(null);
        }}
        onSave={(record) => {
          setActiveItem(record);
          saveItem(record);
        }}
        onRemove={(id, mediaType: MediaType) => {
          removeItem(id, mediaType);
        }}
      />

      {/* Binge Roulette Modal */}
      <BingeRouletteModal
        visible={rouletteVisible}
        onClose={() => setRouletteVisible(false)}
        onSelectItem={handleCardPress}
        initialFormat={isTmdbMediaType(effectiveMediaTypeFilter) ? effectiveMediaTypeFilter : 'all'}
      />

      {/* Interactive Release Calendar Modal */}
      <ReleaseCalendarModal
        visible={calendarVisible}
        onClose={() => setCalendarVisible(false)}
        onSelectItem={(item) => {
          setCalendarVisible(false);
          handleCardPress(item);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topControlSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 38,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    marginLeft: 6,
    height: '100%',
  },
  clearBtn: {
    padding: 2,
  },
  rouletteButton: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sortButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  sortButtonText: {
    fontSize: 12,
    fontWeight: '700',
  },
  mediaTypeSection: {
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  mediaTypeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mediaTypeDropdownBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
  },
  mediaTypeDropdownText: {
    fontSize: 12.5,
    fontWeight: '700',
    flex: 1,
  },
  calendarBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
  },
  calendarBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  inlineMediaTypeDropdown: {
    marginTop: 8,
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },
  inlineMediaTypeOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  inlineMediaTypeOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  inlineMediaTypeOptionLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  inlineMediaTypeOptionCount: {
    fontSize: 12,
    marginLeft: 2,
  },
  bannerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 4,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
  },
  bannerText: {
    fontSize: 12,
    fontWeight: '600',
  },
  chipsSection: {
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  genreChipsRowContainer: {
    borderBottomWidth: 1,
    paddingVertical: 6,
  },
  genreScrollContent: {
    paddingHorizontal: 16,
    gap: 6,
    alignItems: 'center',
  },
  genreChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  genreChipText: {
    fontSize: 11,
  },
  listContent: {
    padding: 16,
    paddingBottom: 32,
  },
  emptyContainer: {
    alignItems: 'center',
    paddingVertical: 56,
    paddingHorizontal: 24,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginTop: 14,
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
  discoverBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  discoverBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  columnWrapper: {
    gap: 12,
  },
  gridCard: {
    flex: 1,
    marginBottom: 12,
  },
  sortModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  sortModalCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 16,
    borderWidth: 1,
    maxHeight: '80%',
    overflow: 'hidden',
  },
  sortModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  sortModalHeaderTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sortModalTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  sortModalCloseBtn: {
    padding: 4,
  },
  sortOptionsList: {
    paddingVertical: 4,
  },
  sortOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  sortOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sortOptionLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
});
