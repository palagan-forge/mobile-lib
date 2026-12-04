import { describe, expect, test } from 'bun:test';
import type { AiProvider, TranslateBatchInput, TranslateBatchOutput } from '@/lib/ai/types';
import type { Translation } from '@/lib/library/types';
import type { BlockRef } from '@/lib/translate/batch';
import { hashText } from '@/lib/translate/markup';
import { TranslationQueue, type TranslationQueueState } from '@/lib/translate/queue';

function block(href: string, index: number, text: string): BlockRef {
  return { href, index, text, hash: hashText(text) };
}

/** Echoes every block back as `X: <source>` and reports no terms. */
function echoProvider(delayMs = 0): {
  provider: AiProvider;
  calls: TranslateBatchInput[];
} {
  const calls: TranslateBatchInput[] = [];

  const provider: AiProvider = {
    id: 'kenari',
    label: 'Kenari',
    async translate(input): Promise<TranslateBatchOutput> {
      calls.push(input);
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      return {
        blocks: input.blocks.map((item) => ({ id: item.id, text: `X: ${item.text}` })),
        terms: [],
        invalidIds: [],
        missingIds: [],
      };
    },
    async translateText(text) {
      return `X: ${text}`;
    },
    async probe() {
      return { model: 'test', latencyMs: 1 };
    },
  };

  return { provider, calls };
}

function request(
  overrides: Partial<Parameters<TranslationQueue['start']>[0]> = {}
): Parameters<TranslationQueue['start']>[0] {
  const { provider } = echoProvider();

  return {
    bookId: 'book-1',
    bookTitle: 'Buku Uji',
    targetLang: 'id',
    blocks: [block('a', 0, 'One'), block('a', 1, 'Two'), block('b', 0, 'Three')],
    cached: [],
    terms: [],
    provider,
    model: 'test-model',
    persist: async () => {},
    ...overrides,
  };
}

describe('translation queue', () => {
  test('runs a prepared book to done and reports every batch', async () => {
    const queue = new TranslationQueue();
    const states: TranslationQueueState[] = [];
    const batches: Translation[][] = [];
    const persisted: Translation[] = [];

    queue.subscribe((state) => states.push(state));
    queue.onBatch((rows) => batches.push(rows));

    await queue.start(
      request({
        persist: async (rows) => {
          persisted.push(...rows);
        },
      })
    );

    expect(queue.getState().status).toBe('done');
    expect(queue.getState().bookId).toBe('book-1');
    expect(queue.getState().progress?.total).toBe(3);
    expect(queue.getState().progress?.done).toBe(3);
    // One request per href: the batches never span two sections.
    expect(batches.map((rows) => rows.map((row) => row.href))).toEqual([['a', 'a'], ['b']]);
    expect(persisted.map((row) => row.translatedText)).toEqual(['X: One', 'X: Two', 'X: Three']);
    // Every state carried the job it belongs to, so a screen can filter on it.
    expect(states.every((state) => state.bookId === 'book-1')).toBe(true);
    expect(states[0]?.status).toBe('running');
  });

  test('a cancel stops the run and keeps what already landed', async () => {
    const queue = new TranslationQueue();
    const batches: Translation[][] = [];

    queue.onBatch((rows) => batches.push(rows));

    const running = queue.start(
      request({
        blocks: [block('a', 0, 'One'), block('b', 0, 'Two'), block('c', 0, 'Three')],
        provider: echoProvider(30).provider,
      })
    );

    // Let the first batch land, then stop the run.
    await new Promise((resolve) => setTimeout(resolve, 10));
    queue.cancel();
    await running;

    expect(queue.getState().status).toBe('cancelled');
    expect(batches.length).toBeLessThan(3);
    expect(batches.length).toBeGreaterThan(0);
  });

  test('a new job replaces the one under way', async () => {
    const queue = new TranslationQueue();
    const first = queue.start(request({ bookId: 'book-1', provider: echoProvider(30).provider }));
    await new Promise((resolve) => setTimeout(resolve, 5));

    const second = queue.start(request({ bookId: 'book-2' }));

    await Promise.all([first, second]);
    expect(queue.getState().bookId).toBe('book-2');
    expect(queue.getState().status).toBe('done');
  });

  test('reset only clears a settled job', async () => {
    const queue = new TranslationQueue();
    await queue.start(request());

    queue.reset();
    expect(queue.getState()).toEqual({
      status: 'idle',
      bookId: null,
      bookTitle: null,
      progress: null,
      failedBlocks: [],
    });
  });
});
