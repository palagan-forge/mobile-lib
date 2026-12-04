import type { EncodedBlock } from '@/lib/ai/types';

/** Opening or self-closing tag `<3>` / `<3/>` (1: number, 2: slash) and closing tag `</3>` (3). */
const TAG_PATTERN = /<(\d+)(\/)?>|<\/(\d+)>/g;

export type TagInventory = {
  /** Numbers used as paired tags; each appears once per side. */
  paired: number[];
  /** Numbers used as self-closing placeholders such as images or footnotes. */
  voids: number[];
};

/** Collapses runs of whitespace and trims the ends — the form the model sees. */
export function normalizeSpace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Text with every tag removed; what a reader would see. */
export function plainText(encoded: string): string {
  return normalizeSpace(encoded.replace(TAG_PATTERN, ''));
}

/** FNV-1a, 32-bit, hex. Cheap and stable across the RN side and the WebView runtime. */
export function hashText(text: string): string {
  let hash = 0x811c9dc5;

  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Balanced-tag check. Every paired number must open and close exactly once,
 * never interleaved (`<1><2></1></2>` is malformed), and voids may not repeat.
 */
export function inventoryTags(encoded: string): TagInventory | null {
  const paired: number[] = [];
  const voids: number[] = [];
  const stack: number[] = [];
  TAG_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = TAG_PATTERN.exec(encoded)) !== null) {
    if (match[3] != null) {
      const closing = Number(match[3]);

      if (stack.length === 0 || stack[stack.length - 1] !== closing) {
        return null;
      }

      stack.pop();
      continue;
    }

    const number = Number(match[1]);

    if (voids.includes(number) || paired.includes(number)) {
      return null;
    }

    if (match[2]) {
      voids.push(number);
    } else {
      paired.push(number);
      stack.push(number);
    }
  }

  return stack.length === 0 ? { paired, voids } : null;
}

function sameNumbers(a: number[], b: number[]): boolean {
  if (a.length !== b.length) {
    return false;
  }

  const left = a.slice().sort((x, y) => x - y);
  const right = b.slice().sort((x, y) => x - y);

  return left.every((value, index) => value === right[index]);
}

/**
 * A translation may only be applied when its tags mirror the source's: the
 * same inline elements and placeholders, nothing invented or dropped. Tag
 * order may change — a language can legitimately move an emphasis or link.
 */
export function isValidTranslation(source: string, translated: string): boolean {
  const clean = translated.trim();

  if (!clean || plainText(clean).length === 0) {
    return false;
  }

  const expected = inventoryTags(source);
  const actual = inventoryTags(clean);

  if (!expected || !actual) {
    return false;
  }

  return (
    sameNumbers(expected.paired, actual.paired) && sameNumbers(expected.voids, actual.voids)
  );
}

/** The source block with its tags, in the compact form sent to the model. */
export function toEncodedBlock(id: number, text: string): EncodedBlock {
  return { id, text: normalizeSpace(text) };
}
