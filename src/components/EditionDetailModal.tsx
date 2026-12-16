import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '@/context/ThemeContext';
import { useMedia } from '@/context/MediaContext';
import { HardcoverEditionInfo } from '@/services/hardcover';
import { EntitySelection } from '@/types/media';
import { CountryOriginBadge } from '@/components/CountryOriginBadge';
import { formatDateDisplay } from '@/utils/date';
import { formatAudioDuration } from '@/utils/mediaHelpers';
import { getCountryName } from '@/utils/country';
import { getTextScale } from '@/utils/sizing';

interface EditionDetailModalProps {
  visible: boolean;
  edition: HardcoverEditionInfo | null;
  mode: 'book' | 'audiobook';
  bookTitle: string;
  isSelected: boolean;
  onSelectEdition: (edition: HardcoverEditionInfo) => void;
  onSelectEntity?: (entity: EntitySelection) => void;
  onClose: () => void;
}

export function EditionDetailModal({
  visible,
  edition,
  mode,
  bookTitle,
  isSelected,
  onSelectEdition,
  onSelectEntity,
  onClose,
}: EditionDetailModalProps) {
  const { colors } = useAppTheme();
  const { dateFormat, sizingConfig, triggerHaptic } = useMedia();
  const textScale = getTextScale(sizingConfig?.textSize);

  if (!edition) return null;

  const displayTitle = edition.title?.trim() || bookTitle;
  const formatText = [edition.editionFormat, edition.readingFormat]
    .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
    .join(' / ');
  const countryLabel = edition.countryCode
    ? getCountryName(edition.countryCode) || edition.countryName || edition.countryCode
    : edition.countryName || null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}>
          {/* Header */}
          <View style={[styles.headerRow, { borderBottomColor: colors.divider }]}>
            {edition.coverUrl ? (
              <Image
                source={{ uri: edition.coverUrl }}
                style={styles.cover}
                contentFit="cover"
              />
            ) : (
              <View
                style={[
                  styles.cover,
                  styles.coverFallback,
                  { backgroundColor: colors.inputBg },
                ]}>
                <Ionicons
                  name={mode === 'audiobook' ? 'headset-outline' : 'book-outline'}
                  size={24}
                  color={colors.textMuted}
                />
              </View>
            )}

            <View style={styles.headerTextCol}>
              <Text
                style={[
                  styles.title,
                  { color: colors.text, fontSize: 16 * textScale },
                ]}
                numberOfLines={2}>
                {displayTitle}
              </Text>
              {edition.subtitle ? (
                <Text
                  style={[
                    styles.subtitle,
                    { color: colors.textSecondary, fontSize: 12.5 * textScale },
                  ]}
                  numberOfLines={2}>
                  {edition.subtitle}
                </Text>
              ) : null}
              <View style={styles.badgeRow}>
                {formatText ? (
                  <View
                    style={[
                      styles.formatBadge,
                      {
                        backgroundColor: colors.primaryBg,
                        borderColor: colors.primary,
                      },
                    ]}>
                    <Text
                      style={[
                        styles.formatBadgeText,
                        { color: colors.primary, fontSize: 11 * textScale },
                      ]}>
                      {formatText}
                    </Text>
                  </View>
                ) : null}
                {edition.countryCode ? (
                  <CountryOriginBadge
                    countryCode={edition.countryCode}
                    size="small"
                  />
                ) : null}
              </View>
            </View>

            <Pressable style={styles.closeBtn} onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </Pressable>
          </View>

          {/* Body Details */}
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}>
            {edition.editionInformation ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  Edition Details
                </Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: colors.text, fontSize: 13 * textScale },
                  ]}
                  selectable>
                  {edition.editionInformation}
                </Text>
              </View>
            ) : null}

            {mode === 'book' && edition.pages && edition.pages > 0 ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  Length
                </Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: colors.text, fontSize: 13 * textScale },
                  ]}>
                  {edition.pages} pages
                </Text>
              </View>
            ) : null}

            {mode === 'audiobook' &&
            edition.audioSeconds &&
            edition.audioSeconds > 0 ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  Audio Duration
                </Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: colors.text, fontSize: 13 * textScale },
                  ]}>
                  {formatAudioDuration(edition.audioSeconds)}
                </Text>
              </View>
            ) : null}

            {mode === 'audiobook' &&
            ((edition.narratorRefs && edition.narratorRefs.length > 0) ||
              edition.narrators.length > 0) ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  Narrators
                </Text>
                <View style={styles.pillsWrap}>
                  {edition.narratorRefs && edition.narratorRefs.length > 0
                    ? edition.narratorRefs.map((n) => (
                        <Pressable
                          key={`ed-n-${n.id}`}
                          style={[
                            styles.clickablePill,
                            {
                              backgroundColor: colors.inputBg,
                              borderColor: colors.cardBorder,
                            },
                          ]}
                          onPress={() => {
                            if (!onSelectEntity) return;
                            triggerHaptic('selection');
                            onSelectEntity({
                              provider: 'hardcover',
                              mediaType: mode,
                              type: 'person',
                              id: n.id,
                              name: n.name,
                              role: n.role,
                              imageUrl: n.imageUrl || null,
                            });
                          }}>
                          <Text
                            style={[
                              styles.pillText,
                              { color: colors.text, fontSize: 12 * textScale },
                            ]}>
                            {n.name}
                          </Text>
                          {onSelectEntity ? (
                            <Ionicons
                              name="chevron-forward"
                              size={11}
                              color={colors.primary}
                            />
                          ) : null}
                        </Pressable>
                      ))
                    : edition.narrators.map((name) => (
                        <View
                          key={`ed-ns-${name}`}
                          style={[
                            styles.clickablePill,
                            {
                              backgroundColor: colors.inputBg,
                              borderColor: colors.cardBorder,
                            },
                          ]}>
                          <Text
                            style={[
                              styles.pillText,
                              { color: colors.text, fontSize: 12 * textScale },
                            ]}>
                            {name}
                          </Text>
                        </View>
                      ))}
                </View>
              </View>
            ) : null}

            {edition.publisher?.name ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  Publisher
                </Text>
                <View style={styles.pillsWrap}>
                  <Pressable
                    style={[
                      styles.clickablePill,
                      {
                        backgroundColor: colors.inputBg,
                        borderColor: colors.cardBorder,
                      },
                    ]}
                    onPress={() => {
                      if (!onSelectEntity || !edition.publisher?.id) return;
                      triggerHaptic('selection');
                      onSelectEntity({
                        provider: 'hardcover',
                        mediaType: mode,
                        type: 'company',
                        id: edition.publisher.id,
                        name: edition.publisher.name,
                      });
                    }}>
                    <Text
                      style={[
                        styles.pillText,
                        { color: colors.text, fontSize: 12 * textScale },
                      ]}>
                      {edition.publisher.name}
                    </Text>
                    {onSelectEntity && edition.publisher.id ? (
                      <Ionicons
                        name="chevron-forward"
                        size={11}
                        color={colors.primary}
                      />
                    ) : null}
                  </Pressable>
                </View>
              </View>
            ) : null}

            {edition.releaseDate ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  Release Date
                </Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: colors.text, fontSize: 13 * textScale },
                  ]}>
                  {formatDateDisplay(edition.releaseDate, dateFormat)}
                </Text>
              </View>
            ) : null}

            {edition.language ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  Language
                </Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: colors.text, fontSize: 13 * textScale },
                  ]}>
                  {edition.language}
                </Text>
              </View>
            ) : null}

            {countryLabel ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  Country
                </Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: colors.text, fontSize: 13 * textScale },
                  ]}>
                  {countryLabel}
                </Text>
              </View>
            ) : null}

            {edition.isbn13 ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  ISBN-13
                </Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: colors.text, fontSize: 13 * textScale },
                  ]}
                  selectable>
                  {edition.isbn13}
                </Text>
              </View>
            ) : null}

            {edition.isbn10 ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  ISBN-10
                </Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: colors.text, fontSize: 13 * textScale },
                  ]}
                  selectable>
                  {edition.isbn10}
                </Text>
              </View>
            ) : null}

            {edition.asin ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  ASIN
                </Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: colors.text, fontSize: 13 * textScale },
                  ]}
                  selectable>
                  {edition.asin}
                </Text>
              </View>
            ) : null}

            {typeof edition.usersCount === 'number' && edition.usersCount > 0 ? (
              <View style={styles.detailRow}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontSize: 12 * textScale },
                  ]}>
                  Readers on Hardcover
                </Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: colors.text, fontSize: 13 * textScale },
                  ]}>
                  {edition.usersCount.toLocaleString()}
                </Text>
              </View>
            ) : null}
          </ScrollView>

          {/* Footer Action */}
          <View style={[styles.footer, { borderTopColor: colors.divider }]}>
            {isSelected ? (
              <View
                style={[
                  styles.selectedFooterPill,
                  {
                    backgroundColor: colors.primaryBg,
                    borderColor: colors.primary,
                  },
                ]}>
                <Ionicons
                  name="checkmark-circle"
                  size={16}
                  color={colors.primary}
                />
                <Text
                  style={[
                    styles.footerBtnText,
                    { color: colors.primary, fontSize: 13.5 * textScale },
                  ]}>
                  Currently Selected
                </Text>
              </View>
            ) : (
              <Pressable
                style={[
                  styles.selectFooterBtn,
                  { backgroundColor: colors.primary },
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  onSelectEdition(edition);
                }}>
                <Ionicons name="checkmark" size={16} color="#ffffff" />
                <Text
                  style={[
                    styles.footerBtnText,
                    { color: '#ffffff', fontSize: 13.5 * textScale },
                  ]}>
                  Select This Edition
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    backgroundColor: 'rgba(0,0,0,0.68)',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  sheet: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '82%',
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  cover: {
    width: 54,
    height: 78,
    borderRadius: 8,
  },
  coverFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextCol: {
    flex: 1,
    gap: 4,
  },
  title: {
    fontWeight: '700',
  },
  subtitle: {
    fontWeight: '500',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  formatBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  formatBadgeText: {
    fontWeight: '700',
  },
  closeBtn: {
    padding: 4,
  },
  scroll: {
    maxHeight: 380,
  },
  scrollContent: {
    padding: 16,
    gap: 12,
  },
  detailRow: {
    gap: 4,
  },
  detailLabel: {
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  detailValue: {
    fontWeight: '500',
  },
  pillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  clickablePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  pillText: {
    fontWeight: '600',
  },
  footer: {
    padding: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  selectFooterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 10,
  },
  selectedFooterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  footerBtnText: {
    fontWeight: '700',
  },
});
