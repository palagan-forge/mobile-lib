import { getErrorMessage } from '@/lib/library/errors';
import type { Book } from '@/lib/library/types';
import { buildReaderHtml, isReaderUrl, parseMessage, READER_BASE_URL } from '@/lib/reader/bridge';
import { feedBook } from '@/lib/reader/feed';
import { READER_PALETTES } from '@/lib/reader/palette';
import { readBookAsBase64 } from '@/lib/reader/read-book';
import type { BookFormat } from '@/lib/reader/types';
import * as React from 'react';
import { View } from 'react-native';
import WebView, { type WebViewMessageEvent } from 'react-native-webview';

type ThumbnailWorkerProps = {
  book: Book;
  onReady: (bookId: string, cover: string) => void;
  onError: (bookId: string, error: unknown) => void;
};

const THUMBNAIL_TIMEOUT_MS = 45_000;

/**
 * A one-book, invisible reader used only to extract a thumbnail. It runs the
 * same runtime as the reader with `metadataOnly`, so PDF gets a render of page
 * one and EPUB gets its cover image — no native viewer or screenshot module.
 */
export function ThumbnailWorker({ book, onReady, onError }: ThumbnailWorkerProps) {
  const format: BookFormat = book.fileType === 'epub' ? 'epub' : 'pdf';
  const readerHtml = React.useMemo(() => buildReaderHtml(format, READER_PALETTES.light), [format]);
  const readerSource = React.useMemo(
    () => ({ html: readerHtml, baseUrl: READER_BASE_URL }),
    [readerHtml]
  );

  const webviewRef = React.useRef<WebView<{}>>(null);
  const settledRef = React.useRef(false);
  const cancelledRef = React.useRef(false);
  const fedRef = React.useRef(false);

  const [webviewReady, setWebviewReady] = React.useState(false);
  const [base64, setBase64] = React.useState<string | null>(null);

  const settle = React.useCallback(
    (result: string | Error) => {
      if (settledRef.current) {
        return;
      }

      settledRef.current = true;
      cancelledRef.current = true;

      if (typeof result === 'string') {
        onReady(book.id, result);
        return;
      }

      onError(book.id, result);
    },
    [book.id, onError, onReady]
  );

  React.useEffect(() => {
    let cancelled = false;

    void readBookAsBase64(book.fileUri)
      .then((data) => {
        if (!cancelled && !settledRef.current) {
          setBase64(data);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          settle(error instanceof Error ? error : new Error(getErrorMessage(error)));
        }
      });

    return () => {
      cancelled = true;
      cancelledRef.current = true;
    };
  }, [book.fileUri, settle]);

  React.useEffect(() => {
    const timer = setTimeout(
      () => settle(new Error('Pembuatan thumbnail melewati batas waktu.')),
      THUMBNAIL_TIMEOUT_MS
    );

    return () => clearTimeout(timer);
  }, [settle]);

  React.useEffect(() => {
    if (!webviewReady || !base64 || fedRef.current || settledRef.current) {
      return;
    }

    const webview = webviewRef.current;

    if (!webview) {
      return;
    }

    fedRef.current = true;

    void feedBook(webview, base64, {
      format,
      mode: 'paged',
      metadataOnly: true,
      isCancelled: () => cancelledRef.current || settledRef.current,
    }).catch((error: unknown) => {
      settle(error instanceof Error ? error : new Error(getErrorMessage(error)));
    });
  }, [base64, format, settle, webviewReady]);

  function handleMessage(event: WebViewMessageEvent) {
    const message = parseMessage(event.nativeEvent.data);

    if (!message) {
      return;
    }

    switch (message.type) {
      case 'ready':
        setWebviewReady(true);
        break;
      case 'metadata':
        if (message.cover) {
          settle(message.cover);
        } else {
          settle(new Error('Thumbnail tidak tersedia untuk buku ini.'));
        }
        break;
      case 'error':
        settle(new Error(message.message));
        break;
      default:
        break;
    }
  }

  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ position: 'absolute', left: -10000, top: 0, width: 320, height: 480 }}>
      <WebView
        ref={webviewRef}
        source={readerSource}
        originWhitelist={['*']}
        javaScriptEnabled
        androidLayerType="hardware"
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        scrollEnabled={false}
        overScrollMode="never"
        setBuiltInZoomControls={false}
        setDisplayZoomControls={false}
        allowsLinkPreview={false}
        onShouldStartLoadWithRequest={({ url }) => isReaderUrl(url)}
        onMessage={handleMessage}
        onError={(event) =>
          settle(
            new Error(
              event.nativeEvent.description || 'Gagal memuat buku untuk membuat thumbnail.'
            )
          )
        }
        style={{ flex: 1, backgroundColor: READER_PALETTES.light.bg }}
      />
    </View>
  );
}
