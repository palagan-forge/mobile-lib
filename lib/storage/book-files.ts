import { Directory, File, Paths } from 'expo-file-system';
import { copyAsync as legacyCopyAsync } from 'expo-file-system/legacy';

import { normalizeDocumentUri } from '@/lib/storage/document-uri';

const LIBRARY_DIRECTORY_NAME = 'books';
const MAX_FILE_NAME_LENGTH = 120;
const MAX_DUPLICATE_ATTEMPTS = 1000;

export type StoredBookFile = {
  fileName: string;
  fileUri: string;
  fileSize: number;
};

export function getLibraryDirectory(): Directory {
  return new Directory(Paths.document, LIBRARY_DIRECTORY_NAME);
}

export function ensureLibraryDirectory(): Directory {
  const directory = getLibraryDirectory();

  if (!directory.exists) {
    directory.create({ intermediates: true, idempotent: true });
  }

  return directory;
}

/**
 * Copies a picked document into the app-owned `books/` directory and returns
 * the stored file metadata. Existing files are never overwritten: duplicates
 * get a numeric suffix (`title-1.pdf`, `title-2.pdf`, ...).
 */
export async function copyDocumentToLibrary(
  sourceUri: string,
  originalName: string
): Promise<StoredBookFile> {
  const directory = ensureLibraryDirectory();
  const fileName = createUniqueFileName(directory, sanitizeFileName(originalName));
  const destination = new File(directory, fileName);

  await copySourceFile(sourceUri, destination);

  return {
    fileName,
    fileUri: destination.uri,
    fileSize: destination.exists ? destination.size : 0,
  };
}

async function copySourceFile(rawSourceUri: string, destination: File): Promise<void> {
  const sourceUri = normalizeDocumentUri(rawSourceUri);

  // Android pickers return content:// URIs. The legacy stream copy reads them
  // through ContentResolver and avoids Expo Go's malformed cache file URIs.
  if (sourceUri.startsWith('content://')) {
    await legacyCopyAsync({ from: sourceUri, to: destination.uri });
    return;
  }

  try {
    const source = new File(sourceUri);

    if (source.exists) {
      await source.copy(destination);
      return;
    }
  } catch (error) {
    console.warn('File.copy modern gagal, mencoba stream copy.', error);
  }

  try {
    if (destination.exists) {
      destination.delete();
    }
  } catch (error) {
    console.warn('Gagal membersihkan file tujuan sebelum stream copy.', error);
  }

  await legacyCopyAsync({ from: sourceUri, to: destination.uri });
}

/**
 * Removes the stored copy of a book. Paths outside the app library directory
 * are rejected so a bad database record can never delete unrelated files.
 */
export function deleteStoredBookFile(fileUri: string): void {
  const directoryUri = getLibraryDirectory().uri.replace(/\/+$/, '');

  if (!fileUri.startsWith(`${directoryUri}/`)) {
    throw new Error('Path file berada di luar folder perpustakaan aplikasi.');
  }

  const file = new File(fileUri);

  if (file.exists) {
    file.delete();
  }
}

export function sanitizeFileName(originalName: string): string {
  const baseName = originalName.split(/[/\\]/).pop() ?? originalName;
  const sanitized = baseName
    .replace(/^[.\s]+/, '')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();

  if (sanitized.length === 0) {
    return 'document';
  }

  if (sanitized.length <= MAX_FILE_NAME_LENGTH) {
    return sanitized;
  }

  const dotIndex = sanitized.lastIndexOf('.');
  const extension = dotIndex > 0 ? sanitized.slice(dotIndex) : '';
  const base = sanitized.slice(0, Math.max(1, MAX_FILE_NAME_LENGTH - extension.length));

  return `${base}${extension}`;
}

function createUniqueFileName(directory: Directory, fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.');
  const base = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
  const extension = dotIndex > 0 ? fileName.slice(dotIndex) : '';

  let candidate = fileName;
  let attempt = 1;

  while (new File(directory, candidate).exists) {
    if (attempt > MAX_DUPLICATE_ATTEMPTS) {
      throw new Error('Terlalu banyak file dengan nama yang sama.');
    }

    candidate = `${base}-${attempt}${extension}`;
    attempt += 1;
  }

  return candidate;
}
