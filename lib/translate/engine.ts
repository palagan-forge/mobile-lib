import { AiProviderError, type AiProvider } from '@/lib/ai/types';
import { createId } from '@/lib/library/id';
import type { Translation, TranslationTerm } from '@/lib/library/types';
import { planBatches, type BlockRef } from '@/lib/translate/batch';
import { BATCH_MAX_CHARS } from '@/lib/translate/batch';
import { plainText } from '@/lib/translate/markup';
import { buildBatchMessages, CONTEXT_PAIRS } from '@/lib/translate/prompt';
import { splitEncoded } from '@/lib/translate/split';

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
  /** The reader's own instruction for this book, when they wrote one. */
  instruction?: string | null;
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
  /** Blocks still without a translation, ready to be retried exactly as they are. */
  failedBlocks: BlockRef[];
};

const MAX_ATTEMPTS = 3;
/** Rate limits get more patience: they are the provider asking us to slow down. */
const MAX_RATE_LIMIT_ATTEMPTS = 5;
const RETRY_DELAYS_MS = [1000, 3000];
/** Never sit on a request for longer than this, whatever the provider asks. */
const MAX_RETRY_DELAY_MS = 30000;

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

  // A block too big for one request is split at sentence boundaries; its parts
  // are translated separately and joined back into the block's own row, so a
  // chapter wrapped in a single paragraph is translated instead of dropped.
  const works: Work[] = [];
  const requests: WorkRef[] = [];

  for (const block of pending) {
    const parts =
      plainText(block.text).length > BATCH_MAX_CHARS
        ? splitEncoded(block.text, BATCH_MAX_CHARS)
        : [block.text];
    const workId = works.length;

    works.push({ ref: block, texts: parts.map(() => null), done: false });
    parts.forEach((text, part) => {
      requests.push({ ...block, text, workId, part });
    });
  }

  const batches = planBatches(requests, { crossHref: input.crossHref }) as WorkRef[][];
  const progress: TranslationJobProgress = {
    status: 'translating',
    batchIndex: 0,
    batchCount: batches.length,
    done: 0,
    total: works.length,
    failed: 0,
    message: null,
  };

  const report = () => input.onProgress?.({ ...progress });

  if (batches.length === 0) {
    progress.status = 'done';
    progress.failed = works.length;
    report();

    return {
      translated: 0,
      failed: works.length,
      skipped,
      status: 'done',
      message: null,
      failedBlocks: works.map((work) => work.ref),
    };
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
      const completed: Translation[] = [];

      for (const item of outcome.items) {
        const work = works[item.ref.workId];

        if (!work || work.done) {
          continue;
        }

        work.texts[item.ref.part] = item.text.trim() || null;

        // Only a block with every part in hand is stored: a half paragraph is
        // worse than an untranslated one.
        if (work.texts.every((text) => text != null)) {
          work.done = true;
          completed.push(buildRow(input, work.ref, work.texts.join(' ').trim()));
        }
      }

      if (completed.length > 0) {
        await input.persist(completed);
        input.onBatch?.(completed);
        progress.done += completed.length;
      }

      if (outcome.terms.length > 0) {
        await input.persistTerms?.(outcome.terms);
      }

      previous = outcome.pairs;
      report();
    }
  } catch (error) {
    const failedWorks = works.filter((work) => !work.done);

    progress.failed = failedWorks.length;
    progress.status = input.signal.aborted ? 'cancelled' : 'error';
    progress.message = input.signal.aborted
      ? 'Dibatalkan.'
      : error instanceof Error
        ? error.message
        : String(error);
    report();

    return {
      translated: progress.done,
      failed: progress.failed,
      skipped,
      status: progress.status,
      message: progress.message,
      failedBlocks: failedWorks.map((work) => work.ref),
    };
  }

  const failedWorks = works.filter((work) => !work.done);

  progress.status = 'done';
  progress.failed = failedWorks.length;
  progress.batchIndex = batches.length;
  report();

  return {
    translated: progress.done,
    failed: progress.failed,
    skipped,
    status: 'done',
    message: null,
    failedBlocks: failedWorks.map((work) => work.ref),
  };
}

/** A block, or one part of a block that had to be split to fit a request. */
type WorkRef = BlockRef & {
  /** Index into `works`, so parts find the block they belong to. */
  workId: number;
  part: number;
};

type Work = {
  /** The block as the reader extracted it; this is what gets stored. */
  ref: BlockRef;
  /** Translated parts, in order; null until a part comes back. */
  texts: (string | null)[];
  done: boolean;
};

function buildRow(input: TranslationJobInput, ref: BlockRef, translated: string): Translation {
  return {
    id: createId('tr'),
    bookId: input.bookId,
    targetLang: input.targetLang,
    href: ref.href,
    blockIndex: ref.index,
    sourceHash: ref.hash,
    sourceText: ref.text,
    translatedText: translated,
    model: input.model,
    createdAt: Date.now(),
  };
}

type BatchOutcome = {
  items: { ref: WorkRef; text: string }[];
  terms: TranslationTerm[];
  pairs: { source: string; target: string }[];
};

/**
 * One request and its reply, in the request's own id space: an id is the
 * position of a block inside the array that was sent. A PDF range restarts
 * block indexes on every page, so `BlockRef.index` is not unique within a
 * batch and must never be used as the message id.
 */
type BatchReply = {
  textByPosition: Map<number, string>;
  terms: TranslationTerm[];
  /** Positions the model dropped or mangled. */
  failedPositions: Set<number>;
};

async function translateBatch(
  batch: WorkRef[],
  input: TranslationJobInput,
  terms: Map<string, string>,
  previous: { source: string; target: string }[]
): Promise<BatchOutcome> {
  const first = await withRetries(() => requestBatch(batch, input, terms, previous), input.signal);

  rememberTerms(terms, first.terms);

  const collected = new Map(first.textByPosition);
  const reportedTerms = [...first.terms];

  // Blocks the model dropped or mangled are asked for once more on their own,
  // where they have the model's whole attention.
  const retryPositions = [...first.failedPositions].sort((a, b) => a - b);

  if (retryPositions.length > 0 && !input.signal.aborted) {
    await wait(800, input.signal);

    if (!input.signal.aborted) {
      const retryBlocks = retryPositions.map((position) => batch[position]);
      const second = await withRetries(
        () => requestBatch(retryBlocks, input, terms, previous),
        input.signal
      );

      rememberTerms(terms, second.terms);
      reportedTerms.push(...second.terms);

      // The second reply is numbered from zero again, over the retried blocks.
      for (const [position, text] of second.textByPosition) {
        const original = retryPositions[position];

        if (original != null) {
          collected.set(original, text);
        }
      }
    }
  }

  const items: { ref: WorkRef; text: string }[] = [];
  const pairs: { source: string; target: string }[] = [];

  batch.forEach((ref, position) => {
    const text = collected.get(position);

    if (text == null) {
      return;
    }

    items.push({ ref, text });
    pairs.push({ source: ref.text, target: text });
  });

  return {
    items,
    terms: reportedTerms,
    pairs: pairs.slice(-CONTEXT_PAIRS),
  };
}

/** The glossary only ever grows; a name translated once keeps its rendering. */
function rememberTerms(terms: Map<string, string>, reported: TranslationTerm[]): void {
  for (const term of reported) {
    if (!terms.has(term.source)) {
      terms.set(term.source, term.target);
    }
  }
}

async function requestBatch(
  batch: BlockRef[],
  input: TranslationJobInput,
  terms: Map<string, string>,
  previous: { source: string; target: string }[]
): Promise<BatchReply> {
  const output = await input.provider.translate(
    {
      blocks: batch.map((block, position) => ({ id: position, text: block.text })),
      sourceLang: input.sourceLang,
      targetLang: input.targetLang,
      context: {
        bookTitle: input.bookTitle,
        instruction: input.instruction ?? null,
        previous,
        terms: [...terms.entries()].slice(0, 60).map(([source, target]) => ({ source, target })),
      },
    },
    { signal: input.signal }
  );

  const textByPosition = new Map<number, string>();
  const failedPositions = new Set<number>();

  for (const block of output.blocks) {
    if (Number.isInteger(block.id) && block.id >= 0 && block.id < batch.length) {
      textByPosition.set(block.id, block.text);
    }
  }

  for (const id of [...output.missingIds, ...output.invalidIds]) {
    if (id >= 0 && id < batch.length && !textByPosition.has(id)) {
      failedPositions.add(id);
    }
  }

  return { textByPosition, terms: output.terms, failedPositions };
}

async function withRetries<T>(run: () => Promise<T>, signal: AbortSignal): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; ; attempt++) {
    throwIfAborted(signal);

    try {
      return await run();
    } catch (error) {
      lastError = error;

      const rateLimited = error instanceof AiProviderError && error.status === 429;
      const maxAttempts = rateLimited ? MAX_RATE_LIMIT_ATTEMPTS : MAX_ATTEMPTS;

      if (signal.aborted || attempt >= maxAttempts - 1) {
        throw error;
      }

      // A 429 that names how long to wait is obeyed instead of guessing.
      const hinted = error instanceof AiProviderError ? error.retryAfterMs : null;
      const delay = Math.min(hinted ?? RETRY_DELAYS_MS[attempt] ?? 8000, MAX_RETRY_DELAY_MS);

      await wait(delay, signal);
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

  const start = blocks.findIndex(
    (block) => block.href === first.href && block.index === first.index
  );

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
