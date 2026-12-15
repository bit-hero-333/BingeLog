import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Pressable,
  TextInput,
  KeyboardAvoidingView,
  ScrollView,
  Platform,
  Keyboard,
  useWindowDimensions,
  GestureResponderEvent,
} from 'react-native';
import Svg, {
  Path,
  Circle,
  Defs,
  RadialGradient,
  LinearGradient,
  Stop,
  Rect,
} from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '@/context/ThemeContext';
import { useMedia } from '@/context/MediaContext';

interface ColorWheelModalProps {
  visible: boolean;
  initialColor?: string;
  onClose: () => void;
  onApply: (hex: string) => void;
}

const WHEEL_SIZE = 216;
const WHEEL_RADIUS = WHEEL_SIZE / 2;

export function hsvToHex(h: number, s: number, v: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const val = Math.max(0, Math.min(1, v));

  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (hue < 60) {
    r1 = c;
    g1 = x;
  } else if (hue < 120) {
    r1 = x;
    g1 = c;
  } else if (hue < 180) {
    g1 = c;
    b1 = x;
  } else if (hue < 240) {
    g1 = x;
    b1 = c;
  } else if (hue < 300) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }

  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0');

  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

export function normalizeHexInput(input: string): string | null {
  const clean = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`.toLowerCase();
  }
  return null;
}

export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const normalized = normalizeHexInput(hex);
  if (!normalized) {
    return { h: 270, s: 0.65, v: 0.96 };
  }

  const clean = normalized.slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === r) {
      h = 60 * (((g - b) / d) % 6);
    } else if (max === g) {
      h = 60 * ((b - r) / d + 2);
    } else {
      h = 60 * ((r - g) / d + 4);
    }
  }
  if (h < 0) h += 360;

  const s = max === 0 ? 0 : d / max;
  const v = max;

  return { h, s, v };
}

export function isLightColor(hex: string): boolean {
  const normalized = normalizeHexInput(hex);
  if (!normalized) return false;
  const clean = normalized.slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return luminance > 175;
}

interface WheelSlice {
  d: string;
  fill: string;
}

function buildWheelSlices(radius: number, count: number): WheelSlice[] {
  const slices: WheelSlice[] = [];
  const step = 360 / count;
  // Slightly overlap adjacent wedges by 0.6deg so anti-aliased seams never appear
  const overlap = 0.6;

  for (let i = 0; i < count; i++) {
    const startDeg = i * step;
    const endDeg = startDeg + step + overlap;
    const startRad = (startDeg * Math.PI) / 180;
    const endRad = (endDeg * Math.PI) / 180;

    const x1 = radius + radius * Math.cos(startRad);
    const y1 = radius + radius * Math.sin(startRad);
    const x2 = radius + radius * Math.cos(endRad);
    const y2 = radius + radius * Math.sin(endRad);

    const d = `M ${radius} ${radius} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius} ${radius} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
    const fill = hsvToHex(startDeg + step / 2, 1, 1);
    slices.push({ d, fill });
  }
  return slices;
}

const MODAL_WHEEL_SLICES = buildWheelSlices(WHEEL_RADIUS, 72);
const ICON_WHEEL_RADIUS = 18;
const ICON_WHEEL_SLICES = buildWheelSlices(ICON_WHEEL_RADIUS, 36);

/**
 * Crisp circular rainbow color wheel icon for the Quick Accent row button.
 */
export function ColorWheelIcon({ size = 36 }: { size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: 'hidden',
      }}>
      <Svg width={size} height={size} viewBox={`0 0 ${ICON_WHEEL_RADIUS * 2} ${ICON_WHEEL_RADIUS * 2}`}>
        <Defs>
          <RadialGradient id="wheelIconSat" cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
            <Stop offset="40%" stopColor="#ffffff" stopOpacity="0.45" />
            <Stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        {ICON_WHEEL_SLICES.map((slice, idx) => (
          <Path key={idx} d={slice.d} fill={slice.fill} />
        ))}
        <Circle cx={ICON_WHEEL_RADIUS} cy={ICON_WHEEL_RADIUS} r={ICON_WHEEL_RADIUS} fill="url(#wheelIconSat)" />
      </Svg>
    </View>
  );
}

/**
 * Interactive Color Wheel, Hue Slider, Brightness Slider, and Hex input modal.
 */
export function ColorWheelModal({
  visible,
  initialColor = '#a855f7',
  onClose,
  onApply,
}: ColorWheelModalProps) {
  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="fade"
      onRequestClose={onClose}>
      {visible ? (
        <ColorWheelModalContent
          initialColor={initialColor}
          onClose={onClose}
          onApply={onApply}
        />
      ) : null}
    </Modal>
  );
}

function ColorWheelModalContent({
  initialColor,
  onClose,
  onApply,
}: {
  initialColor: string;
  onClose: () => void;
  onApply: (hex: string) => void;
}) {
  const { colors } = useAppTheme();
  const { triggerHaptic } = useMedia();
  const { height: windowHeight } = useWindowDimensions();
  const scrollViewRef = useRef<ScrollView>(null);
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

  const sheetMaxHeight =
    keyboardHeight > 0
      ? Math.max(220, windowHeight - keyboardHeight - 40)
      : Math.round(windowHeight * 0.88);

  const initialHex = normalizeHexInput(initialColor) || '#a855f7';
  const initialHsv = hexToHsv(initialHex);

  const [hue, setHue] = useState(initialHsv.h);
  const [sat, setSat] = useState(initialHsv.s);
  const [val, setVal] = useState(Math.max(0.12, initialHsv.v));
  const [hexText, setHexText] = useState(initialHex.toUpperCase());
  const [hexError, setHexError] = useState(false);

  const [hueBarWidth, setHueBarWidth] = useState(260);
  const [valBarWidth, setValBarWidth] = useState(260);

  const currentHex = useMemo(() => hsvToHex(hue, sat, val), [hue, sat, val]);
  const fullBrightHex = useMemo(() => hsvToHex(hue, sat, 1), [hue, sat]);

  const thumbPos = useMemo(() => {
    const rad = (hue * Math.PI) / 180;
    const r = Math.min(WHEEL_RADIUS - 10, sat * WHEEL_RADIUS);
    return {
      x: WHEEL_RADIUS + r * Math.cos(rad),
      y: WHEEL_RADIUS + r * Math.sin(rad),
    };
  }, [hue, sat]);

  const handleWheelTouch = (e: GestureResponderEvent) => {
    const { locationX, locationY } = e.nativeEvent;
    const dx = locationX - WHEEL_RADIUS;
    const dy = locationY - WHEEL_RADIUS;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const clampedDist = Math.min(dist, WHEEL_RADIUS);
    let nextHue = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (nextHue < 0) nextHue += 360;
    const nextSat = clampedDist / WHEEL_RADIUS;

    setHue(nextHue);
    setSat(nextSat);
    setHexError(false);
    setHexText(hsvToHex(nextHue, nextSat, val).toUpperCase());
  };

  const handleHueTouch = (e: GestureResponderEvent) => {
    const x = Math.max(0, Math.min(hueBarWidth, e.nativeEvent.locationX));
    const ratio = hueBarWidth > 0 ? x / hueBarWidth : 0;
    const nextHue = Math.min(359.9, Math.max(0, ratio * 360));
    setHue(nextHue);
    setHexError(false);
    setHexText(hsvToHex(nextHue, sat, val).toUpperCase());
  };

  const handleValTouch = (e: GestureResponderEvent) => {
    const x = Math.max(0, Math.min(valBarWidth, e.nativeEvent.locationX));
    const ratio = valBarWidth > 0 ? x / valBarWidth : 1;
    const nextVal = Math.max(0.12, Math.min(1, 0.12 + ratio * 0.88));
    setVal(nextVal);
    setHexError(false);
    setHexText(hsvToHex(hue, sat, nextVal).toUpperCase());
  };

  const handleHexChange = (text: string) => {
    setHexText(text);
    setHexError(false);
    const valid = normalizeHexInput(text);
    if (valid) {
      const parsed = hexToHsv(valid);
      setHue(parsed.h);
      setSat(parsed.s);
      setVal(Math.max(0.12, parsed.v));
    }
  };

  const handleApplyPress = () => {
    const valid = normalizeHexInput(hexText);
    if (!valid) {
      setHexError(true);
      triggerHaptic('warning');
      return;
    }
    triggerHaptic('selection');
    onApply(valid);
  };

  const brightRatio = Math.max(0, Math.min(1, (val - 0.12) / 0.88));
  const applyTextColor = isLightColor(currentHex) ? '#0f172a' : '#ffffff';

  return (
      <KeyboardAvoidingView
        style={[
          styles.overlay,
          keyboardHeight > 0 && {
            justifyContent: 'flex-end',
            paddingBottom: keyboardHeight + 12,
          },
        ]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.backdrop} onPress={onClose} />

        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.card,
              borderColor: colors.cardBorder,
              maxHeight: sheetMaxHeight,
            },
          ]}>
          <View style={[styles.header, { borderBottomColor: colors.divider }]}>
            <Text style={[styles.headerTitle, { color: colors.text }]}>Pick Accent Color</Text>
            <Pressable onPress={onClose} hitSlop={10} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView
            ref={scrollViewRef}
            contentContainerStyle={styles.bodyContent}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled={true}
            showsVerticalScrollIndicator={keyboardHeight > 0}>
            {/* Circular Color Wheel */}
            <View style={styles.wheelSection}>
              <View
                style={[styles.wheelContainer, { borderColor: colors.cardBorder }]}
                pointerEvents="box-only"
                onStartShouldSetResponder={() => true}
                onMoveShouldSetResponder={() => true}
                onResponderGrant={handleWheelTouch}
                onResponderMove={handleWheelTouch}>
                <Svg width={WHEEL_SIZE} height={WHEEL_SIZE} viewBox={`0 0 ${WHEEL_SIZE} ${WHEEL_SIZE}`}>
                  <Defs>
                    <RadialGradient id="wheelModalSat" cx="50%" cy="50%" r="50%">
                      <Stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
                      <Stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
                    </RadialGradient>
                  </Defs>
                  {MODAL_WHEEL_SLICES.map((slice, idx) => (
                    <Path key={idx} d={slice.d} fill={slice.fill} />
                  ))}
                  <Circle
                    cx={WHEEL_RADIUS}
                    cy={WHEEL_RADIUS}
                    r={WHEEL_RADIUS}
                    fill="url(#wheelModalSat)"
                  />
                  {val < 1 && (
                    <Circle
                      cx={WHEEL_RADIUS}
                      cy={WHEEL_RADIUS}
                      r={WHEEL_RADIUS}
                      fill="#000000"
                      fillOpacity={Math.max(0, Math.min(0.88, 1 - val))}
                    />
                  )}
                </Svg>

                <View
                  pointerEvents="none"
                  style={[
                    styles.wheelThumb,
                    {
                      left: thumbPos.x - 11,
                      top: thumbPos.y - 11,
                      backgroundColor: currentHex,
                    },
                  ]}
                />
              </View>
            </View>

            {/* Hue Slider */}
            <View style={styles.sliderSection}>
              <View style={styles.sliderLabelRow}>
                <Text style={[styles.sliderLabel, { color: colors.textSecondary }]}>HUE</Text>
                <Text style={[styles.sliderValue, { color: colors.text }]}>{Math.round(hue)} deg</Text>
              </View>
              <View
                style={[styles.barTouchArea, { borderColor: colors.cardBorder }]}
                pointerEvents="box-only"
                onLayout={(e) => setHueBarWidth(e.nativeEvent.layout.width)}
                onStartShouldSetResponder={() => true}
                onMoveShouldSetResponder={() => true}
                onResponderGrant={handleHueTouch}
                onResponderMove={handleHueTouch}>
                <Svg width="100%" height="100%">
                  <Defs>
                    <LinearGradient id="hueBarGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <Stop offset="0%" stopColor="#ff0000" />
                      <Stop offset="16.7%" stopColor="#ffff00" />
                      <Stop offset="33.3%" stopColor="#00ff00" />
                      <Stop offset="50%" stopColor="#00ffff" />
                      <Stop offset="66.7%" stopColor="#0000ff" />
                      <Stop offset="83.3%" stopColor="#ff00ff" />
                      <Stop offset="100%" stopColor="#ff0000" />
                    </LinearGradient>
                  </Defs>
                  <Rect x="0" y="0" width="100%" height="100%" rx="12" fill="url(#hueBarGrad)" />
                </Svg>
                <View
                  pointerEvents="none"
                  style={[
                    styles.barThumb,
                    {
                      left: Math.max(2, Math.min(hueBarWidth - 18, (hue / 360) * hueBarWidth - 8)),
                      backgroundColor: hsvToHex(hue, 1, 1),
                    },
                  ]}
                />
              </View>
            </View>

            {/* Brightness Slider */}
            <View style={styles.sliderSection}>
              <View style={styles.sliderLabelRow}>
                <Text style={[styles.sliderLabel, { color: colors.textSecondary }]}>BRIGHTNESS</Text>
                <Text style={[styles.sliderValue, { color: colors.text }]}>{Math.round(val * 100)}%</Text>
              </View>
              <View
                style={[styles.barTouchArea, { borderColor: colors.cardBorder }]}
                pointerEvents="box-only"
                onLayout={(e) => setValBarWidth(e.nativeEvent.layout.width)}
                onStartShouldSetResponder={() => true}
                onMoveShouldSetResponder={() => true}
                onResponderGrant={handleValTouch}
                onResponderMove={handleValTouch}>
                <Svg width="100%" height="100%">
                  <Defs>
                    <LinearGradient id="valBarGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <Stop offset="0%" stopColor="#1f1f1f" />
                      <Stop offset="100%" stopColor={fullBrightHex} />
                    </LinearGradient>
                  </Defs>
                  <Rect x="0" y="0" width="100%" height="100%" rx="12" fill="url(#valBarGrad)" />
                </Svg>
                <View
                  pointerEvents="none"
                  style={[
                    styles.barThumb,
                    {
                      left: Math.max(2, Math.min(valBarWidth - 18, brightRatio * valBarWidth - 8)),
                      backgroundColor: currentHex,
                    },
                  ]}
                />
              </View>
            </View>

            {/* Preview + Custom Hex Input */}
            <View style={styles.hexSection}>
              <View
                style={[
                  styles.previewSwatch,
                  { backgroundColor: currentHex, borderColor: colors.cardBorder },
                ]}
              />
              <View style={styles.hexInputGroup}>
                <Text style={[styles.hexCaption, { color: colors.textSecondary }]}>Custom Hex</Text>
                <View
                  style={[
                    styles.hexBox,
                    {
                      backgroundColor: colors.inputBg,
                      borderColor: hexError ? '#ef4444' : colors.cardBorder,
                    },
                  ]}>
                  <TextInput
                    style={[styles.hexInput, { color: colors.text }]}
                    value={hexText}
                    onChangeText={handleHexChange}
                    onFocus={() => {
                      setTimeout(() => {
                        scrollViewRef.current?.scrollToEnd({ animated: true });
                      }, 150);
                    }}
                    placeholder="#A855F7"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    maxLength={7}
                  />
                </View>
                {hexError && (
                  <Text style={styles.hexErrorText}>Enter a 6-digit hex code like #A855F7</Text>
                )}
              </View>
            </View>
          </ScrollView>

          <View style={[styles.footer, { borderTopColor: colors.divider }]}>
            <Pressable
              style={[styles.footerBtn, { backgroundColor: colors.inputBg, borderColor: colors.cardBorder, borderWidth: 1 }]}
              onPress={onClose}>
              <Text style={[styles.footerBtnText, { color: colors.textSecondary }]}>Cancel</Text>
            </Pressable>
            <Pressable
              style={[styles.footerBtn, { backgroundColor: currentHex }]}
              onPress={handleApplyPress}>
              <Text style={[styles.footerBtnText, { color: applyTextColor }]}>Apply Color</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
  },
  sheet: {
    width: '100%',
    maxWidth: 380,
    maxHeight: '88%',
    borderRadius: 18,
    borderWidth: 1,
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
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  closeBtn: {
    padding: 4,
  },
  bodyContent: {
    padding: 18,
    gap: 16,
  },
  wheelSection: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  wheelContainer: {
    width: WHEEL_SIZE,
    height: WHEEL_SIZE,
    borderRadius: WHEEL_RADIUS,
    overflow: 'hidden',
    borderWidth: 1,
    position: 'relative',
  },
  wheelThumb: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 3,
    borderColor: '#ffffff',
    elevation: 4,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.45,
    shadowRadius: 2,
  },
  sliderSection: {
    gap: 6,
  },
  sliderLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sliderLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  sliderValue: {
    fontSize: 12,
    fontWeight: '600',
  },
  barTouchArea: {
    width: '100%',
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    overflow: 'hidden',
    justifyContent: 'center',
    position: 'relative',
  },
  barThumb: {
    position: 'absolute',
    width: 16,
    height: 20,
    borderRadius: 8,
    borderWidth: 2.5,
    borderColor: '#ffffff',
    elevation: 3,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.4,
    shadowRadius: 2,
  },
  hexSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  previewSwatch: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
  },
  hexInputGroup: {
    flex: 1,
    gap: 4,
  },
  hexCaption: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  hexBox: {
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  hexInput: {
    fontSize: 14,
    fontWeight: '700',
  },
  hexErrorText: {
    fontSize: 11,
    color: '#ef4444',
    fontWeight: '600',
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footerBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
