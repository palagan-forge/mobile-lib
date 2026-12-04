import { plainText } from '@/lib/translate/markup';

/** One translatable unit as the reader runtime extracted it. */
export type BlockRef = {
  /** EPUB: spine href. PDF: `page:N`. */
  href: string;
  /** Ordinal inside the href. */
  index: number;
  /** Encoded source with placeholder tags. */
  text: string;
  /** Hash of the normalised source, computed by the runtime. */
  hash: string;
};

/** Source characters per request. Roughly 450 tokens: context enough for tone, small enough to be cheap and quick. */
export const BATCH_MAX_CHARS = 1800;
/** A block bigger than this is left untranslated; it would crowd the context on its own. */
export const BLOCK_MAX_CHARS = 12000;

export type PlanBatchOptions = {
  maxChars?: number;
  /** PDF pages may share a request so a passage cut by a page break keeps its context. */
  crossHref?: boolean;
};

/**
 * Groups consecutive blocks into requests. A batch never spans two EPUB
 * sections — a chapter boundary is where context resets — and stays under the
 * character budget. One oversized block sits alone rather than being dropped.
 */
export function planBatches(blocks: BlockRef[], options: PlanBatchOptions = {}): BlockRef[][] {
  const maxChars = options.maxChars ?? BATCH_MAX_CHARS;
  const crossHref = options.crossHref ?? false;
  const batches: BlockRef[][] = [];
  let current: BlockRef[] = [];
  let currentChars = 0;
  let currentHref: string | null = null;

  function flush() {
    if (current.length > 0) {
      batches.push(current);
    }

    current = [];
    currentChars = 0;
    currentHref = null;
  }

  for (const block of blocks) {
    const chars = plainText(block.text).length;

    if (chars === 0 || chars > BLOCK_MAX_CHARS) {
      continue;
    }

    if (current.length > 0 && !crossHref && block.href !== currentHref) {
      flush();
    }

    if (current.length > 0 && currentChars + chars > maxChars) {
      flush();
    }

    currentHref = block.href;
    current.push(block);
    currentChars += chars;
  }

  flush();

  return batches;
}
