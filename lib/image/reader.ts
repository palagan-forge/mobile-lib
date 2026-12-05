import { listIllustrationsForHref } from '@/lib/db/illustrations';
import { jsSetIllustrations } from '@/lib/reader/bridge';
import { readIllustrationDataUrl } from '@/lib/storage/illustrations';
import type { RefObject } from 'react';
import type { WebView } from 'react-native-webview';

/**
 * Data URIs are the only way into the WebView, and reading a file is work:
 * the same picture crossing back and forth on every page turn would be wasteful.
 */
const dataUrlCache = new Map<string, string>();

/** Forgets one cached file (after it was deleted) or all of them. */
export function forgetIllustrationCache(fileUri?: string): void {
  if (fileUri) {
    dataUrlCache.delete(fileUri);
    return;
  }

  dataUrlCache.clear();
}

/**
 * Sends one section's illustrations to the runtime, or tells it to take them
 * down. A failed read drops the picture rather than the whole page.
 */
export async function pushIllustrations(
  webview: RefObject<WebView<{}> | null>,
  bookId: string,
  href: string,
  enabled: boolean
): Promise<void> {
  if (!webview.current) {
    return;
  }

  if (!enabled) {
    webview.current.injectJavaScript(jsSetIllustrations({ href, enabled: false, rows: [] }));
    return;
  }

  const rows = await listIllustrationsForHref(bookId, href);
  const payload: { blockIndex: number; sourceHash: string; dataUrl: string }[] = [];

  for (const row of rows) {
    try {
      let dataUrl = dataUrlCache.get(row.fileUri);

      if (!dataUrl) {
        dataUrl = await readIllustrationDataUrl(row.fileUri);
        dataUrlCache.set(row.fileUri, dataUrl);
      }

      payload.push({ blockIndex: row.blockIndex, sourceHash: row.sourceHash, dataUrl });
    } catch (error) {
      console.warn('Gagal membaca ilustrasi.', error);
    }
  }

  webview.current?.injectJavaScript(jsSetIllustrations({ href, enabled: true, rows: payload }));
}
