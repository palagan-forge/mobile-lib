import type { AiProvider, ChatMessage, TranslateBatchInput } from '@/lib/ai/types';
import { AiProviderError } from '@/lib/ai/types';
import { parseRetryAfter } from '@/lib/ai/retry';
import {
  buildBatchMessages,
  buildProbeMessages,
  buildTextMessages,
  parseBatchResponse,
} from '@/lib/translate/prompt';
import { readSecret } from '@/lib/ai/secure-store';
import { readSetting, SETTING_KEYS } from '@/lib/db/settings';

/**
 * Kenari (kenari.id) — an Indonesian LLM gateway. It exposes an OpenAI-compatible
 * Chat Completions API, so this domain only needs a base URL, a model and a key.
 */
export const KENARI_LABEL = 'Kenari';
/** SecureStore key of the API key. */
export const KENARI_API_KEY = 'kenari.apiKey';

/** Non-secret part of the setup, kept in `app_settings`. The key lives in SecureStore. */
export type KenariConfig = {
  baseUrl: string;
  model: string;
  /** Sent as `reasoning_effort`; empty omits it. Translation rarely needs reasoning. */
  reasoningEffort: '' | 'none' | 'low' | 'medium' | 'high';
};

export const KENARI_DEFAULT_CONFIG: KenariConfig = {
  baseUrl: 'https://kenari.id/v1',
  model: '',
  reasoningEffort: '',
};

export type KenariSetup = {
  provider: AiProvider | null;
  config: KenariConfig;
  hasKey: boolean;
  /** Why the provider could not be built, in the reader's words. */
  problem: string | null;
};

export function createKenariProvider(config: KenariConfig, apiKey: string): AiProvider {
  return {
    id: 'kenari',
    label: KENARI_LABEL,

    async translate(input: TranslateBatchInput, options) {
      const reply = await chat(config, apiKey, buildBatchMessages(input), {
        json: true,
        signal: options?.signal,
      });
      const parsed = parseBatchResponse(reply.content, input.blocks);

      return {
        blocks: parsed.blocks,
        terms: parsed.terms,
        invalidIds: parsed.invalidIds,
        missingIds: parsed.missingIds,
      };
    },

    async translateText(text, targetLang, sourceLang, options) {
      const reply = await chat(
        config,
        apiKey,
        buildTextMessages(text, targetLang, sourceLang, {
          terms: options?.terms,
          context: options?.context,
        }),
        {
          json: false,
          signal: options?.signal,
        }
      );

      return reply.content.trim();
    },

    async probe(options) {
      const started = Date.now();
      const reply = await chat(config, apiKey, buildProbeMessages(), {
        json: false,
        maxTokens: 64,
        signal: options?.signal,
      });

      return { model: reply.model || config.model, latencyMs: Date.now() - started };
    },

    async listModels() {
      const url = `${trimSlash(config.baseUrl)}/models`;
      let response: Response;

      try {
        response = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } });
      } catch (error) {
        throw new AiProviderError(
          `Tidak bisa terhubung ke ${KENARI_LABEL}. Periksa koneksi internet dan base URL. (${describeCause(error)})`
        );
      }

      const body = (await response.json().catch(() => null)) as ModelsResponse | null;

      if (!response.ok) {
        throw describeHttpError(response.status, JSON.stringify(body ?? {}));
      }

      const ids = (body?.data ?? [])
        .map((item) => (typeof item?.id === 'string' ? item.id : ''))
        .filter((id): id is string => id.length > 0);

      return Array.from(new Set(ids)).sort();
    },
  };
}

export async function readKenariConfig(): Promise<KenariConfig> {
  const stored = await readSetting<Partial<KenariConfig>>(SETTING_KEYS.kenariConfig);

  return { ...KENARI_DEFAULT_CONFIG, ...(stored ?? {}) };
}

/** Builds the provider from what is saved, or explains what is still missing. */
export async function loadKenari(): Promise<KenariSetup> {
  const config = await readKenariConfig();
  const apiKey = await readSecret(KENARI_API_KEY);

  if (!apiKey) {
    return { provider: null, config, hasKey: false, problem: 'API key Kenari belum diisi.' };
  }

  if (!config.model.trim()) {
    return { provider: null, config, hasKey: true, problem: 'Model Kenari belum dipilih.' };
  }

  return { provider: createKenariProvider(config, apiKey), config, hasKey: true, problem: null };
}

function trimSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

type ChatOptions = {
  json: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
};

type ChatReply = {
  content: string;
  model: string;
};

type ChatResponse = {
  choices?: { message?: { content?: unknown } }[];
  model?: string;
};

type ModelsResponse = {
  data?: { id?: unknown }[];
};

/**
 * One Chat Completions call. Providers differ in which optional parameters
 * they accept, so a 400 is retried with fewer of them before the error is
 * reported: first without `temperature`, then also without `response_format`
 * and `reasoning_effort` (the JSON is then extracted from the raw reply).
 */
async function chat(
  config: KenariConfig,
  apiKey: string,
  messages: ChatMessage[],
  options: ChatOptions
): Promise<ChatReply> {
  const url = `${trimSlash(config.baseUrl)}/chat/completions`;

  for (let relaxed = 0; relaxed < 3; relaxed++) {
    const body: Record<string, unknown> = { model: config.model, messages, stream: false };

    if (relaxed < 2) {
      body.temperature = 0;
    }

    if (options.json && relaxed < 2) {
      body.response_format = { type: 'json_object' };
    }

    if (relaxed === 0 && options.maxTokens) {
      body.max_tokens = options.maxTokens;
    }

    if (relaxed === 0 && config.reasoningEffort) {
      body.reasoning_effort = config.reasoningEffort;
    }

    let response: Response;

    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: options.signal,
      });
    } catch (error) {
      if (options.signal?.aborted) {
        throw new AiProviderError('Dibatalkan.');
      }

      throw new AiProviderError(
        `Tidak bisa terhubung ke ${KENARI_LABEL}. Periksa koneksi internet dan base URL. (${describeCause(error)})`
      );
    }

    const text = await response.text();

    if (response.status === 400 && relaxed < 2 && options.json) {
      continue;
    }

    if (!response.ok) {
      throw describeHttpError(
        response.status,
        text,
        parseRetryAfter(response.headers.get('retry-after'))
      );
    }

    let data: ChatResponse | null = null;

    try {
      data = JSON.parse(text) as ChatResponse;
    } catch {
      data = null;
    }

    const content = data?.choices?.[0]?.message?.content;

    if (typeof content !== 'string' || !content.trim()) {
      throw new AiProviderError(`${KENARI_LABEL} mengembalikan jawaban kosong.`);
    }

    return { content, model: data?.model ?? config.model };
  }

  throw new AiProviderError(`${KENARI_LABEL} menolak permintaan (HTTP 400).`);
}

function describeCause(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message.slice(0, 120)
    : 'kesalahan jaringan';
}

/**
 * `Retry-After` is either a number of seconds or an HTTP date. Returns the
 * wait in milliseconds, already clamped to something a person will accept.
 */
export { parseRetryAfter };

/** Turns an HTTP failure into a sentence the reader can act on. */
export function describeHttpError(
  status: number,
  body: string,
  retryAfterMs: number | null = null
): AiProviderError {
  let detail = '';

  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } | string };
    const message = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message;

    if (message) {
      detail = ` ${message.slice(0, 160)}`;
    }
  } catch {
    /* the body was not JSON; the status alone is enough */
  }

  switch (status) {
    case 401:
      return new AiProviderError(`API key ${KENARI_LABEL} tidak valid.`, status);
    case 402:
    case 403:
      return new AiProviderError(
        `Permintaan ditolak ${KENARI_LABEL} (saldo habis atau key tanpa akses ke model ini).${detail}`,
        status
      );
    case 404:
      return new AiProviderError(
        `Model tidak ditemukan di ${KENARI_LABEL}. Periksa nama model dan base URL.`,
        status
      );
    case 413:
      return new AiProviderError('Teks terlalu panjang untuk model ini.', status);
    case 429:
      return new AiProviderError(
        `${KENARI_LABEL} membatasi permintaan (rate limit).${
          retryAfterMs
            ? ` Menunggu ${Math.ceil(retryAfterMs / 1000)} detik lalu mencoba lagi.`
            : ' Coba lagi sebentar lagi.'
        }`,
        status,
        retryAfterMs
      );
    default:
      return status >= 500
        ? new AiProviderError(
            `Server ${KENARI_LABEL} bermasalah (HTTP ${status}). Coba lagi.`,
            status,
            retryAfterMs
          )
        : new AiProviderError(`${KENARI_LABEL} gagal menjawab (HTTP ${status}).${detail}`, status);
  }
}
