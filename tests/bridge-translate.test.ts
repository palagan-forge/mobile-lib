import { describe, expect, test } from 'bun:test';
import { jsExtractBlocks, jsSetTranslation, parseMessage } from '@/lib/reader/bridge';
import type { ReaderBlock } from '@/lib/reader/types';

/**
 * Runs an injected statement against a stand-in reader, the way the WebView
 * would, and returns what the runtime was asked for.
 */
function inject(source: string): { name: string; args: unknown[] }[] {
  const calls: { name: string; args: unknown[] }[] = [];
  const reader: Record<string, (...args: unknown[]) => void> = {};

  for (const name of ['extractBlocks', 'setTranslation']) {
    reader[name] = (...args: unknown[]) => {
      calls.push({ name, args });
    };
  }

  new Function('window', source)({ Reader: reader });

  return calls;
}

describe('reader bridge: translation', () => {
  test('a block request for a PDF carries the page range', () => {
    const calls = inject(jsExtractBlocks({ from: 3, to: 5 }));

    expect(calls).toEqual([{ name: 'extractBlocks', args: [{ from: 3, to: 5 }] }]);
  });

  test('a block request for an EPUB asks for the whole section', () => {
    expect(inject(jsExtractBlocks())).toEqual([{ name: 'extractBlocks', args: [null] }]);
  });

  test('cached rows reach the runtime with mode and href intact', () => {
    const rows = [
      { blockIndex: 0, sourceHash: '811c9dc5', translatedText: 'Halo <1>dunia</1> &amp; <2/> lagi' },
      { blockIndex: 4, sourceHash: 'e40c292c', translatedText: 'a < b "c"' },
    ];

    const calls = inject(jsSetTranslation({ mode: 'bilingual', href: 'Text/ch1.xhtml', rows }));

    expect(calls[0]?.name).toBe('setTranslation');
    // The statement escapes "<" so nothing in a translation can close the script.
    expect(jsSetTranslation({ mode: 'bilingual', href: 'Text/ch1.xhtml', rows })).not.toContain('<');
    expect(calls[0]?.args[0]).toEqual({ mode: 'bilingual', href: 'Text/ch1.xhtml', rows });
  });

  test('the runtime block reply is read back as a blocks message', () => {
    const blocks: ReaderBlock[] = [
      { href: 'page:2', index: 0, text: 'Satu', hash: '811c9dc5' },
      { href: 'page:2', index: 1, text: 'Dua <1>x</1>', hash: 'e40c292c' },
    ];
    const message = parseMessage(JSON.stringify({ type: 'blocks', href: 'page:2', blocks }));

    expect(message).not.toBeNull();
    expect(message).toEqual({ type: 'blocks', href: 'page:2', blocks });

    if (message?.type !== 'blocks') {
      throw new Error('bukan pesan blocks');
    }

    expect(message.blocks[1]?.index).toBe(1);
  });

  test('garbage from the WebView is ignored', () => {
    expect(parseMessage('bukan json')).toBeNull();
    expect(parseMessage('{"type":42}')).toBeNull();
  });
});
