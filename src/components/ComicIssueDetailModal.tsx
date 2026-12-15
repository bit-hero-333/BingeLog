import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '@/context/ThemeContext';
import { useMedia } from '@/context/MediaContext';
import { MetronBaseIssue, MetronIssueDetail, MetronService } from '@/services/metron';
import { RichDescriptionText } from '@/components/RichDescriptionText';
import { formatDateDisplay } from '@/utils/date';
import { getTextScale, getHeaderScale } from '@/utils/sizing';

interface ComicIssueDetailModalProps {
  visible: boolean;
  issue: MetronBaseIssue | null;
  seriesTitle: string;
  isRead: boolean;
  userRating: number;
  onToggleRead: () => void;
  onUpdateRating: (rating: number) => void;
  onClose: () => void;
}

export function ComicIssueDetailModal({
  visible,
  issue,
  seriesTitle,
  isRead,
  userRating,
  onToggleRead,
  onUpdateRating,
  onClose,
}: ComicIssueDetailModalProps) {
  if (!visible || !issue) return null;

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="slide"
      onRequestClose={onClose}>
      <ComicIssueDetailContent
        key={issue.id}
        issue={issue}
        seriesTitle={seriesTitle}
        isRead={isRead}
        userRating={userRating}
        onToggleRead={onToggleRead}
        onUpdateRating={onUpdateRating}
        onClose={onClose}
      />
    </Modal>
  );
}

function ComicIssueDetailContent({
  issue,
  seriesTitle,
  isRead,
  userRating,
  onToggleRead,
  onUpdateRating,
  onClose,
}: Omit<ComicIssueDetailModalProps, 'visible' | 'issue'> & { issue: MetronBaseIssue }) {
  const { colors } = useAppTheme();
  const { metronApiToken, dateFormat, sizingConfig, triggerHaptic } = useMedia();

  const textScale = getTextScale(sizingConfig?.textSize);
  const headerScale = getHeaderScale(sizingConfig?.headerSize);

  const [detail, setDetail] = useState<MetronIssueDetail | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(metronApiToken));

  useEffect(() => {
    if (!metronApiToken) return;
    const controller = new AbortController();
    let mounted = true;
    MetronService.getIssueDetails(issue.id, metronApiToken, controller.signal)
      .then((res) => {
        if (mounted && res) setDetail(res);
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
  }, [issue.id, metronApiToken]);

  const coverUrl = detail?.image || issue.image || null;
  const effectiveDate = detail?.effectiveReleaseDate || issue.store_date || issue.cover_date || null;
  const storyTitles = detail?.storyTitles && detail.storyTitles.length > 0 ? detail.storyTitles : [];

  return (
    <View style={styles.overlay}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        {/* Header */}
        <View style={[styles.header, { borderBottomColor: colors.divider }]}>
          <View style={styles.headerTitleCol}>
            <Text style={[styles.seriesSub, { color: colors.textSecondary, fontSize: 11.5 * textScale }]} numberOfLines={1}>
              {seriesTitle}
            </Text>
            <Text style={[styles.headerTitle, { color: colors.text, fontSize: 16 * headerScale }]} numberOfLines={2}>
              Issue #{issue.number || '?'}
              {detail?.collectionTitle ? ` • ${detail.collectionTitle}` : ''}
            </Text>
          </View>
          <Pressable onPress={onClose} hitSlop={8} style={styles.closeBtn}>
            <Ionicons name="close" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {/* Cover + Top Meta */}
          <View style={styles.topRow}>
            <View style={[styles.coverBox, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              {coverUrl ? (
                <Image source={{ uri: coverUrl }} style={styles.coverImg} contentFit="cover" />
              ) : (
                <Ionicons name="albums-outline" size={28} color={colors.textMuted} />
              )}
            </View>
            <View style={styles.topMetaCol}>
              {effectiveDate ? (
                <View style={styles.metaLine}>
                  <Ionicons name="calendar-outline" size={13} color={colors.primary} />
                  <Text style={[styles.metaLineText, { color: colors.text, fontSize: 12.5 * textScale }]}>
                    {formatDateDisplay(effectiveDate, dateFormat)}
                  </Text>
                </View>
              ) : null}

              {detail?.page ? (
                <View style={styles.metaLine}>
                  <Ionicons name="document-text-outline" size={13} color={colors.textSecondary} />
                  <Text style={[styles.metaLineText, { color: colors.textSecondary, fontSize: 12.5 * textScale }]}>
                    {detail.page} pages
                  </Text>
                </View>
              ) : null}

              {detail?.rating?.name ? (
                <View style={styles.metaLine}>
                  <Ionicons name="shield-checkmark-outline" size={13} color={colors.textSecondary} />
                  <Text style={[styles.metaLineText, { color: colors.textSecondary, fontSize: 12.5 * textScale }]}>
                    {detail.rating.name}
                  </Text>
                </View>
              ) : null}

              <Pressable
                style={[
                  styles.readBtn,
                  {
                    backgroundColor: isRead ? 'rgba(34, 197, 94, 0.16)' : colors.inputBg,
                    borderColor: isRead ? '#22c55e' : colors.cardBorder,
                  },
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  onToggleRead();
                }}>
                <Ionicons
                  name={isRead ? 'checkmark-circle' : 'ellipse-outline'}
                  size={16}
                  color={isRead ? '#22c55e' : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.readBtnText,
                    { color: isRead ? '#22c55e' : colors.text, fontSize: 12.5 * textScale },
                  ]}>
                  {isRead ? 'Marked Read' : 'Mark as Read'}
                </Text>
              </Pressable>
            </View>
          </View>

          {/* User Issue Rating */}
          <View style={[styles.cardBlock, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
            <Text style={[styles.sectionLabel, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
              ISSUE RATING
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.ratingRow}>
              <Pressable
                style={[
                  styles.ratingPill,
                  { backgroundColor: colors.card, borderColor: colors.cardBorder },
                  userRating === 0 && { backgroundColor: '#ef4444', borderColor: '#ef4444' },
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  onUpdateRating(0);
                }}>
                <Text style={[styles.ratingPillText, { color: userRating === 0 ? '#ffffff' : colors.textSecondary }]}>
                  -
                </Text>
              </Pressable>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => {
                const active = userRating === num;
                return (
                  <Pressable
                    key={num}
                    style={[
                      styles.ratingPill,
                      { backgroundColor: colors.card, borderColor: colors.cardBorder },
                      active && { backgroundColor: colors.primary, borderColor: colors.primary },
                    ]}
                    onPress={() => {
                      triggerHaptic('selection');
                      onUpdateRating(num);
                    }}>
                    <Text style={[styles.ratingPillText, { color: active ? '#ffffff' : colors.text }]}>
                      {num}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {isLoading && (
            <View style={styles.loadingRow}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={[styles.loadingText, { color: colors.textSecondary, fontSize: 12 * textScale }]}>
                Loading issue details from Metron...
              </Text>
            </View>
          )}

          {/* Story Titles */}
          {storyTitles.length > 0 && (
            <View style={styles.block}>
              <Text style={[styles.sectionLabel, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                STORIES
              </Text>
              {storyTitles.map((st, idx) => (
                <Text key={idx} style={[styles.storyText, { color: colors.text, fontSize: 13 * textScale }]} selectable>
                  • {st}
                </Text>
              ))}
            </View>
          )}

          {/* Synopsis */}
          {detail?.desc ? (
            <View style={[styles.cardBlock, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
              <Text style={[styles.sectionLabel, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                SUMMARY
              </Text>
              <RichDescriptionText
                text={detail.desc}
                expanded={true}
                style={{ color: colors.text, fontSize: 13 * textScale, lineHeight: 19 }}
                linkColor={colors.primary}
              />
            </View>
          ) : null}

          {/* Story Arcs */}
          {detail?.arcs && detail.arcs.length > 0 && (
            <View style={styles.block}>
              <Text style={[styles.sectionLabel, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                STORY ARCS
              </Text>
              <View style={styles.chipsWrap}>
                {detail.arcs.map((arc) => (
                  <View key={arc.id} style={[styles.chip, { backgroundColor: colors.primaryBg, borderColor: colors.cardBorder }]}>
                    <Text style={[styles.chipText, { color: colors.primary, fontSize: 11.5 * textScale }]}>
                      {arc.name}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          )}

          {/* Creator Credits */}
          {detail?.credits && detail.credits.length > 0 && (
            <View style={styles.block}>
              <Text style={[styles.sectionLabel, { color: colors.textSecondary, fontSize: 11 * textScale }]}>
                CREDITS
              </Text>
              <View style={[styles.creditsBox, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                {detail.credits.map((c) => (
                  <View key={c.id} style={[styles.creditRow, { borderBottomColor: colors.divider }]}>
                    <Text style={[styles.creditCreator, { color: colors.text, fontSize: 13 * textScale }]} selectable>
                      {c.creator}
                    </Text>
                    <Text style={[styles.creditRoles, { color: colors.textSecondary, fontSize: 11.5 * textScale }]}>
                      {(c.role || []).map((r) => r.name).filter(Boolean).join(', ') || 'Contributor'}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0,0,0,0.68)',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderBottomWidth: 0,
    maxHeight: '86%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitleCol: {
    flex: 1,
    paddingRight: 10,
    gap: 2,
  },
  seriesSub: {
    fontWeight: '600',
  },
  headerTitle: {
    fontWeight: '700',
  },
  closeBtn: {
    padding: 4,
  },
  scroll: {
    width: '100%',
  },
  scrollContent: {
    padding: 18,
    gap: 14,
    paddingBottom: 32,
  },
  topRow: {
    flexDirection: 'row',
    gap: 14,
  },
  coverBox: {
    width: 92,
    height: 138,
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverImg: {
    width: '100%',
    height: '100%',
  },
  topMetaCol: {
    flex: 1,
    justifyContent: 'center',
    gap: 8,
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metaLineText: {
    fontWeight: '600',
  },
  readBtn: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9,
    borderWidth: 1,
  },
  readBtnText: {
    fontWeight: '700',
  },
  cardBlock: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  block: {
    gap: 8,
  },
  sectionLabel: {
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  ratingRow: {
    gap: 6,
  },
  ratingPill: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ratingPillText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  loadingText: {
    fontWeight: '500',
  },
  storyText: {
    fontWeight: '600',
    lineHeight: 19,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  chipText: {
    fontWeight: '700',
  },
  creditsBox: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  creditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  creditCreator: {
    fontWeight: '700',
    flex: 1,
  },
  creditRoles: {
    fontWeight: '500',
    textAlign: 'right',
  },
});
