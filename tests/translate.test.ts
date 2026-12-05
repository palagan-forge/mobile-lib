import { describe, expect, test } from 'bun:test';
import {
  AiProviderError,
  type AiProvider,
  type TranslateBatchInput,
  type TranslateBatchOutput,
} from '@/lib/ai/types';
import type { Translation } from '@/lib/library/types';
import { planBatches, type BlockRef } from '@/lib/translate/batch';
import { runTranslationJob } from '@/lib/translate/engine';
import { hashText, inventoryTags, isValidTranslation, plainText } from '@/lib/translate/markup';
import { buildBatchMessages, buildTextMessages, parseBatchResponse } from '@/lib/translate/prompt';

function block(href: string, index: number, text: string): BlockRef {
  return { href, index, text, hash: hashText(text) };
}

describe('markup', () => {
  test('FNV-1a vectors', () => {
    expect(hashText('')).toBe('811c9dc5');
    expect(hashText('a')).toBe('e40c292c');
    expect(hashText('Halo dunia')).toBe(hashText('Halo dunia'));
  });

  test('inventory accepts balanced tags', () => {
    expect(inventoryTags('He <1>said</1> hi <3/> ok.')).toEqual({ paired: [1], voids: [3] });
    expect(inventoryTags('<1><2>a</2></1>')).toEqual({ paired: [1, 2], voids: [] });
  });

  test('inventory rejects interleaved, unclosed and duplicated tags', () => {
    expect(inventoryTags('<1><2>a</1></2>')).toBeNull();
    expect(inventoryTags('<1>a')).toBeNull();
    expect(inventoryTags('<1>a</1><1>b</1>')).toBeNull();
    expect(inventoryTags('<3/> and <3/>')).toBeNull();
    expect(inventoryTags('<3/> then <3>text</3>')).toBeNull();
  });

  test('plainText strips tags', () => {
    expect(plainText('He <1>said</1> hi <3/> ok.')).toBe('He said hi ok.');
  });

  test('valid translation keeps every tag and may move it', () => {
    const source = 'She <1>went</1> to <2>Rome</2> <3/>';

    expect(isValidTranslation(source, 'Ia <2>pergi</2> ke <1>Roma</1> <3/>')).toBe(true);
    expect(isValidTranslation(source, 'Dia <1>pergi ke <2>Roma</2></1> <3/>')).toBe(true);
    expect(isValidTranslation(source, 'Dia pergi ke Roma <3/>')).toBe(false);
    expect(isValidTranslation(source, 'Dia <1>pergi</1> ke <2>Roma</2> <3/> <4/>')).toBe(false);
    expect(isValidTranslation(source, '<3/> <1></1><2></2>')).toBe(false);
  });
});

describe('planBatches', () => {
  test('keeps hrefs apart and respects the budget', () => {
    const blocks = [
      block('a', 0, 'a'.repeat(500)),
      block('a', 1, 'b'.repeat(500)),
      block('a', 2, 'c'.repeat(500)),
      block('a', 3, 'd'.repeat(500)),
      block('b', 0, 'e'.repeat(100)),
    ];

    const batches = planBatches(blocks, { maxChars: 1200 });

    expect(
      batches.map((batch) => batch.map((item) => `${item.href}${item.index}`).join(','))
    ).toEqual(['a0,a1', 'a2,a3', 'b0']);
  });

  test('crossHref lets PDF pages share a request', () => {
    const blocks = [block('page:1', 0, 'x'.repeat(400)), block('page:2', 0, 'y'.repeat(400))];

    expect(planBatches(blocks, { crossHref: true })).toHaveLength(1);
    expect(planBatches(blocks)).toHaveLength(2);
  });

  test('skips empty and oversized blocks', () => {
    const blocks = [
      block('a', 0, '<1></1>'),
      block('a', 1, 'z'.repeat(13000)),
      block('a', 2, 'ok'),
    ];
    const batches = planBatches(blocks);

    expect(batches).toHaveLength(1);
    expect(batches[0][0].index).toBe(2);
  });

  test('an oversized block sits alone', () => {
    const blocks = [block('a', 0, 'q'.repeat(3000)), block('a', 1, 'r'.repeat(10))];

    expect(planBatches(blocks).map((batch) => batch.length)).toEqual([1, 1]);
  });
});

describe('parseBatchResponse', () => {
  const source = [
    { id: 1, text: 'Hello <1>world</1>' },
    { id: 2, text: 'Second' },
    { id: 3, text: 'Third' },
  ];

  test('accepts a clean reply and the glossary', () => {
    const parsed = parseBatchResponse(
      JSON.stringify({
        blocks: [
          { id: 1, text: 'Halo <1>dunia</1>' },
          { id: 2, text: 'Kedua' },
          { id: 3, text: 'Ketiga' },
        ],
        terms: { World: 'Dunia', '': 'x', Long: 'y'.repeat(90) },
      }),
      source
    );

    expect(parsed.blocks).toEqual([
      { id: 1, text: 'Halo <1>dunia</1>' },
      { id: 2, text: 'Kedua' },
      { id: 3, text: 'Ketiga' },
    ]);
    expect(parsed.terms).toEqual([{ source: 'World', target: 'Dunia' }]);
    expect(parsed.invalidIds).toEqual([]);
    expect(parsed.missingIds).toEqual([]);
  });

  test('tolerates code fences and separates invalid from missing', () => {
    const reply =
      '```json\n' +
      JSON.stringify({
        blocks: [
          { id: 1, text: 'Halo dunia' },
          { id: 2, text: 'Kedua' },
        ],
      }) +
      '\n```';
    const parsed = parseBatchResponse(reply, source);

    expect(parsed.blocks).toEqual([{ id: 2, text: 'Kedua' }]);
    expect(parsed.invalidIds).toEqual([1]);
    expect(parsed.missingIds).toEqual([3]);
  });

  test('a reply without JSON marks everything missing', () => {
    expect(parseBatchResponse('Maaf, saya tidak bisa.', source).missingIds).toEqual([1, 2, 3]);
    expect(parseBatchResponse('{"blocks": "nope"}', source).missingIds).toEqual([1, 2, 3]);
  });

  test('duplicate ids keep the first answer', () => {
    const parsed = parseBatchResponse(
      JSON.stringify({
        blocks: [
          { id: 2, text: 'Kedua' },
          { id: 2, text: 'Lain' },
        ],
      }),
      source
    );

    expect(parsed.blocks).toEqual([{ id: 2, text: 'Kedua' }]);
  });
});

describe('buildBatchMessages', () => {
  test('names the languages, the book, the glossary and the previous pairs', () => {
    const messages = buildBatchMessages({
      blocks: [{ id: 1, text: 'Hi' }],
      sourceLang: 'en-US',
      targetLang: 'id',
      context: {
        bookTitle: 'Dracula',
        previous: [{ source: 'Before', target: 'Sebelum' }],
        terms: [{ source: 'Rome', target: 'Romawi' }],
      },
    });

    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('JSON');
    expect(messages[1].content).toContain('Target language: Indonesian');
    expect(messages[1].content).toContain('written in English');
    expect(messages[1].content).toContain('Book: Dracula');
    expect(messages[1].content).toContain('Rome → Romawi');
    expect(messages[1].content).toContain('TARGET: Sebelum');
    expect(messages[1].content).toContain('{"blocks":[{"id":1,"text":"Hi"}]}');
  });
});

type Responder = (
  input: TranslateBatchInput,
  attempt: number
) => TranslateBatchOutput | Promise<TranslateBatchOutput>;

/** A provider whose answers come from `respond`; every call is recorded. */
function fakeProvider(respond: Responder): { provider: AiProvider; calls: TranslateBatchInput[] } {
  const calls: TranslateBatchInput[] = [];
  const attempts = new Map<string, number>();

  return {
    calls,
    provider: {
      id: 'kenari',
      label: 'Kenari',
      async translate(input) {
        const key = input.blocks.map((item) => item.id).join(',');
        const attempt = (attempts.get(key) ?? 0) + 1;
        attempts.set(key, attempt);
        calls.push(input);

        return respond(input, attempt);
      },
      async translateText(text) {
        return text;
      },
      async probe() {
        return { model: 'fake', latencyMs: 0 };
      },
    },
  };
}

function echoAll(input: TranslateBatchInput): TranslateBatchOutput {
  return {
    blocks: input.blocks.map((item) => ({ id: item.id, text: `ID ${item.id}` })),
    terms: [],
    invalidIds: [],
    missingIds: [],
  };
}

function cachedRow(bookId: string, ref: BlockRef, text: string): Translation {
  return {
    id: `tr_${ref.href}_${ref.index}`,
    bookId,
    targetLang: 'id',
    href: ref.href,
    blockIndex: ref.index,
    sourceHash: ref.hash,
    sourceText: ref.text,
    translatedText: text,
    model: 'fake',
    createdAt: 1,
  };
}

function jobInput(overrides: Partial<Parameters<typeof runTranslationJob>[0]>) {
  return {
    bookId: 'book',
    bookTitle: '',
    targetLang: 'id',
    sourceLang: null,
    blocks: [] as BlockRef[],
    cached: [] as Translation[],
    force: false,
    terms: [],
    crossHref: false,
    signal: new AbortController().signal,
    persist: async () => {},
    ...overrides,
  } as Parameters<typeof runTranslationJob>[0];
}

describe('runTranslationJob', () => {
  test('skips cached blocks whose source is unchanged and persists each batch', async () => {
    const blocks = [block('a', 0, 'One'), block('a', 1, 'Two'), block('a', 2, 'Three')];
    const { provider, calls } = fakeProvider((input) => ({
      ...echoAll(input),
      terms: [{ source: 'One', target: 'Satu' }],
    }));
    const persisted: Translation[][] = [];
    const batches: Translation[][] = [];
    const statuses: string[] = [];

    const result = await runTranslationJob(
      jobInput({
        blocks,
        cached: [cachedRow('book', blocks[0], 'Satu')],
        provider,
        persist: async (rows) => {
          persisted.push(rows);
        },
        persistTerms: async () => {},
        onBatch: (rows) => batches.push(rows),
        onProgress: (event) => statuses.push(event.status),
      })
    );

    expect(result).toEqual({
      translated: 2,
      failed: 0,
      skipped: 1,
      status: 'done',
      message: null,
      failedBlocks: [],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].blocks.map((item) => item.text)).toEqual(['Two', 'Three']);
    expect(calls[0].context.previous).toEqual([{ source: 'One', target: 'Satu' }]);
    expect(persisted).toHaveLength(1);
    expect(persisted[0].map((row) => row.blockIndex)).toEqual([1, 2]);
    expect(batches).toHaveLength(1);
    expect(statuses[0]).toBe('translating');
    expect(statuses[statuses.length - 1]).toBe('done');
  });

  test('re-translates cached blocks when forced', async () => {
    const blocks = [block('a', 0, 'One')];
    const { provider, calls } = fakeProvider(echoAll);

    const result = await runTranslationJob(
      jobInput({ blocks, cached: [cachedRow('book', blocks[0], 'Satu')], force: true, provider })
    );

    expect(result.translated).toBe(1);
    expect(calls).toHaveLength(1);
  });

  test('a PDF batch that spans pages keeps each page its own translation', async () => {
    const blocks = [
      block('page:1', 0, 'Page one first.'),
      block('page:1', 1, 'Page one second.'),
      block('page:2', 0, 'Page two first.'),
      block('page:2', 1, 'Page two second.'),
    ];
    const { provider, calls } = fakeProvider((input) => ({
      blocks: input.blocks.map((item) => ({ id: item.id, text: `ID: ${item.text}` })),
      terms: [],
      invalidIds: [],
      missingIds: [],
    }));
    const persisted: Translation[] = [];

    const result = await runTranslationJob(
      jobInput({
        blocks,
        provider,
        crossHref: true,
        persist: async (rows) => {
          persisted.push(...rows);
        },
      })
    );

    // A PDF page restarts its block indexes, so the ids sent with one request
    // must be unique inside the batch rather than the block's own index.
    expect(calls).toHaveLength(1);
    expect(calls[0].blocks.map((item) => item.id)).toEqual([0, 1, 2, 3]);
    expect(persisted.map((row) => [row.href, row.translatedText])).toEqual([
      ['page:1', 'ID: Page one first.'],
      ['page:1', 'ID: Page one second.'],
      ['page:2', 'ID: Page two first.'],
      ['page:2', 'ID: Page two second.'],
    ]);
    expect(result).toMatchObject({ translated: 4, failed: 0, status: 'done' });
  });

  test('splits a block too big for one request and joins its parts', async () => {
    const big = 'Kalimat pendek. '.repeat(1000); // ~16k characters
    const blocks = [block('a', 0, 'ok'), block('a', 1, big)];
    // Echo the source back, so the joined row can be compared with the source.
    const { provider, calls } = fakeProvider((input) => ({
      blocks: input.blocks.map((item) => ({ id: item.id, text: item.text })),
      terms: [],
      invalidIds: [],
      missingIds: [],
    }));
    const persisted: Translation[] = [];

    const result = await runTranslationJob(
      jobInput({
        blocks,
        provider,
        persist: async (rows) => {
          persisted.push(...rows);
        },
      })
    );

    // Two blocks, one of them sent as several requests and stored as one row.
    expect(result).toMatchObject({ translated: 2, failed: 0, status: 'done' });
    expect(calls.length).toBeGreaterThan(1);
    expect(persisted.map((row) => row.blockIndex)).toEqual([0, 1]);
    expect(persisted[1]?.translatedText.length).toBeGreaterThan(big.length - 10);
    expect(persisted[1]?.translatedText.startsWith('Kalimat pendek.')).toBe(true);
    expect(persisted[1]?.sourceText).toBe(big);
  });

  test('a run of only oversized blocks is translated, not failed', async () => {
    const blocks = [block('a', 0, 'z'.repeat(13000))];
    const { provider } = fakeProvider(echoAll);

    const result = await runTranslationJob(jobInput({ blocks, provider }));

    expect(result).toMatchObject({ translated: 1, failed: 0, status: 'done' });
    expect(result.failedBlocks).toEqual([]);
  });

  test('retries a failing batch, then reports the error without losing earlier work', async () => {
    const blocks = [block('a', 0, 'One'), block('b', 5, 'Two')];
    const { provider, calls } = fakeProvider((input) => {
      if (input.blocks.some((item) => item.text === 'Two')) {
        throw new Error('Server bermasalah');
      }

      return echoAll(input);
    });
    const persisted: Translation[] = [];
    const statuses: string[] = [];

    const result = await runTranslationJob(
      jobInput({
        blocks,
        provider,
        persist: async (rows) => {
          persisted.push(...rows);
        },
        onProgress: (event) => statuses.push(event.status),
      })
    );

    expect(calls.map((call) => call.blocks[0]?.text)).toEqual(['One', 'Two', 'Two', 'Two']);
    expect(result.status).toBe('error');
    expect(result.message).toBe('Server bermasalah');
    expect(result.translated).toBe(1);
    expect(persisted.map((row) => row.href)).toEqual(['a']);
    expect(statuses[statuses.length - 1]).toBe('error');
  }, 20000);

  test('obeys the wait a rate limit asks for, then succeeds', async () => {
    const blocks = [block('a', 0, 'One')];
    let attempts = 0;
    const { provider } = fakeProvider((input) => {
      attempts += 1;

      if (attempts === 1) {
        throw new AiProviderError('Terlalu banyak permintaan.', 429, 10);
      }

      return echoAll(input);
    });

    const result = await runTranslationJob(jobInput({ blocks, provider }));

    expect(attempts).toBe(2);
    expect(result).toMatchObject({ translated: 1, failed: 0, status: 'done' });
  });

  test('asks again for blocks that came back with broken tags', async () => {
    const blocks = [block('a', 0, 'Keep <1>this</1>'), block('a', 1, 'Fine')];
    let brokenAnswers = 0;
    const { provider, calls } = fakeProvider((input) => {
      const firstPass = input.blocks.length > 1;
      const textById = (id: number) => {
        if (input.blocks[id]?.text !== 'Keep <1>this</1>') {
          return 'Baik';
        }

        if (firstPass) {
          brokenAnswers += 1;
          return 'Broken';
        }

        return 'Simpan <1>ini</1>';
      };

      return parseBatchResponse(
        JSON.stringify({
          blocks: input.blocks.map((item) => ({ id: item.id, text: textById(item.id) })),
        }),
        input.blocks
      );
    });

    const result = await runTranslationJob(jobInput({ blocks, provider }));

    expect(calls.map((call) => call.blocks.map((item) => item.text))).toEqual([
      ['Keep <1>this</1>', 'Fine'],
      ['Keep <1>this</1>'],
    ]);
    expect(brokenAnswers).toBe(1);
    expect(result).toEqual({
      translated: 2,
      failed: 0,
      skipped: 0,
      status: 'done',
      message: null,
      failedBlocks: [],
    });
  }, 20000);

  test('counts blocks that stay broken as failed', async () => {
    const blocks = [block('a', 0, 'Keep <1>this</1>')];
    const { provider } = fakeProvider((input) =>
      parseBatchResponse(
        JSON.stringify({ blocks: input.blocks.map((item) => ({ id: item.id, text: 'Broken' })) }),
        input.blocks
      )
    );

    const result = await runTranslationJob(jobInput({ blocks, provider }));

    expect(result).toMatchObject({ translated: 0, failed: 1, status: 'done' });
  }, 20000);

  test('cancelling stops between batches', async () => {
    const controller = new AbortController();
    const blocks = [block('a', 0, 'One'), block('b', 1, 'Two')];
    const { provider, calls } = fakeProvider((input) => {
      if (input.blocks[0]?.text === 'One') {
        controller.abort();
      }

      return echoAll(input);
    });

    const result = await runTranslationJob(
      jobInput({ blocks, provider, signal: controller.signal })
    );

    expect(result.status).toBe('cancelled');
    expect(result.translated).toBe(1);
    expect(calls).toHaveLength(1);
  });
});

describe('buildTextMessages', () => {
  test('carries the glossary and where the passage comes from', () => {
    const messages = buildTextMessages('Halo', 'id', null, {
      terms: [{ source: 'Aria', target: 'Arya' }],
      context: '"Dune", chapter "Muad\'Dib"',
    });

    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('Aria → Arya');
    expect(messages[0].content).toContain('chapter "Muad\'Dib"');
    expect(messages[1]).toEqual({ role: 'user', content: 'Halo' });
  });

  test('a plain passage sends only the language line', () => {
    const system = buildTextMessages('Halo', 'id', null)[0].content;

    expect(system).not.toContain('→');
    expect(system).not.toContain('passage is from');
  });

  test('carries the book instruction into a selection translation', () => {
    const system = buildTextMessages('Halo', 'id', null, { instruction: 'gaya  santai' })[0]
      .content;

    expect(system).toContain('Instruction from the reader for this book (follow it): gaya santai');
  });
});

describe('book instruction in the batch prompt', () => {
  function batch(instruction: string | null) {
    return buildBatchMessages({
      blocks: [{ id: 0, text: 'Halo' }],
      sourceLang: null,
      targetLang: 'id',
      context: {
        bookTitle: 'Dune',
        instruction,
        previous: [],
        terms: [],
      },
    });
  }

  test('is written into the request', () => {
    expect(batch('  pakai  bahasa sehari-hari ')[1].content).toContain(
      'Instruction from the reader for this book (follow it): pakai bahasa sehari-hari'
    );
  });

  test('a blank instruction adds no line', () => {
    expect(batch('   ')[1].content).not.toContain('Instruction from the reader');
    expect(batch(null)[1].content).not.toContain('Instruction from the reader');
  });
});
