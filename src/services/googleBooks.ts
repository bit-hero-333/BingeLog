const GOOGLE_BOOKS_BASE_URL = 'https://www.googleapis.com/books/v1/volumes';
const DEFAULT_TIMEOUT_MS = 15_000;

export interface GoogleBookItem {
  id: string;
  title: string;
  subtitle?: string;
  authors: string[];
  publisher?: string;
  publishedDate?: string;
  releaseYear?: string;
  description: string;
  pageCount: number | null;
  categories: string[];
  isbn13?: string;
  isbn10?: string;
  language?: string;
  averageRating?: number;
  ratingsCount?: number;
  coverUrl: string | null;
}

export interface GoogleBookSearchResult {
  items: GoogleBookItem[];
  totalItems: number;
}

export interface GoogleBooksTestResult {
  valid: boolean;
  message: string;
}

interface RawIndustryIdentifier {
  type?: string;
  identifier?: string;
}

interface RawGoogleBookVolume {
  id?: string;
  volumeInfo?: {
    title?: string;
    subtitle?: string;
    authors?: string[];
    publisher?: string;
    publishedDate?: string;
    description?: string;
    pageCount?: number;
    categories?: string[];
    industryIdentifiers?: RawIndustryIdentifier[];
    language?: string;
    averageRating?: number;
    ratingsCount?: number;
    imageLinks?: {
      thumbnail?: string;
      smallThumbnail?: string;
      medium?: string;
      large?: string;
    };
  };
}

function upgradeCoverUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  return trimmed
    .replace(/^http:\/\//i, 'https://')
    .replace(/&edge=curl/gi, '');
}

function stripHtml(input?: string): string {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractIsbn(
  identifiers: RawIndustryIdentifier[] | undefined,
  type: 'ISBN_13' | 'ISBN_10'
): string | undefined {
  if (!Array.isArray(identifiers)) return undefined;
  const match = identifiers.find((entry) => entry.type === type && entry.identifier);
  return match?.identifier;
}

const COMIC_CATEGORY_PATTERNS = [
  'comics',
  'graphic novels',
  'graphic novel',
  'manga',
  'comic books',
];

export function isGoogleBookComicCategory(categories: string[]): boolean {
  if (!Array.isArray(categories) || categories.length === 0) return false;
  return categories.some((cat) => {
    const lower = cat.toLowerCase();
    return COMIC_CATEGORY_PATTERNS.some((pat) => lower.includes(pat));
  });
}

function normalizeVolume(raw: RawGoogleBookVolume): GoogleBookItem {
  const info = raw.volumeInfo || {};
  const publishedDate = info.publishedDate || undefined;
  const yearMatch = publishedDate?.match(/^\d{4}/);
  const rawCover =
    info.imageLinks?.large ||
    info.imageLinks?.medium ||
    info.imageLinks?.thumbnail ||
    info.imageLinks?.smallThumbnail ||
    null;

  return {
    id: String(raw.id || ''),
    title: info.title || 'Untitled Book',
    subtitle: info.subtitle,
    authors: Array.isArray(info.authors) ? info.authors : [],
    publisher: info.publisher,
    publishedDate,
    releaseYear: yearMatch ? yearMatch[0] : undefined,
    description: stripHtml(info.description),
    pageCount: typeof info.pageCount === 'number' && info.pageCount > 0 ? info.pageCount : null,
    categories: Array.isArray(info.categories) ? info.categories : [],
    isbn13: extractIsbn(info.industryIdentifiers, 'ISBN_13'),
    isbn10: extractIsbn(info.industryIdentifiers, 'ISBN_10'),
    language: info.language,
    averageRating: typeof info.averageRating === 'number' ? info.averageRating : undefined,
    ratingsCount: typeof info.ratingsCount === 'number' ? info.ratingsCount : undefined,
    coverUrl: upgradeCoverUrl(rawCover),
  };
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort);
    }
  }

  try {
    return await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new Error('Request to Google Books timed out.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export const GoogleBooksService = {
  /**
   * Verifies a Google Books API key with a single lightweight ISBN lookup.
   */
  async testApiKey(apiKey: string): Promise<GoogleBooksTestResult> {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      return { valid: false, message: 'Please enter a Google Books API key.' };
    }

    const url = `${GOOGLE_BOOKS_BASE_URL}?q=isbn:9780140328721&maxResults=1&key=${encodeURIComponent(trimmed)}`;

    try {
      const response = await fetchWithTimeout(url, DEFAULT_TIMEOUT_MS);

      if (response.ok) {
        const data = (await response.json()) as { items?: unknown[]; totalItems?: number };
        if (typeof data === 'object' && data !== null) {
          return {
            valid: true,
            message: 'Connected to Google Books API.',
          };
        }
        return { valid: false, message: 'Unexpected response from Google Books API.' };
      }

      if (response.status === 400 || response.status === 403) {
        let detail = '';
        try {
          const errJson = (await response.json()) as { error?: { message?: string } };
          detail = errJson?.error?.message || '';
        } catch {
          // Ignore JSON parse errors on error bodies
        }
        const hint = detail
          ? `Google Books rejected this key: ${detail}`
          : 'Invalid API key or the Books API is not enabled in your Google Cloud project.';
        return { valid: false, message: hint };
      }

      if (response.status === 429) {
        return {
          valid: false,
          message: 'Google Books daily quota reached (HTTP 429). Try again later.',
        };
      }

      return {
        valid: false,
        message: `Google Books returned HTTP ${response.status}.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error connecting to Google Books.';
      return { valid: false, message: msg };
    }
  },

  /**
   * Search Google Books volumes by title, author, or ISBN.
   * Sets printType=books and filters out Comics/Graphic Novels/Manga categories by default
   * so comics stay cleanly separated inside Metron.
   */
  async searchBooks(
    query: string,
    apiKey: string,
    startIndex: number = 0,
    maxResults: number = 20,
    signal?: AbortSignal,
    excludeComics: boolean = true
  ): Promise<GoogleBookSearchResult> {
    const trimmedQuery = query.trim();
    const trimmedKey = apiKey.trim();
    if (!trimmedQuery || !trimmedKey) {
      return { items: [], totalItems: 0 };
    }

    const clampedMax = Math.max(1, Math.min(40, maxResults));
    const url =
      `${GOOGLE_BOOKS_BASE_URL}?q=${encodeURIComponent(trimmedQuery)}` +
      `&printType=books` +
      `&startIndex=${Math.max(0, startIndex)}` +
      `&maxResults=${clampedMax}` +
      `&key=${encodeURIComponent(trimmedKey)}`;

    const response = await fetchWithTimeout(url, DEFAULT_TIMEOUT_MS, signal);
    if (!response.ok) {
      throw new Error(`Google Books search failed (HTTP ${response.status})`);
    }

    const data = (await response.json()) as {
      items?: RawGoogleBookVolume[];
      totalItems?: number;
    };

    const rawItems = Array.isArray(data.items) ? data.items : [];
    const normalized = rawItems.map(normalizeVolume).filter((b) => Boolean(b.id));
    const filtered = excludeComics
      ? normalized.filter((b) => !isGoogleBookComicCategory(b.categories))
      : normalized;

    return {
      items: filtered,
      totalItems: typeof data.totalItems === 'number' ? data.totalItems : filtered.length,
    };
  },

  /**
   * Fetch full volume details by Google Books volume ID.
   */
  async getBookDetails(
    volumeId: string,
    apiKey: string,
    signal?: AbortSignal
  ): Promise<GoogleBookItem | null> {
    const trimmedId = volumeId.trim();
    const trimmedKey = apiKey.trim();
    if (!trimmedId || !trimmedKey) return null;

    const url = `${GOOGLE_BOOKS_BASE_URL}/${encodeURIComponent(trimmedId)}?key=${encodeURIComponent(trimmedKey)}`;
    const response = await fetchWithTimeout(url, DEFAULT_TIMEOUT_MS, signal);

    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`Google Books detail fetch failed (HTTP ${response.status})`);
    }

    const raw = (await response.json()) as RawGoogleBookVolume;
    const item = normalizeVolume(raw);
    return item.id ? item : null;
  },
};
