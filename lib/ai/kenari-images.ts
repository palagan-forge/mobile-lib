import { KENARI_API_KEY, KENARI_LABEL, readKenariConfig, type KenariConfig } from '@/lib/ai/kenari';
import { readSecret } from '@/lib/ai/secure-store';
import {
  AiProviderError,
  type ImageModelInfo,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
} from '@/lib/ai/types';
import { readSetting, SETTING_KEYS } from '@/lib/db/settings';
import { IMAGE_SIZE_PIXELS } from '@/lib/image/prompt';

/**
 * Generations can run for minutes: past 45 s the gateway sends the headers,
 * then a space every 20 s, and only then the JSON body. The client must be
 * willing to wait well past the provider's own five minutes.
 */
const IMAGE_TIMEOUT_MS = 6 * 60 * 1000;

type ImageResponse = {
  data?: { b64_json?: string; url?: string; revised_prompt?: string }[];
  error?: { message?: string } | string;
  model?: string;
};

type ModelsResponse = {
  data?: Record<string, unknown>[];
};

function trimSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/** Turns an HTTP failure into a sentence the reader can act on. */
function describeImageError(status: number, detail: string): AiProviderError {
  const suffix = detail ? ` ${detail}` : '';

  switch (status) {
    case 400:
      return new AiProviderError(
        `Model ini bukan model gambar, atau permintaannya tidak valid. Periksa model gambar di Pengaturan.${suffix}`,
        status
      );
    case 401:
      return new AiProviderError(`API key ${KENARI_LABEL} tidak valid.`, status);
    case 402:
      return new AiProviderError('Saldo Kenari tidak cukup untuk membuat gambar.', status);
    case 403:
      return new AiProviderError(
        `Permintaan ditolak ${KENARI_LABEL} (saldo habis atau key tanpa akses).${suffix}`,
        status
      );
    case 404:
      return new AiProviderError(
        'Model gambar tidak ditemukan. Periksa nama model dan base URL.',
        status
      );
    case 413:
      return new AiProviderError('Permintaan gambar terlalu besar.', status);
    case 429:
      return new AiProviderError(
        `${KENARI_LABEL} membatasi permintaan. Coba lagi sebentar lagi.`,
        status
      );
    default:
      return status >= 500
        ? new AiProviderError(
            `Server gambar ${KENARI_LABEL} bermasalah (HTTP ${status}). Coba lagi.`,
            status
          )
        : new AiProviderError(`Gagal membuat gambar (HTTP ${status}).${suffix}`, status);
  }
}

function errorMessageOf(payload: ImageResponse): string {
  if (typeof payload.error === 'string') {
    return payload.error.slice(0, 160);
  }

  return payload.error?.message?.slice(0, 160) ?? '';
}

/** A price line from the catalogue, which the gateway may shape differently. */
function priceLabelOf(model: Record<string, unknown>): string | null {
  const lines = model.pricing_lines;

  if (!Array.isArray(lines) || lines.length === 0) {
    return null;
  }

  const first = lines[0];

  if (typeof first === 'string') {
    return first;
  }

  if (first && typeof first === 'object') {
    const entry = first as Record<string, unknown>;
    const label = entry.label ?? entry.description ?? entry.text ?? entry.price ?? entry.amount;

    if (typeof label === 'string') {
      return label;
    }

    if (typeof label === 'number') {
      return `Rp ${label}`;
    }
  }

  return null;
}

export function createKenariImageProvider(
  config: KenariConfig,
  apiKey: string,
  defaultModel: string
): ImageProvider {
  return {
    id: 'kenari',
    label: KENARI_LABEL,

    async generate(request: ImageRequest): Promise<ImageResult> {
      const model = request.model || defaultModel;

      if (!model) {
        throw new AiProviderError(
          'Belum ada model gambar yang dipilih. Atur di Pengaturan → Gambar.'
        );
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), IMAGE_TIMEOUT_MS);
      const forwardAbort = () => controller.abort();

      request.signal?.addEventListener('abort', forwardAbort);

      try {
        const response = await fetch(`${trimSlash(config.baseUrl)}/images/generations`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            prompt: request.prompt,
            n: Math.min(Math.max(request.count ?? 1, 1), 4),
            size: IMAGE_SIZE_PIXELS[request.size],
          }),
          signal: controller.signal,
        });

        // The body can arrive after an HTTP 200 that was sent 45 s ago, with
        // whitespace heartbeats in front of the JSON; JSON.parse tolerates it.
        const text = await response.text();
        let payload: ImageResponse;

        try {
          payload = JSON.parse(text) as ImageResponse;
        } catch {
          throw new AiProviderError('Jawaban pembuatan gambar tidak bisa dibaca.', response.status);
        }

        if (!response.ok) {
          throw describeImageError(response.status, errorMessageOf(payload));
        }

        // A failure after the heartbeat timeout arrives as 200 + `error`.
        const failure = errorMessageOf(payload);

        if (failure) {
          throw new AiProviderError(`Gagal membuat gambar: ${failure}`, response.status);
        }

        const item = payload.data?.[0];

        if (!item) {
          throw new AiProviderError('Provider tidak mengembalikan gambar.');
        }

        // `url` is a self-contained data URI, not a link to a file.
        const dataUrl = item.b64_json ? `data:image/png;base64,${item.b64_json}` : item.url;

        if (!dataUrl || !dataUrl.startsWith('data:')) {
          throw new AiProviderError('Provider mengembalikan gambar tanpa isi.');
        }

        return {
          dataUrl,
          model: payload.model ?? model,
          revisedPrompt: item.revised_prompt ?? null,
        };
      } catch (error) {
        if (error instanceof AiProviderError) {
          throw error;
        }

        if (controller.signal.aborted && !request.signal?.aborted) {
          throw new AiProviderError('Pembuatan gambar melebihi batas waktu. Coba lagi.');
        }

        throw new AiProviderError(
          error instanceof Error
            ? `Koneksi ke ${KENARI_LABEL} gagal: ${error.message}`
            : String(error)
        );
      } finally {
        clearTimeout(timer);
        request.signal?.removeEventListener('abort', forwardAbort);
      }
    },

    /** Image models only: the gateway returns 400 for a text model here. */
    async listModels(): Promise<ImageModelInfo[]> {
      const response = await fetch(`${trimSlash(config.baseUrl)}/models`);

      if (!response.ok) {
        throw describeImageError(response.status, '');
      }

      const payload = (await response.json()) as ModelsResponse;
      const models: ImageModelInfo[] = [];

      for (const entry of payload.data ?? []) {
        const endpoints = entry.endpoints;

        if (!Array.isArray(endpoints) || !endpoints.includes('images')) {
          continue;
        }

        const id = entry.id;

        if (typeof id === 'string' && id.trim()) {
          models.push({ id, priceLabel: priceLabelOf(entry) });
        }
      }

      return models.sort((left, right) => left.id.localeCompare(right.id));
    },
  };
}

export type KenariImageSetup = {
  provider: ImageProvider | null;
  model: string;
  /** Why the provider could not be built, in the reader's words. */
  problem: string | null;
};

/** Builds the image provider from the same Kenari setup the translator uses. */
export async function loadKenariImages(): Promise<KenariImageSetup> {
  const [config, apiKey, model] = await Promise.all([
    readKenariConfig(),
    readSecret(KENARI_API_KEY),
    readSetting<string>(SETTING_KEYS.imageModel),
  ]);

  if (!apiKey) {
    return {
      provider: null,
      model: model ?? '',
      problem: `API key ${KENARI_LABEL} belum diisi. Atur lewat Pengaturan → AI provider.`,
    };
  }

  return {
    provider: createKenariImageProvider(config, apiKey, model ?? ''),
    model: model ?? '',
    problem: null,
  };
}
