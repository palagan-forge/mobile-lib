import type { DocumentPickerAsset } from 'expo-document-picker';

import { insertBook } from '@/lib/db/books';
import { UNCATEGORIZED_GENRE, detectFileType, titleFromFileName } from '@/lib/library/format';
import { createId } from '@/lib/library/id';
import type { Book } from '@/lib/library/types';
import { copyDocumentToLibrary, deleteStoredBookFile } from '@/lib/storage/book-files';

/**
 * Copies a picked document into internal storage, then writes its metadata.
 * If the metadata insert fails, the copied file is removed so the library
 * directory never accumulates untracked files.
 */
export async function importDocument(asset: DocumentPickerAsset): Promise<Book> {
  const storedFile = await copyDocumentToLibrary(asset.uri, asset.name);
  const now = Date.now();

  const book: Book = {
    id: createId('book'),
    title: titleFromFileName(asset.name),
    fileName: storedFile.fileName,
    fileUri: storedFile.fileUri,
    fileType: detectFileType(asset.name, asset.mimeType),
    fileSize: storedFile.fileSize || asset.size || 0,
    genre: UNCATEGORIZED_GENRE,
    lastPosition: null,
    progressPercent: 0,
    totalPages: null,
    readingMode: 'paged',
    translationMode: 'original',
    showIllustrations: true,
    translationPrompt: '',
    translationSpan: null,
    translatedSections: 0,
    thumbnailUri: null,
    thumbnailSource: 'auto',
    createdAt: now,
    lastOpenedAt: now,
  };

  try {
    await insertBook(book);
  } catch (error) {
    deleteStoredBookFile(storedFile.fileUri);
    throw error;
  }

  return book;
}
