import { describe, expect, test } from 'bun:test';
import type { ImageProvider } from '@/lib/ai/types';
import { findBlockForText } from '@/lib/image/anchor';
import { buildIllustrationPrompt } from '@/lib/image/prompt';
import { IllustrationQueue, type IllustrationRequest } from '@/lib/image/queue';
import { hashText } from '@/lib/translate/markup';

function block(href: string, index: number, text: string) {
  return { href, index, text, hash: hashText(text) };
}

function request(provider: ImageProvider): IllustrationRequest {
  return {
    bookId: 'book-1',
    bookTitle: 'Dune',
    href: 'Text/ch1.xhtml',
    blockIndex: 2,
    sourceHash: 'abc12345',
    quote: 'A line from the book.',
    chapter: 'Muad’Dib',
    style: 'fantasy',
    size: 'portrait',
    prompt: 'Illustrate this scene.',
    provider,
    model: 'img-1',
  };
}

describe('buildIllustrationPrompt', () => {
  test('strips markup, names the book and forbids lettering', () => {
    const prompt = buildIllustrationPrompt({
      quote: 'He <1>ran</1> home.',
      bookTitle: 'Dune',
      chapter: "Muad'Dib",
      style: 'watercolor',
    });

    expect(prompt).toContain('He ran home.');
    expect(prompt).toContain('"Dune"');
    expect(prompt).toContain('chapter "Muad\'Dib"');
    expect(prompt).toContain('watercolor');
    expect(prompt).toContain('Do not add any text');
    expect(prompt).not.toContain('<1>');
  });

  test('omits the chapter when there is none', () => {
    const prompt = buildIllustrationPrompt({
      quote: 'A line.',
      bookTitle: 'Book',
      chapter: null,
      style: 'photoreal',
    });

    expect(prompt).not.toContain('chapter');
  });

  test('carries the reader’s own direction into the prompt', () => {
    const prompt = buildIllustrationPrompt({
      quote: 'A line.',
      bookTitle: 'Book',
      chapter: null,
      style: 'comic',
      extra: '  raining at   night, low angle  ',
    });

    expect(prompt).toContain('direction from the reader: raining at night, low angle.');
  });

  test('a blank direction adds nothing', () => {
    const prompt = buildIllustrationPrompt({
      quote: 'A line.',
      bookTitle: 'Book',
      chapter: null,
      style: 'comic',
      extra: '   ',
    });

    expect(prompt).not.toContain('direction from the reader');
  });
});

describe('findBlockForText', () => {
  const blocks = [
    block('a', 0, 'First <1>paragraph</1>.'),
    block('a', 1, 'Second paragraph.'),
    block('a', 2, 'Third.'),
  ];

  test('finds the block containing the selection', () => {
    expect(findBlockForText(blocks, 'Second')?.index).toBe(1);
  });

  test('ignores markup in the stored block', () => {
    expect(findBlockForText(blocks, 'paragraph')?.index).toBe(0);
  });

  test('falls back to the opening words of a selection that spans blocks', () => {
    expect(findBlockForText(blocks, 'Second paragraph. Third.')?.index).toBe(1);
  });

  test('returns null when nothing matches', () => {
    expect(findBlockForText(blocks, 'nothing here')).toBeNull();
  });
});

describe('IllustrationQueue', () => {
  test('keeps the result of a finished generation', async () => {
    const provider: ImageProvider = {
      id: 'kenari',
      label: 'Kenari',
      async generate() {
        return { dataUrl: 'data:image/png;base64,AA', model: 'img-1', revisedPrompt: null };
      },
      async listModels() {
        return [];
      },
    };
    const queue = new IllustrationQueue();
    const states: string[] = [];

    queue.subscribe((state) => states.push(state.status));
    await queue.start(request(provider));

    expect(states).toEqual(['running', 'done']);
    expect(queue.getState().result?.dataUrl).toContain('data:image');
    expect(queue.isRunning()).toBe(false);
  });

  test('reports a provider failure', async () => {
    const provider: ImageProvider = {
      id: 'kenari',
      label: 'Kenari',
      async generate() {
        throw new Error('Saldo habis');
      },
      async listModels() {
        return [];
      },
    };
    const queue = new IllustrationQueue();

    await queue.start(request(provider));

    expect(queue.getState()).toMatchObject({ status: 'error', error: 'Saldo habis' });
  });

  test('cancelling aborts the request in flight', async () => {
    let aborted = false;
    const provider: ImageProvider = {
      id: 'kenari',
      label: 'Kenari',
      generate({ signal }) {
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
        });
      },
      async listModels() {
        return [];
      },
    };
    const queue = new IllustrationQueue();
    const job = queue.start(request(provider));

    queue.cancel();
    await job;

    expect(aborted).toBe(true);
    expect(queue.getState().status).toBe('cancelled');
  });
});
