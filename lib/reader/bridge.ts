import type {
  BookFormat,
  ReaderMessage,
  ReaderPageRange,
  ReaderPalette,
  ReaderTranslationRow,
} from '@/lib/reader/types';
import type { ReadingMode, TranslationMode } from '@/lib/library/types';

type VendorModule = typeof import('@/lib/reader/generated/vendor');

let vendorModule: VendorModule | null = null;

/**
 * The vendor strings are ~2 MB. Requiring the module lazily keeps that weight
 * out of app startup; Expo Router eagerly imports every route module, so a
 * static import here would be parsed on launch even if no book is opened.
 */
function vendor(): VendorModule {
  if (!vendorModule) {
    vendorModule = require('@/lib/reader/generated/vendor') as VendorModule;
  }

  return vendorModule;
}

/** The reader document is loaded with no base URL on purpose (see buildReaderHtml). */
export const READER_BASE_URL = '';

function literal(value: unknown): string {
  return JSON.stringify(value ?? null).replace(/</g, '\\u003c');
}

/** injectJavaScript needs a trailing `true;` or iOS warns about the return value. */
function statement(code: string): string {
  return `${code}; true;`;
}

export function jsBeginLoad(): string {
  return statement('window.Reader.beginLoad()');
}

export function jsPushChunk(chunk: string): string {
  return statement(`window.Reader.pushChunk(${literal(chunk)})`);
}

export function jsOpen(options: {
  format: BookFormat;
  startCfi?: string | null;
  mode: ReadingMode;
  metadataOnly?: boolean;
}): string {
  return statement(`window.Reader.open(${literal(options)})`);
}

export function jsDisplay(target: string): string {
  return statement(`window.Reader.display(${literal(target)})`);
}

/** Re-themes the running reader without reloading the book document. */
export function jsApplySettings(palette: ReaderPalette): string {
  return statement(`window.Reader.applySettings(${literal(runtimeSettings(palette))})`);
}

export function jsNext(): string {
  return statement('window.Reader.next()');
}

export function jsPrev(): string {
  return statement('window.Reader.prev()');
}

/** Searches the whole book; the runtime answers with a `searchResults` message. */
export function jsSearch(query: string): string {
  return statement(`window.Reader.search(${literal(query)})`);
}

/**
 * Jumps to one block by its cache address (EPUB outlines the paragraph, a PDF
 * lands on its page). Used for hits found in the cached translation.
 */
export function jsGoToBlock(href: string, index: number): string {
  return statement(`window.Reader.goToBlock(${literal(href)}, ${Math.max(0, Math.round(index))})`);
}

/**
 * Shows or hides the pictures saved for one section. The rows carry data URIs:
 * the book runs on its own origin, so it cannot read a `file://` image.
 */
export function jsSetIllustrations(payload: {
  href: string;
  enabled: boolean;
  rows: readonly { blockIndex: number; sourceHash: string; dataUrl: string }[];
}): string {
  return statement(`window.Reader.setIllustrations(${literal(payload)})`);
}

/**
 * Marks every match of `query` on whatever page is shown. EPUB needs the
 * result CFIs to annotate; PDF only uses the query and boxes the words itself.
 * An empty query clears the marks.
 */
export function jsSetHighlights(query: string, cfis: readonly string[]): string {
  return statement(`window.Reader.setHighlights(${literal(query)}, ${literal(cfis)})`);
}

/**
 * Tints the quote of every saved note on the page (EPUB; the PDF engine has no
 * selection and ignores it). Pass the full list each time; it replaces the marks.
 */
export function jsSetNoteMarks(cfis: readonly string[]): string {
  return statement(`window.Reader.setNoteMarks(${literal(cfis)})`);
}

/** Drops the text selection in the reader, which also hides the selection bar. */
export function jsClearSelection(): string {
  return statement('window.Reader.clearSelection()');
}

/** PDF in paged mode only; 1 is fit-to-page. Ignored by the EPUB engine. */
export function jsSetZoom(level: number): string {
  return statement(`window.Reader.setZoom(${Number(level) || 1})`);
}

/**
 * Asks for the translatable blocks of what is on screen — an EPUB section, or
 * a PDF page (a range of up to five pages with `{ from, to }`). The runtime
 * answers with a `blocks` message.
 */
export function jsExtractBlocks(range?: ReaderPageRange): string {
  return statement(`window.Reader.extractBlocks(${literal(range ?? null)})`);
}

/** Blocks of a section that is not on screen, to translate ahead of reading. */
export function jsExtractBlocksForHref(href: string): string {
  return statement(`window.Reader.extractBlocksForHref(${literal(href)})`);
}

/** Walks the whole book; parts arrive as `bookBlocks`, then `bookBlocksDone`. */
export function jsExtractBookBlocks(): string {
  return statement('window.Reader.extractBookBlocks()');
}

/** Stops a whole-book extraction that is under way. */
export function jsCancelExtract(): string {
  return statement('window.Reader.cancelExtract()');
}

/**
 * Shows cached translations in the EPUB on screen: `mode` is how they read
 * (in place, appended under the original, or not at all) and `rows` are the
 * translations of `href`. Sent again per section as the reader moves on.
 */
export function jsSetTranslation(payload: {
  mode: TranslationMode;
  href: string;
  rows: readonly ReaderTranslationRow[];
}): string {
  return statement(`window.Reader.setTranslation(${literal(payload)})`);
}

/** Only the reader document and its own about:/data: frames may load. */
export function isReaderUrl(url: string): boolean {
  return url === 'about:blank' || url.startsWith('about:') || url.startsWith('data:');
}

export function parseMessage(data: string): ReaderMessage | null {
  try {
    const parsed = JSON.parse(data);

    return parsed && typeof parsed.type === 'string' ? (parsed as ReaderMessage) : null;
  } catch {
    return null;
  }
}

function runtimeSettings(palette: ReaderPalette) {
  return {
    fontSize: 18,
    lineHeight: 1.6,
    fontFamily: '',
    justify: true,
    margin: 20,
    fg: palette.fg,
    bg: palette.bg,
    accent: palette.accent,
    dark: palette.dark,
    tone: palette.tone,
    // Page turns are instant; the reader chrome reports progress instead.
    flipMs: 0,
  };
}

function inlineScript(source: string): string {
  return `<script>${source.replace(/<\/script/gi, '<\\/script')}</script>`;
}

/**
 * Self-contained reader document. Only the engine needed for this format is
 * inlined so an EPUB open does not pay for pdf.js (and vice versa).
 *
 * The document is loaded with no base URL on purpose: on iOS a real base URL
 * turns `source={{ html }}` into `loadHTMLString:baseURL:`, and WebKit refuses
 * to load epub.js's section iframes in that document. All book assets are
 * inlined as data URLs, so no origin is needed.
 */
export function buildReaderHtml(format: BookFormat, palette: ReaderPalette): string {
  const {
    EPUBJS_SOURCE,
    JSZIP_SOURCE,
    PDFJS_SOURCE,
    PDFJS_WORKER_SOURCE,
    READER_HTML,
    READER_RUNTIME,
  } = vendor();

  const engine =
    format === 'pdf'
      ? [inlineScript(PDFJS_SOURCE), inlineScript(PDFJS_WORKER_SOURCE)]
      : [inlineScript(JSZIP_SOURCE), inlineScript(EPUBJS_SOURCE)];

  return [
    READER_HTML,
    ...engine,
    inlineScript(READER_RUNTIME),
    inlineScript(`window.Reader.applySettings(${literal(runtimeSettings(palette))});`),
  ].join('\n');
}
