import React, { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  TextInput,
  Keyboard,
  Platform,
  ActivityIndicator,
  useWindowDimensions,
  Animated,
  PanResponder,
  Switch,
  Linking,
} from 'react-native';
import { AppAlert as Alert } from '@/components/AppDialog';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useAppTheme } from '@/context/ThemeContext';
import {
  TMDBMediaItem,
  DiscoverMediaItem,
  TrackedItem,
  MediaStatus,
  STATUS_CONFIG,
  MAL_SCORES,
  MediaType,
  SeasonInfo,
  EpisodeInfo,
  DetailedMediaInfo,
  EntitySelection,
  ItemReminderConfig,
  WatchProvider,
  TMDB_GENRE_MAP,
  WatchedHistoryRecord,
  MediaTrailerInfo,
} from '@/types/media';
import { TMDBService } from '@/services/tmdb';
import {
  HardcoverService,
  HardcoverBookDetail,
  HardcoverEditionInfo,
  HardcoverPlatformLink,
} from '@/services/hardcover';
import {
  MetronService,
  MetronSeriesDetail,
  MetronBaseIssue,
  MetronPublisherDetail,
  MetronIssueDetail,
  detectSeriesCategory,
} from '@/services/metron';
import { MangaUpdatesService, MangaUpdatesSeriesDetail } from '@/services/mangaUpdates';
import {
  isTmdbMediaType,
  getMediaCoverUrl,
  getStatusLabel,
  formatAudioDuration,
  MEDIA_TYPE_META,
} from '@/utils/mediaHelpers';
import { getCachedTrailers, saveCachedTrailers } from '@/services/trailerCache';
import { useMedia } from '@/context/MediaContext';
import {
  getTextScale,
  getHeaderScale,
  getButtonScale,
  getPosterScale,
  getProviderScale,
  getRatingScale,
  getModalPaddingScale,
} from '@/utils/sizing';
import { computeCompleteShowRating } from '@/utils/ratings';
import {
  formatDate,
  formatDateDisplay,
  formatDateInput,
  formatTime,
  formatTimeWithSeconds,
  formatTimestampTime,
  parseFormattedDateToIso,
  getTodayFormatted,
  getRelativeTime,
  getDurationLabel,
  getDaysDifference,
  formatRuntime,
  getCountdownInfo,
  combineDateAndTimeToIso,
} from '@/utils/date';
import { DatePickerModal } from '@/components/DatePickerModal';
import { EntityModal } from '@/components/EntityModal';
import { EpisodeDetailModal } from '@/components/EpisodeDetailModal';
import { MaterialTimePickerModal } from '@/components/MaterialTimePickerModal';
import { MovieDurationPickerModal } from '@/components/MovieDurationPickerModal';
import { SeasonDetailModal } from '@/components/SeasonDetailModal';
import { ReleaseReminderModal } from '@/components/ReleaseReminderModal';
import { RichDescriptionText } from '@/components/RichDescriptionText';
import { ComicIssueDetailModal } from '@/components/ComicIssueDetailModal';
import { EditionDetailModal } from '@/components/EditionDetailModal';
import {
  BookProgressSection,
  AudiobookProgressSection,
  ComicIssuesSection,
  MangaProgressSection,
} from '@/components/NonVideoMediaSections';
import { CountryOriginBadge } from '@/components/CountryOriginBadge';
import { getCountryName } from '@/utils/country';
import {
  buildCleanStorefrontLinks,
  isTrackerSite,
  RawPlatformMappingInput,
} from '@/utils/storefronts';

interface TrackModalProps {
  visible: boolean;
  item: TMDBMediaItem | DiscoverMediaItem | TrackedItem | null;
  existingRecord?: TrackedItem;
  onClose: () => void;
  onSave: (record: TrackedItem) => void;
  onRemove?: (id: number, mediaType: MediaType) => void;
}

interface FormContentProps {
  item: TMDBMediaItem | DiscoverMediaItem | TrackedItem;
  existingRecord?: TrackedItem;
  onClose: () => void;
  onSave: (record: TrackedItem) => void;
  onRemove?: (id: number, mediaType: MediaType) => void;
  onSwitchMedia: (media: TMDBMediaItem | DiscoverMediaItem) => void;
}

const HOLD_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const HOLD_WEEKDAY_NAMES = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function TrackModalFormContent({
  item,
  existingRecord,
  onClose,
  onSave,
  onRemove,
  onSwitchMedia,
}: FormContentProps) {
  const router = useRouter();
  const {
    apiKey,
    hardcoverApiToken,
    metronApiToken,
    mangaUpdatesEnabled,
    showSeasonEpisodeImages,
    showActorImages,
    showAllCast,
    showSeasonSpecials,
    showTrailers,
    sizingConfig,
    setActiveDiscoverFilter,
    triggerHaptic,
    dateFormat,
    timeFormat,
    selectedRegion,
    selectedTimezone,
    remindersEnabled,
    deviceNotificationsEnabled,
    notificationStatuses,
    streamingDisplayStrategy,
    mySubscribedProviders,
    streamingRegionStrategy,
    customStreamingRegion,
    readingPlatformsStrategy,
    myReadingPlatforms,
  } = useMedia();

  const textScale = getTextScale(sizingConfig.textSize);
  const headerScale = getHeaderScale(sizingConfig.headerSize);
  const buttonScale = getButtonScale(sizingConfig.buttonSize);
  const posterScale = getPosterScale(sizingConfig.posterSize);
  const providerScale = getProviderScale(sizingConfig.providerSize);

  const initialStreamRegion = useMemo(() => {
    if (streamingRegionStrategy === 'custom') {
      return (customStreamingRegion || 'US').toUpperCase();
    }
    return (selectedRegion || 'US').toUpperCase();
  }, [streamingRegionStrategy, customStreamingRegion, selectedRegion]);

  const [activeStreamRegion, setActiveStreamRegion] = useState<string>(initialStreamRegion);
  const [streamViewMode, setStreamViewMode] = useState<'region' | 'subscribed' | 'worldwide'>(() => {
    if (streamingDisplayStrategy === 'subscribed') return 'subscribed';
    if (streamingRegionStrategy === 'worldwide') return 'worldwide';
    return 'region';
  });
  const [worldwideFilterCountry, setWorldwideFilterCountry] = useState<string>('ALL');
  const [nonVideoWorldwide, setNonVideoWorldwide] = useState<boolean>(
    streamingRegionStrategy === 'worldwide'
  );
  const [showRegionPickerModal, setShowRegionPickerModal] = useState<boolean>(false);
  const [showStreamModeDropdown, setShowStreamModeDropdown] = useState<boolean>(false);

  const [showReminderModal, setShowReminderModal] = useState(false);

  const { width, height: windowHeight } = useWindowDimensions();
  const isTablet = width >= 720;
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const { colors } = useAppTheme();

  const [translateY] = useState(() => new Animated.Value(0));

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, gestureState) => gestureState.dy > 5,
        onPanResponderMove: (_, gestureState) => {
          if (gestureState.dy > 0) {
            translateY.setValue(gestureState.dy);
          }
        },
        onPanResponderRelease: (_, gestureState) => {
          if (gestureState.dy > 70 || gestureState.vy > 0.6) {
            triggerHaptic('selection');
            Animated.timing(translateY, {
              toValue: 600,
              duration: 160,
              useNativeDriver: true,
            }).start(() => {
              onClose();
              translateY.setValue(0);
            });
          } else {
            Animated.spring(translateY, {
              toValue: 0,
              useNativeDriver: true,
              bounciness: 4,
            }).start();
          }
        },
      }),
    [onClose, triggerHaptic, translateY]
  );

  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e) => setKeyboardHeight(e.endCoordinates.height)
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardHeight(0)
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const [localShowSpecials, setLocalShowSpecials] = useState<boolean>(showSeasonSpecials);

  const isTracked = 'status' in item;
  const isDiscover = !isTracked && 'mediaType' in item;
  const discoverItem = isDiscover ? (item as DiscoverMediaItem) : null;
  const id = item.id;
  const mediaType: MediaType = isTracked
    ? (item as TrackedItem).mediaType
    : discoverItem
    ? discoverItem.mediaType
    : ((item as TMDBMediaItem).media_type || 'movie');
  const title: string =
    ('title' in item && item.title)
      ? item.title
      : ('name' in item && item.name ? item.name : 'Untitled');
  const posterPath = isTracked
    ? (item as TrackedItem).posterPath
    : discoverItem
    ? discoverItem.posterPath
    : (item as TMDBMediaItem).poster_path;
  const releaseDate = isTracked
    ? (item as TrackedItem).releaseYear
    : discoverItem
    ? (discoverItem.releaseDate || discoverItem.releaseYear)
    : ((item as TMDBMediaItem).release_date || (item as TMDBMediaItem).first_air_date);
  const releaseYear = releaseDate ? releaseDate.substring(0, 4) : '';
  const voteAverage = isTracked
    ? (item as TrackedItem).voteAverage
    : discoverItem
    ? discoverItem.voteAverage
    : (item as TMDBMediaItem).vote_average;
  const overview = item.overview || '';


  // Non-TMDB provider detail & progress states (Phase 3 + Unified Details)
  const [resolvedPosterPath, setResolvedPosterPath] = useState<string | null>(posterPath || null);
  const [resolvedOverview, setResolvedOverview] = useState<string>(overview);
  const [resolvedGenres, setResolvedGenres] = useState<string[]>(
    existingRecord?.genres || discoverItem?.genres || []
  );
  const [externalUrl, setExternalUrl] = useState<string | undefined>(
    existingRecord?.externalUrl ?? discoverItem?.externalUrl
  );
  const [isLoadingProviderDetails, setIsLoadingProviderDetails] = useState<boolean>(() => {
    if ((mediaType === 'book' || mediaType === 'audiobook') && hardcoverApiToken) return true;
    if (mediaType === 'comic' && metronApiToken) return true;
    if (mediaType === 'manga' && mangaUpdatesEnabled) return true;
    return false;
  });

  // Books & Audiobooks (Hardcover)
  const [bookDetail, setBookDetail] = useState<HardcoverBookDetail | null>(null);
  const [authors, setAuthors] = useState<string[]>(
    existingRecord?.authors ?? discoverItem?.authors ?? []
  );
  const [narrators, setNarrators] = useState<string[]>(
    existingRecord?.narrators ?? discoverItem?.narrators ?? []
  );
  const [pagesRead, setPagesRead] = useState<number>(existingRecord?.pagesRead ?? 0);
  const [totalPages, setTotalPages] = useState<number | null>(
    existingRecord?.totalPages ?? discoverItem?.totalPages ?? null
  );
  const [listenedSeconds, setListenedSeconds] = useState<number>(
    existingRecord?.listenedSeconds ?? 0
  );
  const [totalAudioSeconds, setTotalAudioSeconds] = useState<number | null>(
    existingRecord?.totalAudioSeconds ?? discoverItem?.totalAudioSeconds ?? null
  );
  const [editionId, setEditionId] = useState<number | null>(
    existingRecord?.editionId ?? discoverItem?.editionId ?? null
  );
  const [editionFormat, setEditionFormat] = useState<string | undefined>(
    existingRecord?.editionFormat ?? discoverItem?.editionFormat
  );
  const [isbn, setIsbn] = useState<string | undefined>(
    existingRecord?.isbn ?? discoverItem?.isbn
  );
  const [seriesId, setSeriesId] = useState<number | null>(
    existingRecord?.seriesId ?? discoverItem?.seriesId ?? null
  );
  const [seriesName, setSeriesName] = useState<string | undefined>(
    existingRecord?.seriesName ?? discoverItem?.seriesName
  );
  const [seriesPosition, setSeriesPosition] = useState<number | null>(
    existingRecord?.seriesPosition ?? discoverItem?.seriesPosition ?? null
  );
  const [seriesBooksCount, setSeriesBooksCount] = useState<number | null>(
    existingRecord?.seriesBooksCount ?? discoverItem?.seriesBooksCount ?? null
  );
  const [showAudioTimePicker, setShowAudioTimePicker] = useState(false);

  // Comics (Metron)
  const [comicSeriesDetail, setComicSeriesDetail] = useState<MetronSeriesDetail | null>(null);
  const [comicPublisherDetail, setComicPublisherDetail] = useState<MetronPublisherDetail | null>(null);
  const [comicIssueOneDetail, setComicIssueOneDetail] = useState<MetronIssueDetail | null>(null);
  const [comicIssues, setComicIssues] = useState<MetronBaseIssue[]>([]);
  const [comicIssuesPage, setComicIssuesPage] = useState(1);
  const [comicHasMoreIssues, setComicHasMoreIssues] = useState(false);
  const [isLoadingMoreIssues, setIsLoadingMoreIssues] = useState(false);
  const [selectedComicIssue, setSelectedComicIssue] = useState<MetronBaseIssue | null>(null);
  const [inspectedEdition, setInspectedEdition] = useState<HardcoverEditionInfo | null>(null);
  const [publisher, setPublisher] = useState<string | undefined>(
    existingRecord?.publisher ?? discoverItem?.publisher
  );
  const [comicCategory, setComicCategory] = useState<
    'single_issue' | 'collected' | 'one_shot' | undefined
  >(existingRecord?.comicCategory ?? discoverItem?.comicCategory);
  const [totalIssues, setTotalIssues] = useState<number | null>(
    existingRecord?.totalIssues ?? discoverItem?.totalIssues ?? null
  );
  const [comicVolume, setComicVolume] = useState<number | null>(
    existingRecord?.comicVolume ?? discoverItem?.comicVolume ?? null
  );
  const [readIssueKeys, setReadIssueKeys] = useState<Set<string>>(
    () => new Set(existingRecord?.readIssueKeys || [])
  );
  const [readIssuesHistory, setReadIssuesHistory] = useState<Record<string, WatchedHistoryRecord>>(
    existingRecord?.readIssuesHistory || {}
  );
  const [issueRatings, setIssueRatings] = useState<Record<string, number>>(
    existingRecord?.issueRatings || {}
  );

  // Manga (MangaUpdates)
  const [mangaDetail, setMangaDetail] = useState<MangaUpdatesSeriesDetail | null>(null);
  const [mangaAuthorProfiles, setMangaAuthorProfiles] = useState<
    Record<number, { imageUrl?: string | null }>
  >({});
  const [chaptersRead, setChaptersRead] = useState<number>(existingRecord?.chaptersRead ?? 0);
  const [totalChapters, setTotalChapters] = useState<number | null>(
    existingRecord?.totalChapters ?? discoverItem?.totalChapters ?? null
  );
  const [volumesRead, setVolumesRead] = useState<number>(existingRecord?.volumesRead ?? 0);
  const [totalVolumes, setTotalVolumes] = useState<number | null>(
    existingRecord?.totalVolumes ?? discoverItem?.totalVolumes ?? null
  );
  const [mangaType, setMangaType] = useState<string | undefined>(
    existingRecord?.mangaType ?? discoverItem?.mangaType
  );
  const [mangaStatus, setMangaStatus] = useState<string | undefined>(
    existingRecord?.mangaStatus ?? discoverItem?.mangaStatus
  );

  // Cross-provider Hardcover buy/storefront links (for Comics & Manga when Hardcover token exists)
  const [crossProviderLinks, setCrossProviderLinks] = useState<{
    hardcoverUrl?: string;
    links: HardcoverPlatformLink[];
  } | null>(null);

  // Detailed TMDB media info state
  const [detailedInfo, setDetailedInfo] = useState<DetailedMediaInfo | null>(null);
  const displayOriginCountry =
    detailedInfo?.originCountry ||
    bookDetail?.originCountry ||
    comicPublisherDetail?.country ||
    mangaDetail?.originCountry ||
    existingRecord?.originCountry ||
    (item as any)?.originCountry ||
    (item as any)?.origin_country?.[0];
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [localShowAllCast, setLocalShowAllCast] = useState(showAllCast);

  // Selected Entity for Slide-up Sheet (Actors, Studios, Genres)
  const [selectedEntity, setSelectedEntity] = useState<EntitySelection | null>(null);

  // Media metadata state (episodes, seasons, runtime)
  const [totalEpisodes, setTotalEpisodes] = useState<number | null>(
    existingRecord?.totalEpisodes ??
      (item as TMDBMediaItem).number_of_episodes ??
      null
  );
  const [totalSeasons, setTotalSeasons] = useState<number | null>(
    existingRecord?.totalSeasons ??
      (item as TMDBMediaItem).number_of_seasons ??
      null
  );
  const [seasons, setSeasons] = useState<SeasonInfo[]>(
    existingRecord?.seasons || []
  );
  const [runtimeMinutes, setRuntimeMinutes] = useState<number | null>(
    existingRecord?.runtimeMinutes ??
      (item as TMDBMediaItem).runtime ??
      null
  );
  const [isLoadingDetails, setIsLoadingDetails] = useState(
    Boolean(apiKey && isTmdbMediaType(mediaType))
  );
  const [trailers, setTrailers] = useState<MediaTrailerInfo[]>([]);
  const [isLoadingTrailers, setIsLoadingTrailers] = useState<boolean>(false);

  // Granular episode tracking state: Set of "s{season}_e{episode}"
  const initialWatchedKeys = useMemo(() => {
    const keys = new Set<string>();
    if (existingRecord?.watchedEpisodeKeys && existingRecord.watchedEpisodeKeys.length > 0) {
      existingRecord.watchedEpisodeKeys.forEach((k) => keys.add(k));
    } else if (existingRecord?.currentProgress && existingRecord.currentProgress > 0) {
      let remaining = existingRecord.currentProgress;
      const seasonList = (existingRecord.seasons || seasons).filter((s) => s.seasonNumber > 0);
      if (seasonList.length > 0) {
        for (const s of seasonList) {
          for (let e = 1; e <= s.episodeCount && remaining > 0; e++) {
            keys.add(`s${s.seasonNumber}_e${e}`);
            remaining--;
          }
        }
      } else {
        for (let e = 1; e <= remaining; e++) {
          keys.add(`s1_e${e}`);
        }
      }
    }
    return keys;
  }, [existingRecord, seasons]);

  const [watchedKeys, setWatchedKeys] = useState<Set<string>>(initialWatchedKeys);

  // Season episodes cache: record of seasonNumber -> EpisodeInfo[]
  const [episodesBySeason, setEpisodesBySeason] = useState<Record<number, EpisodeInfo[]>>({});
  const [loadingSeasonEpisodes, setLoadingSeasonEpisodes] = useState<Record<number, boolean>>({});
  const [expandedSeason, setExpandedSeason] = useState<number | null>(null);

  // User tracking inputs:
  // If untracked, status starts as null (no auto-assignment!)
  const [status, setStatus] = useState<MediaStatus | null>(
    existingRecord ? existingRecord.status : null
  );
  const [score, setScore] = useState<number>(
    existingRecord ? existingRecord.userScore || 0 : 0
  );
  const [minutesWatched, setMinutesWatched] = useState<number>(
    existingRecord ? existingRecord.minutesWatched || 0 : 0
  );
  const [secondsWatched, setSecondsWatched] = useState<number>(() => {
    if (existingRecord?.secondsWatched != null) {
      return existingRecord.secondsWatched;
    }
    return existingRecord?.minutesWatched ? existingRecord.minutesWatched * 60 : 0;
  });
  const [rewatchCount, setRewatchCount] = useState<number>(
    existingRecord ? existingRecord.rewatchCount || 0 : 0
  );
  const [notes, setNotes] = useState<string>(
    existingRecord ? existingRecord.notes || '' : ''
  );
  const [isAlsoPlanned, setIsAlsoPlanned] = useState<boolean>(
    existingRecord ? Boolean(existingRecord.isAlsoPlanned) : false
  );
  const [reminderConfig, setReminderConfig] = useState<ItemReminderConfig | undefined>(
    existingRecord?.reminder
  );

  // Dates:
  // If untracked, dates start EMPTY until user picks or selects status
  const addedAt = existingRecord?.addedAt || new Date().toISOString();
  const [startedAt, setStartedAt] = useState<string>(
    existingRecord?.startedAt
      ? formatDateInput(existingRecord.startedAt, dateFormat)
      : ''
  );
  const [startedTime, setStartedTime] = useState<string>(() => {
    if (existingRecord?.startedAt) {
      return formatTimestampTime(existingRecord.startedAt, timeFormat);
    }
    return '';
  });
  const [showStartedTimePicker, setShowStartedTimePicker] = useState<boolean>(false);
  const [finishedAt, setFinishedAt] = useState<string>(
    existingRecord?.finishedAt
      ? formatDateInput(existingRecord.finishedAt, dateFormat)
      : ''
  );
  const [finishedTime, setFinishedTime] = useState<string>(() => {
    if (existingRecord?.finishedAt) {
      return formatTimestampTime(existingRecord.finishedAt, timeFormat);
    }
    return '';
  });
  const [showFinishedTimePicker, setShowFinishedTimePicker] = useState<boolean>(false);
  const [showMovieTimePicker, setShowMovieTimePicker] = useState<boolean>(false);

  const formatMinutesToHHMMSS = (mins: number): string => {
    const safeMins = Math.max(0, Math.floor(mins));
    const h = Math.floor(safeMins / 60);
    const m = safeMins % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
  };

  const formatSecondsToHHMMSS = (totalSec: number): string => {
    const safeSec = Math.max(0, Math.floor(totalSec));
    const h = Math.floor(safeSec / 3600);
    const m = Math.floor((safeSec % 3600) / 60);
    const s = safeSec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // Granular episode & season completion history
  const [watchedEpisodesHistory, setWatchedEpisodesHistory] = useState<Record<string, WatchedHistoryRecord>>(
    existingRecord?.watchedEpisodesHistory || {}
  );
  const [watchedSeasonsHistory, setWatchedSeasonsHistory] = useState<Record<number, WatchedHistoryRecord>>(
    existingRecord?.watchedSeasonsHistory || {}
  );
  const [episodeRatings, setEpisodeRatings] = useState<Record<string, number>>(
    existingRecord?.episodeRatings || {}
  );
  const [seasonRatings, setSeasonRatings] = useState<Record<number, number>>(
    existingRecord?.seasonRatings || {}
  );
  const completeShowRating = useMemo(
    () =>
      computeCompleteShowRating({
        mediaType,
        userScore: score,
        seasons,
        seasonRatings,
        episodeRatings,
      }),
    [mediaType, score, seasons, seasonRatings, episodeRatings]
  );

  // Selected season for details sheet
  const [selectedSeasonForDetail, setSelectedSeasonForDetail] = useState<{
    sNum: number;
    season: SeasonInfo;
  } | null>(null);

  const [onHoldDays, setOnHoldDays] = useState<number>(existingRecord?.onHoldDays || 0);
  const [onHoldStartedAt, setOnHoldStartedAt] = useState<string | null>(
    existingRecord?.onHoldStartedAt ||
      (existingRecord?.status === 'on_hold'
        ? (existingRecord.lastWatchedAt || existingRecord.updatedAt || existingRecord.addedAt || null)
        : null)
  );
  const [showHoldAdjustment, setShowHoldAdjustment] = useState(false);
  const [showDatesSection, setShowDatesSection] = useState(false);

  // Date picker modal state
  const [datePickerTarget, setDatePickerTarget] = useState<
    'started' | 'finished' | 'holdRangeStart' | 'holdRangeEnd' | null
  >(null);

  // On-hold intricate calendar system state
  const [holdCalendarYear, setHoldCalendarYear] = useState<number>(() => {
    if (onHoldStartedAt) {
      const d = new Date(onHoldStartedAt);
      if (!isNaN(d.getTime())) return d.getFullYear();
    }
    return new Date().getFullYear();
  });
  const [holdCalendarMonth, setHoldCalendarMonth] = useState<number>(() => {
    if (onHoldStartedAt) {
      const d = new Date(onHoldStartedAt);
      if (!isNaN(d.getTime())) return d.getMonth();
    }
    return new Date().getMonth();
  });
  const [holdRangeStart, setHoldRangeStart] = useState<string>(() => {
    if (onHoldStartedAt) {
      return formatDateInput(onHoldStartedAt, dateFormat);
    }
    return '';
  });
  const [holdRangeEnd, setHoldRangeEnd] = useState<string>(() => {
    if (existingRecord?.status === 'on_hold') {
      return getTodayFormatted(dateFormat);
    }
    return '';
  });
  const [activeHoldTarget, setActiveHoldTarget] = useState<'start' | 'end'>('start');

  // Episode detail sheet state
  const [selectedEpisodeForDetail, setSelectedEpisodeForDetail] = useState<{
    sNum: number;
    epNum: number;
    detail?: EpisodeInfo;
    isWatched: boolean;
  } | null>(null);

  // Sync TMDB state
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  const handleSyncTMDB = async () => {
    if (!apiKey || isSyncing || !isTmdbMediaType(mediaType)) return;
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const details = await TMDBService.getMediaDetails(id, mediaType, apiKey, selectedRegion);
      setDetailedInfo(details);
      if (mediaType === 'tv') {
        if (details.numberOfEpisodes) setTotalEpisodes(details.numberOfEpisodes);
        if (details.numberOfSeasons) setTotalSeasons(details.numberOfSeasons);
        if (details.seasons && details.seasons.length > 0) setSeasons(details.seasons);
      }
      if (mediaType === 'movie' && details.runtime) {
        setRuntimeMinutes(details.runtime);
      }
      setSyncFeedback('Synced with TMDB!');
      setTimeout(() => setSyncFeedback(null), 3000);
    } catch {
      setSyncFeedback('Sync failed');
      setTimeout(() => setSyncFeedback(null), 3000);
    } finally {
      setIsSyncing(false);
    }
  };

  // Regular episodes count (seasons > 0)
  const regularEpisodesCount = useMemo(() => {
    let count = 0;
    watchedKeys.forEach((k) => {
      if (!k.startsWith('s0_')) count++;
    });
    return count;
  }, [watchedKeys]);

  // Specials watched count (season 0)
  const specialsEpisodesCount = useMemo(() => {
    let count = 0;
    watchedKeys.forEach((k) => {
      if (k.startsWith('s0_')) count++;
    });
    return count;
  }, [watchedKeys]);

  // Total canonical watched episodes count (excluding specials from progress totals)
  const watchedEpisodesCount = regularEpisodesCount;

  // Responsive UI Scales derived from sizingConfig
  const ratingScale = getRatingScale(sizingConfig?.ratingSize);
  const modalPaddingScale = getModalPaddingScale(sizingConfig?.modalPaddingSize);
  const synopsisFontSize =
    sizingConfig.textSize === 'small'
      ? 11
      : sizingConfig.textSize === 'large'
      ? 14
      : sizingConfig.textSize === 'xlarge'
      ? 16
      : 12.5;

  const actorAvatarSize =
    sizingConfig.castSize === 'small'
      ? 38
      : sizingConfig.castSize === 'large'
      ? 56
      : sizingConfig.castSize === 'xlarge'
      ? 68
      : 46;
  const actorCardWidth = Math.max(76, actorAvatarSize + 32);
  const actorNameFontSize =
    sizingConfig.castSize === 'small'
      ? 9.5
      : sizingConfig.castSize === 'large'
      ? 11.5
      : sizingConfig.castSize === 'xlarge'
      ? 12.5
      : 10.5;

  const tagFontSize =
    sizingConfig.tagSize === 'small'
      ? 10
      : sizingConfig.tagSize === 'large'
      ? 12.5
      : sizingConfig.tagSize === 'xlarge'
      ? 14
      : 11;
  const tagPadV =
    sizingConfig.tagSize === 'small'
      ? 2
      : sizingConfig.tagSize === 'large'
      ? 5
      : sizingConfig.tagSize === 'xlarge'
      ? 7
      : 3;
  const tagPadH =
    sizingConfig.tagSize === 'small'
      ? 6
      : sizingConfig.tagSize === 'large'
      ? 10
      : sizingConfig.tagSize === 'xlarge'
      ? 12
      : 8;

  const epRowPadV =
    sizingConfig.rowDensity === 'small'
      ? 6
      : sizingConfig.rowDensity === 'large'
      ? 12
      : sizingConfig.rowDensity === 'xlarge'
      ? 15
      : 8;

  const seasonHeaderFontSize =
    sizingConfig.seasonEpisodeSize === 'small'
      ? 14
      : sizingConfig.seasonEpisodeSize === 'large'
      ? 18
      : sizingConfig.seasonEpisodeSize === 'xlarge'
      ? 20
      : 16;

  const episodeTitleFontSize =
    sizingConfig.seasonEpisodeSize === 'small'
      ? 13
      : sizingConfig.seasonEpisodeSize === 'large'
      ? 17
      : sizingConfig.seasonEpisodeSize === 'xlarge'
      ? 19
      : 15;

  const episodeStillWidth =
    sizingConfig.seasonEpisodeSize === 'small'
      ? 64
      : sizingConfig.seasonEpisodeSize === 'large'
      ? 100
      : sizingConfig.seasonEpisodeSize === 'xlarge'
      ? 120
      : 80;

  const episodeStillHeight = Math.round(episodeStillWidth * (9 / 16));

  const episodeCheckboxSize =
    sizingConfig.seasonEpisodeSize === 'small'
      ? 20
      : sizingConfig.seasonEpisodeSize === 'large'
      ? 28
      : sizingConfig.seasonEpisodeSize === 'xlarge'
      ? 32
      : 24;

  // Fetch full TV/Movie details from TMDB
  useEffect(() => {
    let isMounted = true;
    if (apiKey && isTmdbMediaType(mediaType)) {
      TMDBService.getMediaDetails(id, mediaType, apiKey, selectedRegion)
        .then((details) => {
          if (!isMounted) return;
          setDetailedInfo(details);
          if (details.numberOfEpisodes) setTotalEpisodes(details.numberOfEpisodes);
          if (details.numberOfSeasons) setTotalSeasons(details.numberOfSeasons);
          if (details.seasons && details.seasons.length > 0) setSeasons(details.seasons);
          if (details.runtime) setRuntimeMinutes(details.runtime);
        })
        .finally(() => {
          if (isMounted) setIsLoadingDetails(false);
        });
    }
    return () => {
      isMounted = false;
    };
  }, [id, mediaType, apiKey, selectedRegion]);

  // Opt-in Trailers fetch & local cache (never calls TMDB unless showTrailers is ON)
  useEffect(() => {
    if (!showTrailers || !apiKey || !isTmdbMediaType(mediaType)) {
      return;
    }
    const tmdbType = mediaType;
    let isMounted = true;
    async function loadTrailers() {
      const cached = await getCachedTrailers(tmdbType, id);
      if (!isMounted) return;
      if (cached !== null) {
        setTrailers(cached);
        return;
      }
      setIsLoadingTrailers(true);
      try {
        const fetched = await TMDBService.getMediaTrailers(id, tmdbType, apiKey!);
        if (!isMounted) return;
        setTrailers(fetched);
        await saveCachedTrailers(tmdbType, id, fetched);
      } finally {
        if (isMounted) setIsLoadingTrailers(false);
      }
    }
    void loadTrailers();
    return () => {
      isMounted = false;
    };
  }, [showTrailers, apiKey, id, mediaType]);

  // Fetch full Book, Audiobook, Comic, or Manga details from Hardcover / Metron / MangaUpdates
  useEffect(() => {
    if (isTmdbMediaType(mediaType)) return;
    const controller = new AbortController();
    let isMounted = true;

    if ((mediaType === 'book' || mediaType === 'audiobook') && hardcoverApiToken) {
      HardcoverService.getBookDetails(id, hardcoverApiToken, controller.signal)
        .then((details) => {
          if (!isMounted || !details) return;
          setBookDetail(details);
          if (details.authors.length > 0) setAuthors(details.authors);
          if (details.publishers.length > 0 && !publisher) {
            setPublisher(details.publishers[0].name);
          }
          if (details.description) setResolvedOverview(details.description);
          if (details.genres.length > 0) setResolvedGenres(details.genres);
          if (details.coverUrl && !resolvedPosterPath) setResolvedPosterPath(details.coverUrl);
          if (details.slug) setExternalUrl(`https://hardcover.app/books/${details.slug}`);
          if (details.series) {
            setSeriesId(details.series.seriesId);
            setSeriesName(details.series.seriesName);
            setSeriesPosition(details.series.position ?? null);
            setSeriesBooksCount(details.series.booksCount ?? null);
          }
          if (mediaType === 'book') {
            if (!totalPages && details.pages) setTotalPages(details.pages);
            if (details.editions.length > 0 && !editionFormat) {
              const firstPrint =
                details.editions.find((e) => e.pages && e.pages > 0) || details.editions[0];
              if (firstPrint) {
                setEditionFormat(firstPrint.editionFormat || firstPrint.readingFormat);
                setIsbn((prev) => prev || firstPrint.isbn13 || firstPrint.isbn10);
              }
            }
          } else {
            const firstAudio =
              (editionId
                ? details.audiobookEditions.find((e) => e.id === editionId)
                : undefined) || details.audiobookEditions[0];
            if (firstAudio) {
              if (!editionId) setEditionId(firstAudio.id);
              if (!totalAudioSeconds && firstAudio.audioSeconds) {
                setTotalAudioSeconds(firstAudio.audioSeconds);
              }
              if (narrators.length === 0 && firstAudio.narrators.length > 0) {
                setNarrators(firstAudio.narrators);
              }
              if (!editionFormat) {
                setEditionFormat(firstAudio.editionFormat || firstAudio.readingFormat || 'Audiobook');
              }
              setIsbn((prev) => prev || firstAudio.isbn13 || firstAudio.isbn10 || firstAudio.asin);
            } else if (!totalAudioSeconds && details.audioSeconds) {
              setTotalAudioSeconds(details.audioSeconds);
            }
          }
        })
        .catch(() => {
          // Non-fatal fallback to search metadata
        })
        .finally(() => {
          if (isMounted) setIsLoadingProviderDetails(false);
        });
    } else if (mediaType === 'comic' && metronApiToken) {
      Promise.all([
        MetronService.getSeriesDetails(id, metronApiToken, controller.signal),
        MetronService.getSeriesIssueList(id, metronApiToken, 1, false, controller.signal),
      ])
        .then(async ([seriesRes, issuesRes]) => {
          if (!isMounted) return;
          if (seriesRes) {
            setComicSeriesDetail(seriesRes);
            if (seriesRes.desc) setResolvedOverview(seriesRes.desc);
            if (seriesRes.publisher?.name) setPublisher(seriesRes.publisher.name);
            if (typeof seriesRes.issue_count === 'number') setTotalIssues(seriesRes.issue_count);
            if (typeof seriesRes.volume === 'number') setComicVolume(seriesRes.volume);
            setComicCategory(detectSeriesCategory(seriesRes.series_type?.name));
            if (seriesRes.genres && seriesRes.genres.length > 0) {
              setResolvedGenres(seriesRes.genres.map((g) => g.name));
            }
            setExternalUrl(seriesRes.resource_url || `https://metron.cloud/series/${id}/`);

            if (seriesRes.publisher?.id) {
              void MetronService.getPublisherDetails(
                seriesRes.publisher.id,
                metronApiToken,
                controller.signal
              )
                .then((pubDetail) => {
                  if (isMounted && pubDetail) setComicPublisherDetail(pubDetail);
                })
                .catch(() => {});
            }
          }
          if (issuesRes) {
            const list = issuesRes.results || [];
            setComicIssues(list);
            setComicIssuesPage(1);
            setComicHasMoreIssues(Boolean(issuesRes.next));
            const firstCover = list.find((iss) => Boolean(iss.image))?.image;
            if (firstCover && !resolvedPosterPath) {
              setResolvedPosterPath(firstCover);
            }
            if (typeof issuesRes.count === 'number' && issuesRes.count > 0 && !totalIssues) {
              setTotalIssues(issuesRes.count);
            }
            const firstIssue = list[0];
            if (firstIssue) {
              const peeked = await MetronService.peekIssueCache(firstIssue.id);
              if (peeked && isMounted) {
                setComicIssueOneDetail(peeked);
              } else if (!controller.signal.aborted) {
                void MetronService.getIssueDetails(firstIssue.id, metronApiToken, controller.signal)
                  .then((issDetail) => {
                    if (isMounted && issDetail) setComicIssueOneDetail(issDetail);
                  })
                  .catch(() => {});
              }
            }
          }
          if (hardcoverApiToken && (seriesRes?.name || title)) {
            void HardcoverService.findCrossProviderPurchaseLinks(
              seriesRes?.name || title,
              hardcoverApiToken,
              { signal: controller.signal }
            )
              .then((linksRes) => {
                if (isMounted && linksRes) setCrossProviderLinks(linksRes);
              })
              .catch(() => {});
          }
        })
        .catch(() => {
          // Non-fatal
        })
        .finally(() => {
          if (isMounted) setIsLoadingProviderDetails(false);
        });
    } else if (mediaType === 'manga' && mangaUpdatesEnabled) {
      MangaUpdatesService.getSeriesDetail(id, { signal: controller.signal })
        .then((detail) => {
          if (!isMounted || !detail) return;
          setMangaDetail(detail);
          if (detail.cleanDescription || detail.description) {
            setResolvedOverview(detail.cleanDescription || detail.description);
          }
          if (detail.genres.length > 0) setResolvedGenres(detail.genres);
          if (detail.coverUrl && !resolvedPosterPath) setResolvedPosterPath(detail.coverUrl);
          if (detail.authors.length > 0) {
            setAuthors(detail.authors.map((a) => a.name));
            const uniqueAuthorIds = Array.from(
              new Set(
                detail.authors
                  .map((a) => a.id)
                  .filter((aid): aid is number => typeof aid === 'number' && aid > 0)
              )
            );
            uniqueAuthorIds.forEach((aid) => {
              void MangaUpdatesService.getAuthorProfile(aid, controller.signal)
                .then((prof) => {
                  if (isMounted && prof) {
                    setMangaAuthorProfiles((prev) => ({
                      ...prev,
                      [aid]: { imageUrl: prof.imageUrl },
                    }));
                  }
                })
                .catch(() => {});
            });
          }
          if (detail.publishers.length > 0) {
            const engOrOrig =
              detail.publishers.find((p) => p.type === 'English') || detail.publishers[0];
            setPublisher(engOrOrig.name);
          }
          if (detail.latestChapter) setTotalChapters(detail.latestChapter);
          if (detail.volumesCount) setTotalVolumes(detail.volumesCount);
          if (detail.status) setMangaStatus(detail.status);
          if (detail.type) setMangaType(detail.type);
          if (detail.url) setExternalUrl(detail.url);

          if (hardcoverApiToken && (detail.title || title)) {
            void HardcoverService.findCrossProviderPurchaseLinks(
              detail.title || title,
              hardcoverApiToken,
              { signal: controller.signal }
            )
              .then((linksRes) => {
                if (isMounted && linksRes) setCrossProviderLinks(linksRes);
              })
              .catch(() => {});
          }
        })
        .catch(() => {
          // Non-fatal
        })
        .finally(() => {
          if (isMounted) setIsLoadingProviderDetails(false);
        });
    }

    return () => {
      isMounted = false;
      controller.abort();
    };
    // Run once on initial modal mount per item
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, mediaType]);

  // Load next page of Metron comic issues
  const handleLoadMoreComicIssues = async () => {
    if (!metronApiToken || !comicHasMoreIssues || isLoadingMoreIssues) return;
    setIsLoadingMoreIssues(true);
    try {
      const nextPage = comicIssuesPage + 1;
      const isCompletedSeries =
        (comicSeriesDetail?.status || '').toLowerCase() === 'completed';
      const res = await MetronService.getSeriesIssueList(
        id,
        metronApiToken,
        nextPage,
        isCompletedSeries
      );
      setComicIssues((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        const additions = (res.results || []).filter((i) => !seen.has(i.id));
        return [...prev, ...additions];
      });
      setComicIssuesPage(nextPage);
      setComicHasMoreIssues(Boolean(res.next));
    } catch {
      // Non-fatal
    } finally {
      setIsLoadingMoreIssues(false);
    }
  };

  // Non-video interactive tracking handlers
  const ensureStartedStatus = () => {
    if (!status || status === 'plan_to_watch') {
      setStatus('watching');
      if (!startedAt) setStartedAt(getTodayFormatted(dateFormat));
      if (!startedTime) setStartedTime(formatTimeWithSeconds(new Date(), timeFormat));
    }
  };

  const markCompletedNow = () => {
    setStatus('completed');
    if (!finishedAt) setFinishedAt(getTodayFormatted(dateFormat));
    if (!finishedTime) setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
  };

  const handleBookPagesChange = (nextPages: number) => {
    const clamped =
      totalPages && totalPages > 0 ? Math.max(0, Math.min(totalPages, nextPages)) : Math.max(0, nextPages);
    setPagesRead(clamped);
    if (totalPages && totalPages > 0 && clamped >= totalPages && status !== 'completed') {
      markCompletedNow();
    } else if (clamped > 0) {
      ensureStartedStatus();
    }
  };

  const handleSelectBookEdition = (ed: HardcoverEditionInfo) => {
    setEditionId(ed.id);
    if (ed.pages && ed.pages > 0) setTotalPages(ed.pages);
    setEditionFormat(ed.editionFormat || ed.readingFormat);
    setIsbn(ed.isbn13 || ed.isbn10 || undefined);
    if (ed.coverUrl) setResolvedPosterPath(ed.coverUrl);
  };

  const handleAudiobookSecondsChange = (nextSec: number) => {
    const clamped =
      totalAudioSeconds && totalAudioSeconds > 0
        ? Math.max(0, Math.min(totalAudioSeconds, Math.floor(nextSec)))
        : Math.max(0, Math.floor(nextSec));
    setListenedSeconds(clamped);
    if (
      totalAudioSeconds &&
      totalAudioSeconds > 0 &&
      clamped >= totalAudioSeconds &&
      status !== 'completed'
    ) {
      markCompletedNow();
    } else if (clamped > 0) {
      ensureStartedStatus();
    }
  };

  const handleSelectAudiobookEdition = (ed: HardcoverEditionInfo) => {
    setEditionId(ed.id);
    if (ed.audioSeconds && ed.audioSeconds > 0) setTotalAudioSeconds(ed.audioSeconds);
    if (ed.narrators.length > 0) setNarrators(ed.narrators);
    setEditionFormat(ed.editionFormat || ed.readingFormat || 'Audiobook');
    if (ed.coverUrl) setResolvedPosterPath(ed.coverUrl);
  };

  const handleToggleComicIssue = (issue: MetronBaseIssue) => {
    const key = String(issue.id);
    const nextKeys = new Set(readIssueKeys);
    const nextHistory = { ...readIssuesHistory };
    if (nextKeys.has(key)) {
      nextKeys.delete(key);
      delete nextHistory[key];
    } else {
      nextKeys.add(key);
      nextHistory[key] = { completedAt: new Date().toISOString() };
      if (totalIssues && totalIssues > 0 && nextKeys.size >= totalIssues && status !== 'completed') {
        markCompletedNow();
      } else {
        ensureStartedStatus();
      }
    }
    setReadIssueKeys(nextKeys);
    setReadIssuesHistory(nextHistory);
  };

  const handleMarkLoadedComicIssues = () => {
    const nextKeys = new Set(readIssueKeys);
    const nextHistory = { ...readIssuesHistory };
    const nowIso = new Date().toISOString();
    for (const iss of comicIssues) {
      const key = String(iss.id);
      if (!nextKeys.has(key)) {
        nextKeys.add(key);
        nextHistory[key] = { completedAt: nowIso };
      }
    }
    setReadIssueKeys(nextKeys);
    setReadIssuesHistory(nextHistory);
    if (totalIssues && totalIssues > 0 && nextKeys.size >= totalIssues && status !== 'completed') {
      markCompletedNow();
    } else if (nextKeys.size > 0) {
      ensureStartedStatus();
    }
  };

  const handleClearComicIssues = () => {
    setReadIssueKeys(new Set());
    setReadIssuesHistory({});
  };

  const handleMangaChaptersChange = (nextChapters: number) => {
    const clean = Math.max(0, Math.floor(nextChapters));
    setChaptersRead(clean);
    if (clean > 0) ensureStartedStatus();
  };

  const handleMangaVolumesChange = (nextVolumes: number) => {
    const clean = Math.max(0, Math.floor(nextVolumes));
    setVolumesRead(clean);
    if (clean > 0) ensureStartedStatus();
  };

  // Load episodes of a specific season when expanded
  const handleToggleSeasonExpand = (seasonNumber: number) => {
    triggerHaptic('selection');
    if (expandedSeason === seasonNumber) {
      setExpandedSeason(null);
      return;
    }
    setExpandedSeason(seasonNumber);

    if (!episodesBySeason[seasonNumber] && apiKey && mediaType === 'tv') {
      setLoadingSeasonEpisodes((prev) => ({ ...prev, [seasonNumber]: true }));
      TMDBService.getSeasonEpisodes(id, seasonNumber, apiKey)
        .then((episodes) => {
          setEpisodesBySeason((prev) => ({ ...prev, [seasonNumber]: episodes }));
        })
        .finally(() => {
          setLoadingSeasonEpisodes((prev) => ({ ...prev, [seasonNumber]: false }));
        });
    }
  };

  // Toggle single episode watched
  const handleToggleEpisode = (seasonNum: number, episodeNum: number) => {
    triggerHaptic('impact');
    const key = `s${seasonNum}_e${episodeNum}`;
    const willBeWatched = !watchedKeys.has(key);
    const nowIso = new Date().toISOString();

    setWatchedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }

      // Check auto completion
      if (totalEpisodes && next.size >= totalEpisodes && status !== 'completed') {
        setStatus('completed');
        if (!finishedAt) setFinishedAt(getTodayFormatted(dateFormat));
        if (!finishedTime) setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
      } else if (next.size > 0 && (!status || status === 'plan_to_watch')) {
        setStatus('watching');
        if (!startedAt) setStartedAt(getTodayFormatted(dateFormat));
        if (!startedTime) setStartedTime(formatTimeWithSeconds(new Date(), timeFormat));
      }

      return next;
    });

    if (willBeWatched) {
      setWatchedEpisodesHistory((prev) => ({
        ...prev,
        [key]: { completedAt: nowIso },
      }));

      // Check if all episodes of this season are now complete
      const sObj = seasons.find((s) => s.seasonNumber === seasonNum);
      const epCount = sObj?.episodeCount || 0;
      if (epCount > 0) {
        let allWatched = true;
        for (let i = 1; i <= epCount; i++) {
          const k = `s${seasonNum}_e${i}`;
          if (k !== key && !watchedKeys.has(k)) {
            allWatched = false;
            break;
          }
        }
        if (allWatched) {
          setWatchedSeasonsHistory((prev) => ({
            ...prev,
            [seasonNum]: { completedAt: nowIso },
          }));
        }
      }
    } else {
      setWatchedEpisodesHistory((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setWatchedSeasonsHistory((prev) => {
        const next = { ...prev };
        delete next[seasonNum];
        return next;
      });
    }
  };

  // Mark all episodes of a season as watched or clear
  const handleToggleWholeSeason = (seasonNum: number, episodeCount: number) => {
    triggerHaptic('impact');
    let allWatched = true;
    for (let i = 1; i <= episodeCount; i++) {
      if (!watchedKeys.has(`s${seasonNum}_e${i}`)) {
        allWatched = false;
        break;
      }
    }

    const nowIso = new Date().toISOString();

    setWatchedKeys((prev) => {
      const next = new Set(prev);
      for (let i = 1; i <= episodeCount; i++) {
        const key = `s${seasonNum}_e${i}`;
        if (allWatched) {
          next.delete(key);
        } else {
          next.add(key);
        }
      }

      // Auto completion
      if (totalEpisodes && next.size >= totalEpisodes && status !== 'completed') {
        setStatus('completed');
        if (!finishedAt) setFinishedAt(getTodayFormatted(dateFormat));
        if (!finishedTime) setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
      } else if (next.size > 0 && (!status || status === 'plan_to_watch')) {
        setStatus('watching');
        if (!startedAt) setStartedAt(getTodayFormatted(dateFormat));
        if (!startedTime) setStartedTime(formatTimeWithSeconds(new Date(), timeFormat));
      }

      return next;
    });

    if (allWatched) {
      setWatchedEpisodesHistory((prev) => {
        const next = { ...prev };
        for (let i = 1; i <= episodeCount; i++) {
          delete next[`s${seasonNum}_e${i}`];
        }
        return next;
      });
      setWatchedSeasonsHistory((prev) => {
        const next = { ...prev };
        delete next[seasonNum];
        return next;
      });
    } else {
      setWatchedEpisodesHistory((prev) => {
        const next = { ...prev };
        for (let i = 1; i <= episodeCount; i++) {
          const k = `s${seasonNum}_e${i}`;
          if (!next[k]) {
            next[k] = { completedAt: nowIso };
          }
        }
        return next;
      });
      setWatchedSeasonsHistory((prev) => ({
        ...prev,
        [seasonNum]: { completedAt: nowIso },
      }));
    }
  };

  // Master episode counter: increment next unwatched episode
  const handleIncrementNextEpisode = () => {
    triggerHaptic('impact');
    const regularList = seasons.filter((s) => s.seasonNumber > 0);
    const targetSeasons = regularList.length > 0 ? regularList : (seasons.length > 0 ? seasons : [{ seasonNumber: 1, episodeCount: totalEpisodes || 999, name: 'Season 1' }]);
    const nowIso = new Date().toISOString();
    setWatchedKeys((prev) => {
      const next = new Set(prev);
      for (const s of targetSeasons) {
        for (let e = 1; e <= s.episodeCount; e++) {
          const key = `s${s.seasonNumber}_e${e}`;
          if (!next.has(key)) {
            next.add(key);
            setWatchedEpisodesHistory((h) => ({ ...h, [key]: { completedAt: nowIso } }));
            let regularWatched = 0;
            next.forEach((k) => {
              if (!k.startsWith('s0_')) regularWatched++;
            });
            if (totalEpisodes && regularWatched >= totalEpisodes && status !== 'completed') {
              setStatus('completed');
              if (!finishedAt) setFinishedAt(getTodayFormatted(dateFormat));
              if (!finishedTime) setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
            } else if (!status || status === 'plan_to_watch') {
              setStatus('watching');
              if (!startedAt) setStartedAt(getTodayFormatted(dateFormat));
              if (!startedTime) setStartedTime(formatTimeWithSeconds(new Date(), timeFormat));
            }
            return next;
          }
        }
      }
      return next;
    });
  };

  // Master episode counter: decrement last watched episode
  const handleDecrementLastEpisode = () => {
    triggerHaptic('selection');
    const regularList = seasons.filter((s) => s.seasonNumber > 0);
    const targetSeasons = regularList.length > 0 ? regularList : (seasons.length > 0 ? seasons : [{ seasonNumber: 1, episodeCount: totalEpisodes || 999, name: 'Season 1' }]);
    setWatchedKeys((prev) => {
      const next = new Set(prev);
      for (let si = targetSeasons.length - 1; si >= 0; si--) {
        const s = targetSeasons[si];
        for (let e = s.episodeCount; e >= 1; e--) {
          const key = `s${s.seasonNumber}_e${e}`;
          if (next.has(key)) {
            next.delete(key);
            setWatchedEpisodesHistory((h) => {
              const nh = { ...h };
              delete nh[key];
              return nh;
            });
            setWatchedSeasonsHistory((sh) => {
              const nsh = { ...sh };
              delete nsh[s.seasonNumber];
              return nsh;
            });
            return next;
          }
        }
      }
      return next;
    });
  };

  // Mark entire show as watched (regular seasons)
  const handleMarkEntireShowWatched = () => {
    triggerHaptic('success');
    const regularList = seasons.filter((s) => s.seasonNumber > 0);
    const targetSeasons = regularList.length > 0 ? regularList : (seasons.length > 0 ? seasons : [{ seasonNumber: 1, episodeCount: totalEpisodes || 999, name: 'Season 1' }]);
    const next = new Set<string>();
    const nowIso = new Date().toISOString();
    // Preserve any existing specials that were already marked watched
    watchedKeys.forEach((k) => {
      if (k.startsWith('s0_')) next.add(k);
    });
    for (const s of targetSeasons) {
      for (let e = 1; e <= s.episodeCount; e++) {
        next.add(`s${s.seasonNumber}_e${e}`);
      }
    }
    setWatchedKeys(next);
    setWatchedEpisodesHistory((prev) => {
      const nh = { ...prev };
      for (const s of targetSeasons) {
        for (let e = 1; e <= s.episodeCount; e++) {
          const k = `s${s.seasonNumber}_e${e}`;
          if (!nh[k]) nh[k] = { completedAt: nowIso };
        }
      }
      return nh;
    });
    setWatchedSeasonsHistory((prev) => {
      const nsh = { ...prev };
      for (const s of targetSeasons) {
        if (!nsh[s.seasonNumber]) nsh[s.seasonNumber] = { completedAt: nowIso };
      }
      return nsh;
    });
    setStatus('completed');
    if (!finishedAt) setFinishedAt(getTodayFormatted(dateFormat));
    if (!finishedTime) setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
  };

  // Reset all watched episodes
  const handleResetAllEpisodes = () => {
    triggerHaptic('warning');
    setWatchedKeys(new Set<string>());
    setWatchedEpisodesHistory({});
    setWatchedSeasonsHistory({});
    if (status === 'completed') {
      setStatus('watching');
      setIsAlsoPlanned(false);
      setFinishedAt('');
      setFinishedTime('');
    }
  };

  // TV Show fresh rewatch flow
  const handleStartTvRewatch = () => {
    const dualQueueNote = isAlsoPlanned
      ? ' It will also clear the Plan to Watch queue flag while you are watching.'
      : '';
    Alert.alert(
      'Start New Rewatch Run',
      `Starting a rewatch will increment your total rewatch count to ${rewatchCount + 1} and reset your current watched episodes to 0 so you can track your new run from Episode 1.${dualQueueNote}\n\nYour score, reviews, and completion history are preserved. Ready to begin?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Start Rewatch',
          style: 'default',
          onPress: () => {
            triggerHaptic('success');
            setRewatchCount((c) => c + 1);
            setIsAlsoPlanned(false);
            setStatus('watching');
            setWatchedKeys(new Set<string>());
            setWatchedEpisodesHistory({});
            setWatchedSeasonsHistory({});
            setStartedAt(getTodayFormatted(dateFormat));
            setStartedTime(formatTimeWithSeconds(new Date(), timeFormat));
            setFinishedAt('');
            setFinishedTime('');
          },
        },
      ]
    );
  };

  // Movie fresh rewatch flow
  const handleStartMovieRewatch = () => {
    const dualQueueNote = isAlsoPlanned
      ? ' It will also clear the Plan to Watch queue flag while you are watching.'
      : '';
    Alert.alert(
      'Start Movie Rewatch',
      `Starting a rewatch will increment your rewatch count to ${rewatchCount + 1} and reset watched minutes to 0m so you can track your rewatch run.${dualQueueNote}\n\nYour score and review are preserved. Ready to begin?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Start Rewatch',
          style: 'default',
          onPress: () => {
            triggerHaptic('success');
            setRewatchCount((c) => c + 1);
            setIsAlsoPlanned(false);
            setStatus('watching');
            setMinutesWatched(0);
            setSecondsWatched(0);
            setStartedAt(getTodayFormatted(dateFormat));
            setStartedTime(formatTimeWithSeconds(new Date(), timeFormat));
            setFinishedAt('');
            setFinishedTime('');
          },
        },
      ]
    );
  };

  // Rewatch counter + button: upgrades Plan to Watch titles seamlessly to Completed + Plan
  const handleIncrementRewatch = () => {
    triggerHaptic('selection');
    setRewatchCount((c) => c + 1);
    if (status === 'plan_to_watch') {
      setStatus('completed');
      setIsAlsoPlanned(true);
      if (!finishedAt) setFinishedAt(getTodayFormatted(dateFormat));
      if (!finishedTime) setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
      if (mediaType === 'tv') {
        handleMarkEntireShowWatched();
      } else if (mediaType === 'movie' && runtimeMinutes) {
        setMinutesWatched(runtimeMinutes);
        setSecondsWatched(runtimeMinutes * 60);
      } else if (mediaType === 'book' && totalPages) {
        setPagesRead(totalPages);
      } else if (mediaType === 'audiobook' && totalAudioSeconds) {
        setListenedSeconds(totalAudioSeconds);
      } else if (mediaType === 'manga') {
        if (totalChapters) setChaptersRead(totalChapters);
        if (totalVolumes) setVolumesRead(totalVolumes);
      }
    } else if (!status) {
      setStatus('completed');
      if (!finishedAt) setFinishedAt(getTodayFormatted(dateFormat));
      if (!finishedTime) setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
      if (mediaType === 'tv') {
        handleMarkEntireShowWatched();
      } else if (mediaType === 'movie' && runtimeMinutes) {
        setMinutesWatched(runtimeMinutes);
        setSecondsWatched(runtimeMinutes * 60);
      } else if (mediaType === 'book' && totalPages) {
        setPagesRead(totalPages);
      } else if (mediaType === 'audiobook' && totalAudioSeconds) {
        setListenedSeconds(totalAudioSeconds);
      } else if (mediaType === 'manga') {
        if (totalChapters) setChaptersRead(totalChapters);
        if (totalVolumes) setVolumesRead(totalVolumes);
      }
    }
  };

  // 1-tap finish for a title queued under Completed + Plan
  const handleCompletePlannedRewatch = () => {
    triggerHaptic('success');
    setRewatchCount((c) => c + 1);
    setIsAlsoPlanned(false);
    setStatus('completed');
    if (mediaType === 'tv') {
      handleMarkEntireShowWatched();
    } else if (mediaType === 'movie' && runtimeMinutes) {
      setMinutesWatched(runtimeMinutes);
      setSecondsWatched(runtimeMinutes * 60);
    }
    setFinishedAt(getTodayFormatted(dateFormat));
    setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
  };

  // Status Change with Date and Progress Sync
  const handleStatusChange = (newStatus: MediaStatus) => {
    triggerHaptic('selection');
    const prevStatus = status;
    setStatus(newStatus);

    if (newStatus === 'on_hold') {
      if (prevStatus !== 'on_hold' && !onHoldStartedAt) {
        const nowIso = new Date().toISOString();
        setOnHoldStartedAt(nowIso);
        setHoldRangeStart(formatDateInput(nowIso, dateFormat));
        setHoldRangeEnd(getTodayFormatted(dateFormat));
        const d = new Date(nowIso);
        setHoldCalendarMonth(d.getMonth());
        setHoldCalendarYear(d.getFullYear());
      }
    } else if (prevStatus === 'on_hold') {
      if (onHoldStartedAt) {
        const diff = Math.max(0, getDaysDifference(onHoldStartedAt, new Date().toISOString()) || 0);
        setOnHoldDays((prev) => prev + diff);
        setOnHoldStartedAt(null);
      }
    }

    if (newStatus === 'completed') {
      if (!finishedAt) setFinishedAt(getTodayFormatted(dateFormat));
      if (!finishedTime) setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
      if (mediaType === 'tv') {
        handleMarkEntireShowWatched();
      } else if (mediaType === 'movie' && runtimeMinutes) {
        setMinutesWatched(runtimeMinutes);
        setSecondsWatched(runtimeMinutes * 60);
      } else if (mediaType === 'book' && totalPages) {
        setPagesRead(totalPages);
      } else if (mediaType === 'audiobook' && totalAudioSeconds) {
        setListenedSeconds(totalAudioSeconds);
      } else if (mediaType === 'manga') {
        if (totalChapters) setChaptersRead(totalChapters);
        if (totalVolumes) setVolumesRead(totalVolumes);
      }
    } else {
      setIsAlsoPlanned(false);
      if (newStatus === 'watching') {
        if (!startedAt) setStartedAt(getTodayFormatted(dateFormat));
        if (!startedTime) setStartedTime(formatTimeWithSeconds(new Date(), timeFormat));
        if (prevStatus === 'completed') {
          setFinishedAt('');
          setFinishedTime('');
        }
      } else {
        if (prevStatus === 'completed') {
          setFinishedAt('');
          setFinishedTime('');
        }
      }
    }
  };

  // Status Button Press with Dual Completed + Plan support for Movies & TV
  const handleStatusButtonPress = (st: MediaStatus) => {
    const isDualActive = status === 'completed' && isAlsoPlanned;

    // Case 1: Already in dual state (Completed + Plan to Watch)
    if (isDualActive) {
      if (st === 'completed') {
        // Remove Completed -> leaves only Plan to Watch
        triggerHaptic('selection');
        setStatus('plan_to_watch');
        setIsAlsoPlanned(false);
        setFinishedAt('');
        setFinishedTime('');
        return;
      }
      if (st === 'plan_to_watch') {
        // Remove Plan to Watch -> leaves only Completed
        triggerHaptic('selection');
        setIsAlsoPlanned(false);
        return;
      }
      // Any other status (Watching, On-Hold, Dropped) clears dual and switches cleanly
      handleStatusChange(st);
      return;
    }

    // Case 2: On Completed (not dual)
    if (status === 'completed') {
      if (st === 'plan_to_watch') {
        // Activate dual state
        triggerHaptic('selection');
        setIsAlsoPlanned(true);
        return;
      }
      if (st === 'completed') {
        triggerHaptic('selection');
        return;
      }
      handleStatusChange(st);
      return;
    }

    // Case 3: On Plan to Watch (not dual)
    if (status === 'plan_to_watch') {
      if (st === 'completed') {
        // Activate dual state
        triggerHaptic('selection');
        setStatus('completed');
        setIsAlsoPlanned(true);
        if (!finishedAt) setFinishedAt(getTodayFormatted(dateFormat));
        if (!finishedTime) setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
        if (mediaType === 'tv') {
          handleMarkEntireShowWatched();
        } else if (mediaType === 'movie' && runtimeMinutes) {
          setMinutesWatched(runtimeMinutes);
          setSecondsWatched(runtimeMinutes * 60);
        } else if (mediaType === 'book' && totalPages) {
          setPagesRead(totalPages);
        } else if (mediaType === 'audiobook' && totalAudioSeconds) {
          setListenedSeconds(totalAudioSeconds);
        } else if (mediaType === 'manga') {
          if (totalChapters) setChaptersRead(totalChapters);
          if (totalVolumes) setVolumesRead(totalVolumes);
        }
        return;
      }
      if (st === 'plan_to_watch') {
        triggerHaptic('selection');
        return;
      }
      handleStatusChange(st);
      return;
    }

    // Normal single status change
    handleStatusChange(st);
  };

  // Movie minutes/seconds watched change
  const handleSecondsChange = (newTotalSeconds: number) => {
    triggerHaptic('selection');
    const maxSec = runtimeMinutes && runtimeMinutes > 0 ? runtimeMinutes * 60 : 999 * 60;
    const clampedSec = Math.max(0, Math.min(Math.floor(newTotalSeconds), maxSec));
    const derivedMins = Math.floor(clampedSec / 60);
    setSecondsWatched(clampedSec);
    setMinutesWatched(derivedMins);

    if (runtimeMinutes && clampedSec >= runtimeMinutes * 60 && status !== 'completed') {
      setStatus('completed');
      if (!finishedAt) setFinishedAt(getTodayFormatted(dateFormat));
      if (!finishedTime) setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
    } else if (clampedSec > 0 && (!status || status === 'plan_to_watch')) {
      setStatus('watching');
      if (!startedAt) setStartedAt(getTodayFormatted(dateFormat));
      if (!startedTime) setStartedTime(formatTimeWithSeconds(new Date(), timeFormat));
    }
  };

  const handleMinutesChange = (newVal: number) => {
    handleSecondsChange(newVal * 60);
  };

  const handleSave = () => {
    if (!status) {
      triggerHaptic('warning');
      Alert.alert(
        'Select a Status',
        'Please select a tracking status (such as Watching or Plan to Watch) before adding this item to your list.'
      );
      return;
    }

    const startedIso = combineDateAndTimeToIso(startedAt, startedTime, dateFormat);
    const finishedIso = combineDateAndTimeToIso(finishedAt, finishedTime, dateFormat);

    const record: TrackedItem = {
      id,
      mediaType,
      title,
      posterPath: resolvedPosterPath,
      releaseYear,
      voteAverage,
      overview: resolvedOverview || overview,
      status,
      userScore: score,

      originCountry:
        displayOriginCountry ||
        detailedInfo?.originCountry ||
        existingRecord?.originCountry ||
        (item as any)?.originCountry ||
        (item as any)?.origin_country?.[0] ||
        (typeof (item as any)?.origin_country === 'string' ? (item as any).origin_country : undefined),
      originCountries:
        detailedInfo?.originCountries ||
        existingRecord?.originCountries ||
        (Array.isArray((item as any)?.origin_country) ? (item as any).origin_country : undefined),

      // TV
      currentProgress: mediaType === 'tv' ? watchedEpisodesCount : undefined,
      totalProgress: totalEpisodes || undefined,
      totalEpisodes,
      totalSeasons,
      seasons: seasons.length > 0 ? seasons : undefined,
      watchedEpisodeKeys: mediaType === 'tv' ? Array.from(watchedKeys) : undefined,
      watchedEpisodesHistory:
        mediaType === 'tv' && Object.keys(watchedEpisodesHistory).length > 0
          ? watchedEpisodesHistory
          : undefined,
      watchedSeasonsHistory:
        mediaType === 'tv' && Object.keys(watchedSeasonsHistory).length > 0
          ? watchedSeasonsHistory
          : undefined,
      episodeRatings:
        mediaType === 'tv' && Object.keys(episodeRatings).length > 0
          ? episodeRatings
          : undefined,
      seasonRatings:
        mediaType === 'tv' && Object.keys(seasonRatings).length > 0
          ? seasonRatings
          : undefined,
      isAlsoPlanned: status === 'completed' ? Boolean(isAlsoPlanned) : undefined,

      // Movie
      runtimeMinutes,
      minutesWatched: mediaType === 'movie' ? minutesWatched : undefined,
      secondsWatched: mediaType === 'movie' ? secondsWatched : undefined,
      rewatchCount: rewatchCount > 0 ? rewatchCount : undefined,

      // Rich metadata
      tagline: detailedInfo?.tagline || existingRecord?.tagline,
      genres:
        detailedInfo?.genres && detailedInfo.genres.length > 0
          ? detailedInfo.genres.map((g) => g.name)
          : resolvedGenres.length > 0
          ? resolvedGenres
          : existingRecord?.genres && existingRecord.genres.length > 0
          ? existingRecord.genres
          : discoverItem?.genres && discoverItem.genres.length > 0
          ? discoverItem.genres
          : (item as any)?.genre_ids && Array.isArray((item as any).genre_ids)
          ? ((item as any).genre_ids as number[]).map((gid) => TMDB_GENRE_MAP[gid]).filter(Boolean)
          : undefined,
      genre_ids:
        (item as any)?.genre_ids ||
        existingRecord?.genre_ids ||
        (detailedInfo?.genres ? detailedInfo.genres.map((g) => g.id) : undefined),
      studios: detailedInfo?.studios
        ? detailedInfo.studios.map((s) => s.name)
        : existingRecord?.studios,
      creators: detailedInfo?.creators
        ? detailedInfo.creators.map((c) => c.name)
        : existingRecord?.creators,
      watchProviders: detailedInfo?.watchProviders || existingRecord?.watchProviders,

      // Dates
      addedAt,
      startedAt: startedIso,
      finishedAt: finishedIso,
      onHoldStartedAt: status === 'on_hold' ? (onHoldStartedAt || new Date().toISOString()) : null,
      onHoldDays: onHoldDays > 0 ? onHoldDays : undefined,
      lastWatchedAt: new Date().toISOString(),
      lastSyncedAt: existingRecord?.lastSyncedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),

      // Regional Release & Air Dates
      releaseDate:
        detailedInfo?.releaseDate ||
        (typeof releaseDate === 'string' ? releaseDate : undefined) ||
        existingRecord?.releaseDate,
      regionalReleaseDate:
        detailedInfo?.regionalReleaseDate || existingRecord?.regionalReleaseDate,
      regionalReleaseType:
        detailedInfo?.regionalReleaseType || existingRecord?.regionalReleaseType,
      nextAirDate: detailedInfo?.nextAirDate || existingRecord?.nextAirDate,
      nextEpisode: detailedInfo?.nextEpisode || existingRecord?.nextEpisode,

      // Release Alert Configuration
      reminder: reminderConfig,

      // Book, Audiobook, Comic & Manga metadata
      authors: authors.length > 0 ? authors : existingRecord?.authors ?? discoverItem?.authors,
      narrators:
        mediaType === 'audiobook'
          ? narrators.length > 0
            ? narrators
            : existingRecord?.narrators ?? discoverItem?.narrators
          : undefined,
      pagesRead: mediaType === 'book' ? pagesRead : undefined,
      totalPages:
        mediaType === 'book'
          ? totalPages
          : existingRecord?.totalPages ?? discoverItem?.totalPages,
      listenedSeconds: mediaType === 'audiobook' ? listenedSeconds : undefined,
      totalAudioSeconds:
        mediaType === 'audiobook'
          ? totalAudioSeconds
          : existingRecord?.totalAudioSeconds ?? discoverItem?.totalAudioSeconds,
      editionId: editionId ?? existingRecord?.editionId,
      editionFormat: editionFormat ?? existingRecord?.editionFormat,
      isbn: isbn ?? existingRecord?.isbn,
      seriesId: seriesId ?? existingRecord?.seriesId ?? discoverItem?.seriesId ?? undefined,
      seriesName: seriesName ?? existingRecord?.seriesName ?? discoverItem?.seriesName,
      seriesPosition:
        seriesPosition ?? existingRecord?.seriesPosition ?? discoverItem?.seriesPosition,
      seriesBooksCount:
        seriesBooksCount ?? existingRecord?.seriesBooksCount ?? discoverItem?.seriesBooksCount,
      publisher: publisher ?? existingRecord?.publisher ?? discoverItem?.publisher,
      comicCategory: comicCategory ?? existingRecord?.comicCategory ?? discoverItem?.comicCategory,
      totalIssues:
        mediaType === 'comic'
          ? totalIssues
          : existingRecord?.totalIssues ?? discoverItem?.totalIssues,
      readIssueKeys: mediaType === 'comic' ? Array.from(readIssueKeys) : undefined,
      readIssuesHistory:
        mediaType === 'comic' && Object.keys(readIssuesHistory).length > 0
          ? readIssuesHistory
          : undefined,
      issueRatings:
        mediaType === 'comic' && Object.keys(issueRatings).length > 0 ? issueRatings : undefined,
      comicVolume: comicVolume ?? existingRecord?.comicVolume ?? discoverItem?.comicVolume,
      chaptersRead: mediaType === 'manga' ? chaptersRead : undefined,
      totalChapters:
        mediaType === 'manga'
          ? totalChapters
          : existingRecord?.totalChapters ?? discoverItem?.totalChapters,
      volumesRead: mediaType === 'manga' ? volumesRead : undefined,
      totalVolumes:
        mediaType === 'manga'
          ? totalVolumes
          : existingRecord?.totalVolumes ?? discoverItem?.totalVolumes,
      mangaType: mangaType ?? existingRecord?.mangaType ?? discoverItem?.mangaType,
      mangaStatus: mangaStatus ?? existingRecord?.mangaStatus ?? discoverItem?.mangaStatus,
      externalUrl: externalUrl ?? existingRecord?.externalUrl ?? discoverItem?.externalUrl,

      notes: notes.trim(),
    };
    triggerHaptic('success');
    onSave(record);
    onClose();
  };

  const handleRemove = () => {
    Alert.alert(
      'Remove from List',
      `Are you sure you want to remove "${title}" from your list?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            triggerHaptic('warning');
            if (onRemove) onRemove(id, mediaType);
            onClose();
          },
        },
      ]
    );
  };

  const posterUrl = getMediaCoverUrl(resolvedPosterPath, 'w342');
  const currentScoreLabel =
    MAL_SCORES.find((s) => s.score === score)?.label || 'Select Score';
  const startedIsoForLabel = combineDateAndTimeToIso(startedAt, startedTime, dateFormat);
  const finishedIsoForLabel = combineDateAndTimeToIso(finishedAt, finishedTime, dateFormat);
  const currentOngoingHoldDays = useMemo(() => {
    if (status !== 'on_hold' || !onHoldStartedAt) return 0;
    return Math.max(0, getDaysDifference(onHoldStartedAt, new Date().toISOString()) || 0);
  }, [status, onHoldStartedAt]);
  const effectivePausedDays = onHoldDays + currentOngoingHoldDays;
  const durationLabel = getDurationLabel(
    startedIsoForLabel,
    finishedIsoForLabel,
    status,
    effectivePausedDays
  );

  const daysInHoldMonth = useMemo(() => {
    return new Date(holdCalendarYear, holdCalendarMonth + 1, 0).getDate();
  }, [holdCalendarYear, holdCalendarMonth]);

  const firstDayWeekdayHoldMonth = useMemo(() => {
    return (new Date(holdCalendarYear, holdCalendarMonth, 1).getDay() + 6) % 7;
  }, [holdCalendarYear, holdCalendarMonth]);

  const startIsoShort = useMemo(() => {
    return holdRangeStart ? parseFormattedDateToIso(holdRangeStart, dateFormat)?.slice(0, 10) : null;
  }, [holdRangeStart, dateFormat]);

  const endIsoShort = useMemo(() => {
    return holdRangeEnd ? parseFormattedDateToIso(holdRangeEnd, dateFormat)?.slice(0, 10) : null;
  }, [holdRangeEnd, dateFormat]);

  const todayIsoShort = useMemo(() => {
    return new Date().toISOString().slice(0, 10);
  }, []);

  const handleHoldPrevMonth = () => {
    triggerHaptic('selection');
    if (holdCalendarMonth === 0) {
      setHoldCalendarMonth(11);
      setHoldCalendarYear((y) => y - 1);
    } else {
      setHoldCalendarMonth((m) => m - 1);
    }
  };

  const handleHoldNextMonth = () => {
    triggerHaptic('selection');
    if (holdCalendarMonth === 11) {
      setHoldCalendarMonth(0);
      setHoldCalendarYear((y) => y + 1);
    } else {
      setHoldCalendarMonth((m) => m + 1);
    }
  };

  const handleSelectHoldDay = (day: number) => {
    triggerHaptic('selection');
    const dateObj = new Date(holdCalendarYear, holdCalendarMonth, day, 12, 0, 0);
    const formatted = formatDate(dateObj, dateFormat);
    const iso = dateObj.toISOString();

    if (activeHoldTarget === 'start') {
      setHoldRangeStart(formatted);
      if (status === 'on_hold') {
        setOnHoldStartedAt(iso);
      }
      if (holdRangeEnd) {
        const endIso = parseFormattedDateToIso(holdRangeEnd, dateFormat);
        if (endIso && endIso < iso) {
          setHoldRangeEnd('');
          setActiveHoldTarget('end');
        } else if (endIso) {
          const diff = getDaysDifference(iso, endIso);
          if (diff !== null) setOnHoldDays(diff);
          setActiveHoldTarget('end');
        } else {
          setActiveHoldTarget('end');
        }
      } else {
        setActiveHoldTarget('end');
      }
    } else {
      // activeHoldTarget === 'end'
      if (holdRangeStart) {
        const startIso = parseFormattedDateToIso(holdRangeStart, dateFormat);
        if (startIso && iso < startIso) {
          // Earlier than start: make this the new start
          setHoldRangeStart(formatted);
          if (status === 'on_hold') {
            setOnHoldStartedAt(iso);
          }
          setHoldRangeEnd('');
          setActiveHoldTarget('end');
        } else if (startIso) {
          setHoldRangeEnd(formatted);
          const diff = getDaysDifference(startIso, iso);
          if (diff !== null) setOnHoldDays(diff);
          setActiveHoldTarget('start');
        }
      } else {
        setHoldRangeStart(formatted);
        if (status === 'on_hold') {
          setOnHoldStartedAt(iso);
        }
        setActiveHoldTarget('end');
      }
    }
  };

  const handleApplyHoldPreset = (days: number) => {
    triggerHaptic('selection');
    const endObj = new Date();
    const startObj = new Date();
    startObj.setDate(endObj.getDate() - days);

    const startFormatted = formatDate(startObj, dateFormat);
    const endFormatted = formatDate(endObj, dateFormat);
    setHoldRangeStart(startFormatted);
    setHoldRangeEnd(endFormatted);
    setHoldCalendarMonth(startObj.getMonth());
    setHoldCalendarYear(startObj.getFullYear());
    setOnHoldDays(days);
    if (status === 'on_hold') {
      setOnHoldStartedAt(startObj.toISOString());
    }
  };

  const handleClearHoldDates = () => {
    triggerHaptic('selection');
    setHoldRangeStart('');
    setHoldRangeEnd('');
    setOnHoldDays(0);
    setActiveHoldTarget('start');
  };

  // Check if specials exist in seasons list
  const hasSpecials = useMemo(() => {
    return seasons.some((s) => s.seasonNumber === 0);
  }, [seasons]);

  // Display seasons (respecting local/global showSeasonSpecials toggle)
  const displaySeasons: SeasonInfo[] = useMemo(() => {
    if (seasons.length === 0) {
      return totalEpisodes
        ? [{ seasonNumber: 1, episodeCount: totalEpisodes, name: 'Season 1' }]
        : [];
    }
    return localShowSpecials ? seasons : seasons.filter((s) => s.seasonNumber > 0);
  }, [seasons, totalEpisodes, localShowSpecials]);

  const rawCastList = detailedInfo?.cast || [];

  const effectiveMovieDate =
    detailedInfo?.regionalReleaseDate ||
    (existingRecord as TrackedItem)?.regionalReleaseDate ||
    detailedInfo?.releaseDate ||
    (existingRecord as TrackedItem)?.releaseDate ||
    (typeof releaseDate === 'string' ? releaseDate : undefined);

  const movieCountdown = useMemo(() => {
    if (!effectiveMovieDate || !remindersEnabled || mediaType !== 'movie') return null;
    const info = getCountdownInfo(effectiveMovieDate, selectedTimezone);
    return info.isUpcoming ? info : null;
  }, [effectiveMovieDate, remindersEnabled, mediaType, selectedTimezone]);

  const effectiveTvNextAirDate =
    detailedInfo?.nextAirDate ||
    (existingRecord as TrackedItem)?.nextAirDate ||
    detailedInfo?.nextEpisode?.airDate ||
    (existingRecord as TrackedItem)?.nextEpisode?.airDate;

  const tvNextEpisode =
    detailedInfo?.nextEpisode ||
    (existingRecord as TrackedItem)?.nextEpisode;

  const tvCountdown = useMemo(() => {
    if (!effectiveTvNextAirDate || !remindersEnabled || mediaType !== 'tv') return null;
    const info = getCountdownInfo(effectiveTvNextAirDate, selectedTimezone);
    return info.isUpcoming ? info : null;
  }, [effectiveTvNextAirDate, remindersEnabled, mediaType, selectedTimezone]);

  const countdownProviders = useMemo(() => {
    if (!detailedInfo?.watchProviders) return [];
    const reg =
      detailedInfo.watchProviders[activeStreamRegion] ||
      detailedInfo.watchProviders[selectedRegion] ||
      detailedInfo.watchProviders['US'];
    if (!reg) return [];
    const providers = [...(reg.flatrate || []), ...(reg.free || [])];
    const seen = new Set<number>();
    const unique: WatchProvider[] = [];
    for (const p of providers) {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        unique.push(p);
      }
    }
    return unique;
  }, [detailedInfo, activeStreamRegion, selectedRegion]);

  const effectiveStatusForAlert = status || existingRecord?.status || 'plan_to_watch';
  const isStatusAlertEnabled =
    Boolean(notificationStatuses[effectiveStatusForAlert]) ||
    Boolean(
      effectiveStatusForAlert === 'completed' &&
        isAlsoPlanned &&
        notificationStatuses.plan_to_watch
    );

  const isReminderActive =
    reminderConfig !== undefined
      ? Boolean(reminderConfig.enabled)
      : Boolean((existingRecord || status) && deviceNotificationsEnabled && isStatusAlertEnabled);

  const handleSaveReminder = (config: ItemReminderConfig) => {
    setReminderConfig(config);
    const savedEpisodeRatings =
      mediaType === 'tv' && Object.keys(episodeRatings).length > 0 ? episodeRatings : undefined;
    const savedSeasonRatings =
      mediaType === 'tv' && Object.keys(seasonRatings).length > 0 ? seasonRatings : undefined;
    if (existingRecord) {
      const updated: TrackedItem = {
        ...existingRecord,
        status: status || existingRecord.status,
        episodeRatings: savedEpisodeRatings,
        seasonRatings: savedSeasonRatings,
        isAlsoPlanned: (status || existingRecord.status) === 'completed' ? Boolean(isAlsoPlanned) : undefined,
        releaseDate:
          detailedInfo?.releaseDate ||
          existingRecord.releaseDate ||
          effectiveMovieDate,
        regionalReleaseDate:
          detailedInfo?.regionalReleaseDate || existingRecord.regionalReleaseDate,
        regionalReleaseType:
          detailedInfo?.regionalReleaseType || existingRecord.regionalReleaseType,
        nextAirDate:
          detailedInfo?.nextAirDate ||
          existingRecord.nextAirDate ||
          effectiveTvNextAirDate,
        nextEpisode:
          detailedInfo?.nextEpisode ||
          existingRecord.nextEpisode ||
          tvNextEpisode,
        reminder: config,
        updatedAt: new Date().toISOString(),
      };
      onSave(updated);
    } else {
      const nextStatus = status || 'plan_to_watch';
      if (!status) setStatus('plan_to_watch');
      const record: TrackedItem = {
        id,
        mediaType,
        title,
        posterPath: posterPath || null,
        releaseYear: releaseYear || undefined,
        voteAverage: voteAverage || undefined,
        overview: ('overview' in item && item.overview) || detailedInfo?.tagline || '',
        status: nextStatus,
        userScore: score,
        totalEpisodes: totalEpisodes || undefined,
        totalSeasons: totalSeasons || undefined,
        episodeRatings: savedEpisodeRatings,
        seasonRatings: savedSeasonRatings,
        runtimeMinutes: runtimeMinutes || undefined,
        isAlsoPlanned: nextStatus === 'completed' ? Boolean(isAlsoPlanned) : undefined,
        addedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        releaseDate: effectiveMovieDate,
        regionalReleaseDate: detailedInfo?.regionalReleaseDate,
        regionalReleaseType: detailedInfo?.regionalReleaseType,
        nextAirDate: effectiveTvNextAirDate,
        nextEpisode: tvNextEpisode,
        reminder: config,
      };
      onSave(record);
    }
  };

  const handleRemoveReminder = () => {
    const disabledConfig: ItemReminderConfig = {
      enabled: false,
      timing: reminderConfig?.timing ?? 'both',
      daysAhead: reminderConfig?.daysAhead ?? 1,
      hour: reminderConfig?.hour ?? 9,
      minute: reminderConfig?.minute ?? 0,
    };
    setReminderConfig(disabledConfig);
    if (existingRecord) {
      const savedEpisodeRatings =
        mediaType === 'tv' && Object.keys(episodeRatings).length > 0 ? episodeRatings : undefined;
      const savedSeasonRatings =
        mediaType === 'tv' && Object.keys(seasonRatings).length > 0 ? seasonRatings : undefined;
      const updated: TrackedItem = {
        ...existingRecord,
        status: status || existingRecord.status,
        episodeRatings: savedEpisodeRatings,
        seasonRatings: savedSeasonRatings,
        isAlsoPlanned: (status || existingRecord.status) === 'completed' ? Boolean(isAlsoPlanned) : undefined,
        releaseDate:
          detailedInfo?.releaseDate ||
          existingRecord.releaseDate ||
          effectiveMovieDate,
        regionalReleaseDate:
          detailedInfo?.regionalReleaseDate || existingRecord.regionalReleaseDate,
        regionalReleaseType:
          detailedInfo?.regionalReleaseType || existingRecord.regionalReleaseType,
        nextAirDate:
          detailedInfo?.nextAirDate ||
          existingRecord.nextAirDate ||
          effectiveTvNextAirDate,
        nextEpisode:
          detailedInfo?.nextEpisode ||
          existingRecord.nextEpisode ||
          tvNextEpisode,
        reminder: disabledConfig,
        updatedAt: new Date().toISOString(),
      };
      onSave(updated);
    }
  };

  // 1. Media Summary Info
  const renderMediaSummary = () => (
    <>
          <View style={[styles.mediaSummary, { borderBottomColor: colors.divider }]}>
            <View
              style={[
                styles.posterWrapper,
                {
                  width: Math.round(60 * posterScale),
                  height: Math.round(90 * posterScale),
                  backgroundColor: colors.cardBorder,
                },
              ]}>
              {posterUrl ? (
                <Image source={{ uri: posterUrl }} style={styles.poster} contentFit="cover" />
              ) : (
                <View style={[styles.poster, styles.posterFallback]}>
                  <Ionicons
                    name={MEDIA_TYPE_META[mediaType]?.iconName || 'film-outline'}
                    size={24 * textScale}
                    color={colors.textSecondary}
                  />
                </View>
              )}
            </View>

            <View style={styles.summaryDetails}>
              <View style={styles.titleRow}>
                <Text
                  style={[styles.mediaTitle, { color: colors.text, fontSize: Math.round(16 * headerScale) }]}
                  numberOfLines={2}
                  selectable={true}>
                  {title}
                </Text>
                <View style={styles.headerActions}>
                  {syncFeedback ? (
                    <View style={[styles.syncFeedbackBadge, { backgroundColor: colors.primaryBg }]}>
                      <Text style={[styles.syncFeedbackText, { color: colors.primary, fontSize: 10 * textScale }]}>{syncFeedback}</Text>
                    </View>
                  ) : null}
                  {apiKey && isTmdbMediaType(mediaType) ? (
                    <Pressable
                      onPress={handleSyncTMDB}
                      style={[styles.syncButton, { backgroundColor: colors.inputBg }]}
                      disabled={isSyncing}
                      hitSlop={8}>
                      {isSyncing ? (
                        <ActivityIndicator size="small" color={colors.primary} />
                      ) : (
                        <Ionicons name="cloud-download-outline" size={19 * textScale} color={colors.primary} />
                      )}
                    </Pressable>
                  ) : null}
                  <Pressable onPress={onClose} style={styles.closeButton} hitSlop={8}>
                    <Ionicons name="close" size={20 * textScale} color={colors.textSecondary} />
                  </Pressable>
                </View>
              </View>

              <View style={styles.metaBadgeRow}>
                <View style={[styles.typeTag, { backgroundColor: colors.primaryBg }]}>
                  <Text style={[styles.typeTagText, { color: colors.primary, fontSize: 9 * textScale }]}>
                    {(MEDIA_TYPE_META[mediaType]?.shortLabel || mediaType).toUpperCase()}
                  </Text>
                </View>

                {mediaType === 'tv' && (totalEpisodes || totalSeasons) ? (
                  <Text style={[styles.metaText, { color: colors.textSecondary, fontSize: 12 * textScale }]} selectable={true}>
                    {totalEpisodes ? `${totalEpisodes} eps` : ''}
                    {totalEpisodes && totalSeasons ? ' • ' : ''}
                    {totalSeasons ? `${totalSeasons} season${totalSeasons > 1 ? 's' : ''}` : ''}
                  </Text>
                ) : null}

                {mediaType === 'movie' && runtimeMinutes ? (
                  <Text style={[styles.metaText, { color: colors.textSecondary, fontSize: 12 * textScale }]} selectable={true}>
                    {formatRuntime(runtimeMinutes)}
                  </Text>
                ) : null}

                {mediaType === 'book' && totalPages ? (
                  <Text style={[styles.metaText, { color: colors.textSecondary, fontSize: 12 * textScale }]} selectable={true}>
                    {totalPages} pgs
                  </Text>
                ) : null}

                {mediaType === 'audiobook' && totalAudioSeconds ? (
                  <Text style={[styles.metaText, { color: colors.textSecondary, fontSize: 12 * textScale }]} selectable={true}>
                    {formatAudioDuration(totalAudioSeconds)}
                  </Text>
                ) : null}

                {mediaType === 'comic' && totalIssues ? (
                  <Text style={[styles.metaText, { color: colors.textSecondary, fontSize: 12 * textScale }]} selectable={true}>
                    {totalIssues} issues
                  </Text>
                ) : null}

                {mediaType === 'manga' && (totalChapters || totalVolumes) ? (
                  <Text style={[styles.metaText, { color: colors.textSecondary, fontSize: 12 * textScale }]} selectable={true}>
                    {totalChapters ? `${totalChapters} ch` : `${totalVolumes} vol`}
                  </Text>
                ) : null}

                {releaseYear ? (
                  <Text style={[styles.metaText, { color: colors.textSecondary, fontSize: 12 * textScale }]} selectable={true}>
                    ({releaseYear})
                  </Text>
                ) : null}

                {displayOriginCountry ? (
                  <CountryOriginBadge
                    countryCode={displayOriginCountry}
                    onPress={
                      isTmdbMediaType(mediaType)
                        ? () => {
                            triggerHaptic('selection');
                            const code = displayOriginCountry.toUpperCase();
                            const name = getCountryName(code) || code;
                            setActiveDiscoverFilter({
                              provider: 'tmdb',
                              mediaType,
                              type: 'country',
                              id: code,
                              name: `${name} (${code})`,
                              code,
                            });
                            onClose();
                            router.navigate('/');
                          }
                        : mediaType === 'manga'
                        ? () => {
                            triggerHaptic('selection');
                            const code = displayOriginCountry.toUpperCase();
                            const name = getCountryName(code) || code;
                            const typeFilter = mangaType || 'Manga';
                            setActiveDiscoverFilter({
                              provider: 'mangaupdates',
                              mediaType: 'manga',
                              type: 'country',
                              id: code,
                              name: `${typeFilter} (${name})`,
                              code: typeFilter,
                            });
                            onClose();
                            router.navigate('/');
                          }
                        : undefined
                    }
                  />
                ) : null}

                {voteAverage ? (
                  <View style={styles.ratingTag}>
                    <Ionicons name="star" size={11 * textScale} color="#f59e0b" />
                    <Text style={[styles.ratingTagText, { fontSize: 11 * textScale }]} selectable={true}>
                      {voteAverage.toFixed(1)}
                    </Text>
                  </View>
                ) : null}

                {completeShowRating && (
                  <View style={styles.completeAvgBadge}>
                    <Text style={[styles.completeAvgBadgeText, { fontSize: 10 * textScale }]} selectable={true}>
                      {completeShowRating.formatted}
                    </Text>
                  </View>
                )}
              </View>

              {movieCountdown && (
                <Pressable
                  style={({ pressed }) => [
                    styles.countdownBanner,
                    { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setShowReminderModal(true);
                  }}>
                  <View style={[styles.countdownIconWrap, { backgroundColor: colors.card }]}>
                    <Ionicons
                      name={isReminderActive ? 'notifications' : 'notifications-outline'}
                      size={18 * textScale}
                      color={colors.primary}
                    />
                  </View>
                  <View style={styles.countdownBannerContent}>
                    <View style={styles.countdownBannerTop}>
                      <Text style={[styles.countdownBannerTitle, { color: colors.text, fontSize: 13 * textScale }]} numberOfLines={1}>
                        {detailedInfo?.regionalReleaseType || 'Release'}: {formatDate(effectiveMovieDate, dateFormat)}
                      </Text>
                      <View style={[styles.countdownPill, { backgroundColor: colors.primary }]}>
                        <Text style={[styles.countdownPillText, { fontSize: 10 * textScale }]}>{movieCountdown.formattedCountdown}</Text>
                      </View>
                    </View>

                    {/* Dynamic streaming provider badges on premiere countdown */}
                    {countdownProviders.length > 0 && (
                      <View style={styles.countdownStreamingRow}>
                        <Text style={[styles.countdownStreamingLabel, { color: colors.textSecondary, fontSize: 10 * textScale }]}>
                          Streaming on:
                        </Text>
                        <View style={styles.countdownProvidersRow}>
                          {countdownProviders.slice(0, 4).map((p) => (
                            <Pressable
                              key={`cd-p-${p.id}`}
                              style={[styles.countdownProviderMiniLogoWrap, { borderColor: colors.cardBorder }]}
                              onPress={() => {
                                triggerHaptic('selection');
                                setSelectedEntity({
                                  type: 'provider',
                                  id: p.id,
                                  name: p.name,
                                  profilePath: p.logoPath,
                                });
                              }}>
                              <Image
                                source={{ uri: TMDBService.getImageUrl(p.logoPath, 'w92') || '' }}
                                style={styles.countdownProviderMiniLogo}
                                contentFit="cover"
                              />
                            </Pressable>
                          ))}
                          {countdownProviders.length > 4 && (
                            <Text style={[styles.countdownMoreText, { color: colors.textMuted, fontSize: 9 * textScale }]}>
                              +{countdownProviders.length - 4}
                            </Text>
                          )}
                        </View>
                      </View>
                    )}

                    <View style={styles.countdownBannerSubRow}>
                      <Text style={[styles.countdownBannerSub, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                        Tap to manage alert
                      </Text>
                      <View
                        style={[
                          styles.reminderStatusPill,
                          { backgroundColor: isReminderActive ? colors.primary : colors.cardBorder },
                        ]}>
                        <Text style={[styles.reminderStatusPillText, { fontSize: 9 * textScale }]}>
                          {isReminderActive ? 'Alert On' : 'Alert Off'}
                        </Text>
                      </View>
                    </View>
                  </View>
                </Pressable>
              )}

              {tvCountdown && (
                <Pressable
                  style={({ pressed }) => [
                    styles.countdownBanner,
                    { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setShowReminderModal(true);
                  }}>
                  <View style={[styles.countdownIconWrap, { backgroundColor: colors.card }]}>
                    <Ionicons
                      name={isReminderActive ? 'notifications' : 'notifications-outline'}
                      size={18 * textScale}
                      color={colors.primary}
                    />
                  </View>
                  <View style={styles.countdownBannerContent}>
                    <View style={styles.countdownBannerTop}>
                      <Text style={[styles.countdownBannerTitle, { color: colors.text, fontSize: 13 * textScale }]} numberOfLines={1}>
                        {tvNextEpisode ? `S${tvNextEpisode.seasonNumber} E${tvNextEpisode.episodeNumber}` : 'Next Episode'}: {formatDate(effectiveTvNextAirDate, dateFormat)}
                      </Text>
                      <View style={[styles.countdownPill, { backgroundColor: colors.primary }]}>
                        <Text style={[styles.countdownPillText, { fontSize: 10 * textScale }]}>{tvCountdown.formattedCountdown}</Text>
                      </View>
                    </View>

                    {/* Dynamic streaming provider badges on TV air countdown */}
                    {countdownProviders.length > 0 && (
                      <View style={styles.countdownStreamingRow}>
                        <Text style={[styles.countdownStreamingLabel, { color: colors.textSecondary, fontSize: 10 * textScale }]}>
                          Streaming on:
                        </Text>
                        <View style={styles.countdownProvidersRow}>
                          {countdownProviders.slice(0, 4).map((p) => (
                            <Pressable
                              key={`cd-tv-p-${p.id}`}
                              style={[styles.countdownProviderMiniLogoWrap, { borderColor: colors.cardBorder }]}
                              onPress={() => {
                                triggerHaptic('selection');
                                setSelectedEntity({
                                  type: 'provider',
                                  id: p.id,
                                  name: p.name,
                                  profilePath: p.logoPath,
                                });
                              }}>
                              <Image
                                source={{ uri: TMDBService.getImageUrl(p.logoPath, 'w92') || '' }}
                                style={styles.countdownProviderMiniLogo}
                                contentFit="cover"
                              />
                            </Pressable>
                          ))}
                          {countdownProviders.length > 4 && (
                            <Text style={[styles.countdownMoreText, { color: colors.textMuted, fontSize: 9 * textScale }]}>
                              +{countdownProviders.length - 4}
                            </Text>
                          )}
                        </View>
                      </View>
                    )}

                    <View style={styles.countdownBannerSubRow}>
                      <Text style={[styles.countdownBannerSub, { color: colors.textSecondary, fontSize: 11 * textScale }]} numberOfLines={1}>
                        Tap to manage alert
                      </Text>
                      <View
                        style={[
                          styles.reminderStatusPill,
                          { backgroundColor: isReminderActive ? colors.primary : colors.cardBorder },
                        ]}>
                        <Text style={[styles.reminderStatusPillText, { fontSize: 9 * textScale }]}>
                          {isReminderActive ? 'Alert On' : 'Alert Off'}
                        </Text>
                      </View>
                    </View>
                  </View>
                </Pressable>
              )}

              {isLoadingDetails && (
                <View style={styles.loadingDetailsRow}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={[styles.loadingDetailsText, { color: colors.primary, fontSize: 12 * textScale }]}>Loading extra info...</Text>
                </View>
              )}
            </View>
          </View>

    </>
  );

  // 1.5 Streaming & Watch Providers Section
  const renderStreamingAvailability = () => {
    if (!isTmdbMediaType(mediaType) || streamingDisplayStrategy === 'none') return null;

    const allProviders = detailedInfo?.watchProviders;
    const availableCountryCodes = Object.keys(allProviders || {}).sort();

    if (!allProviders || availableCountryCodes.length === 0) {
      if (!apiKey) return null;
      return (
        <View style={[styles.streamingSection, { borderTopColor: colors.divider }]}>
          <View style={styles.subSectionHeaderRow}>
            <View style={styles.streamingTitleGroup}>
              <Ionicons name="play-circle-outline" size={14 * headerScale} color={colors.primary} />
              <Text style={[styles.subSectionTitle, { color: colors.textSecondary, fontSize: 13 * headerScale }]}>
                WHERE TO WATCH
              </Text>
            </View>
          </View>
          <Text style={[styles.noProvidersText, { color: colors.textMuted, fontSize: 12 * textScale }]}>
            {isLoadingDetails ? 'Loading streaming availability...' : 'No streaming availability reported for this title.'}
          </Text>
        </View>
      );
    }

    // Build Worldwide Aggregated Map
    interface WorldwideProviderItem {
      id: number;
      name: string;
      logoPath: string | null;
      regions: string[];
      types: Set<string>;
    }

    const worldwideMap = new Map<number, WorldwideProviderItem>();
    availableCountryCodes.forEach((cCode) => {
      const reg = allProviders[cCode];
      if (!reg) return;

      const addCategory = (list: WatchProvider[] | undefined, cat: string) => {
        (list || []).forEach((p) => {
          if (!worldwideMap.has(p.id)) {
            worldwideMap.set(p.id, {
              id: p.id,
              name: p.name,
              logoPath: p.logoPath,
              regions: [cCode],
              types: new Set([cat]),
            });
          } else {
            const entry = worldwideMap.get(p.id)!;
            if (!entry.regions.includes(cCode)) {
              entry.regions.push(cCode);
            }
            if (!entry.logoPath && p.logoPath) {
              entry.logoPath = p.logoPath;
            }
            entry.types.add(cat);
          }
        });
      };

      addCategory(reg.flatrate, 'Stream');
      addCategory(reg.free, 'Free');
      addCategory(reg.ads, 'Ads');
      addCategory(reg.rent, 'Rent');
      addCategory(reg.buy, 'Buy');
    });

    const allWorldwideItems = Array.from(worldwideMap.values());

    // Current Regional Data
    const currentRegData = allProviders[activeStreamRegion];
    const flatrateList = currentRegData?.flatrate || [];
    const freeList = [...(currentRegData?.free || []), ...(currentRegData?.ads || [])];
    const rentList = currentRegData?.rent || [];
    const buyList = currentRegData?.buy || [];

    const filterSubscribed = (list: WatchProvider[]) =>
      list.filter((p) => mySubscribedProviders.includes(p.id));

    const displayFlatrate = streamViewMode === 'subscribed' ? filterSubscribed(flatrateList) : flatrateList;
    const displayFree = streamViewMode === 'subscribed' ? filterSubscribed(freeList) : freeList;
    const displayRent = streamViewMode === 'subscribed' ? filterSubscribed(rentList) : rentList;
    const displayBuy = streamViewMode === 'subscribed' ? filterSubscribed(buyList) : buyList;

    const totalVisibleInRegion =
      displayFlatrate.length + displayFree.length + displayRent.length + displayBuy.length;

    // Filtered Worldwide Items
    let displayedWorldwideItems = allWorldwideItems;
    if (worldwideFilterCountry !== 'ALL') {
      displayedWorldwideItems = displayedWorldwideItems.filter((item) =>
        item.regions.includes(worldwideFilterCountry)
      );
    }
    if (streamViewMode === 'subscribed') {
      displayedWorldwideItems = displayedWorldwideItems.filter((item) =>
        mySubscribedProviders.includes(item.id)
      );
    }

    displayedWorldwideItems.sort((a, b) => {
      const subA = mySubscribedProviders.includes(a.id) ? 1 : 0;
      const subB = mySubscribedProviders.includes(b.id) ? 1 : 0;
      if (subA !== subB) return subB - subA;
      if (b.regions.length !== a.regions.length) return b.regions.length - a.regions.length;
      return a.name.localeCompare(b.name);
    });

    const renderProviderChip = (p: WatchProvider) => {
      const isSubscribed = mySubscribedProviders.includes(p.id);
      const chipLogoSize = Math.round(26 * providerScale);

      return (
        <Pressable
          key={`provider-${p.id}`}
          style={({ pressed }) => [
            styles.providerChip,
            {
              backgroundColor: isSubscribed ? colors.primaryBg : colors.inputBg,
              borderColor: isSubscribed ? colors.primary : colors.cardBorder,
              paddingVertical: Math.max(4, Math.round(6 * providerScale)),
              paddingHorizontal: Math.max(6, Math.round(8 * providerScale)),
            },
            pressed && { opacity: 0.75 },
          ]}
          onPress={() => {
            triggerHaptic('selection');
            setSelectedEntity({
              type: 'provider',
              id: p.id,
              name: p.name,
              profilePath: p.logoPath,
            });
          }}>
          <Image
            source={{ uri: TMDBService.getImageUrl(p.logoPath, 'w92') || '' }}
            style={[styles.providerLogo, { width: chipLogoSize, height: chipLogoSize }]}
            contentFit="cover"
          />
          <View style={styles.providerChipTextCol}>
            <Text
              style={[
                styles.providerNameText,
                {
                  color: isSubscribed ? colors.primary : colors.text,
                  fontSize: Math.max(10, Math.round(11 * textScale)),
                },
              ]}
              numberOfLines={1}>
              {p.name}
            </Text>
            {isSubscribed && (
              <Text style={[styles.subscribedBadgeText, { color: colors.primary, fontSize: Math.max(8, Math.round(9 * textScale)) }]}>
                Subscribed
              </Text>
            )}
          </View>
        </Pressable>
      );
    };

    const renderWorldwideProviderChip = (item: WorldwideProviderItem) => {
      const isSubscribed = mySubscribedProviders.includes(item.id);
      const chipLogoSize = Math.round(26 * providerScale);
      const regionsLabel =
        item.regions.length <= 4
          ? `(${item.regions.join(', ')})`
          : `(${item.regions.slice(0, 3).join(', ')} +${item.regions.length - 3})`;

      return (
        <Pressable
          key={`world-item-${item.id}`}
          style={({ pressed }) => [
            styles.providerChip,
            {
              backgroundColor: isSubscribed ? colors.primaryBg : colors.inputBg,
              borderColor: isSubscribed ? colors.primary : colors.cardBorder,
              paddingVertical: Math.max(4, Math.round(6 * providerScale)),
              paddingHorizontal: Math.max(6, Math.round(8 * providerScale)),
            },
            pressed && { opacity: 0.75 },
          ]}
          onPress={() => {
            triggerHaptic('selection');
            setSelectedEntity({
              type: 'provider',
              id: item.id,
              name: item.name,
              profilePath: item.logoPath,
            });
          }}>
          <Image
            source={{ uri: TMDBService.getImageUrl(item.logoPath, 'w92') || '' }}
            style={[styles.providerLogo, { width: chipLogoSize, height: chipLogoSize }]}
            contentFit="cover"
          />
          <View style={styles.providerChipTextCol}>
            <Text
              style={[
                styles.providerNameText,
                {
                  color: isSubscribed ? colors.primary : colors.text,
                  fontSize: Math.max(10, Math.round(11 * textScale)),
                },
              ]}
              numberOfLines={1}>
              {item.name} <Text style={{ color: colors.textMuted, fontSize: Math.max(9, Math.round(9.5 * textScale)), fontWeight: '500' }}>{regionsLabel}</Text>
            </Text>
            {isSubscribed ? (
              <Text style={[styles.subscribedBadgeText, { color: colors.primary, fontSize: Math.max(8, Math.round(9 * textScale)) }]}>
                Subscribed
              </Text>
            ) : (
              <Text style={[styles.subscribedBadgeText, { color: colors.textMuted, fontSize: Math.max(8, Math.round(8.5 * textScale)) }]}>
                {Array.from(item.types).join(' • ')}
              </Text>
            )}
          </View>
        </Pressable>
      );
    };

    return (
      <View style={[styles.streamingSection, { borderTopColor: colors.divider }]}>
        <View style={styles.subSectionHeaderRow}>
          <View style={styles.streamingTitleGroup}>
            <Ionicons name="play-circle-outline" size={14 * headerScale} color={colors.primary} />
            <Text style={[styles.subSectionTitle, { color: colors.textSecondary, fontSize: 13 * headerScale }]}>
              WHERE TO WATCH
            </Text>
          </View>

          <Pressable
            style={[
              styles.streamDropdownBtn,
              { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
            ]}
            onPress={() => {
              triggerHaptic('selection');
              setShowStreamModeDropdown(true);
            }}>
            <Ionicons
              name={
                streamViewMode === 'subscribed'
                  ? 'checkmark-circle'
                  : streamViewMode === 'worldwide'
                  ? 'globe'
                  : 'location'
              }
              size={Math.round(12 * buttonScale)}
              color={colors.primary}
            />
            <Text
              style={[
                styles.streamDropdownBtnText,
                { color: colors.text, fontSize: Math.max(10, Math.round(11 * textScale)) },
              ]}
              numberOfLines={1}>
              {streamViewMode === 'subscribed'
                ? 'Subscribed'
                : streamViewMode === 'worldwide'
                ? 'Worldwide'
                : `Region (${activeStreamRegion})`}
            </Text>
            <Ionicons name="chevron-down" size={Math.round(11 * buttonScale)} color={colors.textSecondary} />
          </Pressable>
        </View>

        {/* View Mode 1: Worldwide Aggregation */}
        {streamViewMode === 'worldwide' && (
          <View style={styles.worldwideContainer}>
            <Text style={[styles.worldwideHintText, { color: colors.textMuted, fontSize: 11 * textScale }]}>
              Available across {availableCountryCodes.length} countries. Filter by country or tap any service:
            </Text>

            {/* Country Filter Chips */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.worldwideScroll}>
              <Pressable
                style={[
                  styles.worldwideCountryChip,
                  {
                    backgroundColor: worldwideFilterCountry === 'ALL' ? colors.primaryBg : colors.inputBg,
                    borderColor: worldwideFilterCountry === 'ALL' ? colors.primary : colors.cardBorder,
                  },
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  setWorldwideFilterCountry('ALL');
                }}>
                <Text
                  style={[
                    styles.countryCodeText,
                    { color: worldwideFilterCountry === 'ALL' ? colors.primary : colors.text, fontSize: 11 * textScale },
                  ]}>
                  ALL ({allWorldwideItems.length})
                </Text>
              </Pressable>

              {availableCountryCodes.map((code) => {
                const reg = allProviders[code];
                const count =
                  (reg?.flatrate?.length || 0) + (reg?.free?.length || 0) + (reg?.rent?.length || 0) + (reg?.buy?.length || 0);
                const isSelected = code === worldwideFilterCountry;

                return (
                  <Pressable
                    key={`world-filt-${code}`}
                    style={[
                      styles.worldwideCountryChip,
                      {
                        backgroundColor: isSelected ? colors.primaryBg : colors.inputBg,
                        borderColor: isSelected ? colors.primary : colors.cardBorder,
                      },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      setWorldwideFilterCountry(isSelected ? 'ALL' : code);
                    }}>
                    <Text style={[styles.countryCodeText, { color: isSelected ? colors.primary : colors.text, fontSize: 11 * textScale }]}>
                      {code}
                    </Text>
                    <Text style={[styles.countryCountText, { color: colors.textMuted, fontSize: 9 * textScale }]}>
                      {count}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {displayedWorldwideItems.length === 0 ? (
              <View style={[styles.emptyProvidersNotice, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder, marginTop: 8 }]}>
                <Text style={[styles.emptyNoticeText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  No streaming providers found for the selected country filter.
                </Text>
              </View>
            ) : (
              <View style={[styles.providerChipsWrap, { marginTop: 10 }]}>
                {displayedWorldwideItems.map(renderWorldwideProviderChip)}
              </View>
            )}

            <Text style={[styles.tmdbAttribution, { color: colors.textMuted, fontSize: 9 * textScale }]}>
              Watch data provided by JustWatch via TMDB. Country codes in parentheses. Tap any service to search titles.
            </Text>
          </View>
        )}

        {/* View Mode 2: Subscribed Only */}
        {streamViewMode === 'subscribed' && (
          <View style={styles.regionalProvidersContainer}>
            {totalVisibleInRegion > 0 ? (
              <>
                {displayFlatrate.length > 0 && (
                  <View style={styles.providerCategoryGroup}>
                    <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale }]}>
                      STREAM ({activeStreamRegion})
                    </Text>
                    <View style={styles.providerChipsWrap}>
                      {displayFlatrate.map(renderProviderChip)}
                    </View>
                  </View>
                )}

                {displayFree.length > 0 && (
                  <View style={styles.providerCategoryGroup}>
                    <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale }]}>
                      FREE / ADS ({activeStreamRegion})
                    </Text>
                    <View style={styles.providerChipsWrap}>
                      {displayFree.map(renderProviderChip)}
                    </View>
                  </View>
                )}

                {displayRent.length > 0 && (
                  <View style={styles.providerCategoryGroup}>
                    <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale }]}>
                      RENT ({activeStreamRegion})
                    </Text>
                    <View style={styles.providerChipsWrap}>
                      {displayRent.map(renderProviderChip)}
                    </View>
                  </View>
                )}

                {displayBuy.length > 0 && (
                  <View style={styles.providerCategoryGroup}>
                    <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale }]}>
                      BUY ({activeStreamRegion})
                    </Text>
                    <View style={styles.providerChipsWrap}>
                      {displayBuy.map(renderProviderChip)}
                    </View>
                  </View>
                )}
              </>
            ) : (
              <View style={[styles.emptyProvidersNotice, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                <Text style={[styles.emptyNoticeText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  None of your subscribed services stream this in {activeStreamRegion}.
                </Text>

                {displayedWorldwideItems.length > 0 ? (
                  <View style={{ width: '100%', marginTop: 6 }}>
                    <Text style={[styles.providerCategoryLabel, { color: colors.primary, fontSize: 10 * textScale, textAlign: 'center' }]}>
                      AVAILABLE ON YOUR SUBSCRIPTIONS IN OTHER REGIONS:
                    </Text>
                    <View style={[styles.providerChipsWrap, { justifyContent: 'center', marginTop: 6 }]}>
                      {displayedWorldwideItems.map(renderWorldwideProviderChip)}
                    </View>
                  </View>
                ) : (
                  <Pressable
                    style={[styles.emptyNoticeActionBtn, { borderColor: colors.primary }]}
                    onPress={() => {
                      triggerHaptic('selection');
                      setStreamViewMode('worldwide');
                    }}>
                    <Text style={[styles.emptyNoticeActionText, { color: colors.primary, fontSize: 11 * textScale }]}>
                      Explore All Worldwide Providers
                    </Text>
                  </Pressable>
                )}
              </View>
            )}

            <Text style={[styles.tmdbAttribution, { color: colors.textMuted, fontSize: 9 * textScale }]}>
              Watch data provided by JustWatch via TMDB. Tap any service to search titles.
            </Text>
          </View>
        )}

        {/* View Mode 3: Region Mode */}
        {streamViewMode === 'region' && (
          <View style={styles.regionalProvidersContainer}>
            <View style={[styles.regionActiveBanner, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <View style={styles.regionActiveBannerLeft}>
                <Ionicons name="location-outline" size={Math.round(13 * textScale)} color={colors.primary} />
                <Text style={[styles.regionActiveBannerText, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                  Region: <Text style={{ color: colors.text, fontWeight: '700' }}>{activeStreamRegion}</Text>
                </Text>
              </View>
              <Pressable
                style={[styles.changeRegionBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                onPress={() => {
                  triggerHaptic('selection');
                  setShowRegionPickerModal(true);
                }}>
                <Ionicons name="earth-outline" size={Math.round(11 * textScale)} color={colors.primary} />
                <Text style={[styles.changeRegionBtnText, { color: colors.primary, fontSize: 10.5 * textScale }]}>
                  Change Country
                </Text>
                <Ionicons name="chevron-down" size={Math.round(10 * textScale)} color={colors.primary} />
              </Pressable>
            </View>

            {totalVisibleInRegion === 0 ? (
              <View style={[styles.emptyProvidersNotice, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                <Text style={[styles.emptyNoticeText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                  No streaming options reported for {activeStreamRegion}.
                </Text>
                <Pressable
                  style={[styles.emptyNoticeActionBtn, { borderColor: colors.primary }]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setStreamViewMode('worldwide');
                  }}>
                  <Text style={[styles.emptyNoticeActionText, { color: colors.primary, fontSize: 11 * textScale }]}>
                    Explore Worldwide Availability
                  </Text>
                </Pressable>
              </View>
            ) : (
              <>
                {displayFlatrate.length > 0 && (
                  <View style={styles.providerCategoryGroup}>
                    <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale }]}>
                      STREAM
                    </Text>
                    <View style={styles.providerChipsWrap}>
                      {displayFlatrate.map(renderProviderChip)}
                    </View>
                  </View>
                )}

                {displayFree.length > 0 && (
                  <View style={styles.providerCategoryGroup}>
                    <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale }]}>
                      FREE / ADS
                    </Text>
                    <View style={styles.providerChipsWrap}>
                      {displayFree.map(renderProviderChip)}
                    </View>
                  </View>
                )}

                {displayRent.length > 0 && (
                  <View style={styles.providerCategoryGroup}>
                    <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale }]}>
                      RENT
                    </Text>
                    <View style={styles.providerChipsWrap}>
                      {displayRent.map(renderProviderChip)}
                    </View>
                  </View>
                )}

                {displayBuy.length > 0 && (
                  <View style={styles.providerCategoryGroup}>
                    <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale }]}>
                      BUY
                    </Text>
                    <View style={styles.providerChipsWrap}>
                      {displayBuy.map(renderProviderChip)}
                    </View>
                  </View>
                )}
              </>
            )}

            <Text style={[styles.tmdbAttribution, { color: colors.textMuted, fontSize: 9 * textScale }]}>
              Watch data provided by JustWatch via TMDB. Tap any service to search titles.
            </Text>
          </View>
        )}

        {/* Dropdown Menu Modal for Streaming View Mode */}
        {showStreamModeDropdown && (
          <Modal
            visible={showStreamModeDropdown}
            transparent={true}
            animationType="fade"
            onRequestClose={() => setShowStreamModeDropdown(false)}>
            <Pressable style={styles.modalBackdrop} onPress={() => setShowStreamModeDropdown(false)}>
              <View
                style={[
                  styles.regionPickerCard,
                  { backgroundColor: colors.card, borderColor: colors.cardBorder },
                ]}>
                <View style={styles.regionPickerHeader}>
                  <Text style={[styles.regionPickerTitle, { color: colors.text, fontSize: 14 * headerScale }]}>
                    Where to Watch
                  </Text>
                  <Pressable onPress={() => setShowStreamModeDropdown(false)}>
                    <Ionicons name="close" size={20} color={colors.textSecondary} />
                  </Pressable>
                </View>

                {/* Option 1: Region Mode */}
                <Pressable
                  style={[
                    styles.streamModeMenuItem,
                    {
                      backgroundColor: streamViewMode === 'region' ? colors.primaryBg : colors.inputBg,
                      borderColor: streamViewMode === 'region' ? colors.primary : colors.cardBorder,
                    },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setStreamViewMode('region');
                    setShowStreamModeDropdown(false);
                  }}>
                  <View style={styles.streamModeMenuLeft}>
                    <Ionicons
                      name="location"
                      size={18}
                      color={streamViewMode === 'region' ? colors.primary : colors.textSecondary}
                    />
                    <View style={styles.streamModeMenuTextCol}>
                      <Text
                        style={[
                          styles.streamModeMenuTitle,
                          { color: streamViewMode === 'region' ? colors.primary : colors.text, fontSize: 13 * textScale },
                        ]}>
                        Region ({activeStreamRegion})
                      </Text>
                      <Text style={[styles.streamModeMenuDesc, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                        Providers streaming in {activeStreamRegion}
                      </Text>
                    </View>
                  </View>
                  {streamViewMode === 'region' && (
                    <Ionicons name="checkmark" size={18} color={colors.primary} />
                  )}
                </Pressable>

                {/* Option 2: Subscribed Only */}
                <Pressable
                  style={[
                    styles.streamModeMenuItem,
                    {
                      backgroundColor: streamViewMode === 'subscribed' ? colors.primaryBg : colors.inputBg,
                      borderColor: streamViewMode === 'subscribed' ? colors.primary : colors.cardBorder,
                    },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setStreamViewMode('subscribed');
                    setShowStreamModeDropdown(false);
                  }}>
                  <View style={styles.streamModeMenuLeft}>
                    <Ionicons
                      name="checkmark-circle"
                      size={18}
                      color={streamViewMode === 'subscribed' ? colors.primary : colors.textSecondary}
                    />
                    <View style={styles.streamModeMenuTextCol}>
                      <Text
                        style={[
                          styles.streamModeMenuTitle,
                          { color: streamViewMode === 'subscribed' ? colors.primary : colors.text, fontSize: 13 * textScale },
                        ]}>
                        Subscribed Services
                      </Text>
                      <Text style={[styles.streamModeMenuDesc, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                        Focus only on services you have
                      </Text>
                    </View>
                  </View>
                  {streamViewMode === 'subscribed' && (
                    <Ionicons name="checkmark" size={18} color={colors.primary} />
                  )}
                </Pressable>

                {/* Option 3: Worldwide Overview */}
                <Pressable
                  style={[
                    styles.streamModeMenuItem,
                    {
                      backgroundColor: streamViewMode === 'worldwide' ? colors.primaryBg : colors.inputBg,
                      borderColor: streamViewMode === 'worldwide' ? colors.primary : colors.cardBorder,
                    },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setStreamViewMode('worldwide');
                    setShowStreamModeDropdown(false);
                  }}>
                  <View style={styles.streamModeMenuLeft}>
                    <Ionicons
                      name="globe"
                      size={18}
                      color={streamViewMode === 'worldwide' ? colors.primary : colors.textSecondary}
                    />
                    <View style={styles.streamModeMenuTextCol}>
                      <Text
                        style={[
                          styles.streamModeMenuTitle,
                          { color: streamViewMode === 'worldwide' ? colors.primary : colors.text, fontSize: 13 * textScale },
                        ]}>
                        Worldwide Overview
                      </Text>
                      <Text style={[styles.streamModeMenuDesc, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                        All {availableCountryCodes.length} countries & platforms
                      </Text>
                    </View>
                  </View>
                  {streamViewMode === 'worldwide' && (
                    <Ionicons name="checkmark" size={18} color={colors.primary} />
                  )}
                </Pressable>
              </View>
            </Pressable>
          </Modal>
        )}

        {showRegionPickerModal && (
          <Modal
            visible={showRegionPickerModal}
            transparent={true}
            animationType="fade"
            onRequestClose={() => setShowRegionPickerModal(false)}>
            <Pressable style={styles.modalBackdrop} onPress={() => setShowRegionPickerModal(false)}>
              <View
                style={[
                  styles.regionPickerCard,
                  { backgroundColor: colors.card, borderColor: colors.cardBorder },
                ]}>
                <View style={styles.regionPickerHeader}>
                  <Text style={[styles.regionPickerTitle, { color: colors.text, fontSize: 14 * headerScale }]}>
                    Select Streaming Region
                  </Text>
                  <Pressable onPress={() => setShowRegionPickerModal(false)}>
                    <Ionicons name="close" size={20} color={colors.textSecondary} />
                  </Pressable>
                </View>
                <ScrollView style={{ maxHeight: 300 }}>
                  {availableCountryCodes.map((cCode) => (
                    <Pressable
                      key={cCode}
                      style={[
                        styles.regionPickerItem,
                        cCode === activeStreamRegion && { backgroundColor: colors.primaryBg },
                      ]}
                      onPress={() => {
                        triggerHaptic('selection');
                        setActiveStreamRegion(cCode);
                        setShowRegionPickerModal(false);
                      }}>
                      <Text
                        style={[
                          styles.regionPickerItemText,
                          { color: cCode === activeStreamRegion ? colors.primary : colors.text },
                        ]}>
                        {cCode}
                      </Text>
                      {cCode === activeStreamRegion && (
                        <Ionicons name="checkmark" size={16} color={colors.primary} />
                      )}
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            </Pressable>
          </Modal>
        )}
      </View>
    );
  };

  // 2. Unified Rich Media Details (tagline, genres, series/trailers, synopsis, carousel, credits box, availability)
  const renderNonVideoWhereToAccess = () => {
    const isBookOrAudio = mediaType === 'book' || mediaType === 'audiobook';
    const rawMappings: RawPlatformMappingInput[] = [];
    const extraPublishers: { label: string; url: string; sub?: string }[] = [];

    if (isBookOrAudio) {
      const relevantEditions =
        mediaType === 'audiobook'
          ? bookDetail?.audiobookEditions || []
          : (bookDetail?.editions || []).filter((e) => !e.audioSeconds || e.pages);
      const selectedEdition = relevantEditions.find((e) => e.id === editionId);
      if (selectedEdition?.platformLinks) {
        selectedEdition.platformLinks.forEach((pl) =>
          rawMappings.push({
            platformName: pl.platformName,
            url: pl.url,
            externalId: pl.externalId,
            countryCode: pl.countryCode || selectedEdition.countryCode,
          })
        );
      }
      relevantEditions.forEach((ed) => {
        (ed.platformLinks || []).forEach((pl) => {
          rawMappings.push({
            platformName: pl.platformName,
            url: pl.url,
            externalId: pl.externalId,
            countryCode: pl.countryCode || ed.countryCode,
          });
        });
      });
      (bookDetail?.platformLinks || []).forEach((pl) => {
        rawMappings.push({
          platformName: pl.platformName,
          url: pl.url,
          externalId: pl.externalId,
          countryCode: pl.countryCode,
        });
      });
    } else if (mediaType === 'manga') {
      const seenPubNames = new Set<string>();
      (mangaDetail?.publishers || [])
        .filter((p) => p.url && p.type === 'English' && !isTrackerSite(p.name, p.url))
        .forEach((p) => {
          const cleanName = p.name.trim();
          const key = cleanName.toLowerCase();
          if (cleanName && !seenPubNames.has(key)) {
            seenPubNames.add(key);
            extraPublishers.push({
              label: cleanName,
              url: p.url!,
              sub: p.notes,
            });
          }
        });
      (mangaDetail?.officialLinks || []).forEach((ol) => {
        rawMappings.push({
          platformName: ol.label,
          url: ol.url,
          countryCode: displayOriginCountry,
        });
      });
      (crossProviderLinks?.links || []).forEach((cl) => {
        rawMappings.push({
          platformName: cl.platformName,
          url: cl.url,
          externalId: cl.externalId,
          countryCode: cl.countryCode,
        });
      });
    } else if (mediaType === 'comic') {
      (crossProviderLinks?.links || []).forEach((cl) => {
        rawMappings.push({
          platformName: cl.platformName,
          url: cl.url,
          externalId: cl.externalId,
          countryCode: cl.countryCode,
        });
      });
    }

    const storefrontLinks = buildCleanStorefrontLinks({
      rawMappings,
      title,
      primaryAuthor: authors[0],
      mediaType,
      isbnOrAsin: isbn,
      activeRegion: activeStreamRegion,
      worldwide: nonVideoWorldwide,
      displayStrategy: readingPlatformsStrategy,
      selectedPlatforms: myReadingPlatforms,
      defaultEditionCountry: displayOriginCountry,
    });

    const sourceLink: { label: string; url: string } | null = isBookOrAudio
      ? externalUrl
        ? { label: 'Hardcover', url: externalUrl }
        : bookDetail?.slug
        ? { label: 'Hardcover', url: `https://hardcover.app/books/${bookDetail.slug}` }
        : null
      : mediaType === 'manga' && externalUrl
      ? { label: 'MangaUpdates', url: externalUrl }
      : mediaType === 'comic' && externalUrl
      ? { label: 'Metron', url: externalUrl }
      : null;

    if (
      storefrontLinks.length === 0 &&
      extraPublishers.length === 0 &&
      !sourceLink &&
      !isbn
    ) {
      return null;
    }

    const sectionHeading =
      mediaType === 'audiobook'
        ? 'Where to Listen & Buy'
        : mediaType === 'book' || mediaType === 'manga'
        ? 'Where to Read & Buy'
        : 'Source & Editions';

    return (
      <View style={[styles.streamingSection, { borderTopColor: colors.divider }]}>
        <View style={styles.subSectionHeaderRow}>
          <View style={styles.streamingTitleGroup}>
            <Ionicons
              name={mediaType === 'audiobook' ? 'headset-outline' : 'book-outline'}
              size={14}
              color={colors.primary}
            />
            <Text style={[styles.subSectionTitle, { color: colors.textSecondary, marginBottom: 0 }]}>
              {sectionHeading}
            </Text>
          </View>

          {readingPlatformsStrategy !== 'none' && (storefrontLinks.length > 0 || nonVideoWorldwide) && (
            <Pressable
              style={[
                styles.streamDropdownBtn,
                { backgroundColor: colors.card, borderColor: colors.cardBorder },
              ]}
              onPress={() => {
                triggerHaptic('selection');
                setNonVideoWorldwide((prev) => !prev);
              }}>
              <Ionicons
                name={nonVideoWorldwide ? 'globe-outline' : 'location-outline'}
                size={12}
                color={colors.primary}
              />
              <Text style={{ fontWeight: '600', color: colors.text, fontSize: 11 * textScale }}>
                {nonVideoWorldwide ? 'Worldwide' : activeStreamRegion}
              </Text>
            </Pressable>
          )}
        </View>

        <View style={{ marginTop: 10, gap: 10 }}>
          {storefrontLinks.length > 0 && (
            <View style={styles.providerCategoryGroup}>
              <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale }]}>
                {mediaType === 'audiobook' ? 'LISTEN & BUY' : 'READ & BUY'}
              </Text>
              <View style={styles.providerChipsWrap}>
                {storefrontLinks.map((entry) => (
                  <Pressable
                    key={entry.id}
                    style={({ pressed }) => [
                      styles.providerChip,
                      {
                        paddingVertical: 5 * providerScale,
                        paddingHorizontal: 9 * providerScale,
                        backgroundColor: colors.card,
                        borderColor: colors.cardBorder,
                      },
                      pressed && { opacity: 0.78 },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      void Linking.openURL(entry.url);
                    }}>
                    <Ionicons name={entry.icon} size={13 * providerScale} color={colors.primary} />
                    <View style={styles.providerChipTextCol}>
                      <Text
                        style={[styles.providerNameText, { fontSize: 11.5 * textScale, color: colors.text }]}
                        numberOfLines={1}>
                        {entry.platformName}
                      </Text>
                    </View>
                    {nonVideoWorldwide && entry.countryCode ? (
                      <CountryOriginBadge countryCode={entry.countryCode} size="small" />
                    ) : null}
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {readingPlatformsStrategy !== 'none' && extraPublishers.length > 0 && (
            <View style={styles.providerCategoryGroup}>
              <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale }]}>
                OFFICIAL ENGLISH PUBLISHERS
              </Text>
              <View style={styles.providerChipsWrap}>
                {extraPublishers.map((entry) => (
                  <Pressable
                    key={`pub-${entry.label}`}
                    style={({ pressed }) => [
                      styles.providerChip,
                      {
                        paddingVertical: 5 * providerScale,
                        paddingHorizontal: 9 * providerScale,
                        backgroundColor: colors.card,
                        borderColor: colors.cardBorder,
                      },
                      pressed && { opacity: 0.78 },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      void Linking.openURL(entry.url);
                    }}>
                    <Ionicons name="book-outline" size={12 * providerScale} color={colors.primary} />
                    <View style={styles.providerChipTextCol}>
                      <Text
                        style={[styles.providerNameText, { fontSize: 11.5 * textScale, color: colors.text }]}
                        numberOfLines={1}>
                        {entry.label}
                      </Text>
                      {entry.sub ? (
                        <Text
                          style={[styles.subscribedBadgeText, { fontSize: 9.5 * textScale, color: colors.textSecondary }]}
                          numberOfLines={1}>
                          {entry.sub}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {sourceLink && (
            <View style={styles.providerCategoryGroup}>
              <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale }]}>
                SOURCE
              </Text>
              <View style={styles.providerChipsWrap}>
                <Pressable
                  style={({ pressed }) => [
                    styles.providerChip,
                    {
                      paddingVertical: 5 * providerScale,
                      paddingHorizontal: 9 * providerScale,
                      backgroundColor: colors.card,
                      borderColor: colors.cardBorder,
                    },
                    pressed && { opacity: 0.78 },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    void Linking.openURL(sourceLink.url);
                  }}>
                  <Ionicons name="open-outline" size={12 * providerScale} color={colors.primary} />
                  <Text
                    style={[styles.providerNameText, { fontSize: 11.5 * textScale, color: colors.text }]}
                    numberOfLines={1}>
                    {sourceLink.label}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}

          {isbn ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <Text style={[styles.providerCategoryLabel, { color: colors.textMuted, fontSize: 10 * textScale, marginBottom: 0 }]}>
                EDITION ID:
              </Text>
              <Text
                style={{ color: colors.textSecondary, fontSize: 11 * textScale, fontWeight: '600' }}
                selectable={true}>
                {isbn}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  const renderRichInfo = () => {
    const taglineOrSubtitle = isTmdbMediaType(mediaType)
      ? detailedInfo?.tagline
      : mediaType === 'book' || mediaType === 'audiobook'
      ? bookDetail?.subtitle || discoverItem?.subtitle
      : mediaType === 'comic'
      ? [
          comicVolume && comicVolume > 0 ? `Volume ${comicVolume}` : null,
          comicSeriesDetail?.series_type?.name,
          comicSeriesDetail?.status,
        ]
          .filter(Boolean)
          .join(' • ')
      : [mangaType, mangaStatus, mangaDetail?.associatedTitles?.[0]]
          .filter(Boolean)
          .join(' • ');

    const unifiedGenres: { key: string; id: number | string; name: string; provider: 'tmdb' | 'hardcover' | 'metron' | 'mangaupdates' }[] =
      isTmdbMediaType(mediaType)
        ? (detailedInfo?.genres || []).map((g) => ({
            key: `tmdb-${g.id}`,
            id: g.id,
            name: g.name,
            provider: 'tmdb' as const,
          }))
        : mediaType === 'comic'
        ? comicSeriesDetail?.genres && comicSeriesDetail.genres.length > 0
          ? comicSeriesDetail.genres.map((g) => ({
              key: `metron-${g.id}`,
              id: g.id || g.name,
              name: g.name,
              provider: 'metron' as const,
            }))
          : resolvedGenres.map((g) => ({
              key: `metron-${g}`,
              id: g,
              name: g,
              provider: 'metron' as const,
            }))
        : resolvedGenres.slice(0, 12).map((g) => ({
            key: `${mediaType}-${g}`,
            id: g,
            name: g,
            provider: mediaType === 'manga' ? ('mangaupdates' as const) : ('hardcover' as const),
          }));

    const seriesDisplayLabel = seriesName
      ? seriesPosition
        ? seriesBooksCount
          ? `${seriesName} • Book ${seriesPosition} of ${seriesBooksCount}`
          : `${seriesName} • Book #${seriesPosition}`
        : seriesName
      : null;

    // Unified People & Characters Carousel entries
    interface UnifiedCarouselEntry {
      key: string;
      name: string;
      roleLabel: string;
      imageUrl: string | null;
      iconName: keyof typeof Ionicons.glyphMap;
      entity: EntitySelection | null;
    }

    const rawCarouselEntries: UnifiedCarouselEntry[] = [];
    if (isTmdbMediaType(mediaType)) {
      rawCastList.forEach((actor) => {
        rawCarouselEntries.push({
          key: `tmdb-${actor.id}-${actor.character}`,
          name: actor.name,
          roleLabel: actor.character,
          imageUrl: TMDBService.getImageUrl(actor.profilePath, 'w185'),
          iconName: 'person',
          entity: {
            provider: 'tmdb',
            mediaType,
            type: 'person',
            id: actor.id,
            name: actor.name,
            profilePath: actor.profilePath,
          },
        });
      });
    } else if (mediaType === 'book' || mediaType === 'audiobook') {
      const contribs = [...(bookDetail?.contributors || [])].filter((c) => {
        if (mediaType === 'book') {
          return !c.role.toLowerCase().includes('narrator');
        }
        return true;
      });
      if (mediaType === 'audiobook') {
        contribs.sort((a, b) => {
          const aNar = a.role.toLowerCase().includes('narrator') ? 0 : 1;
          const bNar = b.role.toLowerCase().includes('narrator') ? 0 : 1;
          return aNar - bNar;
        });
      }
      contribs.forEach((c) => {
        rawCarouselEntries.push({
          key: `hc-contrib-${c.id}-${c.role}`,
          name: c.name,
          roleLabel: c.role,
          imageUrl: c.imageUrl || null,
          iconName: 'person',
          entity: {
            provider: 'hardcover',
            mediaType,
            type: 'person',
            id: c.id,
            name: c.name,
            role: c.role,
            imageUrl: c.imageUrl || null,
          },
        });
      });
    } else if (mediaType === 'comic') {
      const seenKeys = new Set<string>();
      (comicIssueOneDetail?.credits || []).forEach((cr) => {
        const key = `cr-${cr.id}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        const roleStr = (cr.role || []).map((r) => r.name).join(', ') || 'Creator';
        rawCarouselEntries.push({
          key,
          name: cr.creator,
          roleLabel: roleStr,
          imageUrl: null,
          iconName: 'brush-outline',
          entity: {
            provider: 'metron',
            mediaType: 'comic',
            type: 'person',
            id: cr.id,
            name: cr.creator,
            role: roleStr,
          },
        });
      });
      (comicIssueOneDetail?.characters || []).forEach((ch) => {
        const key = `ch-${ch.id}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        rawCarouselEntries.push({
          key,
          name: ch.name,
          roleLabel: 'Character',
          imageUrl: null,
          iconName: 'person-circle-outline',
          entity: {
            provider: 'metron',
            mediaType: 'comic',
            type: 'character',
            id: ch.id,
            name: ch.name,
            role: 'Character',
          },
        });
      });
    } else if (mediaType === 'manga') {
      (mangaDetail?.authors || []).forEach((a, idx) => {
        const profImg = a.id ? mangaAuthorProfiles[a.id]?.imageUrl || null : null;
        rawCarouselEntries.push({
          key: `mu-auth-${a.id ?? idx}-${a.name}`,
          name: a.name,
          roleLabel: a.type,
          imageUrl: profImg,
          iconName: 'person',
          entity: a.id
            ? {
                provider: 'mangaupdates',
                mediaType: 'manga',
                type: 'person',
                id: a.id,
                name: a.name,
                role: a.type,
                imageUrl: profImg,
              }
            : null,
        });
      });
    }

    const displayCarouselEntries = localShowAllCast
      ? rawCarouselEntries
      : rawCarouselEntries.slice(0, 10);

    const carouselHeading = isTmdbMediaType(mediaType)
      ? localShowAllCast
        ? `Full Cast (${rawCarouselEntries.length})`
        : `Top Cast (${Math.min(10, rawCarouselEntries.length)})`
      : mediaType === 'audiobook'
      ? `Narrators & Authors (${rawCarouselEntries.length})`
      : mediaType === 'book'
      ? `Authors & Contributors (${rawCarouselEntries.length})`
      : mediaType === 'comic'
      ? `Creators & Characters (${rawCarouselEntries.length})`
      : `Authors & Artists (${rawCarouselEntries.length})`;

    const bookAuthorChips = (bookDetail?.contributors || []).filter((c) => {
      const r = c.role.toLowerCase();
      return r.includes('author') || r.includes('writer') || r === '';
    });
    const bookNarratorChips =
      mediaType === 'audiobook'
        ? (bookDetail?.contributors || []).filter((c) =>
            c.role.toLowerCase().includes('narrator')
          )
        : [];
    const mangaOrigPublishers = (mangaDetail?.publishers || []).filter((p) => p.type === 'Original');
    const mangaEngPublishers = (mangaDetail?.publishers || []).filter((p) => p.type !== 'Original');
    const comicUniqueCredits = (() => {
      const map = new Map<number, { id: number; name: string; role: string }>();
      (comicIssueOneDetail?.credits || []).forEach((c) => {
        if (!map.has(c.id)) {
          map.set(c.id, {
            id: c.id,
            name: c.creator,
            role: (c.role || []).map((r) => r.name).join(', ') || 'Creator',
          });
        }
      });
      return Array.from(map.values());
    })();

    const hasCreditsBox = isTmdbMediaType(mediaType)
      ? Boolean(
          detailedInfo?.directors?.length ||
            detailedInfo?.creators?.length ||
            detailedInfo?.writers?.length ||
            detailedInfo?.studios?.length ||
            detailedInfo?.networks?.length
        )
      : mediaType === 'book' || mediaType === 'audiobook'
      ? Boolean(
          bookAuthorChips.length ||
            authors.length ||
            (mediaType === 'audiobook' && (bookNarratorChips.length > 0 || narrators.length > 0)) ||
            bookDetail?.publishers?.length ||
            publisher ||
            seriesName ||
            editionFormat ||
            isbn
        )
      : mediaType === 'comic'
      ? Boolean(
          comicUniqueCredits.length ||
            comicSeriesDetail?.publisher ||
            publisher ||
            comicSeriesDetail?.imprint?.name ||
            comicSeriesDetail?.series_type?.name ||
            comicSeriesDetail?.status ||
            comicSeriesDetail?.associated?.length
        )
      : Boolean(
          mangaDetail?.authors?.length ||
            authors.length ||
            mangaDetail?.publications?.length ||
            mangaOrigPublishers.length ||
            mangaEngPublishers.length ||
            publisher
        );

    return (
      <>
        <View style={[styles.richInfoSection, { borderBottomColor: colors.divider }]}>
          {isLoadingProviderDetails && !isTmdbMediaType(mediaType) && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 2 }}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={{ color: colors.textSecondary, fontSize: 11.5 * textScale, fontWeight: '600' }}>
                Loading details...
              </Text>
            </View>
          )}

          {taglineOrSubtitle ? (
            <Text style={[styles.taglineText, { color: colors.textSecondary }]} selectable={true}>
              {isTmdbMediaType(mediaType) ? `\u201C${taglineOrSubtitle}\u201D` : taglineOrSubtitle}
            </Text>
          ) : null}

          {unifiedGenres.length > 0 ? (
            <View style={styles.genreChipsRow}>
              {unifiedGenres.map((g) => (
                <Pressable
                  key={g.key}
                  style={[
                    styles.genreChip,
                    {
                      paddingVertical: tagPadV,
                      paddingHorizontal: tagPadH,
                      backgroundColor: colors.inputBg,
                      borderColor: colors.cardBorder,
                    },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setSelectedEntity({
                      provider: g.provider,
                      mediaType,
                      type: 'genre',
                      id: g.id,
                      name: g.name,
                    });
                  }}>
                  <Text style={[styles.genreChipText, { fontSize: tagFontSize, color: colors.textSecondary }]}>
                    {g.name}
                  </Text>
                  <Ionicons name="search" size={9} color={colors.textMuted} />
                </Pressable>
              ))}
            </View>
          ) : null}

          {/* Contextual Banner: Opt-In Trailers (Video) / Clickable Series (Book/Audiobook) / Associated Series (Comic) */}
          {isTmdbMediaType(mediaType) && showTrailers && (isLoadingTrailers || trailers.length > 0) && (
            <View style={{ marginBottom: 4, gap: 8 }}>
              {isLoadingTrailers ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={{ color: colors.textSecondary, fontSize: Math.round(12 * textScale) }}>
                    Loading trailers...
                  </Text>
                </View>
              ) : trailers.length > 0 ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <Pressable
                    style={({ pressed }) => [
                      {
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        paddingHorizontal: 12,
                        paddingVertical: 7,
                        borderRadius: 10,
                        borderWidth: 1,
                        backgroundColor: colors.primaryBg,
                        borderColor: colors.primary,
                      },
                      pressed && { opacity: 0.8 },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      void Linking.openURL(`https://www.youtube.com/watch?v=${trailers[0].key}`);
                    }}>
                    <Ionicons name="play-circle" size={16} color={colors.primary} />
                    <Text
                      style={{
                        color: colors.primary,
                        fontSize: Math.round(12 * textScale),
                        fontWeight: '700',
                        includeFontPadding: false,
                      }}>
                      {trailers[0].type === 'Teaser' ? 'Watch Teaser' : 'Watch Trailer'}
                    </Text>
                  </Pressable>

                  {trailers.slice(1, 3).map((tr, idx) => (
                    <Pressable
                      key={`tr-${tr.key}`}
                      style={({ pressed }) => [
                        {
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                          paddingHorizontal: 10,
                          paddingVertical: 7,
                          borderRadius: 10,
                          borderWidth: 1,
                          backgroundColor: colors.inputBg,
                          borderColor: colors.cardBorder,
                        },
                        pressed && { opacity: 0.8 },
                      ]}
                      onPress={() => {
                        triggerHaptic('selection');
                        void Linking.openURL(`https://www.youtube.com/watch?v=${tr.key}`);
                      }}>
                      <Ionicons name="logo-youtube" size={13} color={colors.textSecondary} />
                      <Text
                        style={{
                          color: colors.textSecondary,
                          fontSize: Math.round(11.5 * textScale),
                          fontWeight: '600',
                          includeFontPadding: false,
                        }}>
                        {tr.type === 'Teaser' ? 'Teaser' : `Trailer ${idx + 2}`}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
          )}

          {(mediaType === 'book' || mediaType === 'audiobook') && seriesDisplayLabel ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <Pressable
                disabled={!seriesId}
                style={({ pressed }) => [
                  {
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 11,
                    paddingVertical: 6,
                    borderRadius: 9,
                    borderWidth: 1,
                    backgroundColor: colors.primaryBg,
                    borderColor: colors.primary,
                  },
                  pressed && seriesId ? { opacity: 0.82 } : null,
                ]}
                onPress={() => {
                  if (!seriesId) return;
                  triggerHaptic('selection');
                  setSelectedEntity({
                    provider: 'hardcover',
                    mediaType,
                    type: 'book_series',
                    id: seriesId,
                    name: seriesName || seriesDisplayLabel,
                  });
                }}>
                <Ionicons name="layers-outline" size={14} color={colors.primary} />
                <Text
                  style={{
                    color: colors.primary,
                    fontSize: Math.round(11.5 * textScale),
                    fontWeight: '700',
                    includeFontPadding: false,
                  }}>
                  {seriesDisplayLabel}
                </Text>
                {seriesId ? <Ionicons name="chevron-forward" size={12} color={colors.primary} /> : null}
              </Pressable>
            </View>
          ) : null}

          {resolvedOverview ? (
            <View style={[styles.synopsisContainer, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <RichDescriptionText
                text={resolvedOverview}
                expanded={overviewExpanded}
                style={[styles.synopsisText, { fontSize: synopsisFontSize, color: colors.text }]}
                linkColor={colors.primary}
                numberOfLinesWhenCollapsed={4}
              />
              {resolvedOverview.length > 140 ? (
                <Pressable
                  onPress={() => setOverviewExpanded(!overviewExpanded)}
                  style={styles.expandOverviewBtn}>
                  <Text style={[styles.expandOverviewText, { color: colors.primary }]}>
                    {overviewExpanded ? 'Show less' : 'Read more...'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {/* Unified People & Characters Carousel (Clickable & Sizable across all 6 formats) */}
          {rawCarouselEntries.length > 0 ? (
            <View style={styles.castSection}>
              <View style={styles.subSectionHeaderRow}>
                <Text style={[styles.subSectionTitle, { color: colors.textSecondary }]}>
                  {carouselHeading}
                </Text>
                {rawCarouselEntries.length > 10 ? (
                  <Pressable
                    style={[styles.toggleCastBtn, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
                    onPress={() => setLocalShowAllCast(!localShowAllCast)}>
                    <Ionicons
                      name={localShowAllCast ? 'funnel-outline' : 'people-outline'}
                      size={12}
                      color={colors.primary}
                    />
                    <Text style={[styles.toggleCastBtnText, { color: colors.primary }]}>
                      {localShowAllCast ? 'Show Top 10' : `Show All (${rawCarouselEntries.length})`}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.castCarousel}>
                {displayCarouselEntries.map((entry) => (
                  <Pressable
                    key={entry.key}
                    disabled={!entry.entity}
                    style={[styles.castCard, { width: actorCardWidth }]}
                    onPress={() => {
                      if (!entry.entity) return;
                      triggerHaptic('selection');
                      setSelectedEntity(entry.entity);
                    }}>
                    {showActorImages && entry.imageUrl ? (
                      <Image
                        source={{ uri: entry.imageUrl }}
                        style={[
                          styles.castAvatar,
                          {
                            width: actorAvatarSize,
                            height: actorAvatarSize,
                            borderRadius: actorAvatarSize / 2,
                          },
                        ]}
                        contentFit="cover"
                      />
                    ) : (
                      <View
                        style={[
                          styles.castAvatar,
                          styles.castAvatarFallback,
                          {
                            width: actorAvatarSize,
                            height: actorAvatarSize,
                            borderRadius: actorAvatarSize / 2,
                            backgroundColor: colors.cardBorder,
                          },
                        ]}>
                        <Ionicons
                          name={entry.iconName}
                          size={Math.max(12, actorAvatarSize * 0.4)}
                          color={colors.textSecondary}
                        />
                      </View>
                    )}
                    <Text
                      style={[styles.castName, { fontSize: actorNameFontSize, color: colors.text }]}
                      numberOfLines={2}
                      selectable={true}>
                      {entry.name}
                    </Text>
                    <Text style={[styles.castCharacter, { color: colors.textMuted }]} numberOfLines={2} selectable={true}>
                      {entry.roleLabel}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}

          {/* Unified Compact Production & Credits Box (Directly beneath Carousel for all media types) */}
          {hasCreditsBox ? (
            <View style={[styles.metaInfoBox, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              {/* TMDB Video Rows */}
              {isTmdbMediaType(mediaType) && detailedInfo?.directors && detailedInfo.directors.length > 0 ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Director:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {detailedInfo.directors.map((d) => (
                      <Pressable
                        key={`dir-${d.id}`}
                        style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                        onPress={() =>
                          setSelectedEntity({
                            provider: 'tmdb',
                            mediaType,
                            type: 'person',
                            id: d.id,
                            name: d.name,
                            role: 'Director',
                          })
                        }>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{d.name}</Text>
                        <Ionicons name="chevron-forward" size={10} color={colors.primary} />
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {isTmdbMediaType(mediaType) && detailedInfo?.creators && detailedInfo.creators.length > 0 ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Created by:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {detailedInfo.creators.map((c) => (
                      <Pressable
                        key={`creator-${c.id}`}
                        style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                        onPress={() =>
                          setSelectedEntity({
                            provider: 'tmdb',
                            mediaType,
                            type: 'person',
                            id: c.id,
                            name: c.name,
                            role: 'Creator',
                          })
                        }>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{c.name}</Text>
                        <Ionicons name="chevron-forward" size={10} color={colors.primary} />
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {isTmdbMediaType(mediaType) && detailedInfo?.writers && detailedInfo.writers.length > 0 ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Writers:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {detailedInfo.writers.map((w) => (
                      <Pressable
                        key={`writer-${w.id}`}
                        style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                        onPress={() =>
                          setSelectedEntity({
                            provider: 'tmdb',
                            mediaType,
                            type: 'person',
                            id: w.id,
                            name: w.name,
                            role: w.role || 'Writer',
                          })
                        }>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{w.name}</Text>
                        <Ionicons name="chevron-forward" size={10} color={colors.primary} />
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {isTmdbMediaType(mediaType) && detailedInfo?.studios && detailedInfo.studios.length > 0 ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Studios:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {detailedInfo.studios.map((s) => (
                      <Pressable
                        key={`studio-${s.id}`}
                        style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                        onPress={() =>
                          setSelectedEntity({
                            provider: 'tmdb',
                            mediaType,
                            type: 'company',
                            id: s.id,
                            name: s.name,
                            logoPath: s.logoPath,
                          })
                        }>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{s.name}</Text>
                        <Ionicons name="chevron-forward" size={10} color={colors.primary} />
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {isTmdbMediaType(mediaType) && detailedInfo?.networks && detailedInfo.networks.length > 0 ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Network:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {detailedInfo.networks.map((n) => (
                      <Pressable
                        key={`net-${n.id}`}
                        style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                        onPress={() =>
                          setSelectedEntity({
                            provider: 'tmdb',
                            mediaType,
                            type: 'network',
                            id: n.id,
                            name: n.name,
                            logoPath: n.logoPath,
                          })
                        }>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{n.name}</Text>
                        <Ionicons name="chevron-forward" size={10} color={colors.primary} />
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {/* Hardcover Book / Audiobook Rows */}
              {(mediaType === 'book' || mediaType === 'audiobook') && (bookAuthorChips.length > 0 || authors.length > 0) ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Authors:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {bookAuthorChips.length > 0
                      ? bookAuthorChips.map((a) => (
                          <Pressable
                            key={`hc-a-${a.id}`}
                            style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                            onPress={() =>
                              setSelectedEntity({
                                provider: 'hardcover',
                                mediaType,
                                type: 'person',
                                id: a.id,
                                name: a.name,
                                role: a.role,
                                imageUrl: a.imageUrl || null,
                              })
                            }>
                            <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{a.name}</Text>
                            <Ionicons name="chevron-forward" size={10} color={colors.primary} />
                          </Pressable>
                        ))
                      : authors.map((name) => (
                          <View
                            key={`hc-an-${name}`}
                            style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                            <Text style={[styles.metaClickableChipText, { color: colors.text }]} selectable>{name}</Text>
                          </View>
                        ))}
                  </View>
                </View>
              ) : null}

              {mediaType === 'audiobook' && (bookNarratorChips.length > 0 || narrators.length > 0) ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Narrators:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {bookNarratorChips.length > 0
                      ? bookNarratorChips.map((n) => (
                          <Pressable
                            key={`hc-n-${n.id}`}
                            style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                            onPress={() =>
                              setSelectedEntity({
                                provider: 'hardcover',
                                mediaType,
                                type: 'person',
                                id: n.id,
                                name: n.name,
                                role: n.role,
                                imageUrl: n.imageUrl || null,
                              })
                            }>
                            <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{n.name}</Text>
                            <Ionicons name="chevron-forward" size={10} color={colors.primary} />
                          </Pressable>
                        ))
                      : narrators.map((name) => (
                          <View
                            key={`hc-nn-${name}`}
                            style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                            <Text style={[styles.metaClickableChipText, { color: colors.text }]} selectable>{name}</Text>
                          </View>
                        ))}
                  </View>
                </View>
              ) : null}

              {(mediaType === 'book' || mediaType === 'audiobook') && ((bookDetail?.publishers?.length || 0) > 0 || publisher) ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Publisher:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {bookDetail?.publishers && bookDetail.publishers.length > 0 ? (
                      bookDetail.publishers.slice(0, 4).map((p) => (
                        <Pressable
                          key={`hc-p-${p.id}`}
                          style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                          onPress={() =>
                            setSelectedEntity({
                              provider: 'hardcover',
                              mediaType,
                              type: 'company',
                              id: p.id,
                              name: p.name,
                            })
                          }>
                          <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{p.name}</Text>
                          <Ionicons name="chevron-forward" size={10} color={colors.primary} />
                        </Pressable>
                      ))
                    ) : publisher ? (
                      <View style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]} selectable>{publisher}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {(mediaType === 'book' || mediaType === 'audiobook') && seriesName ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Series:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    <Pressable
                      disabled={!seriesId}
                      style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                      onPress={() => {
                        if (!seriesId) return;
                        setSelectedEntity({
                          provider: 'hardcover',
                          mediaType,
                          type: 'book_series',
                          id: seriesId,
                          name: seriesName,
                        });
                      }}>
                      <Text style={[styles.metaClickableChipText, { color: colors.text }]}>
                        {seriesDisplayLabel || seriesName}
                      </Text>
                      {seriesId ? <Ionicons name="chevron-forward" size={10} color={colors.primary} /> : null}
                    </Pressable>
                  </View>
                </View>
              ) : null}

              {(mediaType === 'book' || mediaType === 'audiobook') && (editionFormat || isbn) ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Edition:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {editionFormat ? (
                      <View style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                        <Text style={[styles.metaClickableChipText, { color: colors.textSecondary }]}>{editionFormat}</Text>
                      </View>
                    ) : null}
                    {isbn ? (
                      <View style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                        <Text style={[styles.metaClickableChipText, { color: colors.textSecondary }]} selectable>{isbn}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {/* Metron Comic Rows */}
              {mediaType === 'comic' && comicUniqueCredits.length > 0 ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Creators:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {comicUniqueCredits.slice(0, 8).map((c) => (
                      <Pressable
                        key={`mc-c-${c.id}`}
                        style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                        onPress={() =>
                          setSelectedEntity({
                            provider: 'metron',
                            mediaType: 'comic',
                            type: 'person',
                            id: c.id,
                            name: c.name,
                            role: c.role,
                          })
                        }>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{c.name}</Text>
                        <Ionicons name="chevron-forward" size={10} color={colors.primary} />
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {mediaType === 'comic' && (comicSeriesDetail?.publisher || publisher) ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Publisher:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {comicSeriesDetail?.publisher ? (
                      <Pressable
                        style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                        onPress={() =>
                          setSelectedEntity({
                            provider: 'metron',
                            mediaType: 'comic',
                            type: 'company',
                            id: comicSeriesDetail.publisher!.id,
                            name: comicSeriesDetail.publisher!.name,
                          })
                        }>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]}>
                          {comicSeriesDetail.publisher.name}
                        </Text>
                        <Ionicons name="chevron-forward" size={10} color={colors.primary} />
                      </Pressable>
                    ) : publisher ? (
                      <View style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]} selectable>{publisher}</Text>
                      </View>
                    ) : null}
                    {comicSeriesDetail?.imprint?.name ? (
                      <View style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                        <Text style={[styles.metaClickableChipText, { color: colors.textSecondary }]}>
                          Imprint: {comicSeriesDetail.imprint.name}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {mediaType === 'comic' && (comicSeriesDetail?.series_type?.name || comicSeriesDetail?.status) ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Format:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {comicSeriesDetail?.series_type?.name ? (
                      <View style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                        <Text style={[styles.metaClickableChipText, { color: colors.textSecondary }]}>
                          {comicSeriesDetail.series_type.name}
                        </Text>
                      </View>
                    ) : null}
                    {comicSeriesDetail?.status ? (
                      <View style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                        <Text style={[styles.metaClickableChipText, { color: colors.textSecondary }]}>
                          {comicSeriesDetail.status}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {mediaType === 'comic' && comicSeriesDetail?.associated && comicSeriesDetail.associated.length > 0 ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Related:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {comicSeriesDetail.associated.slice(0, 5).map((assoc) => (
                      <Pressable
                        key={`mc-assoc-${assoc.id}`}
                        style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                        onPress={() => {
                          triggerHaptic('selection');
                          onSwitchMedia({
                            id: assoc.id,
                            mediaType: 'comic',
                            title: assoc.series,
                            posterPath: null,
                          });
                        }}>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{assoc.series}</Text>
                        <Ionicons name="chevron-forward" size={10} color={colors.primary} />
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {/* MangaUpdates Rows */}
              {mediaType === 'manga' && ((mangaDetail?.authors?.length || 0) > 0 || authors.length > 0) ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Authors:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {mangaDetail?.authors && mangaDetail.authors.length > 0
                      ? mangaDetail.authors.map((a, idx) => (
                          <Pressable
                            key={`mu-a-${a.id ?? idx}-${a.name}`}
                            disabled={!a.id}
                            style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                            onPress={() => {
                              if (!a.id) return;
                              setSelectedEntity({
                                provider: 'mangaupdates',
                                mediaType: 'manga',
                                type: 'person',
                                id: a.id,
                                name: a.name,
                                role: a.type,
                                imageUrl: mangaAuthorProfiles[a.id]?.imageUrl || null,
                              });
                            }}>
                            <Text style={[styles.metaClickableChipText, { color: colors.text }]}>
                              {a.name}{a.type ? ` (${a.type})` : ''}
                            </Text>
                            {a.id ? <Ionicons name="chevron-forward" size={10} color={colors.primary} /> : null}
                          </Pressable>
                        ))
                      : authors.map((name) => (
                          <View
                            key={`mu-an-${name}`}
                            style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                            <Text style={[styles.metaClickableChipText, { color: colors.text }]} selectable>{name}</Text>
                          </View>
                        ))}
                  </View>
                </View>
              ) : null}

              {mediaType === 'manga' && mangaDetail?.publications && mangaDetail.publications.length > 0 ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Magazine:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {mangaDetail.publications.map((pub, idx) => (
                      <Pressable
                        key={`mu-mag-${idx}-${pub.name}`}
                        disabled={!pub.publisherId}
                        style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                        onPress={() => {
                          if (!pub.publisherId) return;
                          setSelectedEntity({
                            provider: 'mangaupdates',
                            mediaType: 'manga',
                            type: 'company',
                            id: pub.publisherId,
                            name: pub.publisherName || pub.name,
                          });
                        }}>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{pub.name}</Text>
                        {pub.publisherId ? <Ionicons name="chevron-forward" size={10} color={colors.primary} /> : null}
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {mediaType === 'manga' && mangaOrigPublishers.length > 0 ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Orig. Pub:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {mangaOrigPublishers.map((p, idx) => (
                      <Pressable
                        key={`mu-op-${p.id ?? idx}-${p.name}`}
                        disabled={!p.id}
                        style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                        onPress={() => {
                          if (!p.id) return;
                          setSelectedEntity({
                            provider: 'mangaupdates',
                            mediaType: 'manga',
                            type: 'company',
                            id: p.id,
                            name: p.name,
                          });
                        }}>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{p.name}</Text>
                        {p.id ? <Ionicons name="chevron-forward" size={10} color={colors.primary} /> : null}
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {mediaType === 'manga' && (mangaEngPublishers.length > 0 || (mangaOrigPublishers.length === 0 && publisher)) ? (
                <View style={styles.metaInfoRow}>
                  <Text style={[styles.metaInfoLabel, { color: colors.textSecondary }]}>Eng. Pub:</Text>
                  <View style={styles.metaEntityPillsRow}>
                    {mangaEngPublishers.length > 0 ? (
                      mangaEngPublishers.map((p, idx) => (
                        <Pressable
                          key={`mu-ep-${p.id ?? idx}-${p.name}`}
                          disabled={!p.id}
                          style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                          onPress={() => {
                            if (!p.id) return;
                            setSelectedEntity({
                              provider: 'mangaupdates',
                              mediaType: 'manga',
                              type: 'company',
                              id: p.id,
                              name: p.name,
                            });
                          }}>
                          <Text style={[styles.metaClickableChipText, { color: colors.text }]}>{p.name}</Text>
                          {p.id ? <Ionicons name="chevron-forward" size={10} color={colors.primary} /> : null}
                        </Pressable>
                      ))
                    ) : publisher ? (
                      <View style={[styles.metaClickableChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                        <Text style={[styles.metaClickableChipText, { color: colors.text }]} selectable>{publisher}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}
            </View>
          ) : null}

          {isTmdbMediaType(mediaType) ? renderStreamingAvailability() : renderNonVideoWhereToAccess()}
        </View>
      </>
    );
  };

  // 3. Status Selector
  const renderStatusSelector = () => (
    <>
          <View style={styles.statusHeaderRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>Status</Text>
              {status === 'completed' && isAlsoPlanned && (
                <View style={styles.dualStatusHeaderBadge}>
                  <View style={[styles.statusColorPipSmall, { backgroundColor: '#3b82f6' }]} />
                  <View style={[styles.statusColorPipSmall, { backgroundColor: '#a855f7' }]} />
                  <Text style={styles.dualStatusHeaderText}>Completed + Plan</Text>
                </View>
              )}
            </View>
            {!status && (
              <Text style={styles.unselectedStatusHint}>Tap a status to begin tracking</Text>
            )}
          </View>

          <View style={styles.statusGrid}>
            {(Object.keys(STATUS_CONFIG) as MediaStatus[]).map((st) => {
              const config = STATUS_CONFIG[st];
              const isDualPlannedButton = status === 'completed' && isAlsoPlanned && st === 'plan_to_watch';
              const isSelected = status === st || isDualPlannedButton;
              return (
                <Pressable
                  key={st}
                  style={[
                    styles.statusButton,
                    {
                      backgroundColor: colors.inputBg,
                      borderColor: colors.cardBorder,
                    },
                    isSelected && {
                      backgroundColor: config.bgColor,
                      borderColor: config.color,
                      borderWidth: 1.5,
                    },
                  ]}
                  onPress={() => handleStatusButtonPress(st)}>
                  <View
                    style={[
                      styles.statusColorPip,
                      { backgroundColor: config.color },
                    ]}
                  />
                  <Text
                    style={[
                      styles.statusButtonText,
                      { color: colors.textSecondary },
                      isSelected && { color: config.color, fontWeight: '700' },
                    ]}>
                    {getStatusLabel(st, mediaType, { short: true })}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Dual-Tracking Option for Completed & Planned (Movies & TV Shows) */}
          {status === 'completed' && (
            <Pressable
              style={[
                styles.dualStatusCard,
                {
                  backgroundColor: isAlsoPlanned ? 'rgba(168, 85, 247, 0.12)' : colors.inputBg,
                  borderColor: isAlsoPlanned ? '#a855f7' : colors.cardBorder,
                },
              ]}
              onPress={() => {
                triggerHaptic('selection');
                setIsAlsoPlanned(!isAlsoPlanned);
              }}>
              <View style={styles.dualStatusRow}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                    <Ionicons
                      name="bookmark-outline"
                      size={16}
                      color={isAlsoPlanned ? '#c084fc' : colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.dualStatusCardTitle,
                        { color: isAlsoPlanned ? '#c084fc' : colors.text },
                      ]}>
                      Also on {getStatusLabel('plan_to_watch', mediaType)}
                    </Text>
                    {isAlsoPlanned && (
                      <View style={styles.dualStatusPill}>
                        <Text style={styles.dualStatusPillText}>Active</Text>
                      </View>
                    )}
                  </View>
                  <Text style={[styles.dualStatusCardDesc, { color: colors.textSecondary }]}>
                    {mediaType === 'tv'
                      ? 'Keep completed stats while queueing up for upcoming seasons or future rewatching.'
                      : mediaType === 'audiobook'
                      ? 'Keep completed stats while queueing this audiobook on Plan to Listen for a future relisten.'
                      : mediaType === 'book' || mediaType === 'comic' || mediaType === 'manga'
                      ? 'Keep completed stats while queueing this title on Plan to Read for a future reread.'
                      : 'Keep completed stats while queueing this movie on Plan to Watch for a future rewatch.'}
                  </Text>
                </View>
                <Switch
                  value={isAlsoPlanned}
                  onValueChange={(val) => {
                    triggerHaptic('selection');
                    setIsAlsoPlanned(val);
                  }}
                  trackColor={{ false: colors.cardBorder, true: '#a855f7' }}
                  thumbColor="#ffffff"
                />
              </View>
            </Pressable>
          )}

          {/* Prompt when on Plan to Watch (Movies & TV Shows) */}
          {status === 'plan_to_watch' && (
            <Pressable
              style={[
                styles.dualStatusPromptCard,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.cardBorder,
                },
              ]}
              onPress={() => {
                triggerHaptic('selection');
                setStatus('completed');
                setIsAlsoPlanned(true);
                if (!finishedAt) setFinishedAt(getTodayFormatted(dateFormat));
                if (!finishedTime) setFinishedTime(formatTimeWithSeconds(new Date(), timeFormat));
                if (mediaType === 'tv') {
                  handleMarkEntireShowWatched();
                } else if (mediaType === 'movie' && runtimeMinutes) {
                  setMinutesWatched(runtimeMinutes);
                  setSecondsWatched(runtimeMinutes * 60);
                }
              }}>
              <Ionicons name="checkmark-done-circle-outline" size={20} color="#3b82f6" />
              <View style={{ flex: 1, marginHorizontal: 8 }}>
                <Text style={[styles.dualStatusPromptTitle, { color: colors.text }]}>
                  {mediaType === 'tv'
                    ? 'Finished current seasons?'
                    : mediaType === 'audiobook'
                    ? 'Already listened & planning a relisten?'
                    : mediaType === 'book' || mediaType === 'comic' || mediaType === 'manga'
                    ? 'Already read & planning a reread?'
                    : 'Already watched & planning a rewatch?'}
                </Text>
                <Text style={[styles.dualStatusPromptDesc, { color: colors.textSecondary }]}>
                  {mediaType === 'tv'
                    ? 'Mark as both Completed and Plan to Watch at the same time.'
                    : `Keep it in ${getStatusLabel('plan_to_watch', mediaType)} while also counting it as Completed.`}
                </Text>
              </View>
              <Ionicons name="arrow-forward" size={16} color="#3b82f6" />
            </Pressable>
          )}
    </>
  );

  // 4. TV Episodes & Seasons Breakdown
  const renderTvSection = () => (
    <>
            <View style={styles.tvSection}>
              {/* Master Counter Header */}
              <View style={[styles.progressCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                <View style={styles.progressHeaderRow}>
                  <View>
                    <Text style={[styles.sectionTitle, { color: colors.text }]}>Episodes Watched</Text>
                    <Text style={[styles.progressSubtitle, { color: colors.textSecondary }]}>
                      {totalEpisodes
                        ? `Overall: ${watchedEpisodesCount} of ${totalEpisodes} episodes${
                            specialsEpisodesCount > 0 ? ` (+${specialsEpisodesCount} specials)` : ''
                          }`
                        : `${watchedEpisodesCount} episodes watched`}
                    </Text>
                  </View>

                  {totalEpisodes ? (
                    <View style={[styles.fractionBadge, { backgroundColor: colors.primaryBg }]}>
                      <Text style={[styles.fractionBadgeText, { color: colors.primary }]}>
                        {watchedEpisodesCount} / {totalEpisodes}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {/* Master Stepper */}
                <View style={styles.stepperContainer}>
                  <Pressable
                    style={[styles.stepperBtn, { backgroundColor: colors.primary }, watchedEpisodesCount <= 0 && styles.stepperDisabled]}
                    onPress={handleDecrementLastEpisode}
                    disabled={watchedEpisodesCount <= 0}>
                    <Ionicons name="remove" size={18} color="#ffffff" />
                  </Pressable>

                  <View style={styles.stepperValueContainer}>
                    <Text style={[styles.stepperValue, { color: colors.text }]} selectable={true}>{watchedEpisodesCount}</Text>
                    <Text style={[styles.stepperSubLabel, { color: colors.textSecondary }]}>
                      {totalEpisodes ? `of ${totalEpisodes}` : 'watched'}
                    </Text>
                  </View>

                  <Pressable
                    style={[
                      styles.stepperBtn,
                      { backgroundColor: colors.primary },
                      totalEpisodes !== null && watchedEpisodesCount >= totalEpisodes && styles.stepperDisabled,
                    ]}
                    onPress={handleIncrementNextEpisode}
                    disabled={totalEpisodes !== null && watchedEpisodesCount >= totalEpisodes}>
                    <Ionicons name="add" size={18} color="#ffffff" />
                  </Pressable>
                </View>

                {/* Master Quick Actions */}
                <View style={styles.quickActionsRow}>
                  <Pressable
                    style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                    onPress={handleIncrementNextEpisode}>
                    <Text style={[styles.quickPillText, { color: colors.textSecondary }]}>+1 Ep</Text>
                  </Pressable>
                  {totalEpisodes ? (
                    <Pressable
                      style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                      onPress={handleMarkEntireShowWatched}>
                      <Text style={[styles.quickPillText, { color: colors.textSecondary }]}>All ({totalEpisodes})</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                    onPress={handleResetAllEpisodes}>
                    <Text style={[styles.quickPillText, { color: colors.textSecondary }]}>Reset (0)</Text>
                  </Pressable>
                  {status === 'completed' && isAlsoPlanned && (
                    <Pressable
                      style={[
                        styles.quickPill,
                        { backgroundColor: 'rgba(168, 85, 247, 0.14)', borderColor: '#a855f7' },
                      ]}
                      onPress={handleCompletePlannedRewatch}>
                      <Text style={[styles.quickPillText, { color: '#c084fc', fontWeight: '700' }]}>
                        Complete Planned Rewatch (+1)
                      </Text>
                    </Pressable>
                  )}
                </View>

                {/* TV Rewatch Counter */}
                <View style={[styles.rewatchRow, { borderTopColor: colors.divider }]}>
                  <View style={styles.rewatchInfo}>
                    <Ionicons name="repeat" size={16} color={colors.primary} />
                    <Text style={[styles.rewatchText, { color: colors.textSecondary }]}>Rewatched:</Text>
                    <Text style={[styles.rewatchCount, { color: colors.text }]}>
                      {rewatchCount > 0 ? `${rewatchCount}×` : '0 times'}
                    </Text>
                  </View>

                  <View style={styles.rewatchControlGroup}>
                    <Pressable
                      style={[styles.rewatchMiniBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }, rewatchCount <= 0 && styles.stepperDisabled]}
                      onPress={() => {
                        triggerHaptic('selection');
                        setRewatchCount((c) => Math.max(0, c - 1));
                      }}
                      disabled={rewatchCount <= 0}>
                      <Ionicons name="remove" size={14} color={colors.text} />
                    </Pressable>
                    <Pressable
                      style={[styles.rewatchMiniBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                      onPress={handleIncrementRewatch}>
                      <Ionicons name="add" size={14} color={colors.text} />
                    </Pressable>
                    <Pressable
                      style={[styles.rewatchBtn, { backgroundColor: colors.primary }]}
                      onPress={handleStartTvRewatch}>
                      <Ionicons name="refresh" size={13} color="#ffffff" />
                      <Text style={styles.rewatchBtnText}>Start Rewatch</Text>
                    </Pressable>
                  </View>
                </View>
              </View>

              {/* Seasons & Episodes Breakdown Accordion */}
              <View style={styles.seasonsHeaderRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>Seasons & Episodes</Text>
                  <Text style={[styles.sectionSubHelp, { color: colors.textSecondary }]}>
                    Tap any episode to mark as watched. Tap a season header to expand.
                  </Text>
                </View>

                {hasSpecials && (
                  <Pressable
                    style={[
                      styles.specialsToggleBtn,
                      { backgroundColor: colors.card, borderColor: colors.cardBorder },
                      localShowSpecials && [styles.specialsToggleBtnActive, { backgroundColor: colors.primaryBg, borderColor: colors.primary }],
                    ]}
                    onPress={() => setLocalShowSpecials((v) => !v)}>
                    <Ionicons
                      name={localShowSpecials ? 'sparkles' : 'sparkles-outline'}
                      size={12}
                      color={localShowSpecials ? colors.primary : colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.specialsToggleBtnText,
                        { color: colors.textSecondary },
                        localShowSpecials && [styles.specialsToggleBtnTextActive, { color: colors.primary }],
                      ]}>
                      Specials {localShowSpecials ? 'On' : 'Off'}
                    </Text>
                  </Pressable>
                )}
              </View>

              <View style={styles.seasonsAccordionContainer}>
                {displaySeasons.map((season) => {
                  const sNum = season.seasonNumber;
                  const epCount = season.episodeCount;
                  const isExpanded = expandedSeason === sNum;
                  const episodesList = episodesBySeason[sNum] || [];
                  const isLoadingSeason = loadingSeasonEpisodes[sNum];

                  let seasonWatched = 0;
                  for (let i = 1; i <= epCount; i++) {
                    if (watchedKeys.has(`s${sNum}_e${i}`)) seasonWatched++;
                  }
                  const isSeasonComplete = seasonWatched >= epCount && epCount > 0;

                  return (
                    <View key={`season-${sNum}`} style={[styles.seasonCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                      {/* Season Header */}
                      <Pressable
                        style={styles.seasonHeader}
                        onPress={() => handleToggleSeasonExpand(sNum)}>
                        <View style={styles.seasonHeaderLeft}>
                          {showSeasonEpisodeImages && season.posterPath ? (
                            <Image
                              source={{
                                uri: TMDBService.getImageUrl(season.posterPath, 'w185') || '',
                              }}
                              style={styles.seasonPosterThumb}
                              contentFit="cover"
                            />
                          ) : (
                            <Ionicons
                              name={
                                isSeasonComplete
                                  ? 'checkmark-circle'
                                  : sNum === 0
                                  ? 'sparkles'
                                  : 'layers-outline'
                              }
                              size={18}
                              color={
                                isSeasonComplete
                                  ? '#22c55e'
                                  : sNum === 0
                                  ? '#fbbf24'
                                  : colors.primary
                              }
                            />
                          )}
                          <View style={styles.seasonTitleGroup}>
                            <View style={styles.seasonNameRow}>
                              <Text style={[styles.seasonNameText, { fontSize: seasonHeaderFontSize, color: colors.text }]} selectable={true}>
                                {sNum === 0
                                  ? (season.name || 'Specials')
                                  : (season.name || `Season ${sNum}`)}
                              </Text>
                              {sNum === 0 && (
                                <View style={styles.specialsBadge}>
                                  <Text style={styles.specialsBadgeText}>Special</Text>
                                </View>
                              )}
                            </View>
                            <Text style={[styles.seasonMetaText, { color: colors.textSecondary }]} selectable={true}>
                              {seasonWatched} / {epCount} watched{sNum === 0 ? ' (Excluded from AVG)' : ''}
                            </Text>
                          </View>
                        </View>

                        <View style={styles.seasonHeaderRight}>
                          {(seasonRatings[sNum] || 0) > 0 && (
                            <View style={styles.epRowRatingBadge}>
                              <Ionicons name="star" size={10} color="#fbbf24" />
                              <Text style={styles.epRowRatingText}>
                                {seasonRatings[sNum]}
                              </Text>
                            </View>
                          )}

                          <Pressable
                            style={[
                              styles.seasonInfoBtn,
                              { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                            ]}
                            hitSlop={6}
                            onPress={(e) => {
                              e.stopPropagation();
                              triggerHaptic('selection');
                              setSelectedSeasonForDetail({ sNum, season });
                            }}>
                            <Ionicons
                              name="information-circle-outline"
                              size={18}
                              color={colors.primary}
                            />
                          </Pressable>

                          <Pressable
                            style={[
                              styles.seasonCompleteBtn,
                              { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                              isSeasonComplete && styles.seasonCompleteBtnActive,
                            ]}
                            onPress={(e) => {
                              e.stopPropagation();
                              handleToggleWholeSeason(sNum, epCount);
                            }}>
                            <Text
                              style={[
                                styles.seasonCompleteBtnText,
                                { color: colors.primary },
                                isSeasonComplete && styles.seasonCompleteBtnTextActive,
                              ]}>
                              {isSeasonComplete ? 'Reset' : 'Complete'}
                            </Text>
                          </Pressable>

                          <Ionicons
                            name={isExpanded ? 'chevron-up' : 'chevron-down'}
                            size={18}
                            color={colors.textSecondary}
                          />
                        </View>
                      </Pressable>

                      {/* Expanded Episodes List */}
                      {isExpanded && (
                        <View style={[styles.episodesListContainer, { backgroundColor: colors.background, borderTopColor: colors.divider }]}>
                          {isLoadingSeason ? (
                            <View style={styles.episodesLoadingRow}>
                              <ActivityIndicator size="small" color={colors.primary} />
                              <Text style={[styles.episodesLoadingText, { color: colors.primary }]}>Loading episode details...</Text>
                            </View>
                          ) : (
                            Array.from({ length: epCount }).map((_, idx) => {
                              const epNum = idx + 1;
                              const epKey = `s${sNum}_e${epNum}`;
                              const isWatched = watchedKeys.has(epKey);
                              const detail = episodesList.find((e) => e.episodeNumber === epNum);

                              return (
                                <Pressable
                                  key={epKey}
                                  style={[
                                    styles.episodeRow,
                                    { paddingVertical: epRowPadV, borderBottomColor: colors.divider },
                                    isWatched && styles.episodeRowWatched,
                                  ]}
                                  delayLongPress={350}
                                  onLongPress={() =>
                                    setSelectedEpisodeForDetail({
                                      sNum,
                                      epNum,
                                      detail,
                                      isWatched,
                                    })
                                  }
                                  onPress={() => handleToggleEpisode(sNum, epNum)}>
                                  <View style={styles.episodeLeft}>
                                    <View
                                      style={[
                                        styles.checkbox,
                                        {
                                          width: episodeCheckboxSize,
                                          height: episodeCheckboxSize,
                                          borderRadius: Math.round(episodeCheckboxSize / 4),
                                          borderColor: colors.cardBorder,
                                        },
                                        isWatched && styles.checkboxWatched,
                                      ]}>
                                      {isWatched && (
                                        <Ionicons
                                          name="checkmark"
                                          size={Math.max(12, episodeCheckboxSize - 10)}
                                          color="#ffffff"
                                        />
                                      )}
                                    </View>

                                    {/* Episode 16:9 thumbnail if setting enabled */}
                                    {showSeasonEpisodeImages && detail?.stillPath ? (
                                      <Image
                                        source={{
                                          uri:
                                            TMDBService.getImageUrl(detail.stillPath, 'w185') ||
                                            '',
                                        }}
                                        style={[
                                          styles.episodeStillThumb,
                                          { width: episodeStillWidth, height: episodeStillHeight },
                                        ]}
                                        contentFit="cover"
                                      />
                                    ) : null}

                                    <View style={styles.episodeTextContainer}>
                                      <Text
                                        style={[
                                          styles.episodeTitleText,
                                          {
                                            fontSize: episodeTitleFontSize,
                                            lineHeight: Math.round(episodeTitleFontSize * 1.35),
                                            color: colors.text,
                                          },
                                          isWatched && styles.episodeTitleTextWatched,
                                        ]}
                                        selectable={true}>
                                        {epNum}. {detail?.name || `Episode ${epNum}`}
                                      </Text>

                                      {(detail?.runtime || detail?.airDate) ? (
                                        <Text style={[styles.episodeSubInfoText, { color: colors.textMuted }]} selectable={true}>
                                          {detail?.runtime ? `${detail.runtime}m` : ''}
                                          {detail?.runtime && detail?.airDate ? ' • ' : ''}
                                          {detail?.airDate ? formatDateDisplay(detail.airDate, dateFormat) : ''}
                                        </Text>
                                      ) : null}
                                    </View>
                                  </View>

                                  <View style={styles.episodeRight}>
                                    {(episodeRatings[epKey] || 0) > 0 && (
                                      <View style={styles.epRowRatingBadge}>
                                        <Ionicons name="star" size={Math.max(8, Math.round(10 * ratingScale))} color="#fbbf24" />
                                        <Text style={[styles.epRowRatingText, { fontSize: Math.max(9, Math.round(11 * ratingScale)) }]}>
                                          {episodeRatings[epKey]}
                                        </Text>
                                      </View>
                                    )}

                                    <View
                                      style={[
                                        styles.watchedBadge,
                                        { backgroundColor: colors.inputBg },
                                        isWatched && styles.watchedBadgeActive,
                                      ]}>
                                      <Text
                                        style={[
                                          styles.watchedBadgeText,
                                          { color: colors.textMuted },
                                          isWatched && styles.watchedBadgeTextActive,
                                        ]}>
                                        {isWatched ? 'Watched' : 'Unwatched'}
                                      </Text>
                                    </View>

                                    <Pressable
                                      style={styles.episodeInfoBtn}
                                      hitSlop={10}
                                      onPress={(e) => {
                                        e.stopPropagation();
                                        setSelectedEpisodeForDetail({
                                          sNum,
                                          epNum,
                                          detail,
                                          isWatched,
                                        });
                                      }}>
                                      <Ionicons
                                        name="information-circle-outline"
                                        size={20}
                                        color={colors.textSecondary}
                                      />
                                    </Pressable>
                                  </View>
                                </Pressable>
                              );
                            })
                          )}
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            </View>
    </>
  );

  // 5. Movie Viewing Progress
  const renderMovieSection = () => {
    const movieProgressRatio =
      runtimeMinutes && runtimeMinutes > 0
        ? Math.max(0, Math.min(1, secondsWatched / (runtimeMinutes * 60)))
        : 0;
    const movieProgressPct = Math.round(movieProgressRatio * 100);

    return (
      <>
        <View style={[styles.progressCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
          <View style={styles.progressHeaderRow}>
            <View>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>Movie Viewing Progress</Text>
              <Text style={[styles.progressSubtitle, { color: colors.textSecondary }]}>
                {runtimeMinutes
                  ? `Total Runtime: ${formatRuntime(runtimeMinutes)} (${runtimeMinutes} min)`
                  : 'Track viewing time'}
              </Text>
            </View>

            {runtimeMinutes && secondsWatched > 0 ? (
              <View style={[styles.fractionBadge, { backgroundColor: colors.primaryBg }]}>
                <Text style={[styles.fractionBadgeText, { color: colors.primary }]}>
                  {minutesWatched} / {runtimeMinutes}m
                </Text>
              </View>
            ) : null}
          </View>

          {runtimeMinutes ? (
            <View style={{ marginTop: 12, marginBottom: 12, gap: 10 }}>
              {/* Clickable HH:MM:SS Time Box */}
              <View style={{ alignItems: 'center' }}>
                <Pressable
                  style={({ pressed }) => [
                    {
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 10,
                      paddingHorizontal: 18,
                      paddingVertical: 10,
                      borderRadius: 12,
                      borderWidth: 1.5,
                      backgroundColor: colors.card,
                      borderColor: secondsWatched > 0 ? colors.primary : colors.cardBorder,
                    },
                    pressed && { opacity: 0.8 },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setShowMovieTimePicker(true);
                  }}>
                  <Ionicons name="time-outline" size={18} color={colors.primary} />
                  <Text
                    style={{
                      color: colors.text,
                      fontSize: 20,
                      fontWeight: '800',
                      fontVariant: ['tabular-nums'],
                    }}
                    selectable={true}>
                    {formatSecondsToHHMMSS(secondsWatched)}
                  </Text>
                  <Text
                    style={{
                      color: colors.textSecondary,
                      fontSize: 13,
                      fontWeight: '600',
                      fontVariant: ['tabular-nums'],
                    }}>
                    / {formatMinutesToHHMMSS(runtimeMinutes)}
                  </Text>
                  <Ionicons name="create-outline" size={15} color={colors.textSecondary} />
                </Pressable>
              </View>

              {/* Visual Progress Bar */}
              <View style={{ gap: 5 }}>
                <View
                  style={{
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: colors.card,
                    borderWidth: 1,
                    borderColor: colors.cardBorder,
                    overflow: 'hidden',
                  }}>
                  <View
                    style={{
                      width: `${movieProgressPct}%`,
                      height: '100%',
                      backgroundColor: colors.primary,
                      borderRadius: 4,
                    }}
                  />
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ color: colors.textMuted, fontSize: 10.5, fontWeight: '600' }}>00:00:00</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 11, fontWeight: '700' }}>
                    {movieProgressPct}% watched ({minutesWatched}m)
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: 10.5, fontWeight: '600' }}>
                    {formatMinutesToHHMMSS(runtimeMinutes)}
                  </Text>
                </View>
              </View>
            </View>
          ) : null}

          <View style={styles.quickActionsRow}>
            {runtimeMinutes ? (
              <>
                <Pressable
                  style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                  onPress={() => handleMinutesChange(runtimeMinutes)}>
                  <Text style={[styles.quickPillText, { color: colors.textSecondary }]}>Watched Entire Movie</Text>
                </Pressable>
                {secondsWatched > 0 ? (
                  <Pressable
                    style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                    onPress={() => handleSecondsChange(0)}>
                    <Text style={[styles.quickPillText, { color: colors.textSecondary }]}>Reset (0m)</Text>
                  </Pressable>
                ) : null}
              </>
            ) : null}
            {status === 'completed' && isAlsoPlanned && (
              <Pressable
                style={[
                  styles.quickPill,
                  { backgroundColor: 'rgba(168, 85, 247, 0.14)', borderColor: '#a855f7' },
                ]}
                onPress={handleCompletePlannedRewatch}>
                <Text style={[styles.quickPillText, { color: '#c084fc', fontWeight: '700' }]}>
                  Complete Planned Rewatch (+1)
                </Text>
              </Pressable>
            )}
          </View>

          {/* Rewatch Counter */}
          <View style={[styles.rewatchRow, { borderTopColor: colors.divider }]}>
            <View style={styles.rewatchInfo}>
              <Ionicons name="repeat" size={16} color={colors.primary} />
              <Text style={[styles.rewatchText, { color: colors.textSecondary }]}>Rewatched:</Text>
              <Text style={[styles.rewatchCount, { color: colors.text }]}>
                {rewatchCount > 0 ? `${rewatchCount}×` : '0 times'}
              </Text>
            </View>

            <View style={styles.rewatchControlGroup}>
              <Pressable
                style={[styles.rewatchMiniBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }, rewatchCount <= 0 && styles.stepperDisabled]}
                onPress={() => {
                  triggerHaptic('selection');
                  setRewatchCount((c) => Math.max(0, c - 1));
                }}
                disabled={rewatchCount <= 0}>
                <Ionicons name="remove" size={14} color={colors.text} />
              </Pressable>
              <Pressable
                style={[styles.rewatchMiniBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                onPress={handleIncrementRewatch}>
                <Ionicons name="add" size={14} color={colors.text} />
              </Pressable>
              <Pressable
                style={[styles.rewatchBtn, { backgroundColor: colors.primary }]}
                onPress={handleStartMovieRewatch}>
                <Ionicons name="refresh" size={13} color="#ffffff" />
                <Text style={styles.rewatchBtnText}>Start Rewatch</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </>
    );
  };

  // 6. Score Selector
  const renderScoreSelector = () => (
    <>
          <View style={styles.scoreHeaderRow}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Your Score</Text>
            <Text style={styles.scoreActiveLabel}>{currentScoreLabel}</Text>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.scoreSelectorRow}>
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((s) => {
              const isSelected = score === s;
              return (
                <Pressable
                  key={s}
                  style={[
                    styles.scorePill,
                    {
                      backgroundColor: colors.inputBg,
                      borderColor: colors.cardBorder,
                    },
                    isSelected && [
                      styles.scorePillActive,
                      {
                        backgroundColor: colors.primary,
                        borderColor: colors.primary,
                      },
                    ],
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setScore(s);
                  }}>
                  <Text
                    style={[
                      styles.scorePillText,
                      { color: colors.textSecondary },
                      isSelected && [styles.scorePillTextActive, { color: '#ffffff' }],
                    ]}>
                    {s === 0 ? '-' : s}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

    </>
  );

  // 7. Watch Dates
  const renderDatesSection = () => (
    <>
          <View style={[styles.datesCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
            <Pressable
              style={styles.datesCardHeader}
              onPress={() => setShowDatesSection(!showDatesSection)}>
              <View style={styles.datesHeaderLeft}>
                <Ionicons name="calendar" size={18} color={colors.primary} />
                <View>
                  <Text style={[styles.datesCardTitle, { color: colors.text }]}>
                    {mediaType === 'audiobook'
                      ? `Listening Dates (${dateFormat})`
                      : mediaType === 'book' || mediaType === 'comic' || mediaType === 'manga'
                      ? `Reading Dates (${dateFormat})`
                      : `Watch Dates (${dateFormat})`}
                  </Text>
                  {durationLabel ? (
                    <Text style={[styles.durationSummaryText, { color: colors.primary }]}>{durationLabel}</Text>
                  ) : (
                    <Text style={[styles.datesSubText, { color: colors.textSecondary }]}>
                      {existingRecord ? `Added ${getRelativeTime(addedAt)}` : 'Set start & finish dates'}
                    </Text>
                  )}
                </View>
              </View>
              <Ionicons
                name={showDatesSection ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={colors.textSecondary}
              />
            </Pressable>

            {showDatesSection && (
              <View style={[styles.datesExpandedContent, { borderTopColor: colors.divider }]}>
                {/* Date Added */}
                <View style={styles.dateRow}>
                  <View style={styles.dateLabelGroup}>
                    <Text style={[styles.dateLabel, { color: colors.textSecondary }]}>Date Added:</Text>
                    <Text style={[styles.dateRelativeText, { color: colors.textMuted }]}>
                      ({getRelativeTime(addedAt)})
                    </Text>
                  </View>
                  <Text style={[styles.dateStaticValue, { color: colors.text }]} selectable={true}>{formatDateDisplay(addedAt, dateFormat)}</Text>
                </View>

                {/* Started Watching Date and Time Pickers */}
                <View style={styles.dateRow}>
                  <Text style={[styles.dateLabel, { color: colors.textSecondary }]}>Started:</Text>
                  <View style={styles.dateButtonGroup}>
                    <Pressable
                      style={[styles.datePickerTriggerBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                      onPress={() => setDatePickerTarget('started')}>
                      <Text
                        style={[
                          styles.datePickerTriggerText,
                          { color: colors.text },
                          !startedAt && styles.datePickerTriggerPlaceholder,
                        ]}>
                        {startedAt || dateFormat}
                      </Text>
                    </Pressable>

                    <Pressable
                      style={[styles.datePickerTriggerBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                      onPress={() => setShowStartedTimePicker(true)}>
                      <Text
                        style={[
                          styles.datePickerTriggerText,
                          { color: colors.text },
                          !startedTime && styles.datePickerTriggerPlaceholder,
                        ]}>
                        {startedTime || 'Time'}
                      </Text>
                    </Pressable>

                    <Pressable
                      style={[styles.dateQuickBtn, { backgroundColor: colors.card }]}
                      onPress={() => {
                        const now = new Date();
                        setStartedAt(getTodayFormatted(dateFormat));
                        setStartedTime(formatTimeWithSeconds(now, timeFormat));
                      }}>
                      <Text style={[styles.dateQuickText, { color: colors.primary }]}>Today</Text>
                    </Pressable>

                    {(startedAt || startedTime) ? (
                      <Pressable
                        style={styles.dateClearBtn}
                        hitSlop={8}
                        onPress={() => {
                          setStartedAt('');
                          setStartedTime('');
                        }}>
                        <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
                      </Pressable>
                    ) : null}
                  </View>
                </View>

                {/* Finished Watching Date and Time Pickers */}
                <View style={styles.dateRow}>
                  <Text style={[styles.dateLabel, { color: colors.textSecondary }]}>Finished:</Text>
                  <View style={styles.dateButtonGroup}>
                    <Pressable
                      style={[styles.datePickerTriggerBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                      onPress={() => setDatePickerTarget('finished')}>
                      <Text
                        style={[
                          styles.datePickerTriggerText,
                          { color: colors.text },
                          !finishedAt && styles.datePickerTriggerPlaceholder,
                        ]}>
                        {finishedAt || dateFormat}
                      </Text>
                    </Pressable>

                    <Pressable
                      style={[styles.datePickerTriggerBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                      onPress={() => setShowFinishedTimePicker(true)}>
                      <Text
                        style={[
                          styles.datePickerTriggerText,
                          { color: colors.text },
                          !finishedTime && styles.datePickerTriggerPlaceholder,
                        ]}>
                        {finishedTime || 'Time'}
                      </Text>
                    </Pressable>

                    <Pressable
                      style={[styles.dateQuickBtn, { backgroundColor: colors.card }]}
                      onPress={() => {
                        const now = new Date();
                        setFinishedAt(getTodayFormatted(dateFormat));
                        setFinishedTime(formatTimeWithSeconds(now, timeFormat));
                      }}>
                      <Text style={[styles.dateQuickText, { color: colors.primary }]}>Now</Text>
                    </Pressable>

                    {(finishedAt || finishedTime) ? (
                      <Pressable
                        style={styles.dateClearBtn}
                        hitSlop={8}
                        onPress={() => {
                          setFinishedAt('');
                          setFinishedTime('');
                        }}>
                        <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
                      </Pressable>
                    ) : null}
                  </View>
                </View>

                {/* On-Hold Paused Days (Collapsible Dropdown for fine tuning) */}
                {(effectivePausedDays > 0 || status === 'on_hold') && (
                  <View style={{ marginBottom: 4 }}>
                    <Pressable
                      style={styles.holdDropdownTrigger}
                      onPress={() => {
                        triggerHaptic('selection');
                        setShowHoldAdjustment(!showHoldAdjustment);
                      }}>
                      <View style={styles.dateLabelGroup}>
                        <Text style={[styles.dateLabel, { color: colors.textSecondary }]}>Paused on Hold:</Text>
                        {status === 'on_hold' && (
                          <Text style={[styles.dateRelativeText, { color: '#f59e0b' }]}>
                            (currently paused)
                          </Text>
                        )}
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={[styles.dateStaticValue, { color: colors.text }]}>
                          {effectivePausedDays} {effectivePausedDays === 1 ? 'day' : 'days'}
                        </Text>
                        <Ionicons
                          name={showHoldAdjustment ? 'chevron-up' : 'chevron-down'}
                          size={14}
                          color={colors.textSecondary}
                        />
                      </View>
                    </Pressable>

                    {showHoldAdjustment && (
                      <View
                        style={[
                          styles.holdDropdownContent,
                          { backgroundColor: colors.card, borderColor: colors.cardBorder },
                        ]}>
                        <Text style={[styles.holdDropdownHint, { color: colors.textMuted }]}>
                          Use the calendar to pick your break period or fine-tune days directly.
                        </Text>

                        {/* Calendar System Container */}
                        <View style={[styles.holdCalendarContainer, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                          {/* Range Inputs (From / To) */}
                          <View style={styles.holdRangeInputsRow}>
                            <View style={styles.holdRangeInputBlock}>
                              <Text style={[styles.holdRangeInputLabel, { color: colors.textSecondary }]}>Pause From:</Text>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                <Pressable
                                  style={[
                                    styles.holdRangeInputBtn,
                                    { backgroundColor: colors.card, borderColor: activeHoldTarget === 'start' ? colors.primary : colors.cardBorder },
                                  ]}
                                  onPress={() => {
                                    triggerHaptic('selection');
                                    setActiveHoldTarget('start');
                                    setDatePickerTarget('holdRangeStart');
                                  }}>
                                  <Text
                                    style={[
                                      styles.holdRangeInputText,
                                      { color: holdRangeStart ? colors.text : colors.textMuted },
                                    ]}
                                    numberOfLines={1}>
                                    {holdRangeStart || 'Select Date'}
                                  </Text>
                                </Pressable>
                                <Pressable
                                  style={[styles.holdQuickPresetBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                                  onPress={() => {
                                    const todayStr = getTodayFormatted(dateFormat);
                                    setHoldRangeStart(todayStr);
                                    if (status === 'on_hold') {
                                      setOnHoldStartedAt(new Date().toISOString());
                                    }
                                    const d = new Date();
                                    setHoldCalendarMonth(d.getMonth());
                                    setHoldCalendarYear(d.getFullYear());
                                    setActiveHoldTarget('end');
                                  }}>
                                  <Text style={[styles.holdQuickPresetText, { color: colors.primary }]}>Today</Text>
                                </Pressable>
                              </View>
                            </View>

                            <View style={styles.holdRangeInputBlock}>
                              <Text style={[styles.holdRangeInputLabel, { color: colors.textSecondary }]}>Pause To:</Text>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                <Pressable
                                  style={[
                                    styles.holdRangeInputBtn,
                                    { backgroundColor: colors.card, borderColor: activeHoldTarget === 'end' ? colors.primary : colors.cardBorder },
                                  ]}
                                  onPress={() => {
                                    triggerHaptic('selection');
                                    setActiveHoldTarget('end');
                                    setDatePickerTarget('holdRangeEnd');
                                  }}>
                                  <Text
                                    style={[
                                      styles.holdRangeInputText,
                                      { color: holdRangeEnd ? colors.text : colors.textMuted },
                                    ]}
                                    numberOfLines={1}>
                                    {holdRangeEnd || 'Select Date'}
                                  </Text>
                                </Pressable>
                                <Pressable
                                  style={[styles.holdQuickPresetBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                                  onPress={() => {
                                    const todayStr = getTodayFormatted(dateFormat);
                                    setHoldRangeEnd(todayStr);
                                    if (holdRangeStart) {
                                      const sIso = parseFormattedDateToIso(holdRangeStart, dateFormat);
                                      const eIso = new Date().toISOString();
                                      if (sIso) {
                                        const diff = getDaysDifference(sIso, eIso);
                                        if (diff !== null) setOnHoldDays(diff);
                                      }
                                    }
                                    const d = new Date();
                                    setHoldCalendarMonth(d.getMonth());
                                    setHoldCalendarYear(d.getFullYear());
                                    setActiveHoldTarget('start');
                                  }}>
                                  <Text style={[styles.holdQuickPresetText, { color: colors.primary }]}>Today</Text>
                                </Pressable>
                              </View>
                            </View>
                          </View>

                          {/* Month Navigator Header */}
                          <View style={styles.holdNavRow}>
                            <Pressable style={styles.holdNavBtn} onPress={handleHoldPrevMonth}>
                              <Ionicons name="chevron-back" size={16} color={colors.text} />
                            </Pressable>
                            <Text style={[styles.holdNavTitle, { color: colors.text }]}>
                              {HOLD_MONTH_NAMES[holdCalendarMonth]} {holdCalendarYear}
                            </Text>
                            <Pressable style={styles.holdNavBtn} onPress={handleHoldNextMonth}>
                              <Ionicons name="chevron-forward" size={16} color={colors.text} />
                            </Pressable>
                          </View>

                          {/* Weekday headers */}
                          <View style={styles.holdWeekdaysRow}>
                            {HOLD_WEEKDAY_NAMES.map((w, idx) => (
                              <Text key={idx} style={[styles.holdWeekdayText, { color: colors.textMuted }]}>
                                {w}
                              </Text>
                            ))}
                          </View>

                          {/* Days Grid */}
                          <View style={styles.holdDaysGrid}>
                            {Array.from({ length: firstDayWeekdayHoldMonth }).map((_, idx) => (
                              <View key={`empty-${idx}`} style={styles.holdDayCell} />
                            ))}

                            {Array.from({ length: daysInHoldMonth }).map((_, idx) => {
                              const day = idx + 1;
                              const monthStr = String(holdCalendarMonth + 1).padStart(2, '0');
                              const dayStr = String(day).padStart(2, '0');
                              const thisIsoShort = `${holdCalendarYear}-${monthStr}-${dayStr}`;

                              const isStart = startIsoShort === thisIsoShort;
                              const isEnd = endIsoShort === thisIsoShort;
                              const isInRange = Boolean(
                                startIsoShort && endIsoShort && thisIsoShort > startIsoShort && thisIsoShort < endIsoShort
                              );
                              const isToday = todayIsoShort === thisIsoShort;

                              return (
                                <Pressable
                                  key={`day-${day}`}
                                  style={[
                                    styles.holdDayCell,
                                    isInRange && [styles.holdDayCellInRange, { backgroundColor: colors.primaryBg }],
                                    (isStart || isEnd) && [styles.holdDayCellSelected, { backgroundColor: colors.primary }],
                                    isToday && !isStart && !isEnd && [styles.holdDayCellToday, { borderColor: colors.primary }],
                                  ]}
                                  onPress={() => handleSelectHoldDay(day)}>
                                  <Text
                                    style={[
                                      styles.holdDayText,
                                      { color: colors.text },
                                      (isStart || isEnd) && styles.holdDayTextSelected,
                                      isInRange && { color: colors.primary, fontWeight: '700' },
                                    ]}>
                                    {day}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>

                          {/* Summary pill if range selected */}
                          {(holdRangeStart || onHoldDays > 0) && (
                            <View style={[styles.holdSummaryPill, { backgroundColor: colors.primaryBg }]}>
                              <Ionicons name="calendar" size={13} color={colors.primary} />
                              <Text style={[styles.holdSummaryText, { color: colors.primary }]}>
                                {holdRangeStart && holdRangeEnd
                                  ? `${onHoldDays} days selected (${holdRangeStart} - ${holdRangeEnd})`
                                  : holdRangeStart && status === 'on_hold'
                                  ? `Paused since ${holdRangeStart} (${currentOngoingHoldDays}d ongoing)`
                                  : `${onHoldDays} paused days logged`}
                              </Text>
                            </View>
                          )}

                          {/* Quick Interval Preset Chips */}
                          <View style={styles.holdQuickPresetsRow}>
                            <Pressable
                              style={[styles.holdPresetChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                              onPress={() => handleApplyHoldPreset(7)}>
                              <Text style={[styles.holdPresetChipText, { color: colors.textSecondary }]}>+7 Days</Text>
                            </Pressable>
                            <Pressable
                              style={[styles.holdPresetChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                              onPress={() => handleApplyHoldPreset(14)}>
                              <Text style={[styles.holdPresetChipText, { color: colors.textSecondary }]}>+14 Days</Text>
                            </Pressable>
                            <Pressable
                              style={[styles.holdPresetChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                              onPress={() => handleApplyHoldPreset(30)}>
                              <Text style={[styles.holdPresetChipText, { color: colors.textSecondary }]}>+30 Days</Text>
                            </Pressable>
                            {(holdRangeStart || holdRangeEnd || onHoldDays > 0) && (
                              <Pressable
                                style={[styles.holdPresetChip, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                                onPress={handleClearHoldDates}>
                                <Text style={[styles.holdPresetChipText, { color: colors.textMuted }]}>Clear</Text>
                              </Pressable>
                            )}
                          </View>
                        </View>

                        {/* Fine-Tuning Stepper (On bottom of calendar) */}
                        <View style={styles.holdStepperRow}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Pressable
                              style={[styles.holdStepperBtn, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
                              onPress={() => {
                                triggerHaptic('selection');
                                setOnHoldDays((prev) => Math.max(0, prev - 1));
                              }}>
                              <Ionicons name="remove" size={14} color={colors.textSecondary} />
                            </Pressable>
                            <Text style={[styles.holdStepperValueText, { color: colors.text }]}>
                              {onHoldDays}d logged
                            </Text>
                            <Pressable
                              style={[styles.holdStepperBtn, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
                              onPress={() => {
                                triggerHaptic('selection');
                                setOnHoldDays((prev) => prev + 1);
                              }}>
                              <Ionicons name="add" size={14} color={colors.textSecondary} />
                            </Pressable>
                          </View>

                          {onHoldDays > 0 && (
                            <Pressable
                              style={[styles.holdQuickPresetBtn, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
                              onPress={() => {
                                triggerHaptic('selection');
                                setOnHoldDays(0);
                              }}>
                              <Text style={[styles.holdQuickPresetText, { color: colors.textMuted }]}>Reset</Text>
                            </Pressable>
                          )}
                        </View>
                      </View>
                    )}
                  </View>
                )}

                {/* Duration Label */}
                {durationLabel && (
                  <View style={[styles.durationPillContainer, { backgroundColor: colors.primaryBg }]}>
                    <Ionicons name="time-outline" size={14} color={colors.primary} />
                    <Text style={[styles.durationPillText, { color: colors.primary }]}>{durationLabel}</Text>
                  </View>
                )}
              </View>
            )}
          </View>

    </>
  );

  // 8. Personal Notes & Action Buttons
  const renderNotesAndActions = () => (
    <>
          {/* Notes Input (Keyboard avoiding & accessible) */}
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Personal Notes</Text>
          <TextInput
            style={[styles.notesInput, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder, color: colors.text }]}
            value={notes}
            onChangeText={setNotes}
            placeholder={
              mediaType === 'book'
                ? 'e.g. Favorite passages, thoughts, book club notes...'
                : mediaType === 'audiobook'
                ? 'e.g. Favorite moments, narrator thoughts...'
                : mediaType === 'comic' || mediaType === 'manga'
                ? 'e.g. Favorite arcs, issues, art notes...'
                : 'e.g. Favorite moments, thoughts, watched with...'
            }
            placeholderTextColor={colors.textMuted}
            multiline
            numberOfLines={4}
          />

          {/* Action Buttons */}
          <View style={styles.buttonStack}>
            <Pressable
              style={({ pressed }) => [
                styles.saveButton,
                { backgroundColor: colors.primary, paddingVertical: Math.max(10, Math.round(14 * buttonScale)) },
                !status && styles.saveButtonDisabled,
                pressed && styles.buttonPressed,
              ]}
              onPress={handleSave}
              disabled={!status}>
              <Ionicons
                name={status ? 'checkmark-circle' : 'add-circle-outline'}
                size={Math.round(18 * buttonScale)}
                color="#ffffff"
              />
              <Text style={[styles.saveButtonText, { fontSize: Math.round(15 * textScale) }]}>
                {existingRecord
                  ? 'Update Tracking'
                  : status
                  ? 'Save to My List'
                  : 'Select a Status to Track'}
              </Text>
            </Pressable>

            {existingRecord && onRemove && (
              <Pressable
                style={({ pressed }) => [
                  styles.removeButton,
                  { paddingVertical: Math.max(8, Math.round(12 * buttonScale)) },
                  pressed && styles.buttonPressed,
                ]}
                onPress={handleRemove}>
                <Ionicons name="trash-outline" size={Math.round(16 * buttonScale)} color="#ef4444" />
                <Text style={[styles.removeButtonText, { fontSize: Math.round(13 * textScale) }]}>Remove from List</Text>
              </Pressable>
            )}
          </View>
    </>
  );

  return (
    <View style={[styles.overlay, isTablet && styles.tabletOverlay]}>
      <Pressable
        style={styles.backdrop}
        onPress={() => {
          if (keyboardHeight > 0) {
            Keyboard.dismiss();
          } else {
            onClose();
          }
        }}
      />

      <Animated.View
        style={[
          styles.sheetContainer,
          isTablet && styles.tabletSheetContainer,
          {
            backgroundColor: colors.card,
            borderColor: colors.cardBorder,
            marginBottom: keyboardHeight,
            maxHeight:
              keyboardHeight > 0
                ? Math.max(300, windowHeight - keyboardHeight - (isTablet ? 60 : 30))
                : isTablet
                ? '90%'
                : '94%',
            transform: [{ translateY }],
          },
        ]}>
        {/* Header Handle / Bar */}
        {isTablet ? (
          <View style={[styles.tabletHeaderBar, { borderBottomColor: colors.divider }]} {...panResponder.panHandlers}>
            <View style={[styles.handle, { backgroundColor: colors.divider }]} />
            <Pressable onPress={onClose} style={styles.tabletCloseButton} hitSlop={10}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>
        ) : (
          <View style={[styles.sheetHeader, { borderBottomColor: colors.divider }]} {...panResponder.panHandlers}>
            <View style={[styles.handle, { backgroundColor: colors.divider }]} />
          </View>
        )}

        {isTablet ? (
          /* Tablet Split-Pane: Left Tracking Pane & Right Content/Episode Pane */
          <View style={styles.tabletBodyRow}>
            {/* Left Pane (Tracking, Scores, Dates, Notes, Actions) */}
            <ScrollView
              style={[styles.tabletLeftPane, { borderRightColor: colors.divider }]}
              contentContainerStyle={[styles.tabletPaneContent, { padding: Math.round(24 * modalPaddingScale) }]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={true}>
              {renderMediaSummary()}
              {renderStatusSelector()}
              {renderScoreSelector()}
              {mediaType === 'movie' && renderMovieSection()}
              {mediaType === 'book' && (
                <BookProgressSection
                  pagesRead={pagesRead}
                  totalPages={totalPages}
                  editions={bookDetail?.editions || []}
                  selectedEditionId={editionId}
                  onSelectEdition={handleSelectBookEdition}
                  onInspectEdition={(ed) => setInspectedEdition(ed)}
                  onChangePagesRead={handleBookPagesChange}
                  onMarkFinished={() => {
                    if (totalPages) handleBookPagesChange(totalPages);
                  }}
                />
              )}
              {mediaType === 'audiobook' && (
                <AudiobookProgressSection
                  listenedSeconds={listenedSeconds}
                  totalAudioSeconds={totalAudioSeconds}
                  editions={bookDetail?.audiobookEditions || []}
                  selectedEditionId={editionId}
                  onSelectEdition={handleSelectAudiobookEdition}
                  onInspectEdition={(ed) => setInspectedEdition(ed)}
                  onChangeSeconds={handleAudiobookSecondsChange}
                  onOpenTimePicker={() => setShowAudioTimePicker(true)}
                  onMarkFinished={() => {
                    if (totalAudioSeconds) handleAudiobookSecondsChange(totalAudioSeconds);
                  }}
                />
              )}
              {mediaType === 'manga' && (
                <MangaProgressSection
                  chaptersRead={chaptersRead}
                  totalChapters={totalChapters}
                  volumesRead={volumesRead}
                  totalVolumes={totalVolumes}
                  onChangeChapters={handleMangaChaptersChange}
                  onChangeVolumes={handleMangaVolumesChange}
                />
              )}
              {renderDatesSection()}
              {renderNotesAndActions()}
            </ScrollView>

            {/* Right Pane (Rich Info, Cast, TV Episodes / Comic Issues Checklist) */}
            <ScrollView
              style={styles.tabletRightPane}
              contentContainerStyle={[styles.tabletPaneContent, { padding: Math.round(24 * modalPaddingScale) }]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={true}>
              {renderRichInfo()}
              {mediaType === 'tv' && renderTvSection()}
              {mediaType === 'comic' && (
                <ComicIssuesSection
                  issues={comicIssues}
                  totalIssues={totalIssues}
                  readIssueKeys={readIssueKeys}
                  issueRatings={issueRatings}
                  hasMoreIssues={comicHasMoreIssues}
                  isLoadingMore={isLoadingMoreIssues}
                  onLoadMore={() => void handleLoadMoreComicIssues()}
                  onToggleIssue={handleToggleComicIssue}
                  onOpenIssueDetail={(iss) => setSelectedComicIssue(iss)}
                  onMarkAllLoaded={handleMarkLoadedComicIssues}
                  onClearAll={handleClearComicIssues}
                />
              )}
            </ScrollView>
          </View>
        ) : (
          /* Phone Single-Column Stack */
          <ScrollView
            contentContainerStyle={[
              styles.scrollContent,
              { padding: Math.round(20 * modalPaddingScale), paddingBottom: keyboardHeight > 0 ? 30 : 60 },
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}>
            {renderMediaSummary()}
            {renderRichInfo()}
            {renderStatusSelector()}
            {mediaType === 'tv' && renderTvSection()}
            {mediaType === 'movie' && renderMovieSection()}
            {mediaType === 'book' && (
              <BookProgressSection
                pagesRead={pagesRead}
                totalPages={totalPages}
                editions={bookDetail?.editions || []}
                selectedEditionId={editionId}
                onSelectEdition={handleSelectBookEdition}
                onInspectEdition={(ed) => setInspectedEdition(ed)}
                onChangePagesRead={handleBookPagesChange}
                onMarkFinished={() => {
                  if (totalPages) handleBookPagesChange(totalPages);
                }}
              />
            )}
            {mediaType === 'audiobook' && (
              <AudiobookProgressSection
                listenedSeconds={listenedSeconds}
                totalAudioSeconds={totalAudioSeconds}
                editions={bookDetail?.audiobookEditions || []}
                selectedEditionId={editionId}
                onSelectEdition={handleSelectAudiobookEdition}
                onInspectEdition={(ed) => setInspectedEdition(ed)}
                onChangeSeconds={handleAudiobookSecondsChange}
                onOpenTimePicker={() => setShowAudioTimePicker(true)}
                onMarkFinished={() => {
                  if (totalAudioSeconds) handleAudiobookSecondsChange(totalAudioSeconds);
                }}
              />
            )}
            {mediaType === 'comic' && (
              <ComicIssuesSection
                issues={comicIssues}
                totalIssues={totalIssues}
                readIssueKeys={readIssueKeys}
                issueRatings={issueRatings}
                hasMoreIssues={comicHasMoreIssues}
                isLoadingMore={isLoadingMoreIssues}
                onLoadMore={() => void handleLoadMoreComicIssues()}
                onToggleIssue={handleToggleComicIssue}
                onOpenIssueDetail={(iss) => setSelectedComicIssue(iss)}
                onMarkAllLoaded={handleMarkLoadedComicIssues}
                onClearAll={handleClearComicIssues}
              />
            )}
            {mediaType === 'manga' && (
              <MangaProgressSection
                chaptersRead={chaptersRead}
                totalChapters={totalChapters}
                volumesRead={volumesRead}
                totalVolumes={totalVolumes}
                onChangeChapters={handleMangaChaptersChange}
                onChangeVolumes={handleMangaVolumesChange}
              />
            )}
            {renderScoreSelector()}
            {renderDatesSection()}
            {renderNotesAndActions()}
          </ScrollView>
        )}
      </Animated.View>

      {/* Interactive Visual DatePicker Modal */}
      <DatePickerModal
        visible={datePickerTarget !== null}
        title={
          datePickerTarget === 'started'
            ? 'Select Start Date'
            : datePickerTarget === 'finished'
            ? 'Select Finish Date'
            : datePickerTarget === 'holdRangeStart'
            ? 'Select Break Start Date'
            : 'Select Break End Date'
        }
        initialDate={
          datePickerTarget === 'started'
            ? startedAt
            : datePickerTarget === 'finished'
            ? finishedAt
            : datePickerTarget === 'holdRangeStart'
            ? holdRangeStart
            : holdRangeEnd
        }
        dateFormat={dateFormat}
        onClose={() => setDatePickerTarget(null)}
        onSelectDate={(newDate) => {
          if (datePickerTarget === 'started') {
            setStartedAt(newDate);
            if (!startedTime) {
              const now = new Date();
              setStartedTime(formatTime(now.getHours(), now.getMinutes(), timeFormat));
            }
          } else if (datePickerTarget === 'finished') {
            setFinishedAt(newDate);
            if (!finishedTime) {
              const now = new Date();
              setFinishedTime(formatTime(now.getHours(), now.getMinutes(), timeFormat));
            }
          } else if (datePickerTarget === 'holdRangeStart') {
            setHoldRangeStart(newDate);
            const iso = parseFormattedDateToIso(newDate, dateFormat);
            if (iso) {
              const d = new Date(iso);
              setHoldCalendarMonth(d.getMonth());
              setHoldCalendarYear(d.getFullYear());
              if (status === 'on_hold') {
                setOnHoldStartedAt(iso);
              }
              if (holdRangeEnd) {
                const endIso = parseFormattedDateToIso(holdRangeEnd, dateFormat);
                if (endIso) {
                  const days = getDaysDifference(iso, endIso);
                  if (days !== null) setOnHoldDays(days);
                }
              }
            }
          } else if (datePickerTarget === 'holdRangeEnd') {
            setHoldRangeEnd(newDate);
            if (holdRangeStart) {
              const startIso = parseFormattedDateToIso(holdRangeStart, dateFormat);
              const endIso = parseFormattedDateToIso(newDate, dateFormat);
              if (startIso && endIso) {
                const days = getDaysDifference(startIso, endIso);
                if (days !== null) setOnHoldDays(days);
              }
            }
          }
          setDatePickerTarget(null);
        }}
        onClearDate={() => {
          if (datePickerTarget === 'started') {
            setStartedAt('');
            setStartedTime('');
          } else if (datePickerTarget === 'finished') {
            setFinishedAt('');
            setFinishedTime('');
          } else if (datePickerTarget === 'holdRangeStart') setHoldRangeStart('');
          else if (datePickerTarget === 'holdRangeEnd') setHoldRangeEnd('');
          setDatePickerTarget(null);
        }}
      />

      {/* Interactive Entity Detail Sheet (Clickable Creators, Publishers, Series, Genres) */}
      <EntityModal
        visible={selectedEntity !== null}
        entity={selectedEntity}
        onClose={() => setSelectedEntity(null)}
        onFilterInDiscover={(filter) => {
          setActiveDiscoverFilter(filter);
          setSelectedEntity(null);
          onClose();
          router.navigate('/');
        }}
        onSelectMedia={(media) => {
          setSelectedEntity(null);
          onSwitchMedia(media);
        }}
      />

      {/* Episode Detail Modal (Full synopsis, air dates, guest actors & crew with clickable links) */}
      {selectedEpisodeForDetail && (
        <EpisodeDetailModal
          visible={Boolean(selectedEpisodeForDetail)}
          tvId={id}
          seasonNumber={selectedEpisodeForDetail.sNum}
          episodeNumber={selectedEpisodeForDetail.epNum}
          baseEpisodeInfo={selectedEpisodeForDetail.detail}
          isWatched={watchedKeys.has(
            `s${selectedEpisodeForDetail.sNum}_e${selectedEpisodeForDetail.epNum}`
          )}
          completedAt={
            watchedEpisodesHistory[
              `s${selectedEpisodeForDetail.sNum}_e${selectedEpisodeForDetail.epNum}`
            ]?.completedAt || null
          }
          onUpdateCompletedAt={(newIso) => {
            const epKey = `s${selectedEpisodeForDetail.sNum}_e${selectedEpisodeForDetail.epNum}`;
            if (newIso) {
              setWatchedEpisodesHistory((prev) => ({
                ...prev,
                [epKey]: { completedAt: newIso },
              }));
            } else {
              setWatchedEpisodesHistory((prev) => {
                const next = { ...prev };
                delete next[epKey];
                return next;
              });
            }
          }}
          onToggleWatched={() => {
            handleToggleEpisode(
              selectedEpisodeForDetail.sNum,
              selectedEpisodeForDetail.epNum
            );
          }}
          onSelectEntity={(entity) => {
            setSelectedEpisodeForDetail(null);
            setSelectedEntity(entity);
          }}
          onClose={() => setSelectedEpisodeForDetail(null)}
          item={isDiscover ? null : (item as TMDBMediaItem | TrackedItem)}
          existingRecord={existingRecord}
          onSaveReminder={handleSaveReminder}
          onRemoveReminder={handleRemoveReminder}
          userRating={
            episodeRatings[
              `s${selectedEpisodeForDetail.sNum}_e${selectedEpisodeForDetail.epNum}`
            ] || 0
          }
          onUpdateRating={(newRating) => {
            const epKey = `s${selectedEpisodeForDetail.sNum}_e${selectedEpisodeForDetail.epNum}`;
            setEpisodeRatings((prev) => {
              if (newRating && newRating >= 1 && newRating <= 10) {
                return { ...prev, [epKey]: newRating };
              }
              const next = { ...prev };
              delete next[epKey];
              return next;
            });
          }}
        />
      )}

      {/* Season Detail Modal */}
      {selectedSeasonForDetail && (
        <SeasonDetailModal
          visible={Boolean(selectedSeasonForDetail)}
          tvId={id}
          seasonNumber={selectedSeasonForDetail.sNum}
          seasonInfo={selectedSeasonForDetail.season}
          isWatched={Boolean(
            selectedSeasonForDetail.season.episodeCount > 0 &&
              Array.from({
                length: selectedSeasonForDetail.season.episodeCount,
              }).every((_, i) =>
                watchedKeys.has(`s${selectedSeasonForDetail.sNum}_e${i + 1}`)
              )
          )}
          completedAt={
            watchedSeasonsHistory[selectedSeasonForDetail.sNum]?.completedAt || null
          }
          onUpdateCompletedAt={(newIso) => {
            const sNum = selectedSeasonForDetail.sNum;
            if (newIso) {
              setWatchedSeasonsHistory((prev) => ({
                ...prev,
                [sNum]: { completedAt: newIso },
              }));
            } else {
              setWatchedSeasonsHistory((prev) => {
                const next = { ...prev };
                delete next[sNum];
                return next;
              });
            }
          }}
          onToggleWatched={() => {
            handleToggleWholeSeason(
              selectedSeasonForDetail.sNum,
              selectedSeasonForDetail.season.episodeCount
            );
          }}
          onSelectEpisode={(epNum, epDetail) => {
            const sNum = selectedSeasonForDetail.sNum;
            setSelectedSeasonForDetail(null);
            setSelectedEpisodeForDetail({
              sNum,
              epNum,
              detail: epDetail,
              isWatched: watchedKeys.has(`s${sNum}_e${epNum}`),
            });
          }}
          watchedEpisodeKeys={watchedKeys}
          onToggleEpisodeWatched={(epNum) => {
            handleToggleEpisode(selectedSeasonForDetail.sNum, epNum);
          }}
          episodeRatings={episodeRatings}
          userRating={seasonRatings[selectedSeasonForDetail.sNum] || 0}
          onUpdateRating={(newRating) => {
            const sNum = selectedSeasonForDetail.sNum;
            setSeasonRatings((prev) => {
              if (newRating && newRating >= 1 && newRating <= 10) {
                return { ...prev, [sNum]: newRating };
              }
              const next = { ...prev };
              delete next[sNum];
              return next;
            });
          }}
          onClose={() => setSelectedSeasonForDetail(null)}
          item={isDiscover ? null : (item as TMDBMediaItem | TrackedItem)}
          existingRecord={existingRecord}
        />
      )}

      {/* Interactive TimePicker Modal for Whole Title Started Watching */}
      <MaterialTimePickerModal
        visible={showStartedTimePicker}
        initialHour={(() => {
          if (startedTime) {
            const m12 = startedTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i);
            if (m12) {
              let h = parseInt(m12[1], 10);
              const p = m12[4].toUpperCase();
              if (p === 'PM' && h < 12) h += 12;
              if (p === 'AM' && h === 12) h = 0;
              return h;
            }
            const m = startedTime.match(/^(\d{1,2}):/);
            if (m) return parseInt(m[1], 10);
          }
          return new Date().getHours();
        })()}
        initialMinute={(() => {
          if (startedTime) {
            const m = startedTime.match(/:(\d{2})/);
            if (m) return parseInt(m[1], 10);
          }
          return new Date().getMinutes();
        })()}
        initialSecond={(() => {
          if (startedTime) {
            const m = startedTime.match(/^\d{1,2}:\d{2}:(\d{2})/);
            if (m) return parseInt(m[1], 10);
          }
          return null;
        })()}
        allowOmitSeconds={true}
        timeFormat={timeFormat}
        onClose={() => setShowStartedTimePicker(false)}
        onConfirm={(hour, minute, second = null) => {
          if (second === null || second === undefined) {
            setStartedTime(formatTime(hour, minute, timeFormat));
          } else {
            const d = new Date();
            d.setHours(hour, minute, second, 0);
            setStartedTime(formatTimeWithSeconds(d, timeFormat));
          }
          if (!startedAt) {
            setStartedAt(getTodayFormatted(dateFormat));
          }
          setShowStartedTimePicker(false);
        }}
      />

      {/* Interactive TimePicker Modal for Whole Title Finished Watching */}
      <MaterialTimePickerModal
        visible={showFinishedTimePicker}
        initialHour={(() => {
          if (finishedTime) {
            const m12 = finishedTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i);
            if (m12) {
              let h = parseInt(m12[1], 10);
              const p = m12[4].toUpperCase();
              if (p === 'PM' && h < 12) h += 12;
              if (p === 'AM' && h === 12) h = 0;
              return h;
            }
            const m = finishedTime.match(/^(\d{1,2}):/);
            if (m) return parseInt(m[1], 10);
          }
          return new Date().getHours();
        })()}
        initialMinute={(() => {
          if (finishedTime) {
            const m = finishedTime.match(/:(\d{2})/);
            if (m) return parseInt(m[1], 10);
          }
          return new Date().getMinutes();
        })()}
        initialSecond={(() => {
          if (finishedTime) {
            const m = finishedTime.match(/^\d{1,2}:\d{2}:(\d{2})/);
            if (m) return parseInt(m[1], 10);
          }
          return null;
        })()}
        allowOmitSeconds={true}
        timeFormat={timeFormat}
        onClose={() => setShowFinishedTimePicker(false)}
        onConfirm={(hour, minute, second = null) => {
          if (second === null || second === undefined) {
            setFinishedTime(formatTime(hour, minute, timeFormat));
          } else {
            const d = new Date();
            d.setHours(hour, minute, second, 0);
            setFinishedTime(formatTimeWithSeconds(d, timeFormat));
          }
          if (!finishedAt) {
            setFinishedAt(getTodayFormatted(dateFormat));
          }
          setShowFinishedTimePicker(false);
        }}
      />

      {/* Dedicated Keypad Duration Picker Modal for Movie Watched Duration (HH:MM:SS) */}
      <MovieDurationPickerModal
        visible={showMovieTimePicker}
        initialTotalSeconds={secondsWatched}
        maxRuntimeMinutes={runtimeMinutes}
        onClose={() => setShowMovieTimePicker(false)}
        onConfirm={(totalSec) => {
          handleSecondsChange(totalSec);
          setShowMovieTimePicker(false);
        }}
      />

      {/* Dedicated Keypad Duration Picker Modal for Audiobook Timestamp */}
      <MovieDurationPickerModal
        visible={showAudioTimePicker}
        initialTotalSeconds={listenedSeconds}
        maxRuntimeMinutes={totalAudioSeconds ? Math.ceil(totalAudioSeconds / 60) : null}
        onClose={() => setShowAudioTimePicker(false)}
        onConfirm={(totalSec) => {
          handleAudiobookSecondsChange(totalSec);
          setShowAudioTimePicker(false);
        }}
      />

      {/* Hardcover Edition Detail Modal */}
      <EditionDetailModal
        visible={inspectedEdition !== null}
        edition={inspectedEdition}
        mode={mediaType === 'audiobook' ? 'audiobook' : 'book'}
        bookTitle={title}
        isSelected={inspectedEdition !== null && editionId === inspectedEdition.id}
        onSelectEdition={(ed) => {
          if (mediaType === 'audiobook') {
            handleSelectAudiobookEdition(ed);
          } else {
            handleSelectBookEdition(ed);
          }
          setInspectedEdition(null);
        }}
        onSelectEntity={(entity) => {
          setInspectedEdition(null);
          setSelectedEntity(entity);
        }}
        onClose={() => setInspectedEdition(null)}
      />

      {/* Metron Comic Issue Detail Modal */}
      <ComicIssueDetailModal
        visible={selectedComicIssue !== null}
        issue={selectedComicIssue}
        seriesTitle={title}
        isRead={selectedComicIssue ? readIssueKeys.has(String(selectedComicIssue.id)) : false}
        completedAt={
          selectedComicIssue
            ? readIssuesHistory[String(selectedComicIssue.id)]?.completedAt || null
            : null
        }
        onUpdateCompletedAt={(newIso) => {
          if (!selectedComicIssue) return;
          const issKey = String(selectedComicIssue.id);
          if (newIso) {
            setReadIssuesHistory((prev) => ({
              ...prev,
              [issKey]: { completedAt: newIso },
            }));
          } else {
            setReadIssuesHistory((prev) => {
              const next = { ...prev };
              delete next[issKey];
              return next;
            });
          }
        }}
        originCountry={displayOriginCountry}
        userRating={
          selectedComicIssue ? issueRatings[String(selectedComicIssue.id)] || 0 : 0
        }
        onToggleRead={() => {
          if (selectedComicIssue) handleToggleComicIssue(selectedComicIssue);
        }}
        onUpdateRating={(newRating) => {
          if (!selectedComicIssue) return;
          const issKey = String(selectedComicIssue.id);
          setIssueRatings((prev) => {
            if (newRating >= 1 && newRating <= 10) {
              return { ...prev, [issKey]: newRating };
            }
            const next = { ...prev };
            delete next[issKey];
            return next;
          });
        }}
        onSelectEntity={(entity) => {
          setSelectedComicIssue(null);
          setSelectedEntity(entity);
        }}
        onClose={() => setSelectedComicIssue(null)}
      />

      {/* Release Reminder Configuration Modal */}
      {isTmdbMediaType(mediaType) && !isDiscover && (
        <ReleaseReminderModal
          visible={showReminderModal}
          item={item as TMDBMediaItem | TrackedItem}
        existingRecord={
          existingRecord
            ? {
                ...existingRecord,
                status: status || existingRecord.status,
                isAlsoPlanned,
                reminder: reminderConfig,
              }
            : reminderConfig
            ? ({
                id,
                mediaType,
                title,
                posterPath: posterPath || null,
                status: status || 'plan_to_watch',
                userScore: score,
                addedAt,
                updatedAt: addedAt,
                isAlsoPlanned,
                reminder: reminderConfig,
              } as TrackedItem)
            : undefined
        }
        targetDate={effectiveMovieDate || effectiveTvNextAirDate}
        dateLabel={
          mediaType === 'movie'
            ? detailedInfo?.regionalReleaseType || 'Release Date'
            : tvNextEpisode
            ? `S${tvNextEpisode.seasonNumber} E${tvNextEpisode.episodeNumber}`
            : 'Next Episode'
        }
        countdownText={movieCountdown?.formattedCountdown || tvCountdown?.formattedCountdown}
        onClose={() => setShowReminderModal(false)}
        onSaveReminder={handleSaveReminder}
        onRemoveReminder={handleRemoveReminder}
      />
      )}
    </View>
  );
}

export function TrackModal({
  visible,
  item,
  existingRecord,
  onClose,
  onSave,
  onRemove,
}: TrackModalProps) {
  const { getTrackedStatus } = useMedia();
  const [switchedMedia, setSwitchedMedia] = useState<TMDBMediaItem | DiscoverMediaItem | null>(null);

  if (!visible || !item) return null;

  const effectiveItem = switchedMedia ?? item;
  const effectiveMediaType: MediaType =
    'status' in effectiveItem
      ? (effectiveItem as TrackedItem).mediaType
      : 'mediaType' in effectiveItem
      ? (effectiveItem as DiscoverMediaItem).mediaType
      : ((effectiveItem as TMDBMediaItem).media_type || 'movie');
  const effectiveExistingRecord = switchedMedia
    ? getTrackedStatus(effectiveItem.id, effectiveMediaType)
    : existingRecord;

  const handleClose = () => {
    setSwitchedMedia(null);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={handleClose}>
      <TrackModalFormContent
        key={`${effectiveItem.id}-${effectiveMediaType}-${effectiveExistingRecord?.updatedAt || 'new'}`}
        item={effectiveItem}
        existingRecord={effectiveExistingRecord}
        onClose={handleClose}
        onSave={onSave}
        onRemove={onRemove}
        onSwitchMedia={(media) => setSwitchedMedia(media)}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
  },
  backdrop: {
    flex: 1,
  },
  sheetContainer: {
    backgroundColor: '#12151c',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderColor: '#232838',
    maxHeight: '94%',
  },
  sheetHeader: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#334155',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 140, // Prevents keyboard overlap on Android
  },
  mediaSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#1e2433',
    marginBottom: 12,
  },
  posterWrapper: {
    width: 60,
    height: 90,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#1e2433',
  },
  poster: {
    width: '100%',
    height: '100%',
  },
  posterFallback: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  summaryDetails: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  mediaTitle: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  closeButton: {
    padding: 4,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  syncButton: {
    padding: 5,
    borderRadius: 8,
    backgroundColor: '#161e2e',
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncFeedbackBadge: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
  },
  syncFeedbackText: {
    color: '#38bdf8',
    fontSize: 10,
    fontWeight: '700',
  },
  metaBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  typeTag: {
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  typeTagText: {
    color: '#38bdf8',
    fontSize: 10,
    fontWeight: '800',
  },
  metaText: {
    color: '#94a3b8',
    fontSize: 12,
  },
  originCountryTag: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  originCountryTagText: {
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  ratingTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  ratingTagText: {
    color: '#f59e0b',
    fontSize: 11,
    fontWeight: '700',
  },
  completeAvgBadge: {
    backgroundColor: '#fbbf24',
    borderColor: '#f59e0b',
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  completeAvgBadgeText: {
    color: '#451a03',
    fontSize: 10,
    fontWeight: '800',
  },
  loadingDetailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  loadingDetailsText: {
    color: '#38bdf8',
    fontSize: 11,
  },
  richInfoSection: {
    marginBottom: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1e2433',
    gap: 10,
  },
  taglineText: {
    color: '#94a3b8',
    fontSize: 12,
    fontStyle: 'italic',
    lineHeight: 16,
  },
  genreChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  genreChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#1a1f2b',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#262d3d',
  },
  genreChipText: {
    color: '#cbd5e1',
    fontWeight: '600',
  },
  synopsisContainer: {
    backgroundColor: '#161922',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#232838',
  },
  synopsisText: {
    color: '#cbd5e1',
    lineHeight: 18,
  },
  expandOverviewBtn: {
    marginTop: 4,
    alignSelf: 'flex-start',
  },
  expandOverviewText: {
    color: '#38bdf8',
    fontSize: 11,
    fontWeight: '700',
  },
  castSection: {
    marginTop: 4,
  },
  subSectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  subSectionTitle: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  toggleCastBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#1a1f2b',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#262d3d',
  },
  toggleCastBtnText: {
    color: '#38bdf8',
    fontSize: 10,
    fontWeight: '700',
  },
  castCarousel: {
    flexDirection: 'row',
    gap: 10,
    paddingBottom: 4,
  },
  castCard: {
    alignItems: 'center',
  },
  castAvatar: {
    backgroundColor: '#1e2433',
    marginBottom: 4,
  },
  castAvatarFallback: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  castName: {
    color: '#ffffff',
    fontWeight: '600',
    textAlign: 'center',
    width: '100%',
    lineHeight: 14,
  },
  castCharacter: {
    color: '#64748b',
    fontSize: 9,
    textAlign: 'center',
    width: '100%',
    marginTop: 2,
    lineHeight: 12,
  },
  metaInfoBox: {
    backgroundColor: '#161922',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#232838',
    gap: 8,
  },
  metaInfoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  metaInfoLabel: {
    color: '#64748b',
    fontSize: 11,
    fontWeight: '700',
    minWidth: 70,
    paddingTop: 3,
  },
  metaEntityPillsRow: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaClickableChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#1f2432',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#2d3548',
  },
  metaClickableChipText: {
    color: '#e2e8f0',
    fontSize: 11,
    fontWeight: '600',
  },
  statusHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  unselectedStatusHint: {
    color: '#fbbf24',
    fontSize: 11,
    fontWeight: '600',
  },
  sectionTitle: {
    color: '#e2e8f0',
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  sectionSubHelp: {
    color: '#64748b',
    fontSize: 11,
    marginBottom: 10,
    lineHeight: 15,
  },
  statusGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 20,
  },
  statusButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1a1f2b',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    gap: 6,
    borderWidth: 1,
    borderColor: '#262d3d',
  },
  statusColorPip: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusButtonText: {
    color: '#cbd5e1',
    fontSize: 13,
    fontWeight: '500',
  },
  tvSection: {
    marginBottom: 16,
  },
  progressCard: {
    backgroundColor: '#161922',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#232838',
    marginBottom: 16,
  },
  progressHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  progressSubtitle: {
    color: '#64748b',
    fontSize: 12,
    marginTop: 2,
  },
  fractionBadge: {
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  fractionBadgeText: {
    color: '#38bdf8',
    fontSize: 12,
    fontWeight: '800',
  },
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 20,
    marginVertical: 4,
  },
  stepperBtn: {
    width: 42,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#2563eb',
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepperDisabled: {
    backgroundColor: '#1e293b',
    opacity: 0.4,
  },
  stepperValueContainer: {
    alignItems: 'center',
    minWidth: 80,
  },
  stepperValue: {
    color: '#ffffff',
    fontSize: 22,
    fontWeight: '800',
  },
  stepperSubLabel: {
    color: '#94a3b8',
    fontSize: 11,
  },
  quickActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
  },
  quickPill: {
    backgroundColor: '#1f2432',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#262d3d',
  },
  quickPillText: {
    color: '#cbd5e1',
    fontSize: 12,
    fontWeight: '600',
  },
  seasonsAccordionContainer: {
    gap: 8,
    marginBottom: 16,
  },
  seasonCard: {
    backgroundColor: '#161922',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#232838',
    overflow: 'hidden',
  },
  seasonHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 10,
  },
  seasonHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  seasonPosterThumb: {
    width: 32,
    height: 48,
    borderRadius: 4,
    backgroundColor: '#1e2433',
  },
  seasonTitleGroup: {
    flex: 1,
  },
  seasonNameText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  seasonMetaText: {
    color: '#94a3b8',
    fontSize: 11,
  },
  seasonHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  seasonCompleteBtn: {
    backgroundColor: '#1f2432',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#262d3d',
  },
  seasonCompleteBtnActive: {
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    borderColor: '#22c55e',
  },
  seasonCompleteBtnText: {
    color: '#38bdf8',
    fontSize: 11,
    fontWeight: '700',
  },
  seasonCompleteBtnTextActive: {
    color: '#22c55e',
  },
  episodesListContainer: {
    borderTopWidth: 1,
    borderTopColor: '#232838',
    backgroundColor: '#12151c',
    paddingVertical: 4,
  },
  episodesLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    gap: 8,
  },
  episodesLoadingText: {
    color: '#94a3b8',
    fontSize: 12,
  },
  episodeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1a1f2b',
  },
  episodeRowWatched: {
    backgroundColor: 'rgba(34, 197, 94, 0.04)',
  },
  episodeLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    marginRight: 8,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#475569',
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkboxWatched: {
    backgroundColor: '#22c55e',
    borderColor: '#22c55e',
  },
  episodeStillThumb: {
    width: 60,
    height: 36,
    borderRadius: 4,
    backgroundColor: '#1e2433',
  },
  episodeTextContainer: {
    flex: 1,
  },
  episodeTitleText: {
    color: '#f8fafc',
    fontSize: 13,
    fontWeight: '600',
  },
  episodeTitleTextWatched: {
    color: '#cbd5e1',
  },
  episodeSubInfoText: {
    color: '#64748b',
    fontSize: 10,
    marginTop: 2,
  },
  watchedBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: '#1a1f2b',
  },
  watchedBadgeActive: {
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
  },
  watchedBadgeText: {
    color: '#64748b',
    fontSize: 10,
    fontWeight: '700',
  },
  watchedBadgeTextActive: {
    color: '#22c55e',
  },
  episodeRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  epRowRatingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(251, 191, 36, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.35)',
  },
  epRowRatingText: {
    color: '#fbbf24',
    fontSize: 10,
    fontWeight: '800',
  },
  episodeInfoBtn: {
    padding: 3,
  },
  rewatchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#232838',
  },
  rewatchInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rewatchText: {
    color: '#94a3b8',
    fontSize: 13,
  },
  rewatchCount: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  rewatchControlGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rewatchMiniBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: '#1e2433',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#2b3345',
  },
  rewatchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#0284c7',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  rewatchBtnText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
  },
  seasonsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 4,
    gap: 8,
  },
  specialsToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#334155',
    backgroundColor: '#0f172a',
  },
  specialsToggleBtnActive: {
    borderColor: '#38bdf8',
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
  },
  specialsToggleBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#94a3b8',
  },
  specialsToggleBtnTextActive: {
    color: '#38bdf8',
    fontWeight: '700',
  },
  seasonNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  specialsBadge: {
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  specialsBadgeText: {
    color: '#fbbf24',
    fontSize: 10,
    fontWeight: '700',
  },
  scoreHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  scoreActiveLabel: {
    color: '#fbbf24',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 10,
  },
  scoreSelectorRow: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 20,
  },
  scorePill: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#1a1f2b',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#262d3d',
  },
  scorePillActive: {
    backgroundColor: '#f59e0b',
    borderColor: '#f59e0b',
  },
  scorePillText: {
    color: '#94a3b8',
    fontSize: 14,
    fontWeight: '700',
  },
  scorePillTextActive: {
    color: '#000000',
  },
  datesCard: {
    backgroundColor: '#161922',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#232838',
    marginBottom: 20,
    overflow: 'hidden',
  },
  datesCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
  },
  datesHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  datesCardTitle: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  durationSummaryText: {
    color: '#38bdf8',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  datesSubText: {
    color: '#64748b',
    fontSize: 11,
    marginTop: 2,
  },
  datesExpandedContent: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    borderTopWidth: 1,
    borderTopColor: '#232838',
    gap: 12,
    paddingTop: 12,
  },
  dateRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  dateLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dateLabel: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 0,
  },
  dateRelativeText: {
    color: '#64748b',
    fontSize: 11,
  },
  dateStaticValue: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  dateButtonGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: 5,
    paddingRight: 4,
    flexShrink: 1,
  },
  datePickerTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0d0f15',
    borderWidth: 1,
    borderColor: '#262d3d',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
  },
  datePickerTriggerText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  datePickerTriggerPlaceholder: {
    color: '#64748b',
    fontWeight: '500',
  },
  dateQuickBtn: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
  },
  dateQuickText: {
    color: '#38bdf8',
    fontSize: 11,
    fontWeight: '700',
  },
  dateClearBtn: {
    paddingHorizontal: 4,
    paddingVertical: 4,
    marginLeft: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  holdDropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  holdDropdownContent: {
    marginTop: 6,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  holdDropdownHint: {
    fontSize: 11,
    lineHeight: 15,
    marginBottom: 8,
  },
  holdCalendarContainer: {
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 10,
  },
  holdRangeInputsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  holdRangeInputBlock: {
    flex: 1,
  },
  holdRangeInputLabel: {
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 4,
  },
  holdRangeInputBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
  },
  holdRangeInputText: {
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  holdNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
    marginBottom: 6,
  },
  holdNavTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  holdNavBtn: {
    padding: 4,
    borderRadius: 4,
  },
  holdWeekdaysRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  holdWeekdayText: {
    width: '14.28%',
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
  },
  holdDaysGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
  },
  holdDayCell: {
    width: '14.28%',
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 1,
    borderRadius: 15,
  },
  holdDayCellSelected: {
    borderRadius: 15,
  },
  holdDayCellInRange: {
    borderRadius: 4,
  },
  holdDayCellToday: {
    borderWidth: 1,
  },
  holdDayText: {
    fontSize: 12,
    fontWeight: '500',
  },
  holdDayTextSelected: {
    color: '#ffffff',
    fontWeight: '700',
  },
  holdSummaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 8,
    borderRadius: 6,
    marginTop: 8,
    marginBottom: 8,
  },
  holdSummaryText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  holdQuickPresetsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    marginTop: 4,
  },
  holdPresetChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  holdPresetChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  holdStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  holdStepperBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  holdStepperValueText: {
    fontSize: 12,
    fontWeight: '700',
    minWidth: 65,
    textAlign: 'center',
  },
  holdQuickPresetBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  holdQuickPresetText: {
    fontSize: 11,
    fontWeight: '700',
  },
  durationPillContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(56, 189, 248, 0.1)',
    padding: 8,
    borderRadius: 6,
    marginTop: 4,
  },
  durationPillText: {
    color: '#38bdf8',
    fontSize: 12,
    fontWeight: '700',
  },
  notesInput: {
    backgroundColor: '#161922',
    borderWidth: 1,
    borderColor: '#232838',
    borderRadius: 10,
    padding: 12,
    color: '#ffffff',
    fontSize: 14,
    minHeight: 80,
    textAlignVertical: 'top',
    marginBottom: 24,
  },
  buttonStack: {
    gap: 10,
  },
  saveButton: {
    backgroundColor: '#2563eb',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 10,
    gap: 8,
  },
  saveButtonDisabled: {
    backgroundColor: '#1e293b',
    opacity: 0.6,
  },
  saveButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  removeButton: {
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  removeButtonText: {
    color: '#ef4444',
    fontSize: 14,
    fontWeight: '600',
  },
  buttonPressed: {
    opacity: 0.8,
  },
  tabletOverlay: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  tabletSheetContainer: {
    width: '94%',
    maxWidth: 1120,
    maxHeight: '92%',
    height: '88%',
    borderRadius: 20,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: 'hidden',
  },
  tabletHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 18,
    position: 'relative',
    borderBottomWidth: 1,
    borderBottomColor: '#1e2433',
  },
  tabletCloseButton: {
    position: 'absolute',
    right: 16,
    top: 8,
    padding: 6,
  },
  tabletBodyRow: {
    flex: 1,
    flexDirection: 'row',
  },
  tabletLeftPane: {
    flex: 0.42,
    borderRightWidth: 1,
    borderRightColor: '#1e2433',
  },
  tabletRightPane: {
    flex: 0.58,
  },
  tabletPaneContent: {
    padding: 20,
    paddingBottom: 60,
  },
  countdownBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 8,
  },
  countdownBannerContent: {
    flex: 1,
  },
  countdownBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  countdownBannerTitle: {
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  countdownBannerSub: {
    fontSize: 10.5,
    marginTop: 1,
  },
  countdownPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
  },
  countdownPillText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '700',
  },
  countdownIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countdownBannerSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
    gap: 8,
  },
  reminderStatusPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  reminderStatusPillText: {
    color: '#ffffff',
    fontSize: 9.5,
    fontWeight: '700',
  },
  countdownStreamingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  countdownStreamingLabel: {
    fontSize: 10,
    fontWeight: '600',
  },
  countdownProvidersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  countdownProviderMiniLogoWrap: {
    width: 22,
    height: 22,
    borderRadius: 5,
    overflow: 'hidden',
    borderWidth: 1,
  },
  countdownProviderMiniLogo: {
    width: '100%',
    height: '100%',
  },
  countdownMoreText: {
    fontSize: 9,
    fontWeight: '700',
  },
  streamingSection: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: 1,
  },
  streamingTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  streamDropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    flexShrink: 1,
  },
  streamDropdownBtnText: {
    fontWeight: '700',
  },
  regionActiveBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 8,
  },
  regionActiveBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  regionActiveBannerText: {
    fontWeight: '500',
  },
  changeRegionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
  },
  changeRegionBtnText: {
    fontWeight: '700',
  },
  streamModeMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 8,
  },
  streamModeMenuLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  streamModeMenuTextCol: {
    flex: 1,
  },
  streamModeMenuTitle: {
    fontWeight: '700',
  },
  streamModeMenuDesc: {
    marginTop: 2,
  },
  worldwideContainer: {
    marginTop: 10,
  },
  worldwideHintText: {
    marginBottom: 8,
  },
  worldwideScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 6,
  },
  worldwideCountryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  countryCodeText: {
    fontWeight: '800',
  },
  countryCountText: {
    fontWeight: '500',
  },
  regionalProvidersContainer: {
    marginTop: 10,
  },
  emptyProvidersNotice: {
    padding: 14,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    gap: 8,
  },
  emptyNoticeText: {
    textAlign: 'center',
  },
  emptyNoticeActionBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 6,
    borderWidth: 1,
  },
  emptyNoticeActionText: {
    fontWeight: '700',
  },
  providerCategoryGroup: {
    marginBottom: 10,
  },
  providerCategoryLabel: {
    fontWeight: '800',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  providerChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  providerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 8,
    borderWidth: 1,
    maxWidth: '100%',
  },
  providerLogo: {
    borderRadius: 6,
  },
  providerChipTextCol: {
    flexShrink: 1,
  },
  providerNameText: {
    fontWeight: '600',
  },
  subscribedBadgeText: {
    fontWeight: '700',
    marginTop: 1,
  },
  noProvidersText: {
    marginTop: 6,
    fontStyle: 'italic',
  },
  tmdbAttribution: {
    marginTop: 8,
    textAlign: 'center',
  },
  regionPickerCard: {
    width: '85%',
    maxWidth: 360,
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
  },
  regionPickerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#232838',
  },
  regionPickerTitle: {
    fontWeight: '700',
  },
  regionPickerItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  regionPickerItemText: {
    fontSize: 14,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  dualStatusHeaderBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(168, 85, 247, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#a855f7',
    gap: 4,
  },
  statusColorPipSmall: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dualStatusHeaderText: {
    color: '#c084fc',
    fontSize: 11,
    fontWeight: '700',
  },
  dualStatusCard: {
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  dualStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dualStatusCardTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  dualStatusPill: {
    backgroundColor: '#a855f7',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 10,
  },
  dualStatusPillText: {
    color: '#ffffff',
    fontSize: 9.5,
    fontWeight: '800',
  },
  dualStatusCardDesc: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  dualStatusPromptCard: {
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  dualStatusPromptTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  dualStatusPromptDesc: {
    fontSize: 11,
    marginTop: 2,
  },
  seasonInfoBtn: {
    padding: 6,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});


