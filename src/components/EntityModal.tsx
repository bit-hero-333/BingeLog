import React, { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  ActivityIndicator,
  Animated,
  PanResponder,
  Linking,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import {
  EntitySelection,
  CompanyFullDetails,
  GenreFullDetails,
  TMDBMediaItem,
  DiscoverMediaItem,
  DiscoverFilter,
  MediaType,
} from '@/types/media';
import { TMDBService } from '@/services/tmdb';
import { HardcoverService, HardcoverBookSummary } from '@/services/hardcover';
import { MetronService, MetronBaseIssue, MetronBaseSeries, detectSeriesCategory } from '@/services/metron';
import { MangaUpdatesService, MangaUpdatesSeriesSummary } from '@/services/mangaUpdates';
import {
  resolveUnifiedPerson,
  UnifiedPersonProfile,
  UnifiedPersonWork,
} from '@/services/unifiedPersonService';
import { RichDescriptionText } from '@/components/RichDescriptionText';
import { CountryOriginBadge } from '@/components/CountryOriginBadge';
import { formatAudioDuration, MEDIA_TYPE_META } from '@/utils/mediaHelpers';
import { useMedia } from '@/context/MediaContext';
import { useAppTheme } from '@/context/ThemeContext';
import {
  getTextScale,
  getHeaderScale,
  getButtonScale,
  getPosterScale,
} from '@/utils/sizing';

interface EntityModalProps {
  visible: boolean;
  entity: EntitySelection | null;
  onClose: () => void;
  onSelectMedia?: (media: TMDBMediaItem | DiscoverMediaItem) => void;
  onFilterInDiscover?: (filter: DiscoverFilter) => void;
}

interface EntityModalContentProps {
  entity: EntitySelection;
  onClose: () => void;
  onSelectMedia?: (media: TMDBMediaItem | DiscoverMediaItem) => void;
  onFilterInDiscover?: (filter: DiscoverFilter) => void;
}

type EntityWorkItem = DiscoverMediaItem & { readingPosition?: number | null };
type UnifiedWorkFilter = 'all' | 'video' | 'comic' | 'book' | 'audiobook' | 'manga';

const SHORT_MEDIA_LABELS: Record<MediaType, string> = {
  movie: 'Movie',
  tv: 'TV',
  comic: 'Comic',
  book: 'Book',
  audiobook: 'Audio',
  manga: 'Manga',
};

interface ProviderEntityView {
  badgeIcon: keyof typeof Ionicons.glyphMap;
  badgeLabel: string;
  title: string;
  subtitle?: string;
  metaLines: string[];
  countryCode?: string | null;
  imageUrl?: string | null;
  isLogo?: boolean;
  bio?: string;
  officialSiteUrl?: string | null;
  externalUrl?: string | null;
  worksTitle: string;
  works: EntityWorkItem[];
  filterLabel?: string;
  filterTarget?: DiscoverFilter | null;
}

function mapHardcoverBookToWork(
  book: HardcoverBookSummary & { position?: number | null },
  preferredMediaType?: MediaType,
  seriesOverride?: { id: number; name: string; booksCount?: number | null }
): EntityWorkItem {
  const targetType: MediaType =
    preferredMediaType === 'audiobook' &&
    (book.hasAudiobook || (typeof book.audioSeconds === 'number' && book.audioSeconds > 0))
      ? 'audiobook'
      : 'book';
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
    seriesId: seriesOverride?.id ?? book.series?.seriesId ?? null,
    seriesName: seriesOverride?.name ?? book.series?.seriesName,
    seriesPosition: book.position ?? book.series?.position ?? null,
    seriesBooksCount: seriesOverride?.booksCount ?? book.series?.booksCount ?? null,
    externalUrl: book.slug ? `https://hardcover.app/books/${book.slug}` : undefined,
    readingPosition: book.position ?? book.series?.position ?? null,
  };
}

function mapMetronSeriesToWork(series: MetronBaseSeries, coverUrl?: string | null): EntityWorkItem {
  return {
    id: series.id,
    mediaType: 'comic',
    title: series.series,
    subtitle: [series.publisher?.name, series.series_type?.name].filter(Boolean).join(' • ') || undefined,
    posterPath: coverUrl || null,
    releaseYear: series.year_began ? String(series.year_began) : undefined,
    publisher: series.publisher?.name,
    totalIssues: series.issue_count ?? null,
    comicVolume: series.volume ?? null,
    comicCategory: detectSeriesCategory(series.series_type?.name),
    externalUrl: `https://metron.cloud/series/${series.id}/`,
  };
}

function groupMetronIssuesToWorks(issues: MetronBaseIssue[]): EntityWorkItem[] {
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

function mapMangaToWork(m: MangaUpdatesSeriesSummary): EntityWorkItem {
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

function EntityModalContent({
  entity,
  onClose,
  onSelectMedia,
  onFilterInDiscover,
}: EntityModalContentProps) {
  const {
    apiKey,
    hardcoverApiToken,
    metronApiToken,
    mangaUpdatesEnabled,
    showActorImages,
    sizingConfig,
    triggerHaptic,
    selectedRegion,
  } = useMedia();
  const { colors } = useAppTheme();
  const provider = entity.provider || 'tmdb';

  const textScale = getTextScale(sizingConfig.textSize);
  const headerScale = getHeaderScale(sizingConfig.headerSize);
  const buttonScale = getButtonScale(sizingConfig.buttonSize);
  const posterScale = getPosterScale(sizingConfig.posterSize);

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

  const [isLoading, setIsLoading] = useState(() => {
    if (entity.type === 'person') {
      return Boolean(apiKey || hardcoverApiToken || metronApiToken || mangaUpdatesEnabled);
    }
    if (provider === 'tmdb') return Boolean(apiKey);
    if (provider === 'hardcover') return Boolean(hardcoverApiToken);
    if (provider === 'metron') return Boolean(metronApiToken);
    return true;
  });
  const [unifiedPerson, setUnifiedPerson] = useState<UnifiedPersonProfile | null>(null);
  const [selectedBioIndex, setSelectedBioIndex] = useState(0);
  const [selectedWorkCategory, setSelectedWorkCategory] = useState<UnifiedWorkFilter>('all');
  const [companyData, setCompanyData] = useState<CompanyFullDetails | null>(null);
  const [genreData, setGenreData] = useState<GenreFullDetails | null>(null);
  const [providerWorks, setProviderWorks] = useState<TMDBMediaItem[]>([]);
  const [providerEntity, setProviderEntity] = useState<ProviderEntityView | null>(null);
  const [bioExpanded, setBioExpanded] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const controller = new AbortController();

    if (entity.type === 'person') {
      resolveUnifiedPerson({
        primaryProvider: provider,
        primaryId: entity.id,
        name: entity.name,
        role: entity.role,
        initialImageUrl:
          entity.imageUrl ||
          (entity.profilePath ? TMDBService.getImageUrl(entity.profilePath, 'w342') : null),
        tmdbApiKey: apiKey || undefined,
        hardcoverApiToken: hardcoverApiToken || undefined,
        metronApiToken: metronApiToken || undefined,
        mangaUpdatesEnabled,
        signal: controller.signal,
      })
        .then((profile) => {
          if (isMounted) {
            setUnifiedPerson(profile);
            setSelectedBioIndex(0);
            setSelectedWorkCategory('all');
          }
        })
        .catch(() => {})
        .finally(() => {
          if (isMounted) setIsLoading(false);
        });
    } else if (provider === 'tmdb') {
      const numericId = Number(entity.id);
      if (apiKey) {
        if (entity.type === 'company' || entity.type === 'network') {
          TMDBService.getCompanyDetails(numericId, apiKey)
            .then((data) => {
              if (isMounted) setCompanyData(data);
            })
            .finally(() => {
              if (isMounted) setIsLoading(false);
            });
        } else if (entity.type === 'genre') {
          TMDBService.getGenreDetails(numericId, entity.name, apiKey)
            .then((data) => {
              if (isMounted) setGenreData(data);
            })
            .finally(() => {
              if (isMounted) setIsLoading(false);
            });
        } else if (entity.type === 'provider') {
          TMDBService.discoverByEntity('provider', numericId, apiKey, 1, selectedRegion)
            .then((data) => {
              if (isMounted) setProviderWorks(data || []);
            })
            .finally(() => {
              if (isMounted) setIsLoading(false);
            });
        }
      }
    } else if (provider === 'hardcover' && hardcoverApiToken) {
      const targetMediaType = entity.mediaType === 'audiobook' ? 'audiobook' : 'book';
      if (entity.type === 'book_series') {
        HardcoverService.getSeriesDetails(Number(entity.id), hardcoverApiToken, controller.signal)
          .then((data) => {
            if (!isMounted || !data) return;
            const metaLines: string[] = [];
            if (data.booksCount) metaLines.push(`${data.booksCount} entries in series`);
            if (data.isCompleted) metaLines.push('Status: Completed');
            setProviderEntity({
              badgeIcon: 'layers',
              badgeLabel: 'BOOK SERIES',
              title: data.name || entity.name,
              subtitle: data.booksCount ? `${data.booksCount} Books in Reading Order` : 'Series Reading Order',
              metaLines,
              bio: data.description,
              externalUrl: data.slug ? `https://hardcover.app/series/${data.slug}` : null,
              worksTitle: 'Reading Order',
              works: data.books.map((b) =>
                mapHardcoverBookToWork(b, targetMediaType, {
                  id: data.id,
                  name: data.name,
                  booksCount: data.booksCount,
                })
              ),
              filterLabel: `View Series in Discover (${data.name})`,
              filterTarget: {
                provider: 'hardcover',
                mediaType: targetMediaType,
                type: 'book_series',
                id: data.id,
                name: data.name,
              },
            });
          })
          .catch(() => {})
          .finally(() => {
            if (isMounted) setIsLoading(false);
          });
      } else if (entity.type === 'company') {
        HardcoverService.getPublisherDetails(Number(entity.id), hardcoverApiToken, controller.signal)
          .then((data) => {
            if (!isMounted || !data) return;
            setProviderEntity({
              badgeIcon: 'business',
              badgeLabel: 'PUBLISHER',
              title: data.name || entity.name,
              metaLines: data.editionsCount ? [`Editions on Hardcover: ${data.editionsCount.toLocaleString()}`] : [],
              worksTitle: 'Published Titles',
              works: data.works.map((w) => mapHardcoverBookToWork(w, targetMediaType)),
              filterTarget: {
                provider: 'hardcover',
                mediaType: targetMediaType,
                type: 'company',
                id: data.id,
                name: data.name,
              },
            });
          })
          .catch(() => {})
          .finally(() => {
            if (isMounted) setIsLoading(false);
          });
      } else if (entity.type === 'genre') {
        HardcoverService.searchBooksByGenre(entity.name, hardcoverApiToken, 1, controller.signal)
          .then((res) => {
            if (!isMounted) return;
            setProviderEntity({
              badgeIcon: 'pricetag',
              badgeLabel: 'GENRE',
              title: entity.name,
              subtitle: 'Browse books & audiobooks in this genre',
              metaLines: [],
              worksTitle: `Top ${entity.name} Titles`,
              works: res.items.map((w) => mapHardcoverBookToWork(w, targetMediaType)),
              filterTarget: {
                provider: 'hardcover',
                mediaType: targetMediaType,
                type: 'genre',
                id: entity.name,
                name: entity.name,
              },
            });
          })
          .catch(() => {})
          .finally(() => {
            if (isMounted) setIsLoading(false);
          });
      }
    } else if (provider === 'metron' && metronApiToken) {
      if (entity.type === 'character') {
        Promise.all([
          MetronService.getCharacterDetails(Number(entity.id), metronApiToken, controller.signal),
          MetronService.getCharacterIssues(Number(entity.id), metronApiToken, 1, controller.signal),
        ])
          .then(([char, issuesRes]) => {
            if (!isMounted) return;
            const metaLines: string[] = [];
            if (char?.alias && char.alias.length > 0) metaLines.push(`Aliases: ${char.alias.slice(0, 5).join(', ')}`);
            if (char?.universes && char.universes.length > 0) {
              metaLines.push(`Universes: ${char.universes.map((u) => u.name).join(', ')}`);
            }
            if (char?.teams && char.teams.length > 0) {
              metaLines.push(`Teams: ${char.teams.slice(0, 5).map((t) => t.name).join(', ')}`);
            }
            setProviderEntity({
              badgeIcon: 'person-circle',
              badgeLabel: 'COMIC CHARACTER',
              title: char?.name || entity.name,
              metaLines,
              imageUrl: char?.image || null,
              bio: char?.desc,
              externalUrl: char?.resource_url || null,
              worksTitle: 'Featured Comic Series',
              works: groupMetronIssuesToWorks(issuesRes?.results || []),
              filterTarget: {
                provider: 'metron',
                mediaType: 'comic',
                type: 'character',
                id: Number(entity.id),
                name: char?.name || entity.name,
              },
            });
          })
          .catch(() => {})
          .finally(() => {
            if (isMounted) setIsLoading(false);
          });
      } else if (entity.type === 'company') {
        Promise.all([
          MetronService.getPublisherDetails(Number(entity.id), metronApiToken, controller.signal),
          MetronService.getSeriesByPublisher(Number(entity.id), metronApiToken, 1, controller.signal),
        ])
          .then(([pub, seriesRes]) => {
            if (!isMounted) return;
            const metaLines: string[] = [];
            if (pub?.founded) metaLines.push(`Founded: ${pub.founded}`);
            setProviderEntity({
              badgeIcon: 'business',
              badgeLabel: 'COMIC PUBLISHER',
              title: pub?.name || entity.name,
              metaLines,
              countryCode: pub?.country || null,
              imageUrl: pub?.image || null,
              isLogo: true,
              bio: pub?.desc,
              externalUrl: pub?.resource_url || null,
              worksTitle: 'Comic Series',
              works: (seriesRes?.results || []).map((s) => mapMetronSeriesToWork(s)),
              filterTarget: {
                provider: 'metron',
                mediaType: 'comic',
                type: 'company',
                id: Number(entity.id),
                name: pub?.name || entity.name,
              },
            });
          })
          .catch(() => {})
          .finally(() => {
            if (isMounted) setIsLoading(false);
          });
      } else if (entity.type === 'arc') {
        Promise.all([
          MetronService.getArcDetails(Number(entity.id), metronApiToken, controller.signal),
          MetronService.getArcIssues(Number(entity.id), metronApiToken, 1, controller.signal),
        ])
          .then(([arc, issuesRes]) => {
            if (!isMounted) return;
            setProviderEntity({
              badgeIcon: 'git-branch',
              badgeLabel: 'STORY ARC',
              title: arc?.name || entity.name,
              metaLines: issuesRes?.count ? [`${issuesRes.count} issues in arc`] : [],
              imageUrl: arc?.image || null,
              bio: arc?.desc,
              externalUrl: arc?.resource_url || null,
              worksTitle: 'Series in This Arc',
              works: groupMetronIssuesToWorks(issuesRes?.results || []),
              filterTarget: {
                provider: 'metron',
                mediaType: 'comic',
                type: 'arc',
                id: Number(entity.id),
                name: arc?.name || entity.name,
              },
            });
          })
          .catch(() => {})
          .finally(() => {
            if (isMounted) setIsLoading(false);
          });
      } else if (entity.type === 'genre') {
        MetronService.getSeriesByGenre(entity.name, metronApiToken, 1, controller.signal)
          .then((seriesRes) => {
            if (!isMounted) return;
            setProviderEntity({
              badgeIcon: 'pricetag',
              badgeLabel: 'COMIC GENRE',
              title: entity.name,
              subtitle: 'Browse comic series in this genre',
              metaLines: [],
              worksTitle: `${entity.name} Comic Series`,
              works: (seriesRes?.results || []).map((s) => mapMetronSeriesToWork(s)),
              filterTarget: {
                provider: 'metron',
                mediaType: 'comic',
                type: 'genre',
                id: entity.id,
                name: entity.name,
              },
            });
          })
          .catch(() => {})
          .finally(() => {
            if (isMounted) setIsLoading(false);
          });
      }
    } else if (provider === 'mangaupdates') {
      if (entity.type === 'company') {
        MangaUpdatesService.getPublisherDetails(Number(entity.id), controller.signal)
          .then((data) => {
            if (!isMounted || !data) return;
            const metaLines: string[] = [];
            if (data.type) metaLines.push(`Type: ${data.type}`);
            if (data.totalSeries) metaLines.push(`Cataloged Series: ${data.totalSeries.toLocaleString()}`);
            setProviderEntity({
              badgeIcon: 'business',
              badgeLabel: 'MANGA PUBLISHER',
              title: data.name || entity.name,
              subtitle: data.type ? `${data.type} Publisher` : undefined,
              metaLines,
              bio: data.info,
              officialSiteUrl: data.site || null,
              externalUrl: data.url || null,
              worksTitle: 'Published Manga',
              works: data.works.map(mapMangaToWork),
              filterTarget: {
                provider: 'mangaupdates',
                mediaType: 'manga',
                type: 'company',
                id: data.id,
                name: data.name,
              },
            });
          })
          .catch(() => {})
          .finally(() => {
            if (isMounted) setIsLoading(false);
          });
      } else if (entity.type === 'genre') {
        MangaUpdatesService.searchByGenre(entity.name, { page: 1, perPage: 25, signal: controller.signal })
          .then((res) => {
            if (!isMounted) return;
            setProviderEntity({
              badgeIcon: 'pricetag',
              badgeLabel: 'MANGA GENRE',
              title: entity.name,
              subtitle: 'Browse manga, manhwa & manhua in this genre',
              metaLines: [],
              worksTitle: `Top ${entity.name} Series`,
              works: res.items.map(mapMangaToWork),
              filterTarget: {
                provider: 'mangaupdates',
                mediaType: 'manga',
                type: 'genre',
                id: entity.name,
                name: entity.name,
              },
            });
          })
          .catch(() => {})
          .finally(() => {
            if (isMounted) setIsLoading(false);
          });
      }
    }

    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [entity, provider, apiKey, hardcoverApiToken, metronApiToken, mangaUpdatesEnabled, selectedRegion]);

  // Sizing styles derived from sizingConfig
  const bioFontSize = 12.5 * textScale;

  const handleApplyFilter = () => {
    if (!onFilterInDiscover) return;
    if (entity.type === 'person') {
      onFilterInDiscover({
        provider: 'all',
        type: 'person',
        id: entity.id,
        name: unifiedPerson?.name || entity.name,
        providerIds: unifiedPerson?.providerIds,
      });
    } else if (provider !== 'tmdb' && providerEntity?.filterTarget) {
      onFilterInDiscover(providerEntity.filterTarget);
    } else {
      onFilterInDiscover({
        provider: entity.provider || 'tmdb',
        mediaType: entity.mediaType,
        type: entity.type,
        id: entity.id,
        name: entity.name,
      });
    }
    onClose();
  };

  const knownWorks = companyData?.knownWorks || genreData?.knownWorks || providerWorks || [];

  const renderUnifiedPersonContent = () => {
    const profile: UnifiedPersonProfile = unifiedPerson || {
      name: entity.name,
      imageUrl:
        entity.imageUrl ||
        (entity.profilePath ? TMDBService.getImageUrl(entity.profilePath, 'w342') : null),
      bios: [],
      works: [],
      knownForMediums: [],
      providerIds: {},
      externalLinks: [],
      primaryRole: entity.role,
    };

    const showPortrait = Boolean(showActorImages && profile.imageUrl);
    const safeBioIndex = selectedBioIndex < profile.bios.length ? selectedBioIndex : 0;
    const activeBio = profile.bios[safeBioIndex];

    const videoCount = profile.works.filter((w) => w.mediaType === 'movie' || w.mediaType === 'tv').length;
    const comicCount = profile.works.filter((w) => w.mediaType === 'comic').length;
    const bookCount = profile.works.filter((w) => w.mediaType === 'book').length;
    const audioCount = profile.works.filter((w) => w.mediaType === 'audiobook').length;
    const mangaCount = profile.works.filter((w) => w.mediaType === 'manga').length;

    const categoryPills: { id: UnifiedWorkFilter; label: string; count: number }[] = [];
    if (profile.works.length > 0) {
      categoryPills.push({ id: 'all', label: 'All', count: profile.works.length });
    }
    if (videoCount > 0) categoryPills.push({ id: 'video', label: 'Movies & TV', count: videoCount });
    if (comicCount > 0) categoryPills.push({ id: 'comic', label: 'Comics', count: comicCount });
    if (bookCount > 0) categoryPills.push({ id: 'book', label: 'Books', count: bookCount });
    if (audioCount > 0) categoryPills.push({ id: 'audiobook', label: 'Audiobooks', count: audioCount });
    if (mangaCount > 0) categoryPills.push({ id: 'manga', label: 'Manga', count: mangaCount });

    const activeWorkFilter: UnifiedWorkFilter = categoryPills.some((p) => p.id === selectedWorkCategory)
      ? selectedWorkCategory
      : 'all';

    const filteredWorks: UnifiedPersonWork[] =
      activeWorkFilter === 'all'
        ? profile.works
        : activeWorkFilter === 'video'
        ? profile.works.filter((w) => w.mediaType === 'movie' || w.mediaType === 'tv')
        : profile.works.filter((w) => w.mediaType === activeWorkFilter);

    return (
      <>
        <View style={styles.profileBanner}>
          {showPortrait ? (
            <Image source={{ uri: profile.imageUrl! }} style={styles.personPortrait} contentFit="cover" />
          ) : (
            <View style={[styles.personPortrait, styles.portraitFallback, { backgroundColor: colors.cardBorder }]}>
              <Ionicons name="person" size={32} color={colors.textSecondary} />
            </View>
          )}

          <View style={styles.profileDetails}>
            <Text style={[styles.entityName, { color: colors.text, fontSize: 18 * headerScale }]} selectable={true}>
              {profile.name}
            </Text>
            {profile.knownForMediums.length > 0 ? (
              <Text style={[styles.roleSub, { color: colors.textSecondary, fontSize: 12 * textScale }]} selectable={true}>
                Known for: {profile.knownForMediums.join(', ')}
              </Text>
            ) : entity.role ? (
              <Text style={[styles.roleSub, { color: colors.textSecondary, fontSize: 12 * textScale }]} selectable={true}>
                {entity.role}
              </Text>
            ) : null}
            {profile.countryCode ? (
              <View style={{ marginTop: 4, alignSelf: 'flex-start' }}>
                <CountryOriginBadge countryCode={profile.countryCode} size="medium" showName={true} />
              </View>
            ) : null}
            {profile.externalLinks.length > 0 ? (
              <View style={styles.sourceLinksRow}>
                {profile.externalLinks.map((link) => (
                  <Pressable key={`ext-${link.source}`} onPress={() => void Linking.openURL(link.url)}>
                    <Text
                      style={{
                        color: colors.primary,
                        fontSize: 11 * textScale,
                        fontWeight: '700',
                        textDecorationLine: 'underline',
                      }}>
                      {link.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        </View>

        {activeBio ? (
          <View style={[styles.bioCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
            <View style={styles.bioHeaderRow}>
              <Text style={[styles.bioTitle, { color: colors.textSecondary, fontSize: 12 * textScale, marginBottom: 0 }]}>
                Biography
              </Text>
              {profile.bios.length > 1 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.bioSwitcherRow}>
                  {profile.bios.map((bio, idx) => {
                    const isActive = idx === safeBioIndex;
                    return (
                      <Pressable
                        key={`bio-src-${bio.source}`}
                        style={[
                          styles.bioSourcePill,
                          {
                            backgroundColor: isActive ? colors.primaryBg : colors.card,
                            borderColor: isActive ? colors.primary : colors.cardBorder,
                          },
                        ]}
                        onPress={() => {
                          triggerHaptic('selection');
                          setSelectedBioIndex(idx);
                          setBioExpanded(false);
                        }}>
                        <Text
                          style={[
                            styles.bioSourcePillText,
                            {
                              color: isActive ? colors.primary : colors.textSecondary,
                              fontSize: 10 * textScale,
                            },
                          ]}>
                          {bio.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}
            </View>
            <RichDescriptionText
              text={activeBio.text}
              expanded={bioExpanded}
              style={[styles.bioText, { fontSize: bioFontSize, color: colors.text }]}
              linkColor={colors.primary}
              numberOfLinesWhenCollapsed={4}
            />
            {activeBio.text.length > 140 ? (
              <Pressable style={styles.expandBioBtn} onPress={() => setBioExpanded(!bioExpanded)}>
                <Text style={[styles.expandBioText, { color: colors.primary, fontSize: 11 * textScale }]}>
                  {bioExpanded ? 'Show less' : 'Read full biography...'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <Pressable
          style={({ pressed }) => [
            styles.filterActionBtn,
            {
              backgroundColor: colors.primary,
              paddingVertical: 12 * buttonScale,
              paddingHorizontal: 16 * buttonScale,
            },
            pressed && styles.btnPressed,
          ]}
          onPress={handleApplyFilter}>
          <Ionicons name="search" size={16 * textScale} color="#ffffff" />
          <Text style={[styles.filterActionBtnText, { fontSize: 13 * textScale }]}>
            Search & Filter in Discover ({profile.name})
          </Text>
        </Pressable>

        {profile.works.length > 0 ? (
          <View style={styles.knownWorksSection}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.text, fontSize: 13 * headerScale }]}>
                Known Works
              </Text>
              <Text style={[styles.countText, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                {filteredWorks.length} titles
              </Text>
            </View>

            {categoryPills.length > 2 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.workFilterRow}>
                {categoryPills.map((pill) => {
                  const isActive = pill.id === activeWorkFilter;
                  return (
                    <Pressable
                      key={`wfilt-${pill.id}`}
                      style={[
                        styles.workFilterPill,
                        {
                          backgroundColor: isActive ? colors.primaryBg : colors.inputBg,
                          borderColor: isActive ? colors.primary : colors.cardBorder,
                        },
                      ]}
                      onPress={() => {
                        triggerHaptic('selection');
                        setSelectedWorkCategory(pill.id);
                      }}>
                      <Text
                        style={[
                          styles.workFilterPillText,
                          {
                            color: isActive ? colors.primary : colors.textSecondary,
                            fontSize: 11 * textScale,
                          },
                        ]}>
                        {pill.label} ({pill.count})
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.worksCarousel}>
              {filteredWorks.map((work) => {
                const cardW = 90 * posterScale;
                const cardH = 130 * posterScale;
                const typeIcon = MEDIA_TYPE_META[work.mediaType]?.iconName || 'film-outline';
                const shortLabel = SHORT_MEDIA_LABELS[work.mediaType] || work.mediaType;
                return (
                  <Pressable
                    key={`uwork-${work.mediaType}-${work.id}`}
                    style={[styles.workCard, { width: cardW }]}
                    onPress={() => {
                      if (onSelectMedia) {
                        onSelectMedia(work);
                        onClose();
                      }
                    }}>
                    <View
                      style={[
                        styles.workPosterWrapper,
                        {
                          width: cardW,
                          height: cardH,
                          backgroundColor: colors.inputBg,
                          borderColor: colors.cardBorder,
                        },
                      ]}>
                      {work.posterPath ? (
                        <Image source={{ uri: work.posterPath }} style={styles.workPoster} contentFit="cover" />
                      ) : (
                        <View style={[styles.workPoster, styles.posterFallback]}>
                          <Ionicons name={typeIcon} size={20 * textScale} color={colors.textSecondary} />
                        </View>
                      )}
                      <View style={styles.mediaTypeCornerBadge}>
                        <Ionicons name={typeIcon} size={8 * textScale} color="#f8fafc" />
                        <Text style={[styles.mediaTypeCornerText, { fontSize: 8 * textScale }]}>
                          {shortLabel}
                        </Text>
                      </View>
                      {work.voteAverage ? (
                        <View style={styles.ratingBadge}>
                          <Ionicons name="star" size={9 * textScale} color="#f59e0b" />
                          <Text style={[styles.ratingBadgeText, { fontSize: 9 * textScale }]}>
                            {work.voteAverage.toFixed(1)}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={[styles.workTitle, { color: colors.text, fontSize: 11 * textScale }]} numberOfLines={2}>
                      {work.title}
                    </Text>
                    {work.releaseYear ? (
                      <Text style={[styles.workYear, { color: colors.textSecondary, fontSize: 10 * textScale }]}>
                        {work.releaseYear}
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
      </>
    );
  };

  const renderNonTmdbContent = () => {
    if (!providerEntity) {
      return (
        <View style={styles.loadingContainer}>
          <Ionicons name="alert-circle-outline" size={32} color={colors.textMuted} />
          <Text style={[styles.loadingText, { color: colors.textSecondary, fontSize: 13 * textScale }]}>
            Unable to load details for {entity.name}.
          </Text>
        </View>
      );
    }

    const showPortrait = Boolean(showActorImages && providerEntity.imageUrl);
    return (
      <>
        <View style={styles.profileBanner}>
          {showPortrait ? (
            providerEntity.isLogo ? (
              <View style={[styles.companyLogoWrapper, { backgroundColor: colors.inputBg }]}>
                <Image source={{ uri: providerEntity.imageUrl! }} style={styles.companyLogo} contentFit="contain" />
              </View>
            ) : (
              <Image source={{ uri: providerEntity.imageUrl! }} style={styles.personPortrait} contentFit="cover" />
            )
          ) : (
            <View style={[styles.personPortrait, styles.portraitFallback, { backgroundColor: colors.cardBorder }]}>
              <Ionicons name={providerEntity.badgeIcon} size={30} color={colors.textSecondary} />
            </View>
          )}

          <View style={styles.profileDetails}>
            <Text style={[styles.entityName, { color: colors.text, fontSize: 18 * headerScale }]} selectable={true}>
              {providerEntity.title}
            </Text>
            {providerEntity.subtitle ? (
              <Text style={[styles.roleSub, { color: colors.primary, fontSize: 12 * textScale }]} selectable={true}>
                {providerEntity.subtitle}
              </Text>
            ) : null}
            {providerEntity.countryCode ? (
              <View style={{ marginTop: 4, alignSelf: 'flex-start' }}>
                <CountryOriginBadge countryCode={providerEntity.countryCode} size="medium" showName={true} />
              </View>
            ) : null}
            {providerEntity.metaLines.map((line, idx) => (
              <Text key={`ml-${idx}`} style={[styles.metaInfoText, { color: colors.textMuted, fontSize: 11 * textScale }]} selectable={true}>
                {line}
              </Text>
            ))}
            {(providerEntity.officialSiteUrl || providerEntity.externalUrl) ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 }}>
                {providerEntity.officialSiteUrl ? (
                  <Pressable onPress={() => void Linking.openURL(providerEntity.officialSiteUrl!)}>
                    <Text style={{ color: colors.primary, fontSize: 11 * textScale, fontWeight: '700', textDecorationLine: 'underline' }}>
                      Official Website
                    </Text>
                  </Pressable>
                ) : null}
                {providerEntity.externalUrl ? (
                  <Pressable onPress={() => void Linking.openURL(providerEntity.externalUrl!)}>
                    <Text style={{ color: colors.primary, fontSize: 11 * textScale, fontWeight: '700', textDecorationLine: 'underline' }}>
                      Source Page
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>

        {providerEntity.bio ? (
          <View style={[styles.bioCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
            <Text style={[styles.bioTitle, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
              {entity.type === 'person' || entity.type === 'character' ? 'Biography' : 'About'}
            </Text>
            <RichDescriptionText
              text={providerEntity.bio}
              expanded={bioExpanded}
              style={[styles.bioText, { fontSize: bioFontSize, color: colors.text }]}
              linkColor={colors.primary}
              numberOfLinesWhenCollapsed={4}
            />
            {providerEntity.bio.length > 140 ? (
              <Pressable style={styles.expandBioBtn} onPress={() => setBioExpanded(!bioExpanded)}>
                <Text style={[styles.expandBioText, { color: colors.primary, fontSize: 11 * textScale }]}>
                  {bioExpanded ? 'Show less' : 'Read more...'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {providerEntity.filterTarget ? (
          <Pressable
            style={({ pressed }) => [
              styles.filterActionBtn,
              {
                backgroundColor: colors.primary,
                paddingVertical: 12 * buttonScale,
                paddingHorizontal: 16 * buttonScale,
              },
              pressed && styles.btnPressed,
            ]}
            onPress={handleApplyFilter}>
            <Ionicons name="search" size={16 * textScale} color="#ffffff" />
            <Text style={[styles.filterActionBtnText, { fontSize: 13 * textScale }]}>
              {providerEntity.filterLabel || `Search & Filter in Discover (${providerEntity.title})`}
            </Text>
          </Pressable>
        ) : null}

        {providerEntity.works.length > 0 ? (
          <View style={styles.knownWorksSection}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.text, fontSize: 13 * headerScale }]}>
                {providerEntity.worksTitle}
              </Text>
              <Text style={[styles.countText, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                {providerEntity.works.length} titles
              </Text>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.worksCarousel}>
              {providerEntity.works.map((work) => {
                const cardW = 90 * posterScale;
                const cardH = 130 * posterScale;
                const typeIcon = MEDIA_TYPE_META[work.mediaType]?.iconName || 'book-outline';
                return (
                  <Pressable
                    key={`pwork-${work.mediaType}-${work.id}`}
                    style={[styles.workCard, { width: cardW }]}
                    onPress={() => {
                      if (onSelectMedia) {
                        onSelectMedia(work);
                        onClose();
                      }
                    }}>
                    <View
                      style={[
                        styles.workPosterWrapper,
                        {
                          width: cardW,
                          height: cardH,
                          backgroundColor: colors.inputBg,
                          borderColor: colors.cardBorder,
                        },
                      ]}>
                      {work.posterPath ? (
                        <Image source={{ uri: work.posterPath }} style={styles.workPoster} contentFit="cover" />
                      ) : (
                        <View style={[styles.workPoster, styles.posterFallback]}>
                          <Ionicons name={typeIcon} size={20 * textScale} color={colors.textSecondary} />
                        </View>
                      )}
                      {typeof work.readingPosition === 'number' && work.readingPosition > 0 ? (
                        <View style={[styles.ratingBadge, { top: 4, bottom: undefined, backgroundColor: colors.primary }]}>
                          <Text style={[styles.ratingBadgeText, { fontSize: 9 * textScale }]}>
                            #{work.readingPosition}
                          </Text>
                        </View>
                      ) : null}
                      {work.voteAverage ? (
                        <View style={styles.ratingBadge}>
                          <Ionicons name="star" size={9 * textScale} color="#f59e0b" />
                          <Text style={[styles.ratingBadgeText, { fontSize: 9 * textScale }]}>
                            {work.voteAverage.toFixed(1)}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={[styles.workTitle, { color: colors.text, fontSize: 11 * textScale }]} numberOfLines={2}>
                      {work.title}
                    </Text>
                    {work.releaseYear ? (
                      <Text style={[styles.workYear, { color: colors.textSecondary, fontSize: 10 * textScale }]}>
                        {work.releaseYear}
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
      </>
    );
  };

  const badgeIconName: keyof typeof Ionicons.glyphMap =
    entity.type === 'person'
      ? provider === 'metron'
        ? 'brush'
        : 'person'
      : provider !== 'tmdb' && providerEntity
      ? providerEntity.badgeIcon
      : entity.type === 'genre'
      ? 'pricetag'
      : entity.type === 'provider'
      ? 'tv'
      : entity.type === 'book_series'
      ? 'layers'
      : entity.type === 'character'
      ? 'person-circle'
      : entity.type === 'arc'
      ? 'git-branch'
      : 'business';

  const badgeLabelText =
    entity.type === 'person'
      ? provider === 'metron'
        ? 'COMIC CREATOR'
        : provider === 'hardcover'
        ? entity.role
          ? entity.role.toUpperCase()
          : 'AUTHOR / CONTRIBUTOR'
        : provider === 'mangaupdates'
        ? entity.role
          ? entity.role.toUpperCase()
          : 'MANGA AUTHOR'
        : 'PEOPLE / CAST'
      : provider !== 'tmdb' && providerEntity
      ? providerEntity.badgeLabel
      : entity.type === 'genre'
      ? 'GENRE'
      : entity.type === 'provider'
      ? 'STREAMING SERVICE'
      : entity.type === 'book_series'
      ? 'BOOK SERIES'
      : entity.type === 'character'
      ? 'CHARACTER'
      : entity.type === 'arc'
      ? 'STORY ARC'
      : 'PRODUCTION / STUDIO';

  const loadingSourceName =
    entity.type === 'person'
      ? 'configured sources'
      : provider === 'hardcover'
      ? 'Hardcover'
      : provider === 'metron'
      ? 'Metron'
      : provider === 'mangaupdates'
      ? 'MangaUpdates'
      : 'TMDB';

  return (
    <View style={styles.overlay}>
      <Pressable style={styles.backdrop} onPress={onClose} />

      <Animated.View
        style={[
          styles.sheetContainer,
          {
            backgroundColor: colors.card,
            borderColor: colors.cardBorder,
            transform: [{ translateY }],
          },
        ]}>
        {/* Top Handle */}
        <View style={styles.sheetHeader} {...panResponder.panHandlers}>
          <View style={[styles.handle, { backgroundColor: colors.divider }]} />
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}>
          {/* Header with Close */}
          <View style={styles.headerRow}>
            <View style={[styles.entityTypeBadge, { backgroundColor: colors.primaryBg }]}>
              <Ionicons
                name={badgeIconName}
                size={12 * textScale}
                color={colors.primary}
              />
              <Text style={[styles.entityTypeBadgeText, { color: colors.primary, fontSize: 10 * textScale }]}>
                {badgeLabelText}
              </Text>
            </View>

            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20 * textScale} color={colors.textSecondary} />
            </Pressable>
          </View>

          {isLoading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={[styles.loadingText, { color: colors.textSecondary, fontSize: 13 * textScale }]}>
                Fetching details from {loadingSourceName}...
              </Text>
            </View>
          ) : entity.type === 'person' ? (
            renderUnifiedPersonContent()
          ) : provider !== 'tmdb' ? (
            renderNonTmdbContent()
          ) : (
            <>
              {/* Company / Studio Banner */}
              {(entity.type === 'company' || entity.type === 'network') && (
                <View style={styles.profileBanner}>
                  {companyData?.logoPath ? (
                    <View style={[styles.companyLogoWrapper, { backgroundColor: colors.inputBg }]}>
                      <Image
                        source={{
                          uri: TMDBService.getImageUrl(companyData.logoPath, 'w185') || '',
                        }}
                        style={styles.companyLogo}
                        contentFit="contain"
                      />
                    </View>
                  ) : (
                    <View style={[styles.personPortrait, styles.portraitFallback, { backgroundColor: colors.cardBorder }]}>
                      <Ionicons name="business-outline" size={32} color={colors.textSecondary} />
                    </View>
                  )}

                  <View style={styles.profileDetails}>
                    <Text style={[styles.entityName, { color: colors.text, fontSize: 18 * headerScale }]} selectable={true}>
                      {companyData?.name || entity.name}
                    </Text>
                    {companyData?.headquarters ? (
                      <Text style={[styles.metaInfoText, { color: colors.textMuted, fontSize: 11 * textScale }]} selectable={true}>
                        Headquarters: {companyData.headquarters}
                      </Text>
                    ) : null}
                    {companyData?.originCountry ? (
                      <Text style={[styles.metaInfoText, { color: colors.textMuted, fontSize: 11 * textScale }]} selectable={true}>
                        Country: {companyData.originCountry}
                      </Text>
                    ) : null}
                  </View>
                </View>
              )}

              {/* Provider Banner */}
              {entity.type === 'provider' && (
                <View style={styles.profileBanner}>
                  {entity.profilePath ? (
                    <View style={[styles.providerLogoWrapper, { backgroundColor: colors.inputBg }]}>
                      <Image
                        source={{
                          uri: TMDBService.getImageUrl(entity.profilePath, 'w185') || '',
                        }}
                        style={styles.providerLogo}
                        contentFit="contain"
                      />
                    </View>
                  ) : (
                    <View style={[styles.personPortrait, styles.portraitFallback, { backgroundColor: colors.cardBorder }]}>
                      <Ionicons name="tv-outline" size={32} color={colors.textSecondary} />
                    </View>
                  )}

                  <View style={styles.profileDetails}>
                    <Text style={[styles.entityName, { color: colors.text, fontSize: 18 * headerScale }]} selectable={true}>
                      {entity.name}
                    </Text>
                    <Text style={[styles.roleSub, { color: colors.primary, fontSize: 12 * textScale }]} selectable={true}>
                      Streaming Service
                    </Text>
                    <Text style={[styles.metaInfoText, { color: colors.textMuted, fontSize: 11 * textScale }]} selectable={true}>
                      Catalog available in {selectedRegion || 'Worldwide'}
                    </Text>
                  </View>
                </View>
              )}

              {/* Genre Banner */}
              {entity.type === 'genre' && (
                <View style={styles.genreBanner}>
                  <View style={[styles.genreIconCircle, { backgroundColor: colors.primaryBg }]}>
                    <Ionicons name="film" size={24} color={colors.primary} />
                  </View>
                  <View>
                    <Text style={[styles.entityName, { color: colors.text, fontSize: 18 * headerScale }]} selectable={true}>{entity.name}</Text>
                    <Text style={[styles.roleSub, { color: colors.textSecondary, fontSize: 12 * textScale }]}>Browse popular movies & TV shows</Text>
                  </View>
                </View>
              )}

              {/* Biography / Description */}
              {companyData?.description ? (
                <View style={[styles.bioCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                  <Text style={[styles.bioTitle, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                    About
                  </Text>
                  <Text
                    style={[styles.bioText, { fontSize: bioFontSize, color: colors.text }]}
                    numberOfLines={bioExpanded ? undefined : 4}
                    selectable={true}>
                    {companyData.description}
                  </Text>
                  <Pressable
                    style={styles.expandBioBtn}
                    onPress={() => setBioExpanded(!bioExpanded)}>
                    <Text style={[styles.expandBioText, { color: colors.primary, fontSize: 11 * textScale }]}>
                      {bioExpanded ? 'Show less' : 'Read more...'}
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              {/* Filter in Discover Button */}
              <Pressable
                style={({ pressed }) => [
                  styles.filterActionBtn,
                  {
                    backgroundColor: colors.primary,
                    paddingVertical: 12 * buttonScale,
                    paddingHorizontal: 16 * buttonScale,
                  },
                  pressed && styles.btnPressed,
                ]}
                onPress={handleApplyFilter}>
                <Ionicons name="search" size={16 * textScale} color="#ffffff" />
                <Text style={[styles.filterActionBtnText, { fontSize: 13 * textScale }]}>
                  Search & Filter in Discover ({entity.name})
                </Text>
              </Pressable>

              {/* Known Works / Top Titles Carousel */}
              {knownWorks.length > 0 && (
                <View style={styles.knownWorksSection}>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={[styles.sectionTitle, { color: colors.text, fontSize: 13 * headerScale }]}>
                      {entity.type === 'genre'
                        ? `Top ${entity.name} Titles`
                        : entity.type === 'provider'
                        ? `Popular on ${entity.name}`
                        : 'Top Productions'}
                    </Text>
                    <Text style={[styles.countText, { color: colors.textSecondary, fontSize: 11 * textScale }]}>{knownWorks.length} titles</Text>
                  </View>

                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.worksCarousel}>
                    {knownWorks.map((work) => {
                      const posterUrl = TMDBService.getImageUrl(work.poster_path, 'w185');
                      const workTitle = work.title || work.name || 'Untitled';
                      const workYear = (work.release_date || work.first_air_date || '').substring(0, 4);
                      const cardW = 90 * posterScale;
                      const cardH = 130 * posterScale;

                      return (
                        <Pressable
                          key={`entity-work-${work.id}-${work.media_type || 'm'}`}
                          style={[styles.workCard, { width: cardW }]}
                          onPress={() => {
                            if (onSelectMedia) {
                              onSelectMedia(work);
                              onClose();
                            }
                          }}>
                          <View
                            style={[
                              styles.workPosterWrapper,
                              {
                                width: cardW,
                                height: cardH,
                                backgroundColor: colors.inputBg,
                                borderColor: colors.cardBorder,
                              },
                            ]}>
                            {posterUrl ? (
                              <Image
                                source={{ uri: posterUrl }}
                                style={styles.workPoster}
                                contentFit="cover"
                              />
                            ) : (
                              <View style={[styles.workPoster, styles.posterFallback]}>
                                <Ionicons name="film-outline" size={20 * textScale} color={colors.textSecondary} />
                              </View>
                            )}
                            {work.vote_average ? (
                              <View style={styles.ratingBadge}>
                                <Ionicons name="star" size={9 * textScale} color="#f59e0b" />
                                <Text style={[styles.ratingBadgeText, { fontSize: 9 * textScale }]} selectable={true}>
                                  {work.vote_average.toFixed(1)}
                                </Text>
                              </View>
                            ) : null}
                          </View>

                          <Text
                            style={[styles.workTitle, { color: colors.text, fontSize: 11 * textScale }]}
                            numberOfLines={2}
                            selectable={true}>
                            {workTitle}
                          </Text>
                          {workYear ? (
                            <Text
                              style={[styles.workYear, { color: colors.textSecondary, fontSize: 10 * textScale }]}
                              selectable={true}>
                              {workYear ? workYear : (work.media_type || '').toUpperCase()}
                            </Text>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              )}
            </>
          )}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

export function EntityModal({
  visible,
  entity,
  onClose,
  onSelectMedia,
  onFilterInDiscover,
}: EntityModalProps) {
  if (!visible || !entity) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}>
      <EntityModalContent
        key={`${entity.provider || 'tmdb'}-${entity.type}-${entity.id}`}
        entity={entity}
        onClose={onClose}
        onSelectMedia={onSelectMedia}
        onFilterInDiscover={onFilterInDiscover}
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
    maxHeight: '90%',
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
    paddingBottom: 40,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  entityTypeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  entityTypeBadgeText: {
    color: '#38bdf8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  closeBtn: {
    padding: 4,
  },
  loadingContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 50,
    gap: 12,
  },
  loadingText: {
    color: '#94a3b8',
    fontSize: 13,
  },
  profileBanner: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
    marginBottom: 16,
  },
  genreBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 16,
  },
  genreIconCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  personPortrait: {
    width: 72,
    height: 96,
    borderRadius: 10,
    backgroundColor: '#1e2433',
  },
  companyLogoWrapper: {
    width: 72,
    height: 72,
    borderRadius: 10,
    backgroundColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 6,
  },
  companyLogo: {
    width: '100%',
    height: '100%',
  },
  providerLogoWrapper: {
    width: 72,
    height: 72,
    borderRadius: 14,
    backgroundColor: '#1e2433',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 6,
    overflow: 'hidden',
  },
  providerLogo: {
    width: '100%',
    height: '100%',
    borderRadius: 10,
  },
  portraitFallback: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  profileDetails: {
    flex: 1,
    gap: 3,
  },
  entityName: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '800',
  },
  roleSub: {
    color: '#38bdf8',
    fontSize: 12,
    fontWeight: '600',
  },
  metaInfoText: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 2,
  },
  bioCard: {
    backgroundColor: '#161922',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#232838',
    marginBottom: 16,
  },
  bioTitle: {
    color: '#e2e8f0',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  bioText: {
    color: '#cbd5e1',
    lineHeight: 18,
  },
  expandBioBtn: {
    marginTop: 6,
    alignSelf: 'flex-start',
  },
  expandBioText: {
    color: '#38bdf8',
    fontSize: 11,
    fontWeight: '700',
  },
  filterActionBtn: {
    backgroundColor: '#2563eb',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 10,
    marginBottom: 20,
  },
  filterActionBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  knownWorksSection: {
    marginBottom: 10,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  sectionTitle: {
    color: '#e2e8f0',
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  countText: {
    color: '#64748b',
    fontSize: 11,
  },
  worksCarousel: {
    flexDirection: 'row',
    gap: 10,
    paddingBottom: 10,
  },
  workCard: {
    width: 90,
  },
  workPosterWrapper: {
    width: 90,
    height: 130,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#1e2433',
    position: 'relative',
    marginBottom: 6,
  },
  workPoster: {
    width: '100%',
    height: '100%',
  },
  posterFallback: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  ratingBadge: {
    position: 'absolute',
    bottom: 4,
    left: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: 'rgba(0, 0, 0, 0.8)',
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: 4,
  },
  ratingBadgeText: {
    color: '#ffffff',
    fontSize: 9,
    fontWeight: '700',
  },
  workTitle: {
    color: '#f8fafc',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  workYear: {
    color: '#64748b',
    fontSize: 10,
    marginTop: 2,
  },
  sourceLinksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 4,
  },
  bioHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  bioSwitcherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bioSourcePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  bioSourcePillText: {
    fontWeight: '700',
  },
  workFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
  },
  workFilterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  workFilterPillText: {
    fontWeight: '700',
  },
  mediaTypeCornerBadge: {
    position: 'absolute',
    top: 4,
    right: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
  },
  mediaTypeCornerText: {
    color: '#f8fafc',
    fontWeight: '700',
  },
  btnPressed: {
    opacity: 0.8,
  },
});
