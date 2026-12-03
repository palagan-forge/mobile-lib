import { jsBeginLoad, jsOpen, jsPushChunk } from '@/lib/reader/bridge';
import type { BookFormat } from '@/lib/reader/types';
import type { ReadingMode } from '@/lib/library/types';

type WebViewBridge = {
  injectJavaScript: (script: string) => void;
};

/**
 * Base64 characters per injected chunk (~256 KB of string, ~192 KB of book).
 * `injectJavaScript` marshals the whole string across the bridge in one go, so
 * a multi-megabyte book sent as a single call stalls the UI thread and can be
 * dropped on Android.
 */
const CHUNK_SIZE = 256 * 1024;

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export type FeedOptions = {
  format: BookFormat;
  startCfi?: string | null;
  mode: ReadingMode;
  /** Ask the engine for title/author/cover only, without mounting the reader. */
  metadataOnly?: boolean;
  onProgress?: (fraction: number) => void;
  isCancelled?: () => boolean;
};

export async function feedBook(
  webview: WebViewBridge,
  base64: string,
  options: FeedOptions
): Promise<boolean> {
  const { format, startCfi, mode, metadataOnly, onProgress, isCancelled } = options;
  const totalChunks = Math.max(1, Math.ceil(base64.length / CHUNK_SIZE));

  webview.injectJavaScript(jsBeginLoad());

  for (let index = 0; index < totalChunks; index += 1) {
    if (isCancelled?.()) {
      return false;
    }

    const chunk = base64.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE);
    webview.injectJavaScript(jsPushChunk(chunk));
    onProgress?.((index + 1) / totalChunks);
    await yieldToUi();
  }

  if (isCancelled?.()) {
    return false;
  }

  webview.injectJavaScript(jsOpen({ format, startCfi, mode, metadataOnly }));
  return true;
}
