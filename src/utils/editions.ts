import type { HardcoverEditionInfo } from '@/services/hardcover';

export interface DisplayEditionItem {
  edition: HardcoverEditionInfo;
  label: string;
}

function getEditionYear(releaseDate?: string): string {
  if (!releaseDate) return '';
  const m = /^(\d{4})/.exec(releaseDate.trim());
  return m ? m[1] : '';
}

function getNormalizedNarrators(edition: HardcoverEditionInfo): string {
  return (edition.narrators || [])
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join(',');
}

function getBaseEditionLabel(
  edition: HardcoverEditionInfo,
  mode: 'book' | 'audiobook',
  formatAudioDuration?: (seconds: number | null | undefined) => string
): string {
  if (mode === 'audiobook') {
    const duration = formatAudioDuration
      ? formatAudioDuration(edition.audioSeconds)
      : edition.audioSeconds && edition.audioSeconds > 0
      ? `${Math.round(edition.audioSeconds / 60)}m`
      : '';
    const narratorText = (edition.narrators || []).slice(0, 2).join(', ');
    if (duration && narratorText) return `${duration} • ${narratorText}`;
    if (duration) return duration;
    if (narratorText) return narratorText;
    return edition.editionFormat || edition.readingFormat || `Edition #${edition.id}`;
  }

  const parts: string[] = [];
  if (edition.pages && edition.pages > 0) {
    parts.push(`${edition.pages}p`);
  }
  if (edition.editionFormat) {
    parts.push(edition.editionFormat);
  } else if (edition.readingFormat) {
    parts.push(edition.readingFormat);
  }
  return parts.length > 0 ? parts.join(' • ') : `Edition #${edition.id}`;
}

function getMetadataRichnessScore(edition: HardcoverEditionInfo, isSelected: boolean): number {
  let score = isSelected ? 1000 : 0;
  if (edition.isbn13 || edition.isbn10) score += 20;
  if (edition.asin) score += 15;
  if (edition.publisher?.name) score += 10;
  if (edition.countryCode) score += 8;
  if (edition.releaseDate) score += 6;
  if (edition.coverUrl) score += 5;
  if (edition.platformLinks?.length) score += Math.min(10, edition.platformLinks.length);
  return score;
}

/**
 * Deduplicate functionally identical editions across all available editions and
 * disambiguate any remaining entries that share the same base chip label.
 */
export function prepareDisplayEditions(
  editions: HardcoverEditionInfo[],
  mode: 'book' | 'audiobook',
  selectedEditionId?: number | null,
  formatAudioDuration?: (seconds: number | null | undefined) => string
): DisplayEditionItem[] {
  if (!editions || editions.length === 0) return [];

  // 1. Collapse editions that are indistinguishable to the user
  const dedupedMap = new Map<string, HardcoverEditionInfo>();
  for (const ed of editions) {
    const baseLabel = getBaseEditionLabel(ed, mode, formatAudioDuration);
    const country = (ed.countryCode || '').trim().toUpperCase();
    const publisher = (ed.publisher?.name || '').trim().toLowerCase();
    const year = getEditionYear(ed.releaseDate);
    const narrators = getNormalizedNarrators(ed);
    const format = (ed.editionFormat || ed.readingFormat || '').trim().toLowerCase();
    const metric =
      mode === 'audiobook'
        ? String(ed.audioSeconds ? Math.round(ed.audioSeconds / 60) : 0)
        : String(ed.pages || 0);

    // Collapse rows that have identical base display, format, metric, narrators, country, publisher, and year
    const dedupeKey = [
      baseLabel.toLowerCase(),
      format,
      metric,
      narrators,
      country,
      publisher,
      year,
    ].join('|');

    const existing = dedupedMap.get(dedupeKey);
    if (!existing) {
      dedupedMap.set(dedupeKey, ed);
    } else {
      const existingScore = getMetadataRichnessScore(existing, existing.id === selectedEditionId);
      const nextScore = getMetadataRichnessScore(ed, ed.id === selectedEditionId);
      if (nextScore > existingScore) {
        dedupedMap.set(dedupeKey, ed);
      }
    }
  }

  const uniqueEditions = Array.from(dedupedMap.values());
  const baseLabels = uniqueEditions.map((ed) =>
    getBaseEditionLabel(ed, mode, formatAudioDuration)
  );

  // Count how many editions share the same base label
  const baseCounts = new Map<string, number>();
  for (const lbl of baseLabels) {
    baseCounts.set(lbl, (baseCounts.get(lbl) || 0) + 1);
  }

  // 2. Disambiguate colliding base labels using minimal differing details
  const seenFinalLabels = new Map<string, number>();

  return uniqueEditions.map((ed, idx) => {
    const base = baseLabels[idx];
    if ((baseCounts.get(base) || 0) <= 1) {
      seenFinalLabels.set(base, 1);
      return { edition: ed, label: base };
    }

    const extras: string[] = [];
    if (ed.countryCode) extras.push(ed.countryCode.toUpperCase());
    if (ed.publisher?.name) extras.push(ed.publisher.name.trim());
    const year = getEditionYear(ed.releaseDate);
    if (year) extras.push(year);

    let candidate = extras.length > 0 ? `${base} (${extras.join(', ')})` : base;

    if (seenFinalLabels.has(candidate)) {
      const isbnSuffix = (ed.isbn13 || ed.isbn10 || ed.asin || '').slice(-4);
      const tag = isbnSuffix ? `#${isbnSuffix}` : `#${ed.id}`;
      candidate = extras.length > 0 ? `${base} (${extras.join(', ')}, ${tag})` : `${base} (${tag})`;
    }

    const count = seenFinalLabels.get(candidate) || 0;
    if (count > 0) {
      candidate = `${candidate} [${count + 1}]`;
    }
    seenFinalLabels.set(candidate, count + 1);

    return { edition: ed, label: candidate };
  });
}
