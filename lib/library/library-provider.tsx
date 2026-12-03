import * as DocumentPicker from 'expo-document-picker';
import * as Haptics from 'expo-haptics';
import * as React from 'react';
import { Platform } from 'react-native';

import {
  deleteBookRecord,
  getBookById,
  listBooks,
  listGenres,
  markBookOpened,
  updateBookGenre,
  updateBookReadingMode,
  updateBookTitle,
  updateBookTotalPages,
  updateReadingProgress,
} from '@/lib/db/books';
import { getErrorMessage } from '@/lib/library/errors';
import { UNCATEGORIZED_GENRE } from '@/lib/library/format';
import { importDocument } from '@/lib/library/import-book';
import type { Book, ReadingMode } from '@/lib/library/types';
import { deleteStoredBookFile } from '@/lib/storage/book-files';

const NOTICE_TIMEOUT_MS = 5000;

export type LibraryNotice = {
  kind: 'success' | 'error';
  message: string;
};

type LibraryContextValue = {
  books: Book[];
  genres: string[];
  isLoading: boolean;
  isImporting: boolean;
  loadError: string | null;
  notice: LibraryNotice | null;
  importBooks: () => Promise<void>;
  refresh: () => Promise<void>;
  renameBook: (id: string, title: string) => Promise<void>;
  changeGenre: (id: string, genre: string) => Promise<void>;
  removeBook: (id: string) => Promise<void>;
  markOpened: (id: string) => Promise<void>;
  saveProgress: (
    id: string,
    progress: { position: string; percentage: number | null; totalPages: number | null }
  ) => Promise<void>;
  setTotalPages: (id: string, totalPages: number) => Promise<void>;
  changeReadingMode: (id: string, mode: ReadingMode) => Promise<void>;
  dismissNotice: () => void;
};

const LibraryContext = React.createContext<LibraryContextValue | null>(null);

export function LibraryProvider({ children }: React.PropsWithChildren) {
  const [books, setBooks] = React.useState<Book[]>([]);
  const [genres, setGenres] = React.useState<string[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isImporting, setIsImporting] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<LibraryNotice | null>(null);

  const importingRef = React.useRef(false);
  const noticeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismissNotice = React.useCallback(() => {
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }

    setNotice(null);
  }, []);

  const showNotice = React.useCallback((nextNotice: LibraryNotice) => {
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
    }

    setNotice(nextNotice);
    noticeTimerRef.current = setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, NOTICE_TIMEOUT_MS);
  }, []);

  const refresh = React.useCallback(async () => {
    try {
      const [nextBooks, nextGenres] = await Promise.all([listBooks(), listGenres()]);
      setBooks(nextBooks);
      setGenres(nextGenres);
      setLoadError(null);
    } catch (error) {
      setLoadError(getErrorMessage(error));
    }
  }, []);

  React.useEffect(() => {
    let isMounted = true;

    void refresh().finally(() => {
      if (isMounted) {
        setIsLoading(false);
      }
    });

    return () => {
      isMounted = false;
      if (noticeTimerRef.current) {
        clearTimeout(noticeTimerRef.current);
      }
    };
  }, [refresh]);

  const importBooks = React.useCallback(async () => {
    if (importingRef.current) {
      return;
    }

    importingRef.current = true;
    setIsImporting(true);

    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        multiple: true,
        // Expo Go on Android returns a cache file URI whose scope segment is
        // single percent-encoded, so expo-file-system cannot resolve it.
        // Keep the original content:// URI there and copy it ourselves.
        copyToCacheDirectory: Platform.OS !== 'android',
      });

      if (result.canceled) {
        return;
      }

      let importedCount = 0;
      const failures: string[] = [];

      for (const asset of result.assets) {
        try {
          await importDocument(asset);
          importedCount += 1;
        } catch (error) {
          console.warn(`Gagal mengimpor "${asset.name}" dari ${asset.uri}`, error);
          failures.push(`${asset.name}: ${getErrorMessage(error)}`);
        }
      }

      await refresh();

      if (importedCount > 0) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }

      if (importedCount === 0 && failures.length === 0) {
        return;
      }

      if (failures.length === 0) {
        showNotice({
          kind: 'success',
          message:
            importedCount === 1
              ? 'Buku berhasil diimpor ke perpustakaan.'
              : `${importedCount} buku berhasil diimpor ke perpustakaan.`,
        });
      } else {
        showNotice({
          kind: 'error',
          message:
            importedCount > 0
              ? `${importedCount} buku diimpor, ${failures.length} gagal. ${failures[0]}`
              : `Gagal mengimpor buku. ${failures[0]}`,
        });
      }
    } catch (error) {
      showNotice({
        kind: 'error',
        message: `Gagal mengimpor buku. ${getErrorMessage(error)}`,
      });
    } finally {
      importingRef.current = false;
      setIsImporting(false);
    }
  }, [refresh, showNotice]);

  const renameBook = React.useCallback(
    async (id: string, title: string) => {
      const nextTitle = title.trim();

      if (nextTitle.length === 0) {
        throw new Error('Judul buku tidak boleh kosong.');
      }

      await updateBookTitle(id, nextTitle);
      await refresh();
    },
    [refresh]
  );

  const changeGenre = React.useCallback(
    async (id: string, genre: string) => {
      const nextGenre = genre.trim() || UNCATEGORIZED_GENRE;

      await updateBookGenre(id, nextGenre);
      await refresh();
    },
    [refresh]
  );

  const removeBook = React.useCallback(
    async (id: string) => {
      const book = books.find((item) => item.id === id) ?? (await getBookById(id));

      if (!book) {
        throw new Error('Buku tidak ditemukan.');
      }

      await deleteBookRecord(id);

      try {
        deleteStoredBookFile(book.fileUri);
      } catch (error) {
        console.warn('Gagal menghapus file buku dari penyimpanan internal.', error);
      }

      await refresh();
      showNotice({ kind: 'success', message: 'Buku dihapus dari perpustakaan.' });
    },
    [books, refresh, showNotice]
  );

  const markOpened = React.useCallback(async (id: string) => {
    const openedAt = Date.now();

    try {
      await markBookOpened(id, openedAt);
      setBooks((current) =>
        current.map((book) => (book.id === id ? { ...book, lastOpenedAt: openedAt } : book))
      );
    } catch (error) {
      console.warn('Gagal memperbarui waktu terakhir dibuka.', error);
    }
  }, []);

  const saveProgress = React.useCallback(
    async (
      id: string,
      progress: { position: string; percentage: number | null; totalPages: number | null }
    ) => {
      const lastOpenedAt = Date.now();
      const progressPercent =
        progress.percentage == null ? null : Math.max(0, Math.min(100, progress.percentage * 100));

      await updateReadingProgress(id, {
        lastPosition: progress.position,
        progressPercent,
        totalPages: progress.totalPages,
        lastOpenedAt,
      });

      setBooks((current) =>
        current.map((book) =>
          book.id === id
            ? {
                ...book,
                lastPosition: progress.position,
                progressPercent: progressPercent ?? book.progressPercent,
                totalPages: progress.totalPages ?? book.totalPages,
                lastOpenedAt,
              }
            : book
        )
      );
    },
    []
  );

  const setTotalPages = React.useCallback(async (id: string, totalPages: number) => {
    await updateBookTotalPages(id, totalPages);
    setBooks((current) => current.map((book) => (book.id === id ? { ...book, totalPages } : book)));
  }, []);

  const changeReadingMode = React.useCallback(async (id: string, mode: ReadingMode) => {
    await updateBookReadingMode(id, mode);
    setBooks((current) =>
      current.map((book) => (book.id === id ? { ...book, readingMode: mode } : book))
    );
  }, []);

  const value = React.useMemo<LibraryContextValue>(
    () => ({
      books,
      genres,
      isLoading,
      isImporting,
      loadError,
      notice,
      importBooks,
      refresh,
      renameBook,
      changeGenre,
      removeBook,
      markOpened,
      saveProgress,
      setTotalPages,
      changeReadingMode,
      dismissNotice,
    }),
    [
      books,
      genres,
      isLoading,
      isImporting,
      loadError,
      notice,
      importBooks,
      refresh,
      renameBook,
      changeGenre,
      removeBook,
      markOpened,
      saveProgress,
      setTotalPages,
      changeReadingMode,
      dismissNotice,
    ]
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): LibraryContextValue {
  const context = React.useContext(LibraryContext);

  if (!context) {
    throw new Error('useLibrary harus dipakai di dalam LibraryProvider.');
  }

  return context;
}
