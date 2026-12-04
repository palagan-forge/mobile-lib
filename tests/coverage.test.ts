import { describe, expect, test } from 'bun:test';
import type { Translation } from '@/lib/library/types';
import type { ReaderBlock } from '@/lib/reader/types';
import { countMissing, countTranslated, hasTranslation, mergeRows } from '@/lib/translate/coverage';

function block(href: string, index: number, hash: string): ReaderBlock {
  return { href, index, text: `teks ${index}`, hash };
}

function row(href: string, blockIndex: number, sourceHash: string, translatedText = `ID ${blockIndex}`): Translation {
  return {
    id: `${href}#${blockIndex}`,
    bookId: 'book-1',
    targetLang: 'id',
    href,
    blockIndex,
    sourceHash,
    sourceText: `teks ${blockIndex}`,
    translatedText,
    model: 'm',
    createdAt: 1,
  };
}

describe('coverage', () => {
  const chapter = 'Text/ch1.xhtml';
  const blocks = [block(chapter, 0, 'a'), block(chapter, 1, 'b'), block(chapter, 2, 'c')];

  test('a row matches only the same paragraph with the same source hash', () => {
    expect(hasTranslation(blocks[0], [row(chapter, 0, 'a')])).toBe(true);
    expect(hasTranslation(blocks[0], [row(chapter, 1, 'a')])).toBe(false);
    // The paragraph was edited since the translation was cached.
    expect(hasTranslation(blocks[0], [row(chapter, 0, 'changed')])).toBe(false);
    expect(hasTranslation(blocks[0], undefined)).toBe(false);
  });

  test('counts what is covered and what is still missing', () => {
    const rows = [row(chapter, 0, 'a'), row(chapter, 2, 'stale')];
    const byHref = { [chapter]: rows };

    expect(countTranslated(blocks, byHref)).toBe(1);
    expect(countMissing(blocks, rows)).toBe(2);
    expect(countTranslated(blocks, {})).toBe(0);
    expect(countMissing([], rows)).toBe(0);
  });

  test('a PDF range spans several pages and each page is checked on its own', () => {
    const range = [block('page:1', 0, 'p1'), block('page:2', 0, 'p2'), block('page:2', 1, 'p3')];
    const rows = [row('page:1', 0, 'p1'), row('page:2', 1, 'p3')];

    expect(countMissing(range, rows)).toBe(1);
    expect(countTranslated(range, { 'page:1': [rows[0]], 'page:2': [rows[1]] })).toBe(2);
  });
});

describe('mergeRows', () => {
  const ch1 = 'Text/ch1.xhtml';
  const ch2 = 'Text/ch2.xhtml';

  test('a stored batch replaces the cached row of the same paragraph and keeps the rest', () => {
    const current = { [ch1]: [row(ch1, 0, 'a', 'lama 0'), row(ch1, 1, 'b')] };

    const next = mergeRows(current, { [ch1]: [row(ch1, 0, 'a', 'baru 0')] }, false);

    expect(next[ch1].map((item) => item.translatedText)).toEqual(['baru 0', 'ID 1']);
    // The store is treated as immutable so React sees a new object.
    expect(current[ch1][0].translatedText).toBe('lama 0');
  });

  test('rows land in paragraph order however the batches were ordered', () => {
    const next = mergeRows({}, { [ch1]: [row(ch1, 2, 'c'), row(ch1, 0, 'a')] }, false);

    expect(next[ch1].map((item) => item.blockIndex)).toEqual([0, 2]);
  });

  test('replacing per href drops what was there, as a section load or a language switch needs', () => {
    const current = { [ch1]: [row(ch1, 0, 'a'), row(ch1, 1, 'b')], [ch2]: [row(ch2, 0, 'x')] };

    const next = mergeRows(current, { [ch1]: [row(ch1, 3, 'd')] }, true);

    expect(next[ch1].map((item) => item.blockIndex)).toEqual([3]);
    // Other sections are untouched.
    expect(next[ch2].map((item) => item.blockIndex)).toEqual([0]);
  });

  test('an empty list never erases what is cached', () => {
    const current = { [ch1]: [row(ch1, 0, 'a')] };

    expect(mergeRows(current, { [ch1]: [] }, true)).toEqual({ [ch1]: [row(ch1, 0, 'a')] });
    expect(mergeRows(current, {}, false)).toEqual(current);
  });

  test('a batch that covers several pages updates each of them', () => {
    const next = mergeRows({}, { 'page:1': [row('page:1', 0, 'p1')], 'page:2': [row('page:2', 0, 'p2')] }, false);

    expect(Object.keys(next).sort()).toEqual(['page:1', 'page:2']);
  });
});
