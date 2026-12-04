import * as SecureStore from 'expo-secure-store';

/** Where a provider keeps its secret. Never in SQLite, never in the WebView. */
const KEY_PREFIX = 'mobile-lib.ai.';

export async function readSecret(key: string): Promise<string | null> {
  try {
    const value = await SecureStore.getItemAsync(KEY_PREFIX + key);

    return value && value.trim() ? value : null;
  } catch (error) {
    console.warn('Gagal membaca kredensial dari penyimpanan aman.', error);
    return null;
  }
}

/** An empty value removes the secret. */
export async function writeSecret(key: string, value: string): Promise<void> {
  const clean = value.trim();

  if (!clean) {
    await SecureStore.deleteItemAsync(KEY_PREFIX + key);
    return;
  }

  await SecureStore.setItemAsync(KEY_PREFIX + key, clean);
}
