import type { AiProvider, TranslateBatchInput, TranslateBatchOutput } from '@/lib/ai/types';
import { createId } from '@/lib/library/id';
import type { Translation, TranslationTerm } from '@/lib/library/types';
import { planBatches, type BlockRef } from '@/lib/translate/batch';
import { buildBatchMessages, CONTEXT_PAIRS } from '@/lib/translate/prompt';

export type TranslationJobStatus = 'translating' | 'done' | 'error' | 'cancelled';

export type TranslationJobProgress = {
  status: TranslationJobStatus;
  /** 1-based index of the batch under way. */
  batchIndex: number;
  batchCount: number;
  /** Blocks translated in this run so far. */
  done: number;
  /** Blocks this run set out to translate. */
  total: number;
  /** Blocks the model could not translate acceptably. */
  failed: number;
  message: string | null;
};

export type TranslationJobInput = {
  bookId: string;
  bookTitle: string;
  targetLang: string;
  sourceLang: string | null;
  blocks: BlockRef[];
  /** Everything already cached for these hrefs, for skipping and for context. */
  cached: Translation[];
  /** Translate again even when a matching translation is cached. */
  force: boolean;
  provider: AiProvider;
  model: string;
  terms: TranslationTerm[];
  /** PDF: consecutive pages may share a request. */
  crossHref: boolean;
  signal: AbortSignal;
  persist: (rows: Translation[]) => Promise<void>;
  persistTerms?: (terms: TranslationTerm[]) => Promise<void>;
  /** Called after every persisted batch so the page can update in place. */
  onBatch?: (rows: Translation[]) => void;
  onProgress?: (progress: TranslationJobProgress) => void;
};

export type TranslationJobResult = {
  translated: number;
  failed: number;
  skipped: number;
  status: TranslationJobStatus;
  message: string | null;
};

const MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [1000, 3000];

/**
 * Translates a run of blocks with the provider and caches each batch as soon
 * as it lands, so an interrupted run resumes with exactly the blocks still
 * missing. Blocks whose cached source hash still matches are skipped.
 */
export async function runTranslationJob(input: TranslationJobInput): Promise<TranslationJobResult> {
  const cachedByKey = new Map<string, Translation>();

  for (const row of input.cached) {
    cachedByKey.set(`${row.href}#${row.blockIndex}`, row);
  }

  const pending: BlockRef[] = [];
  let skipped = 0;

  for (const block of input.blocks) {
    const existing = cachedByKey.get(`${block.href}#${block.index}`);

    if (!input.force && existing && existing.sourceHash === block.hash) {
      skipped += 1;
      continue;
    }

    pending.push(block);
  }

  const batches = planBatches(pending, { crossHref: input.crossHref });
  const progress: TranslationJobProgress = {
    status: 'translating',
    batchIndex: 0,
    batchCount: batches.length,
    done: 0,
    total: pending.length,
    failed: 0,
    message: null,
  };

  const report = () => input.onProgress?.({ ...progress });

  if (batches.length === 0) {
    progress.status = 'done';
    report();
    return { translated: 0, failed: 0, skipped, status: 'done', message: null };
  }

  let previous = initialContext(input.blocks, pending, cachedByKey);
  const terms = new Map<string, string>();

  for (const term of input.terms) {
    terms.set(term.source, term.target);
  }

  report();

  try {
    for (let i = 0; i < batches.length; i++) {
      throwIfAborted(input.signal);

      progress.batchIndex = i + 1;
      report();
      const batch = batches[i];
      const outcome = await translateBatch(batch, input, terms, previous);

      if (outcome.rows.length > 0) {
        await input.persist(outcome.rows);
        input.onBatch?.(outcome.rows);
      }

      if (outcome.terms.length > 0) {
        await input.persistTerms?.(outcome.terms);
      }

      progress.done += outcome.rows.length;
      progress.failed += outcome.failed;
      previous = outcome.pairs;
      report();
    }
  } catch (error) {
    if (input.signal.aborted) {
      progress.status = 'cancelled';
      progress.message = 'Dibatalkan.';
    } else {
      progress.status = 'error';
      progress.message = error instanceof Error ? error.message : String(error);
    }

    report();

    return {
      translated: progress.done,
      failed: progress.failed,
      skipped,
      status: progress.status,
      message: progress.message,
    };
  }

  progress.status = 'done';
  progress.batchIndex = batches.length;
  report();

  return { translated: progress.done, failed: progress.failed, skipped, status: 'done', message: null };
}

type BatchOutcome = {
  rows: Translation[];
  terms: TranslationTerm[];
  failed: number;
  pairs: { source: string; target: string }[];
};

async function translateBatch(
  batch: BlockRef[],
  input: TranslationJobInput,
  terms: Map<string, string>,
  previous: { source: string; target: string }[]
): Promise<BatchOutcome> {
  const output = await withRetries(() => requestBatch(batch, input, terms, previous), input.signal);

  for (const term of output.terms) {
    if (!terms.has(term.source)) {
      terms.set(term.source, term.target);
    }
  }

  // Blocks the model dropped or mangled are asked for once more on their own,
  // where they have the model's whole attention.
  const retryable = [...output.missingIds, ...output.invalidIds];
  const retryBlocks = batch.filter((block) => retryable.includes(block.index));

  if (retryBlocks.length > 0 && !input.signal.aborted) {
    await wait(800, input.signal);

    if (!input.signal.aborted) {
      const second = await withRetries(() => requestBatch(retryBlocks, input, terms, previous), input.signal);

      for (const term of second.terms) {
        if (!terms.has(term.source)) {
          terms.set(term.source, term.target);
        }
      }

      const merged = new Map(output.blocks.map((block) => [block.id, block]));

      for (const block of second.blocks) {
        merged.set(block.id, block);
      }

      const stillMissing = new Set<number>([
        ...second.missingIds,
        ...second.invalidIds,
        ...retryBlocks.map((block) => block.index).filter((id) => !merged.has(id)),
      ]);

      return buildOutcome(batch, [...merged.values()], [...second.terms, ...output.terms], stillMissing, input);
    }
  }

  const failed = new Set<number>([...output.missingIds, ...output.invalidIds]);

  return buildOutcome(batch, output.blocks, output.terms, failed, input);
}

function buildOutcome(
  batch: BlockRef[],
  blocks: TranslateBatchOutput['blocks'],
  reportedTerms: TranslationTerm[],
  failedIds: Set<number>,
  input: TranslationJobInput
): BatchOutcome {
  const byId = new Map(blocks.map((block) => [block.id, block.text]));
  const rows: Translation[] = [];
  const pairs: { source: string; target: string }[] = [];
  const now = Date.now();

  for (const ref of batch) {
    const text = byId.get(ref.index);

    if (text == null) {
      continue;
    }

    rows.push({
      id: createId('tr'),
      bookId: input.bookId,
      targetLang: input.targetLang,
      href: ref.href,
      blockIndex: ref.index,
      sourceHash: ref.hash,
      sourceText: ref.text,
      translatedText: text,
      model: input.model,
      createdAt: now,
    });
    pairs.push({ source: ref.text, target: text });
  }

  return {
    rows,
    terms: reportedTerms,
    failed: failedIds.size,
    pairs: pairs.slice(-CONTEXT_PAIRS),
  };
}

async function requestBatch(
  batch: BlockRef[],
  input: TranslationJobInput,
  terms: Map<string, string>,
  previous: { source: string; target: string }[]
): Promise<TranslateBatchOutput> {
  return input.provider.translate(
    {
      blocks: batch.map((block) => ({ id: block.index, text: block.text })),
      sourceLang: input.sourceLang,
      targetLang: input.targetLang,
      context: {
        bookTitle: input.bookTitle,
        previous,
        terms: [...terms.entries()]
          .slice(0, 60)
          .map(([source, target]) => ({ source, target })),
      },
    },
    { signal: input.signal }
  );
}

async function withRetries<T>(
  run: () => Promise<T>,
  signal: AbortSignal
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    throwIfAborted(signal);

    try {
      return await run();
    } catch (error) {
      lastError = error;

      if (signal.aborted || attempt === MAX_ATTEMPTS - 1) {
        throw error;
      }

      await wait(RETRY_DELAYS_MS[attempt] ?? 3000, signal);
    }
  }

  throw lastError;
}

/**
 * Continuity for the first batch: the cached translations directly before
 * the first pending block of the same href, newest last.
 */
function initialContext(
  blocks: BlockRef[],
  pending: BlockRef[],
  cachedByKey: Map<string, Translation>
): { source: string; target: string }[] {
  const first = pending[0];

  if (!first) {
    return [];
  }

  const start = blocks.findIndex((block) => block.href === first.href && block.index === first.index);

  if (start <= 0) {
    return [];
  }

  const pairs: { source: string; target: string }[] = [];

  for (let i = start - 1; i >= 0 && pairs.length < CONTEXT_PAIRS; i--) {
    const block = blocks[i];

    if (block.href !== first.href) {
      break;
    }

    const row = cachedByKey.get(`${block.href}#${block.index}`);

    if (row) {
      pairs.unshift({ source: row.sourceText, target: row.translatedText });
    }
  }

  return pairs;
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error('Dibatalkan.');
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }

    const timer = setTimeout(done, ms);

    function done() {
      signal.removeEventListener('abort', done);
      clearTimeout(timer);
      resolve();
    }

    signal.addEventListener('abort', done, { once: true });
  });
}
