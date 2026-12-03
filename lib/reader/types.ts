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
      totalPages: number | null;
    }
  | { type: 'locationsReady'; total: number }
  | { type: 'rendered' }
  | ({ type: 'relocated' } & ReaderLocation)
  | { type: 'error'; stage: string; message: string }
  | { type: 'tap'; zone: string }
  | { type: 'externalLink'; url: string };
