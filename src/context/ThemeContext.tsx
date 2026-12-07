import React, { createContext, useContext, useEffect, useState, useMemo } from 'react';
import {
  ThemeMode,
  ThemePresetId,
  ThemeColors,
  PRESET_THEMES,
  getDynamicThemeColors,
} from '@/constants/theme';
import { StorageService, SavedThemeConfig } from '@/services/storage';

interface ThemeContextType {
  mode: ThemeMode;
  isDark: boolean;
  preset: ThemePresetId;
  colors: ThemeColors;
  customAccent: string;
  accentOverride: string | null;
  amoledAccent: string | null;
  customCardColor: string;
  setMode: (mode: ThemeMode) => Promise<void>;
  setPreset: (preset: ThemePresetId) => Promise<void>;
  setCustomAccent: (hex: string) => Promise<void>;
  setCustomCardColor: (hex: string) => Promise<void>;
  resetTheme: () => Promise<void>;
}

const DEFAULT_THEME_CONFIG: SavedThemeConfig = {
  mode: 'dark',
  preset: 'midnight',
  customAccent: '#a855f7',
  accentOverride: null,
  amoledAccent: null,
  customCardColor: '#161b26',
};

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

function normalizeHex(hex: string): string | null {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const r = clean[0] + clean[0];
    const g = clean[1] + clean[1];
    const b = clean[2] + clean[2];
    return `#${r}${g}${b}`.toLowerCase();
  }
  return null;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    const r = parseInt(clean.substring(0, 2), 16);
    const g = parseInt(clean.substring(2, 4), 16);
    const b = parseInt(clean.substring(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgba(56, 189, 248, ${alpha})`;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(DEFAULT_THEME_CONFIG.mode);
  const [preset, setPresetState] = useState<ThemePresetId>(DEFAULT_THEME_CONFIG.preset);
  const [customAccent, setCustomAccentState] = useState<string>(DEFAULT_THEME_CONFIG.customAccent || '#a855f7');
  const [accentOverride, setAccentOverrideState] = useState<string | null>(null);
  const [amoledAccent, setAmoledAccentState] = useState<string | null>(null);
  const [customCardColor, setCustomCardColorState] = useState<string>(DEFAULT_THEME_CONFIG.customCardColor || '#161b26');

  useEffect(() => {
    async function loadSavedTheme() {
      try {
        const saved = await StorageService.getThemeConfig();
        if (saved) {
          if (saved.mode) setModeState(saved.mode);
          const rawPreset = saved.preset as string | undefined;
          if (rawPreset === 'custom') {
            setPresetState('midnight');
            const migratedAccent = normalizeHex(saved.customAccent || '') || '#a855f7';
            setAccentOverrideState(migratedAccent);
            setCustomAccentState(migratedAccent);
          } else if (saved.preset) {
            setPresetState(saved.preset);
            setAccentOverrideState(
              saved.accentOverride ? normalizeHex(saved.accentOverride) : null
            );
          }
          if (saved.amoledAccent) {
            setAmoledAccentState(normalizeHex(saved.amoledAccent));
          }
          if (saved.customAccent) {
            setCustomAccentState(normalizeHex(saved.customAccent) || '#a855f7');
          }
          if (saved.customCardColor) setCustomCardColorState(saved.customCardColor);
        }
      } catch (e) {
        console.error('Failed to load theme config', e);
      }
    }
    loadSavedTheme();
  }, []);

  const saveConfig = async (updated: Partial<SavedThemeConfig>) => {
    const nextConfig: SavedThemeConfig = {
      mode: updated.mode ?? mode,
      preset: updated.preset ?? preset,
      customAccent: updated.customAccent ?? customAccent,
      accentOverride: updated.accentOverride !== undefined ? updated.accentOverride : accentOverride,
      amoledAccent: updated.amoledAccent !== undefined ? updated.amoledAccent : amoledAccent,
      customCardColor: updated.customCardColor ?? customCardColor,
    };
    await StorageService.saveThemeConfig(nextConfig);
  };

  const setMode = async (newMode: ThemeMode) => {
    setModeState(newMode);
    await saveConfig({ mode: newMode });
  };

  const setPreset = async (newPreset: ThemePresetId) => {
    // Switching presets clears temporary accentOverride while preserving amoledAccent
    setPresetState(newPreset);
    setAccentOverrideState(null);
    await saveConfig({ preset: newPreset, accentOverride: null });
  };

  const setCustomAccent = async (hex: string) => {
    const cleanHex = normalizeHex(hex);
    if (!cleanHex) return;

    setCustomAccentState(cleanHex);
    if (preset === 'amoled') {
      setAmoledAccentState(cleanHex);
      setAccentOverrideState(null);
      await saveConfig({
        amoledAccent: cleanHex,
        customAccent: cleanHex,
        accentOverride: null,
      });
    } else {
      setAccentOverrideState(cleanHex);
      await saveConfig({
        accentOverride: cleanHex,
        customAccent: cleanHex,
      });
    }
  };

  const setCustomCardColor = async (hex: string) => {
    const cleanHex = normalizeHex(hex);
    if (!cleanHex) return;
    setCustomCardColorState(cleanHex);
    await saveConfig({ customCardColor: cleanHex });
  };

  const resetTheme = async () => {
    setModeState('dark');
    setPresetState('midnight');
    setCustomAccentState('#a855f7');
    setAccentOverrideState(null);
    setAmoledAccentState(null);
    setCustomCardColorState('#161b26');
    await StorageService.saveThemeConfig(DEFAULT_THEME_CONFIG);
  };

  const isDark = mode === 'dark';

  const colors = useMemo<ThemeColors>(() => {
    const base =
      preset === 'dynamic'
        ? getDynamicThemeColors(mode)
        : (PRESET_THEMES[preset] || PRESET_THEMES.midnight)[mode];

    const activeAccent = preset === 'amoled' ? amoledAccent : accentOverride;
    if (!activeAccent) {
      return base;
    }

    return {
      ...base,
      primary: activeAccent,
      primaryBg: hexToRgba(activeAccent, isDark ? 0.16 : 0.12),
      primaryText: isDark ? activeAccent : '#ffffff',
    };
  }, [preset, mode, accentOverride, amoledAccent, isDark]);

  return (
    <ThemeContext.Provider
      value={{
        mode,
        isDark,
        preset,
        colors,
        customAccent,
        accentOverride,
        amoledAccent,
        customCardColor,
        setMode,
        setPreset,
        setCustomAccent,
        setCustomCardColor,
        resetTheme,
      }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useAppTheme(): ThemeContextType {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useAppTheme must be used within a ThemeProvider');
  }
  return context;
}
