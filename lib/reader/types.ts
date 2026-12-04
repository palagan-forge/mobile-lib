export type BookFormat = 'pdf' | 'epub';

export type ReaderPalette = {
  bg: string;
  fg: string;
  accent: string;
  dark: boolean;
  tone: 'plain' | 'invert';
};

export type ReaderLocation = {
  /** PDF: `page:N`. EPUB: a CFI string. Opaque to the rest of the app. */
  cfi: string;
  href: string;
  chapter: string;
  percentage: number | null;
  page: number | null;
  totalPages: number | null;
  atStart: boolean;
  atEnd: boolean;
};

export type ReaderTocEntry = {
  id: string;
  label: string;
  /** PDF: `page:N`. EPUB: a package-root-relative href, optionally with a `#fragment`. */
  href: string;
  /** 0 is a top-level chapter; every nesting level adds one. */
  depth: number;
  /** PDF only: the page the outline entry points at. */
  page?: number;
};

export type ReaderSearchResult = {
  /** PDF: `page:N`. EPUB: a CFI range covering the match. */
  cfi: string;
  /** The match with a little context around it. */
  excerpt: string;
  /** Chapter label from the outline; empty when the book has none. */
  chapter: string;
};

/** A passage the reader selected in the book (EPUB), offered to be kept as a note. */
export type ReaderSelection = {
  text: string;
  /** CFI range of the passage; null when it could not be mapped (e.g. across sections). */
  cfi: string | null;
};

export type ReaderMessage =
  | { type: 'ready' }
  | {
      type: 'metadata';
      format: BookFormat;
      title: string;
      author: string;
      publisher: string;
      cover: string | null;
      pageCount: number | null;
    }
  | {
      type: 'opened';
      format: BookFormat;
      title: string;
      author: string;
      /** Flattened outline; empty for a book without one. */
      toc: ReaderTocEntry[];
      totalPages: number | null;
    }
  | { type: 'locationsReady'; total: number }
  | { type: 'rendered' }
  | ({ type: 'relocated' } & ReaderLocation)
  | { type: 'error'; stage: string; message: string }
  | { type: 'tap'; zone: string }
  | { type: 'externalLink'; url: string }
  | { type: 'selection'; text: string; cfi: string | null }
  | { type: 'searchResults'; query: string; results: ReaderSearchResult[]; done: boolean }
  | { type: 'zoom'; level: number };
