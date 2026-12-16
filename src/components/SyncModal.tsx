import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Pressable,
  TextInput,
  ActivityIndicator,
  ScrollView,
  useWindowDimensions,
  Keyboard,
  Platform,
} from 'react-native';
import { AppAlert as Alert } from '@/components/AppDialog';
import { Ionicons } from '@expo/vector-icons';
import QRCode from 'react-native-qrcode-svg';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useAppTheme } from '@/context/ThemeContext';
import { useMedia } from '@/context/MediaContext';
import { getModalPaddingScale } from '@/utils/sizing';
import {
  generateSyncCode,
  normalizeSyncCode,
  buildSyncPayload,
  buildSyncManifestPayload,
  sendRelayManifest,
  fetchRelayInitial,
  sendRelayChangesRequest,
  sendRelayChangesResponse,
  pollRelayChangesResponse,
  sendRelayReply,
  pollRelayReply,
  compressPayloadForQr,
  decompressQrPayload,
  createQrChunks,
  formatChunkQrString,
  compareLibraries,
  compareManifestWithLocal,
  mergeLibrariesWithDeletions,
  mergeDeletedItems,
  SyncPayload,
  SyncManifestPayload,
  SyncChangesResponsePayload,
  SyncSettingsPayload,
  SyncDiffSummary,
  ChunkPayload,
} from '@/services/syncService';
import { DeletedItemsMap } from '@/services/storage';
import { TrackedItem } from '@/types/media';

interface SyncModalProps {
  visible: boolean;
  onClose: () => void;
  onSyncComplete?: (mergedCount: number) => void;
}

function createRelaySessionId(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function getNowUnixSec(): number {
  return Math.floor(new Date().getTime() / 1000);
}

export function SyncModal({ visible, onClose, onSyncComplete }: SyncModalProps) {
  const { colors } = useAppTheme();
  const {
    trackedItems,
    deletedItems,
    importTrackedItems,
    triggerHaptic,
    showSeasonEpisodeImages,
    setShowSeasonEpisodeImages,
    showActorImages,
    setShowActorImages,
    showAllCast,
    setShowAllCast,
    showSeasonSpecials,
    setShowSeasonSpecials,
    sizingConfig,
    setSizingConfig,
    hapticIntensity,
    setHapticIntensity,
    dateFormat,
    setDateFormat,
  } = useMedia();

  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const modalPaddingScale = getModalPaddingScale(sizingConfig?.modalPaddingSize);
  const isTablet = windowWidth >= 720;
  const [keyboardHeight, setKeyboardHeight] = useState(0);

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

  // Navigation tab
  const [activeTab, setActiveTab] = useState<'send' | 'receive'>('send');

  // Send state
  const [sendMode, setSendMode] = useState<'relay' | 'offline'>('relay');
  const [syncCode, setSyncCode] = useState<string>(generateSyncCode());
  const [isRelayPublishing, setIsRelayPublishing] = useState<boolean>(false);
  const [relayPublished, setRelayPublished] = useState<boolean>(false);
  const [relayPublishError, setRelayPublishError] = useState<string | null>(null);
  const [relayRetryNonce, setRelayRetryNonce] = useState<number>(0);
  const [handshakeStatus, setHandshakeStatus] = useState<
    'idle' | 'listening' | 'receiving' | 'sending_changes' | 'completed'
  >('idle');
  const [handshakeSummary, setHandshakeSummary] = useState<{
    totalCount: number;
    added: number;
    updated: number;
    removed: number;
    mode: 'merge' | 'replace';
    replaceSentCount?: number;
  } | null>(null);
  const publishedCodeRef = useRef<string | null>(null);
  const sendSessionRef = useRef<number>(0);
  const relaySessionIdRef = useRef<string>('');
  const relayStartUnixSecRef = useRef<number>(0);
  const handshakeHandledRef = useRef<boolean>(false);
  const trackedItemsRef = useRef(trackedItems);
  const deletedItemsRef = useRef<DeletedItemsMap>(deletedItems);

  useEffect(() => {
    trackedItemsRef.current = trackedItems;
  }, [trackedItems]);

  useEffect(() => {
    deletedItemsRef.current = deletedItems;
  }, [deletedItems]);

  // Offline QR chunks derived from current payload
  const [activeChunkIndex, setActiveChunkIndex] = useState<number>(0);
  const chunkTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Receive state
  const [receiveInputCode, setReceiveInputCode] = useState<string>('');
  const [isRelayFetching, setIsRelayFetching] = useState<boolean>(false);
  const [receiveError, setReceiveError] = useState<string | null>(null);

  // Camera scanner state
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [permission, requestPermission] = useCameraPermissions();
  const [torchOn, setTorchOn] = useState<boolean>(false);

  // Chunk collector for offline animated QRs
  const [, setCollectedChunks] = useState<Map<number, string>>(new Map());
  const [chunkCollectionProgress, setChunkCollectionProgress] = useState<{
    total: number;
    collected: number;
  } | null>(null);

  // Diff & review state
  const [pendingManifest, setPendingManifest] = useState<SyncManifestPayload | null>(null);
  const [pendingPayload, setPendingPayload] = useState<SyncPayload | null>(null);
  const [diffSummary, setDiffSummary] = useState<SyncDiffSummary | null>(null);
  const [pendingSource, setPendingSource] = useState<'relay' | 'offline' | null>(null);
  const [pendingRelayCode, setPendingRelayCode] = useState<string | null>(null);
  const [isApplyingSync, setIsApplyingSync] = useState<boolean>(false);
  const [syncStepMessage, setSyncStepMessage] = useState<string | null>(null);

  const currentSettingsPayload = useMemo<SyncSettingsPayload>(
    () => ({
      showSeasonEpisodeImages,
      showActorImages,
      showAllCast,
      showSeasonSpecials,
      sizingConfig,
      hapticIntensity,
      dateFormat,
    }),
    [
      showSeasonEpisodeImages,
      showActorImages,
      showAllCast,
      showSeasonSpecials,
      sizingConfig,
      hapticIntensity,
      dateFormat,
    ]
  );

  // Full payload used for Offline QR mode
  const currentPayload = useMemo(() => {
    return buildSyncPayload(trackedItems, currentSettingsPayload, undefined, deletedItems);
  }, [trackedItems, currentSettingsPayload, deletedItems]);

  const currentManifestRef = useRef<SyncManifestPayload | null>(null);
  useEffect(() => {
    currentManifestRef.current = buildSyncManifestPayload(
      trackedItems,
      deletedItems,
      currentSettingsPayload
    );
  }, [trackedItems, deletedItems, currentSettingsPayload]);

  // Compute offline QR chunks
  const qrChunks = useMemo<ChunkPayload[]>(() => {
    if (visible && activeTab === 'send' && sendMode === 'offline') {
      try {
        const compressed = compressPayloadForQr(currentPayload);
        return createQrChunks(compressed, 1300);
      } catch (err) {
        console.error('Failed to create QR chunks', err);
        return [];
      }
    }
    return [];
  }, [visible, activeTab, sendMode, currentPayload]);

  // Publish compact Option B manifest when entering Send Relay mode or regenerating code
  useEffect(() => {
    if (!visible || activeTab !== 'send' || sendMode !== 'relay') {
      return;
    }

    const publishKey = `${syncCode}_${relayRetryNonce}`;
    if (publishedCodeRef.current === publishKey) {
      return;
    }

    let isCancelled = false;
    const sessionId = sendSessionRef.current;

    const timer = setTimeout(() => {
      if (isCancelled || sendSessionRef.current !== sessionId) return;
      publishedCodeRef.current = publishKey;
      handshakeHandledRef.current = false;
      setIsRelayPublishing(true);
      setRelayPublished(false);
      setRelayPublishError(null);
      setHandshakeStatus('idle');
      setHandshakeSummary(null);

      const activeRelaySessionId = createRelaySessionId();
      relaySessionIdRef.current = activeRelaySessionId;
      relayStartUnixSecRef.current = getNowUnixSec() - 5;

      const baseManifest =
        currentManifestRef.current ||
        buildSyncManifestPayload(
          trackedItemsRef.current,
          deletedItemsRef.current,
          currentSettingsPayload,
          undefined,
          activeRelaySessionId
        );
      const manifest: SyncManifestPayload = {
        ...baseManifest,
        sessionId: activeRelaySessionId,
      };

      void sendRelayManifest(syncCode, manifest).then((res) => {
        if (isCancelled || sendSessionRef.current !== sessionId) return;
        setIsRelayPublishing(false);
        if (res.success) {
          setRelayPublished(true);
          setHandshakeStatus('listening');
        } else {
          publishedCodeRef.current = null;
          setRelayPublishError(res.error || 'Failed to connect to relay');
        }
      });
    }, 0);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [visible, activeTab, sendMode, syncCode, relayRetryNonce, currentSettingsPayload]);

  // Two-way handshake listener: polls Channel 2 (_reply) and handles two-way sync or legacy reply.
  // Deliberately excludes handshakeStatus from deps so UI state transitions never cancel in-flight saves.
  useEffect(() => {
    if (!visible || activeTab !== 'send' || sendMode !== 'relay' || !relayPublished) {
      return;
    }

    let isCancelled = false;
    let inFlight = false;
    const sessionId = sendSessionRef.current;

    const intervalId = setInterval(() => {
      if (isCancelled || inFlight || handshakeHandledRef.current) return;
      if (sendSessionRef.current !== sessionId) return;
      inFlight = true;

      void (async () => {
        try {
          const res = await pollRelayReply(syncCode, 8000, {
            sinceUnixSec: relayStartUnixSecRef.current || undefined,
            expectedSessionId: relaySessionIdRef.current || undefined,
          });
          if (isCancelled || sendSessionRef.current !== sessionId || handshakeHandledRef.current) {
            return;
          }
          if (!res.found) return;

          handshakeHandledRef.current = true;
          clearInterval(intervalId);
          setHandshakeStatus('receiving');

          const currentLocal = trackedItemsRef.current;
          const currentDeleted = deletedItemsRef.current;

          if (res.kind === 'sync_request' && res.request) {
            const req = res.request;

            if (req.mode === 'replace') {
              const localMap = new Map<string, TrackedItem>();
              for (const item of currentLocal) {
                localMap.set(`${item.mediaType}_${item.id}`, item);
              }
              const itemsForB: TrackedItem[] = [];
              for (const key of req.needKeys) {
                const found = localMap.get(key);
                if (found) itemsForB.push(found);
              }

              if (itemsForB.length > 0 || req.needKeys.length > 0) {
                setHandshakeStatus('sending_changes');
                await sendRelayChangesResponse(syncCode, {
                  app: 'BingeLog',
                  kind: 'sync_response',
                  version: '0.46.1',
                  timestamp: new Date().toISOString(),
                  sessionId: req.sessionId || relaySessionIdRef.current,
                  itemsForB,
                  deletedItems: currentDeleted,
                });
              }

              if (sendSessionRef.current !== sessionId) return;
              triggerHaptic('success');
              setHandshakeSummary({
                totalCount: currentLocal.length,
                added: 0,
                updated: 0,
                removed: 0,
                mode: 'replace',
                replaceSentCount: itemsForB.length,
              });
              setHandshakeStatus('completed');
              return;
            }

            // Two-Way Merge
            const diffBefore = compareLibraries(
              currentLocal,
              req.itemsForA,
              currentDeleted,
              req.deletedItems
            );
            const mergedResult = mergeLibrariesWithDeletions(
              currentLocal,
              currentDeleted,
              req.itemsForA,
              req.deletedItems
            );

            const mergedMap = new Map<string, TrackedItem>();
            for (const item of mergedResult.items) {
              mergedMap.set(`${item.mediaType}_${item.id}`, item);
            }

            await importTrackedItems(mergedResult.items, 'replace', mergedResult.deletedItems);

            if (req.needKeys.length > 0 || req.itemsForA.length > 0) {
              const itemsForB: TrackedItem[] = [];
              for (const key of req.needKeys) {
                const resolved = mergedMap.get(key);
                if (resolved) itemsForB.push(resolved);
              }
              setHandshakeStatus('sending_changes');
              await sendRelayChangesResponse(syncCode, {
                app: 'BingeLog',
                kind: 'sync_response',
                version: '0.46.1',
                timestamp: new Date().toISOString(),
                sessionId: req.sessionId || relaySessionIdRef.current,
                itemsForB,
                deletedItems: mergedResult.deletedItems,
              });
            }

            if (sendSessionRef.current !== sessionId) return;

            triggerHaptic('success');
            setHandshakeSummary({
              totalCount: mergedResult.items.length,
              added: diffBefore.newItemsCount,
              updated: diffBefore.updatedItemsCount,
              removed: mergedResult.removedCount,
              mode: 'merge',
            });
            setHandshakeStatus('completed');
            if (onSyncComplete) {
              onSyncComplete(mergedResult.items.length);
            }
            return;
          }

          if (res.kind === 'full' && res.payload) {
            const diff = compareLibraries(
              currentLocal,
              res.payload.trackedItems,
              currentDeleted,
              res.payload.deletedItems || {}
            );
            const mergedResult = mergeLibrariesWithDeletions(
              currentLocal,
              currentDeleted,
              res.payload.trackedItems,
              res.payload.deletedItems || {}
            );

            await importTrackedItems(mergedResult.items, 'replace', mergedResult.deletedItems);
            if (sendSessionRef.current !== sessionId) return;

            triggerHaptic('success');
            setHandshakeSummary({
              totalCount: mergedResult.items.length,
              added: diff.newItemsCount,
              updated: diff.updatedItemsCount,
              removed: mergedResult.removedCount,
              mode: 'merge',
            });
            setHandshakeStatus('completed');
            if (onSyncComplete) {
              onSyncComplete(mergedResult.items.length);
            }
          }
        } catch (err) {
          console.error('Handshake reply check failed', err);
          handshakeHandledRef.current = false;
        } finally {
          inFlight = false;
        }
      })();
    }, 2000);

    return () => {
      isCancelled = true;
      clearInterval(intervalId);
    };
  }, [visible, activeTab, sendMode, relayPublished, syncCode, importTrackedItems, triggerHaptic, onSyncComplete]);

  // Cycle animated QR chunks if multi-frame
  useEffect(() => {
    if (chunkTimerRef.current) {
      clearInterval(chunkTimerRef.current);
      chunkTimerRef.current = null;
    }

    if (visible && activeTab === 'send' && sendMode === 'offline' && qrChunks.length > 1) {
      chunkTimerRef.current = setInterval(() => {
        setActiveChunkIndex((prev) => (prev + 1) % qrChunks.length);
      }, 350);
    }

    return () => {
      if (chunkTimerRef.current) {
        clearInterval(chunkTimerRef.current);
      }
    };
  }, [visible, activeTab, sendMode, qrChunks]);

  // Handle regenerating pairing code
  const handleRegenerateCode = () => {
    triggerHaptic('selection');
    sendSessionRef.current += 1;
    relaySessionIdRef.current = createRelaySessionId();
    relayStartUnixSecRef.current = getNowUnixSec();
    handshakeHandledRef.current = false;
    publishedCodeRef.current = null;
    setHandshakeStatus('idle');
    setHandshakeSummary(null);
    setRelayPublished(false);
    setRelayPublishError(null);
    setSyncCode(generateSyncCode());
  };

  // Auto-format 6-digit sync code with dash after 3rd character
  const handleCodeChange = (text: string) => {
    const clean = text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (clean.length > 3) {
      setReceiveInputCode(`${clean.slice(0, 3)}-${clean.slice(3)}`);
    } else {
      setReceiveInputCode(clean);
    }
  };

  // Handle manual 6-digit code fetch
  const handleFetchByCode = async () => {
    const clean = normalizeSyncCode(receiveInputCode);
    if (clean.length < 5) {
      triggerHaptic('warning');
      setReceiveError('Please enter a valid 6-digit sync code.');
      return;
    }

    triggerHaptic('selection');
    setIsRelayFetching(true);
    setReceiveError(null);

    const res = await fetchRelayInitial(clean);
    setIsRelayFetching(false);

    if (res.success && res.kind === 'manifest' && res.manifest) {
      triggerHaptic('success');
      handleManifestReceived(res.manifest, clean);
    } else if (res.success && res.kind === 'full' && res.payload) {
      triggerHaptic('success');
      handlePayloadReceived(res.payload, 'relay', clean);
    } else {
      triggerHaptic('error');
      setReceiveError(res.error || 'Could not fetch library. Check code and retry.');
    }
  };

  // Launch camera scanner
  const handleStartScanning = async () => {
    triggerHaptic('selection');
    if (!permission || !permission.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        Alert.alert(
          'Camera Permission Required',
          'Camera access is needed to scan sync QR codes. You can also manually type the 6-digit code instead.'
        );
        return;
      }
    }
    setCollectedChunks(new Map());
    setChunkCollectionProgress(null);
    setIsScanning(true);
  };

  // Parse scanned barcode data
  const handleBarcodeScanned = async (scannedData: string) => {
    if (!scannedData || !isScanning) return;

    // 1. Instant Relay QR: bingelog-relay://<code>
    if (scannedData.startsWith('bingelog-relay://')) {
      const code = normalizeSyncCode(scannedData.replace('bingelog-relay://', '').trim());
      setIsScanning(false);
      triggerHaptic('selection');
      setIsRelayFetching(true);
      setReceiveError(null);

      const res = await fetchRelayInitial(code);
      setIsRelayFetching(false);
      if (res.success && res.kind === 'manifest' && res.manifest) {
        triggerHaptic('success');
        handleManifestReceived(res.manifest, code);
      } else if (res.success && res.kind === 'full' && res.payload) {
        triggerHaptic('success');
        handlePayloadReceived(res.payload, 'relay', code);
      } else {
        triggerHaptic('error');
        setReceiveError(res.error || 'Failed to download sync data from scanned QR.');
      }
      return;
    }

    // 2. Offline Single-frame QR: bingelog-offline://<compressed>
    if (scannedData.startsWith('bingelog-offline://')) {
      const data = scannedData.replace('bingelog-offline://', '');
      const payload = decompressQrPayload(data);
      if (payload) {
        setIsScanning(false);
        triggerHaptic('success');
        handlePayloadReceived(payload, 'offline', null);
      } else {
        triggerHaptic('error');
        setReceiveError('Scanned QR code could not be decompressed.');
      }
      return;
    }

    // 3. Offline Multi-frame Chunk: bingelog-chunk://<id>/<idx>/<total>/<data>
    if (scannedData.startsWith('bingelog-chunk://')) {
      const withoutPrefix = scannedData.replace('bingelog-chunk://', '');
      const parts = withoutPrefix.split('/');
      if (parts.length >= 4) {
        const idx = parseInt(parts[1], 10);
        const total = parseInt(parts[2], 10);
        const chunkData = parts.slice(3).join('/');

        setCollectedChunks((prev) => {
          const next = new Map(prev);
          next.set(idx, chunkData);

          setChunkCollectionProgress({
            total,
            collected: next.size,
          });

          // All chunks collected!
          if (next.size === total) {
            triggerHaptic('success');
            setIsScanning(false);

            let fullCompressed = '';
            for (let i = 1; i <= total; i++) {
              fullCompressed += next.get(i) || '';
            }

            const payload = decompressQrPayload(fullCompressed);
            if (payload) {
              handlePayloadReceived(payload, 'offline', null);
            } else {
              setReceiveError('Multi-frame QR could not be reconstructed.');
            }
          } else {
            triggerHaptic('selection');
          }

          return next;
        });
      }
    }
  };

  // Inspect incoming manifest and show diff
  const handleManifestReceived = (
    manifest: SyncManifestPayload,
    relayCode: string
  ) => {
    setPendingManifest(manifest);
    setPendingPayload(null);
    setPendingSource('relay');
    setPendingRelayCode(relayCode);
    const diff = compareManifestWithLocal(trackedItems, deletedItems, manifest);
    setDiffSummary(diff);
  };

  // Inspect incoming full payload (Offline QR or legacy relay) and show diff
  const handlePayloadReceived = (
    payload: SyncPayload,
    source: 'relay' | 'offline',
    relayCode: string | null
  ) => {
    setPendingPayload(payload);
    setPendingManifest(null);
    setPendingSource(source);
    setPendingRelayCode(relayCode);
    const diff = compareLibraries(
      trackedItems,
      payload.trackedItems,
      deletedItems,
      payload.deletedItems || {}
    );
    setDiffSummary(diff);
  };

  const waitForChangesResponse = async (
    code: string,
    expectedSessionId?: string,
    sinceUnixSec?: number
  ): Promise<SyncChangesResponsePayload> => {
    const maxAttempts = 24;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const res = await pollRelayChangesResponse(code, 10000, {
        expectedSessionId,
        sinceUnixSec,
      });
      if (res.found && res.response) {
        return res.response;
      }
      if (res.error) {
        throw new Error(res.error);
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    throw new Error('Timed out waiting for the other device to send changed items.');
  };

  const applyIncomingSettings = (settings?: SyncSettingsPayload) => {
    if (!settings) return;
    if (typeof settings.showSeasonEpisodeImages === 'boolean') {
      void setShowSeasonEpisodeImages(settings.showSeasonEpisodeImages);
    }
    if (typeof settings.showActorImages === 'boolean') {
      void setShowActorImages(settings.showActorImages);
    }
    if (typeof settings.showAllCast === 'boolean') {
      void setShowAllCast(settings.showAllCast);
    }
    if (typeof settings.showSeasonSpecials === 'boolean') {
      void setShowSeasonSpecials(settings.showSeasonSpecials);
    }
    if (settings.sizingConfig) {
      void setSizingConfig(settings.sizingConfig);
    }
    if (settings.hapticIntensity) {
      void setHapticIntensity(settings.hapticIntensity);
    }
    if (settings.dateFormat) {
      void setDateFormat(settings.dateFormat);
    }
  };

  // Apply merge (Two-Way Sync over Instant Relay, or Offline QR / legacy merge)
  const handleConfirmMerge = async () => {
    if (!pendingManifest && !pendingPayload) return;
    setIsApplyingSync(true);
    setSyncStepMessage('Preparing sync...');
    triggerHaptic('impact');

    try {
      // 1. Two-Way Sync over Instant Relay
      if (pendingManifest && pendingRelayCode && diffSummary) {
        const needKeys = diffSummary.needKeysForMerge || [];
        const itemsForA = diffSummary.itemsForA || [];

        setSyncStepMessage(
          itemsForA.length > 0
            ? `Sending ${itemsForA.length} changed ${itemsForA.length === 1 ? 'item' : 'items'}...`
            : 'Connecting with other device...'
        );

        const reqSentUnixSec = getNowUnixSec() - 5;
        const reqRes = await sendRelayChangesRequest(pendingRelayCode, {
          app: 'BingeLog',
          kind: 'sync_request',
          version: '0.46.1',
          timestamp: new Date().toISOString(),
          sessionId: pendingManifest.sessionId,
          mode: 'merge',
          needKeys,
          itemsForA,
          deletedItems,
        });

        if (!reqRes.success) {
          throw new Error(reqRes.error || 'Failed to send sync changes.');
        }

        let itemsForB: TrackedItem[] = [];
        let responseDeleted: DeletedItemsMap = pendingManifest.deletedItems || {};

        if (needKeys.length > 0 || itemsForA.length > 0) {
          setSyncStepMessage(
            needKeys.length > 0
              ? `Receiving ${needKeys.length} changed ${needKeys.length === 1 ? 'item' : 'items'}...`
              : 'Waiting for other device confirmation...'
          );
          const changesRes = await waitForChangesResponse(
            pendingRelayCode,
            pendingManifest.sessionId,
            reqSentUnixSec
          );
          itemsForB = changesRes.itemsForB || [];
          responseDeleted = mergeDeletedItems(
            pendingManifest.deletedItems,
            changesRes.deletedItems
          );
        }

        setSyncStepMessage('Saving merged library...');
        const mergedResult = mergeLibrariesWithDeletions(
          trackedItems,
          deletedItems,
          itemsForB,
          responseDeleted
        );

        await importTrackedItems(mergedResult.items, 'replace', mergedResult.deletedItems);

        triggerHaptic('success');
        const removedPart =
          mergedResult.removedCount > 0 ? ` (${mergedResult.removedCount} removed)` : '';
        Alert.alert(
          'Two-Way Sync Complete!',
          `Two-way sync finished. Both devices now match with ${mergedResult.items.length} tracked items${removedPart}.`,
          [
            {
              text: 'Great',
              onPress: () => {
                if (onSyncComplete) onSyncComplete(mergedResult.items.length);
                handleClose();
              },
            },
          ]
        );
        return;
      }

      // 2. Offline QR or Legacy Relay Full Payload Merge
      if (!pendingPayload) return;

      const mergedResult = mergeLibrariesWithDeletions(
        trackedItems,
        deletedItems,
        pendingPayload.trackedItems,
        pendingPayload.deletedItems || {}
      );
      await importTrackedItems(mergedResult.items, 'replace', mergedResult.deletedItems);

      let relayReplyFailed = false;
      const isTwoWayRelay = pendingSource === 'relay' && Boolean(pendingRelayCode);

      if (isTwoWayRelay && pendingRelayCode) {
        setSyncStepMessage('Sending combined library back...');
        const replyPayload = buildSyncPayload(
          mergedResult.items,
          undefined,
          undefined,
          mergedResult.deletedItems
        );
        const replyRes = await sendRelayReply(pendingRelayCode, replyPayload);
        if (!replyRes.success) {
          relayReplyFailed = true;
        }
      }

      triggerHaptic('success');
      if (isTwoWayRelay && !relayReplyFailed) {
        Alert.alert(
          'Two-Way Sync Complete!',
          `Merged ${pendingPayload.itemCount} items locally and sent the combined library (${mergedResult.items.length} items) back to the other device.`,
          [
            {
              text: 'Great',
              onPress: () => {
                if (onSyncComplete) onSyncComplete(mergedResult.items.length);
                handleClose();
              },
            },
          ]
        );
      } else if (isTwoWayRelay && relayReplyFailed) {
        Alert.alert(
          'Merged Locally',
          `Merged into ${mergedResult.items.length} items on this device, but sending the return library back failed. Run Receive on the other device if needed.`,
          [
            {
              text: 'OK',
              onPress: () => {
                if (onSyncComplete) onSyncComplete(mergedResult.items.length);
                handleClose();
              },
            },
          ]
        );
      } else {
        Alert.alert(
          'Sync Complete!',
          `Successfully merged ${pendingPayload.itemCount} items into your library. You now have ${mergedResult.items.length} tracked items.`,
          [
            {
              text: 'Great',
              onPress: () => {
                if (onSyncComplete) onSyncComplete(mergedResult.items.length);
                handleClose();
              },
            },
          ]
        );
      }
    } catch (e) {
      console.error('Failed to merge sync items', e);
      triggerHaptic('error');
      const msg =
        e instanceof Error && e.message
          ? e.message
          : 'An error occurred while saving the synced library.';
      Alert.alert('Merge Failed', msg);
    } finally {
      setIsApplyingSync(false);
      setSyncStepMessage(null);
    }
  };

  // Replace entire library (Instant Relay two-way replace or Offline QR / legacy replace)
  const handleConfirmReplace = async () => {
    if (!pendingManifest && !pendingPayload) return;
    const incomingCount = pendingManifest
      ? pendingManifest.itemCount
      : pendingPayload!.itemCount;

    Alert.alert(
      'Replace Entire Library?',
      `This will completely replace your current library (${trackedItems.length} items) with the incoming library (${incomingCount} items). This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Replace All',
          style: 'destructive',
          onPress: async () => {
            setIsApplyingSync(true);
            setSyncStepMessage('Preparing replace...');
            triggerHaptic('impact');
            try {
              if (pendingManifest && pendingRelayCode && diffSummary) {
                const needKeys = diffSummary.needKeysForReplace || [];
                const needSet = new Set(needKeys);
                const manifestKeySet = new Set(pendingManifest.manifest.map((e) => e.key));

                setSyncStepMessage(
                  needKeys.length > 0
                    ? `Requesting ${needKeys.length} changed ${needKeys.length === 1 ? 'item' : 'items'}...`
                    : 'Confirming replace...'
                );

                const reqSentUnixSec = getNowUnixSec() - 5;
                const reqRes = await sendRelayChangesRequest(pendingRelayCode, {
                  app: 'BingeLog',
                  kind: 'sync_request',
                  version: '0.46.1',
                  timestamp: new Date().toISOString(),
                  sessionId: pendingManifest.sessionId,
                  mode: 'replace',
                  needKeys,
                  itemsForA: [],
                  deletedItems: {},
                });

                if (!reqRes.success) {
                  throw new Error(reqRes.error || 'Failed to request items for replace.');
                }

                let fetchedItems: TrackedItem[] = [];
                let finalDeleted = pendingManifest.deletedItems || {};

                if (needKeys.length > 0) {
                  setSyncStepMessage(
                    `Receiving ${needKeys.length} ${needKeys.length === 1 ? 'item' : 'items'}...`
                  );
                  const changesRes = await waitForChangesResponse(
                    pendingRelayCode,
                    pendingManifest.sessionId,
                    reqSentUnixSec
                  );
                  fetchedItems = changesRes.itemsForB || [];
                  if (changesRes.deletedItems) {
                    finalDeleted = changesRes.deletedItems;
                  }
                }

                // Keep identical local items that match the other device's manifest + insert changed items
                const retainedLocal = trackedItems.filter((item) => {
                  const key = `${item.mediaType}_${item.id}`;
                  return manifestKeySet.has(key) && !needSet.has(key);
                });
                const finalItems = [...retainedLocal, ...fetchedItems];

                setSyncStepMessage('Saving library...');
                await importTrackedItems(finalItems, 'replace', finalDeleted);
                applyIncomingSettings(pendingManifest.settings);

                triggerHaptic('success');
                Alert.alert(
                  'Library Replaced',
                  `Your library has been overwritten with the ${finalItems.length} synced items.`,
                  [
                    {
                      text: 'OK',
                      onPress: () => {
                        if (onSyncComplete) onSyncComplete(finalItems.length);
                        handleClose();
                      },
                    },
                  ]
                );
                return;
              }

              if (!pendingPayload) return;

              await importTrackedItems(
                pendingPayload.trackedItems,
                'replace',
                pendingPayload.deletedItems
              );
              applyIncomingSettings(pendingPayload.settings);

              triggerHaptic('success');
              Alert.alert(
                'Library Replaced',
                `Your library has been overwritten with the ${pendingPayload.trackedItems.length} synced items.`,
                [
                  {
                    text: 'OK',
                    onPress: () => {
                      if (onSyncComplete) onSyncComplete(pendingPayload.trackedItems.length);
                      handleClose();
                    },
                  },
                ]
              );
            } catch (err) {
              triggerHaptic('error');
              const msg =
                err instanceof Error && err.message
                  ? err.message
                  : 'Failed to replace library.';
              Alert.alert('Error', msg);
            } finally {
              setIsApplyingSync(false);
              setSyncStepMessage(null);
            }
          },
        },
      ]
    );
  };

  // Reset modal state
  const handleClose = () => {
    sendSessionRef.current += 1;
    relaySessionIdRef.current = createRelaySessionId();
    relayStartUnixSecRef.current = getNowUnixSec();
    handshakeHandledRef.current = false;
    publishedCodeRef.current = null;
    setSyncCode(generateSyncCode());
    setIsScanning(false);
    setPendingManifest(null);
    setPendingPayload(null);
    setDiffSummary(null);
    setPendingSource(null);
    setPendingRelayCode(null);
    setSyncStepMessage(null);
    setHandshakeStatus('idle');
    setHandshakeSummary(null);
    setRelayPublished(false);
    setRelayPublishError(null);
    setReceiveError(null);
    setCollectedChunks(new Map());
    setChunkCollectionProgress(null);
    onClose();
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={handleClose}>
      <View style={styles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => {
            if (keyboardHeight > 0) {
              Keyboard.dismiss();
            } else {
              handleClose();
            }
          }}
        />
        <View
          style={[
            styles.dialogSheet,
            {
              backgroundColor: colors.background,
              borderColor: colors.cardBorder,
              marginBottom: keyboardHeight,
              maxHeight: keyboardHeight > 0
                ? Math.max(280, windowHeight - keyboardHeight - 30)
                : isTablet
                ? '85%'
                : '90%',
            },
          ]}>
          {/* Header */}
          <View style={[styles.headerRow, { borderBottomColor: colors.cardBorder }]}>
            <View style={styles.headerLeft}>
              <Ionicons name="sync-circle-outline" size={24} color={colors.primary} />
              <View>
                <Text style={[styles.sheetTitle, { color: colors.text }]}>Device-to-Device Sync</Text>
                <Text style={[styles.sheetSub, { color: colors.textSecondary }]}>
                  Sync your watchlist between devices
                </Text>
              </View>
            </View>

            <Pressable style={styles.closeBtn} onPress={handleClose}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>

          {/* Review Diff Modal Sub-view */}
          {(pendingManifest || pendingPayload) && diffSummary ? (
            <ScrollView
              contentContainerStyle={[styles.scrollContent, { padding: Math.round(18 * modalPaddingScale), paddingBottom: 40 }]}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled">
              <View style={[styles.reviewCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                <View style={styles.reviewHeaderRow}>
                  <Ionicons name="checkmark-done-circle" size={28} color={colors.primary} />
                  <View style={{ flex: 1, marginLeft: 10 }}>
                    <Text style={[styles.reviewTitle, { color: colors.text }]}>
                      {pendingManifest ? 'Ready to Sync' : 'Library Received!'}
                    </Text>
                    <Text style={[styles.reviewSub, { color: colors.textSecondary }]}>
                      From {(pendingManifest || pendingPayload)?.deviceLabel || 'Other Device'} •{' '}
                      {(pendingManifest || pendingPayload)?.itemCount || 0} items
                    </Text>
                  </View>
                </View>

                <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 12 }]} />

                {/* Diff Stats */}
                <View style={styles.diffStatsRow}>
                  <View style={[styles.diffStatBox, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                    <Text style={[styles.diffStatNumber, { color: colors.success }]}>
                      +{diffSummary.newItemsCount}
                    </Text>
                    <Text style={[styles.diffStatLabel, { color: colors.textSecondary }]}>New Titles</Text>
                  </View>

                  <View style={[styles.diffStatBox, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                    <Text style={[styles.diffStatNumber, { color: colors.primary }]}>
                      {diffSummary.updatedItemsCount}
                    </Text>
                    <Text style={[styles.diffStatLabel, { color: colors.textSecondary }]}>Updated</Text>
                  </View>

                  {diffSummary.removedItemsCount > 0 && (
                    <View style={[styles.diffStatBox, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                      <Text style={[styles.diffStatNumber, { color: '#ef4444' }]}>
                        -{diffSummary.removedItemsCount}
                      </Text>
                      <Text style={[styles.diffStatLabel, { color: colors.textSecondary }]}>Removed</Text>
                    </View>
                  )}

                  <View style={[styles.diffStatBox, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                    <Text style={[styles.diffStatNumber, { color: colors.textMuted }]}>
                      {diffSummary.unchangedItemsCount}
                    </Text>
                    <Text style={[styles.diffStatLabel, { color: colors.textSecondary }]}>Identical</Text>
                  </View>
                </View>

                {pendingSource === 'relay' && (
                  <View style={[styles.twoWayInfoPill, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}>
                    <Ionicons name="swap-horizontal" size={15} color={colors.primary} />
                    <Text style={[styles.twoWayInfoText, { color: colors.primary }]}>
                      {(diffSummary.sendingBackNewCount || 0) +
                        (diffSummary.sendingBackUpdatedCount || 0) +
                        (diffSummary.sendingBackRemovedCount || 0) >
                      0
                        ? `Two-Way Sync: will also send +${diffSummary.sendingBackNewCount || 0} new, ${diffSummary.sendingBackUpdatedCount || 0} updated${
                            (diffSummary.sendingBackRemovedCount || 0) > 0
                              ? `, and -${diffSummary.sendingBackRemovedCount} removed`
                              : ''
                          } to the other device.`
                        : 'Two-Way Sync: both devices will be updated automatically.'}
                    </Text>
                  </View>
                )}

                {/* Sample diff items preview */}
                {diffSummary.newItemsTitles.length > 0 && (
                  <View style={styles.diffPreviewSection}>
                    <Text style={[styles.diffPreviewHeading, { color: colors.text }]}>New Items Being Added:</Text>
                    <Text style={[styles.diffPreviewList, { color: colors.textSecondary }]} numberOfLines={3}>
                      {diffSummary.newItemsTitles.slice(0, 6).join(', ')}
                      {diffSummary.newItemsTitles.length > 6 ? ` and ${diffSummary.newItemsTitles.length - 6} more...` : ''}
                    </Text>
                  </View>
                )}

                {diffSummary.updatedItemsTitles.length > 0 && (
                  <View style={styles.diffPreviewSection}>
                    <Text style={[styles.diffPreviewHeading, { color: colors.text }]}>Updated Progress:</Text>
                    <Text style={[styles.diffPreviewList, { color: colors.textSecondary }]} numberOfLines={3}>
                      {diffSummary.updatedItemsTitles.slice(0, 6).join(', ')}
                      {diffSummary.updatedItemsTitles.length > 6 ? ` and ${diffSummary.updatedItemsTitles.length - 6} more...` : ''}
                    </Text>
                  </View>
                )}

                {diffSummary.removedItemsTitles.length > 0 && (
                  <View style={styles.diffPreviewSection}>
                    <Text style={[styles.diffPreviewHeading, { color: '#ef4444' }]}>
                      Deleted Elsewhere (Being Removed):
                    </Text>
                    <Text style={[styles.diffPreviewList, { color: colors.textSecondary }]} numberOfLines={3}>
                      {diffSummary.removedItemsTitles.slice(0, 6).join(', ')}
                      {diffSummary.removedItemsTitles.length > 6 ? ` and ${diffSummary.removedItemsTitles.length - 6} more...` : ''}
                    </Text>
                  </View>
                )}

                {/* Actions */}
                <View style={styles.actionButtonsContainer}>
                  <Pressable
                    style={[styles.primaryActionBtn, { backgroundColor: colors.primary }]}
                    onPress={handleConfirmMerge}
                    disabled={isApplyingSync}>
                    {isApplyingSync ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <ActivityIndicator size="small" color="#ffffff" />
                        {syncStepMessage ? (
                          <Text style={styles.primaryActionBtnText}>{syncStepMessage}</Text>
                        ) : null}
                      </View>
                    ) : (
                      <>
                        <Ionicons
                          name={pendingSource === 'relay' ? 'sync-outline' : 'git-merge-outline'}
                          size={18}
                          color="#ffffff"
                        />
                        <Text style={styles.primaryActionBtnText}>
                          {pendingSource === 'relay' ? 'Sync & Merge Both Devices' : 'Merge with My Library'}
                        </Text>
                      </>
                    )}
                  </Pressable>

                  <Pressable
                    style={[styles.secondaryActionBtn, { borderColor: colors.cardBorder, backgroundColor: colors.inputBg }]}
                    onPress={handleConfirmReplace}
                    disabled={isApplyingSync}>
                    <Ionicons name="swap-horizontal-outline" size={16} color={colors.textSecondary} />
                    <Text style={[styles.secondaryActionBtnText, { color: colors.textSecondary }]}>
                      Replace My Entire Library
                    </Text>
                  </Pressable>

                  <Pressable
                    style={[styles.cancelReviewBtn]}
                    disabled={isApplyingSync}
                    onPress={() => {
                      setPendingManifest(null);
                      setPendingPayload(null);
                      setDiffSummary(null);
                      setPendingSource(null);
                      setPendingRelayCode(null);
                      setSyncStepMessage(null);
                    }}>
                    <Text style={[styles.cancelReviewBtnText, { color: colors.textMuted }]}>Cancel</Text>
                  </Pressable>
                </View>
              </View>
            </ScrollView>
          ) : isScanning ? (
            /* ============================================================== */
            /* CAMERA SCANNER SCREEN */
            /* ============================================================== */
            <View style={styles.scannerContainer}>
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                enableTorch={torchOn}
                barcodeScannerSettings={{
                  barcodeTypes: ['qr'],
                }}
                onBarcodeScanned={(result) => handleBarcodeScanned(result.data)}
              />

              {/* Reticle Overlay */}
              <View style={styles.reticleOverlay}>
                <View style={styles.reticleBox}>
                  <View style={[styles.corner, styles.cornerTL, { borderColor: colors.primary }]} />
                  <View style={[styles.corner, styles.cornerTR, { borderColor: colors.primary }]} />
                  <View style={[styles.corner, styles.cornerBL, { borderColor: colors.primary }]} />
                  <View style={[styles.corner, styles.cornerBR, { borderColor: colors.primary }]} />
                </View>

                {chunkCollectionProgress ? (
                  <View style={[styles.chunkProgressPill, { backgroundColor: 'rgba(0,0,0,0.85)', borderColor: colors.primary }]}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={[styles.chunkProgressText, { color: '#ffffff' }]}>
                      Capturing offline frame {chunkCollectionProgress.collected} of {chunkCollectionProgress.total}...
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.scannerInstructions}>
                    Point camera at other device&apos;s QR code
                  </Text>
                )}
              </View>

              {/* Bottom camera controls */}
              <View style={styles.scannerControlsRow}>
                <Pressable
                  style={[styles.scannerIconBtn, torchOn && { backgroundColor: colors.primary }]}
                  onPress={() => setTorchOn(!torchOn)}>
                  <Ionicons name={torchOn ? 'flash' : 'flash-outline'} size={20} color="#ffffff" />
                </Pressable>

                <Pressable style={styles.cancelScanBtn} onPress={() => setIsScanning(false)}>
                  <Text style={styles.cancelScanText}>Cancel</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            /* ============================================================== */
            /* MAIN SEND / RECEIVE DASHBOARD */
            /* ============================================================== */
            <ScrollView
              contentContainerStyle={[styles.scrollContent, { padding: Math.round(18 * modalPaddingScale), paddingBottom: 40 }]}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled">
              {/* Primary Show Code / Enter or Scan Toggle */}
              <View style={[styles.modeSegmentContainer, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder }]}>
                <Pressable
                  style={[
                    styles.modeSegmentBtn,
                    activeTab === 'send' && [styles.modeSegmentBtnActive, { backgroundColor: colors.primary }],
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setActiveTab('send');
                  }}>
                  <Ionicons
                    name="qr-code-outline"
                    size={16}
                    color={activeTab === 'send' ? '#ffffff' : colors.textSecondary}
                  />
                  <Text style={[styles.modeSegmentText, { color: activeTab === 'send' ? '#ffffff' : colors.text }]}>
                    Show Code
                  </Text>
                </Pressable>

                <Pressable
                  style={[
                    styles.modeSegmentBtn,
                    activeTab === 'receive' && [styles.modeSegmentBtnActive, { backgroundColor: colors.primary }],
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setActiveTab('receive');
                  }}>
                  <Ionicons
                    name="scan-outline"
                    size={16}
                    color={activeTab === 'receive' ? '#ffffff' : colors.textSecondary}
                  />
                  <Text
                    style={[styles.modeSegmentText, { color: activeTab === 'receive' ? '#ffffff' : colors.text }]}>
                    Enter / Scan
                  </Text>
                </Pressable>
              </View>

              {activeTab === 'send' ? (
                /* ============================================================== */
                /* SEND VIEW */
                /* ============================================================== */
                <View style={styles.tabContent}>
                  {/* Mode Picker: Instant Relay vs Offline Air-Gapped */}
                  <View style={styles.sendModeRow}>
                    <Pressable
                      style={[
                        styles.sendModeOption,
                        {
                          backgroundColor: sendMode === 'relay' ? colors.cardSelected : colors.inputBg,
                          borderColor: sendMode === 'relay' ? colors.primary : colors.cardBorder,
                        },
                      ]}
                      onPress={() => {
                        triggerHaptic('selection');
                        setSendMode('relay');
                      }}>
                      <View style={[styles.sendModeIconBox, { backgroundColor: sendMode === 'relay' ? colors.primaryBg : colors.cardBorder }]}>
                        <Ionicons
                          name="flash"
                          size={18}
                          color={sendMode === 'relay' ? colors.primary : colors.textSecondary}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.sendModeTitle, { color: colors.text }]}>Instant Relay</Text>
                        <Text style={[styles.sendModeSubtitle, { color: colors.textSecondary }]}>
                          Fast 6-digit code or QR over Wi-Fi
                        </Text>
                      </View>
                    </Pressable>

                    <Pressable
                      style={[
                        styles.sendModeOption,
                        {
                          backgroundColor: sendMode === 'offline' ? colors.cardSelected : colors.inputBg,
                          borderColor: sendMode === 'offline' ? colors.primary : colors.cardBorder,
                        },
                      ]}
                      onPress={() => {
                        triggerHaptic('selection');
                        setSendMode('offline');
                      }}>
                      <View style={[styles.sendModeIconBox, { backgroundColor: sendMode === 'offline' ? colors.primaryBg : colors.cardBorder }]}>
                        <Ionicons
                          name="qr-code"
                          size={18}
                          color={sendMode === 'offline' ? colors.primary : colors.textSecondary}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.sendModeTitle, { color: colors.text }]}>Offline QR</Text>
                        <Text style={[styles.sendModeSubtitle, { color: colors.textSecondary }]}>
                          Air-gapped on-screen visual transfer
                        </Text>
                      </View>
                    </Pressable>
                  </View>

                  {/* Relay Mode Display */}
                  {sendMode === 'relay' ? (
                    <View style={[styles.codeDisplayCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                      <Text style={[styles.pinLabel, { color: colors.textSecondary }]}>YOUR 6-DIGIT SYNC CODE</Text>
                      <View style={styles.pinRow}>
                        <Text selectable style={[styles.pinText, { color: colors.primary }]}>{syncCode}</Text>
                        <Pressable style={styles.pinRefreshBtn} onPress={handleRegenerateCode}>
                          <Ionicons name="refresh-outline" size={18} color={colors.primary} />
                        </Pressable>
                      </View>

                      <View style={[styles.cardDivider, { backgroundColor: colors.cardBorder, marginVertical: 10 }]} />

                      {/* QR Display / Two-Way Sync Completion */}
                      {handshakeStatus === 'completed' && handshakeSummary ? (
                        <View style={[styles.handshakeDoneBox, { backgroundColor: 'rgba(34, 197, 94, 0.1)', borderColor: colors.success }]}>
                          <Ionicons name="checkmark-done-circle" size={44} color={colors.success} />
                          <Text style={[styles.handshakeDoneTitle, { color: colors.text }]}>
                            {handshakeSummary.mode === 'replace'
                              ? 'Transfer Complete!'
                              : 'Two-Way Sync Complete!'}
                          </Text>
                          <Text style={[styles.handshakeDoneSub, { color: colors.textSecondary }]}>
                            {handshakeSummary.mode === 'replace'
                              ? `Sent ${handshakeSummary.replaceSentCount || 0} ${
                                  (handshakeSummary.replaceSentCount || 0) === 1 ? 'item' : 'items'
                                } to replace the other device's library.`
                              : `Both devices now have ${handshakeSummary.totalCount} synced items${
                                  handshakeSummary.added > 0 ||
                                  handshakeSummary.updated > 0 ||
                                  handshakeSummary.removed > 0
                                    ? ` (+${handshakeSummary.added} new, ${handshakeSummary.updated} updated${
                                        handshakeSummary.removed > 0
                                          ? `, -${handshakeSummary.removed} removed`
                                          : ''
                                      })`
                                    : ''
                                }.`}
                          </Text>
                          <Pressable
                            style={[styles.handshakeDoneBtn, { backgroundColor: colors.success }]}
                            onPress={() => {
                              triggerHaptic('selection');
                              handleClose();
                            }}>
                            <Text style={styles.handshakeDoneBtnText}>Done</Text>
                          </Pressable>
                        </View>
                      ) : (
                        <>
                          <View style={styles.qrWrapper}>
                            <QRCode
                              value={`bingelog-relay://${normalizeSyncCode(syncCode)}`}
                              size={180}
                              color="#000000"
                              backgroundColor="#ffffff"
                            />
                          </View>

                          <View style={styles.relayStatusRow}>
                            {isRelayPublishing ? (
                              <>
                                <ActivityIndicator size="small" color={colors.primary} />
                                <Text style={[styles.relayStatusText, { color: colors.textSecondary }]}>
                                  Connecting to pairing channel...
                                </Text>
                              </>
                            ) : handshakeStatus === 'sending_changes' ? (
                              <>
                                <ActivityIndicator size="small" color={colors.primary} />
                                <Text style={[styles.relayStatusText, { color: colors.primary }]}>
                                  Sending changed items to other device...
                                </Text>
                              </>
                            ) : handshakeStatus === 'receiving' ? (
                              <>
                                <ActivityIndicator size="small" color={colors.primary} />
                                <Text style={[styles.relayStatusText, { color: colors.primary }]}>
                                  Syncing changes from other device...
                                </Text>
                              </>
                            ) : relayPublished ? (
                              <>
                                <View style={[styles.pulseDot, { backgroundColor: colors.success }]} />
                                <Text style={[styles.relayStatusText, { color: colors.success }]}>
                                  Ready! Scan or enter this code on your other device for two-way sync.
                                </Text>
                              </>
                            ) : (
                              <>
                                <Ionicons name="alert-circle-outline" size={16} color="#ef4444" />
                                <Text style={[styles.relayStatusText, { color: '#ef4444' }]}>
                                  {relayPublishError || 'Connection failed. Tap Retry.'}
                                </Text>
                              </>
                            )}
                          </View>

                          {!isRelayPublishing && !relayPublished && relayPublishError ? (
                            <Pressable
                              style={[styles.relayRetryBtn, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                              onPress={() => {
                                triggerHaptic('selection');
                                sendSessionRef.current += 1;
                                relaySessionIdRef.current = createRelaySessionId();
                                relayStartUnixSecRef.current = getNowUnixSec();
                                handshakeHandledRef.current = false;
                                publishedCodeRef.current = null;
                                setRelayRetryNonce((n) => n + 1);
                              }}>
                              <Ionicons name="refresh" size={14} color={colors.primary} />
                              <Text style={[styles.relayRetryBtnText, { color: colors.primary }]}>
                                Retry Upload
                              </Text>
                            </Pressable>
                          ) : null}
                        </>
                      )}
                    </View>
                  ) : (
                    /* Offline Air-Gapped Display */
                    <View style={[styles.codeDisplayCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                      <Text style={[styles.pinLabel, { color: colors.textSecondary }]}>
                        AIR-GAPPED OFFLINE QR (100% OFFLINE)
                      </Text>

                      <View style={styles.qrWrapper}>
                        {qrChunks.length > 0 ? (
                          <QRCode
                            key={`chunk-${activeChunkIndex}`}
                            value={formatChunkQrString(qrChunks[activeChunkIndex])}
                            size={200}
                            color="#000000"
                            backgroundColor="#ffffff"
                          />
                        ) : (
                          <ActivityIndicator size="large" color={colors.primary} />
                        )}
                      </View>

                      {qrChunks.length > 1 ? (
                        <View style={[styles.animatedFrameBadge, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}>
                          <Ionicons name="sparkles" size={12} color={colors.primary} />
                          <Text style={[styles.animatedFrameText, { color: colors.primary }]}>
                            Frame {activeChunkIndex + 1} of {qrChunks.length} (Animated Flipbook)
                          </Text>
                        </View>
                      ) : (
                        <Text style={[styles.offlineHint, { color: colors.textSecondary }]}>
                          Single high-density frame • Point the other device&apos;s camera here
                        </Text>
                      )}
                    </View>
                  )}
                </View>
              ) : (
                /* ============================================================== */
                /* RECEIVE VIEW */
                /* ============================================================== */
                <View style={styles.tabContent}>
                  {/* Choice 1: Type 6-Digit PIN */}
                  <View style={[styles.receiveCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                    <Text style={[styles.receiveCardHeading, { color: colors.text }]}>Enter 6-Digit Code</Text>
                    <Text style={[styles.receiveCardSub, { color: colors.textSecondary }]}>
                      Type the code displayed on your other device
                    </Text>

                    <View style={styles.pinInputRow}>
                      <TextInput
                        style={[
                          styles.pinInput,
                          {
                            backgroundColor: colors.inputBg,
                            borderColor: colors.cardBorder,
                            color: colors.text,
                          },
                        ]}
                        placeholder="e.g. 482-915"
                        placeholderTextColor={colors.textMuted}
                        value={receiveInputCode}
                        onChangeText={handleCodeChange}
                        autoCapitalize="characters"
                        maxLength={7}
                      />

                      <Pressable
                        style={[styles.connectBtn, { backgroundColor: colors.primary }, isRelayFetching && styles.btnDisabled]}
                        onPress={handleFetchByCode}
                        disabled={isRelayFetching}>
                        {isRelayFetching ? (
                          <ActivityIndicator size="small" color="#ffffff" />
                        ) : (
                          <Text style={styles.connectBtnText}>Connect</Text>
                        )}
                      </Pressable>
                    </View>

                    {receiveError && (
                      <View style={styles.errorBanner}>
                        <Ionicons name="warning" size={14} color="#ef4444" />
                        <Text style={styles.errorBannerText}>{receiveError}</Text>
                      </View>
                    )}
                  </View>

                  {/* Choice 2: Scan QR Code */}
                  <View style={[styles.orDividerRow]}>
                    <View style={[styles.orDividerLine, { backgroundColor: colors.cardBorder }]} />
                    <Text style={[styles.orDividerText, { color: colors.textMuted }]}>OR</Text>
                    <View style={[styles.orDividerLine, { backgroundColor: colors.cardBorder }]} />
                  </View>

                  <Pressable
                    style={[styles.scanQrButton, { backgroundColor: colors.primaryBg, borderColor: colors.primary }]}
                    onPress={handleStartScanning}>
                    <Ionicons name="qr-code-outline" size={24} color={colors.primary} />
                    <View style={{ marginLeft: 12 }}>
                      <Text style={[styles.scanQrButtonTitle, { color: colors.primary }]}>Scan QR with Camera</Text>
                      <Text style={[styles.scanQrButtonSub, { color: colors.textSecondary }]}>
                        Works with both Instant Relay & Offline QRs
                      </Text>
                    </View>
                  </Pressable>
                </View>
              )}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'flex-end',
  },
  dialogSheet: {
    maxHeight: '90%',
    minHeight: '65%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  sheetSub: {
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
  },
  scrollContent: {
    padding: 18,
    paddingBottom: 40,
  },
  modeSegmentContainer: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 4,
    marginBottom: 16,
  },
  modeSegmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 8,
  },
  modeSegmentBtnActive: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 2,
  },
  modeSegmentText: {
    fontSize: 13,
    fontWeight: '700',
  },
  tabContent: {
    gap: 14,
  },
  sendModeRow: {
    flexDirection: 'row',
    gap: 10,
  },
  sendModeOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
  },
  sendModeIconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  sendModeTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  sendModeSubtitle: {
    fontSize: 10,
    lineHeight: 14,
    marginTop: 2,
  },
  codeDisplayCard: {
    alignItems: 'center',
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
  },
  pinLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  pinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  },
  pinText: {
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: 3,
  },
  pinRefreshBtn: {
    padding: 6,
  },
  qrWrapper: {
    padding: 12,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 3,
  },
  cardDivider: {
    height: 1,
    width: '100%',
  },
  relayStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
  },
  pulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  relayStatusText: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  relayRetryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  relayRetryBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  animatedFrameBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
  },
  animatedFrameText: {
    fontSize: 12,
    fontWeight: '700',
  },
  offlineHint: {
    fontSize: 11,
    marginTop: 12,
  },
  receiveCard: {
    padding: 18,
    borderRadius: 16,
    borderWidth: 1,
  },
  receiveCardHeading: {
    fontSize: 15,
    fontWeight: '700',
  },
  receiveCardSub: {
    fontSize: 12,
    marginTop: 2,
    marginBottom: 14,
  },
  pinInputRow: {
    flexDirection: 'row',
    gap: 10,
  },
  pinInput: {
    flex: 1,
    height: 48,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  connectBtn: {
    height: 48,
    paddingHorizontal: 20,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  connectBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
  },
  errorBannerText: {
    color: '#ef4444',
    fontSize: 12,
  },
  orDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 4,
    gap: 10,
  },
  orDividerLine: {
    flex: 1,
    height: 1,
  },
  orDividerText: {
    fontSize: 12,
    fontWeight: '700',
  },
  scanQrButton: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  scanQrButtonTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  scanQrButtonSub: {
    fontSize: 11,
    marginTop: 2,
  },
  scannerContainer: {
    flex: 1,
    minHeight: 400,
    position: 'relative',
  },
  reticleOverlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
  reticleBox: {
    width: 240,
    height: 240,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderColor: '#ffffff',
  },
  cornerTL: {
    top: 0,
    left: 0,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderTopLeftRadius: 8,
  },
  cornerTR: {
    top: 0,
    right: 0,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderTopRightRadius: 8,
  },
  cornerBL: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderBottomLeftRadius: 8,
  },
  cornerBR: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 8,
  },
  scannerInstructions: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
    marginTop: 24,
    textAlign: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  chunkProgressPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 20,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  chunkProgressText: {
    fontSize: 12,
    fontWeight: '700',
  },
  scannerControlsRow: {
    position: 'absolute',
    bottom: 24,
    left: 20,
    right: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  scannerIconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelScanBtn: {
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 20,
  },
  cancelScanText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  reviewCard: {
    padding: 18,
    borderRadius: 16,
    borderWidth: 1,
  },
  reviewHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  reviewTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  reviewSub: {
    fontSize: 12,
    marginTop: 2,
  },
  diffStatsRow: {
    flexDirection: 'row',
    gap: 10,
    marginVertical: 4,
  },
  diffStatBox: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  diffStatNumber: {
    fontSize: 22,
    fontWeight: '900',
  },
  diffStatLabel: {
    fontSize: 11,
    marginTop: 2,
    fontWeight: '600',
  },
  diffPreviewSection: {
    marginTop: 12,
  },
  diffPreviewHeading: {
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  diffPreviewList: {
    fontSize: 12,
    lineHeight: 18,
  },
  actionButtonsContainer: {
    marginTop: 20,
    gap: 10,
  },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: 12,
  },
  primaryActionBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
  },
  secondaryActionBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  cancelReviewBtn: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  cancelReviewBtnText: {
    fontSize: 13,
  },
  btnDisabled: {
    opacity: 0.5,
  },
  twoWayInfoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  twoWayInfoText: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
    flexShrink: 1,
    lineHeight: 16,
  },
  handshakeDoneBox: {
    width: '100%',
    alignItems: 'center',
    paddingVertical: 20,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
    marginTop: 6,
  },
  handshakeDoneTitle: {
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center',
  },
  handshakeDoneSub: {
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
  handshakeDoneBtn: {
    marginTop: 6,
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 10,
  },
  handshakeDoneBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
});
