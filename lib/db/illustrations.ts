import { getDatabase } from '@/lib/db/client';
import type { Illustration, IllustrationRow } from '@/lib/library/types';

function toIllustration(row: IllustrationRow): Illustration {
  return {
    id: row.id,
    bookId: row.book_id,
    href: row.href,
    blockIndex: row.block_index,
    sourceHash: row.source_hash,
    quote: row.quote,
    prompt: row.prompt,
    model: row.model,
    size: row.size,
    style: row.style,
    fileUri: row.file_uri,
    createdAt: row.created_at,
  };
}

/** Every illustration of a book, oldest first, so the gallery reads in order. */
export async function listIllustrationsForBook(bookId: string): Promise<Illustration[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<IllustrationRow>(
    'SELECT * FROM illustrations WHERE book_id = ? ORDER BY created_at ASC;',
    bookId
  );

  return rows.map(toIllustration);
}

/** The illustrations of one section (EPUB href) or page (PDF `page:N`). */
export async function listIllustrationsForHref(
  bookId: string,
  href: string
): Promise<Illustration[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<IllustrationRow>(
    'SELECT * FROM illustrations WHERE book_id = ? AND href = ? ORDER BY block_index ASC;',
    bookId,
    href
  );

  return rows.map(toIllustration);
}

export async function insertIllustration(illustration: Illustration): Promise<void> {
  const database = await getDatabase();

  await database.runAsync(
    `INSERT INTO illustrations
       (id, book_id, href, block_index, source_hash, quote, prompt, model, size, style, file_uri, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    illustration.id,
    illustration.bookId,
    illustration.href,
    illustration.blockIndex,
    illustration.sourceHash,
    illustration.quote,
    illustration.prompt,
    illustration.model,
    illustration.size,
    illustration.style,
    illustration.fileUri,
    illustration.createdAt
  );
}

/** Removes the row and hands it back, so its file can be deleted too. */
export async function deleteIllustration(id: string): Promise<Illustration | null> {
  const database = await getDatabase();
  const row = await database.getFirstAsync<IllustrationRow>(
    'SELECT * FROM illustrations WHERE id = ?;',
    id
  );

  if (!row) {
    return null;
  }

  await database.runAsync('DELETE FROM illustrations WHERE id = ?;', id);

  return toIllustration(row);
}

/** Rows of a book whose file must be removed when the book itself is deleted. */
export async function listIllustrationFilesForBook(bookId: string): Promise<string[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{ file_uri: string }>(
    'SELECT file_uri FROM illustrations WHERE book_id = ?;',
    bookId
  );

  return rows.map((row) => row.file_uri);
}
