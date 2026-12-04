/**
 * Languages a book can be translated into. `promptName` is what the model is
 * told, `label` what the reader picks.
 */
export type TargetLanguage = {
  code: string;
  label: string;
  promptName: string;
};

export const DEFAULT_TARGET_LANGUAGE = 'id';

export const TARGET_LANGUAGES: readonly TargetLanguage[] = [
  { code: 'id', label: 'Indonesia', promptName: 'Indonesian' },
  { code: 'en', label: 'Inggris', promptName: 'English' },
  { code: 'ja', label: 'Jepang', promptName: 'Japanese' },
  { code: 'ko', label: 'Korea', promptName: 'Korean' },
  { code: 'zh', label: 'Mandarin', promptName: 'Simplified Chinese' },
  { code: 'es', label: 'Spanyol', promptName: 'Spanish' },
  { code: 'fr', label: 'Prancis', promptName: 'French' },
  { code: 'de', label: 'Jerman', promptName: 'German' },
  { code: 'pt', label: 'Portugis', promptName: 'Portuguese' },
  { code: 'it', label: 'Italia', promptName: 'Italian' },
  { code: 'ru', label: 'Rusia', promptName: 'Russian' },
  { code: 'ar', label: 'Arab', promptName: 'Arabic' },
  { code: 'hi', label: 'Hindi', promptName: 'Hindi' },
  { code: 'th', label: 'Thai', promptName: 'Thai' },
  { code: 'vi', label: 'Vietnam', promptName: 'Vietnamese' },
  { code: 'nl', label: 'Belanda', promptName: 'Dutch' },
  { code: 'tr', label: 'Turki', promptName: 'Turkish' },
];

/** `id-ID`, `id`, `ID` → `id`; unknown codes come back lower-cased as-is. */
export function normalizeLanguageCode(code: string | null | undefined): string | null {
  const clean = (code ?? '').trim().toLowerCase();

  if (!clean) {
    return null;
  }

  return clean.split(/[-_]/)[0] || null;
}

export function findTargetLanguage(code: string): TargetLanguage {
  const normalized = normalizeLanguageCode(code) ?? DEFAULT_TARGET_LANGUAGE;

  return (
    TARGET_LANGUAGES.find((language) => language.code === normalized) ??
    TARGET_LANGUAGES.find((language) => language.code === DEFAULT_TARGET_LANGUAGE)!
  );
}

/** Human-readable source language for the prompt: a known code's name, else null. */
export function describeSourceLanguage(code: string | null | undefined): string | null {
  const normalized = normalizeLanguageCode(code);

  if (!normalized) {
    return null;
  }

  return TARGET_LANGUAGES.find((language) => language.code === normalized)?.promptName ?? normalized;
}
