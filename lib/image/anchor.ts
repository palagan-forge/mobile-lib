import type { BlockRef } from '@/lib/translate/batch';
import { plainText } from '@/lib/translate/markup';

/** Case and whitespace are not what makes one paragraph different from another. */
function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Finds the paragraph a selected passage sits in. A selection is made inside a
 * block, but the app only stores block anchors, so the block that contains the
 * selection — or at least its beginning, when the selection spans paragraphs —
 * becomes the illustration's home.
 *
 * Returns null when nothing matches: an illustration without a place to live is
 * better refused than inserted next to an unrelated paragraph.
 */
export function findBlockForText(blocks: readonly BlockRef[], selection: string): BlockRef | null {
  const needle = normalize(plainText(selection));

  if (needle.length < 2) {
    return null;
  }

  let best: BlockRef | null = null;
  let bestScore = 0;

  for (const block of blocks) {
    const hay = normalize(plainText(block.text));

    if (!hay) {
      continue;
    }

    if (hay.includes(needle) && needle.length > bestScore) {
      best = block;
      bestScore = needle.length;
    }
  }

  if (best) {
    return best;
  }

  // A selection that crosses paragraphs starts in one of them: the block that
  // shares the longest opening with it is where the picture belongs.
  let bestPrefix = 0;

  for (const block of blocks) {
    const hay = normalize(plainText(block.text));
    const shared = commonPrefixLength(hay, needle);

    if (shared > bestPrefix) {
      best = block;
      bestPrefix = shared;
    }
  }

  // Two or three matching characters mean nothing ("the", "and").
  return bestPrefix >= 12 ? best : null;
}

/** Characters `left` and `right` share from their first one. */
function commonPrefixLength(left: string, right: string): number {
  const limit = Math.min(left.length, right.length);
  let index = 0;

  while (index < limit && left[index] === right[index]) {
    index += 1;
  }

  return index;
}
