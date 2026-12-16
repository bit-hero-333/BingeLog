import { Ionicons } from '@expo/vector-icons';
import type {
  MediaType,
  ReadingPlatformDisplayStrategy,
  ReadingPlatformId,
} from '@/types/media';

export interface StorefrontLinkItem {
  id: string;
  platformId: ReadingPlatformId;
  platformName: string;
  url: string;
  icon: keyof typeof Ionicons.glyphMap;
  countryCode?: string;
}

interface StorefrontRule {
  platformId: ReadingPlatformId;
  displayName: string;
  icon: keyof typeof Ionicons.glyphMap;
  keywords: string[];
  domains?: Record<string, string>;
}

const TRACKER_KEYWORDS = [
  'goodreads',
  'storygraph',
  'thestorygraph',
  'librarything',
  'inventaire',
  'openlibrary',
  'open library',
  'hardcover',
  'worldcat',
  'isfdb',
  'bookbrainz',
  'babelio',
  'lovelybooks',
  'myanimelist',
  'anilist',
];

const STOREFRONT_RULES: StorefrontRule[] = [
  {
    platformId: 'audible',
    displayName: 'Audible',
    icon: 'headset-outline',
    keywords: ['audible'],
    domains: {
      US: 'audible.com',
      GB: 'audible.co.uk',
      UK: 'audible.co.uk',
      DE: 'audible.de',
      FR: 'audible.fr',
      CA: 'audible.ca',
      AU: 'audible.com.au',
      JP: 'audible.co.jp',
      IT: 'audible.it',
      ES: 'audible.es',
      IN: 'audible.in',
      BR: 'audible.com.br',
    },
  },
  {
    platformId: 'kindle',
    displayName: 'Kindle',
    icon: 'tablet-portrait-outline',
    keywords: ['kindle'],
    domains: {
      US: 'amazon.com',
      GB: 'amazon.co.uk',
      UK: 'amazon.co.uk',
      DE: 'amazon.de',
      FR: 'amazon.fr',
      CA: 'amazon.ca',
      AU: 'amazon.com.au',
      JP: 'amazon.co.jp',
      IT: 'amazon.it',
      ES: 'amazon.es',
      NL: 'amazon.nl',
      SE: 'amazon.se',
      PL: 'amazon.pl',
      IN: 'amazon.in',
      BR: 'amazon.com.br',
    },
  },
  {
    platformId: 'amazon',
    displayName: 'Amazon',
    icon: 'cart-outline',
    keywords: ['amazon'],
    domains: {
      US: 'amazon.com',
      GB: 'amazon.co.uk',
      UK: 'amazon.co.uk',
      DE: 'amazon.de',
      FR: 'amazon.fr',
      CA: 'amazon.ca',
      AU: 'amazon.com.au',
      JP: 'amazon.co.jp',
      IT: 'amazon.it',
      ES: 'amazon.es',
      NL: 'amazon.nl',
      SE: 'amazon.se',
      PL: 'amazon.pl',
      IN: 'amazon.in',
      BR: 'amazon.com.br',
    },
  },
  {
    platformId: 'apple_books',
    displayName: 'Apple Books',
    icon: 'book-outline',
    keywords: ['apple', 'itunes', 'ibooks', 'books.apple.com'],
  },
  {
    platformId: 'google_play',
    displayName: 'Google Play Books',
    icon: 'logo-google-playstore',
    keywords: ['google'],
  },
  {
    platformId: 'kobo',
    displayName: 'Rakuten Kobo',
    icon: 'reader-outline',
    keywords: ['kobo'],
  },
  {
    platformId: 'bookshop',
    displayName: 'Bookshop.org',
    icon: 'storefront-outline',
    keywords: ['bookshop'],
  },
  {
    platformId: 'abebooks',
    displayName: 'AbeBooks',
    icon: 'library-outline',
    keywords: ['abebooks'],
    domains: {
      US: 'abebooks.com',
      GB: 'abebooks.co.uk',
      UK: 'abebooks.co.uk',
      DE: 'abebooks.de',
      FR: 'abebooks.fr',
      IT: 'abebooks.it',
      ES: 'iberlibro.com',
    },
  },
  {
    platformId: 'manga_plus',
    displayName: 'MANGA Plus',
    icon: 'journal-outline',
    keywords: ['manga plus', 'mangaplus'],
  },
  {
    platformId: 'viz',
    displayName: 'VIZ Media',
    icon: 'book-outline',
    keywords: ['viz'],
  },
  {
    platformId: 'shonen_jump',
    displayName: 'Shonen Jump',
    icon: 'flash-outline',
    keywords: ['shonen jump', 'shonenjump'],
  },
];

export interface RawPlatformMappingInput {
  platformName: string;
  url: string;
  externalId?: string;
  countryCode?: string | null;
}

export function isTrackerSite(platformName?: string, url?: string): boolean {
  const hay = `${platformName || ''} ${url || ''}`.toLowerCase();
  return TRACKER_KEYWORDS.some((kw) => hay.includes(kw));
}

function matchStorefrontRule(platformName?: string, url?: string): StorefrontRule | null {
  if (isTrackerSite(platformName, url)) return null;
  const hay = `${platformName || ''} ${url || ''}`.toLowerCase();
  for (const rule of STOREFRONT_RULES) {
    if (rule.keywords.some((kw) => hay.includes(kw))) {
      return rule;
    }
  }
  return null;
}

function getDomainForRegion(rule: StorefrontRule, regionCode?: string | null): string | null {
  if (!rule.domains) return null;
  const cc = (regionCode || 'US').toUpperCase();
  return rule.domains[cc] || rule.domains.US || 'amazon.com';
}

function isImageUrl(url?: string): boolean {
  if (!url) return false;
  const lower = url.trim().toLowerCase();
  return (
    lower.includes('pictures.abebooks.com') ||
    /\.(jpe?g|png|webp|gif|bmp)(\?.*)?$/i.test(lower)
  );
}

function buildSafeStorefrontUrl(
  rule: StorefrontRule,
  rawUrl: string,
  title: string,
  regionCode?: string | null,
  primaryAuthor?: string
): string {
  const targetRegion = (regionCode || 'US').toUpperCase();
  const safeRawUrl = isImageUrl(rawUrl) ? '' : rawUrl;
  const searchQuery = [title.trim(), primaryAuthor?.trim()].filter(Boolean).join(' ').trim();
  const encodedQuery = encodeURIComponent(searchQuery || title.trim());

  if (rule.platformId === 'audible') {
    const domain = getDomainForRegion(rule, targetRegion) || 'audible.com';
    return `https://www.${domain}/search?keywords=${encodedQuery}`;
  }

  if (rule.platformId === 'amazon' || rule.platformId === 'kindle') {
    const domain = getDomainForRegion(rule, targetRegion) || 'amazon.com';
    if (rule.platformId === 'kindle') {
      return `https://www.${domain}/s?k=${encodedQuery}&i=digital-text`;
    }
    return `https://www.${domain}/s?k=${encodedQuery}`;
  }

  if (rule.platformId === 'google_play') {
    return `https://play.google.com/store/search?q=${encodedQuery}&c=books`;
  }

  if (rule.platformId === 'kobo') {
    return `https://www.kobo.com/search?query=${encodedQuery}`;
  }

  if (rule.platformId === 'bookshop') {
    return `https://bookshop.org/search?keywords=${encodedQuery}`;
  }

  if (rule.platformId === 'abebooks') {
    const domain = getDomainForRegion(rule, targetRegion) || 'abebooks.com';
    return `https://www.${domain}/servlet/SearchResults?kn=${encodedQuery}`;
  }

  if (rule.platformId === 'apple_books') {
    if (safeRawUrl && safeRawUrl.toLowerCase().includes('books.apple.com')) {
      return safeRawUrl;
    }
    return `https://books.apple.com/search?term=${encodedQuery}`;
  }

  // Manga official reader/publisher platforms keep their direct series URLs
  return safeRawUrl || rawUrl;
}

export function buildCleanStorefrontLinks(params: {
  rawMappings: RawPlatformMappingInput[];
  title: string;
  primaryAuthor?: string;
  mediaType: MediaType;
  isbnOrAsin?: string;
  activeRegion: string;
  worldwide: boolean;
  displayStrategy: ReadingPlatformDisplayStrategy;
  selectedPlatforms: ReadingPlatformId[];
  defaultEditionCountry?: string | null;
}): StorefrontLinkItem[] {
  const {
    rawMappings,
    title,
    primaryAuthor,
    mediaType,
    activeRegion,
    worldwide,
    displayStrategy,
    selectedPlatforms,
    defaultEditionCountry,
  } = params;

  if (displayStrategy === 'none') return [];

  const deduped = new Map<string, StorefrontLinkItem>();

  for (const mapping of rawMappings) {
    if (!mapping.url) continue;
    const rule = matchStorefrontRule(mapping.platformName, mapping.url);
    if (!rule) continue;

    // Show Audible only for audiobooks
    if (rule.platformId === 'audible' && mediaType !== 'audiobook') continue;
    if (
      displayStrategy === 'selected' &&
      !selectedPlatforms.includes(rule.platformId)
    ) {
      continue;
    }

    const mappingCountry = (mapping.countryCode || defaultEditionCountry || '').toUpperCase();
    const targetRegion = worldwide ? mappingCountry || activeRegion : activeRegion;

    // Region filter in regional mode when a mapping explicitly carries a foreign domain (unless domain-adaptable)
    if (!worldwide && mappingCountry && mappingCountry !== activeRegion.toUpperCase() && !rule.domains) {
      // Non-regional-adaptable storefront from another region still works if global (e.g., Apple Books / Kobo),
      // while region-adaptable stores (Amazon, Audible, Kindle) localize directly to activeRegion.
    }

    const safeUrl = buildSafeStorefrontUrl(
      rule,
      mapping.url,
      title,
      targetRegion,
      primaryAuthor
    );

    const countryTag = worldwide ? mappingCountry || undefined : undefined;
    const dedupeKey = worldwide
      ? `${rule.platformId}_${countryTag || 'GLOBAL'}`
      : rule.platformId;

    if (!deduped.has(dedupeKey)) {
      deduped.set(dedupeKey, {
        id: dedupeKey,
        platformId: rule.platformId,
        platformName: rule.displayName,
        url: safeUrl,
        icon: rule.icon,
        countryCode: countryTag,
      });
    }
  }

  return Array.from(deduped.values());
}

/**
 * Detect whether a Discover search query is an ISBN-10, ISBN-13, EAN-13, or UPC-12 code.
 */
export function extractIsbnOrUpc(
  rawQuery: string
): { code: string; kind: 'isbn13' | 'isbn10' | 'upc' } | null {
  const cleaned = rawQuery.replace(/[\s-]+/g, '').toUpperCase();
  if (!cleaned) return null;

  // 13-digit EAN/ISBN
  if (/^(978|979)\d{10}$/.test(cleaned)) {
    return { code: cleaned, kind: 'isbn13' };
  }
  // 10-digit ISBN
  if (/^\d{9}[\dX]$/.test(cleaned)) {
    return { code: cleaned, kind: 'isbn10' };
  }
  // 12-digit UPC-A (common on comics) or generic 13-digit EAN
  if (/^\d{12,13}$/.test(cleaned)) {
    return { code: cleaned, kind: 'upc' };
  }
  return null;
}
