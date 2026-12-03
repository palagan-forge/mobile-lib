import { File } from 'expo-file-system';
import { copyAsync as legacyCopyAsync } from 'expo-file-system/legacy';

import { normalizeDocumentUri } from '@/lib/storage/document-uri';

/**
 * Copies a picked file into an app-owned destination.
 *
 * Android pickers return content:// URIs. The legacy stream copy reads them
 * through ContentResolver and avoids Expo Go's malformed cache file URIs.
 */
export async function copyUriToFile(rawSourceUri: string, destination: File): Promise<void> {
  const sourceUri = normalizeDocumentUri(rawSourceUri);

  if (sourceUri.startsWith('content://')) {
    await legacyCopyAsync({ from: sourceUri, to: destination.uri });
    return;
  }

  try {
    const source = new File(sourceUri);

    if (source.exists) {
      await source.copy(destination);
      return;
    }
  } catch (error) {
    console.warn('File.copy modern gagal, mencoba stream copy.', error);
  }

  try {
    if (destination.exists) {
      destination.delete();
    }
  } catch (error) {
    console.warn('Gagal membersihkan file tujuan sebelum stream copy.', error);
  }

  await legacyCopyAsync({ from: sourceUri, to: destination.uri });
}
