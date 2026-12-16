import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '@/context/ThemeContext';
import { useMedia } from '@/context/MediaContext';

interface BarcodeScannerModalProps {
  visible: boolean;
  onClose: () => void;
  onScanned: (code: string) => void;
}

export function BarcodeScannerModal({
  visible,
  onClose,
  onScanned,
}: BarcodeScannerModalProps) {
  const { colors } = useAppTheme();
  const { triggerHaptic } = useMedia();
  const [permission, requestPermission] = useCameraPermissions();
  const [torchEnabled, setTorchEnabled] = useState(false);
  const scanLockedRef = useRef(false);

  useEffect(() => {
    if (visible) {
      scanLockedRef.current = false;
    }
  }, [visible]);

  const handleClose = () => {
    setTorchEnabled(false);
    onClose();
  };

  const handleBarcodeScanned = ({ data }: { data?: string }) => {
    if (scanLockedRef.current || !data) return;
    const clean = data.trim();
    if (!clean) return;
    scanLockedRef.current = true;
    setTorchEnabled(false);
    triggerHaptic('success');
    onScanned(clean);
  };

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={handleClose}>
      <View style={[styles.container, { backgroundColor: '#000000' }]}>
        <View style={styles.header}>
          <Pressable style={styles.headerBtn} onPress={handleClose} hitSlop={8}>
            <Ionicons name="close" size={24} color="#ffffff" />
          </Pressable>
          <Text style={styles.headerTitle}>Scan ISBN / UPC Barcode</Text>
          <Pressable
            style={styles.headerBtn}
            onPress={() => {
              triggerHaptic('selection');
              setTorchEnabled((t) => !t);
            }}
            hitSlop={8}>
            <Ionicons
              name={torchEnabled ? 'flash' : 'flash-outline'}
              size={22}
              color={torchEnabled ? colors.primary : '#ffffff'}
            />
          </Pressable>
        </View>

        {!permission ? (
          <View style={styles.permissionBox}>
            <Text style={styles.permissionText}>Checking camera permissions...</Text>
          </View>
        ) : !permission.granted ? (
          <View style={styles.permissionBox}>
            <Ionicons name="camera-outline" size={48} color="#9ca3af" />
            <Text style={styles.permissionTitle}>Camera Access Needed</Text>
            <Text style={styles.permissionText}>
              Allow camera access to scan book ISBN or comic UPC barcodes.
            </Text>
            <Pressable
              style={[styles.permissionBtn, { backgroundColor: colors.primary }]}
              onPress={() => void requestPermission()}>
              <Text style={styles.permissionBtnText}>Grant Permission</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.cameraWrap}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              enableTorch={torchEnabled}
              barcodeScannerSettings={{
                barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e'],
              }}
              onBarcodeScanned={handleBarcodeScanned}
            />
            <View style={styles.overlay}>
              <View style={[styles.frame, { borderColor: colors.primary }]} />
              <Text style={styles.hintText}>
                Align the ISBN or UPC barcode inside the frame
              </Text>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingTop: 52,
    paddingHorizontal: 16,
    paddingBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(0,0,0,0.85)',
    zIndex: 10,
  },
  headerBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
  cameraWrap: {
    flex: 1,
    position: 'relative',
  },
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  frame: {
    width: 260,
    height: 150,
    borderRadius: 16,
    borderWidth: 2.5,
    backgroundColor: 'transparent',
  },
  hintText: {
    marginTop: 22,
    color: '#ffffff',
    fontSize: 13.5,
    fontWeight: '600',
    textAlign: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  permissionBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 12,
  },
  permissionTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  permissionText: {
    color: '#d1d5db',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
  permissionBtn: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 10,
  },
  permissionBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
});
