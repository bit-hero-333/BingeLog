import React from 'react';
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
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '@/context/ThemeContext';
import { useMedia } from '@/context/MediaContext';
import { useAppUpdater } from '@/context/UpdateContext';
import { formatBytes } from '@/services/storageMetrics';
import {
  getCurrentAppVersion,
  openUnknownSourcesSettings,
} from '@/services/updateService';

function formatReleaseNotes(rawNotes: string): string {
  const trimmed = (rawNotes || '').trim();
  if (!trimmed) {
    return 'Bug fixes and performance improvements.';
  }
  return trimmed
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');
}

function formatPublishedDate(iso: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export function UpdateModal() {
  const { colors } = useAppTheme();
  const { triggerHaptic } = useMedia();
  const {
    availableUpdate,
    isModalVisible,
    closeUpdateModal,
    isDownloading,
    downloadProgress,
    downloadError,
    isApkReadyToInstall,
    startDownloadAndInstall,
    cancelDownload,
  } = useAppUpdater();

  if (!isModalVisible || !availableUpdate) {
    return null;
  }

  const currentVersion = getCurrentAppVersion();
  const publishedStr = formatPublishedDate(availableUpdate.publishedAt);
  const totalBytes = downloadProgress?.totalBytes || availableUpdate.apkSize || 0;
  const writtenBytes = downloadProgress?.bytesWritten || 0;
  const percent = downloadProgress?.percent ?? 0;

  return (
    <Modal
      visible={isModalVisible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={closeUpdateModal}>
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => {
            if (!isDownloading) {
              triggerHaptic('selection');
              closeUpdateModal();
            }
          }}
        />
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.cardBorder,
            },
          ]}>
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={[styles.iconBadge, { backgroundColor: colors.primaryBg }]}>
              <Ionicons name="cloud-download-outline" size={22} color={colors.primary} />
            </View>
            <View style={styles.headerTextCol}>
              <Text style={[styles.title, { color: colors.text }]}>Update Available</Text>
              <View style={styles.versionRow}>
                <Text style={[styles.versionMuted, { color: colors.textSecondary }]}>
                  v{currentVersion}
                </Text>
                <Ionicons name="arrow-forward" size={12} color={colors.textMuted} />
                <View
                  style={[
                    styles.newVersionPill,
                    { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                  ]}>
                  <Text style={[styles.newVersionText, { color: colors.primary }]}>
                    v{availableUpdate.version}
                  </Text>
                </View>
              </View>
            </View>
            <Pressable
              hitSlop={10}
              onPress={() => {
                triggerHaptic('selection');
                closeUpdateModal();
              }}>
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>

          {/* Meta line */}
          <View
            style={[
              styles.metaBar,
              { backgroundColor: colors.background, borderColor: colors.cardBorder },
            ]}>
            <Text style={[styles.metaText, { color: colors.textSecondary }]} numberOfLines={1}>
              {availableUpdate.apkName}
            </Text>
            <Text style={[styles.metaDot, { color: colors.textMuted }]}>
              {availableUpdate.apkSize > 0 ? formatBytes(availableUpdate.apkSize, 1) : ''}
              {availableUpdate.apkSize > 0 && publishedStr ? '  •  ' : ''}
              {publishedStr}
            </Text>
          </View>

          {/* Release Notes */}
          <View style={styles.notesHeaderRow}>
            <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>WHAT&apos;S NEW</Text>
            <Pressable
              onPress={() => {
                triggerHaptic('selection');
                void Linking.openURL(availableUpdate.htmlUrl);
              }}>
              <Text style={[styles.githubLinkText, { color: colors.primary }]}>
                View on GitHub
              </Text>
            </Pressable>
          </View>

          <ScrollView
            style={[
              styles.notesBox,
              { backgroundColor: colors.background, borderColor: colors.cardBorder },
            ]}
            contentContainerStyle={styles.notesContent}
            showsVerticalScrollIndicator>
            <Text selectable style={[styles.notesText, { color: colors.textSecondary }]}>
              {formatReleaseNotes(availableUpdate.notes)}
            </Text>
          </ScrollView>

          {/* Download Progress */}
          {isDownloading && (
            <View
              style={[
                styles.progressCard,
                { backgroundColor: colors.background, borderColor: colors.primary },
              ]}>
              <View style={styles.progressTopRow}>
                <View style={styles.progressLabelRow}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={[styles.progressTitle, { color: colors.text }]}>
                    Downloading APK... {percent}%
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    triggerHaptic('selection');
                    cancelDownload();
                  }}>
                  <Text style={[styles.cancelText, { color: '#ef4444' }]}>Cancel</Text>
                </Pressable>
              </View>
              <View style={[styles.progressTrack, { backgroundColor: colors.cardBorder }]}>
                <View
                  style={[
                    styles.progressFill,
                    { backgroundColor: colors.primary, width: `${percent}%` },
                  ]}
                />
              </View>
              <Text style={[styles.progressBytes, { color: colors.textMuted }]}>
                {formatBytes(writtenBytes, 1)}
                {totalBytes > 0 ? ` / ${formatBytes(totalBytes, 1)}` : ''}
              </Text>
            </View>
          )}

          {/* Error Box */}
          {!isDownloading && downloadError && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{downloadError}</Text>
              <View style={styles.errorActionsRow}>
                <Pressable
                  style={[styles.errorChipBtn, { borderColor: 'rgba(239,68,68,0.45)' }]}
                  onPress={() => {
                    triggerHaptic('impact');
                    void startDownloadAndInstall();
                  }}>
                  <Text style={[styles.errorChipText, { color: '#f87171' }]}>Retry</Text>
                </Pressable>
                <Pressable
                  style={[styles.errorChipBtn, { borderColor: colors.cardBorder }]}
                  onPress={() => {
                    triggerHaptic('selection');
                    void openUnknownSourcesSettings();
                  }}>
                  <Text style={[styles.errorChipText, { color: colors.textSecondary }]}>
                    Install Permissions
                  </Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* Subtle Android installer hint */}
          {!isDownloading && !downloadError && (
            <Text style={[styles.hintText, { color: colors.textMuted }]}>
              Android may ask once to allow installs from BingeLog.
            </Text>
          )}

          {/* Footer Buttons */}
          <View style={styles.footerRow}>
            <Pressable
              style={({ pressed }) => [
                styles.secondaryBtn,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.cardBorder,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
              onPress={() => {
                triggerHaptic('selection');
                closeUpdateModal();
              }}>
              <Text style={[styles.secondaryBtnText, { color: colors.textSecondary }]}>Close</Text>
            </Pressable>

            <Pressable
              disabled={isDownloading}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: isDownloading ? colors.cardSelected : colors.primary,
                  opacity: pressed && !isDownloading ? 0.85 : isDownloading ? 0.6 : 1,
                },
              ]}
              onPress={() => {
                triggerHaptic('impact');
                void startDownloadAndInstall();
              }}>
              <Ionicons
                name={isApkReadyToInstall ? 'shield-checkmark-outline' : 'download-outline'}
                size={16}
                color="#ffffff"
              />
              <Text style={styles.primaryBtnText}>
                {isDownloading
                  ? `Downloading ${percent}%`
                  : isApkReadyToInstall
                  ? 'Install Now'
                  : 'Download & Install'}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.76)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.4,
    shadowRadius: 24,
    elevation: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBadge: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextCol: {
    flex: 1,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
  },
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 3,
  },
  versionMuted: {
    fontSize: 12,
    fontWeight: '600',
  },
  newVersionPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
  },
  newVersionText: {
    fontSize: 12,
    fontWeight: '800',
  },
  metaBar: {
    marginTop: 12,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  metaText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  metaDot: {
    fontSize: 11,
    fontWeight: '600',
  },
  notesHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 6,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  githubLinkText: {
    fontSize: 12,
    fontWeight: '700',
  },
  notesBox: {
    maxHeight: 190,
    borderRadius: 12,
    borderWidth: 1,
  },
  notesContent: {
    padding: 12,
  },
  notesText: {
    fontSize: 13,
    lineHeight: 19,
  },
  progressCard: {
    marginTop: 12,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  progressTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  progressLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  progressTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  cancelText: {
    fontSize: 12,
    fontWeight: '700',
  },
  progressTrack: {
    height: 7,
    borderRadius: 4,
    marginTop: 10,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
  },
  progressBytes: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 6,
  },
  errorBox: {
    marginTop: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    padding: 11,
  },
  errorText: {
    color: '#fca5a5',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
  errorActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  errorChipBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  errorChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  hintText: {
    fontSize: 11,
    marginTop: 10,
    textAlign: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  secondaryBtn: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  primaryBtn: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '800',
  },
});
