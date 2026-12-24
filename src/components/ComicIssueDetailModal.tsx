import React, { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '@/context/ThemeContext';
import { useMedia } from '@/context/MediaContext';
import { EntitySelection } from '@/types/media';
import { MetronBaseIssue, MetronIssueDetail, MetronService } from '@/services/metron';
import { HardcoverService, HardcoverPlatformLink } from '@/services/hardcover';
import { RichDescriptionText } from '@/components/RichDescriptionText';
import { DatePickerModal } from '@/components/DatePickerModal';
import { MaterialTimePickerModal } from '@/components/MaterialTimePickerModal';
import { CountryOriginBadge } from '@/components/CountryOriginBadge';
import { buildCleanStorefrontLinks } from '@/utils/storefronts';
import {
  formatDateDisplay,
  formatDateInput,
  formatTimestampTime,
  hasSecondsPrecision,
  getTodayFormatted,
  updateIsoDate,
  updateIsoTime,
} from '@/utils/date';
import { getModalPaddingScale, getRatingScale } from '@/utils/sizing';

interface ComicIssueDetailModalProps {
  visible: boolean;
  issue: MetronBaseIssue | null;
  seriesTitle: string;
  isRead: boolean;
  completedAt?: string | null;
  onUpdateCompletedAt?: (newIso: string | null) => void;
  originCountry?: string | null;
  userRating: number;
  onToggleRead: () => void;
  onUpdateRating: (rating: number) => void;
  onSelectEntity: (entity: EntitySelection) => void;
  onClose: () => void;
}

const ISSUE_SCORE_LABELS: Record<number, string> = {
  1: 'Appalling',
  2: 'Horrible',
  3: 'Very Bad',
  4: 'Bad',
  5: 'Average',
  6: 'Fine',
  7: 'Good',
  8: 'Very Good',
  9: 'Great',
  10: 'Masterpiece',
};

const ROLE_ORDER = ['Writer', 'Script', 'Story', 'Penciller', 'Artist', 'Inker', 'Colorist', 'Letterer', 'Cover', 'Editor'];

function getPrimaryRoleBucket(roles: { id: number; name: string }[]): string {
  for (const preferred of ROLE_ORDER) {
    if (roles.some((r) => r.name.toLowerCase().includes(preferred.toLowerCase()))) {
      return preferred;
    }
  }
  return roles[0]?.name || 'Other';
}

export function ComicIssueDetailModal({
  visible,
  issue,
  seriesTitle,
  isRead,
  completedAt,
  onUpdateCompletedAt,
  originCountry,
  userRating,
  onToggleRead,
  onUpdateRating,
  onSelectEntity,
  onClose,
}: ComicIssueDetailModalProps) {
  if (!visible || !issue) return null;

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="slide"
      onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <ComicIssueDetailContent
          key={issue.id}
          issue={issue}
          seriesTitle={seriesTitle}
          isRead={isRead}
          completedAt={completedAt}
          onUpdateCompletedAt={onUpdateCompletedAt}
          originCountry={originCountry}
          userRating={userRating}
          onToggleRead={onToggleRead}
          onUpdateRating={onUpdateRating}
          onSelectEntity={onSelectEntity}
          onClose={onClose}
        />
      </View>
    </Modal>
  );
}

function ComicIssueDetailContent({
  issue,
  seriesTitle,
  isRead,
  completedAt,
  onUpdateCompletedAt,
  originCountry,
  userRating,
  onToggleRead,
  onUpdateRating,
  onSelectEntity,
  onClose,
}: Omit<ComicIssueDetailModalProps, 'visible' | 'issue'> & { issue: MetronBaseIssue }) {
  const { colors } = useAppTheme();
  const {
    metronApiToken,
    hardcoverApiToken,
    showSeasonEpisodeImages,
    dateFormat,
    timeFormat,
    sizingConfig,
    selectedRegion,
    streamingRegionStrategy,
    customStreamingRegion,
    readingPlatformsStrategy,
    myReadingPlatforms,
    triggerHaptic,
  } = useMedia();

  const modalPaddingScale = getModalPaddingScale(sizingConfig?.modalPaddingSize);
  const ratingScale = getRatingScale(sizingConfig?.ratingSize);
  const textScaleMultiplier =
    sizingConfig.textSize === 'small'
      ? 0.88
      : sizingConfig.textSize === 'large'
      ? 1.14
      : sizingConfig.textSize === 'xlarge'
      ? 1.28
      : 1.0;

  const [detail, setDetail] = useState<MetronIssueDetail | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(metronApiToken));
  const [showRatingPicker, setShowRatingPicker] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [hardcoverLinks, setHardcoverLinks] = useState<{
    hardcoverUrl?: string;
    links: HardcoverPlatformLink[];
  } | null>(null);

  useEffect(() => {
    if (!metronApiToken) return;
    const controller = new AbortController();
    let mounted = true;

    MetronService.getIssueDetails(issue.id, metronApiToken, controller.signal)
      .then((res) => {
        if (!mounted || !res) return;
        setDetail(res);
        if (hardcoverApiToken && (res.isbn || res.collectionTitle)) {
          void HardcoverService.findCrossProviderPurchaseLinks(
            res.collectionTitle || `${seriesTitle} #${issue.number}`,
            hardcoverApiToken,
            { isbn: res.isbn, signal: controller.signal }
          )
            .then((hcRes) => {
              if (mounted && hcRes) setHardcoverLinks(hcRes);
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        // Non-fatal fallback to summary issue data
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });

    return () => {
      mounted = false;
      controller.abort();
    };
  }, [issue.id, issue.number, seriesTitle, metronApiToken, hardcoverApiToken]);

  const coverUrl = detail?.image || issue.image || null;
  const storeDate = detail?.storeDate || issue.store_date || null;
  const coverDate = detail?.coverDate || issue.cover_date || null;
  const effectiveDate = detail?.effectiveReleaseDate || storeDate || coverDate || null;
  const storyTitles = detail?.storyTitles && detail.storyTitles.length > 0 ? detail.storyTitles : [];

  const groupedCredits = useMemo(() => {
    const groups = new Map<string, { id: number; name: string; rolesLabel: string }[]>();
    for (const c of detail?.credits || []) {
      const roles = c.role || [];
      const bucket = getPrimaryRoleBucket(roles);
      const rolesLabel = roles.map((r) => r.name).filter(Boolean).join(', ') || 'Creator';
      const arr = groups.get(bucket) || [];
      if (!arr.some((x) => x.id === c.id)) {
        arr.push({ id: c.id, name: c.creator, rolesLabel });
      }
      groups.set(bucket, arr);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => {
      const ia = ROLE_ORDER.indexOf(a);
      const ib = ROLE_ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [detail?.credits]);

  const issueHeaderTitle =
    detail?.collectionTitle ||
    (storyTitles.length > 0 ? storyTitles[0] : `Issue #${issue.number || '?'}`);

  const metronUrl = detail?.resourceUrl || `https://metron.cloud/issue/${issue.id}/`;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Top Header (matching EpisodeDetailModal) */}
      <View style={[styles.header, { borderBottomColor: colors.cardBorder, backgroundColor: colors.headerBg }]}>
        <View style={styles.headerLeft}>
          <Text style={[styles.headerSub, { color: colors.primary }]} numberOfLines={1}>
            {seriesTitle.toUpperCase()} • ISSUE #{issue.number || '?'}
          </Text>
          <Text style={[styles.headerTitle, { color: colors.text }]} numberOfLines={2}>
            {issueHeaderTitle}
          </Text>
        </View>
        <Pressable
          style={[styles.closeBtn, { backgroundColor: colors.cardSelected }]}
          onPress={onClose}
          hitSlop={12}>
          <Ionicons name="close" size={20} color={colors.textSecondary} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { padding: Math.round(20 * modalPaddingScale) },
        ]}
        showsVerticalScrollIndicator={false}>
        {/* Cover Preview */}
        {showSeasonEpisodeImages && coverUrl ? (
          <View style={[styles.coverWrapper, { borderColor: colors.cardBorder, backgroundColor: colors.card }]}>
            <Image
              source={{ uri: coverUrl }}
              style={styles.coverImage}
              contentFit="cover"
              transition={200}
            />
          </View>
        ) : null}

        {/* Action Row: Read Status, Compact Rating Toggle & Quick Badges */}
        <View style={styles.actionRow}>
          <View style={styles.primaryActionsWrap}>
            <Pressable
              style={[
                styles.watchButton,
                isRead
                  ? { backgroundColor: colors.success, borderColor: colors.success }
                  : { backgroundColor: colors.card, borderColor: colors.cardBorder },
              ]}
              onPress={() => {
                triggerHaptic('selection');
                onToggleRead();
              }}>
              <Ionicons
                name={isRead ? 'checkmark-circle' : 'ellipse-outline'}
                size={20}
                color={isRead ? '#ffffff' : colors.textSecondary}
              />
              <Text style={[styles.watchButtonText, { color: isRead ? '#ffffff' : colors.text }]}>
                {isRead ? 'Read' : 'Mark as Read'}
              </Text>
            </Pressable>

            <Pressable
              style={[
                styles.ratingToggleBtn,
                userRating > 0
                  ? {
                      backgroundColor: 'rgba(251, 191, 36, 0.16)',
                      borderColor: 'rgba(251, 191, 36, 0.45)',
                    }
                  : {
                      backgroundColor: colors.card,
                      borderColor: colors.cardBorder,
                    },
              ]}
              onPress={() => {
                triggerHaptic('selection');
                setShowRatingPicker((prev) => !prev);
              }}>
              <Ionicons
                name={userRating > 0 ? 'star' : 'star-outline'}
                size={Math.round(15 * ratingScale)}
                color={userRating > 0 ? '#fbbf24' : colors.textSecondary}
              />
              <Text
                style={[
                  styles.ratingToggleText,
                  { color: userRating > 0 ? '#fbbf24' : colors.text, fontSize: Math.round(13 * ratingScale) },
                ]}>
                {userRating > 0 ? `${userRating}/10` : 'Rate'}
              </Text>
            </Pressable>
          </View>

          <View style={styles.badgesRow}>
            {detail?.page ? (
              <View style={[styles.infoBadge, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <Ionicons name="document-text-outline" size={13} color={colors.textSecondary} />
                <Text style={[styles.infoBadgeText, { color: colors.textSecondary }]}>{detail.page}p</Text>
              </View>
            ) : null}

            {detail?.price ? (
              <View style={[styles.infoBadge, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <Text style={[styles.infoBadgeText, { color: colors.textSecondary }]}>{detail.price}</Text>
              </View>
            ) : null}

            {detail?.rating?.name ? (
              <View style={[styles.infoBadge, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <Ionicons name="shield-checkmark-outline" size={13} color={colors.textSecondary} />
                <Text style={[styles.infoBadgeText, { color: colors.textSecondary }]}>{detail.rating.name}</Text>
              </View>
            ) : null}

            {effectiveDate ? (
              <View style={[styles.infoBadge, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <Ionicons name="calendar-outline" size={13} color={colors.textSecondary} />
                <Text style={[styles.infoBadgeText, { color: colors.textSecondary }]}>
                  {formatDateDisplay(effectiveDate, dateFormat)}
                </Text>
              </View>
            ) : null}

            {coverDate && storeDate && coverDate !== storeDate ? (
              <View style={[styles.infoBadge, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <Text style={[styles.infoBadgeText, { color: colors.textMuted }]}>
                  Cover: {formatDateDisplay(coverDate, dateFormat)}
                </Text>
              </View>
            ) : null}

            {originCountry ? (
              <CountryOriginBadge countryCode={originCountry} size="medium" style={styles.countryBadge} />
            ) : null}
          </View>
        </View>

        {/* Inline Compact 1-10 Rating Strip (expanded on tap) */}
        {showRatingPicker && (
          <View style={[styles.ratingPickerCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={styles.ratingPickerHeader}>
              <Text style={[styles.ratingPickerLabel, { color: colors.text }]} numberOfLines={1}>
                {userRating > 0
                  ? `Your Rating: ${userRating}/10 - ${ISSUE_SCORE_LABELS[userRating] || ''}`
                  : 'Rate Issue (1-10)'}
              </Text>
              {userRating > 0 ? (
                <Pressable
                  style={styles.ratingClearBtn}
                  hitSlop={8}
                  onPress={() => {
                    triggerHaptic('selection');
                    onUpdateRating(0);
                    setShowRatingPicker(false);
                  }}>
                  <Text style={[styles.ratingClearText, { color: colors.danger }]}>Clear</Text>
                </Pressable>
              ) : null}
            </View>

            <View style={styles.ratingScaleRow}>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((scoreValue) => {
                const isSelected = userRating === scoreValue;
                return (
                  <Pressable
                    key={`iss-score-${scoreValue}`}
                    style={[
                      styles.ratingScorePill,
                      isSelected
                        ? { backgroundColor: '#fbbf24', borderColor: '#fbbf24' }
                        : { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      onUpdateRating(scoreValue);
                      setShowRatingPicker(false);
                    }}>
                    <Text
                      style={[
                        styles.ratingScorePillText,
                        { color: isSelected ? '#0f172a' : colors.textSecondary },
                      ]}>
                      {scoreValue}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        {/* Completion Timestamp Card (matching EpisodeDetailModal) */}
        {isRead && (
          <View style={[styles.completionCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={styles.completionHeaderRow}>
              <View style={styles.completionTitleRow}>
                <Ionicons name="time" size={14} color={colors.primary} />
                <Text style={[styles.completionCardTitle, { color: colors.textSecondary }]}>
                  COMPLETION TIMESTAMP
                </Text>
              </View>
              {completedAt ? (
                <Pressable
                  style={styles.clearTimestampBtn}
                  hitSlop={8}
                  onPress={() => {
                    triggerHaptic('warning');
                    onUpdateCompletedAt?.(null);
                  }}>
                  <Ionicons name="trash-outline" size={15} color={colors.danger} />
                </Pressable>
              ) : null}
            </View>

            {completedAt ? (
              <View style={styles.timestampValuesRow}>
                <Pressable
                  style={[styles.timestampChip, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setShowDatePicker(true);
                  }}>
                  <Text style={[styles.timestampChipText, { color: colors.text }]}>
                    {formatDateDisplay(completedAt, dateFormat)}
                  </Text>
                </Pressable>

                <Pressable
                  style={[styles.timestampChip, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setShowTimePicker(true);
                  }}>
                  <Text style={[styles.timestampChipText, { color: colors.text }]}>
                    {formatTimestampTime(completedAt, timeFormat)}
                  </Text>
                </Pressable>

                <Pressable
                  style={[styles.nowBtn, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                  onPress={() => {
                    triggerHaptic('selection');
                    onUpdateCompletedAt?.(new Date().toISOString());
                  }}>
                  <Text style={[styles.nowBtnText, { color: colors.primary }]}>Now</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.unrecordedRow}>
                <Text style={[styles.unrecordedText, { color: colors.textMuted }]}>
                  Date & time not recorded yet
                </Text>
                <Pressable
                  style={[styles.setNowBtn, { backgroundColor: colors.primary }]}
                  onPress={() => {
                    triggerHaptic('selection');
                    onUpdateCompletedAt?.(new Date().toISOString());
                  }}>
                  <Ionicons name="time" size={14} color="#ffffff" style={{ marginRight: 5 }} />
                  <Text style={styles.setNowBtnText}>Set to Now</Text>
                </Pressable>
              </View>
            )}
          </View>
        )}

        {/* Synopsis & Stories */}
        {(storyTitles.length > 0 || detail?.desc) ? (
          <View style={[styles.sectionCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>SYNOPSIS</Text>
            {storyTitles.length > 0 ? (
              <View style={{ marginBottom: detail?.desc ? 10 : 0, gap: 4 }}>
                {storyTitles.map((st, idx) => (
                  <Text
                    key={`st-${idx}`}
                    style={[styles.storyText, { color: colors.text, fontSize: Math.round(13.5 * textScaleMultiplier) }]}
                    selectable={true}>
                    • {st}
                  </Text>
                ))}
              </View>
            ) : null}
            {detail?.desc ? (
              <RichDescriptionText
                text={detail.desc}
                expanded={true}
                style={[styles.overviewText, { color: colors.text, fontSize: Math.round(14 * textScaleMultiplier) }]}
                linkColor={colors.primary}
              />
            ) : null}
          </View>
        ) : null}

        {isLoading && (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
              Loading creators, characters & story arcs...
            </Text>
          </View>
        )}

        {/* Creators & Credits Box (Clickable Chips grouped by role) */}
        {!isLoading && groupedCredits.length > 0 && (
          <View style={[styles.sectionCard, { backgroundColor: colors.card, borderColor: colors.cardBorder, gap: 10 }]}>
            <Text style={[styles.sectionHeading, { color: colors.textSecondary, marginBottom: 2 }]}>
              CREATORS & CREDITS
            </Text>
            {groupedCredits.map(([roleBucket, members]) => (
              <View key={roleBucket} style={styles.creditGroupRow}>
                <Text style={[styles.creditRoleLabel, { color: colors.textSecondary }]}>{roleBucket}:</Text>
                <View style={styles.crewWrap}>
                  {members.map((m) => (
                    <Pressable
                      key={`icr-${roleBucket}-${m.id}`}
                      style={[styles.entityChip, { backgroundColor: colors.cardSelected, borderColor: colors.cardBorder }]}
                      onPress={() => {
                        triggerHaptic('selection');
                        onSelectEntity({
                          provider: 'metron',
                          mediaType: 'comic',
                          type: 'person',
                          id: m.id,
                          name: m.name,
                          role: m.rolesLabel,
                        });
                      }}>
                      <Ionicons name="brush-outline" size={12} color={colors.primary} />
                      <Text style={[styles.entityChipText, { color: colors.text }]}>{m.name}</Text>
                      <Ionicons name="chevron-forward" size={11} color={colors.primary} />
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
          </View>
        )}

        {/* Characters Carousel (matching Episode Guest Stars Carousel) */}
        {!isLoading && detail?.characters && detail.characters.length > 0 && (
          <View style={[styles.sectionCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionHeading, { color: colors.textSecondary, marginBottom: 0 }]}>
                CHARACTERS ({detail.characters.length})
              </Text>
              <Text style={[styles.hintSmall, { color: colors.textMuted }]}>Tap to view bio</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.castScroll}>
              {detail.characters.map((ch) => (
                <Pressable
                  key={`char-${ch.id}`}
                  style={[styles.actorCard, { backgroundColor: colors.cardSelected, borderColor: colors.cardBorder }]}
                  onPress={() => {
                    triggerHaptic('selection');
                    onSelectEntity({
                      provider: 'metron',
                      mediaType: 'comic',
                      type: 'character',
                      id: ch.id,
                      name: ch.name,
                      role: 'Character',
                    });
                  }}>
                  <View style={[styles.actorPhotoPlaceholder, { backgroundColor: colors.inputBg }]}>
                    <Ionicons name="person-circle-outline" size={30} color={colors.primary} />
                  </View>
                  <Text style={[styles.actorName, { color: colors.text }]} numberOfLines={2} selectable={true}>
                    {ch.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Story Arcs, Teams, Universes, Identifiers & Source Links */}
        {!isLoading &&
          ((detail?.arcs && detail.arcs.length > 0) ||
            (detail?.teams && detail.teams.length > 0) ||
            (detail?.universes && detail.universes.length > 0) ||
            detail?.isbn ||
            detail?.upc ||
            detail?.sku ||
            hardcoverLinks ||
            metronUrl) && (
            <View style={[styles.sectionCard, { backgroundColor: colors.card, borderColor: colors.cardBorder, gap: 12 }]}>
              <Text style={[styles.sectionHeading, { color: colors.textSecondary, marginBottom: 0 }]}>
                ARCS, TEAMS & DETAILS
              </Text>

              {detail?.arcs && detail.arcs.length > 0 ? (
                <View style={{ gap: 6 }}>
                  <Text style={[styles.subLabel, { color: colors.textMuted }]}>STORY ARCS</Text>
                  <View style={styles.crewWrap}>
                    {detail.arcs.map((arc) => (
                      <Pressable
                        key={`arc-${arc.id}`}
                        style={[styles.entityChip, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                        onPress={() => {
                          triggerHaptic('selection');
                          onSelectEntity({
                            provider: 'metron',
                            mediaType: 'comic',
                            type: 'arc',
                            id: arc.id,
                            name: arc.name,
                          });
                        }}>
                        <Ionicons name="git-branch-outline" size={12} color={colors.primary} />
                        <Text style={[styles.entityChipText, { color: colors.primary }]}>{arc.name}</Text>
                        <Ionicons name="chevron-forward" size={11} color={colors.primary} />
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              {detail?.teams && detail.teams.length > 0 ? (
                <View style={{ gap: 6 }}>
                  <Text style={[styles.subLabel, { color: colors.textMuted }]}>TEAMS</Text>
                  <View style={styles.crewWrap}>
                    {detail.teams.map((t) => (
                      <View
                        key={`team-${t.id}`}
                        style={[styles.entityChip, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                        <Text style={[styles.entityChipText, { color: colors.textSecondary }]} selectable={true}>
                          {t.name}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {detail?.universes && detail.universes.length > 0 ? (
                <View style={{ gap: 6 }}>
                  <Text style={[styles.subLabel, { color: colors.textMuted }]}>UNIVERSES</Text>
                  <View style={styles.crewWrap}>
                    {detail.universes.map((u) => (
                      <View
                        key={`univ-${u.id}`}
                        style={[styles.entityChip, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                        <Text style={[styles.entityChipText, { color: colors.textSecondary }]} selectable={true}>
                          {u.name}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {(detail?.isbn || detail?.upc || detail?.sku) ? (
                <View style={{ gap: 4 }}>
                  <Text style={[styles.subLabel, { color: colors.textMuted }]}>IDENTIFIERS</Text>
                  {detail.isbn ? (
                    <Text style={[styles.identifierText, { color: colors.textSecondary }]} selectable={true}>
                      ISBN: {detail.isbn}
                    </Text>
                  ) : null}
                  {detail.upc ? (
                    <Text style={[styles.identifierText, { color: colors.textSecondary }]} selectable={true}>
                      UPC: {detail.upc}
                    </Text>
                  ) : null}
                  {detail.sku ? (
                    <Text style={[styles.identifierText, { color: colors.textSecondary }]} selectable={true}>
                      SKU: {detail.sku}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              <View style={styles.crewWrap}>
                <Pressable
                  style={[styles.entityChip, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
                  onPress={() => {
                    triggerHaptic('selection');
                    void Linking.openURL(metronUrl);
                  }}>
                  <Ionicons name="open-outline" size={13} color={colors.primary} />
                  <Text style={[styles.entityChipText, { color: colors.primary }]}>View on Metron</Text>
                </Pressable>

                {buildCleanStorefrontLinks({
                  rawMappings: hardcoverLinks?.links || [],
                  title: seriesTitle,
                  mediaType: 'comic',
                  isbnOrAsin: detail?.isbn || detail?.upc || undefined,
                  activeRegion:
                    streamingRegionStrategy === 'custom'
                      ? customStreamingRegion || 'US'
                      : selectedRegion || 'US',
                  worldwide: streamingRegionStrategy === 'worldwide',
                  displayStrategy: readingPlatformsStrategy,
                  selectedPlatforms: myReadingPlatforms,
                  defaultEditionCountry: originCountry,
                }).map((hl) => (
                  <Pressable
                    key={`hc-${hl.id}`}
                    style={[styles.entityChip, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}
                    onPress={() => {
                      triggerHaptic('selection');
                      void Linking.openURL(hl.url);
                    }}>
                    <Ionicons name={hl.icon} size={13} color={colors.primary} />
                    <Text style={[styles.entityChipText, { color: colors.text }]}>{hl.platformName}</Text>
                    {hl.countryCode ? (
                      <CountryOriginBadge countryCode={hl.countryCode} size="small" />
                    ) : null}
                  </Pressable>
                ))}
              </View>
            </View>
          )}
      </ScrollView>

      <DatePickerModal
        visible={showDatePicker}
        title="Issue Completion Date"
        initialDate={
          completedAt
            ? formatDateInput(completedAt, dateFormat)
            : getTodayFormatted(dateFormat)
        }
        dateFormat={dateFormat}
        onClose={() => setShowDatePicker(false)}
        onSelectDate={(newDate) => {
          const nextIso = updateIsoDate(completedAt, newDate, dateFormat);
          onUpdateCompletedAt?.(nextIso);
          setShowDatePicker(false);
        }}
        onClearDate={() => {
          onUpdateCompletedAt?.(null);
          setShowDatePicker(false);
        }}
      />

      <MaterialTimePickerModal
        visible={showTimePicker}
        initialHour={completedAt ? new Date(completedAt).getHours() : new Date().getHours()}
        initialMinute={completedAt ? new Date(completedAt).getMinutes() : new Date().getMinutes()}
        initialSecond={
          completedAt && hasSecondsPrecision(completedAt)
            ? new Date(completedAt).getSeconds()
            : null
        }
        allowOmitSeconds={true}
        timeFormat={timeFormat}
        onClose={() => setShowTimePicker(false)}
        onConfirm={(hour, minute, second = null) => {
          const nextIso = updateIsoTime(completedAt, hour, minute, second);
          onUpdateCompletedAt?.(nextIso);
          setShowTimePicker(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'flex-end',
  },
  container: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    height: '88%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flex: 1,
    marginRight: 12,
  },
  headerSub: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
    gap: 16,
  },
  coverWrapper: {
    width: 170,
    aspectRatio: 2 / 3,
    alignSelf: 'center',
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
  },
  coverImage: {
    width: '100%',
    height: '100%',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
  },
  primaryActionsWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  watchButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  watchButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
  ratingToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  ratingToggleText: {
    fontSize: 13,
    fontWeight: '700',
  },
  badgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  infoBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  infoBadgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  countryBadge: {
    alignSelf: 'center',
    borderRadius: 10,
  },
  ratingPickerCard: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
  },
  ratingPickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  ratingPickerLabel: {
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  ratingClearBtn: {
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  ratingClearText: {
    fontSize: 11,
    fontWeight: '700',
  },
  ratingScaleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  ratingScorePill: {
    flex: 1,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ratingScorePillText: {
    fontSize: 12,
    fontWeight: '800',
  },
  completionCard: {
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  completionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  completionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  completionCardTitle: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  clearTimestampBtn: {
    padding: 4,
  },
  timestampValuesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  timestampChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  timestampChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  nowBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  nowBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  unrecordedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  unrecordedText: {
    fontSize: 12,
    fontStyle: 'italic',
  },
  setNowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  setNowBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  sectionCard: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
  },
  sectionHeading: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 10,
  },
  storyText: {
    fontWeight: '600',
    lineHeight: 20,
  },
  overviewText: {
    lineHeight: 22,
  },
  loadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  loadingText: {
    fontSize: 13,
  },
  creditGroupRow: {
    gap: 6,
  },
  creditRoleLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  crewWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  entityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  entityChipText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  hintSmall: {
    fontSize: 11,
  },
  castScroll: {
    gap: 10,
    paddingRight: 8,
  },
  actorCard: {
    width: 96,
    borderRadius: 12,
    padding: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  actorPhotoPlaceholder: {
    width: 72,
    height: 72,
    borderRadius: 36,
    marginBottom: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actorName: {
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
    width: '100%',
    lineHeight: 14,
  },
  subLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  identifierText: {
    fontSize: 12,
    fontWeight: '500',
  },
});
