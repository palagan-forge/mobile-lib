import { plainText } from '@/lib/translate/markup';

type Token =
  | { kind: 'text'; raw: string }
  | { kind: 'open'; raw: string; number: number }
  | { kind: 'close'; raw: string; number: number }
  | { kind: 'void'; raw: string };

/** Same shape the rest of the translation code uses: `<3>`, `</3>`, `<4/>`. */
const TAG_PATTERN = /<(\d+)(\/)?>|<\/(\d+)>/g;
/** Punctuation that ends a sentence, plus any closing quotes/brackets after it. */
const SENTENCE_END = /[.!?…](?:["'”’)\]]*)\s/g;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;

  while (index < text.length) {
    const next = text.indexOf('<', index);

    if (next === -1) {
      tokens.push({ kind: 'text', raw: text.slice(index) });
      break;
    }

    if (next > index) {
      tokens.push({ kind: 'text', raw: text.slice(index, next) });
      index = next;
      continue;
    }

    TAG_PATTERN.lastIndex = index;
    const match = TAG_PATTERN.exec(text);

    if (!match || match.index !== index) {
      // A literal '<' the source carries escaped would be `&lt;`; a bare one is
      // just text and must not swallow the rest of the block.
      tokens.push({ kind: 'text', raw: text.slice(index, index + 1) });
      index += 1;
      continue;
    }

    const raw = match[0];

    if (match[3] != null) {
      tokens.push({ kind: 'close', raw, number: Number(match[3]) });
    } else if (match[2]) {
      tokens.push({ kind: 'void', raw });
    } else {
      tokens.push({ kind: 'open', raw, number: Number(match[1]) });
    }

    index += raw.length;
  }

  return tokens;
}

/** Moves `at` back if it falls inside an HTML entity such as `&amp;`. */
function avoidEntity(raw: string, at: number): number {
  const amp = raw.lastIndexOf('&', at);

  if (amp === -1) {
    return at;
  }

  const semicolon = raw.indexOf(';', amp);

  return semicolon !== -1 && semicolon >= at ? amp : at;
}

/**
 * Splits `raw` at the last sentence end that fits `budget`, falling back to
 * the last space and finally to a hard cut — a single unbroken token longer
 * than a request still has to be sent somehow.
 */
function cutText(raw: string, budget: number): [string, string] {
  if (raw.length <= budget) {
    return [raw, ''];
  }

  const window = raw.slice(0, budget);
  let cut = -1;

  SENTENCE_END.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = SENTENCE_END.exec(window)) !== null) {
    cut = match.index + match[0].length;
  }

  if (cut <= 0) {
    const space = window.lastIndexOf(' ');
    cut = space > 0 ? space + 1 : budget;
  }

  cut = avoidEntity(raw, cut);

  if (cut <= 0) {
    cut = Math.min(budget, raw.length);
  }

  return [raw.slice(0, cut), raw.slice(cut)];
}

/**
 * Splits encoded block markup into parts that each fit `maxChars` of text.
 *
 * A part is cut at a sentence boundary where possible, and any inline tag open
 * at the cut is closed at the end of the part and re-opened at the start of
 * the next one, so every part is balanced on its own and can be translated as
 * a normal block. The parts are joined back into one translation afterwards.
 */
export function splitEncoded(text: string, maxChars: number): string[] {
  if (maxChars <= 0 || plainText(text).length <= maxChars) {
    return [text];
  }

  const tokens = tokenize(text);
  const parts: string[] = [];
  const stack: number[] = [];
  let current = '';
  let used = 0;

  const closeTags = () =>
    stack
      .slice()
      .reverse()
      .map((number) => `</${number}>`)
      .join('');

  const reopenTags = () => stack.map((number) => `<${number}>`).join('');

  function flush() {
    const part = `${current}${closeTags()}`.trim();

    if (plainText(part).length > 0) {
      parts.push(part);
    }

    current = reopenTags();
    used = 0;
  }

  for (const token of tokens) {
    if (token.kind === 'open') {
      current += token.raw;
      stack.push(token.number);
      continue;
    }

    if (token.kind === 'close') {
      current += token.raw;
      stack.pop();
      continue;
    }

    if (token.kind === 'void') {
      current += token.raw;
      continue;
    }

    let rest = token.raw;

    while (rest.length > 0) {
      const budget = maxChars - used;

      if (rest.length <= budget) {
        current += rest;
        used += rest.length;
        break;
      }

      if (budget <= 0) {
        // Nothing but tags (or nothing at all) since the last cut.
        if (plainText(current).length === 0) {
          used = 0;
          break;
        }

        flush();
        continue;
      }

      const [head, tail] = cutText(rest, budget);

      current += head;
      used += head.length;
      rest = tail;

      if (rest.length > 0) {
        flush();
      }
    }
  }

  const last = `${current}${closeTags()}`.trim();

  if (plainText(last).length > 0) {
    parts.push(last);
  }

  return parts.length > 0 ? parts : [text];
}
