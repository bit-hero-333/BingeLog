import React, { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Pressable,
  TextInput,
  PanResponder,
  GestureResponderEvent,
  Keyboard,
  Platform,
  ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme } from '@/context/ThemeContext';
import { useMedia } from '@/context/MediaContext';
import { TimeFormatOption } from '@/types/media';

interface MaterialTimePickerModalProps {
  visible: boolean;
  initialHour: number; // 0-23
  initialMinute?: number; // 0-59
  initialSecond?: number | null; // 0-59 or null when omitted
  allowOmitSeconds?: boolean;
  timeFormat?: TimeFormatOption;
  title?: string;
  onClose: () => void;
  onConfirm: (hour: number, minute: number, second?: number | null) => void;
}

type PickerDisplayMode = 'dial' | 'keypad';
type ActiveUnit = 'hour' | 'minute' | 'second';

const DIAL_SIZE = 256;
const CENTER = DIAL_SIZE / 2;
const OUTER_RADIUS = 96;
const INNER_RADIUS = 58;
const MINUTE_RADIUS = 92;

export function MaterialTimePickerModal({
  visible,
  initialHour,
  initialMinute = 0,
  initialSecond = 0,
  allowOmitSeconds = false,
  timeFormat = '24h',
  title = 'Select time',
  onClose,
  onConfirm,
}: MaterialTimePickerModalProps) {
  const { colors } = useAppTheme();
  const { triggerHaptic } = useMedia();

  const is24h = timeFormat === '24h';
  const normalizedInitialSecond =
    typeof initialSecond === 'number' && !isNaN(initialSecond)
      ? Math.max(0, Math.min(59, initialSecond))
      : 0;

  // Internal 24h state
  const [selectedHour, setSelectedHour] = useState<number>(initialHour);
  const [selectedMinute, setSelectedMinute] = useState<number>(initialMinute);
  const [selectedSecond, setSelectedSecond] = useState<number>(normalizedInitialSecond);
  const [includeSeconds, setIncludeSeconds] = useState<boolean>(!allowOmitSeconds);
  const [activeUnit, setActiveUnit] = useState<ActiveUnit>('hour');
  const [displayMode, setDisplayMode] = useState<PickerDisplayMode>('dial');
  const [keyboardHeight, setKeyboardHeight] = useState<number>(0);

  // Keypad string inputs
  const [hourInput, setHourInput] = useState<string>(String(initialHour).padStart(2, '0'));
  const [minuteInput, setMinuteInput] = useState<string>(String(initialMinute).padStart(2, '0'));
  const [secondInput, setSecondInput] = useState<string>(String(normalizedInitialSecond).padStart(2, '0'));
  const minuteInputRef = useRef<TextInput | null>(null);
  const secondInputRef = useRef<TextInput | null>(null);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Sync state during render whenever modal opens
  const [prevVisible, setPrevVisible] = useState<boolean>(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      const h = Math.max(0, Math.min(23, initialHour));
      const m = Math.max(0, Math.min(59, initialMinute));
      const s =
        typeof initialSecond === 'number' && !isNaN(initialSecond)
          ? Math.max(0, Math.min(59, initialSecond))
          : 0;
      setSelectedHour(h);
      setSelectedMinute(m);
      setSelectedSecond(s);
      setIncludeSeconds(!allowOmitSeconds);
      setActiveUnit('hour');
      setDisplayMode('dial');

      if (is24h) {
        setHourInput(String(h).padStart(2, '0'));
      } else {
        const display12 = h % 12 === 0 ? 12 : h % 12;
        setHourInput(String(display12).padStart(2, '0'));
      }
      setMinuteInput(String(m).padStart(2, '0'));
      setSecondInput(String(s).padStart(2, '0'));
    }
  }

  // 12-hour AM/PM calculation
  const isPM = selectedHour >= 12;
  const hour12Display = selectedHour % 12 === 0 ? 12 : selectedHour % 12;

  const togglePeriod = (targetPM: boolean) => {
    triggerHaptic('selection');
    if (targetPM && !isPM) {
      setSelectedHour((prev) => prev + 12);
    } else if (!targetPM && isPM) {
      setSelectedHour((prev) => prev - 12);
    }
  };

  // Dial layout position tracking for touch coordinates using window measurement
  const dialRef = useRef<View | null>(null);
  const [dialScreenCoords, setDialScreenCoords] = useState<{ pageX: number; pageY: number }>({
    pageX: 0,
    pageY: 0,
  });

  const onDialLayout = useCallback(() => {
    dialRef.current?.measureInWindow((x, y) => {
      if (typeof x === 'number' && typeof y === 'number') {
        setDialScreenCoords({ pageX: x, pageY: y });
      }
    });
  }, []);

  // Dial touch calculation
  const handleDialTouch = useCallback(
    (touchX: number, touchY: number, isRelease = false) => {
      const dx = touchX - CENTER;
      const dy = touchY - CENTER;
      const dist = Math.hypot(dx, dy);

      // Angle in degrees where 0 deg is 12 o'clock, clockwise
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      if (deg < 0) deg += 360;

      if (activeUnit === 'hour') {
        const idx = Math.round(deg / 30) % 12; // 0 to 11

        let nextHour = 0;
        if (is24h) {
          // Inner circle (< 76px) is 1-12, Outer circle is 13-23, 00
          if (dist < 76) {
            nextHour = idx === 0 ? 12 : idx;
          } else {
            nextHour = idx === 0 ? 0 : idx + 12;
          }
        } else {
          const raw12 = idx === 0 ? 12 : idx;
          nextHour = isPM ? (raw12 === 12 ? 12 : raw12 + 12) : raw12 === 12 ? 0 : raw12;
        }

        if (nextHour !== selectedHour) {
          setSelectedHour(nextHour);
          setHourInput(
            String(is24h ? nextHour : nextHour % 12 === 0 ? 12 : nextHour % 12).padStart(2, '0')
          );
          triggerHaptic('selection');
        }

        // Automatically advance to minute mode on touch release
        if (isRelease) {
          setActiveUnit('minute');
        }
      } else {
        // Minute mode: 0-59 (full 1-minute precision across all 360 degrees)
        const nextMinute = Math.round(deg / 6) % 60;
        if (nextMinute !== selectedMinute) {
          setSelectedMinute(nextMinute);
          setMinuteInput(String(nextMinute).padStart(2, '0'));
          triggerHaptic('selection');
        }
      }
    },
    [activeUnit, is24h, isPM, selectedHour, selectedMinute, triggerHaptic]
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt: GestureResponderEvent) => {
          const touchX = evt.nativeEvent.pageX - dialScreenCoords.pageX;
          const touchY = evt.nativeEvent.pageY - dialScreenCoords.pageY;
          handleDialTouch(touchX, touchY, false);
        },
        onPanResponderMove: (evt: GestureResponderEvent) => {
          const touchX = evt.nativeEvent.pageX - dialScreenCoords.pageX;
          const touchY = evt.nativeEvent.pageY - dialScreenCoords.pageY;
          handleDialTouch(touchX, touchY, false);
        },
        onPanResponderRelease: (evt: GestureResponderEvent) => {
          const touchX = evt.nativeEvent.pageX - dialScreenCoords.pageX;
          const touchY = evt.nativeEvent.pageY - dialScreenCoords.pageY;
          handleDialTouch(touchX, touchY, true);
        },
      }),
    [handleDialTouch, dialScreenCoords]
  );

  // Compute pointer needle rotation angle and length
  const { needleAngle, needleRadius } = useMemo(() => {
    if (activeUnit === 'hour') {
      if (is24h) {
        const isInner = selectedHour >= 1 && selectedHour <= 12;
        const idx = selectedHour % 12;
        return {
          needleAngle: idx * 30,
          needleRadius: isInner ? INNER_RADIUS : OUTER_RADIUS,
        };
      } else {
        const idx = selectedHour % 12;
        return {
          needleAngle: idx * 30,
          needleRadius: OUTER_RADIUS,
        };
      }
    } else {
      return {
        needleAngle: selectedMinute * 6,
        needleRadius: MINUTE_RADIUS,
      };
    }
  }, [activeUnit, selectedHour, selectedMinute, is24h]);

  // Keypad text change handlers
  const handleHourTextChange = (text: string) => {
    const cleaned = text.replace(/[^0-9]/g, '');
    setHourInput(cleaned);

    const val = parseInt(cleaned, 10);
    if (!isNaN(val)) {
      if (is24h) {
        if (val >= 0 && val <= 23) {
          setSelectedHour(val);
          if (cleaned.length === 2 && minuteInputRef.current) {
            minuteInputRef.current.focus();
          }
        }
      } else {
        if (val >= 1 && val <= 12) {
          const actual24 = isPM ? (val === 12 ? 12 : val + 12) : val === 12 ? 0 : val;
          setSelectedHour(actual24);
          if (cleaned.length === 2 && minuteInputRef.current) {
            minuteInputRef.current.focus();
          }
        }
      }
    }
  };

  const handleMinuteTextChange = (text: string) => {
    const cleaned = text.replace(/[^0-9]/g, '');
    setMinuteInput(cleaned);

    const val = parseInt(cleaned, 10);
    if (!isNaN(val) && val >= 0 && val <= 59) {
      setSelectedMinute(val);
      if (cleaned.length === 2 && includeSeconds && secondInputRef.current) {
        secondInputRef.current.focus();
      }
    }
  };

  const handleSecondTextChange = (text: string) => {
    const cleaned = text.replace(/[^0-9]/g, '');
    setSecondInput(cleaned);

    const val = parseInt(cleaned, 10);
    if (!isNaN(val) && val >= 0 && val <= 59) {
      setSelectedSecond(val);
    }
  };

  const handleConfirm = () => {
    triggerHaptic('success');
    onConfirm(selectedHour, selectedMinute, includeSeconds ? selectedSecond : null);
    onClose();
  };

  // Dial numbers generation
  const hourNumbers = useMemo(() => {
    if (!is24h) {
      // 12-hour: 1 to 12
      return [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((num, i) => {
        const rad = ((i * 30 - 90) * Math.PI) / 180;
        const x = CENTER + OUTER_RADIUS * Math.cos(rad);
        const y = CENTER + OUTER_RADIUS * Math.sin(rad);
        const isSelected = selectedHour % 12 === num % 12;
        return { label: String(num), x, y, isSelected, isSmall: false };
      });
    }

    // 24-hour: Outer ring 00, 13-23; Inner ring 12, 1-11
    const outer = ['00', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23'].map(
      (lbl, i) => {
        const rad = ((i * 30 - 90) * Math.PI) / 180;
        const x = CENTER + OUTER_RADIUS * Math.cos(rad);
        const y = CENTER + OUTER_RADIUS * Math.sin(rad);
        const val = i === 0 ? 0 : i + 12;
        return { label: lbl, x, y, isSelected: selectedHour === val, isSmall: false };
      }
    );

    const inner = ['12', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'].map((lbl, i) => {
      const rad = ((i * 30 - 90) * Math.PI) / 180;
      const x = CENTER + INNER_RADIUS * Math.cos(rad);
      const y = CENTER + INNER_RADIUS * Math.sin(rad);
      const val = i === 0 ? 12 : i;
      return { label: lbl, x, y, isSelected: selectedHour === val, isSmall: true };
    });

    return [...outer, ...inner];
  }, [is24h, selectedHour]);

  const minuteNumbers = useMemo(() => {
    return ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'].map(
      (lbl, i) => {
        const rad = ((i * 30 - 90) * Math.PI) / 180;
        const x = CENTER + MINUTE_RADIUS * Math.cos(rad);
        const y = CENTER + MINUTE_RADIUS * Math.sin(rad);
        const val = i * 5;
        const isSelected = selectedMinute === val;
        return { label: lbl, x, y, isSelected };
      }
    );
  }, [selectedMinute]);

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View
        style={[
          styles.overlay,
          keyboardHeight > 0 && {
            justifyContent: 'flex-start',
            paddingTop: 32,
            paddingBottom: keyboardHeight + 12,
          },
        ]}>
        <Pressable
          style={styles.backdrop}
          onPress={() => {
            Keyboard.dismiss();
            onClose();
          }}
        />
        <ScrollView
          style={{ width: '100%', maxHeight: '100%' }}
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center' }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
        <View style={[styles.dialogCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          {/* Header */}
          <Text style={[styles.dialogTitle, { color: colors.textSecondary }]}>{title}</Text>

          {/* Time Display Header Box */}
          <View style={styles.timeDisplayRow}>
            {/* Hour Box */}
            <View style={styles.timeBoxColumn}>
              {displayMode === 'dial' ? (
                <Pressable
                  style={[
                    styles.timeBox,
                    { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                    activeUnit === 'hour' && [
                      styles.timeBoxActive,
                      { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                    ],
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setActiveUnit('hour');
                  }}>
                  <Text
                    style={[
                      styles.timeBoxText,
                      { color: activeUnit === 'hour' ? colors.primary : colors.text },
                    ]}>
                    {String(is24h ? selectedHour : hour12Display).padStart(2, '0')}
                  </Text>
                </Pressable>
              ) : (
                <TextInput
                  style={[
                    styles.timeBox,
                    styles.timeInputBox,
                    {
                      width: 72,
                      height: 58,
                      fontSize: 30,
                      backgroundColor: activeUnit === 'hour' ? colors.primaryBg : colors.inputBg,
                      borderColor: activeUnit === 'hour' ? colors.primary : colors.cardBorder,
                      color: activeUnit === 'hour' ? colors.primary : colors.text,
                    },
                  ]}
                  value={hourInput}
                  onChangeText={handleHourTextChange}
                  keyboardType="number-pad"
                  maxLength={2}
                  selectTextOnFocus
                  autoFocus
                  onFocus={() => setActiveUnit('hour')}
                />
              )}
              {displayMode === 'keypad' && (
                <Text style={[styles.timeBoxSubLabel, { color: colors.textSecondary }]}>Hour</Text>
              )}
            </View>

            {/* Colon Separator */}
            <Text style={[styles.colonText, { color: colors.text }]}>:</Text>

            {/* Minute Box */}
            <View style={styles.timeBoxColumn}>
              {displayMode === 'dial' ? (
                <Pressable
                  style={[
                    styles.timeBox,
                    { backgroundColor: colors.inputBg, borderColor: colors.cardBorder },
                    activeUnit === 'minute' && [
                      styles.timeBoxActive,
                      { backgroundColor: colors.primaryBg, borderColor: colors.primary },
                    ],
                  ]}
                  onPress={() => {
                    triggerHaptic('selection');
                    setActiveUnit('minute');
                  }}>
                  <Text
                    style={[
                      styles.timeBoxText,
                      { color: activeUnit === 'minute' ? colors.primary : colors.text },
                    ]}>
                    {String(selectedMinute).padStart(2, '0')}
                  </Text>
                </Pressable>
              ) : (
                <TextInput
                  ref={minuteInputRef}
                  style={[
                    styles.timeBox,
                    styles.timeInputBox,
                    {
                      width: 72,
                      height: 58,
                      fontSize: 30,
                      backgroundColor: activeUnit === 'minute' ? colors.primaryBg : colors.inputBg,
                      borderColor: activeUnit === 'minute' ? colors.primary : colors.cardBorder,
                      color: activeUnit === 'minute' ? colors.primary : colors.text,
                    },
                  ]}
                  value={minuteInput}
                  onChangeText={handleMinuteTextChange}
                  keyboardType="number-pad"
                  maxLength={2}
                  selectTextOnFocus
                  onFocus={() => setActiveUnit('minute')}
                />
              )}
              {displayMode === 'keypad' && (
                <Text style={[styles.timeBoxSubLabel, { color: colors.textSecondary }]}>Minute</Text>
              )}
            </View>

            {/* Second Box (shown in keypad mode when seconds are included) */}
            {displayMode === 'keypad' && includeSeconds && (
              <>
                <Text style={[styles.colonText, { color: colors.text }]}>:</Text>
                <View style={styles.timeBoxColumn}>
                  <TextInput
                    ref={secondInputRef}
                    style={[
                      styles.timeBox,
                      styles.timeInputBox,
                      {
                        width: 72,
                        height: 58,
                        fontSize: 30,
                        backgroundColor: activeUnit === 'second' ? colors.primaryBg : colors.inputBg,
                        borderColor: activeUnit === 'second' ? colors.primary : colors.cardBorder,
                        color: activeUnit === 'second' ? colors.primary : colors.text,
                      },
                    ]}
                    value={secondInput}
                    onChangeText={handleSecondTextChange}
                    keyboardType="number-pad"
                    maxLength={2}
                    selectTextOnFocus
                    onFocus={() => setActiveUnit('second')}
                  />
                  <Text style={[styles.timeBoxSubLabel, { color: colors.textSecondary }]}>Second</Text>
                </View>
              </>
            )}

            {/* 12-Hour AM/PM Toggle */}
            {!is24h && (
              <View style={[styles.periodCol, { borderColor: colors.cardBorder }]}>
                <Pressable
                  style={[
                    styles.periodBtn,
                    !isPM && [styles.periodBtnActive, { backgroundColor: colors.primaryBg }],
                  ]}
                  onPress={() => togglePeriod(false)}>
                  <Text
                    style={[
                      styles.periodText,
                      { color: !isPM ? colors.primary : colors.textSecondary },
                    ]}>
                    AM
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.periodBtn,
                    isPM && [styles.periodBtnActive, { backgroundColor: colors.primaryBg }],
                  ]}
                  onPress={() => togglePeriod(true)}>
                  <Text
                    style={[
                      styles.periodText,
                      { color: isPM ? colors.primary : colors.textSecondary },
                    ]}>
                    PM
                  </Text>
                </Pressable>
              </View>
            )}
          </View>

          {/* Mode 1: Dial Face */}
          {displayMode === 'dial' && (
            <View
              ref={dialRef}
              style={[styles.dialContainer, { backgroundColor: colors.inputBg }]}
              onLayout={onDialLayout}
              {...panResponder.panHandlers}>
              {/* Pointer Needle & Selector Thumb */}
              <View
                pointerEvents="none"
                style={[
                  styles.needlePivot,
                  {
                    transform: [{ rotate: `${needleAngle}deg` }],
                  },
                ]}>
                <View
                  pointerEvents="none"
                  style={[
                    styles.needleArm,
                    {
                      height: needleRadius,
                      backgroundColor: colors.primary,
                    },
                  ]}
                />
                <View
                  pointerEvents="none"
                  style={[
                    styles.needleThumb,
                    {
                      bottom: needleRadius - 16,
                      backgroundColor: colors.primary,
                    },
                  ]}
                />
              </View>

              {/* Center Dot */}
              <View pointerEvents="none" style={[styles.centerPivotDot, { backgroundColor: colors.primary }]} />

              {/* Numbers */}
              {activeUnit === 'hour'
                ? hourNumbers.map((item, idx) => (
                    <View
                      key={`hour-${idx}-${item.label}`}
                      pointerEvents="none"
                      style={[
                        styles.numberWrap,
                        {
                          left: item.x - 16,
                          top: item.y - 16,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.numberText,
                          {
                            color: item.isSelected ? '#ffffff' : colors.text,
                            fontSize: item.isSmall ? 11 : 13.5,
                            fontWeight: item.isSelected ? '700' : '500',
                          },
                        ]}>
                        {item.label}
                      </Text>
                    </View>
                  ))
                : minuteNumbers.map((item, idx) => (
                    <View
                      key={`minute-${idx}-${item.label}`}
                      pointerEvents="none"
                      style={[
                        styles.numberWrap,
                        {
                          left: item.x - 16,
                          top: item.y - 16,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.numberText,
                          {
                            color: item.isSelected ? '#ffffff' : colors.text,
                            fontSize: 13,
                            fontWeight: item.isSelected ? '700' : '500',
                          },
                        ]}>
                        {item.label}
                      </Text>
                    </View>
                  ))}
            </View>
          )}

          {/* Optional Seconds Toggle Pill */}
          {allowOmitSeconds && (
            <View style={styles.includeSecondsRow}>
              <Pressable
                style={[
                  styles.includeSecondsPill,
                  {
                    backgroundColor: includeSeconds ? colors.primaryBg : colors.inputBg,
                    borderColor: includeSeconds ? colors.primary : colors.cardBorder,
                  },
                ]}
                onPress={() => {
                  triggerHaptic('selection');
                  setIncludeSeconds((prev) => {
                    const next = !prev;
                    if (!next && activeUnit === 'second') {
                      setActiveUnit('minute');
                    }
                    return next;
                  });
                }}>
                <Ionicons
                  name={includeSeconds ? 'checkbox' : 'square-outline'}
                  size={15}
                  color={includeSeconds ? colors.primary : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.includeSecondsText,
                    { color: includeSeconds ? colors.primary : colors.textSecondary },
                  ]}>
                  Include seconds
                </Text>
              </Pressable>
            </View>
          )}

          {/* Action Row */}
          <View style={styles.footerRow}>
            {/* Toggle Mode Button (Clock <-> Keyboard) */}
            <Pressable
              style={styles.modeToggleBtn}
              onPress={() => {
                triggerHaptic('selection');
                setDisplayMode((m) => (m === 'dial' ? 'keypad' : 'dial'));
              }}
              hitSlop={8}>
              <Ionicons
                name={displayMode === 'dial' ? 'keypad-outline' : 'time-outline'}
                size={22}
                color={colors.textSecondary}
              />
            </Pressable>

            {/* Cancel and OK Buttons */}
            <View style={styles.footerActions}>
              <Pressable
                style={styles.actionBtn}
                onPress={() => {
                  triggerHaptic('selection');
                  onClose();
                }}>
                <Text style={[styles.actionBtnText, { color: colors.primary }]}>Cancel</Text>
              </Pressable>
              <Pressable style={styles.actionBtn} onPress={handleConfirm}>
                <Text style={[styles.actionBtnText, { color: colors.primary, fontWeight: '700' }]}>
                  OK
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  dialogCard: {
    width: 320,
    borderRadius: 24,
    borderWidth: 1,
    paddingTop: 20,
    paddingHorizontal: 20,
    paddingBottom: 16,
    elevation: 8,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
  },
  dialogTitle: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginBottom: 16,
  },
  timeDisplayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  timeBox: {
    width: 86,
    height: 64,
    borderRadius: 14,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timeBoxActive: {
    borderWidth: 2,
  },
  timeBoxText: {
    fontSize: 38,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  timeBoxColumn: {
    alignItems: 'center',
  },
  timeBoxSubLabel: {
    fontSize: 11,
    marginTop: 4,
    fontWeight: '600',
  },
  timeInputBox: {
    fontSize: 38,
    fontWeight: '700',
    textAlign: 'center',
    padding: 0,
    fontVariant: ['tabular-nums'],
  },
  colonText: {
    fontSize: 32,
    fontWeight: '700',
    marginHorizontal: 10,
    marginBottom: 4,
  },
  periodCol: {
    marginLeft: 12,
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },
  periodBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    alignItems: 'center',
  },
  periodBtnActive: {
    elevation: 1,
  },
  periodText: {
    fontSize: 12,
    fontWeight: '700',
  },
  dialContainer: {
    width: DIAL_SIZE,
    height: DIAL_SIZE,
    borderRadius: DIAL_SIZE / 2,
    alignSelf: 'center',
    position: 'relative',
    marginVertical: 4,
  },
  needlePivot: {
    position: 'absolute',
    left: CENTER,
    top: CENTER,
    width: 0,
    height: 0,
    alignItems: 'center',
  },
  needleArm: {
    position: 'absolute',
    bottom: 0,
    width: 2,
    left: -1,
  },
  needleThumb: {
    position: 'absolute',
    width: 32,
    height: 32,
    borderRadius: 16,
    left: -16,
  },
  centerPivotDot: {
    position: 'absolute',
    left: CENTER - 4,
    top: CENTER - 4,
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  numberWrap: {
    position: 'absolute',
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberText: {
    fontVariant: ['tabular-nums'],
  },
  keypadContainer: {
    height: DIAL_SIZE,
    justifyContent: 'center',
    alignItems: 'center',
  },
  keypadInputsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  keypadInputGroup: {
    alignItems: 'center',
  },
  keypadTextInput: {
    width: 90,
    height: 72,
    borderRadius: 14,
    borderWidth: 2,
    fontSize: 40,
    fontWeight: '700',
    textAlign: 'center',
  },
  keypadSubLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 6,
  },
  keypadColon: {
    fontSize: 36,
    fontWeight: '700',
    marginHorizontal: 10,
    marginBottom: 20,
  },
  includeSecondsRow: {
    alignItems: 'center',
    marginTop: 12,
    marginBottom: 2,
  },
  includeSecondsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  includeSecondsText: {
    fontSize: 12,
    fontWeight: '600',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 18,
    paddingTop: 10,
  },
  modeToggleBtn: {
    padding: 8,
    borderRadius: 20,
  },
  footerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  actionBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  actionBtnText: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
});
