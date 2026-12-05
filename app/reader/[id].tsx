import { NotesDialog } from '@/components/reader/notes-dialog';
import { GlossaryDialog } from '@/components/reader/glossary-dialog';
import {
  IllustrationDialog,
  type IllustrationSaveInput,
} from '@/components/reader/illustration-dialog';
import { IllustrationGalleryDialog } from '@/components/reader/illustration-gallery-dialog';
import { ReaderActionSheet, type ReaderSheetAction } from '@/components/reader/reader-action-sheet';
import { ReaderFab } from '@/components/reader/reader-fab';
import { SearchDialog } from '@/components/reader/search-dialog';
import { SearchResultBar } from '@/components/reader/search-result-bar';
import { SelectionBar } from '@/components/reader/selection-bar';
import { TocDialog } from '@/components/reader/toc-dialog';
import { TranslateDialog } from '@/components/reader/translate-dialog';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { deleteNote, insertNote, listNotesForBook } from '@/lib/db/notes';
import { insertIllustration } from '@/lib/db/illustrations';
import { searchTranslationRows } from '@/lib/db/translations';
import { pushIllustrations } from '@/lib/image/reader';
import { getErrorMessage } from '@/lib/library/errors';
import { createId } from '@/lib/library/id';
import { useLibrary } from '@/lib/library/library-provider';
import type { Book, Illustration, Note } from '@/lib/library/types';
import {
  buildReaderHtml,
  isReaderUrl,
  jsApplySettings,
  jsClearSelection,
  jsDisplay,
  jsGoToBlock,
  jsNext,
  jsPrev,
  jsSearch,
  jsSetHighlights,
  jsSetNoteMarks,
  jsSetZoom,
  parseMessage,
  READER_BASE_URL,
} from '@/lib/reader/bridge';
import { feedBook } from '@/lib/reader/feed';
import { findActiveTocIndex } from '@/lib/reader/navigation';
import { READER_PALETTES } from '@/lib/reader/palette';
import { readBookAsBase64 } from '@/lib/reader/read-book';
import { deleteStoredIllustration, saveIllustrationFile } from '@/lib/storage/illustrations';
import type { BlockRef } from '@/lib/translate/batch';
import type {
  BookFormat,
  ReaderLocation,
  ReaderSearchResult,
  ReaderSelection,
  ReaderTocEntry,
} from '@/lib/reader/types';
import { plainText } from '@/lib/translate/markup';
import { useBookTranslation } from '@/lib/translate/use-book-translation';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  ImageIcon,
  Languages,
  List,
  Menu,
  MoonStarIcon,
  Search,
  Sparkles,
  SpellCheck,
  StickyNote,
  SunIcon,
} from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, Alert, AppState, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WebView, { type WebViewMessageEvent } from 'react-native-webview';
import { Uniwind, useUniwind } from 'uniwind';

const SAVE_DEBOUNCE_MS = 800;

/** A search under way or showing its hits; `index` is -1 until a hit is picked. */
type ActiveSearch = {
  query: string;
  results: ReaderSearchResult[];
  /** Hits found in the cached translation; these have no CFI to walk through. */
  translationResults: ReaderSearchResult[];
  isSearching: boolean;
  index: number;
};

/** A selected passage the reader asked to translate, with how that went. */
type SelectionTranslation = {
  text: string;
  result: string | null;
  error: string | null;
  isTranslating: boolean;
};

function formatOf(book: Book | null): BookFormat | null {
  if (!book) {
    return null;
  }

  return book.fileType === 'pdf' || book.fileType === 'epub' ? book.fileType : null;
}

/** A window of `text` around the first match of `query`, for a result row. */
function excerptAround(text: string, query: string): string {
  const at = text.toLowerCase().indexOf(query.toLowerCase());

  if (at < 0) {
    return text.slice(0, 140).trim();
  }

  return text
    .slice(Math.max(0, at - 50), at + query.length + 70)
    .replace(/\s+/g, ' ')
    .trim();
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
  const {
    books,
    isLoading,
    saveProgress,
    setTotalPages,
    saveTranslationSpan,
    setShowIllustrations,
  } = useLibrary();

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
  // The query the latest search request was for. A reply that names anything
  // else belongs to a search the user has moved on from and is dropped here,
  // which keeps the message handler free of search state.
  const searchRequestRef = React.useRef<string | null>(null);

  const [webviewReady, setWebviewReady] = React.useState(false);
  const [base64, setBase64] = React.useState<string | null>(null);
  const [fileError, setFileError] = React.useState<string | null>(null);
  const [readerError, setReaderError] = React.useState<string | null>(null);
  const [isRendered, setIsRendered] = React.useState(false);
  const [loadProgress, setLoadProgress] = React.useState(0);
  const [location, setLocation] = React.useState<ReaderLocation | null>(null);
  const [notes, setNotes] = React.useState<Note[]>([]);
  const [isNotesOpen, setIsNotesOpen] = React.useState(false);
  // The passage on screen that is selected right now (drives the selection
  // bar), and the one the reader chose to keep (drives the notes dialog).
  const [selection, setSelection] = React.useState<ReaderSelection | null>(null);
  const [noteQuote, setNoteQuote] = React.useState<ReaderSelection | null>(null);
  const [selectionTranslation, setSelectionTranslation] =
    React.useState<SelectionTranslation | null>(null);
  const [toc, setToc] = React.useState<ReaderTocEntry[]>([]);
  // EPUB spine hrefs in reading order, used to prefetch the next section.
  const [spine, setSpine] = React.useState<string[]>([]);
  const [isTocOpen, setIsTocOpen] = React.useState(false);
  const [isGlossaryOpen, setIsGlossaryOpen] = React.useState(false);
  const [isSearchOpen, setIsSearchOpen] = React.useState(false);
  // The passage an illustration is being made from, with the paragraph it will
  // be inserted after; null until a selection has been anchored.
  const [illustrationTarget, setIllustrationTarget] = React.useState<{
    quote: string;
    anchor: BlockRef;
  } | null>(null);
  const [isIllustrationOpen, setIsIllustrationOpen] = React.useState(false);
  const [isGalleryOpen, setIsGalleryOpen] = React.useState(false);
  const [isAnchoring, setIsAnchoring] = React.useState(false);
  const [search, setSearch] = React.useState<ActiveSearch | null>(null);
  const [zoomLevel, setZoomLevel] = React.useState(1);
  // The reader's actions live in one draggable button and a bottom sheet, not
  // in the header: five icon buttons no longer fit beside the title on a phone.
  const [isActionsOpen, setIsActionsOpen] = React.useState(false);
  // Stable so the sheet's gesture does not rebuild on every render.
  const closeActions = React.useCallback(() => setIsActionsOpen(false), []);

  const translation = useBookTranslation({ book, format, location, spine, webviewRef });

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
    searchRequestRef.current = null;
    setWebviewReady(false);
    setBase64(null);
    setFileError(null);
    setReaderError(null);
    setIsRendered(false);
    setLoadProgress(0);
    setLocation(null);
    setNotes([]);
    setSelection(null);
    setNoteQuote(null);
    setSelectionTranslation(null);
    setToc([]);
    setSpine([]);
    setIsTocOpen(false);
    setIsGlossaryOpen(false);
    setIsSearchOpen(false);
    setSearch(null);
    setZoomLevel(1);
    setIsActionsOpen(false);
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

  // Tint every saved quote where it lives in the book. Only EPUB notes carry
  // a CFI range; PDF notes point at a page and have nothing to tint.
  React.useEffect(() => {
    if (!isRendered || format !== 'epub') {
      return;
    }

    webviewRef.current?.injectJavaScript(
      jsSetNoteMarks(
        notes
          .filter((note) => note.quote && note.pageOrPosition.startsWith('epubcfi('))
          .map((note) => note.pageOrPosition)
      )
    );
  }, [notes, isRendered, format]);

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
          setToc(message.toc ?? []);
          setSpine(message.spine ?? []);

          // The library card turns this into "Terjemahan ~n%" later on.
          if (bookId) {
            const span =
              message.spine && message.spine.length > 0 ? message.spine.length : message.totalPages;

            if (span) {
              void saveTranslationSpan(bookId, span).catch((error) =>
                console.warn('Gagal menyimpan jumlah bagian.', error)
              );
            }
          }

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

            // For a PDF the location count is its page count; an EPUB's
            // locations say nothing about how many sections it has.
            if (format === 'pdf') {
              void saveTranslationSpan(bookId, message.total).catch((error) =>
                console.warn('Gagal menyimpan jumlah bagian.', error)
              );
            }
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
          // The selected passage is no longer on screen after a move.
          setSelection(null);
          setSelectionTranslation(null);
          break;
        }
        case 'selection':
          setSelection((current) => {
            const next: ReaderSelection | null = message.text
              ? { text: message.text, cfi: message.cfi }
              : null;

            return current && next && current.text === next.text && current.cfi === next.cfi
              ? current
              : next;
          });
          break;
        case 'rendered':
          setIsRendered(true);
          break;
        case 'error':
          setReaderError(message.message);
          translation.handleReaderError(message.message);
          break;
        case 'blocks':
          translation.handleBlocksMessage(message);
          break;
        case 'bookBlocks':
        case 'bookBlocksDone':
          translation.handleBookBlocksMessage(message);
          break;
        case 'searchResults': {
          if (message.query !== searchRequestRef.current) {
            break;
          }

          setSearch((current) => ({
            query: message.query,
            results: message.results,
            // The cache search may already have answered for this query.
            translationResults:
              current && current.query === message.query ? current.translationResults : [],
            isSearching: false,
            index: -1,
          }));
          // Mark every hit so matches stay visible while paging past them.
          webviewRef.current?.injectJavaScript(
            jsSetHighlights(
              message.query,
              message.results.map((result) => result.cfi)
            )
          );
          break;
        }
        case 'zoom':
          setZoomLevel(message.level);
          break;
        default:
          break;
      }
    },
    [
      bookId,
      format,
      queueProgress,
      setTotalPages,
      saveTranslationSpan,
      translation.handleBlocksMessage,
      translation.handleBookBlocksMessage,
      translation.handleReaderError,
    ]
  );

  function handleTranslateSelection() {
    if (!selection) {
      return;
    }

    const passage = selection;

    // Pressing a button can drop the selection in the book, so the passage is
    // handed over before the request goes out.
    setSelectionTranslation({ text: passage.text, result: null, error: null, isTranslating: true });

    void translation
      .translateSelection(passage.text, location?.chapter ?? null)
      .then((result) => {
        setSelectionTranslation({ text: passage.text, result, error: null, isTranslating: false });
      })
      .catch((error: unknown) => {
        setSelectionTranslation({
          text: passage.text,
          result: null,
          error: getErrorMessage(error),
          isTranslating: false,
        });
      });
  }

  /** Anchors the selection to a paragraph, then opens the illustration dialog. */
  async function handleIllustrateSelection() {
    if (!selection || isAnchoring) {
      return;
    }

    const passage = selection;

    setIsAnchoring(true);

    try {
      const anchor = await translation.resolveBlock(passage.text);

      if (!anchor) {
        Alert.alert('Ilustrasi', 'Paragraf ini tidak bisa ditempatkan. Coba pilih bagian lain.');
        return;
      }

      setIllustrationTarget({ quote: passage.text, anchor });
      setIsIllustrationOpen(true);
      handleDismissSelection();
    } finally {
      setIsAnchoring(false);
    }
  }

  /** Writes the picture to disk and its row to the database, then shows it. */
  async function handleSaveIllustration(input: IllustrationSaveInput) {
    if (!book) {
      throw new Error('Buku belum siap.');
    }

    const fileUri = await saveIllustrationFile(book.id, input.dataUrl);

    try {
      await insertIllustration({
        id: createId('ill'),
        bookId: book.id,
        href: input.anchor.href,
        blockIndex: input.anchor.index,
        sourceHash: input.anchor.hash,
        quote: input.quote,
        prompt: input.prompt,
        model: input.model,
        size: input.size,
        style: input.style,
        fileUri,
        createdAt: Date.now(),
      });
    } catch (error) {
      try {
        deleteStoredIllustration(fileUri);
      } catch (cleanupError) {
        console.warn('Gagal membersihkan ilustrasi setengah jadi.', cleanupError);
      }

      throw error;
    }

    if (!book.showIllustrations) {
      await setShowIllustrations(book.id, true);
    }

    await pushIllustrations(webviewRef, book.id, input.anchor.href, true);
  }

  /** A deleted picture disappears from the page right away. */
  function handleIllustrationDeleted(illustration: Illustration) {
    if (!book || illustration.href !== location?.href) {
      return;
    }

    void pushIllustrations(webviewRef, book.id, illustration.href, book.showIllustrations);
  }

  async function handleAddNote(content: string, quote?: ReaderSelection) {
    const position = quote?.cfi ?? location?.cfi;

    if (!book || !position) {
      throw new Error('Posisi baca belum siap. Coba lagi setelah halaman tampil.');
    }

    await insertNote({
      id: createId('note'),
      bookId: book.id,
      pageOrPosition: position,
      positionLabel: describeLocation(location),
      content,
      quote: quote?.text ?? null,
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

  function handleSaveSelection() {
    if (!selection) {
      return;
    }

    // The dialog opening takes focus and drops the selection in the book, so
    // the passage is handed over before that happens.
    setNoteQuote(selection);
    setSelection(null);
    setIsNotesOpen(true);
  }

  function handleDismissSelection() {
    setSelection(null);
    setSelectionTranslation(null);
    webviewRef.current?.injectJavaScript(jsClearSelection());
  }

  function handleNotesOpenChange(nextOpen: boolean) {
    setIsNotesOpen(nextOpen);
    if (!nextOpen) {
      setNoteQuote(null);
    }
  }

  /**
   * Searches the book's own text (the runtime walks every section) and, in
   * parallel, the cached translations — after translating, what the reader
   * sees is the translation, so a word from the page must be findable.
   */
  function runSearch(query: string) {
    searchRequestRef.current = query;
    setSearch({ query, results: [], translationResults: [], isSearching: true, index: -1 });
    webviewRef.current?.injectJavaScript(jsSearch(query));

    if (!bookId) {
      return;
    }

    void searchTranslationRows(bookId, translation.targetLang, query)
      .then((rows) => {
        if (searchRequestRef.current !== query) {
          return;
        }

        const translationResults: ReaderSearchResult[] = rows.map((row) => ({
          cfi: `block:${row.href}#${row.blockIndex}`,
          excerpt: excerptAround(plainText(row.translatedText), query),
          chapter: chapterLabelFor(row.href),
          href: row.href,
          blockIndex: row.blockIndex,
        }));

        setSearch((current) =>
          current && current.query === query ? { ...current, translationResults } : current
        );
      })
      .catch((error: unknown) => console.warn('Gagal mencari di terjemahan.', error));
  }

  /** The outline label of a section, or something readable for a bare href. */
  function chapterLabelFor(href: string): string {
    const base = href.split('#')[0];
    const entry = toc.find((item) => item.href.split('#')[0] === base);

    if (entry) {
      return entry.label;
    }

    return href.startsWith('page:') ? `Halaman ${href.slice(5)}` : href;
  }

  function goToSearchResult(index: number) {
    if (!search || search.results.length === 0) {
      return;
    }

    const total = search.results.length;
    const wrapped = ((index % total) + total) % total;
    const result = search.results[wrapped];

    setSearch({ ...search, index: wrapped });
    webviewRef.current?.injectJavaScript(jsDisplay(result.cfi));
  }

  function stepSearchResult(direction: 1 | -1) {
    if (!search || search.results.length === 0) {
      return;
    }

    const total = search.results.length;
    // Nothing picked yet: stepping forward starts at the first hit and
    // stepping back at the last, as if the reader stood just before the list.
    const base = search.index < 0 ? (direction > 0 ? -1 : 0) : search.index;

    goToSearchResult(base + direction + total);
  }

  function clearSearch() {
    searchRequestRef.current = null;
    setSearch(null);
    webviewRef.current?.injectJavaScript(jsSetHighlights('', []));
  }

  function handlePickSearchResult(result: ReaderSearchResult, index: number) {
    setIsSearchOpen(false);
    setSearch((current) => (current ? { ...current, index } : current));
    webviewRef.current?.injectJavaScript(jsDisplay(result.cfi));
  }

  /** A hit found in the translation: jump to its block instead of a CFI. */
  function handlePickTranslationResult(result: ReaderSearchResult) {
    setIsSearchOpen(false);

    if (result.href == null || result.blockIndex == null) {
      return;
    }

    webviewRef.current?.injectJavaScript(jsGoToBlock(result.href, result.blockIndex));
  }

  function handlePickTocEntry(entry: ReaderTocEntry) {
    setIsTocOpen(false);
    webviewRef.current?.injectJavaScript(jsDisplay(entry.href));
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
  // The sheet's expanded header: where the reader is and what is saved there.
  const sheetMeta = [statusLabel, notes.length > 0 ? `${notes.length} catatan` : null]
    .filter(Boolean)
    .join(' · ');

  /** The sheet closes first so the dialog it opens is not covered by it. */
  function openFromSheet(open: () => void) {
    setIsActionsOpen(false);
    open();
  }

  // Pictures follow the section on screen and the book's toggle; the runtime
  // compares each row's hash, so an edited paragraph loses its old picture.
  React.useEffect(() => {
    const href = location?.href;

    if (!bookId || !href || !book) {
      return;
    }

    void pushIllustrations(webviewRef, bookId, href, book.showIllustrations).catch(
      (error: unknown) => console.warn('Gagal menampilkan ilustrasi.', error)
    );
  }, [book, bookId, location?.href, webviewRef]);

  const sheetActions: ReaderSheetAction[] = [
    {
      key: 'translate',
      label: 'Terjemahan',
      icon: Languages,
      hint: translation.preparing
        ? translation.preparing.total > 0
          ? `Menyiapkan buku · ${translation.preparing.done} dari ${translation.preparing.total} bagian`
          : 'Menyiapkan buku...'
        : translation.isTranslating
          ? translation.progress
            ? `Menerjemahkan ${translation.progress.done} dari ${translation.progress.total} paragraf...`
            : 'Sedang menerjemahkan...'
          : translation.mode === 'bilingual'
            ? 'Berdampingan dengan teks asli'
            : translation.mode === 'translated'
              ? 'Teks terjemahan'
              : 'Teks asli',
      badge: translation.isTranslating ? '…' : undefined,
      disabled: !isRendered,
      onPress: () => openFromSheet(() => translation.setPanelOpen(true)),
    },
    {
      key: 'toc',
      label: 'Daftar isi',
      icon: List,
      disabled: !isRendered,
      onPress: () => openFromSheet(() => setIsTocOpen(true)),
    },
    {
      key: 'notes',
      label: 'Catatan',
      icon: StickyNote,
      hint: notes.length > 0 ? `${notes.length} catatan tersimpan` : 'Belum ada catatan',
      disabled: !book,
      onPress: () => openFromSheet(() => setIsNotesOpen(true)),
    },
    {
      key: 'glossary',
      label: 'Glosarium',
      icon: SpellCheck,
      hint: 'Nama karakter & istilah',
      disabled: !book,
      onPress: () => openFromSheet(() => setIsGlossaryOpen(true)),
    },
    {
      key: 'illustrations',
      label: 'Ilustrasi',
      icon: ImageIcon,
      hint: 'Gambar yang tersimpan',
      disabled: !book,
      onPress: () => openFromSheet(() => setIsGalleryOpen(true)),
    },
    {
      key: 'illustrations-visible',
      label: book?.showIllustrations ? 'Sembunyikan ilustrasi' : 'Tampilkan ilustrasi',
      icon: book?.showIllustrations ? EyeOff : Eye,
      disabled: !book,
      onPress: () =>
        openFromSheet(() => {
          if (book) {
            void setShowIllustrations(book.id, !book.showIllustrations);
          }
        }),
    },
    {
      key: 'theme',
      label: theme === 'dark' ? 'Mode terang' : 'Mode gelap',
      icon: theme === 'dark' ? SunIcon : MoonStarIcon,
      onPress: () => openFromSheet(() => Uniwind.setTheme(theme === 'dark' ? 'light' : 'dark')),
    },
  ];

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
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel="Cari di buku"
          disabled={!isRendered}
          onPress={() => setIsSearchOpen(true)}>
          <Icon as={Search} className="size-5" />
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
          {search ? (
            <SearchResultBar
              query={search.query}
              index={search.index}
              total={search.results.length}
              isSearching={search.isSearching}
              onPrev={() => stepSearchResult(-1)}
              onNext={() => stepSearchResult(1)}
              onClear={clearSearch}
            />
          ) : null}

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

            {/* Only a paged PDF ever zooms; the other engines leave the level at 1. */}
            {zoomLevel > 1.01 ? (
              <Pressable
                onPress={() => webviewRef.current?.injectJavaScript(jsSetZoom(1))}
                className="border-border bg-background/90 absolute top-2 right-2 rounded-full border px-2.5 py-1 active:opacity-70"
                accessibilityRole="button"
                accessibilityLabel="Kembalikan zoom ke pas layar">
                <Text className="text-xs font-medium tabular-nums">
                  {Math.round(zoomLevel * 100)}%
                </Text>
              </Pressable>
            ) : null}

            {selection || selectionTranslation ? (
              <SelectionBar
                text={selection?.text ?? selectionTranslation?.text ?? ''}
                onSave={selection ? handleSaveSelection : undefined}
                onDismiss={handleDismissSelection}
                onTranslate={selection ? handleTranslateSelection : undefined}
                isTranslating={selectionTranslation?.isTranslating ?? false}
                onIllustrate={selection ? handleIllustrateSelection : undefined}
                isIllustrating={isAnchoring}
                translation={selectionTranslation?.result}
                translationError={selectionTranslation?.error}
              />
            ) : null}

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

            {!errorMessage ? (
              <ReaderFab
                icon={Menu}
                label="Menu baca"
                accent={palette.fg}
                iconColor={palette.bg}
                dot={translation.isTranslating || notes.length > 0}
                disabled={!isRendered}
                onPress={() => setIsActionsOpen(true)}
              />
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
        <>
          <NotesDialog
            open={isNotesOpen}
            onOpenChange={handleNotesOpenChange}
            notes={notes}
            currentLabel={describeLocation(location)}
            quote={noteQuote}
            onAdd={handleAddNote}
            onDelete={handleDeleteNote}
            onJump={handleJumpToNote}
          />
          <GlossaryDialog
            open={isGlossaryOpen}
            onOpenChange={setIsGlossaryOpen}
            bookId={book.id}
            targetLang={translation.targetLang}
          />
          <IllustrationDialog
            open={isIllustrationOpen}
            onOpenChange={setIsIllustrationOpen}
            bookId={book.id}
            bookTitle={book.title}
            chapter={location?.chapter ?? null}
            target={illustrationTarget}
            onSave={handleSaveIllustration}
          />
          <IllustrationGalleryDialog
            open={isGalleryOpen}
            onOpenChange={setIsGalleryOpen}
            bookId={book.id}
            bookTitle={book.title}
            onDeleted={handleIllustrationDeleted}
          />
          <TocDialog
            open={isTocOpen}
            onOpenChange={setIsTocOpen}
            toc={toc}
            activeIndex={findActiveTocIndex(toc, location)}
            onPick={handlePickTocEntry}
          />
          <SearchDialog
            open={isSearchOpen}
            onOpenChange={setIsSearchOpen}
            committedQuery={search?.query ?? null}
            isSearching={search?.isSearching ?? false}
            results={search?.results ?? []}
            translationResults={search?.translationResults ?? []}
            onSearch={runSearch}
            onPick={handlePickSearchResult}
            onPickTranslation={handlePickTranslationResult}
          />
          <TranslateDialog
            open={translation.isPanelOpen}
            onOpenChange={translation.setPanelOpen}
            format={format}
            location={location}
            translation={translation}
            onTranslate={(options) => void translation.translate(options)}
            onTranslateBook={() => void translation.translateBook()}
            onRetryFailed={() => void translation.retryFailed()}
            onCancel={translation.cancel}
            onModeChange={translation.changeMode}
            onTargetLangChange={translation.changeTargetLang}
            onPageSpanChange={translation.changePageSpan}
          />
        </>
      ) : null}

      <ReaderActionSheet
        open={isActionsOpen}
        onClose={closeActions}
        actions={sheetActions}
        bottomInset={insets.bottom}
        title={book?.title}
        meta={sheetMeta || null}
      />
    </View>
  );
}
