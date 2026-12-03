import { File } from 'expo-file-system';
import { readAsStringAsync } from 'expo-file-system/legacy';

/**
 * Reads a stored book as base64 for the WebView engine. The modern File API is
 * preferred; the legacy reader is the fallback for Expo Go's scoped paths.
 */
export async function readBookAsBase64(fileUri: string): Promise<string> {
  try {
    return await new File(fileUri).base64();
  } catch (error) {
    console.warn('File.base64 gagal, mencoba pembacaan legacy.', error);
    return readAsStringAsync(fileUri, { encoding: 'base64' });
  }
}
