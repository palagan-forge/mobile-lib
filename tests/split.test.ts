import { describe, expect, test } from 'bun:test';
import { inventoryTags, plainText } from '@/lib/translate/markup';
import { splitEncoded } from '@/lib/translate/split';

describe('splitEncoded', () => {
  test('leaves a small block alone', () => {
    expect(splitEncoded('Halo <1>dunia</1>.', 100)).toEqual(['Halo <1>dunia</1>.']);
  });

  test('cuts at sentence boundaries and keeps every part valid', () => {
    const text = 'Satu kalimat. Dua kalimat. Tiga kalimat. Empat kalimat. Lima kalimat.';
    const parts = splitEncoded(text, 30);

    expect(parts.length).toBeGreaterThan(1);

    for (const part of parts) {
      expect(inventoryTags(part)).not.toBeNull();
      expect(plainText(part).length).toBeLessThanOrEqual(32);
    }

    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(text);
  });

  test('closes and re-opens tags open at the cut', () => {
    const text = `<1>${'Kata panjang. '.repeat(20)}</1>`;
    const parts = splitEncoded(text, 40);

    expect(parts.length).toBeGreaterThan(1);

    for (const part of parts) {
      expect(inventoryTags(part)).toEqual({ paired: [1], voids: [] });
      expect(part.startsWith('<1>')).toBe(true);
      expect(part.endsWith('</1>')).toBe(true);
    }
  });

  test('hard-cuts a single unbroken token', () => {
    const parts = splitEncoded('z'.repeat(100), 30);

    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join('')).toBe('z'.repeat(100));
  });
});
