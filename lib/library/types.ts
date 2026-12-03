export const BOOK_FILE_TYPES = ['pdf', 'epub', 'other'] as const;

export type BookFileType = (typeof BOOK_FILE_TYPES)[number];

export type Book = {
  id: string;
  title: string;
  fileName: string;
  fileUri: string;
  fileType: BookFileType;
  fileSize: number;
  genre: string;
  lastPosition: string | null;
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
  created_at: number;
  last_opened_at: number;
};

export type Note = {
  id: string;
  bookId: string;
  pageOrPosition: string;
  content: string;
  createdAt: number;
};

export type NoteRow = {
  id: string;
  book_id: string;
  page_or_position: string;
  content: string;
  created_at: number;
};
