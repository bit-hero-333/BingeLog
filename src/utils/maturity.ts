import type { MaturityFilterLevel } from '@/types/media';

const STRICT_MATURE_KEYWORDS = [
  'hentai',
  'erotica',
  'erotic',
  'smut',
  'ecchi',
  'adult',
  '18+',
  '16+',
  'nc-17',
  'xxx',
  'porn',
  'nsfw',
  'mature',
];

const EXPLICIT_18_KEYWORDS = [
  'hentai',
  'erotica',
  'erotic',
  'smut',
  'adult',
  '18+',
  'nc-17',
  'xxx',
  'porn',
  'nsfw',
];

/**
 * Compute full integer age in years from a YYYY-MM-DD local birthdate string.
 */
export function calculateAgeFromIsoDate(isoDate?: string | null): number | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [yStr, mStr, dStr] = isoDate.split('-');
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  const day = parseInt(dStr, 10);
  if (isNaN(year) || isNaN(month) || isNaN(day)) return null;

  const now = new Date();
  let age = now.getFullYear() - year;
  const monthDiff = now.getMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < day)) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}

export function isUserAdultVerified(birthdate?: string | null): boolean {
  const age = calculateAgeFromIsoDate(birthdate);
  return age !== null && age >= 18;
}

/**
 * Build MangaUpdates search exclusion arrays matching the user's maturity level.
 */
export function getMangaUpdatesMaturityParams(
  level: MaturityFilterLevel
): { excludeGenres: string[]; filterTypes: string[] } {
  if (level === 'strict') {
    return {
      excludeGenres: ['Hentai', 'Smut', 'Ecchi', 'Adult', 'Doujinshi'],
      filterTypes: ['Doujinshi'],
    };
  }
  if (level === 'hide_18') {
    return {
      excludeGenres: ['Hentai', 'Smut', 'Adult', 'Doujinshi'],
      filterTypes: ['Doujinshi'],
    };
  }
  return {
    excludeGenres: [],
    filterTypes: [],
  };
}

/**
 * Client-side maturity check for books, comics, and manga metadata entries.
 */
export function isMatureContentFiltered(
  entry: {
    title?: string;
    genres?: string[];
    tags?: string[];
    rating?: string;
    mangaType?: string;
    isAdult?: boolean;
  },
  level: MaturityFilterLevel
): boolean {
  if (level === 'show_all') {
    return false;
  }

  if (entry.isAdult) {
    return true;
  }

  const hay = [
    entry.title || '',
    entry.rating || '',
    entry.mangaType || '',
    ...(entry.genres || []),
    ...(entry.tags || []),
  ]
    .join(' ')
    .toLowerCase();

  if (hay.includes('doujinshi')) {
    return true;
  }

  const keywords = level === 'strict' ? STRICT_MATURE_KEYWORDS : EXPLICIT_18_KEYWORDS;
  return keywords.some((kw) => hay.includes(kw));
}
