import { getDatabase } from '@/lib/db/client';

/** Keys of the JSON documents kept in `app_settings`. */
export const SETTING_KEYS = {
  /** `ProviderId` of the provider translate and other AI features use. */
  activeProvider: 'ai.activeProvider',
  /** Non-secret part of the Kenari setup (base URL, model). The key lives in SecureStore. */
  kenariConfig: 'ai.provider.kenari',
  /** Target language code for translations; `id` until the reader changes it. */
  targetLanguage: 'translate.targetLanguage',
  /** Translate a chapter automatically the first time it is opened. */
  autoTranslateChapter: 'translate.autoChapter',
  /** Image model id used for illustrations; empty means "not chosen yet". */
  imageModel: 'image.model',
  /** Default framing of a generated illustration: `ImageSize`. */
  imageSize: 'image.size',
  /** Default look of a generated illustration: `ImageStyle`. */
  imageStyle: 'image.style',
} as const;

export type SettingKey = (typeof SETTING_KEYS)[keyof typeof SETTING_KEYS];

export async function readSetting<T>(key: SettingKey): Promise<T | null> {
  const database = await getDatabase();
  const row = await database.getFirstAsync<{ value: string }>(
    'SELECT value FROM app_settings WHERE key = ?;',
    key
  );

  if (!row) {
    return null;
  }

  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function writeSetting<T>(key: SettingKey, value: T): Promise<void> {
  const database = await getDatabase();
  await database.runAsync(
    `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?);`,
    key,
    JSON.stringify(value),
    Date.now()
  );
}
