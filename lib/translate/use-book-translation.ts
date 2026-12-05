import {
  loadActiveProvider,
  readAutoTranslateChapter,
  readTargetLanguage,
} from '@/lib/ai/provider';
import { SETTING_KEYS, writeSetting } from '@/lib/db/settings';
import {
  latestTranslationModel,
  listTerms,
  listTranslationsForBook,
  listTranslationsForHref,
  upsertTerms,
  upsertTranslations,
} from '@/lib/db/translations';
import { useLibrary } from '@/lib/library/library-provider';
import type { Book, Translation, TranslationMode, TranslationTerm } from '@/lib/library/types';
import {
  jsCancelExtract,
  jsExtractBlocks,
  jsExtractBlocksForHref,
  jsExtractBookBlocks,
  jsSetTranslation,
} from '@/lib/reader/bridge';
import type {
  BookFormat,
  ReaderBlock,
  ReaderLocation,
  ReaderMessage,
  ReaderPageRange,
  ReaderTranslationRow,
} from '@/lib/reader/types';
import type { BlockRef } from '@/lib/translate/batch';
import { BATCH_MAX_CHARS } from '@/lib/translate/batch';
import {
  countMissing,
  countTranslated,
  mergeRows as mergeInto,
  type RowsByHref,
} from '@/lib/translate/coverage';
import { runTranslationJob, type TranslationJobProgress } from '@/lib/translate/engine';
import { findBlockForText } from '@/lib/image/anchor';
import { plainText } from '@/lib/translate/markup';
import { translationQueue, type TranslationQueueState } from '@/lib/translate/queue';
import { activateKeepAwake, deactivateKeepAwake } from 'expo-keep-awake';
import * as React from 'react';
import type { RefObject } from 'react';
import type { WebView } from 'react-native-webview';

/** Mirrors the runtime's limit; a PDF request never spans more pages than this. */
export const PDF_RANGE_MAX = 5;
/** How long the runtime may answer a block request before the app gives up. */
const BLOCKS_TIMEOUT_MS = 15000;
/** How long a whole-book extraction may go without delivering a section. */
const PREPARE_TIMEOUT_MS = 45000;
/** Delay before an auto-translated section is requested, so quick flips cost nothing. */
const AUTO_TRANSLATE_DELAY_MS = 800;
const KEEP_AWAKE_TAG = 'mobile-lib.translate';

type BlockReply = {
  href: string | null;
  blocks: ReaderBlock[];
};

/** A book-wide extraction: how many parts of how many have arrived. */
export type BookPreparation = {
  done: number;
  total: number;
};

/** What is left to translate on screen, before a request is made. */
export type TranslationEstimate = {
  /** Blocks of the section with no usable cached translation. */
  missing: number;
  /** Source characters those blocks add up to. */
  chars: number;
  /** Requests that will be needed, at the engine's batch size. */
  requests: number;
};

type BookBlocksMessage = Extract<
  ReaderMessage,
  { type: 'bookBlocks' } | { type: 'bookBlocksDone' }
>;

export type TranslateOptions = {
  /** PDF: the pages to translate; defaults to the range starting at the current page. */
  range?: ReaderPageRange;
  /** Translate again even where a matching translation is cached. */
  force?: boolean;
  /** Run without opening the panel (the automatic translation of a section). */
  silent?: boolean;
};

export type BookTranslation = {
  mode: TranslationMode;
  targetLang: string;
  /** The section or page the reader is on, as the runtime names it. */
  href: string | null;
  /** Blocks of the last request (a section, or a range of pages), for coverage. */
  blocks: ReaderBlock[];
  /** Cached translations of the hrefs in `blocks`, keyed by href. */
  rowsByHref: RowsByHref;
  /** Progress of the job under way, or of the last one until the panel closes. */
  progress: TranslationJobProgress | null;
  /** How many PDF pages one request covers. */
  pageSpan: number;
  /** Why translating is not possible right now, in the reader's words. */
  notice: string | null;
  isTranslating: boolean;
  /** Blocks of `blocks` that have a cached translation still matching them. */
  translatedCount: number;
  /** Sections of the whole-book extraction so far; null when not preparing. */
  preparing: BookPreparation | null;
  /** The app-wide whole-book job when it belongs to this book. */
  bookJob: TranslationQueueState | null;
  /** What is left to translate on screen, for the panel's estimate. */
  estimate: TranslationEstimate | null;
  /** Model the active provider is set to, as saved in settings. */
  activeModel: string | null;
  /** Model that produced the cached rows on screen, when there are any. */
  cachedModel: string | null;
  /** Blocks the last job could not translate, ready to retry as they are. */
  failedBlocks: BlockRef[];
  /** The reader's own instruction for this book, or ''. */
  translationPrompt: string;
  /** Updates the book's own instruction; persisted on its own. */
  setTranslationPrompt: (text: string) => void;
};

export type UseBookTranslationResult = BookTranslation & {
  isPanelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  translate: (options?: TranslateOptions) => Promise<void>;
  /** Prepares every block of the book and starts the app-wide job. */
  translateBook: () => Promise<void>;
  /** Runs a job over just the blocks that failed last time. */
  retryFailed: () => Promise<void>;
  cancel: () => void;
  changeMode: (mode: TranslationMode) => void;
  changeTargetLang: (code: string) => Promise<void>;
  changePageSpan: (span: number) => void;
  /** Hands a `blocks` message over; true when it was expected. */
  handleBlocksMessage: (reply: BlockReply) => boolean;
  /** Hands the parts of a whole-book extraction over. */
  handleBookBlocksMessage: (message: BookBlocksMessage) => void;
  /** A runtime error may be the answer a pending request was waiting for. */
  handleReaderError: (message: string) => void;
  /** Translates a selected passage on the spot (not cached). */
  translateSelection: (text: string, chapter?: string | null) => Promise<string>;
  /** Finds the block a selected passage sits in, for anchoring an illustration. */
  resolveBlock: (text: string) => Promise<BlockRef | null>;
};

function toRow(row: Translation): ReaderTranslationRow {
  return {
    blockIndex: row.blockIndex,
    sourceHash: row.sourceHash,
    translatedText: row.translatedText,
  };
}

function toRef(block: ReaderBlock): BlockRef {
  return { href: block.href, index: block.index, text: block.text, hash: block.hash };
}

/**
 * Everything the reader screen needs to translate what is on screen — or the
 * whole book — and to show the result. Section jobs run here; a whole-book job
 * is handed to the app-wide `translationQueue`, so it keeps going after this
 * screen is unmounted.
 */
export function useBookTranslation({
  book,
  format,
  location,
  spine,
  webviewRef,
}: {
  book: Book | null;
  format: BookFormat | null;
  location: ReaderLocation | null;
  /** EPUB spine hrefs in reading order, used to prefetch the next section. */
  spine: string[];
  webviewRef: RefObject<WebView<{}> | null>;
}): UseBookTranslationResult {
  const { changeTranslationMode, saveTranslationPrompt } = useLibrary();
  const bookId = book?.id;

  const [mode, setMode] = React.useState<TranslationMode>('original');
  const [translationPrompt, setTranslationPromptState] = React.useState('');
  const translationPromptRef = React.useRef('');
  const promptSaveRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [targetLang, setTargetLang] = React.useState('id');
  const [href, setHref] = React.useState<string | null>(null);
  const [blocks, setBlocks] = React.useState<ReaderBlock[]>([]);
  const [rowsByHref, setRowsByHrefState] = React.useState<RowsByHref>({});
  const [progress, setProgress] = React.useState<TranslationJobProgress | null>(null);
  const [pageSpan, setPageSpan] = React.useState(3);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [isTranslating, setIsTranslating] = React.useState(false);
  const [isPanelOpen, setIsPanelOpen] = React.useState(false);
  const [preparing, setPreparing] = React.useState<BookPreparation | null>(null);
  const [queueState, setQueueState] = React.useState<TranslationQueueState>(() =>
    translationQueue.getState()
  );
  const [failedBlocks, setFailedBlocks] = React.useState<BlockRef[]>([]);
  const [activeModel, setActiveModel] = React.useState<string | null>(null);
  const [cachedModel, setCachedModel] = React.useState<string | null>(null);

  const abortRef = React.useRef<AbortController | null>(null);
  const prefetchRef = React.useRef<AbortController | null>(null);
  // True from the moment a translate request starts until it has asked the
  // runtime for blocks, so the panel does not ask for the same blocks twice.
  const busyRef = React.useRef(false);
  const waiterRef = React.useRef<{
    resolve: (reply: BlockReply) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
    /** When set, only a reply for this href answers the request. */
    href: string | null;
  } | null>(null);
  const bookExtractRef = React.useRef<{
    blocks: ReaderBlock[];
    resolve: (blocks: ReaderBlock[]) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  const modeRef = React.useRef(mode);
  const langRef = React.useRef(targetLang);
  const hrefRef = React.useRef<string | null>(null);
  const rowsStoreRef = React.useRef<RowsByHref>({});
  const pageSpanRef = React.useRef(pageSpan);
  const spineRef = React.useRef<string[]>(spine);
  const bookIdRef = React.useRef<string | undefined>(bookId);
  const autoTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  // Counts every section move so a slow load for a section left behind is dropped.
  const relocationRef = React.useRef(0);

  const bookJob = queueState.bookId === bookId ? queueState : null;
  const isBookJobRunning = bookJob?.status === 'running' || preparing != null;
  const isTranslatingNow = isTranslating || isBookJobRunning;

  // What the panel can offer to retry: the whole-book job's leftovers first,
  // then whatever a section job left behind.
  const retryable =
    bookJob && bookJob.status !== 'running' && bookJob.failedBlocks.length > 0
      ? bookJob.failedBlocks
      : failedBlocks;

  /** How much of what is on screen still needs a request. */
  const estimate = React.useMemo<TranslationEstimate | null>(() => {
    if (blocks.length === 0) {
      return null;
    }

    let missing = 0;
    let chars = 0;

    for (const block of blocks) {
      const row = rowsByHref[block.href]?.find(
        (candidate) => candidate.blockIndex === block.index && candidate.sourceHash === block.hash
      );

      if (row) {
        continue;
      }

      missing += 1;
      chars += plainText(block.text).length;
    }

    return { missing, chars, requests: chars > 0 ? Math.ceil(chars / BATCH_MAX_CHARS) : 0 };
  }, [blocks, rowsByHref]);

  modeRef.current = mode;
  langRef.current = targetLang;
  hrefRef.current = href;
  pageSpanRef.current = pageSpan;
  spineRef.current = spine;
  bookIdRef.current = bookId;

  /** The ref is the source of truth; the state only tells React to render. */
  const setRowsByHref = React.useCallback((next: RowsByHref) => {
    rowsStoreRef.current = next;
    setRowsByHrefState({ ...next });
  }, []);

  const mergeRows = React.useCallback(
    (incoming: RowsByHref, replacePerHref: boolean) => {
      setRowsByHref(mergeInto(rowsStoreRef.current, incoming, replacePerHref));
    },
    [setRowsByHref]
  );

  /** Stores rows that arrived for this book and repaints the page if they fit. */
  const applyRows = React.useCallback(
    (rows: Translation[]) => {
      const byHref: RowsByHref = {};

      for (const row of rows) {
        (byHref[row.href] ??= []).push(row);
      }

      mergeRows(byHref, false);

      const current = hrefRef.current;

      if (current && byHref[current]) {
        pushRowsRef.current(current, modeRef.current);
      }
    },
    [mergeRows]
  );

  // The queue notifies outside React; the callback is reached through a ref so
  // the subscription is made once and never rebuilt.
  const applyRowsRef = React.useRef(applyRows);
  applyRowsRef.current = applyRows;

  React.useEffect(() => {
    const unsubscribe = translationQueue.subscribe(setQueueState);
    return unsubscribe;
  }, []);

  React.useEffect(() => {
    return translationQueue.onBatch((rows) => {
      const mine = rows.filter((row) => row.bookId === bookIdRef.current);
      if (mine.length > 0) {
        applyRowsRef.current(mine);
      }
    });
  }, []);

  React.useEffect(() => {
    void readTargetLanguage().then((code) => setTargetLang(code));
  }, []);

  // Opening the panel names the provider's current model and the one that
  // produced what is already cached, so a switch is visible before spending.
  React.useEffect(() => {
    if (!isPanelOpen) {
      return;
    }

    let active = true;

    void loadActiveProvider().then((provider) => {
      if (active) {
        setActiveModel(provider.ok ? provider.model : null);
      }
    });

    return () => {
      active = false;
    };
  }, [isPanelOpen]);

  React.useEffect(() => {
    if (!isPanelOpen || !bookId) {
      return;
    }

    let active = true;

    void latestTranslationModel(bookId, targetLang)
      .then((model) => {
        if (active) {
          setCachedModel(model);
        }
      })
      .catch(() => {
        if (active) {
          setCachedModel(null);
        }
      });

    return () => {
      active = false;
    };
  }, [isPanelOpen, bookId, targetLang, rowsByHref]);

  // A new book starts over with its own reading mode and its own instruction.
  React.useEffect(() => {
    setMode(book?.translationMode ?? 'original');
    setTranslationPromptState(book?.translationPrompt ?? '');
    translationPromptRef.current = book?.translationPrompt ?? '';
    setBlocks([]);
    setRowsByHref({});
    setProgress(null);
    setNotice(null);
    setIsTranslating(false);
    setPreparing(null);
    setFailedBlocks([]);
    abortRef.current?.abort();
    prefetchRef.current?.abort();
  }, [bookId, setRowsByHref]);

  React.useEffect(() => {
    setMode(book?.translationMode ?? 'original');
  }, [book?.translationMode]);

  // Keep the screen on while a job runs: a translation pays for itself per batch.
  React.useEffect(() => {
    if (!isTranslatingNow) {
      return;
    }

    void activateKeepAwake(KEEP_AWAKE_TAG);

    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG);
    };
  }, [isTranslatingNow]);

  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
      prefetchRef.current?.abort();
      if (autoTimerRef.current) {
        clearTimeout(autoTimerRef.current);
      }
      if (promptSaveRef.current) {
        clearTimeout(promptSaveRef.current);
      }
      const pending = bookExtractRef.current;
      if (pending) {
        clearTimeout(pending.timer);
        bookExtractRef.current = null;
      }
    };
  }, []);

  const pushRows = React.useCallback(
    (targetHref: string, nextMode: TranslationMode) => {
      if (format !== 'epub') {
        return;
      }

      const rows = rowsStoreRef.current[targetHref] ?? [];

      webviewRef.current?.injectJavaScript(
        jsSetTranslation({ mode: nextMode, href: targetHref, rows: rows.map(toRow) })
      );
    },
    [format, webviewRef]
  );

  // Same reason as applyRows: the queue callback must not capture a stale push.
  const pushRowsRef = React.useRef(pushRows);
  pushRowsRef.current = pushRows;

  /**
   * One request for blocks, with the href it expects. A prefetch reply for
   * another section must not answer a request for what is on screen.
   */
  const requestBlocks = React.useCallback(
    (inject: string, expectedHref: string | null): Promise<BlockReply> => {
      const webview = webviewRef.current;

      if (!webview) {
        return Promise.reject(new Error('Pembaca belum siap. Coba lagi setelah halaman tampil.'));
      }

      return new Promise((resolve, reject) => {
        if (waiterRef.current) {
          clearTimeout(waiterRef.current.timer);
          waiterRef.current.reject(new Error('Permintaan sebelumnya digantikan.'));
        }

        const timer = setTimeout(() => {
          if (waiterRef.current?.timer === timer) {
            waiterRef.current = null;
            reject(new Error('Pembaca tidak merespons. Pindah halaman lalu coba lagi.'));
          }
        }, BLOCKS_TIMEOUT_MS);

        waiterRef.current = { resolve, reject, timer, href: expectedHref };
        webview.injectJavaScript(inject);
      });
    },
    [webviewRef]
  );

  const extractBlocks = React.useCallback(
    (range?: ReaderPageRange) => requestBlocks(jsExtractBlocks(range), null),
    [requestBlocks]
  );

  const extractBlocksForHref = React.useCallback(
    (target: string) => requestBlocks(jsExtractBlocksForHref(target), target),
    [requestBlocks]
  );

  const handleBlocksMessage = React.useCallback((reply: BlockReply): boolean => {
    const waiter = waiterRef.current;

    if (!waiter) {
      return false;
    }

    if (waiter.href && reply.href !== waiter.href) {
      return false;
    }

    clearTimeout(waiter.timer);
    waiterRef.current = null;
    waiter.resolve(reply);

    return true;
  }, []);

  /** Asks the runtime for every block of the book, one part at a time. */
  const startBookExtraction = React.useCallback((): Promise<ReaderBlock[]> => {
    const webview = webviewRef.current;

    if (!webview) {
      return Promise.reject(new Error('Pembaca belum siap. Coba lagi setelah halaman tampil.'));
    }

    return new Promise((resolve, reject) => {
      const pending = bookExtractRef.current;

      if (pending) {
        clearTimeout(pending.timer);
        pending.reject(new Error('Penyiapan sebelumnya digantikan.'));
      }

      const timer = setTimeout(() => {
        if (bookExtractRef.current?.timer === timer) {
          bookExtractRef.current = null;
          reject(new Error('Penyiapan buku terlalu lama. Coba lagi.'));
        }
      }, PREPARE_TIMEOUT_MS);

      bookExtractRef.current = { blocks: [], resolve, reject, timer };
      webview.injectJavaScript(jsExtractBookBlocks());
    });
  }, [webviewRef]);

  const handleBookBlocksMessage = React.useCallback((message: BookBlocksMessage) => {
    const pending = bookExtractRef.current;

    if (!pending) {
      return;
    }

    if (message.type === 'bookBlocks') {
      pending.blocks.push(...message.blocks);
      setPreparing({ done: message.index, total: message.total });
      return;
    }

    clearTimeout(pending.timer);
    bookExtractRef.current = null;
    setPreparing(null);

    if (message.cancelled) {
      pending.reject(new Error('Penyiapan dibatalkan.'));
      return;
    }

    pending.resolve(pending.blocks);
  }, []);

  /** A runtime failure is the answer a pending extraction may be waiting for. */
  const handleReaderError = React.useCallback((message: string) => {
    const pending = bookExtractRef.current;

    if (!pending) {
      return;
    }

    clearTimeout(pending.timer);
    bookExtractRef.current = null;
    setPreparing(null);
    pending.reject(new Error(message));
  }, []);

  /** Cached translations of the given hrefs for the current language. */
  const loadRows = React.useCallback(
    async (hrefs: string[]): Promise<RowsByHref> => {
      if (!bookId) {
        return {};
      }

      const lang = langRef.current;
      const lists = await Promise.all(
        hrefs.map((item) => listTranslationsForHref(bookId, lang, item))
      );
      const loaded: RowsByHref = {};

      hrefs.forEach((item, index) => {
        loaded[item] = lists[index];
      });

      return loaded;
    },
    [bookId]
  );

  const currentRange = React.useCallback((): ReaderPageRange | undefined => {
    if (format !== 'pdf' || !location || location.page == null) {
      return undefined;
    }

    const from = Math.max(1, location.page);
    const last =
      location.totalPages && location.totalPages > 0
        ? location.totalPages
        : from + PDF_RANGE_MAX - 1;

    return { from, to: Math.min(last, from + Math.min(pageSpanRef.current, PDF_RANGE_MAX) - 1) };
  }, [format, location]);

  const changeMode = React.useCallback(
    (nextMode: TranslationMode) => {
      setMode(nextMode);

      if (bookId) {
        void changeTranslationMode(bookId, nextMode).catch((error: unknown) =>
          console.warn('Gagal menyimpan mode terjemahan.', error)
        );
      }

      const current = hrefRef.current;

      if (current) {
        pushRows(current, nextMode);
      }
    },
    [bookId, changeTranslationMode, pushRows]
  );

  /**
   * Translates the next section of the spine in the background, so arriving at
   * it is instant. Best-effort: any failure is dropped and the section is
   * translated normally when it is opened.
   */
  const prefetchNext = React.useCallback(
    async (fromHref: string | null) => {
      if (format !== 'epub' || !bookId || !fromHref) {
        return;
      }

      if (translationQueue.isRunning() || prefetchRef.current || busyRef.current) {
        return;
      }

      if (bookExtractRef.current) {
        return;
      }

      const sections = spineRef.current;
      const at = sections.indexOf(fromHref);

      if (at < 0 || at + 1 >= sections.length) {
        return;
      }

      if (!(await readAutoTranslateChapter())) {
        return;
      }

      const next = sections[at + 1];
      const controller = new AbortController();
      prefetchRef.current = controller;

      try {
        const reply = await extractBlocksForHref(next);

        if (controller.signal.aborted || reply.blocks.length === 0) {
          return;
        }

        const lang = langRef.current;
        const cached = await listTranslationsForHref(bookId, lang, next);

        if (countMissing(reply.blocks, cached) === 0) {
          return;
        }

        const active = await loadActiveProvider();

        if (!active.ok || controller.signal.aborted) {
          return;
        }

        const terms = await listTerms(bookId, lang);

        await runTranslationJob({
          bookId,
          bookTitle: book?.title ?? '',
          targetLang: lang,
          sourceLang: null,
          blocks: reply.blocks.map(toRef),
          cached,
          force: false,
          provider: active.provider,
          model: active.model,
          terms,
          instruction: translationPromptRef.current,
          crossHref: false,
          signal: controller.signal,
          persist: upsertTranslations,
          persistTerms: (nextTerms: TranslationTerm[]) => upsertTerms(bookId, lang, nextTerms),
          onBatch: (rows) => applyRowsRef.current(rows),
        });
      } catch {
        // Prefetch is an optimisation; the section translates on arrival anyway.
      } finally {
        if (prefetchRef.current === controller) {
          prefetchRef.current = null;
        }
      }
    },
    [book?.title, bookId, extractBlocksForHref, format]
  );

  const prefetchNextRef = React.useRef(prefetchNext);
  prefetchNextRef.current = prefetchNext;

  const translate = React.useCallback(
    async (options: TranslateOptions = {}) => {
      const webview = webviewRef.current;

      if (!book || !format || !webview || busyRef.current) {
        return;
      }

      if (translationQueue.isRunning()) {
        if (!options.silent) {
          setNotice(
            'Terjemahan seluruh buku sedang berjalan. Batalkan dulu untuk menerjemahkan bagian ini.'
          );
        }
        return;
      }

      busyRef.current = true;
      setNotice(null);

      if (!options.silent) {
        setIsPanelOpen(true);
      }

      try {
        const active = await loadActiveProvider();

        if (!active.ok) {
          setNotice(active.reason);
          return;
        }

        const lang = langRef.current;
        const range = options.range ?? currentRange();

        let reply: BlockReply;

        try {
          reply = await extractBlocks(range);
        } catch (error) {
          setNotice(error instanceof Error ? error.message : String(error));
          return;
        }

        if (!reply.href || reply.blocks.length === 0) {
          setNotice(
            format === 'pdf'
              ? 'Tidak ada teks yang bisa dibaca dari halaman ini. Mungkin PDF ini hasil scan.'
              : 'Tidak ada teks yang bisa diterjemahkan di bagian ini.'
          );
          return;
        }

        const requestBlocks = reply.blocks;
        const hrefs = Array.from(new Set(requestBlocks.map((block) => block.href)));
        const cachedByHref = await loadRows(hrefs);
        const cached = Object.values(cachedByHref).flat();
        const force = options.force ?? false;
        const missing = countMissing(requestBlocks, cached);

        setBlocks(requestBlocks);
        mergeRows(cachedByHref, false);

        // Nothing to ask for: the cache already covers every block on screen.
        if (!force && missing === 0) {
          void prefetchNextRef.current(reply.href);
          return;
        }

        const terms = await listTerms(book.id, lang);
        const controller = new AbortController();
        abortRef.current = controller;
        setIsTranslating(true);
        setFailedBlocks([]);

        // The default way to read a translation is in place of the original,
        // so the first batch that lands is seen at once.
        if (format === 'epub' && modeRef.current === 'original') {
          changeMode('translated');
        }

        const result = await runTranslationJob({
          bookId: book.id,
          bookTitle: book.title,
          targetLang: lang,
          sourceLang: null,
          blocks: requestBlocks.map(toRef),
          cached,
          force,
          provider: active.provider,
          model: active.model,
          terms,
          instruction: translationPromptRef.current,
          crossHref: format === 'pdf',
          signal: controller.signal,
          persist: upsertTranslations,
          persistTerms: (nextTerms: TranslationTerm[]) => upsertTerms(book.id, lang, nextTerms),
          onBatch: (rows) => applyRowsRef.current(rows),
          onProgress: (next) => setProgress({ ...next }),
        });

        setFailedBlocks(result.failedBlocks);

        if (!controller.signal.aborted) {
          void prefetchNextRef.current(reply.href);
        }
      } finally {
        busyRef.current = false;
        abortRef.current = null;
        setIsTranslating(false);
      }
    },
    [book, format, currentRange, extractBlocks, loadRows, mergeRows, changeMode]
  );

  const translateRef = React.useRef(translate);
  translateRef.current = translate;

  /**
   * Whole-book translation: the runtime walks the book and hands every block
   * over, then the app-wide queue translates them. Once prepared, the job no
   * longer needs this WebView — closing the reader does not stop it.
   */
  const translateBook = React.useCallback(async () => {
    if (!book || !format || !webviewRef.current || busyRef.current) {
      return;
    }

    busyRef.current = true;
    setNotice(null);
    setProgress(null);
    setFailedBlocks([]);
    setIsPanelOpen(true);
    prefetchRef.current?.abort();

    try {
      const active = await loadActiveProvider();

      if (!active.ok) {
        setNotice(active.reason);
        return;
      }

      const lang = langRef.current;

      if (translationQueue.isRunning()) {
        translationQueue.cancel();
      }

      setPreparing({ done: 0, total: 0 });

      let allBlocks: ReaderBlock[];

      try {
        allBlocks = await startBookExtraction();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        // A cancel is not a failure worth showing as a notice.
        if (!/dibatalkan/i.test(message)) {
          setNotice(message);
        }
        return;
      }

      if (allBlocks.length === 0) {
        setNotice('Tidak ada teks yang bisa diterjemahkan di buku ini.');
        return;
      }

      const cached = await listTranslationsForBook(book.id, lang);
      const terms = await listTerms(book.id, lang);

      if (format === 'epub' && modeRef.current === 'original') {
        changeMode('translated');
      }

      void translationQueue.start({
        bookId: book.id,
        bookTitle: book.title,
        targetLang: lang,
        blocks: allBlocks.map(toRef),
        cached,
        terms,
        instruction: translationPromptRef.current,
        provider: active.provider,
        model: active.model,
        crossHref: format === 'pdf',
        persist: upsertTranslations,
        persistTerms: (nextTerms: TranslationTerm[]) => upsertTerms(book.id, lang, nextTerms),
      });
    } finally {
      setPreparing(null);
      busyRef.current = false;
    }
  }, [book, changeMode, format, startBookExtraction, webviewRef]);

  /**
   * Retries only the blocks that failed last time. The rows the job already
   * wrote stay cached, so this costs one request per leftover batch, not a
   * second pass over the whole section.
   */
  const retryFailed = React.useCallback(async () => {
    if (!book || !format || retryable.length === 0 || busyRef.current) {
      return;
    }

    busyRef.current = true;
    setNotice(null);
    setIsPanelOpen(true);

    try {
      const active = await loadActiveProvider();

      if (!active.ok) {
        setNotice(active.reason);
        return;
      }

      const lang = langRef.current;
      const terms = await listTerms(book.id, lang);
      const controller = new AbortController();
      abortRef.current = controller;

      // A settled whole-book summary would keep offering its old leftovers
      // once this run succeeds; the section path reports from here instead.
      if (queueState.bookId === book.id && queueState.status !== 'running') {
        translationQueue.reset();
      }

      setFailedBlocks([]);
      setIsTranslating(true);

      const result = await runTranslationJob({
        bookId: book.id,
        bookTitle: book.title,
        targetLang: lang,
        sourceLang: null,
        blocks: retryable,
        cached: [],
        force: false,
        provider: active.provider,
        model: active.model,
        terms,
        instruction: translationPromptRef.current,
        crossHref: format === 'pdf',
        signal: controller.signal,
        persist: upsertTranslations,
        persistTerms: (nextTerms: TranslationTerm[]) => upsertTerms(book.id, lang, nextTerms),
        onBatch: (rows) => applyRowsRef.current(rows),
        onProgress: (next) => setProgress({ ...next }),
      });

      setFailedBlocks(result.failedBlocks);
    } finally {
      busyRef.current = false;
      abortRef.current = null;
      setIsTranslating(false);
    }
  }, [book, format, queueState, retryable]);

  // Every move loads the section's cached rows and shows them in the book.
  React.useEffect(() => {
    relocationRef.current += 1;
    const ticket = relocationRef.current;
    const nextHref = location?.href ?? null;

    setHref(nextHref);

    if (autoTimerRef.current) {
      clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }

    if (!bookId || !nextHref) {
      return;
    }

    void loadRows([nextHref])
      .then((loaded) => {
        if (ticket !== relocationRef.current) {
          return;
        }

        mergeRows(loaded, true);
        pushRows(nextHref, modeRef.current);

        if (format === 'epub' && modeRef.current !== 'original') {
          return readAutoTranslateChapter().then((auto) => {
            if (
              auto &&
              ticket === relocationRef.current &&
              !abortRef.current &&
              !translationQueue.isRunning()
            ) {
              autoTimerRef.current = setTimeout(() => {
                void translateRef.current({ silent: true });
              }, AUTO_TRANSLATE_DELAY_MS);
            }
          });
        }

        return undefined;
      })
      .catch((error: unknown) => console.warn('Gagal memuat terjemahan.', error));
  }, [bookId, location?.href, format, loadRows, mergeRows, pushRows]);

  const cancel = React.useCallback(() => {
    abortRef.current?.abort();
    prefetchRef.current?.abort();
    translationQueue.cancel();

    if (bookExtractRef.current) {
      webviewRef.current?.injectJavaScript(jsCancelExtract());
    }
  }, [webviewRef]);

  /**
   * Keeps the instruction in hand for the next request (so starting a job right
   * after typing uses it) and stores it shortly after typing stops.
   */
  const setTranslationPrompt = React.useCallback(
    (text: string) => {
      setTranslationPromptState(text);
      translationPromptRef.current = text;

      if (!bookId) {
        return;
      }

      if (promptSaveRef.current) {
        clearTimeout(promptSaveRef.current);
      }

      promptSaveRef.current = setTimeout(() => {
        void saveTranslationPrompt(bookId, text).catch((error: unknown) =>
          console.warn('Gagal menyimpan arahan terjemahan.', error)
        );
      }, 600);
    },
    [bookId, saveTranslationPrompt]
  );

  const setPanelOpen = React.useCallback(
    (open: boolean) => {
      setIsPanelOpen(open);

      if (!open) {
        setNotice(null);

        // A job under way keeps its progress: closing the panel must not hide
        // a run that is still going (and still cancellable when reopened).
        const stillRunning = isTranslating || isBookJobRunning;

        if (!stillRunning) {
          setProgress(null);

          // A settled whole-book summary should not reappear on the next open.
          if (queueState.bookId === bookId && queueState.status !== 'running') {
            translationQueue.reset();
          }
        }
      }
    },
    [bookId, isBookJobRunning, isTranslating, queueState]
  );

  const changeTargetLang = React.useCallback(
    async (code: string) => {
      if (code === langRef.current) {
        return;
      }

      // A job under way is writing rows in the old language; stop it first.
      abortRef.current?.abort();
      translationQueue.cancel();
      setTargetLang(code);
      await writeSetting(SETTING_KEYS.targetLanguage, code);

      const current = hrefRef.current;

      if (!current) {
        return;
      }

      // Everything cached is per language, so the page starts over.
      const loaded = await loadRows([current]);

      setRowsByHref(loaded);
      pushRows(current, modeRef.current);
    },
    [loadRows, pushRows, setRowsByHref]
  );

  /**
   * Translates a selected passage on the spot (not cached). The book's
   * glossary and the chapter go with it, so a name reads the same way it does
   * in the page translation beside it.
   */
  const translateSelection = React.useCallback(
    async (text: string, chapter?: string | null): Promise<string> => {
      const active = await loadActiveProvider();

      if (!active.ok) {
        throw new Error(active.reason);
      }

      const lang = langRef.current;
      const bookId = bookIdRef.current;
      const terms = bookId ? await listTerms(bookId, lang) : [];
      const context = [
        book?.title ? `"${book.title}"` : null,
        chapter ? `chapter "${chapter}"` : null,
      ]
        .filter(Boolean)
        .join(', ');

      return active.provider.translateText(text, lang, null, {
        terms,
        context: context || null,
        instruction: translationPromptRef.current,
      });
    },
    [book?.title]
  );

  /** The paragraph a selection belongs to, so a picture can be anchored to it. */
  const resolveBlock = React.useCallback(
    async (text: string): Promise<BlockRef | null> => {
      try {
        const reply = await extractBlocks(currentRange());

        return findBlockForText(reply.blocks.map(toRef), text);
      } catch {
        return null;
      }
    },
    [currentRange, extractBlocks]
  );

  // Opening the panel refreshes what is on screen so coverage is never stale.
  React.useEffect(() => {
    if (!isPanelOpen || !bookId || busyRef.current || bookExtractRef.current) {
      return;
    }

    const range = currentRange();

    const extracted = extractBlocks(range)
      .then((reply) => {
        if (reply.blocks.length > 0) {
          setBlocks(reply.blocks);
        }

        return Array.from(new Set(reply.blocks.map((block) => block.href)));
      })
      .catch(() => (hrefRef.current ? [hrefRef.current] : []));

    void extracted
      .then((hrefs) => (hrefs.length > 0 ? loadRows(hrefs) : {}))
      .then((loaded) => mergeRows(loaded, true))
      .catch((error: unknown) => console.warn('Gagal memuat terjemahan.', error));
  }, [isPanelOpen, bookId, currentRange, extractBlocks, loadRows, mergeRows]);

  return {
    mode,
    targetLang,
    href,
    blocks,
    rowsByHref,
    progress: isBookJobRunning ? (bookJob?.progress ?? null) : progress,
    pageSpan,
    notice,
    isTranslating: isTranslatingNow,
    translatedCount: countTranslated(blocks, rowsByHref),
    preparing,
    bookJob,
    estimate,
    activeModel,
    cachedModel,
    failedBlocks: retryable,
    translationPrompt,
    isPanelOpen,
    setPanelOpen,
    translate,
    translateBook,
    retryFailed,
    setTranslationPrompt,
    cancel,
    changeMode,
    changeTargetLang,
    changePageSpan: setPageSpan,
    handleBlocksMessage,
    handleBookBlocksMessage,
    handleReaderError,
    translateSelection,
    resolveBlock,
  };
}
