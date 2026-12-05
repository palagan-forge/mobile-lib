import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { copyUriToFile } from '@/lib/storage/copy-file';

const ILLUSTRATIONS_DIRECTORY_NAME = 'illustrations';
/** Portrait is stored 1024 px wide, which is sharp in the reader at 3x. */
const ILLUSTRATION_WIDTH = 1024;
const JPEG_QUALITY = 0.86;

function getIllustrationsDirectory(): Directory {
  return new Directory(Paths.document, ILLUSTRATIONS_DIRECTORY_NAME);
}

function ensureIllustrationsDirectory(): Directory {
  const directory = getIllustrationsDirectory();

  if (!directory.exists) {
    directory.create({ intermediates: true, idempotent: true });
  }

  return directory;
}

function safeBookId(bookId: string): string {
  return bookId.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/** A fresh name per generation: React Native's image cache keys on the URI. */
function illustrationFileName(bookId: string): string {
  const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  return `${safeBookId(bookId)}-${suffix}.jpg`;
}

/**
 * Writes a generated image (a `data:` URI) into the app-owned `illustrations/`
 * folder as a downscaled JPEG. Nothing here trusts the provider's pixel size:
 * the file is re-encoded so the WebView gets something small enough to inject.
 */
export async function saveIllustrationFile(bookId: string, dataUrl: string): Promise<string> {
  const directory = ensureIllustrationsDirectory();
  const destination = new File(directory, illustrationFileName(bookId));
  const context = ImageManipulator.manipulate(dataUrl);
  context.resize({ width: ILLUSTRATION_WIDTH });

  const image = await context.renderAsync();
  const result = await image.saveAsync({ compress: JPEG_QUALITY, format: SaveFormat.JPEG });

  await copyUriToFile(result.uri, destination);

  return destination.uri;
}

/**
 * Reads a stored illustration back as a data URI. The reader runtime cannot
 * load `file://` from the book's own origin, so the picture travels into the
 * WebView inside the markup.
 */
export async function readIllustrationDataUrl(fileUri: string): Promise<string> {
  const file = new File(fileUri);
  const base64 = await file.base64();

  return `data:image/jpeg;base64,${base64}`;
}

/** Removes one illustration file. Paths outside the app folder are refused. */
export function deleteStoredIllustration(fileUri: string): void {
  const directoryUri = getIllustrationsDirectory().uri.replace(/\/+$/, '');

  if (!fileUri.startsWith(`${directoryUri}/`)) {
    throw new Error('Path ilustrasi berada di luar folder ilustrasi aplikasi.');
  }

  const file = new File(fileUri);

  if (file.exists) {
    file.delete();
  }
}
