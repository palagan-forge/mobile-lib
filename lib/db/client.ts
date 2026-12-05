import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

const DATABASE_NAME = 'library.db';

/**
 * Each entry is a single migration. The database `user_version` tracks how many
 * entries have been applied, so new migrations must only ever be appended.
 */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE IF NOT EXISTS books (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_uri TEXT NOT NULL,
    file_type TEXT NOT NULL,
    file_size INTEGER NOT NULL DEFAULT 0,
    genre TEXT NOT NULL DEFAULT 'Uncategorized',
    last_position TEXT DEFAULT NULL,
    created_at INTEGER NOT NULL,
    last_opened_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_books_created_at ON books (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_books_genre ON books (genre);

  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL,
    page_or_position TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (book_id) REFERENCES books (id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_notes_book_id ON notes (book_id);
  `,
  `
  ALTER TABLE books ADD COLUMN total_pages INTEGER DEFAULT NULL;
  ALTER TABLE books ADD COLUMN progress_percent REAL NOT NULL DEFAULT 0;
  ALTER TABLE notes ADD COLUMN position_label TEXT;
  `,
  `
  ALTER TABLE books ADD COLUMN reading_mode TEXT NOT NULL DEFAULT 'paged';
  `,
  `
  ALTER TABLE books ADD COLUMN thumbnail_uri TEXT;
  ALTER TABLE books ADD COLUMN thumbnail_source TEXT NOT NULL DEFAULT 'auto';
  `,
  `
  ALTER TABLE notes ADD COLUMN quote TEXT;
  `,
  `
  ALTER TABLE books ADD COLUMN translation_mode TEXT NOT NULL DEFAULT 'original';

  CREATE TABLE IF NOT EXISTS translations (
    id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL,
    target_lang TEXT NOT NULL,
    href TEXT NOT NULL,
    block_index INTEGER NOT NULL,
    source_hash TEXT NOT NULL,
    source_text TEXT NOT NULL,
    translated_text TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (book_id) REFERENCES books (id) ON DELETE CASCADE
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_translations_block
    ON translations (book_id, target_lang, href, block_index);

  CREATE TABLE IF NOT EXISTS translation_terms (
    book_id TEXT NOT NULL,
    target_lang TEXT NOT NULL,
    source TEXT NOT NULL,
    target TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (book_id, target_lang, source),
    FOREIGN KEY (book_id) REFERENCES books (id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  `
  ALTER TABLE books ADD COLUMN translation_span INTEGER DEFAULT NULL;
  `,
  `
  ALTER TABLE books ADD COLUMN show_illustrations INTEGER NOT NULL DEFAULT 1;

  CREATE TABLE IF NOT EXISTS illustrations (
    id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL,
    href TEXT NOT NULL,
    block_index INTEGER NOT NULL,
    source_hash TEXT NOT NULL,
    quote TEXT NOT NULL,
    prompt TEXT NOT NULL,
    model TEXT NOT NULL,
    size TEXT NOT NULL,
    style TEXT NOT NULL,
    file_uri TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (book_id) REFERENCES books (id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_illustrations_book
    ON illustrations (book_id, href);
  `,
  `
  ALTER TABLE books ADD COLUMN translation_prompt TEXT NOT NULL DEFAULT '';
  `,
];

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!databasePromise) {
    databasePromise = openAndMigrate().catch((error: unknown) => {
      // Allow a later attempt (e.g. after the user frees up disk space).
      databasePromise = null;
      throw error;
    });
  }

  return databasePromise;
}

async function openAndMigrate(): Promise<SQLite.SQLiteDatabase> {
  const database = await SQLite.openDatabaseAsync(DATABASE_NAME);

  if (Platform.OS !== 'web') {
    await database.execAsync('PRAGMA journal_mode = WAL;');
  }

  await database.execAsync('PRAGMA foreign_keys = ON;');
  await migrate(database);

  return database;
}

async function migrate(database: SQLite.SQLiteDatabase): Promise<void> {
  const row = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version;');
  let version = row?.user_version ?? 0;

  while (version < MIGRATIONS.length) {
    const nextVersion = version + 1;
    const migration = MIGRATIONS[version];

    await database.withTransactionAsync(async () => {
      await database.execAsync(migration);
      await database.execAsync(`PRAGMA user_version = ${nextVersion};`);
    });

    version = nextVersion;
  }
}
