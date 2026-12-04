import { getDatabase } from '@/lib/db/client';
import type { Note, NoteRow } from '@/lib/library/types';

function toNote(row: NoteRow): Note {
  return {
    id: row.id,
    bookId: row.book_id,
    pageOrPosition: row.page_or_position,
    positionLabel: row.position_label,
    content: row.content,
    quote: row.quote,
    createdAt: row.created_at,
  };
}

export async function listNotesForBook(bookId: string): Promise<Note[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<NoteRow>(
    'SELECT * FROM notes WHERE book_id = ? ORDER BY created_at DESC;',
    bookId
  );

  return rows.map(toNote);
}

export async function insertNote(note: Note): Promise<void> {
  const database = await getDatabase();

  await database.runAsync(
    `INSERT INTO notes (id, book_id, page_or_position, position_label, content, quote, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?);`,
    note.id,
    note.bookId,
    note.pageOrPosition,
    note.positionLabel,
    note.content,
    note.quote,
    note.createdAt
  );
}

export async function deleteNote(id: string): Promise<void> {
  const database = await getDatabase();
  await database.runAsync('DELETE FROM notes WHERE id = ?;', id);
}
