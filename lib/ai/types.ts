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
    /** The reader's own instruction for this book, when they wrote one. */
    instruction?: string | null;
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

/** Framing of a generated image; the provider maps these to pixel sizes. */
export type ImageSize = 'portrait' | 'square' | 'landscape';

/** Look the illustration is asked to have. */
export type ImageStyle = 'photoreal' | 'watercolor' | 'comic' | 'noir' | 'fantasy';

export type ImageRequest = {
  prompt: string;
  model: string;
  size: ImageSize;
  /** How many alternatives to ask for; the provider may return fewer. */
  count?: number;
  signal?: AbortSignal;
};

export type ImageResult = {
  /** A `data:` URI holding the image, ready to write to a file or show. */
  dataUrl: string;
  model: string;
  /** The prompt the model says it used, when it reports one. */
  revisedPrompt: string | null;
};

export type ImageModelInfo = {
  id: string;
  /** Provider price line, when the catalogue exposes one (e.g. "Rp 300 / gambar"). */
  priceLabel: string | null;
};

/**
 * Image generation is its own domain: the translation provider is a chat model
 * and a text model at the image endpoint returns 400, so the app keeps a
 * separate provider, model and settings for pictures.
 */
export interface ImageProvider {
  readonly id: ProviderId;
  readonly label: string;
  generate(request: ImageRequest): Promise<ImageResult>;
  /** The image models the provider offers, with their prices. */
  listModels(): Promise<ImageModelInfo[]>;
}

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
  /** The book's own instruction, e.g. "pakai bahasa sehari-hari". */
  instruction?: string | null;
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
