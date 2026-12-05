import type { ChatMessage, EncodedBlock, TranslateBatchInput } from '@/lib/ai/types';
import { describeSourceLanguage, findTargetLanguage } from '@/lib/ai/languages';
import { isValidTranslation, normalizeSpace } from '@/lib/translate/markup';

export type ParsedBatch = {
  blocks: EncodedBlock[];
  terms: { source: string; target: string }[];
  invalidIds: number[];
  missingIds: number[];
};

/** Pairs of the previous batch handed to the model for continuity. */
export const CONTEXT_PAIRS = 2;
/** Glossary entries carried into every request. */
export const MAX_TERMS = 60;
/** Proper nouns a batch may report back. */
export const MAX_REPORTED_TERMS = 20;

const SYSTEM_PROMPT = [
  'You are a professional literary translator working inside an e-reader app.',
  'The user sends a JSON object: {"blocks":[{"id":1,"text":"..."}]} where every block is one paragraph of a book.',
  'Translate every block into the requested language.',
  '',
  'Rules for the text:',
  '- Tags like <3>...</3> wrap inline formatting (emphasis, links, footnotes) and tags like <5/> are placeholders for images, line breaks or code. Keep every tag exactly once, correctly nested, placed around the words it belongs to; never invent, drop or renumber tags.',
  '- Keep URLs, numbers and text inside tags that mark code unchanged.',
  '- Translate meaning and tone naturally, as a published translation would; keep names consistent with the glossary.',
  '- Do not add notes, explanations, quotes or markdown. Output only the JSON object.',
  '- Do not translate text that is already in the target language; copy it unchanged.',
  '',
  'Response format (JSON):',
  '{"blocks":[{"id":1,"text":"translation with the same tags"}],"terms":{"Source name":"Translated name"}}',
  '"terms" lists up to 20 proper nouns (characters, places, organisations) that appeared in this batch and how you rendered them; use the same spelling as the source when a name is kept.',
].join('\n');

function languageLine(targetLang: string, sourceLang: string | null): string {
  const target = findTargetLanguage(targetLang).promptName;
  const source = describeSourceLanguage(sourceLang);

  return source
    ? `Target language: ${target}. The book is written in ${source}.`
    : `Target language: ${target}.`;
}

export function buildBatchMessages(input: TranslateBatchInput): ChatMessage[] {
  const lines: string[] = [languageLine(input.targetLang, input.sourceLang)];

  if (input.context.bookTitle) {
    lines.push(`Book: ${input.context.bookTitle}`);
  }

  const instruction = input.context.instruction?.replace(/\s+/g, ' ').trim();

  if (instruction) {
    // The reader's own words for this book outrank the model's habits.
    lines.push(
      `Instruction from the reader for this book (follow it): ${instruction.slice(0, 600)}`
    );
  }

  if (input.context.terms.length > 0) {
    const glossary = input.context.terms
      .slice(0, MAX_TERMS)
      .map((term) => `${term.source} → ${term.target}`)
      .join('; ');
    lines.push(`Glossary of names: ${glossary}`);
  }

  if (input.context.previous.length > 0) {
    lines.push('');
    lines.push('Already translated just before this (for tone and names, do not output again):');

    for (const pair of input.context.previous) {
      lines.push(`SOURCE: ${pair.source}`);
      lines.push(`TARGET: ${pair.target}`);
    }
  }

  lines.push('');
  lines.push('Blocks to translate:');
  lines.push(JSON.stringify({ blocks: input.blocks }));

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: lines.join('\n') },
  ];
}

/** Pulls the first JSON object out of a reply, tolerating code fences and chatter. */
export function extractJson(text: string): unknown {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');

  try {
    return JSON.parse(trimmed);
  } catch {
    /* not plain JSON — try to find the object below */
  }

  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');

  if (start === -1 || end <= start) {
    return null;
  }

  try {
    return JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return null;
  }
}

function toTerms(value: unknown): { source: string; target: string }[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return [];
  }

  const terms: { source: string; target: string }[] = [];

  for (const [source, target] of Object.entries(value as Record<string, unknown>)) {
    const cleanSource = normalizeSpace(source);
    const cleanTarget = typeof target === 'string' ? normalizeSpace(target) : '';

    if (cleanSource && cleanTarget && cleanSource.length <= 60 && cleanTarget.length <= 80) {
      terms.push({ source: cleanSource, target: cleanTarget });
    }

    if (terms.length >= MAX_REPORTED_TERMS) {
      break;
    }
  }

  return terms;
}

/**
 * Validates the reply against the source blocks: every id must come back
 * exactly once with tags that mirror its source. Anything else is reported
 * in `invalidIds` / `missingIds` so the caller can retry just those.
 */
export function parseBatchResponse(content: string, source: EncodedBlock[]): ParsedBatch {
  const parsed = extractJson(content);
  const result: ParsedBatch = { blocks: [], terms: [], invalidIds: [], missingIds: [] };

  if (!parsed || typeof parsed !== 'object') {
    result.missingIds = source.map((block) => block.id);
    return result;
  }

  const root = parsed as Record<string, unknown>;
  result.terms = toTerms(root.terms);

  const byId = new Map<number, string>();
  const seen = new Set<number>();

  if (Array.isArray(root.blocks)) {
    for (const item of root.blocks) {
      if (!item || typeof item !== 'object') {
        continue;
      }

      const record = item as Record<string, unknown>;
      const id = Number(record.id);
      const text = typeof record.text === 'string' ? record.text : '';

      if (Number.isInteger(id) && text && !seen.has(id)) {
        seen.add(id);
        byId.set(id, text);
      }
    }
  }

  for (const block of source) {
    const translated = byId.get(block.id);

    if (translated == null) {
      result.missingIds.push(block.id);
      continue;
    }

    if (!isValidTranslation(block.text, translated)) {
      result.invalidIds.push(block.id);
      continue;
    }

    result.blocks.push({ id: block.id, text: normalizeSpace(translated) });
  }

  return result;
}

export function buildTextMessages(
  text: string,
  targetLang: string,
  sourceLang: string | null,
  options: {
    /** Names the book has already settled on; keeps a character consistent. */
    terms?: readonly { source: string; target: string }[];
    /** Where the passage comes from, e.g. `"Dune", chapter "Muad'Dib"`. */
    context?: string | null;
    /** The reader's own instruction for this book. */
    instruction?: string | null;
  } = {}
): ChatMessage[] {
  const system = [
    'You are a professional translator inside an e-reader app.',
    "Translate the user's text into the requested language, naturally and faithfully.",
    'Preserve line breaks. Output only the translation — no notes, no quotes, no markdown.',
    languageLine(targetLang, sourceLang),
  ];

  if (options.context) {
    system.push(`The passage is from ${options.context}, so match that context and tone.`);
  }

  const instruction = options.instruction?.replace(/\s+/g, ' ').trim();

  if (instruction) {
    system.push(
      `Instruction from the reader for this book (follow it): ${instruction.slice(0, 600)}`
    );
  }

  if (options.terms && options.terms.length > 0) {
    system.push(
      'Keep these names and terms exactly as listed (source → translation):',
      options.terms.map((term) => `${term.source} → ${term.target}`).join(', ') + '.'
    );
  }

  return [
    { role: 'system', content: system.join('\n') },
    { role: 'user', content: text },
  ];
}

export function buildProbeMessages(): ChatMessage[] {
  return [
    {
      role: 'system',
      content: "Translate the user's text into Indonesian. Output only the translation.",
    },
    { role: 'user', content: 'Good morning.' },
  ];
}
