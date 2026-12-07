import { Platform, PlatformColor, ColorValue } from 'react-native';

export type ThemeMode = 'dark' | 'light';

export type ThemePresetId =
  | 'midnight'
  | 'dynamic'
  | 'amoled'
  | 'amethyst'
  | 'emerald'
  | 'crimson'
  | 'ochre'
  | 'tmdb'
  | 'custom';

export interface ThemeColors {
  background: ColorValue;
  card: ColorValue;
  cardBorder: ColorValue;
  cardSelected: ColorValue;
  primary: ColorValue;
  primaryBg: ColorValue;
  primaryText: ColorValue;
  text: ColorValue;
  textSecondary: ColorValue;
  textMuted: ColorValue;
  inputBg: ColorValue;
  headerBg: ColorValue;
  tabBg: ColorValue;
  tabBorder: ColorValue;
  divider: ColorValue;
  danger: ColorValue;
  warning: ColorValue;
  success: ColorValue;
}

export interface ThemePresetMeta {
  id: ThemePresetId;
  label: string;
  description: string;
  lightLabel: string;
  lightDescription: string;
  accentPreview: string;
  lightAccentPreview?: string;
  darkBgPreview: string;
  lightBgPreview: string;
}

export function isDynamicThemeSupported(): boolean {
  return (
    Platform.OS === 'android' &&
    typeof Platform.Version === 'number' &&
    Platform.Version >= 31
  );
}

export const THEME_PRESET_METAS: ThemePresetMeta[] = [
  {
    id: 'dynamic',
    label: 'Dynamic Material You',
    description: 'Adapts to your device wallpaper colors (Android 12+)',
    lightLabel: 'Dynamic Material You',
    lightDescription: 'Adapts to your device wallpaper colors (Android 12+)',
    accentPreview: '#80b4f8',
    darkBgPreview: '#131418',
    lightBgPreview: '#f8f9fc',
  },
  {
    id: 'midnight',
    label: 'Midnight Slate',
    description: 'Deep navy slate with sky blue accents',
    lightLabel: 'Daylight Slate',
    lightDescription: 'Clean cool slate with ocean blue accents',
    accentPreview: '#38bdf8',
    lightAccentPreview: '#0284c7',
    darkBgPreview: '#0d1017',
    lightBgPreview: '#f8fafc',
  },
  {
    id: 'tmdb',
    label: 'TMDB Deep Ocean',
    description: 'Dark TMDB navy with cyan accents',
    lightLabel: 'TMDB Coastal',
    lightDescription: 'Soft sky light theme with TMDB cyan accents',
    accentPreview: '#01b4e4',
    darkBgPreview: '#0d253f',
    lightBgPreview: '#f0f9ff',
  },
  {
    id: 'amoled',
    label: 'Pure AMOLED',
    description: 'True pitch black (#000000) for OLED screens',
    lightLabel: 'Pure White',
    lightDescription: 'Crisp pure white (#ffffff) high-contrast theme',
    accentPreview: '#60a5fa',
    lightAccentPreview: '#2563eb',
    darkBgPreview: '#000000',
    lightBgPreview: '#ffffff',
  },
  {
    id: 'amethyst',
    label: 'Amethyst',
    description: 'Deep dark violet with vibrant purple accents',
    lightLabel: 'Soft Lavender',
    lightDescription: 'Light lilac surfaces with rich purple accents',
    accentPreview: '#a855f7',
    lightAccentPreview: '#7e22ce',
    darkBgPreview: '#0e0a16',
    lightBgPreview: '#faf5ff',
  },
  {
    id: 'emerald',
    label: 'Forest Emerald',
    description: 'Dark evergreen with vibrant mint accents',
    lightLabel: 'Mint Meadow',
    lightDescription: 'Fresh soft mint with emerald accents',
    accentPreview: '#10b981',
    lightAccentPreview: '#059669',
    darkBgPreview: '#06130d',
    lightBgPreview: '#f0fdf4',
  },
  {
    id: 'crimson',
    label: 'Wine Crimson',
    description: 'Rich dark ruby with rose accents',
    lightLabel: 'Blush Rose',
    lightDescription: 'Soft rose light theme with crimson accents',
    accentPreview: '#f43f5e',
    lightAccentPreview: '#e11d48',
    darkBgPreview: '#15080e',
    lightBgPreview: '#fff1f2',
  },
  {
    id: 'ochre',
    label: 'Sand Ochre',
    description: 'Warm dark amber with golden highlights',
    lightLabel: 'Warm Ivory',
    lightDescription: 'Sunlit cream surfaces with golden amber accents',
    accentPreview: '#f59e0b',
    lightAccentPreview: '#d97706',
    darkBgPreview: '#141008',
    lightBgPreview: '#fefce8',
  },
  {
    id: 'custom',
    label: 'Custom Accent',
    description: 'Pick your own custom accent color',
    lightLabel: 'Custom Accent',
    lightDescription: 'Pick your own custom accent color',
    accentPreview: '#a855f7',
    darkBgPreview: '#0d1017',
    lightBgPreview: '#ffffff',
  },
];

export function getThemePresetMeta(
  id: ThemePresetId,
  mode: ThemeMode
): { label: string; description: string } {
  const found = THEME_PRESET_METAS.find((p) => p.id === id);
  if (!found) {
    return { label: 'Theme', description: '' };
  }
  if (mode === 'light') {
    return { label: found.lightLabel, description: found.lightDescription };
  }
  return { label: found.label, description: found.description };
}

export function getDynamicThemeColors(mode: ThemeMode): ThemeColors {
  if (!isDynamicThemeSupported()) {
    return PRESET_THEMES.midnight[mode];
  }

  if (mode === 'dark') {
    return {
      background: PlatformColor('@android:color/system_neutral1_900'),
      card: PlatformColor('@android:color/system_neutral1_800'),
      cardBorder: PlatformColor('@android:color/system_neutral2_700'),
      cardSelected: PlatformColor('@android:color/system_neutral1_700'),
      primary: PlatformColor('@android:color/system_accent1_300'),
      primaryBg: PlatformColor('@android:color/system_accent1_800'),
      primaryText: PlatformColor('@android:color/system_neutral1_900'),
      text: PlatformColor('@android:color/system_neutral1_50'),
      textSecondary: PlatformColor('@android:color/system_neutral2_200'),
      textMuted: PlatformColor('@android:color/system_neutral2_400'),
      inputBg: PlatformColor('@android:color/system_neutral1_900'),
      headerBg: PlatformColor('@android:color/system_neutral1_900'),
      tabBg: PlatformColor('@android:color/system_neutral1_900'),
      tabBorder: PlatformColor('@android:color/system_neutral2_800'),
      divider: PlatformColor('@android:color/system_neutral2_800'),
      danger: '#ef4444',
      warning: '#f59e0b',
      success: '#22c55e',
    };
  }

  return {
    background: PlatformColor('@android:color/system_neutral1_50'),
    card: PlatformColor('@android:color/system_neutral1_10'),
    cardBorder: PlatformColor('@android:color/system_neutral2_200'),
    cardSelected: PlatformColor('@android:color/system_neutral1_100'),
    primary: PlatformColor('@android:color/system_accent1_600'),
    primaryBg: PlatformColor('@android:color/system_accent1_100'),
    primaryText: '#ffffff',
    text: PlatformColor('@android:color/system_neutral1_900'),
    textSecondary: PlatformColor('@android:color/system_neutral2_700'),
    textMuted: PlatformColor('@android:color/system_neutral2_500'),
    inputBg: PlatformColor('@android:color/system_neutral1_100'),
    headerBg: PlatformColor('@android:color/system_neutral1_50'),
    tabBg: PlatformColor('@android:color/system_neutral1_50'),
    tabBorder: PlatformColor('@android:color/system_neutral2_200'),
    divider: PlatformColor('@android:color/system_neutral2_200'),
    danger: '#ef4444',
    warning: '#f59e0b',
    success: '#22c55e',
  };
}

export const PRESET_THEMES: Record<Exclude<ThemePresetId, 'custom' | 'dynamic'>, { dark: ThemeColors; light: ThemeColors }> = {
  midnight: {
    dark: {
      background: '#0d1017',
      card: '#161b26',
      cardBorder: '#263043',
      cardSelected: '#222d42',
      primary: '#38bdf8',
      primaryBg: 'rgba(56, 189, 248, 0.16)',
      primaryText: '#0369a1',
      text: '#f8fafc',
      textSecondary: '#94a3b8',
      textMuted: '#64748b',
      inputBg: '#111622',
      headerBg: '#0d1017',
      tabBg: '#0d1017',
      tabBorder: '#1e2433',
      divider: '#1e2433',
      danger: '#ef4444',
      warning: '#f59e0b',
      success: '#22c55e',
    },
    light: {
      background: '#f8fafc',
      card: '#ffffff',
      cardBorder: '#e2e8f0',
      cardSelected: '#f1f5f9',
      primary: '#0284c7',
      primaryBg: 'rgba(2, 132, 199, 0.12)',
      primaryText: '#ffffff',
      text: '#0f172a',
      textSecondary: '#475569',
      textMuted: '#64748b',
      inputBg: '#ffffff',
      headerBg: '#ffffff',
      tabBg: '#ffffff',
      tabBorder: '#e2e8f0',
      divider: '#e2e8f0',
      danger: '#dc2626',
      warning: '#d97706',
      success: '#16a34a',
    },
  },
  amoled: {
    dark: {
      background: '#000000',
      card: '#0c0c0e',
      cardBorder: '#27272a',
      cardSelected: '#18181b',
      primary: '#60a5fa',
      primaryBg: 'rgba(96, 165, 250, 0.16)',
      primaryText: '#1d4ed8',
      text: '#ffffff',
      textSecondary: '#a1a1aa',
      textMuted: '#71717a',
      inputBg: '#141416',
      headerBg: '#000000',
      tabBg: '#000000',
      tabBorder: '#1f1f23',
      divider: '#27272a',
      danger: '#f87171',
      warning: '#fbbf24',
      success: '#4ade80',
    },
    light: {
      background: '#ffffff',
      card: '#f4f4f5',
      cardBorder: '#d4d4d8',
      cardSelected: '#e4e4e7',
      primary: '#2563eb',
      primaryBg: 'rgba(37, 99, 235, 0.12)',
      primaryText: '#ffffff',
      text: '#09090b',
      textSecondary: '#52525b',
      textMuted: '#71717a',
      inputBg: '#ffffff',
      headerBg: '#ffffff',
      tabBg: '#ffffff',
      tabBorder: '#e4e4e7',
      divider: '#e4e4e7',
      danger: '#dc2626',
      warning: '#d97706',
      success: '#16a34a',
    },
  },
  amethyst: {
    dark: {
      background: '#0e0a16',
      card: '#171124',
      cardBorder: '#2d2244',
      cardSelected: '#231a38',
      primary: '#a855f7',
      primaryBg: 'rgba(168, 85, 247, 0.16)',
      primaryText: '#c084fc',
      text: '#f5f3ff',
      textSecondary: '#c4b5fd',
      textMuted: '#8b7aad',
      inputBg: '#120d1d',
      headerBg: '#0e0a16',
      tabBg: '#0e0a16',
      tabBorder: '#241b38',
      divider: '#2d2244',
      danger: '#ef4444',
      warning: '#f59e0b',
      success: '#22c55e',
    },
    light: {
      background: '#faf5ff',
      card: '#ffffff',
      cardBorder: '#e9d5ff',
      cardSelected: '#f3e8ff',
      primary: '#7e22ce',
      primaryBg: 'rgba(126, 34, 206, 0.12)',
      primaryText: '#ffffff',
      text: '#2e1065',
      textSecondary: '#6b21a8',
      textMuted: '#7c6599',
      inputBg: '#fdfaff',
      headerBg: '#ffffff',
      tabBg: '#ffffff',
      tabBorder: '#e9d5ff',
      divider: '#e9d5ff',
      danger: '#dc2626',
      warning: '#d97706',
      success: '#16a34a',
    },
  },
  emerald: {
    dark: {
      background: '#06130d',
      card: '#0e2218',
      cardBorder: '#193f2c',
      cardSelected: '#163827',
      primary: '#10b981',
      primaryBg: 'rgba(16, 185, 129, 0.16)',
      primaryText: '#047857',
      text: '#f0fdf4',
      textSecondary: '#86efac',
      textMuted: '#4ade80',
      inputBg: '#0b1a13',
      headerBg: '#06130d',
      tabBg: '#06130d',
      tabBorder: '#163926',
      divider: '#193f2c',
      danger: '#f87171',
      warning: '#fbbf24',
      success: '#34d399',
    },
    light: {
      background: '#f0fdf4',
      card: '#ffffff',
      cardBorder: '#bbf7d0',
      cardSelected: '#dcfce7',
      primary: '#059669',
      primaryBg: 'rgba(5, 150, 105, 0.12)',
      primaryText: '#ffffff',
      text: '#064e3b',
      textSecondary: '#15803d',
      textMuted: '#16a34a',
      inputBg: '#f7fee7',
      headerBg: '#ffffff',
      tabBg: '#ffffff',
      tabBorder: '#bbf7d0',
      divider: '#bbf7d0',
      danger: '#dc2626',
      warning: '#d97706',
      success: '#16a34a',
    },
  },
  crimson: {
    dark: {
      background: '#15080e',
      card: '#240f1a',
      cardBorder: '#471e35',
      cardSelected: '#381628',
      primary: '#f43f5e',
      primaryBg: 'rgba(244, 63, 94, 0.16)',
      primaryText: '#be123c',
      text: '#fff1f2',
      textSecondary: '#fda4af',
      textMuted: '#fb7185',
      inputBg: '#1c0b15',
      headerBg: '#15080e',
      tabBg: '#15080e',
      tabBorder: '#3d182c',
      divider: '#471e35',
      danger: '#f43f5e',
      warning: '#fbbf24',
      success: '#4ade80',
    },
    light: {
      background: '#fff1f2',
      card: '#ffffff',
      cardBorder: '#fecdd3',
      cardSelected: '#ffe4e6',
      primary: '#e11d48',
      primaryBg: 'rgba(225, 29, 72, 0.12)',
      primaryText: '#ffffff',
      text: '#881337',
      textSecondary: '#9f1239',
      textMuted: '#be123c',
      inputBg: '#fff5f7',
      headerBg: '#ffffff',
      tabBg: '#ffffff',
      tabBorder: '#fecdd3',
      divider: '#fecdd3',
      danger: '#dc2626',
      warning: '#d97706',
      success: '#16a34a',
    },
  },
  ochre: {
    dark: {
      background: '#141008',
      card: '#231c10',
      cardBorder: '#453a20',
      cardSelected: '#362d19',
      primary: '#f59e0b',
      primaryBg: 'rgba(245, 158, 11, 0.16)',
      primaryText: '#b45309',
      text: '#fffbeb',
      textSecondary: '#fde68a',
      textMuted: '#fbbf24',
      inputBg: '#1b160d',
      headerBg: '#141008',
      tabBg: '#141008',
      tabBorder: '#3b311b',
      divider: '#453a20',
      danger: '#ef4444',
      warning: '#f59e0b',
      success: '#22c55e',
    },
    light: {
      background: '#fefce8',
      card: '#ffffff',
      cardBorder: '#fde047',
      cardSelected: '#fef9c3',
      primary: '#d97706',
      primaryBg: 'rgba(217, 119, 6, 0.12)',
      primaryText: '#ffffff',
      text: '#78350f',
      textSecondary: '#92400e',
      textMuted: '#b45309',
      inputBg: '#fffdf5',
      headerBg: '#ffffff',
      tabBg: '#ffffff',
      tabBorder: '#fde047',
      divider: '#fde047',
      danger: '#dc2626',
      warning: '#d97706',
      success: '#16a34a',
    },
  },
  tmdb: {
    dark: {
      background: '#0d253f',
      card: '#13385c',
      cardBorder: '#1c4d7e',
      cardSelected: '#19426c',
      primary: '#01b4e4',
      primaryBg: 'rgba(1, 180, 228, 0.16)',
      primaryText: '#01b4e4',
      text: '#f0f9ff',
      textSecondary: '#90cea1',
      textMuted: '#67a3b6',
      inputBg: '#091c30',
      headerBg: '#0d253f',
      tabBg: '#0d253f',
      tabBorder: '#173c62',
      divider: '#1c4d7e',
      danger: '#ef4444',
      warning: '#f59e0b',
      success: '#90cea1',
    },
    light: {
      background: '#f0f9ff',
      card: '#ffffff',
      cardBorder: '#bae6fd',
      cardSelected: '#e0f2fe',
      primary: '#01b4e4',
      primaryBg: 'rgba(1, 180, 228, 0.12)',
      primaryText: '#ffffff',
      text: '#0d253f',
      textSecondary: '#0284c7',
      textMuted: '#51869e',
      inputBg: '#f8fafc',
      headerBg: '#ffffff',
      tabBg: '#ffffff',
      tabBorder: '#bae6fd',
      divider: '#bae6fd',
      danger: '#dc2626',
      warning: '#d97706',
      success: '#10b981',
    },
  },
};

export const QUICK_ACCENTS = [
  { name: 'TMDB Cyan', hex: '#01b4e4' },
  { name: 'TMDB Mint', hex: '#90cea1' },
  { name: 'Sky Blue', hex: '#38bdf8' },
  { name: 'Royal Blue', hex: '#3b82f6' },
  { name: 'Neon Purple', hex: '#a855f7' },
  { name: 'Violet', hex: '#8b5cf6' },
  { name: 'Rose Pink', hex: '#ec4899' },
  { name: 'Wine Crimson', hex: '#f43f5e' },
  { name: 'Sunset Orange', hex: '#f97316' },
  { name: 'Amber Ochre', hex: '#f59e0b' },
  { name: 'Forest Emerald', hex: '#10b981' },
  { name: 'Teal Cyan', hex: '#06b6d4' },
];

export const Fonts = Platform.select({
  ios: {
    sans: 'system-ui',
    serif: 'ui-serif',
    rounded: 'ui-rounded',
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;

export const Colors = {
  light: {
    text: PRESET_THEMES.midnight.light.text,
    background: PRESET_THEMES.midnight.light.background,
    backgroundElement: PRESET_THEMES.midnight.light.card,
    backgroundSelected: PRESET_THEMES.midnight.light.cardSelected,
    textSecondary: PRESET_THEMES.midnight.light.textSecondary,
  },
  dark: {
    text: PRESET_THEMES.midnight.dark.text,
    background: PRESET_THEMES.midnight.dark.background,
    backgroundElement: PRESET_THEMES.midnight.dark.card,
    backgroundSelected: PRESET_THEMES.midnight.dark.cardSelected,
    textSecondary: PRESET_THEMES.midnight.dark.textSecondary,
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;
