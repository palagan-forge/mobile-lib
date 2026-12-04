import { DEFAULT_TARGET_LANGUAGE } from '@/lib/ai/languages';
import { loadKenari } from '@/lib/ai/kenari';
import type { AiProvider, ProviderId } from '@/lib/ai/types';
import { readSetting, SETTING_KEYS } from '@/lib/db/settings';

export type ActiveProvider =
  | { ok: true; provider: AiProvider; model: string }
  | { ok: false; reason: string };

/**
 * Each provider domain knows how to build itself from what the reader saved.
 * A new provider is one more entry here plus its own module and setup screen.
 */
const LOADERS: Record<ProviderId, () => Promise<{ provider: AiProvider | null; config: { model: string }; problem: string | null }>> = {
  kenari: loadKenari,
};

export async function loadActiveProvider(): Promise<ActiveProvider> {
  const active = await readSetting<ProviderId | null>(SETTING_KEYS.activeProvider);

  if (!active) {
    return { ok: false, reason: 'Belum ada AI provider yang dipilih. Atur lewat menu Settings.' };
  }

  const loader = LOADERS[active];

  if (!loader) {
    return { ok: false, reason: `Provider "${active}" tidak dikenal.` };
  }

  const setup = await loader();

  if (!setup.provider) {
    return { ok: false, reason: setup.problem ?? 'Provider belum diatur.' };
  }

  return { ok: true, provider: setup.provider, model: setup.config.model };
}

export async function readTargetLanguage(): Promise<string> {
  const stored = await readSetting<string>(SETTING_KEYS.targetLanguage);

  return stored?.trim() || DEFAULT_TARGET_LANGUAGE;
}

export async function readAutoTranslateChapter(): Promise<boolean> {
  return (await readSetting<boolean>(SETTING_KEYS.autoTranslateChapter)) ?? false;
}
