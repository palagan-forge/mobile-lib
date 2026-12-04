import { getDatabase } from '@/lib/db/client';
import type { Translation, TranslationRow, TranslationTerm } from '@/lib/library/types';

function toTranslation(row: TranslationRow): Translation {
  return {
    id: row.id,
    bookId: row.book_id,
    targetLang: row.target_lang,
    href: row.href,
    blockIndex: row.block_index,
    sourceHash: row.source_hash,
    sourceText: row.source_text,
    translatedText: row.translated_text,
    model: row.model,
    createdAt: row.created_at,
  };
}

/** Every cached translation of one section (EPUB href) or page (PDF `page:N`). */
export async function listTranslationsForHref(
  bookId: string,
  targetLang: string,
  href: string
): Promise<Translation[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<TranslationRow>(
    `SELECT * FROM translations
     WHERE book_id = ? AND target_lang = ? AND href = ?
     ORDER BY block_index ASC;`,
    bookId,
    targetLang,
    href
  );

  return rows.map(toTranslation);
}

export async function listTranslationsForBook(
  bookId: string,
  targetLang: string
): Promise<Translation[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<TranslationRow>(
    `SELECT * FROM translations
     WHERE book_id = ? AND target_lang = ?
     ORDER BY href ASC, block_index ASC;`,
    bookId,
    targetLang
  );

  return rows.map(toTranslation);
}

/**
 * Cached translations whose text matches `query` — searching what the reader
 * actually sees. `%`, `_` and `\` in the query are matched literally.
 */
export async function searchTranslationRows(
  bookId: string,
  targetLang: string,
  query: string,
  limit = 100
): Promise<Translation[]> {
  const trimmed = query.trim();

  if (trimmed.length < 2) {
    return [];
  }

  const database = await getDatabase();
  const escaped = trimmed.replace(/[\\%_]/g, (char) => `\\${char}`);
  const rows = await database.getAllAsync<TranslationRow>(
    `SELECT * FROM translations
     WHERE book_id = ? AND target_lang = ? AND translated_text LIKE ? ESCAPE '\\'
     ORDER BY href ASC, block_index ASC
     LIMIT ?;`,
    bookId,
    targetLang,
    `%${escaped}%`,
    limit
  );

  return rows.map(toTranslation);
}

/** The model that produced the most recent cached row, so the panel can name it. */
export async function latestTranslationModel(
  bookId: string,
  targetLang: string
): Promise<string | null> {
  const database = await getDatabase();
  const row = await database.getFirstAsync<{ model: string }>(
    `SELECT model FROM translations
     WHERE book_id = ? AND target_lang = ?
     ORDER BY created_at DESC
     LIMIT 1;`,
    bookId,
    targetLang
  );

  return row?.model ?? null;
}

/** How many blocks each href of the book has cached, so coverage can be shown. */
export async function countTranslationsByHref(
  bookId: string,
  targetLang: string
): Promise<Map<string, number>> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{ href: string; total: number }>(
    `SELECT href, COUNT(*) AS total FROM translations
     WHERE book_id = ? AND target_lang = ?
     GROUP BY href;`,
    bookId,
    targetLang
  );

  return new Map(rows.map((row) => [row.href, Number(row.total)]));
}

/**
 * Stores every row, replacing any earlier translation of the same block. The
 * unique index on (book, language, href, block) makes this idempotent, so an
 * interrupted job can simply re-run the batch it was on.
 */
export async function upsertTranslations(rows: Translation[]): Promise<void> {
  if (rows.length === 0) {
    return;
  }

  const database = await getDatabase();

  await database.withTransactionAsync(async () => {
    for (const row of rows) {
      await database.runAsync(
        `INSERT OR REPLACE INTO translations (
           id, book_id, target_lang, href, block_index, source_hash,
           source_text, translated_text, model, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        row.id,
        row.bookId,
        row.targetLang,
        row.href,
        row.blockIndex,
        row.sourceHash,
        row.sourceText,
        row.translatedText,
        row.model,
        row.createdAt
      );
    }
  });
}

/** Drops the cached translations of one section, e.g. to translate it afresh. */
export async function deleteTranslationsForHref(
  bookId: string,
  targetLang: string,
  href: string
): Promise<void> {
  const database = await getDatabase();
  await database.runAsync(
    'DELETE FROM translations WHERE book_id = ? AND target_lang = ? AND href = ?;',
    bookId,
    targetLang,
    href
  );
}

export async function listTerms(bookId: string, targetLang: string): Promise<TranslationTerm[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{ source: string; target: string }>(
    `SELECT source, target FROM translation_terms
     WHERE book_id = ? AND target_lang = ?
     ORDER BY length(source) DESC, source ASC;`,
    bookId,
    targetLang
  );

  return rows.map((row) => ({ source: row.source, target: row.target }));
}

export async function upsertTerms(
  bookId: string,
  targetLang: string,
  terms: TranslationTerm[]
): Promise<void> {
  if (terms.length === 0) {
    return;
  }

  const database = await getDatabase();
  const now = Date.now();

  await database.withTransactionAsync(async () => {
    for (const term of terms) {
      await database.runAsync(
        `INSERT OR REPLACE INTO translation_terms (book_id, target_lang, source, target, updated_at)
         VALUES (?, ?, ?, ?, ?);`,
        bookId,
        targetLang,
        term.source,
        term.target,
        now
      );
    }
  });
}

/** Drops one glossary entry, so the model is free to render the name again. */
export async function deleteTerm(
  bookId: string,
  targetLang: string,
  source: string
): Promise<void> {
  const database = await getDatabase();
  await database.runAsync(
    'DELETE FROM translation_terms WHERE book_id = ? AND target_lang = ? AND source = ?;',
    bookId,
    targetLang,
    source
  );
}
