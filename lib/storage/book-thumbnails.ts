import { Directory, File, Paths } from 'expo-file-system';
import { writeAsStringAsync } from 'expo-file-system/legacy';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { copyUriToFile } from '@/lib/storage/copy-file';

const THUMBNAILS_DIRECTORY_NAME = 'thumbnails';
const DEFAULT_EXTENSION = 'jpg';
/** Covers are shown at 112×160 dp, so 600 px wide is sharp on any screen. */
const THUMBNAIL_WIDTH = 600;

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

function getThumbnailsDirectory(): Directory {
  return new Directory(Paths.document, THUMBNAILS_DIRECTORY_NAME);
}

function ensureThumbnailsDirectory(): Directory {
  const directory = getThumbnailsDirectory();

  if (!directory.exists) {
    directory.create({ intermediates: true, idempotent: true });
  }

  return directory;
}

function safeBookId(bookId: string): string {
  return bookId.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * Each save gets a fresh name: React Native's image cache keys on the URI, so
 * reusing `book-auto.jpg` would keep showing the old cover after regeneration.
 */
function thumbnailFileName(bookId: string, kind: 'auto' | 'custom', extension: string): string {
  const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  return `${safeBookId(bookId)}-${kind}-${suffix}.${extension}`;
}

function extensionFromMimeType(mimeType?: string | null): string | null {
  if (!mimeType) {
    return null;
  }

  return MIME_EXTENSIONS[mimeType.toLowerCase()] ?? null;
}

function dataUrlParts(dataUrl: string): { base64: string; extension: string } {
  const commaIndex = dataUrl.indexOf(',');

  if (commaIndex < 0) {
    return { base64: dataUrl, extension: DEFAULT_EXTENSION };
  }

  const metadata = dataUrl.slice(0, commaIndex);
  const mimeType = /^data:([^;]+)/i.exec(metadata)?.[1];

  return {
    base64: dataUrl.slice(commaIndex + 1),
    extension: extensionFromMimeType(mimeType) ?? DEFAULT_EXTENSION,
  };
}

/**
 * Writes the data URL returned by the reader's PDF/EPUB metadata pass into the
 * app-owned thumbnails directory. PDF is already a small JPEG; EPUB covers can
 * be full-size, so they are downscaled when the platform accepts the data URI.
 */
export async function saveGeneratedThumbnail(bookId: string, dataUrl: string): Promise<string> {
  const directory = ensureThumbnailsDirectory();
  const destination = new File(
    directory,
    thumbnailFileName(bookId, 'auto', DEFAULT_EXTENSION)
  );

  try {
    const context = ImageManipulator.manipulate(dataUrl);
    context.resize({ width: THUMBNAIL_WIDTH });

    const image = await context.renderAsync();
    const result = await image.saveAsync({ compress: 0.82, format: SaveFormat.JPEG });

    await copyUriToFile(result.uri, destination);
    return destination.uri;
  } catch (error) {
    console.warn('Gagal mengecilkan thumbnail otomatis, menyimpan ukuran asli.', error);

    try {
      if (destination.exists) {
        destination.delete();
      }
    } catch (cleanupError) {
      console.warn('Gagal membersihkan thumbnail setengah jadi.', cleanupError);
    }
  }

  const { base64, extension } = dataUrlParts(dataUrl);
  const fallback = new File(directory, thumbnailFileName(bookId, 'auto', extension));

  await writeAsStringAsync(fallback.uri, base64, { encoding: 'base64' });

  return fallback.uri;
}

/**
 * Normalises a gallery photo to a 600 px wide JPEG and copies it into the
 * app-owned thumbnails folder. This also converts HEIC and strips stale EXIF
 * orientation, so the same URI works on Android and iOS.
 */
export async function saveCustomThumbnail(bookId: string, sourceUri: string): Promise<string> {
  const directory = ensureThumbnailsDirectory();
  const context = ImageManipulator.manipulate(sourceUri);
  context.resize({ width: THUMBNAIL_WIDTH });

  const image = await context.renderAsync();
  const result = await image.saveAsync({ compress: 0.82, format: SaveFormat.JPEG });
  const destination = new File(
    directory,
    thumbnailFileName(bookId, 'custom', DEFAULT_EXTENSION)
  );

  await copyUriToFile(result.uri, destination);

  return destination.uri;
}

/**
 * Removes a thumbnail file. Paths outside the app thumbnail directory are
 * rejected so a bad database record can never delete unrelated files.
 */
export function deleteStoredThumbnail(fileUri: string): void {
  const directoryUri = getThumbnailsDirectory().uri.replace(/\/+$/, '');

  if (!fileUri.startsWith(`${directoryUri}/`)) {
    throw new Error('Path thumbnail berada di luar folder thumbnail aplikasi.');
  }

  const file = new File(fileUri);

  if (file.exists) {
    file.delete();
  }
}
