import { NotesDialog } from '@/components/reader/notes-dialog';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { deleteNote, insertNote, listNotesForBook } from '@/lib/db/notes';
import { getErrorMessage } from '@/lib/library/errors';
import { createId } from '@/lib/library/id';
import { useLibrary } from '@/lib/library/library-provider';
import type { Book, Note } from '@/lib/library/types';
import {
  buildReaderHtml,
  isReaderUrl,
  jsApplySettings,
  jsDisplay,
  jsNext,
  jsPrev,
  parseMessage,
  READER_BASE_URL,
} from '@/lib/reader/bridge';
import { feedBook } from '@/lib/reader/feed';
import { READER_PALETTES } from '@/lib/reader/palette';
import { readBookAsBase64 } from '@/lib/reader/read-book';
import type { BookFormat, ReaderLocation } from '@/lib/reader/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, ChevronLeft, ChevronRight, StickyNote } from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, AppState, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WebView, { type WebViewMessageEvent } from 'react-native-webview';
import { useUniwind } from 'uniwind';

const SAVE_DEBOUNCE_MS = 800;

function formatOf(book: Book | null): BookFormat | null {
  if (!book) {
    return null;
  }

  return book.fileType === 'pdf' || book.fileType === 'epub' ? book.fileType : null;
}

function describeLocation(location: ReaderLocation | null): string | null {
  if (!location) {
    return null;
  }

  if (location.page != null) {
    return `Halaman ${location.page}${location.totalPages ? ` dari ${location.totalPages}` : ''}`;
  }

  const percent = location.percentage != null ? `${Math.round(location.percentage * 100)}%` : null;

  if (location.chapter && percent) {
    return `${location.chapter} · ${percent}`;
  }

  if (percent) {
    return `Posisi ${percent}`;
  }

  return location.chapter || 'Posisi saat ini';
}

export default function ReaderScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const { theme } = useUniwind();
  const { books, isLoading, saveProgress, setTotalPages } = useLibrary();

  const book = React.useMemo(
    () => books.find((item) => item.id === params.id) ?? null,
    [books, params.id]
  );
  const format = formatOf(book);
  const bookId = book?.id;

  const palette = READER_PALETTES[theme === 'dark' ? 'dark' : 'light'];

  // The WebView document bakes its palette in when it is created. Later theme
  // switches are pushed into the running document instead of rebuilding the
  // HTML, because a new `source` would reload the book and lose the position.
  const [bakedPalette] = React.useState(palette);
  const appliedPaletteRef = React.useRef(bakedPalette);
  const readerHtml = React.useMemo(
    () => (format ? buildReaderHtml(format, bakedPalette) : ''),
    [format, bakedPalette]
  );
  const readerSource = React.useMemo(
    () => ({ html: readerHtml, baseUrl: READER_BASE_URL }),
    [readerHtml]
  );

  const webviewRef = React.useRef<WebView<{}>>(null);
  const fedRef = React.useRef(false);
  const cancelledRef = React.useRef(false);
  const saveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLocationRef = React.useRef<ReaderLocation | null>(null);

  const [webviewReady, setWebviewReady] = React.useState(false);
  const [base64, setBase64] = React.useState<string | null>(null);
  const [fileError, setFileError] = React.useState<string | null>(null);
  const [readerError, setReaderError] = React.useState<string | null>(null);
  const [isRendered, setIsRendered] = React.useState(false);
  const [loadProgress, setLoadProgress] = React.useState(0);
  const [location, setLocation] = React.useState<ReaderLocation | null>(null);
  const [notes, setNotes] = React.useState<Note[]>([]);
  const [isNotesOpen, setIsNotesOpen] = React.useState(false);

  const flushProgress = React.useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const pending = lastLocationRef.current;
    lastLocationRef.current = null;

    if (!pending || !bookId) {
      return;
    }

    void saveProgress(bookId, {
      position: pending.cfi,
      percentage: pending.percentage,
      totalPages: pending.totalPages,
    }).catch((error) => console.warn('Gagal menyimpan posisi baca.', error));
  }, [bookId, saveProgress]);

  const queueProgress = React.useCallback(
    (nextLocation: ReaderLocation) => {
      lastLocationRef.current = nextLocation;

      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }

      saveTimerRef.current = setTimeout(flushProgress, SAVE_DEBOUNCE_MS);
    },
    [flushProgress]
  );

  // Reset reader state when the book changes.
  React.useEffect(() => {
    fedRef.current = false;
    cancelledRef.current = false;
    setWebviewReady(false);
    setBase64(null);
    setFileError(null);
    setReaderError(null);
    setIsRendered(false);
    setLoadProgress(0);
    setLocation(null);
    setNotes([]);
  }, [bookId]);

  // Read the stored file as base64; the WebView engine is fed in chunks later.
  React.useEffect(() => {
    if (!book || !format) {
      return;
    }

    let cancelled = false;
    setBase64(null);
    setFileError(null);

    void readBookAsBase64(book.fileUri)
      .then((data) => {
        if (!cancelled) {
          setBase64(data);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setFileError(getErrorMessage(error));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [book?.id, book?.fileUri, format]);

  // Once the runtime is ready and the file is in memory, stream it into the
  // WebView. `fedRef` makes this a one-shot per mounted reader.
  React.useEffect(() => {
    if (!webviewReady || !base64 || !book || !format || fedRef.current) {
      return;
    }

    const webview = webviewRef.current;

    if (!webview) {
      return;
    }

    fedRef.current = true;

    void feedBook(webview, base64, {
      format,
      mode: book.readingMode,
      startCfi: book.lastPosition,
      onProgress: setLoadProgress,
      isCancelled: () => cancelledRef.current,
    }).catch((error: unknown) => {
      if (!cancelledRef.current) {
        setReaderError(getErrorMessage(error));
      }
    });
  }, [webviewReady, base64, book?.id, format, book]);

  // Theme switches while reading re-theme the live document (webview background,
  // text, PDF page filter, EPUB theme) without touching the saved position.
  React.useEffect(() => {
    if (!webviewReady || appliedPaletteRef.current === palette) {
      return;
    }

    const webview = webviewRef.current;

    if (!webview) {
      return;
    }

    appliedPaletteRef.current = palette;
    webview.injectJavaScript(jsApplySettings(palette));
  }, [palette, webviewReady]);

  const loadNotes = React.useCallback(async () => {
    if (!bookId) {
      return;
    }

    try {
      setNotes(await listNotesForBook(bookId));
    } catch (error) {
      console.warn('Gagal memuat catatan.', error);
    }
  }, [bookId]);

  React.useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        flushProgress();
      }
    });

    return () => {
      subscription.remove();
      cancelledRef.current = true;
      flushProgress();
    };
  }, [flushProgress]);

  const handleMessage = React.useCallback(
    (event: WebViewMessageEvent) => {
      const message = parseMessage(event.nativeEvent.data);

      if (!message) {
        return;
      }

      switch (message.type) {
        case 'ready':
          setWebviewReady(true);
          break;
        case 'opened':
          if (message.totalPages && bookId) {
            void setTotalPages(bookId, message.totalPages).catch((error) =>
              console.warn('Gagal menyimpan total halaman.', error)
            );
          }
          break;
        case 'locationsReady':
          if (message.total > 0 && bookId) {
            void setTotalPages(bookId, message.total).catch((error) =>
              console.warn('Gagal menyimpan total halaman.', error)
            );
          }
          break;
        case 'relocated': {
          const nextLocation: ReaderLocation = {
            cfi: message.cfi,
            href: message.href,
            chapter: message.chapter,
            percentage: message.percentage,
            page: message.page,
            totalPages: message.totalPages,
            atStart: message.atStart,
            atEnd: message.atEnd,
          };

          setLocation(nextLocation);
          queueProgress(nextLocation);
          break;
        }
        case 'rendered':
          setIsRendered(true);
          break;
        case 'error':
          setReaderError(message.message);
          break;
        default:
          break;
      }
    },
    [bookId, queueProgress, setTotalPages]
  );

  async function handleAddNote(content: string) {
    if (!book || !location) {
      throw new Error('Posisi baca belum siap. Coba lagi setelah halaman tampil.');
    }

    await insertNote({
      id: createId('note'),
      bookId: book.id,
      pageOrPosition: location.cfi,
      positionLabel: describeLocation(location),
      content,
      createdAt: Date.now(),
    });

    await loadNotes();
  }

  async function handleDeleteNote(id: string) {
    await deleteNote(id);
    await loadNotes();
  }

  function handleJumpToNote(note: Note) {
    webviewRef.current?.injectJavaScript(jsDisplay(note.pageOrPosition));
    setIsNotesOpen(false);
  }

  function goBack() {
    if (router.canGoBack()) {
      router.back();
      return;
    }

    if (book) {
      router.replace({ pathname: '/book/[id]', params: { id: book.id } });
      return;
    }

    router.replace('/');
  }

  const statusLabel = describeLocation(location);
  const isBusy = !isRendered && !fileError && !readerError;
  const errorMessage = fileError ?? readerError;

  return (
    <View className="bg-background flex-1">
      <View
        className="border-border bg-background flex-row items-center gap-1 border-b px-2 pb-2"
        style={{ paddingTop: insets.top + 4 }}>
        <Button variant="ghost" size="icon" accessibilityLabel="Kembali" onPress={goBack}>
          <Icon as={ArrowLeft} className="size-5" />
        </Button>
        <View className="flex-1">
          <Text className="text-sm font-semibold" numberOfLines={1}>
            {book?.title ?? 'Membaca'}
          </Text>
          <Text className="text-muted-foreground text-xs" numberOfLines={1}>
            {statusLabel ?? (format ? 'Menyiapkan halaman...' : 'Format tidak didukung')}
          </Text>
        </View>
        <ThemeToggle />
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel="Catatan"
          disabled={!book}
          onPress={() => setIsNotesOpen(true)}>
          <Icon as={StickyNote} className="size-5" />
          {notes.length > 0 ? (
            <View className="bg-primary absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full" />
          ) : null}
        </Button>
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center gap-3">
          <ActivityIndicator color="#8b8b8b" />
          <Text className="text-muted-foreground text-sm">Memuat buku...</Text>
        </View>
      ) : !book ? (
        <View className="flex-1 items-center justify-center gap-4 px-8">
          <Text className="text-center text-base font-semibold">Buku tidak ditemukan</Text>
          <Text className="text-muted-foreground text-center text-sm leading-5">
            Buku ini mungkin sudah dihapus dari perpustakaan.
          </Text>
          <Button onPress={goBack}>
            <Text>Kembali</Text>
          </Button>
        </View>
      ) : !format ? (
        <View className="flex-1 items-center justify-center gap-4 px-8">
          <Text className="text-center text-base font-semibold">
            Format ini belum bisa dibaca di aplikasi
          </Text>
          <Text className="text-muted-foreground text-center text-sm leading-5">
            Pembaca hanya mendukung file PDF dan EPUB.
          </Text>
          <Button onPress={goBack}>
            <Text>Kembali</Text>
          </Button>
        </View>
      ) : (
        <>
          <View
            className="flex-1"
            style={{
              backgroundColor: palette.bg,
              paddingBottom: book.readingMode === 'scroll' ? insets.bottom : 0,
            }}>
            <WebView
              ref={webviewRef}
              source={readerSource}
              originWhitelist={['*']}
              javaScriptEnabled
              androidLayerType="hardware"
              setSupportMultipleWindows={false}
              javaScriptCanOpenWindowsAutomatically={false}
              scrollEnabled={book.readingMode === 'scroll'}
              overScrollMode="never"
              setBuiltInZoomControls={false}
              setDisplayZoomControls={false}
              allowsLinkPreview={false}
              onShouldStartLoadWithRequest={({ url }) => isReaderUrl(url)}
              onMessage={handleMessage}
              onError={(event) =>
                setReaderError(
                  event.nativeEvent.description || 'Pembaca gagal dimuat. Coba buka ulang.'
                )
              }
              style={{ flex: 1, backgroundColor: palette.bg }}
            />

            {isBusy ? (
              <View
                className="absolute inset-0 items-center justify-center gap-3 px-8"
                style={{ backgroundColor: palette.bg }}>
                <ActivityIndicator color={palette.fg} />
                <Text className="text-muted-foreground text-center text-sm">
                  {!base64
                    ? 'Membaca file...'
                    : loadProgress < 1
                      ? `Menyiapkan buku... ${Math.round(loadProgress * 100)}%`
                      : 'Merender halaman...'}
                </Text>
              </View>
            ) : null}

            {errorMessage ? (
              <View
                className="absolute inset-0 items-center justify-center gap-3 px-8"
                style={{ backgroundColor: palette.bg }}>
                <Text className="text-destructive text-center text-sm leading-5">
                  {errorMessage}
                </Text>
                <Button variant="outline" onPress={goBack}>
                  <Text>Kembali</Text>
                </Button>
              </View>
            ) : null}
          </View>

          {book.readingMode === 'paged' ? (
            <View
              className="border-border bg-background flex-row items-center justify-between gap-2 border-t px-3"
              style={{ paddingBottom: insets.bottom + 6, paddingTop: 6 }}>
              <Button
                variant="ghost"
                size="sm"
                disabled={!isRendered || location?.atStart !== false}
                onPress={() => webviewRef.current?.injectJavaScript(jsPrev())}>
                <Icon as={ChevronLeft} className="size-4" />
                <Text>Sebelumnya</Text>
              </Button>

              <Text className="text-muted-foreground flex-1 text-center text-xs" numberOfLines={1}>
                {statusLabel ?? '—'}
              </Text>

              <Button
                variant="ghost"
                size="sm"
                disabled={!isRendered || location?.atEnd !== false}
                onPress={() => webviewRef.current?.injectJavaScript(jsNext())}>
                <Text>Berikutnya</Text>
                <Icon as={ChevronRight} className="size-4" />
              </Button>
            </View>
          ) : null}
        </>
      )}

      {book ? (
        <NotesDialog
          open={isNotesOpen}
          onOpenChange={setIsNotesOpen}
          notes={notes}
          currentLabel={describeLocation(location)}
          onAdd={handleAddNote}
          onDelete={handleDeleteNote}
          onJump={handleJumpToNote}
        />
      ) : null}
    </View>
  );
}
