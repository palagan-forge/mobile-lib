import { getDatabase } from '@/lib/db/client';
import {
  BOOK_FILE_TYPES,
  type Book,
  type BookFileType,
  type BookRow,
  type ReadingMode,
  type ThumbnailSource,
  type TranslationMode,
  TRANSLATION_MODES,
} from '@/lib/library/types';

function toFileType(value: string): BookFileType {
  return (BOOK_FILE_TYPES as readonly string[]).includes(value) ? (value as BookFileType) : 'other';
}

function toReadingMode(value: string): ReadingMode {
  return value === 'scroll' ? 'scroll' : 'paged';
}

function toTranslationMode(value: string): TranslationMode {
  return (TRANSLATION_MODES as readonly string[]).includes(value)
    ? (value as TranslationMode)
    : 'original';
}

function toThumbnailSource(value: string): ThumbnailSource {
  return value === 'custom' ? 'custom' : 'auto';
}

function toBook(row: BookRow): Book {
  return {
    id: row.id,
    title: row.title,
    fileName: row.file_name,
    fileUri: row.file_uri,
    fileType: toFileType(row.file_type),
    fileSize: row.file_size,
    genre: row.genre,
    lastPosition: row.last_position,
    progressPercent: row.progress_percent ?? 0,
    totalPages: row.total_pages,
    readingMode: toReadingMode(row.reading_mode),
    thumbnailUri: row.thumbnail_uri,
    thumbnailSource: toThumbnailSource(row.thumbnail_source),
    translationMode: toTranslationMode(row.translation_mode),
    showIllustrations: row.show_illustrations !== 0,
    translationPrompt: row.translation_prompt ?? '',
    translationSpan: row.translation_span ?? null,
    translatedSections: row.translated_sections ?? 0,
    createdAt: row.created_at,
    lastOpenedAt: row.last_opened_at,
  };
}

/** Every book with the number of sections that already have cached rows. */
const SELECT_BOOKS = `
  SELECT books.*,
         (SELECT COUNT(DISTINCT href) FROM translations
          WHERE translations.book_id = books.id) AS translated_sections
  FROM books`;

export async function listBooks(): Promise<Book[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<BookRow>(`${SELECT_BOOKS} ORDER BY created_at DESC;`);

  return rows.map(toBook);
}

export async function getBookById(id: string): Promise<Book | null> {
  const database = await getDatabase();
  const row = await database.getFirstAsync<BookRow>(`${SELECT_BOOKS} WHERE books.id = ?;`, id);

  return row ? toBook(row) : null;
}

/** Remembers how many sections the book has, so library progress has a base. */
export async function setTranslationSpan(bookId: string, span: number): Promise<void> {
  const database = await getDatabase();

  await database.runAsync('UPDATE books SET translation_span = ? WHERE id = ?;', span, bookId);
}

export async function listGenres(): Promise<string[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{ genre: string }>(
    `SELECT DISTINCT genre FROM books
     WHERE genre IS NOT NULL AND TRIM(genre) <> ''
     ORDER BY genre COLLATE NOCASE ASC;`
  );

  return rows.map((row) => row.genre);
}

export async function insertBook(book: Book): Promise<void> {
  const database = await getDatabase();

  await database.runAsync(
    `INSERT INTO books (
       id, title, file_name, file_uri, file_type, file_size,
       genre, last_position, reading_mode, thumbnail_uri, thumbnail_source,
       created_at, last_opened_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    book.id,
    book.title,
    book.fileName,
    book.fileUri,
    book.fileType,
    book.fileSize,
    book.genre,
    book.lastPosition,
    book.readingMode,
    book.thumbnailUri,
    book.thumbnailSource,
    book.createdAt,
    book.lastOpenedAt
  );
}

export async function updateBookReadingMode(id: string, mode: ReadingMode): Promise<void> {
  const database = await getDatabase();
  const result = await database.runAsync(
    'UPDATE books SET reading_mode = ? WHERE id = ?;',
    mode,
    id
  );

  if (result.changes === 0) {
    throw new Error('Buku tidak ditemukan.');
  }
}

export async function updateBookTranslationMode(id: string, mode: TranslationMode): Promise<void> {
  const database = await getDatabase();
  const result = await database.runAsync(
    'UPDATE books SET translation_mode = ? WHERE id = ?;',
    mode,
    id
  );

  if (result.changes === 0) {
    throw new Error('Buku tidak ditemukan.');
  }
}

export async function updateBookShowIllustrations(id: string, show: boolean): Promise<void> {
  const database = await getDatabase();
  const result = await database.runAsync(
    'UPDATE books SET show_illustrations = ? WHERE id = ?;',
    show ? 1 : 0,
    id
  );

  if (result.changes === 0) {
    throw new Error('Buku tidak ditemukan.');
  }
}

export async function updateBookTranslationPrompt(id: string, prompt: string): Promise<void> {
  const database = await getDatabase();
  const result = await database.runAsync(
    'UPDATE books SET translation_prompt = ? WHERE id = ?;',
    prompt.trim(),
    id
  );

  if (result.changes === 0) {
    throw new Error('Buku tidak ditemukan.');
  }
}

export async function updateBookThumbnail(
  id: string,
  thumbnailUri: string | null,
  source: ThumbnailSource
): Promise<void> {
  const database = await getDatabase();
  const result = await database.runAsync(
    'UPDATE books SET thumbnail_uri = ?, thumbnail_source = ? WHERE id = ?;',
    thumbnailUri,
    source,
    id
  );

  if (result.changes === 0) {
    throw new Error('Buku tidak ditemukan.');
  }
}

export async function updateBookTitle(id: string, title: string): Promise<void> {
  const database = await getDatabase();
  const result = await database.runAsync('UPDATE books SET title = ? WHERE id = ?;', title, id);

  if (result.changes === 0) {
    throw new Error('Buku tidak ditemukan.');
  }
}

export async function updateBookGenre(id: string, genre: string): Promise<void> {
  const database = await getDatabase();
  const result = await database.runAsync('UPDATE books SET genre = ? WHERE id = ?;', genre, id);

  if (result.changes === 0) {
    throw new Error('Buku tidak ditemukan.');
  }
}

export async function updateLastPosition(id: string, lastPosition: string | null): Promise<void> {
  const database = await getDatabase();
  const result = await database.runAsync(
    'UPDATE books SET last_position = ?, last_opened_at = ? WHERE id = ?;',
    lastPosition,
    Date.now(),
    id
  );

  if (result.changes === 0) {
    throw new Error('Buku tidak ditemukan.');
  }
}

export type ReadingProgressUpdate = {
  lastPosition: string;
  progressPercent: number | null;
  totalPages: number | null;
  lastOpenedAt: number;
};

export async function updateReadingProgress(
  id: string,
  progress: ReadingProgressUpdate
): Promise<void> {
  const database = await getDatabase();
  const result = await database.runAsync(
    `UPDATE books
     SET last_position = ?,
         progress_percent = COALESCE(?, progress_percent),
         total_pages = COALESCE(?, total_pages),
         last_opened_at = ?
     WHERE id = ?;`,
    progress.lastPosition,
    progress.progressPercent,
    progress.totalPages,
    progress.lastOpenedAt,
    id
  );

  if (result.changes === 0) {
    throw new Error('Buku tidak ditemukan.');
  }
}

export async function updateBookTotalPages(id: string, totalPages: number): Promise<void> {
  const database = await getDatabase();
  await database.runAsync('UPDATE books SET total_pages = ? WHERE id = ?;', totalPages, id);
}

export async function markBookOpened(id: string, openedAt: number): Promise<void> {
  const database = await getDatabase();
  await database.runAsync('UPDATE books SET last_opened_at = ? WHERE id = ?;', openedAt, id);
}

export async function deleteBookRecord(id: string): Promise<void> {
  const database = await getDatabase();
  const result = await database.runAsync('DELETE FROM books WHERE id = ?;', id);

  if (result.changes === 0) {
    throw new Error('Buku tidak ditemukan.');
  }
}
