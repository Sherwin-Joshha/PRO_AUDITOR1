import {
  DEFAULT_PROVIDER,
  normalizeProvider,
  type ProviderId,
} from '@/lib/models';
import type { AuditInputProfile } from '@/lib/ai/profileInput';

export type AiProviderName =
  | 'openrouter'
  | 'vercel_gateway'
  | 'gemini'
  | 'huggingface';

export type FallbackProviderName = Exclude<AiProviderName, 'openrouter'>;

export interface FallbackTarget {
  provider: FallbackProviderName;
  modelId: string;
}

export interface AuditModelRegistryEntry {
  id: ProviderId;
  label: string;
  openrouter: string;
  openrouterFallbacks: readonly string[];
  fallbacks: readonly FallbackTarget[];
  isFreeTier?: boolean;
  supportsResponseFormat?: boolean;
  isGeminiCompatible?: boolean;
  maxTokens?: number;
  disableReasoning?: boolean;
}

/**
 * Single server-side registry mapping every main audit dropdown option to its
 * primary OpenRouter slug and ordered fallback chain:
 *   1. OpenRouter (primary)
 *   2. Vercel AI Gateway (first fallback)
 *   3. Google AI Studio (second fallback STRICTLY for Gemini entries)
 *   4. Hugging Face Inference Providers (final fallback)
 *
 * Visualization-only models (`google/gemma-4-31b-it:free`,
 * `nvidia/nemotron-3-ultra-550b-a55b:free`, `openrouter/free`) stay excluded
 * from the audit dropdown and `/api/extract`.
 */
export const AUDIT_MODEL_REGISTRY: Record<ProviderId, AuditModelRegistryEntry> = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini 3.6 Flash',
    openrouter: 'google/gemini-3.6-flash',
    openrouterFallbacks: [
      'google/gemini-4-hydrogen',
      'google/gemini-3.8-flash',
    ],
    fallbacks: [
      { provider: 'vercel_gateway', modelId: 'google/gemini-2.5-flash' },
      { provider: 'gemini', modelId: 'gemini-3.5-flash-lite' },
      { provider: 'huggingface', modelId: 'Qwen/Qwen2.5-72B-Instruct' },
    ],
    supportsResponseFormat: true,
    isGeminiCompatible: true,
    maxTokens: 1500,
    disableReasoning: true,
  },
  claude: {
    id: 'claude',
    label: 'Claude Sonnet 5',
    openrouter: 'anthropic/claude-sonnet-5',
    openrouterFallbacks: [
      'anthropic/claude-sonnet-5.5',
      'anthropic/claude-sonnet-4.5',
    ],
    fallbacks: [
      { provider: 'vercel_gateway', modelId: 'anthropic/claude-sonnet-4' },
      { provider: 'huggingface', modelId: 'Qwen/Qwen2.5-72B-Instruct' },
    ],
    supportsResponseFormat: true,
    maxTokens: 1200,
    disableReasoning: true,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI GPT-5.5',
    openrouter: 'openai/gpt-5.5',
    openrouterFallbacks: [
      'openai/gpt-6-luna',
      'openai/gpt-6.3-astra',
    ],
    fallbacks: [
      { provider: 'vercel_gateway', modelId: 'openai/gpt-4o-mini' },
      { provider: 'huggingface', modelId: 'Qwen/Qwen2.5-72B-Instruct' },
    ],
    supportsResponseFormat: true,
    maxTokens: 1500,
    disableReasoning: true,
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek V3',
    openrouter: 'deepseek/deepseek-chat',
    openrouterFallbacks: [
      'deepseek/deepseek-v3.2',
      'deepseek/deepseek-chat-v3-0324',
    ],
    fallbacks: [
      { provider: 'vercel_gateway', modelId: 'deepseek/deepseek-chat' },
      { provider: 'huggingface', modelId: 'deepseek-ai/DeepSeek-V3' },
    ],
    supportsResponseFormat: true,
    maxTokens: 1500,
    disableReasoning: true,
  },
  'meta/muse-ember-1.1:free': {
    id: 'meta/muse-ember-1.1:free',
    label: 'Meta Muse Ember 1.1 (1.05M Free)',
    openrouter: 'meta/muse-ember-1.1:free',
    openrouterFallbacks: [],
    fallbacks: [
      { provider: 'vercel_gateway', modelId: 'meta/llama-3.3-70b-instruct' },
      { provider: 'huggingface', modelId: 'meta-llama/Llama-3.3-70B-Instruct' },
    ],
    isFreeTier: true,
    supportsResponseFormat: true,
  },
  'nvidia/nemotron-3.5-super-vl:free': {
    id: 'nvidia/nemotron-3.5-super-vl:free',
    label: 'NVIDIA Nemotron 3.5 Super VL (1M Free)',
    openrouter: 'nvidia/nemotron-3.5-super-vl:free',
    openrouterFallbacks: [],
    fallbacks: [
      { provider: 'vercel_gateway', modelId: 'meta/llama-3.3-70b-instruct' },
      { provider: 'huggingface', modelId: 'meta-llama/Llama-3.3-70B-Instruct' },
    ],
    isFreeTier: true,
    supportsResponseFormat: true,
  },
  'nvidia/nemotron-3.5-lightning:free': {
    id: 'nvidia/nemotron-3.5-lightning:free',
    label: 'NVIDIA Nemotron 3.5 Lightning (1M Free)',
    openrouter: 'nvidia/nemotron-3.5-lightning:free',
    openrouterFallbacks: [],
    fallbacks: [
      { provider: 'vercel_gateway', modelId: 'meta/llama-3.3-70b-instruct' },
      { provider: 'huggingface', modelId: 'meta-llama/Llama-3.3-70B-Instruct' },
    ],
    isFreeTier: true,
    supportsResponseFormat: false,
  },
};

/** Resolves any dropdown provider key or legacy slug to its server registry entry. */
export function getAuditModelRegistryEntry(
  provider?: string | null
): AuditModelRegistryEntry {
  const id = normalizeProvider(provider ?? DEFAULT_PROVIDER);
  return AUDIT_MODEL_REGISTRY[id];
}

export interface AutoRouterCandidate {
  provider: AiProviderName;
  modelId: string;
  label: string;
  supportsResponseFormat?: boolean;
  disableReasoning?: boolean;
  isGeminiCompatible?: boolean;
  maxTokens?: number;
  fallbackTargets?: readonly FallbackTarget[];
}

const PROVIDER_ORDER: Record<AiProviderName, number> = {
  openrouter: 0,
  vercel_gateway: 1,
  gemini: 2,
  huggingface: 3,
};

/**
 * Expands a ranked Tier 5 candidate into its supported platform attempts
 * strictly ordered as OpenRouter -> Vercel AI Gateway -> Google AI Studio (Gemini only) -> Hugging Face.
 */
export function expandAutoRouterCandidateTargets(
  candidate: AutoRouterCandidate
): Array<{
  provider: AiProviderName;
  modelId: string;
  supportsResponseFormat?: boolean;
  disableReasoning?: boolean;
  isGeminiCompatible?: boolean;
  maxTokens?: number;
}> {
  const rawTargets: Array<{
    provider: AiProviderName;
    modelId: string;
    supportsResponseFormat?: boolean;
    disableReasoning?: boolean;
    isGeminiCompatible?: boolean;
    maxTokens?: number;
  }> = [
    {
      provider: candidate.provider,
      modelId: candidate.modelId,
      supportsResponseFormat: candidate.supportsResponseFormat,
      disableReasoning: candidate.disableReasoning,
      isGeminiCompatible:
        candidate.isGeminiCompatible ?? candidate.provider === 'gemini',
      maxTokens: candidate.maxTokens,
    },
    ...(candidate.fallbackTargets || [])
      .filter(
        (fb) => fb.provider !== 'gemini' || Boolean(candidate.isGeminiCompatible)
      )
      .map((fb) => ({
        provider: fb.provider,
        modelId: fb.modelId,
        supportsResponseFormat: fb.provider !== 'huggingface',
        disableReasoning: false,
        isGeminiCompatible:
          candidate.isGeminiCompatible ?? fb.provider === 'gemini',
        maxTokens: candidate.maxTokens,
      })),
  ];

  const deduped = new Map<string, (typeof rawTargets)[number]>();
  for (const target of rawTargets) {
    const key = `${target.provider}:${target.modelId}`;
    if (!deduped.has(key)) {
      deduped.set(key, target);
    }
  }

  return Array.from(deduped.values()).sort(
    (a, b) => PROVIDER_ORDER[a.provider] - PROVIDER_ORDER[b.provider]
  );
}

/**
 * Tier 5 Intelligent Auto-Router candidate pools ordered by profile strength.
 * Kept strictly separate from frontend dropdown options and `/api/visualize`.
 */
export const AUTO_ROUTER_POOLS: Record<
  AuditInputProfile,
  readonly AutoRouterCandidate[]
> = {
  multilingual: [
    {
      provider: 'openrouter',
      modelId: 'google/gemini-3.6-flash',
      label: 'Gemini 3.6 Flash Family',
      supportsResponseFormat: true,
      disableReasoning: true,
      isGeminiCompatible: true,
      maxTokens: 1500,
      fallbackTargets: [
        { provider: 'vercel_gateway', modelId: 'google/gemini-2.5-flash' },
        { provider: 'gemini', modelId: 'gemini-3.5-flash-lite' },
      ],
    },
    {
      provider: 'openrouter',
      modelId: 'nvidia/nemotron-3.5-super-vl:free',
      label: 'NVIDIA Nemotron 3.5 Super VL (OpenRouter Free)',
      supportsResponseFormat: true,
      maxTokens: 1500,
      fallbackTargets: [
        { provider: 'huggingface', modelId: 'Qwen/Qwen2.5-72B-Instruct' },
      ],
    },
    {
      provider: 'huggingface',
      modelId: 'Qwen/Qwen2.5-72B-Instruct',
      label: 'Qwen 2.5 72B Instruct (Hugging Face)',
      supportsResponseFormat: false,
      maxTokens: 1500,
    },
    {
      provider: 'openrouter',
      modelId: 'openrouter/free',
      label: 'OpenRouter Free Auto',
      supportsResponseFormat: false,
      maxTokens: 1500,
    },
  ],
  long_context: [
    {
      provider: 'openrouter',
      modelId: 'nvidia/nemotron-3.5-super-vl:free',
      label: 'NVIDIA Nemotron 3.5 Super VL 1M (OpenRouter Free)',
      supportsResponseFormat: true,
      maxTokens: 1500,
    },
    {
      provider: 'openrouter',
      modelId: 'google/gemini-3.6-flash',
      label: 'Gemini Flash 1M Family',
      supportsResponseFormat: true,
      disableReasoning: true,
      isGeminiCompatible: true,
      maxTokens: 1500,
      fallbackTargets: [
        { provider: 'vercel_gateway', modelId: 'google/gemini-2.5-flash' },
        { provider: 'gemini', modelId: 'gemini-3.5-flash-lite' },
      ],
    },
    {
      provider: 'openrouter',
      modelId: 'nvidia/nemotron-3.5-lightning:free',
      label: 'NVIDIA Nemotron 3.5 Lightning 1M (OpenRouter Free)',
      supportsResponseFormat: false,
      maxTokens: 1500,
    },
    {
      provider: 'openrouter',
      modelId: 'openrouter/free',
      label: 'OpenRouter Free Auto',
      supportsResponseFormat: false,
      maxTokens: 1500,
    },
  ],
  high_conflict_english: [
    {
      provider: 'openrouter',
      modelId: 'deepseek/deepseek-chat',
      label: 'DeepSeek V3 Family',
      supportsResponseFormat: true,
      disableReasoning: true,
      maxTokens: 1500,
      fallbackTargets: [
        { provider: 'vercel_gateway', modelId: 'deepseek/deepseek-chat' },
        { provider: 'huggingface', modelId: 'deepseek-ai/DeepSeek-V3' },
      ],
    },
    {
      provider: 'openrouter',
      modelId: 'meta/muse-ember-1.1:free',
      label: 'Meta / Llama Instruct Family',
      supportsResponseFormat: true,
      maxTokens: 1500,
      fallbackTargets: [
        { provider: 'vercel_gateway', modelId: 'meta/llama-3.3-70b-instruct' },
        { provider: 'huggingface', modelId: 'meta-llama/Llama-3.3-70B-Instruct' },
      ],
    },
    {
      provider: 'gemini',
      modelId: 'gemini-3.5-flash-lite',
      label: 'Gemini 3.5 Flash Lite (Google AI Studio)',
      supportsResponseFormat: true,
      isGeminiCompatible: true,
      maxTokens: 1500,
    },
    {
      provider: 'openrouter',
      modelId: 'openrouter/free',
      label: 'OpenRouter Free Auto',
      supportsResponseFormat: false,
      maxTokens: 1500,
    },
  ],
  standard: [
    {
      provider: 'openrouter',
      modelId: 'google/gemini-3.6-flash',
      label: 'Gemini Flash Family',
      supportsResponseFormat: true,
      disableReasoning: true,
      isGeminiCompatible: true,
      maxTokens: 1500,
      fallbackTargets: [
        { provider: 'vercel_gateway', modelId: 'google/gemini-2.5-flash' },
        { provider: 'gemini', modelId: 'gemini-3.5-flash-lite' },
      ],
    },
    {
      provider: 'openrouter',
      modelId: 'nvidia/nemotron-3.5-lightning:free',
      label: 'NVIDIA Nemotron 3.5 Lightning (OpenRouter Free)',
      supportsResponseFormat: false,
      maxTokens: 1500,
    },
    {
      provider: 'openrouter',
      modelId: 'deepseek/deepseek-chat',
      label: 'DeepSeek V3 Family',
      supportsResponseFormat: true,
      disableReasoning: true,
      maxTokens: 1500,
      fallbackTargets: [
        { provider: 'vercel_gateway', modelId: 'deepseek/deepseek-chat' },
        { provider: 'huggingface', modelId: 'deepseek-ai/DeepSeek-V3' },
      ],
    },
    {
      provider: 'openrouter',
      modelId: 'openrouter/free',
      label: 'OpenRouter Free Auto',
      supportsResponseFormat: false,
      maxTokens: 1500,
    },
  ],
};
