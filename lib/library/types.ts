export const BOOK_FILE_TYPES = ['pdf', 'epub', 'other'] as const;

export type BookFileType = (typeof BOOK_FILE_TYPES)[number];

export type ReadingMode = 'paged' | 'scroll';

export type ThumbnailSource = 'auto' | 'custom';

/**
 * How a translated EPUB is shown: the original text, the translation in its
 * place, or the translation with the original kept underneath each paragraph.
 */
export const TRANSLATION_MODES = ['original', 'translated', 'bilingual'] as const;

export type TranslationMode = (typeof TRANSLATION_MODES)[number];

export type ThumbnailAsset = {
  uri: string;
};

export type Book = {
  id: string;
  title: string;
  fileName: string;
  fileUri: string;
  fileType: BookFileType;
  fileSize: number;
  genre: string;
  lastPosition: string | null;
  progressPercent: number;
  totalPages: number | null;
  readingMode: ReadingMode;
  thumbnailUri: string | null;
  thumbnailSource: ThumbnailSource;
  translationMode: TranslationMode;
  /** Whether the illustrations saved for this book are shown in the page. */
  showIllustrations: boolean;
  /** The reader's own instruction for translating this book, or ''. */
  translationPrompt: string;
  /** Sections (EPUB) or pages (PDF) in the book, once the reader has seen them. */
  translationSpan: number | null;
  /** Sections that already hold at least one cached translation, any language. */
  translatedSections: number;
  createdAt: number;
  lastOpenedAt: number;
};

export type BookRow = {
  id: string;
  title: string;
  file_name: string;
  file_uri: string;
  file_type: string;
  file_size: number;
  genre: string;
  last_position: string | null;
  progress_percent: number;
  total_pages: number | null;
  reading_mode: string;
  thumbnail_uri: string | null;
  thumbnail_source: string;
  translation_mode: string;
  show_illustrations: number;
  translation_prompt: string | null;
  translation_span: number | null;
  translated_sections: number | null;
  created_at: number;
  last_opened_at: number;
};

export type Translation = {
  id: string;
  bookId: string;
  /** BCP-47-ish code the passage was translated into (`id`, `en`, ...). */
  targetLang: string;
  /** EPUB: the spine href. PDF: `page:N`. */
  href: string;
  /** Ordinal of the paragraph-like block inside `href` (document order). */
  blockIndex: number;
  /** Hash of the normalised source text, so a changed block is not reused. */
  sourceHash: string;
  /** Encoded source with placeholder markup; what the runtime compares against. */
  sourceText: string;
  translatedText: string;
  model: string;
  createdAt: number;
};

export type TranslationRow = {
  id: string;
  book_id: string;
  target_lang: string;
  href: string;
  block_index: number;
  source_hash: string;
  source_text: string;
  translated_text: string;
  model: string;
  created_at: number;
};

export type TranslationTerm = {
  source: string;
  target: string;
};

/** A picture generated for one passage of a book, stored as a file on disk. */
export type Illustration = {
  id: string;
  bookId: string;
  /** EPUB: the spine href it belongs to. PDF: `page:N`. */
  href: string;
  /** The block the picture is inserted after. */
  blockIndex: number;
  /** Hash of the source block, so a changed paragraph is not decorated. */
  sourceHash: string;
  /** The passage the picture was made from. */
  quote: string;
  /** The prompt actually sent to the model. */
  prompt: string;
  model: string;
  /** `ImageSize` the picture was asked for. */
  size: string;
  /** `ImageStyle` it was asked for. */
  style: string;
  fileUri: string;
  createdAt: number;
};

export type IllustrationRow = {
  id: string;
  book_id: string;
  href: string;
  block_index: number;
  source_hash: string;
  quote: string;
  prompt: string;
  model: string;
  size: string;
  style: string;
  file_uri: string;
  created_at: number;
};

export type Note = {
  id: string;
  bookId: string;
  pageOrPosition: string;
  positionLabel: string | null;
  content: string;
  /** Text the reader selected before saving the note; null for a plain position note. */
  quote: string | null;
  createdAt: number;
};

export type NoteRow = {
  id: string;
  book_id: string;
  page_or_position: string;
  position_label: string | null;
  content: string;
  quote: string | null;
  created_at: number;
};
