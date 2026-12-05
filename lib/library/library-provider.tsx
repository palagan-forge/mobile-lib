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
  setTranslationSpan,
  updateBookGenre,
  updateBookReadingMode,
  updateBookThumbnail,
  updateBookTitle,
  updateBookTotalPages,
  updateBookTranslationMode,
  updateBookShowIllustrations,
  updateBookTranslationPrompt,
  updateReadingProgress,
} from '@/lib/db/books';
import { getErrorMessage } from '@/lib/library/errors';
import { UNCATEGORIZED_GENRE } from '@/lib/library/format';
import { importDocument } from '@/lib/library/import-book';
import { listIllustrationFilesForBook } from '@/lib/db/illustrations';
import { deleteStoredIllustration } from '@/lib/storage/illustrations';
import type { Book, ReadingMode, ThumbnailAsset, TranslationMode } from '@/lib/library/types';
import { deleteStoredBookFile } from '@/lib/storage/book-files';
import {
  deleteStoredThumbnail,
  saveCustomThumbnail,
  saveGeneratedThumbnail,
} from '@/lib/storage/book-thumbnails';
import { ThumbnailWorker } from '@/components/library/thumbnail-worker';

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
  changeTranslationMode: (id: string, mode: TranslationMode) => Promise<void>;
  /** Stores the book's section count the first time the reader reports it. */
  saveTranslationSpan: (id: string, span: number) => Promise<void>;
  /** Whether the illustrations saved for the book are shown in its pages. */
  setShowIllustrations: (id: string, show: boolean) => Promise<void>;
  /** The reader's own instruction for translating this book. */
  saveTranslationPrompt: (id: string, prompt: string) => Promise<void>;
  setCustomThumbnail: (id: string, asset: ThumbnailAsset) => Promise<void>;
  resetThumbnail: (id: string) => Promise<void>;
  requestThumbnail: (id: string) => void;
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
  const [thumbnailQueue, setThumbnailQueue] = React.useState<Book[]>([]);
  const queuedThumbnailIdsRef = React.useRef(new Set<string>());
  const attemptedThumbnailIdsRef = React.useRef(new Set<string>());
  const customThumbnailIdsRef = React.useRef(new Set<string>());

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

  const removeThumbnailFromQueue = React.useCallback((bookId: string) => {
    queuedThumbnailIdsRef.current.delete(bookId);
    setThumbnailQueue((current) => current.filter((book) => book.id !== bookId));
  }, []);

  const enqueueThumbnail = React.useCallback((book: Book) => {
    if (book.fileType !== 'pdf' && book.fileType !== 'epub') {
      return;
    }

    if (queuedThumbnailIdsRef.current.has(book.id)) {
      return;
    }

    queuedThumbnailIdsRef.current.add(book.id);
    setThumbnailQueue((current) => [...current, book]);
  }, []);

  const handleThumbnailReady = React.useCallback(
    async (bookId: string, cover: string) => {
      let savedUri: string | null = null;

      try {
        const current = await getBookById(bookId);

        if (
          !current ||
          current.thumbnailSource === 'custom' ||
          customThumbnailIdsRef.current.has(bookId)
        ) {
          return;
        }

        savedUri = await saveGeneratedThumbnail(bookId, cover);
        await updateBookThumbnail(bookId, savedUri, 'auto');

        setBooks((currentBooks) =>
          currentBooks.map((book) =>
            book.id === bookId
              ? { ...book, thumbnailUri: savedUri, thumbnailSource: 'auto' as const }
              : book
          )
        );
      } catch (error) {
        if (savedUri) {
          try {
            deleteStoredThumbnail(savedUri);
          } catch (cleanupError) {
            console.warn('Gagal membersihkan thumbnail yang gagal disimpan.', cleanupError);
          }
        }

        console.warn(`Gagal menyimpan thumbnail untuk buku "${bookId}".`, error);
      } finally {
        removeThumbnailFromQueue(bookId);
      }
    },
    [removeThumbnailFromQueue]
  );

  const handleThumbnailError = React.useCallback(
    (bookId: string, error: unknown) => {
      console.warn(`Gagal membuat thumbnail untuk buku "${bookId}".`, error);
      removeThumbnailFromQueue(bookId);
    },
    [removeThumbnailFromQueue]
  );

  // Existing books and fresh imports get their auto thumbnail in the
  // background. Each book is attempted once per app session; a custom
  // thumbnail or a failed attempt stops the loop for that book.
  React.useEffect(() => {
    if (isLoading) {
      return;
    }

    for (const book of books) {
      if (
        (book.fileType === 'pdf' || book.fileType === 'epub') &&
        !book.thumbnailUri &&
        !attemptedThumbnailIdsRef.current.has(book.id)
      ) {
        attemptedThumbnailIdsRef.current.add(book.id);
        enqueueThumbnail(book);
      }
    }
  }, [books, enqueueThumbnail, isLoading]);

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

      const illustrationFiles = await listIllustrationFilesForBook(id);

      await deleteBookRecord(id);

      try {
        deleteStoredBookFile(book.fileUri);
      } catch (error) {
        console.warn('Gagal menghapus file buku dari penyimpanan internal.', error);
      }

      for (const fileUri of illustrationFiles) {
        try {
          deleteStoredIllustration(fileUri);
        } catch (error) {
          console.warn('Gagal menghapus ilustrasi buku dari penyimpanan internal.', error);
        }
      }

      if (book.thumbnailUri) {
        try {
          deleteStoredThumbnail(book.thumbnailUri);
        } catch (error) {
          console.warn('Gagal menghapus thumbnail buku dari penyimpanan internal.', error);
        }
      }

      attemptedThumbnailIdsRef.current.delete(id);
      customThumbnailIdsRef.current.delete(id);
      removeThumbnailFromQueue(id);

      await refresh();
      showNotice({ kind: 'success', message: 'Buku dihapus dari perpustakaan.' });
    },
    [books, refresh, removeThumbnailFromQueue, showNotice]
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

  const changeTranslationMode = React.useCallback(async (id: string, mode: TranslationMode) => {
    await updateBookTranslationMode(id, mode);
    setBooks((current) =>
      current.map((book) => (book.id === id ? { ...book, translationMode: mode } : book))
    );
  }, []);

  const saveTranslationSpan = React.useCallback(async (id: string, span: number) => {
    if (span <= 0) {
      return;
    }

    await setTranslationSpan(id, span);
    setBooks((current) =>
      current.map((book) => (book.id === id ? { ...book, translationSpan: span } : book))
    );
  }, []);

  const setShowIllustrations = React.useCallback(async (id: string, show: boolean) => {
    await updateBookShowIllustrations(id, show);
    setBooks((current) =>
      current.map((book) => (book.id === id ? { ...book, showIllustrations: show } : book))
    );
  }, []);

  const saveTranslationPrompt = React.useCallback(async (id: string, prompt: string) => {
    const clean = prompt.trim();

    await updateBookTranslationPrompt(id, clean);
    setBooks((current) =>
      current.map((book) => (book.id === id ? { ...book, translationPrompt: clean } : book))
    );
  }, []);

  const setCustomThumbnail = React.useCallback(
    async (id: string, asset: ThumbnailAsset) => {
      const book = books.find((item) => item.id === id) ?? (await getBookById(id));

      if (!book) {
        throw new Error('Buku tidak ditemukan.');
      }

      const wasCustom = book.thumbnailSource === 'custom';
      customThumbnailIdsRef.current.add(id);

      let nextUri: string | null = null;

      try {
        nextUri = await saveCustomThumbnail(id, asset.uri);
        await updateBookThumbnail(id, nextUri, 'custom');
      } catch (error) {
        if (nextUri) {
          try {
            deleteStoredThumbnail(nextUri);
          } catch (cleanupError) {
            console.warn('Gagal membersihkan thumbnail baru yang gagal disimpan.', cleanupError);
          }
        }

        if (!wasCustom) {
          customThumbnailIdsRef.current.delete(id);
        }

        throw error;
      }

      if (book.thumbnailUri && book.thumbnailUri !== nextUri) {
        try {
          deleteStoredThumbnail(book.thumbnailUri);
        } catch (error) {
          console.warn('Gagal menghapus thumbnail lama.', error);
        }
      }

      removeThumbnailFromQueue(id);
      setBooks((current) =>
        current.map((item) =>
          item.id === id
            ? { ...item, thumbnailUri: nextUri, thumbnailSource: 'custom' as const }
            : item
        )
      );
    },
    [books, removeThumbnailFromQueue]
  );

  const resetThumbnail = React.useCallback(
    async (id: string) => {
      const book = books.find((item) => item.id === id) ?? (await getBookById(id));

      if (!book) {
        throw new Error('Buku tidak ditemukan.');
      }

      await updateBookThumbnail(id, null, 'auto');

      if (book.thumbnailUri) {
        try {
          deleteStoredThumbnail(book.thumbnailUri);
        } catch (error) {
          console.warn('Gagal menghapus thumbnail pilihan pengguna.', error);
        }
      }

      const nextBook: Book = { ...book, thumbnailUri: null, thumbnailSource: 'auto' };
      customThumbnailIdsRef.current.delete(id);
      attemptedThumbnailIdsRef.current.delete(id);
      setBooks((current) => current.map((item) => (item.id === id ? nextBook : item)));
      removeThumbnailFromQueue(id);
      enqueueThumbnail(nextBook);
    },
    [books, enqueueThumbnail, removeThumbnailFromQueue]
  );

  const requestThumbnail = React.useCallback(
    (id: string) => {
      const book = books.find((item) => item.id === id);

      if (!book || book.thumbnailSource === 'custom' || book.thumbnailUri) {
        return;
      }

      attemptedThumbnailIdsRef.current.delete(id);
      enqueueThumbnail(book);
    },
    [books, enqueueThumbnail]
  );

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
      changeTranslationMode,
      saveTranslationSpan,
      setShowIllustrations,
      saveTranslationPrompt,
      setCustomThumbnail,
      resetThumbnail,
      requestThumbnail,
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
      changeTranslationMode,
      saveTranslationSpan,
      setShowIllustrations,
      saveTranslationPrompt,
      setCustomThumbnail,
      resetThumbnail,
      requestThumbnail,
      dismissNotice,
    ]
  );

  const activeThumbnailBook = thumbnailQueue[0] ?? null;

  return (
    <LibraryContext.Provider value={value}>
      {children}
      {activeThumbnailBook ? (
        <ThumbnailWorker
          key={activeThumbnailBook.id}
          book={activeThumbnailBook}
          onReady={handleThumbnailReady}
          onError={handleThumbnailError}
        />
      ) : null}
    </LibraryContext.Provider>
  );
}

export function useLibrary(): LibraryContextValue {
  const context = React.useContext(LibraryContext);

  if (!context) {
    throw new Error('useLibrary harus dipakai di dalam LibraryProvider.');
  }

  return context;
}
