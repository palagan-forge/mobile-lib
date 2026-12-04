import type { ReaderLocation, ReaderSearchResult, ReaderTocEntry } from '@/lib/reader/types';

const PAGE_TARGET = /^page:(\d+)$/;

/** PDF positions are `page:N`; EPUB positions are opaque CFI strings. */
export function pageFromTarget(target: string | null | undefined): number | null {
  if (!target) {
    return null;
  }

  const match = PAGE_TARGET.exec(target);

  return match ? Number(match[1]) : null;
}

/**
 * Makes the href of one EPUB chapter comparable across the places it shows up:
 * the outline, a relocation report and an internal link all spell it slightly
 * differently (fragments, `./` and `../` prefixes, percent-encoding, case).
 */
export function normalizeBookHref(href: string | null | undefined): string {
  if (!href) {
    return '';
  }

  let clean = href.split('#')[0];

  try {
    clean = decodeURIComponent(clean);
  } catch {
    /* already decoded */
  }

  return clean
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^(\.\.?\/)+/i, '')
    .toLowerCase();
}

/** PDF outline hrefs encode their page; EPUB entries carry none. */
export function tocEntryPage(entry: ReaderTocEntry): number | null {
  return entry.page ?? pageFromTarget(entry.href);
}

/** Where a search hit lives, for the row label: a page number when the book has one. */
export function describeSearchResult(result: ReaderSearchResult): string {
  const page = pageFromTarget(result.cfi);

  if (page != null) {
    return `Halaman ${page}`;
  }

  const chapter = result.chapter.trim();

  return chapter.length > 0 ? chapter : 'Posisi dalam buku';
}

/**
 * Index of the outline row the reader is currently in, or -1 when nothing
 * matches. PDF entries point at pages, so the entry nearest to the current
 * page without going past it wins. EPUB entries match on their href; the
 * shallowest match is preferred so a sub-heading does not shadow its chapter.
 */
export function findActiveTocIndex(
  toc: readonly ReaderTocEntry[],
  location: ReaderLocation | null
): number {
  if (!location || toc.length === 0) {
    return -1;
  }

  const page = pageFromTarget(location.cfi) ?? location.page;

  if (page != null && toc.some((entry) => tocEntryPage(entry) != null)) {
    let best = -1;

    toc.forEach((entry, index) => {
      const entryPage = tocEntryPage(entry);

      if (
        entryPage != null &&
        entryPage <= page &&
        (best === -1 || entryPage > tocEntryPage(toc[best])!)
      ) {
        best = index;
      }
    });

    return best;
  }

  const target = normalizeBookHref(location.href);

  if (!target) {
    return -1;
  }

  let best = -1;

  toc.forEach((entry, index) => {
    if (normalizeBookHref(entry.href) !== target) {
      return;
    }

    if (best === -1 || entry.depth < toc[best].depth) {
      best = index;
    }
  });

  return best;
}
