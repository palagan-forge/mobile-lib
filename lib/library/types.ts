export const BOOK_FILE_TYPES = ['pdf', 'epub', 'other'] as const;

export type BookFileType = (typeof BOOK_FILE_TYPES)[number];

export type ReadingMode = 'paged' | 'scroll';

export type ThumbnailSource = 'auto' | 'custom';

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
  created_at: number;
  last_opened_at: number;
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
