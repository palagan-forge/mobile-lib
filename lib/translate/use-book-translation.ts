import { loadActiveProvider, readTargetLanguage } from '@/lib/ai/provider';
import { readSetting, SETTING_KEYS, writeSetting } from '@/lib/db/settings';
import { listTerms, listTranslationsForHref, upsertTerms, upsertTranslations } from '@/lib/db/translations';
import { useLibrary } from '@/lib/library/library-provider';
import type { Book, Translation, TranslationMode, TranslationTerm } from '@/lib/library/types';
import { jsExtractBlocks, jsSetTranslation } from '@/lib/reader/bridge';
import type {
  BookFormat,
  ReaderBlock,
  ReaderLocation,
  ReaderPageRange,
  ReaderTranslationRow,
} from '@/lib/reader/types';
import type { BlockRef } from '@/lib/translate/batch';
import { countMissing, countTranslated, mergeRows as mergeInto, type RowsByHref } from '@/lib/translate/coverage';
import { runTranslationJob, type TranslationJobProgress } from '@/lib/translate/engine';
import { activateKeepAwake, deactivateKeepAwake } from 'expo-keep-awake';
import * as React from 'react';
import type { RefObject } from 'react';
import type { WebView } from 'react-native-webview';

/** Mirrors the runtime's limit; a PDF request never spans more pages than this. */
export const PDF_RANGE_MAX = 5;
/** How long the runtime may take to answer a block request. */
const BLOCKS_TIMEOUT_MS = 15000;
/** Delay before an auto-translated section is requested, so quick flips cost nothing. */
const AUTO_TRANSLATE_DELAY_MS = 800;
const KEEP_AWAKE_TAG = 'mobile-lib.translate';

type BlockReply = {
  href: string | null;
  blocks: ReaderBlock[];
};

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
};

export type UseBookTranslationResult = BookTranslation & {
  isPanelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  translate: (options?: TranslateOptions) => Promise<void>;
  cancel: () => void;
  changeMode: (mode: TranslationMode) => void;
  changeTargetLang: (code: string) => Promise<void>;
  changePageSpan: (span: number) => void;
  /** Hands a `blocks` message over; true when it was expected. */
  handleBlocksMessage: (reply: BlockReply) => boolean;
  /** Translates a selected passage on the spot (not cached). */
  translateSelection: (text: string) => Promise<string>;
};

function toRow(row: Translation): ReaderTranslationRow {
  return { blockIndex: row.blockIndex, sourceHash: row.sourceHash, translatedText: row.translatedText };
}

/**
 * Everything the reader screen needs to translate what is on screen and to
 * show the result: it talks to the reader runtime (block requests, cached
 * rows pushed back per section), to the translation cache and to the AI
 * provider, and keeps the translation panel's state.
 */
export function useBookTranslation({
  book,
  format,
  location,
  webviewRef,
}: {
  book: Book | null;
  format: BookFormat | null;
  location: ReaderLocation | null;
  webviewRef: RefObject<WebView<{}> | null>;
}): UseBookTranslationResult {
  const { changeTranslationMode } = useLibrary();
  const bookId = book?.id;

  const [mode, setMode] = React.useState<TranslationMode>('original');
  const [targetLang, setTargetLang] = React.useState('id');
  const [href, setHref] = React.useState<string | null>(null);
  const [blocks, setBlocks] = React.useState<ReaderBlock[]>([]);
  const [rowsByHref, setRowsByHrefState] = React.useState<RowsByHref>({});
  const [progress, setProgress] = React.useState<TranslationJobProgress | null>(null);
  const [pageSpan, setPageSpan] = React.useState(3);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [isTranslating, setIsTranslating] = React.useState(false);
  const [isPanelOpen, setIsPanelOpen] = React.useState(false);

  const abortRef = React.useRef<AbortController | null>(null);
  // True from the moment a translate request starts until it has asked the
  // runtime for blocks, so the panel does not ask for the same blocks twice.
  const busyRef = React.useRef(false);
  const waiterRef = React.useRef<{
    resolve: (reply: BlockReply) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const modeRef = React.useRef(mode);
  const langRef = React.useRef(targetLang);
  const hrefRef = React.useRef<string | null>(null);
  const rowsStoreRef = React.useRef<RowsByHref>({});
  const pageSpanRef = React.useRef(pageSpan);
  const autoTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  // Counts every section move so a slow load for a section left behind is dropped.
  const relocationRef = React.useRef(0);
  // Read by callbacks that must not be rebuilt when the job starts or ends.
  const isTranslatingRef = React.useRef(false);

  modeRef.current = mode;
  langRef.current = targetLang;
  hrefRef.current = href;
  pageSpanRef.current = pageSpan;
  isTranslatingRef.current = isTranslating;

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

  React.useEffect(() => {
    void readTargetLanguage().then((code) => setTargetLang(code));
  }, []);

  // A new book starts over with its own reading mode.
  React.useEffect(() => {
    setMode(book?.translationMode ?? 'original');
    setBlocks([]);
    setRowsByHref({});
    setProgress(null);
    setNotice(null);
    setIsTranslating(false);
    abortRef.current?.abort();
  }, [bookId, setRowsByHref]);

  React.useEffect(() => {
    setMode(book?.translationMode ?? 'original');
  }, [book?.translationMode]);

  // Keep the screen on while a job runs: a translation pays for itself per batch.
  React.useEffect(() => {
    if (!isTranslating) {
      return;
    }

    void activateKeepAwake(KEEP_AWAKE_TAG);

    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG);
    };
  }, [isTranslating]);

  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (autoTimerRef.current) {
        clearTimeout(autoTimerRef.current);
      }
    };
  }, []);

  const pushRows = React.useCallback(
    (targetHref: string, nextMode: TranslationMode) => {
      if (format !== 'epub') {
        return;
      }

      const rows = rowsStoreRef.current[targetHref] ?? [];

      webviewRef.current?.injectJavaScript(jsSetTranslation({ mode: nextMode, href: targetHref, rows: rows.map(toRow) }));
    },
    [format, webviewRef]
  );

  const extractBlocks = React.useCallback(
    (range?: ReaderPageRange): Promise<BlockReply> => {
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

        waiterRef.current = { resolve, reject, timer };
        webview.injectJavaScript(jsExtractBlocks(range));
      });
    },
    [webviewRef]
  );

  const handleBlocksMessage = React.useCallback((reply: BlockReply): boolean => {
    const waiter = waiterRef.current;

    if (!waiter) {
      return false;
    }

    clearTimeout(waiter.timer);
    waiterRef.current = null;
    waiter.resolve(reply);

    return true;
  }, []);

  /** Cached translations of the given hrefs for the current language. */
  const loadRows = React.useCallback(
    async (hrefs: string[]): Promise<RowsByHref> => {
      if (!bookId) {
        return {};
      }

      const lang = langRef.current;
      const lists = await Promise.all(hrefs.map((item) => listTranslationsForHref(bookId, lang, item)));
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
    const last = location.totalPages && location.totalPages > 0 ? location.totalPages : from + PDF_RANGE_MAX - 1;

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

  const translate = React.useCallback(
    async (options: TranslateOptions = {}) => {
      const webview = webviewRef.current;

      if (!book || !format || !webview || busyRef.current) {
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
          return;
        }

        const terms = await listTerms(book.id, lang);
        const controller = new AbortController();
        abortRef.current = controller;
        setIsTranslating(true);

        // The default way to read a translation is in place of the original,
        // so the first batch that lands is seen at once.
        if (format === 'epub' && modeRef.current === 'original') {
          changeMode('translated');
        }

        const refs: BlockRef[] = requestBlocks.map((block) => ({
          href: block.href,
          index: block.index,
          text: block.text,
          hash: block.hash,
        }));

        await runTranslationJob({
          bookId: book.id,
          bookTitle: book.title,
          targetLang: lang,
          sourceLang: null,
          blocks: refs,
          cached,
          force,
          provider: active.provider,
          model: active.model,
          terms,
          crossHref: format === 'pdf',
          signal: controller.signal,
          persist: upsertTranslations,
          persistTerms: (nextTerms: TranslationTerm[]) => upsertTerms(book.id, lang, nextTerms),
          onBatch: (rows) => {
            const byHref: RowsByHref = {};

            for (const row of rows) {
              (byHref[row.href] ??= []).push(row);
            }

            mergeRows(byHref, false);

            // The page updates in place as each batch is stored.
            const current = hrefRef.current;

            if (current && byHref[current]) {
              pushRows(current, modeRef.current);
            }
          },
          onProgress: (next) => setProgress({ ...next }),
        });
      } finally {
        busyRef.current = false;
        abortRef.current = null;
        setIsTranslating(false);
      }
    },
    [book, format, currentRange, extractBlocks, loadRows, mergeRows, changeMode, pushRows]
  );

  const translateRef = React.useRef(translate);
  translateRef.current = translate;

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
          return readSetting<boolean>(SETTING_KEYS.autoTranslateChapter).then((auto) => {
            if (auto && ticket === relocationRef.current && !abortRef.current) {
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
  }, []);

  const setPanelOpen = React.useCallback((open: boolean) => {
    setIsPanelOpen(open);

    if (!open) {
      setNotice(null);

      // A job under way keeps its progress: closing the panel must not hide a
      // run that is still going (and still cancellable when it is reopened).
      // A finished job's summary is dropped so the next open starts clean.
      if (!isTranslatingRef.current) {
        setProgress(null);
      }
    }
  }, []);

  const changeTargetLang = React.useCallback(
    async (code: string) => {
      if (code === langRef.current) {
        return;
      }

      // A job under way is writing rows in the old language; stop it first.
      abortRef.current?.abort();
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

  const translateSelection = React.useCallback(async (text: string): Promise<string> => {
    const active = await loadActiveProvider();

    if (!active.ok) {
      throw new Error(active.reason);
    }

    return active.provider.translateText(text, langRef.current, null);
  }, []);

  // Opening the panel refreshes what is on screen so coverage is never stale.
  React.useEffect(() => {
    if (!isPanelOpen || !bookId || busyRef.current) {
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
    progress,
    pageSpan,
    notice,
    isTranslating,
    translatedCount: countTranslated(blocks, rowsByHref),
    isPanelOpen,
    setPanelOpen,
    translate,
    cancel,
    changeMode,
    changeTargetLang,
    changePageSpan: setPageSpan,
    handleBlocksMessage,
    translateSelection,
  };
}
