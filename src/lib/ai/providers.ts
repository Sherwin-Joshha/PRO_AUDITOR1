import { getEnvVar } from '@/lib/env';
import { extractAssistantText } from '@/lib/llmJson';
import type { AiProviderName } from '@/lib/ai/modelRegistry';

export interface ProviderAdapterInput {
  systemPrompt: string;
  userPrompt: string;
  modelId: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  supportsResponseFormat?: boolean;
  disableReasoning?: boolean;
  fallbackModels?: readonly string[];
  isGeminiCompatible?: boolean;
}

export interface ProviderAdapterOutput {
  text: string;
  providerUsed: AiProviderName;
  modelUsed: string;
}

export type ProviderAdapterFn = (
  input: ProviderAdapterInput
) => Promise<ProviderAdapterOutput>;

export const PROVIDER_ENV_KEYS: Record<AiProviderName, string> = {
  openrouter: 'OPENROUTER_API_KEY',
  vercel_gateway: 'AI_GATEWAY_API_KEY',
  gemini: 'GEMINI_API_KEY',
  huggingface: 'HF_TOKEN',
};

export const PROVIDER_DISPLAY_NAMES: Record<AiProviderName, string> = {
  openrouter: 'OpenRouter',
  vercel_gateway: 'Vercel AI Gateway',
  gemini: 'Google AI Studio',
  huggingface: 'Hugging Face',
};

export class ProviderCallError extends Error {
  constructor(
    public readonly provider: AiProviderName,
    public readonly modelId: string,
    message: string,
    public readonly options: {
      status?: number;
      isTimeout?: boolean;
      isNetworkError?: boolean;
      isMissingKey?: boolean;
    } = {}
  ) {
    super(message);
    this.name = 'ProviderCallError';
  }
}

export function isProviderConfigured(provider: AiProviderName): boolean {
  return Boolean(getEnvVar(PROVIDER_ENV_KEYS[provider]));
}

function getProviderApiKeyOrThrow(
  provider: AiProviderName,
  modelId: string
): string {
  const envKey = PROVIDER_ENV_KEYS[provider];
  const value = getEnvVar(envKey);
  if (!value) {
    throw new ProviderCallError(
      provider,
      modelId,
      `Provider ${provider} skipped: ${envKey} is not configured.`,
      { isMissingKey: true }
    );
  }
  return value;
}

async function postOpenAiCompatibleChat(params: {
  provider: AiProviderName;
  endpoint: string;
  apiKey: string;
  extraHeaders?: Record<string, string>;
  input: ProviderAdapterInput;
  defaultTimeoutMs: number;
  allowResponseFormat?: boolean;
}): Promise<ProviderAdapterOutput> {
  const {
    provider,
    endpoint,
    apiKey,
    extraHeaders,
    input,
    defaultTimeoutMs,
    allowResponseFormat = true,
  } = params;

  const controller = new AbortController();
  const timeoutMs = input.timeoutMs ?? defaultTimeoutMs;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const bodyPayload: Record<string, unknown> = {
      model: input.modelId,
      messages: [
        { role: 'system', content: input.systemPrompt },
        { role: 'user', content: input.userPrompt },
      ],
      max_tokens: input.maxTokens ?? 1800,
    };

    if (typeof input.temperature === 'number') {
      bodyPayload.temperature = input.temperature;
    }
    if (input.fallbackModels && input.fallbackModels.length > 1) {
      bodyPayload.models = input.fallbackModels;
    }
    if (allowResponseFormat && input.supportsResponseFormat !== false) {
      bodyPayload.response_format = { type: 'json_object' };
    }
    if (provider === 'openrouter' && input.disableReasoning) {
      bodyPayload.reasoning = { effort: 'none' };
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...extraHeaders,
      },
      body: JSON.stringify(bodyPayload),
      signal: controller.signal,
    });

    const rawBody = await response.text().catch(() => '');

    if (!response.ok) {
      let detail = '';
      try {
        const errJson = JSON.parse(rawBody) as {
          error?: { message?: string } | string;
          message?: string;
        };
        detail =
          (typeof errJson?.error === 'object' ? errJson.error?.message : errJson?.error) ||
          errJson?.message ||
          rawBody.slice(0, 220);
      } catch {
        detail = rawBody.slice(0, 220);
      }

      throw new ProviderCallError(
        provider,
        input.modelId,
        `${PROVIDER_DISPLAY_NAMES[provider]} HTTP ${response.status}: ${detail || response.statusText}`,
        { status: response.status }
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      throw new ProviderCallError(
        provider,
        input.modelId,
        `${PROVIDER_DISPLAY_NAMES[provider]} returned non-JSON chat completion payload.`,
        { status: 502 }
      );
    }

    const text = extractAssistantText(parsedJson);
    if (!text.trim()) {
      throw new ProviderCallError(
        provider,
        input.modelId,
        `${PROVIDER_DISPLAY_NAMES[provider]} (${input.modelId}) returned an empty completion.`,
        { status: 502 }
      );
    }

    const returnedModel =
      parsedJson &&
      typeof parsedJson === 'object' &&
      typeof (parsedJson as { model?: unknown }).model === 'string'
        ? (parsedJson as { model: string }).model
        : input.modelId;

    return {
      text,
      providerUsed: provider,
      modelUsed: returnedModel,
    };
  } catch (error: unknown) {
    if (error instanceof ProviderCallError) {
      throw error;
    }
    const errObj = error as { name?: string; message?: string };
    const isAbort = errObj?.name === 'AbortError' || errObj?.name === 'TimeoutError';
    throw new ProviderCallError(
      provider,
      input.modelId,
      isAbort
        ? `${PROVIDER_DISPLAY_NAMES[provider]} request timed out after ${timeoutMs}ms.`
        : `${PROVIDER_DISPLAY_NAMES[provider]} network error: ${errObj?.message || 'Request failed'}`,
      {
        isTimeout: isAbort,
        isNetworkError: !isAbort,
      }
    );
  } finally {
    clearTimeout(timer);
  }
}

export const callOpenRouterAdapter: ProviderAdapterFn = async (input) => {
  const apiKey = getProviderApiKeyOrThrow('openrouter', input.modelId);
  return postOpenAiCompatibleChat({
    provider: 'openrouter',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    apiKey,
    extraHeaders: {
      'HTTP-Referer': getEnvVar('NEXT_PUBLIC_APP_URL') || 'http://localhost:3000',
      'X-Title': 'Pro Auditor',
    },
    input,
    defaultTimeoutMs: 15_000,
    allowResponseFormat: true,
  });
};

export const callVercelGatewayAdapter: ProviderAdapterFn = async (input) => {
  const apiKey = getProviderApiKeyOrThrow('vercel_gateway', input.modelId);
  return postOpenAiCompatibleChat({
    provider: 'vercel_gateway',
    endpoint: 'https://ai-gateway.vercel.sh/v1/chat/completions',
    apiKey,
    input,
    defaultTimeoutMs: 20_000,
    allowResponseFormat: true,
  });
};

export const callGeminiAdapter: ProviderAdapterFn = async (input) => {
  if (input.isGeminiCompatible === false) {
    throw new ProviderCallError(
      'gemini',
      input.modelId,
      'Google AI Studio fallback is restricted strictly to Gemini model entries.',
      { status: 400 }
    );
  }
  const apiKey = getProviderApiKeyOrThrow('gemini', input.modelId);
  return postOpenAiCompatibleChat({
    provider: 'gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    apiKey,
    input,
    defaultTimeoutMs: 20_000,
    allowResponseFormat: true,
  });
};

export const callHuggingFaceAdapter: ProviderAdapterFn = async (input) => {
  const apiKey = getProviderApiKeyOrThrow('huggingface', input.modelId);
  // Strict bounded timeout so Hugging Face free inference never stalls the request
  const boundedTimeout = Math.min(input.timeoutMs ?? 15_000, 18_000);
  return postOpenAiCompatibleChat({
    provider: 'huggingface',
    endpoint: 'https://router.huggingface.co/v1/chat/completions',
    apiKey,
    input: {
      ...input,
      timeoutMs: boundedTimeout,
    },
    defaultTimeoutMs: 15_000,
    allowResponseFormat: false,
  });
};

export const PROVIDER_ADAPTERS: Record<AiProviderName, ProviderAdapterFn> = {
  openrouter: callOpenRouterAdapter,
  vercel_gateway: callVercelGatewayAdapter,
  gemini: callGeminiAdapter,
  huggingface: callHuggingFaceAdapter,
};
