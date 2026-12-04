import type { Translation } from '@/lib/library/types';
import type { ReaderBlock } from '@/lib/reader/types';

/** Cached translations keyed by the section or page they belong to. */
export type RowsByHref = Record<string, Translation[]>;

/** A cached row counts only while the paragraph it was made from is unchanged. */
export function hasTranslation(block: ReaderBlock, rows: Translation[] | undefined): boolean {
  return Boolean(rows?.some((row) => row.blockIndex === block.index && row.sourceHash === block.hash));
}

/** How many of the blocks have a cached translation that still matches them. */
export function countTranslated(blocks: ReaderBlock[], rowsByHref: RowsByHref): number {
  let count = 0;

  for (const block of blocks) {
    if (hasTranslation(block, rowsByHref[block.href])) {
      count += 1;
    }
  }

  return count;
}

/** How many blocks still have to be asked for; a changed paragraph counts as missing. */
export function countMissing(blocks: ReaderBlock[], rows: Translation[]): number {
  const byHref = new Map<string, Translation[]>();

  for (const row of rows) {
    const list = byHref.get(row.href);

    if (list) {
      list.push(row);
    } else {
      byHref.set(row.href, [row]);
    }
  }

  return blocks.filter((block) => !hasTranslation(block, byHref.get(block.href))).length;
}

/**
 * Folds freshly loaded or stored rows into the per-href store. Normally a new
 * row replaces the cached one for the same paragraph index; with
 * `replacePerHref` the whole list of each href is replaced instead, which is
 * what loading a section or switching language needs. An empty list never
 * erases anything, so a failed load cannot wipe the page.
 */
export function mergeRows(current: RowsByHref, incoming: RowsByHref, replacePerHref: boolean): RowsByHref {
  const next: RowsByHref = { ...current };

  for (const [href, list] of Object.entries(incoming)) {
    if (!list.length) {
      continue;
    }

    const incomingIndexes = new Set(list.map((row) => row.blockIndex));
    const kept = replacePerHref ? [] : (next[href] ?? []).filter((row) => !incomingIndexes.has(row.blockIndex));

    next[href] = [...kept, ...list].sort((a, b) => a.blockIndex - b.blockIndex);
  }

  return next;
}
