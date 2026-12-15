import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '@/context/ThemeContext';
import { useMedia } from '@/context/MediaContext';
import { MediaType } from '@/types/media';
import { HardcoverEditionInfo } from '@/services/hardcover';
import { MetronBaseIssue } from '@/services/metron';
import { formatDateDisplay } from '@/utils/date';
import { formatAudioDuration } from '@/utils/mediaHelpers';
import { getTextScale, getHeaderScale } from '@/utils/sizing';

// ============================================================================
// 1. Metadata Block for Books, Audiobooks, Comics, and Manga
// ============================================================================

interface NonVideoMetadataBlockProps {
  mediaType: MediaType;
  isLoading: boolean;
  authors: string[];
  narrators: string[];
  publisher?: string;
  imprint?: string;
  seriesName?: string;
  seriesPosition?: number | null;
  seriesBooksCount?: number | null;
  editionFormat?: string;
  isbn?: string;
  comicCategory?: 'single_issue' | 'collected' | 'one_shot';
  comicSeriesStatus?: string;
  mangaType?: string;
  mangaStatus?: string;
  genres: string[];
  externalUrl?: string;
}

export function NonVideoMetadataBlock({
  mediaType,
  isLoading,
  authors,
  narrators,
  publisher,
  imprint,
  seriesName,
  seriesPosition,
  seriesBooksCount,
  editionFormat,
  isbn,
  comicCategory,
  comicSeriesStatus,
  mangaType,
  mangaStatus,
  genres,
  externalUrl,
}: NonVideoMetadataBlockProps) {
  const { colors } = useAppTheme();
  const { sizingConfig, triggerHaptic } = useMedia();
  const textScale = getTextScale(sizingConfig?.textSize);
  const headerScale = getHeaderScale(sizingConfig?.headerSize);

  const sourceLabel =
    mediaType === 'book' || mediaType === 'audiobook'
      ? 'View on Hardcover'
      : mediaType === 'comic'
      ? 'View on Metron'
      : 'View on MangaUpdates';

  const seriesBadge = seriesName
    ? seriesPosition
      ? seriesBooksCount
        ? `${seriesName} • Book ${seriesPosition} of ${seriesBooksCount}`
        : `${seriesName} • #${seriesPosition}`
      : seriesName
    : null;

  const comicCategoryLabel =
    comicCategory === 'collected'
      ? 'Collected Edition'
      : comicCategory === 'one_shot'
      ? 'One-Shot'
      : comicCategory === 'single_issue'
      ? 'Single Issues'
      : null;

  const hasAnyMeta =
    isLoading ||
    authors.length > 0 ||
    narrators.length > 0 ||
    Boolean(publisher) ||
    Boolean(seriesBadge) ||
    Boolean(editionFormat) ||
    Boolean(comicSeriesStatus) ||
    Boolean(mangaStatus) ||
    genres.length > 0 ||
    Boolean(externalUrl);

  if (!hasAnyMeta) return null;

  return (
    <View style={[styles.metaContainer, { borderBottomColor: colors.divider }]}>
      {isLoading && (
        <View style={[styles.loadingBanner, { backgroundColor: colors.primaryBg }]}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.loadingBannerText, { color: colors.primary, fontSize: 11.5 * textScale }]}>
            Loading details...
          </Text>
        </View>
      )}

      {/* Pill Badges Row (Series / Format / Status) */}
      {(seriesBadge || editionFormat || comicCategoryLabel || comicSeriesStatus || mangaType || mangaStatus) && (
        <View style={styles.metaBadgesWrap}>
          {seriesBadge && (
            <View style={[styles.metaBadgePill, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}>
              <Ionicons name="layers-outline" size={12 * textScale} color={colors.primary} />
              <Text style={[styles.metaBadgeText, { color: colors.primary, fontSize: 11 * textScale }]}>
                {seriesBadge}
              </Text>
            </View>
          )}
          {editionFormat && (
            <View style={[styles.metaBadgePill, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <Text style={[styles.metaBadgeText, { color: colors.text, fontSize: 11 * textScale }]}>
                {editionFormat}
              </Text>
            </View>
          )}
          {comicCategoryLabel && (
            <View style={[styles.metaBadgePill, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <Text style={[styles.metaBadgeText, { color: colors.text, fontSize: 11 * textScale }]}>
                {comicCategoryLabel}
              </Text>
            </View>
          )}
          {comicSeriesStatus && (
            <View style={[styles.metaBadgePill, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <Text style={[styles.metaBadgeText, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                {comicSeriesStatus}
              </Text>
            </View>
          )}
          {mangaType && (
            <View style={[styles.metaBadgePill, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}>
              <Text style={[styles.metaBadgeText, { color: colors.primary, fontSize: 11 * textScale }]}>
                {mangaType}
              </Text>
            </View>
          )}
          {mangaStatus && (
            <View style={[styles.metaBadgePill, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <Text style={[styles.metaBadgeText, { color: colors.text, fontSize: 11 * textScale }]}>
                {mangaStatus}
              </Text>
            </View>
          )}
        </View>
      )}

      {/* Key/Value Metadata Rows */}
      {authors.length > 0 && (
        <View style={styles.metaDetailRow}>
          <Text style={[styles.metaDetailLabel, { color: colors.textSecondary, fontSize: 11.5 * textScale }]}>
            {mediaType === 'manga' ? 'Creator(s):' : 'Author(s):'}
          </Text>
          <Text style={[styles.metaDetailValue, { color: colors.text, fontSize: 12 * textScale }]} selectable>
            {authors.join(', ')}
          </Text>
        </View>
      )}

      {narrators.length > 0 && (
        <View style={styles.metaDetailRow}>
          <Text style={[styles.metaDetailLabel, { color: colors.textSecondary, fontSize: 11.5 * textScale }]}>
            Narrator(s):
          </Text>
          <Text style={[styles.metaDetailValue, { color: colors.text, fontSize: 12 * textScale }]} selectable>
            {narrators.join(', ')}
          </Text>
        </View>
      )}

      {publisher && (
        <View style={styles.metaDetailRow}>
          <Text style={[styles.metaDetailLabel, { color: colors.textSecondary, fontSize: 11.5 * textScale }]}>
            Publisher:
          </Text>
          <Text style={[styles.metaDetailValue, { color: colors.text, fontSize: 12 * textScale }]} selectable>
            {imprint ? `${publisher} (${imprint})` : publisher}
          </Text>
        </View>
      )}

      {isbn && (
        <View style={styles.metaDetailRow}>
          <Text style={[styles.metaDetailLabel, { color: colors.textSecondary, fontSize: 11.5 * textScale }]}>
            ISBN:
          </Text>
          <Text style={[styles.metaDetailValue, { color: colors.textSecondary, fontSize: 11.5 * textScale }]} selectable>
            {isbn}
          </Text>
        </View>
      )}

      {/* Genre Pills */}
      {genres.length > 0 && (
        <View style={styles.genresWrap}>
          {genres.slice(0, 10).map((g, idx) => (
            <View
              key={`${g}-${idx}`}
              style={[styles.genreChip, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <Text style={[styles.genreChipText, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                {g}
              </Text>
            </View>
          ))}
        </View>
      )}

      {/* Source Link */}
      {externalUrl && (
        <Pressable
          style={({ pressed }) => [styles.sourceLinkBtn, { opacity: pressed ? 0.7 : 1 }]}
          onPress={() => {
            triggerHaptic('selection');
            void Linking.openURL(externalUrl);
          }}>
          <Ionicons name="open-outline" size={13 * headerScale} color={colors.primary} />
          <Text style={[styles.sourceLinkText, { color: colors.primary, fontSize: 12 * textScale }]}>
            {sourceLabel}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

// ============================================================================
// 2. Book Page & Edition Tracker
// ============================================================================

interface BookProgressSectionProps {
  pagesRead: number;
  totalPages: number | null;
  editions: HardcoverEditionInfo[];
  selectedEditionId: number | null;
  onSelectEdition: (ed: HardcoverEditionInfo) => void;
  onChangePagesRead: (pages: number) => void;
  onMarkFinished: () => void;
}

export function BookProgressSection({
  pagesRead,
  totalPages,
  editions,
  selectedEditionId,
  onSelectEdition,
  onChangePagesRead,
  onMarkFinished,
}: BookProgressSectionProps) {
  const { colors } = useAppTheme();
  const { sizingConfig, triggerHaptic } = useMedia();
  const textScale = getTextScale(sizingConfig?.textSize);

  const printEditions = editions.filter((ed) => {
    const fmt = `${ed.editionFormat || ''} ${ed.readingFormat || ''}`.toLowerCase();
    return !fmt.includes('audio') && Boolean(ed.pages && ed.pages > 0);
  });

  const progressRatio =
    totalPages && totalPages > 0 ? Math.max(0, Math.min(1, pagesRead / totalPages)) : 0;
  const pct = totalPages && totalPages > 0 ? Math.round(progressRatio * 100) : null;

  return (
    <View style={[styles.progressCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
      <View style={styles.progressHeaderRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Pages Read</Text>
          <Text style={[styles.progressSub, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
            {totalPages
              ? `${pagesRead} of ${totalPages} pages (${pct}%)`
              : `${pagesRead} pages read`}
          </Text>
        </View>
        {totalPages ? (
          <View style={[styles.fractionBadge, { backgroundColor: colors.primaryBg }]}>
            <Text style={[styles.fractionBadgeText, { color: colors.primary }]}>
              {pagesRead} / {totalPages}
            </Text>
          </View>
        ) : null}
      </View>

      {totalPages && totalPages > 0 ? (
        <View style={[styles.progressBarBg, { backgroundColor: colors.cardBorder }]}>
          <View
            style={[
              styles.progressBarFill,
              { width: `${Math.round(progressRatio * 100)}%`, backgroundColor: colors.primary },
            ]}
          />
        </View>
      ) : null}

      {/* Direct Number Input + Steppers */}
      <View style={styles.stepperInputRow}>
        <Pressable
          style={[styles.stepBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
          onPress={() => {
            triggerHaptic('selection');
            onChangePagesRead(Math.max(0, pagesRead - 10));
          }}>
          <Text style={[styles.stepBtnText, { color: colors.textSecondary }]}>-10</Text>
        </Pressable>
        <Pressable
          style={[styles.stepBtn, { backgroundColor: colors.primary }]}
          onPress={() => {
            triggerHaptic('selection');
            onChangePagesRead(Math.max(0, pagesRead - 1));
          }}>
          <Ionicons name="remove" size={16} color="#ffffff" />
        </Pressable>

        <TextInput
          style={[
            styles.numberInput,
            { backgroundColor: colors.card, borderColor: colors.cardBorder, color: colors.text },
          ]}
          value={pagesRead > 0 ? String(pagesRead) : ''}
          placeholder="0"
          placeholderTextColor={colors.textMuted}
          keyboardType="number-pad"
          onChangeText={(txt) => {
            const digits = txt.replace(/[^0-9]/g, '');
            const parsed = digits ? Number.parseInt(digits, 10) : 0;
            onChangePagesRead(Number.isFinite(parsed) ? parsed : 0);
          }}
        />

        <Pressable
          style={[styles.stepBtn, { backgroundColor: colors.primary }]}
          onPress={() => {
            triggerHaptic('selection');
            onChangePagesRead(pagesRead + 1);
          }}>
          <Ionicons name="add" size={16} color="#ffffff" />
        </Pressable>
        <Pressable
          style={[styles.stepBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
          onPress={() => {
            triggerHaptic('selection');
            onChangePagesRead(pagesRead + 10);
          }}>
          <Text style={[styles.stepBtnText, { color: colors.textSecondary }]}>+10</Text>
        </Pressable>
      </View>

      {totalPages && totalPages > 0 ? (
        <View style={styles.quickActionsRow}>
          <Pressable
            style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
            onPress={() => {
              triggerHaptic('selection');
              onMarkFinished();
            }}>
            <Ionicons name="checkmark-done" size={13} color={colors.primary} />
            <Text style={[styles.quickPillText, { color: colors.primary }]}>
              Mark Finished ({totalPages} pgs)
            </Text>
          </Pressable>
          {pagesRead > 0 && (
            <Pressable
              style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
              onPress={() => {
                triggerHaptic('selection');
                onChangePagesRead(0);
              }}>
              <Text style={[styles.quickPillText, { color: colors.textMuted }]}>Reset</Text>
            </Pressable>
          )}
        </View>
      ) : null}

      {/* Hardcover Edition Picker */}
      {printEditions.length > 0 && (
        <View style={[styles.editionsBlock, { borderTopColor: colors.divider }]}>
          <Text style={[styles.editionsLabel, { color: colors.textSecondary }]}>EDITIONS</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.editionsScroll}>
            {printEditions.slice(0, 12).map((ed) => {
              const active = selectedEditionId === ed.id;
              const fmtLabel = ed.editionFormat || ed.readingFormat || 'Edition';
              return (
                <Pressable
                  key={ed.id}
                  style={[
                    styles.editionChip,
                    { backgroundColor: colors.card, borderColor: colors.cardBorder },
                    active && { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    onSelectEdition(ed);
                  }}>
                  <Text
                    style={[
                      styles.editionChipTitle,
                      { color: active ? colors.primary : colors.text, fontSize: 11.5 * textScale },
                    ]}>
                    {fmtLabel} • {ed.pages} pgs
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

// ============================================================================
// 3. Audiobook Duration & Edition Tracker
// ============================================================================

interface AudiobookProgressSectionProps {
  listenedSeconds: number;
  totalAudioSeconds: number | null;
  editions: HardcoverEditionInfo[];
  selectedEditionId: number | null;
  onSelectEdition: (ed: HardcoverEditionInfo) => void;
  onChangeSeconds: (seconds: number) => void;
  onOpenTimePicker: () => void;
  onMarkFinished: () => void;
}

export function AudiobookProgressSection({
  listenedSeconds,
  totalAudioSeconds,
  editions,
  selectedEditionId,
  onSelectEdition,
  onChangeSeconds,
  onOpenTimePicker,
  onMarkFinished,
}: AudiobookProgressSectionProps) {
  const { colors } = useAppTheme();
  const { sizingConfig, triggerHaptic } = useMedia();
  const textScale = getTextScale(sizingConfig?.textSize);

  const progressRatio =
    totalAudioSeconds && totalAudioSeconds > 0
      ? Math.max(0, Math.min(1, listenedSeconds / totalAudioSeconds))
      : 0;
  const pct =
    totalAudioSeconds && totalAudioSeconds > 0 ? Math.round(progressRatio * 100) : null;

  return (
    <View style={[styles.progressCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
      <View style={styles.progressHeaderRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Listening Progress</Text>
          <Text style={[styles.progressSub, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
            {totalAudioSeconds
              ? `${formatAudioDuration(listenedSeconds)} of ${formatAudioDuration(totalAudioSeconds)} (${pct}%)`
              : `${formatAudioDuration(listenedSeconds)} listened`}
          </Text>
        </View>
        {totalAudioSeconds ? (
          <View style={[styles.fractionBadge, { backgroundColor: colors.primaryBg }]}>
            <Text style={[styles.fractionBadgeText, { color: colors.primary }]}>{pct}%</Text>
          </View>
        ) : null}
      </View>

      {totalAudioSeconds && totalAudioSeconds > 0 ? (
        <View style={[styles.progressBarBg, { backgroundColor: colors.cardBorder }]}>
          <View
            style={[
              styles.progressBarFill,
              { width: `${Math.round(progressRatio * 100)}%`, backgroundColor: colors.primary },
            ]}
          />
        </View>
      ) : null}

      <View style={styles.quickActionsRow}>
        <Pressable
          style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
          onPress={() => {
            triggerHaptic('selection');
            onChangeSeconds(Math.max(0, listenedSeconds - 15 * 60));
          }}>
          <Text style={[styles.quickPillText, { color: colors.textSecondary }]}>-15m</Text>
        </Pressable>
        <Pressable
          style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
          onPress={() => {
            triggerHaptic('selection');
            onChangeSeconds(listenedSeconds + 15 * 60);
          }}>
          <Text style={[styles.quickPillText, { color: colors.textSecondary }]}>+15m</Text>
        </Pressable>
        <Pressable
          style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
          onPress={() => {
            triggerHaptic('selection');
            onChangeSeconds(listenedSeconds + 30 * 60);
          }}>
          <Text style={[styles.quickPillText, { color: colors.textSecondary }]}>+30m</Text>
        </Pressable>
        <Pressable
          style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
          onPress={() => {
            triggerHaptic('selection');
            onChangeSeconds(listenedSeconds + 60 * 60);
          }}>
          <Text style={[styles.quickPillText, { color: colors.textSecondary }]}>+1h</Text>
        </Pressable>
      </View>

      <View style={styles.quickActionsRow}>
        <Pressable
          style={[styles.quickPill, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
          onPress={() => {
            triggerHaptic('selection');
            onOpenTimePicker();
          }}>
          <Ionicons name="time-outline" size={14} color={colors.primary} />
          <Text style={[styles.quickPillText, { color: colors.primary }]}>Set Exact Timestamp</Text>
        </Pressable>
        {totalAudioSeconds && totalAudioSeconds > 0 ? (
          <Pressable
            style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
            onPress={() => {
              triggerHaptic('selection');
              onMarkFinished();
            }}>
            <Ionicons name="checkmark-done" size={14} color={colors.text} />
            <Text style={[styles.quickPillText, { color: colors.text }]}>Mark Finished</Text>
          </Pressable>
        ) : null}
      </View>

      {/* Audiobook Edition Picker */}
      {editions.length > 0 && (
        <View style={[styles.editionsBlock, { borderTopColor: colors.divider }]}>
          <Text style={[styles.editionsLabel, { color: colors.textSecondary }]}>AUDIOBOOK EDITIONS</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.editionsScroll}>
            {editions.slice(0, 12).map((ed) => {
              const active = selectedEditionId === ed.id;
              const labelParts = [
                ed.audioSeconds ? formatAudioDuration(ed.audioSeconds) : ed.editionFormat || 'Audio',
                ed.narrators.length > 0 ? ed.narrators[0] : null,
              ].filter(Boolean);
              return (
                <Pressable
                  key={ed.id}
                  style={[
                    styles.editionChip,
                    { backgroundColor: colors.card, borderColor: colors.cardBorder },
                    active && { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    onSelectEdition(ed);
                  }}>
                  <Text
                    style={[
                      styles.editionChipTitle,
                      { color: active ? colors.primary : colors.text, fontSize: 11.5 * textScale },
                    ]}>
                    {labelParts.join(' • ')}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

// ============================================================================
// 4. Comic Issues Checklist (Metron)
// ============================================================================

interface ComicIssuesSectionProps {
  issues: MetronBaseIssue[];
  totalIssues: number | null;
  readIssueKeys: Set<string>;
  issueRatings: Record<string, number>;
  hasMoreIssues: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  onToggleIssue: (issue: MetronBaseIssue) => void;
  onOpenIssueDetail: (issue: MetronBaseIssue) => void;
  onMarkAllLoaded: () => void;
  onClearAll: () => void;
}

export function ComicIssuesSection({
  issues,
  totalIssues,
  readIssueKeys,
  issueRatings,
  hasMoreIssues,
  isLoadingMore,
  onLoadMore,
  onToggleIssue,
  onOpenIssueDetail,
  onMarkAllLoaded,
  onClearAll,
}: ComicIssuesSectionProps) {
  const { colors } = useAppTheme();
  const { sizingConfig, dateFormat, triggerHaptic } = useMedia();
  const textScale = getTextScale(sizingConfig?.textSize);
  const ratingScale = getTextScale(sizingConfig?.ratingSize);

  const readCount = readIssueKeys.size;
  const denom = totalIssues && totalIssues > 0 ? totalIssues : issues.length > 0 ? issues.length : 0;
  const ratio = denom > 0 ? Math.max(0, Math.min(1, readCount / denom)) : 0;

  return (
    <View style={styles.comicWrapper}>
      <View style={[styles.progressCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
        <View style={styles.progressHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Issues Read</Text>
            <Text style={[styles.progressSub, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
              {totalIssues
                ? `${readCount} of ${totalIssues} issues`
                : `${readCount} issues read`}
            </Text>
          </View>
          {denom > 0 && (
            <View style={[styles.fractionBadge, { backgroundColor: colors.primaryBg }]}>
              <Text style={[styles.fractionBadgeText, { color: colors.primary }]}>
                {readCount} / {denom}
              </Text>
            </View>
          )}
        </View>

        {denom > 0 && (
          <View style={[styles.progressBarBg, { backgroundColor: colors.cardBorder }]}>
            <View
              style={[
                styles.progressBarFill,
                { width: `${Math.round(ratio * 100)}%`, backgroundColor: colors.primary },
              ]}
            />
          </View>
        )}

        {issues.length > 0 && (
          <View style={styles.quickActionsRow}>
            <Pressable
              style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
              onPress={() => {
                triggerHaptic('selection');
                onMarkAllLoaded();
              }}>
              <Text style={[styles.quickPillText, { color: colors.textSecondary }]}>
                Mark Loaded ({issues.length})
              </Text>
            </Pressable>
            {readCount > 0 && (
              <Pressable
                style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                onPress={() => {
                  triggerHaptic('selection');
                  onClearAll();
                }}>
                <Text style={[styles.quickPillText, { color: colors.textMuted }]}>Reset (0)</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>

      {issues.length > 0 && (
        <View style={[styles.issueListBox, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
          {issues.map((issue) => {
            const key = String(issue.id);
            const isRead = readIssueKeys.has(key);
            const rating = issueRatings[key];
            const dateStr = issue.store_date || issue.cover_date || null;

            return (
              <Pressable
                key={key}
                style={[styles.issueRow, { borderBottomColor: colors.divider }]}
                onPress={() => {
                  triggerHaptic('selection');
                  onToggleIssue(issue);
                }}>
                <View style={styles.issueLeft}>
                  {issue.image ? (
                    <Image source={{ uri: issue.image }} style={styles.issueThumb} contentFit="cover" />
                  ) : (
                    <View style={[styles.issueThumb, styles.issueThumbFallback, { backgroundColor: colors.card }]}>
                      <Ionicons name="albums-outline" size={14} color={colors.textMuted} />
                    </View>
                  )}
                  <View style={styles.issueTextCol}>
                    <Text style={[styles.issueTitle, { color: colors.text, fontSize: 13 * textScale }]} numberOfLines={2}>
                      #{issue.number || '?'}
                      {issue.issue && issue.issue !== `#${issue.number}` ? ` • ${issue.issue}` : ''}
                    </Text>
                    {dateStr ? (
                      <Text style={[styles.issueDate, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                        {formatDateDisplay(dateStr, dateFormat)}
                      </Text>
                    ) : null}
                  </View>
                </View>

                <View style={styles.issueRight}>
                  {typeof rating === 'number' && rating > 0 && (
                    <View style={styles.ratingMiniPill}>
                      <Ionicons name="star" size={10 * ratingScale} color="#f59e0b" />
                      <Text style={[styles.ratingMiniText, { fontSize: 11 * ratingScale }]}>{rating}</Text>
                    </View>
                  )}

                  <View
                    style={[
                      styles.readStatusPill,
                      { backgroundColor: colors.card },
                      isRead && styles.readStatusPillActive,
                    ]}>
                    <Text
                      style={[
                        styles.readStatusText,
                        { color: colors.textMuted },
                        isRead && styles.readStatusTextActive,
                      ]}>
                      {isRead ? 'Read' : 'Unread'}
                    </Text>
                  </View>

                  <Pressable
                    hitSlop={10}
                    style={styles.issueInfoBtn}
                    onPress={(e) => {
                      e.stopPropagation();
                      triggerHaptic('selection');
                      onOpenIssueDetail(issue);
                    }}>
                    <Ionicons name="information-circle-outline" size={20} color={colors.textSecondary} />
                  </Pressable>
                </View>
              </Pressable>
            );
          })}

          {hasMoreIssues && (
            <Pressable
              style={[styles.loadMoreIssuesBtn, { borderTopColor: colors.divider }]}
              onPress={() => {
                triggerHaptic('selection');
                onLoadMore();
              }}
              disabled={isLoadingMore}>
              {isLoadingMore ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text style={[styles.loadMoreIssuesText, { color: colors.primary, fontSize: 12.5 * textScale }]}>
                  Load More Issues
                </Text>
              )}
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

// ============================================================================
// 5. Manga Chapters & Volumes Tracker (MangaUpdates)
// ============================================================================

interface MangaProgressSectionProps {
  chaptersRead: number;
  totalChapters: number | null;
  volumesRead: number;
  totalVolumes: number | null;
  onChangeChapters: (chapters: number) => void;
  onChangeVolumes: (volumes: number) => void;
}

export function MangaProgressSection({
  chaptersRead,
  totalChapters,
  volumesRead,
  totalVolumes,
  onChangeChapters,
  onChangeVolumes,
}: MangaProgressSectionProps) {
  const { colors } = useAppTheme();
  const { sizingConfig, triggerHaptic } = useMedia();
  const textScale = getTextScale(sizingConfig?.textSize);

  const chapterRatio =
    totalChapters && totalChapters > 0 ? Math.max(0, Math.min(1, chaptersRead / totalChapters)) : 0;
  const volRatio =
    totalVolumes && totalVolumes > 0 ? Math.max(0, Math.min(1, volumesRead / totalVolumes)) : 0;

  return (
    <View style={styles.mangaWrapper}>
      {/* Chapters Card */}
      <View style={[styles.progressCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
        <View style={styles.progressHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Chapters Read</Text>
            <Text style={[styles.progressSub, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
              {totalChapters
                ? `${chaptersRead} of ${totalChapters} latest released chapters`
                : `${chaptersRead} chapters read`}
            </Text>
          </View>
          {totalChapters ? (
            <View style={[styles.fractionBadge, { backgroundColor: colors.primaryBg }]}>
              <Text style={[styles.fractionBadgeText, { color: colors.primary }]}>
                {chaptersRead} / {totalChapters}
              </Text>
            </View>
          ) : null}
        </View>

        {totalChapters && totalChapters > 0 ? (
          <View style={[styles.progressBarBg, { backgroundColor: colors.cardBorder }]}>
            <View
              style={[
                styles.progressBarFill,
                { width: `${Math.round(chapterRatio * 100)}%`, backgroundColor: colors.primary },
              ]}
            />
          </View>
        ) : null}

        <View style={styles.stepperInputRow}>
          <Pressable
            style={[styles.stepBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
            onPress={() => {
              triggerHaptic('selection');
              onChangeChapters(Math.max(0, chaptersRead - 10));
            }}>
            <Text style={[styles.stepBtnText, { color: colors.textSecondary }]}>-10</Text>
          </Pressable>
          <Pressable
            style={[styles.stepBtn, { backgroundColor: colors.primary }]}
            onPress={() => {
              triggerHaptic('selection');
              onChangeChapters(Math.max(0, chaptersRead - 1));
            }}>
            <Ionicons name="remove" size={16} color="#ffffff" />
          </Pressable>

          <TextInput
            style={[
              styles.numberInput,
              { backgroundColor: colors.card, borderColor: colors.cardBorder, color: colors.text },
            ]}
            value={chaptersRead > 0 ? String(chaptersRead) : ''}
            placeholder="0"
            placeholderTextColor={colors.textMuted}
            keyboardType="number-pad"
            onChangeText={(txt) => {
              const digits = txt.replace(/[^0-9]/g, '');
              const parsed = digits ? Number.parseInt(digits, 10) : 0;
              onChangeChapters(Number.isFinite(parsed) ? parsed : 0);
            }}
          />

          <Pressable
            style={[styles.stepBtn, { backgroundColor: colors.primary }]}
            onPress={() => {
              triggerHaptic('selection');
              onChangeChapters(chaptersRead + 1);
            }}>
            <Ionicons name="add" size={16} color="#ffffff" />
          </Pressable>
          <Pressable
            style={[styles.stepBtn, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
            onPress={() => {
              triggerHaptic('selection');
              onChangeChapters(chaptersRead + 10);
            }}>
            <Text style={[styles.stepBtnText, { color: colors.textSecondary }]}>+10</Text>
          </Pressable>
        </View>

        {totalChapters && totalChapters > 0 ? (
          <View style={styles.quickActionsRow}>
            <Pressable
              style={[styles.quickPill, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
              onPress={() => {
                triggerHaptic('selection');
                onChangeChapters(totalChapters);
              }}>
              <Text style={[styles.quickPillText, { color: colors.primary }]}>
                Catch Up ({totalChapters})
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {/* Volumes Card */}
      <View style={[styles.progressCard, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
        <View style={styles.progressHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Volumes Read</Text>
            <Text style={[styles.progressSub, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
              {totalVolumes
                ? `${volumesRead} of ${totalVolumes} collected volumes`
                : `${volumesRead} volumes read`}
            </Text>
          </View>
          {totalVolumes ? (
            <View style={[styles.fractionBadge, { backgroundColor: colors.primaryBg }]}>
              <Text style={[styles.fractionBadgeText, { color: colors.primary }]}>
                {volumesRead} / {totalVolumes}
              </Text>
            </View>
          ) : null}
        </View>

        {totalVolumes && totalVolumes > 0 ? (
          <View style={[styles.progressBarBg, { backgroundColor: colors.cardBorder }]}>
            <View
              style={[
                styles.progressBarFill,
                { width: `${Math.round(volRatio * 100)}%`, backgroundColor: colors.primary },
              ]}
            />
          </View>
        ) : null}

        <View style={styles.stepperInputRow}>
          <Pressable
            style={[styles.stepBtn, { backgroundColor: colors.primary }]}
            onPress={() => {
              triggerHaptic('selection');
              onChangeVolumes(Math.max(0, volumesRead - 1));
            }}>
            <Ionicons name="remove" size={16} color="#ffffff" />
          </Pressable>

          <TextInput
            style={[
              styles.numberInput,
              { backgroundColor: colors.card, borderColor: colors.cardBorder, color: colors.text },
            ]}
            value={volumesRead > 0 ? String(volumesRead) : ''}
            placeholder="0"
            placeholderTextColor={colors.textMuted}
            keyboardType="number-pad"
            onChangeText={(txt) => {
              const digits = txt.replace(/[^0-9]/g, '');
              const parsed = digits ? Number.parseInt(digits, 10) : 0;
              onChangeVolumes(Number.isFinite(parsed) ? parsed : 0);
            }}
          />

          <Pressable
            style={[styles.stepBtn, { backgroundColor: colors.primary }]}
            onPress={() => {
              triggerHaptic('selection');
              onChangeVolumes(volumesRead + 1);
            }}>
            <Ionicons name="add" size={16} color="#ffffff" />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  metaContainer: {
    paddingBottom: 12,
    marginBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  loadingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
  },
  loadingBannerText: {
    fontWeight: '600',
  },
  metaBadgesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
  },
  metaBadgeText: {
    fontWeight: '700',
  },
  metaDetailRow: {
    flexDirection: 'row',
    gap: 6,
    alignItems: 'flex-start',
  },
  metaDetailLabel: {
    fontWeight: '700',
    minWidth: 74,
  },
  metaDetailValue: {
    flex: 1,
    fontWeight: '500',
  },
  genresWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  genreChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  genreChipText: {
    fontWeight: '600',
  },
  sourceLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingTop: 2,
  },
  sourceLinkText: {
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  progressCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginBottom: 14,
    gap: 10,
  },
  progressHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  progressSub: {
    marginTop: 2,
    fontWeight: '500',
  },
  fractionBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  fractionBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  progressBarBg: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    borderRadius: 3,
  },
  stepperInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  stepBtn: {
    minWidth: 38,
    height: 36,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  stepBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  numberInput: {
    minWidth: 74,
    height: 36,
    borderRadius: 9,
    borderWidth: 1,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '700',
    paddingHorizontal: 10,
  },
  quickActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  quickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  quickPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  editionsBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 6,
  },
  editionsLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  editionsScroll: {
    gap: 6,
  },
  editionChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  editionChipTitle: {
    fontWeight: '600',
  },
  comicWrapper: {
    gap: 2,
  },
  mangaWrapper: {
    gap: 2,
  },
  issueListBox: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 14,
  },
  issueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  issueLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  issueThumb: {
    width: 34,
    height: 50,
    borderRadius: 4,
  },
  issueThumbFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  issueTextCol: {
    flex: 1,
    gap: 2,
  },
  issueTitle: {
    fontWeight: '600',
  },
  issueDate: {
    fontWeight: '500',
  },
  issueRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ratingMiniPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
  },
  ratingMiniText: {
    color: '#fbbf24',
    fontWeight: '700',
  },
  readStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  readStatusPillActive: {
    backgroundColor: 'rgba(34, 197, 94, 0.16)',
  },
  readStatusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  readStatusTextActive: {
    color: '#22c55e',
  },
  issueInfoBtn: {
    padding: 2,
  },
  loadMoreIssuesBtn: {
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  loadMoreIssuesText: {
    fontWeight: '700',
  },
});
