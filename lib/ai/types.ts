/**
 * Contract every AI provider domain implements. Each provider lives in its own
 * module (see `lib/ai/kenari.ts`) because their setups differ — base URL,
 * credentials, model catalogue — while the features (translate, later ask)
 * only ever talk to this interface.
 */
export type ProviderId = 'kenari';

/**
 * A passage with its inline markup encoded as numbered tags, e.g. `He <1>said</1> hi.`
 *
 * `id` is the caller's own handle for the block: it only has to be unique
 * inside one request (positions work) and comes back verbatim in the reply.
 * It is deliberately not the block's index in the book — a PDF page restarts
 * its indexes, so those repeat across pages.
 */
export type EncodedBlock = {
  id: number;
  text: string;
};

/** What a translation batch needs to know about the text it is given. */
export type TranslateBatchInput = {
  blocks: EncodedBlock[];
  /** Language the book is written in, when known; null lets the model work it out. */
  sourceLang: string | null;
  targetLang: string;
  context: {
    bookTitle: string;
    /** The last few pairs of the previous batch, for continuity of tone and names. */
    previous: { source: string; target: string }[];
    /** Proper nouns and how they were rendered so far. */
    terms: { source: string; target: string }[];
  };
};

export type TranslateBatchOutput = {
  blocks: EncodedBlock[];
  /** Recurring proper nouns of this batch and how they were translated. */
  terms: { source: string; target: string }[];
  /** Request ids whose translation broke the tag rules and were left out. */
  invalidIds: number[];
  /** Request ids the model did not return at all. */
  missingIds: number[];
};

export type ProbeResult = {
  model: string;
  latencyMs: number;
};

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

/** Options a provider needs to translate one passage consistently. */
export type TranslateTextOptions = {
  signal?: AbortSignal;
  /** The book's glossary, so a name matches how the page was translated. */
  terms?: readonly { source: string; target: string }[];
  /** Where the passage comes from, e.g. `"Dune", chapter "Muad'Dib"`. */
  context?: string | null;
};

export interface AiProvider {
  readonly id: ProviderId;
  readonly label: string;
  /** Translates a batch of encoded blocks; rejects with a reader-facing message. */
  translate(
    input: TranslateBatchInput,
    options?: { signal?: AbortSignal }
  ): Promise<TranslateBatchOutput>;
  /** Translates one plain passage (a selection); no markup, no caching here. */
  translateText(
    text: string,
    targetLang: string,
    sourceLang: string | null,
    options?: TranslateTextOptions
  ): Promise<string>;
  /** Checks credentials and model with a tiny request. */
  probe(options?: { signal?: AbortSignal }): Promise<ProbeResult>;
  /** The model catalogue, when the provider exposes one. */
  listModels?(): Promise<string[]>;
}

/** Thrown by provider modules with a message meant for the reader. */
export class AiProviderError extends Error {
  readonly status: number | null;
  /** The provider asked to wait this long before trying again (rate limits). */
  readonly retryAfterMs: number | null;

  constructor(message: string, status: number | null = null, retryAfterMs: number | null = null) {
    super(message);
    this.name = 'AiProviderError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}
