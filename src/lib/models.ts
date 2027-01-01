import { inferConditionHint, inferConflictNote } from '@/lib/actionMeta';
import type { ActionItemMeta } from '@/types/audit';

export type ProviderId =
  | 'gemini'
  | 'claude'
  | 'openai'
  | 'deepseek'
  | 'meta/muse-ember-1.1:free'
  | 'nvidia/nemotron-3.5-super-vl:free'
  | 'nvidia/nemotron-3.5-lightning:free';

export interface ProviderModelConfig {
  id: ProviderId;
  label: string;
  primaryModel: string;
  fallbackModels: readonly string[];
  isFreeTier?: boolean;
  supportsResponseFormat?: boolean;
}

export const DEFAULT_PROVIDER: ProviderId = 'gemini';

/**
 * Main audit extraction & refinement model catalog.
 * Visualization-only models (Gemma 4 31B, Nemotron 3 Ultra, and OpenRouter Free)
 * are intentionally excluded here and reserved exclusively for `/api/visualize`.
 */
export const PROVIDER_MODELS: readonly ProviderModelConfig[] = [
  {
    id: 'gemini',
    label: 'Google Gemini 3.6 Flash',
    primaryModel: 'google/gemini-3.6-flash',
    fallbackModels: [
      'google/gemini-4-hydrogen',
      'google/gemini-3.8-flash',
      'meta/muse-ember-1.1:free',
      'nvidia/nemotron-3.5-super-vl:free',
    ],
    supportsResponseFormat: true,
  },
  {
    id: 'claude',
    label: 'Claude Sonnet 5',
    primaryModel: 'anthropic/claude-sonnet-5',
    fallbackModels: [
      'anthropic/claude-sonnet-5.5',
      'anthropic/claude-sonnet-4.5',
      'meta/muse-ember-1.1:free',
      'nvidia/nemotron-3.5-super-vl:free',
    ],
    supportsResponseFormat: true,
  },
  {
    id: 'openai',
    label: 'OpenAI GPT-5.5',
    primaryModel: 'openai/gpt-5.5',
    fallbackModels: [
      'openai/gpt-6-luna',
      'openai/gpt-6.3-astra',
      'meta/muse-ember-1.1:free',
      'nvidia/nemotron-3.5-super-vl:free',
    ],
    supportsResponseFormat: true,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek V3',
    primaryModel: 'deepseek/deepseek-chat',
    fallbackModels: [
      'deepseek/deepseek-v3.2',
      'deepseek/deepseek-chat-v3-0324',
      'meta/muse-ember-1.1:free',
      'nvidia/nemotron-3.5-super-vl:free',
    ],
    supportsResponseFormat: true,
  },
  {
    id: 'meta/muse-ember-1.1:free',
    label: 'Meta Muse Ember 1.1 (1.05M Free)',
    primaryModel: 'meta/muse-ember-1.1:free',
    fallbackModels: [
      'nvidia/nemotron-3.5-super-vl:free',
      'nvidia/nemotron-3.5-lightning:free',
    ],
    isFreeTier: true,
    supportsResponseFormat: true,
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl:free',
    label: 'NVIDIA Nemotron 3.5 Super VL (1M Free)',
    primaryModel: 'nvidia/nemotron-3.5-super-vl:free',
    fallbackModels: [
      'meta/muse-ember-1.1:free',
      'nvidia/nemotron-3.5-lightning:free',
    ],
    isFreeTier: true,
    supportsResponseFormat: true,
  },
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    label: 'NVIDIA Nemotron 3.5 Lightning (1M Free)',
    primaryModel: 'nvidia/nemotron-3.5-lightning:free',
    fallbackModels: [
      'nvidia/nemotron-3.5-super-vl:free',
      'meta/muse-ember-1.1:free',
    ],
    isFreeTier: true,
    supportsResponseFormat: false,
  },
] as const;

const PROVIDER_BY_ID: Record<ProviderId, ProviderModelConfig> = Object.fromEntries(
  PROVIDER_MODELS.map((entry) => [entry.id, entry])
) as Record<ProviderId, ProviderModelConfig>;

export const VISUALIZATION_MODELS = {
  nemotronUltra: 'nvidia/nemotron-3-ultra-550b-a55b:free',
  gemma4: 'google/gemma-4-31b-it:free',
  openrouterFallback: 'openrouter/free',
} as const;

const MODELS_WITHOUT_RESPONSE_FORMAT = new Set<string>([
  ...PROVIDER_MODELS.filter((m) => m.supportsResponseFormat === false).map((m) => m.primaryModel),
  VISUALIZATION_MODELS.nemotronUltra,
]);

const LEGACY_PROVIDER_ALIASES: Record<string, ProviderId> = {
  gemini: 'gemini',
  'google/gemini-2.5-flash': 'gemini',
  'google/gemini-2.0-flash': 'gemini',
  'google/gemini-2.5-pro-preview': 'gemini',
  'google/gemini-3.6-flash': 'gemini',
  'google/gemini-3.8-flash': 'gemini',
  'google/gemini-4-hydrogen': 'gemini',
  claude: 'claude',
  'anthropic/claude-3.5-sonnet': 'claude',
  'anthropic/claude-3-5-sonnet': 'claude',
  'anthropic/claude-3.7-sonnet': 'claude',
  'anthropic/claude-sonnet-4.5': 'claude',
  'anthropic/claude-sonnet-5': 'claude',
  'anthropic/claude-sonnet-5.5': 'claude',
  openai: 'openai',
  'openai/gpt-4o-mini': 'openai',
  'openai/gpt-4o': 'openai',
  'openai/gpt-5.5': 'openai',
  'openai/gpt-6-luna': 'openai',
  'openai/gpt-6.3-astra': 'openai',
  deepseek: 'deepseek',
  'deepseek/deepseek-chat': 'deepseek',
  'deepseek/deepseek-v3': 'deepseek',
  'deepseek/deepseek-v3.2': 'deepseek',
  'deepseek/deepseek-chat-v3-0324': 'deepseek',
  'meta/muse-ember-1.1:free': 'meta/muse-ember-1.1:free',
  'meta/muse-ember': 'meta/muse-ember-1.1:free',
  'muse-ember': 'meta/muse-ember-1.1:free',
  'muse-ember-1.1': 'meta/muse-ember-1.1:free',
  'nvidia/nemotron-3.5-super-vl:free': 'nvidia/nemotron-3.5-super-vl:free',
  'nvidia/nemotron-3.5-lightning:free': 'nvidia/nemotron-3.5-lightning:free',
  // Retired from main dropdown -> transparently normalize to fast active default
  'google/gemma-4-31b-it:free': DEFAULT_PROVIDER,
  'gemma-4-31b-it:free': DEFAULT_PROVIDER,
  'nvidia/nemotron-3-ultra-550b-a55b:free': DEFAULT_PROVIDER,
  'openrouter/free': DEFAULT_PROVIDER,
};

/** Normalizes any current, legacy, or retired provider string to a valid ProviderId. */
export function normalizeProvider(provider?: string | null): ProviderId {
  if (!provider || typeof provider !== 'string') {
    return DEFAULT_PROVIDER;
  }
  const normalized = provider.trim().toLowerCase();
  return LEGACY_PROVIDER_ALIASES[normalized] ?? DEFAULT_PROVIDER;
}

/** Returns the model configuration and ordered fallback chain for a main audit provider. */
export function getProviderModelConfig(provider?: string | null): ProviderModelConfig {
  const id = normalizeProvider(provider);
  return PROVIDER_BY_ID[id];
}

/** Returns deduplicated ordered OpenRouter model slugs: [primary, ...fallbacks]. */
export function getModelCandidateChain(provider?: string | null): string[] {
  const config = getProviderModelConfig(provider);
  return Array.from(new Set([config.primaryModel, ...config.fallbackModels]));
}

/** Returns false for OpenRouter endpoints known to reject `response_format: { type: 'json_object' }`. */
export function supportsJsonResponseFormat(modelSlug: string): boolean {
  return !MODELS_WITHOUT_RESPONSE_FORMAT.has(modelSlug);
}

const NON_LATIN_SCRIPT_RE = /[\u0900-\u0DFF\u0600-\u06FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/;

export interface VisualizationModelSelectionInput {
  summary: string;
  actionItems: string[];
  possibleActionItems?: string[];
  openQuestionsAndBlockers?: string[];
  detectedLanguages?: string[] | null;
  targetLanguage?: string;
  actionItemMeta?: ActionItemMeta[] | null;
}

export interface VisualizationModelSelectionResult {
  primaryModel: string;
  fallbackModels: string[];
  candidateChain: string[];
  reason: string;
}

/**
 * Restricted exclusively to the three visualization models:
 * - `nvidia/nemotron-3-ultra-550b-a55b:free` for complex / multi-branch / conflict-heavy reasoning
 * - `google/gemma-4-31b-it:free` for concise linear audits or non-English / multilingual scripts
 * - `openrouter/free` as the resilient third-tier router fallback
 */
export function selectOptimalVisualizationModel(
  input: VisualizationModelSelectionInput
): VisualizationModelSelectionResult {
  const actions = input.actionItems || [];
  const possible = input.possibleActionItems || [];
  const blockers = input.openQuestionsAndBlockers || [];
  const meta = input.actionItemMeta || [];

  const combinedText = [input.summary, ...actions, ...possible, ...blockers].join(' ');
  const hasNonEnglishScript = NON_LATIN_SCRIPT_RE.test(combinedText);
  const detectedLangs = (input.detectedLanguages || []).filter(Boolean);
  const isMultilingualOrNonEnglish =
    hasNonEnglishScript ||
    detectedLangs.length > 1 ||
    detectedLangs.some((l) => l.toLowerCase() !== 'english') ||
    Boolean(input.targetLanguage && !['english', 'same as input language'].includes(input.targetLanguage.toLowerCase()));

  const hasExplicitConflict =
    meta.some((m) => Boolean(m.conflictNote)) || Boolean(inferConflictNote(combinedText));
  const conditionalBranchCount =
    possible.length +
    meta.filter((m) => Boolean(m.conditionHint)).length +
    [...actions, ...possible].filter((item) => Boolean(inferConditionHint(item))).length;
  const totalItemCount = actions.length + possible.length + blockers.length;

  const isComplexReasoning =
    hasExplicitConflict ||
    blockers.length >= 2 ||
    conditionalBranchCount >= 2 ||
    totalItemCount >= 6;

  // Regional / multilingual concise audits route to Gemma 4 unless deep multi-branch conflict reasoning dominates
  if (isMultilingualOrNonEnglish && !hasExplicitConflict && totalItemCount < 7) {
    const primaryModel = VISUALIZATION_MODELS.gemma4;
    const fallbackModels = [VISUALIZATION_MODELS.nemotronUltra, VISUALIZATION_MODELS.openrouterFallback];
    return {
      primaryModel,
      fallbackModels,
      candidateChain: [primaryModel, ...fallbackModels],
      reason: 'Selected Gemma 4 31B for multilingual/non-English structured visualization clarity.',
    };
  }

  if (isComplexReasoning) {
    const primaryModel = VISUALIZATION_MODELS.nemotronUltra;
    const fallbackModels = [VISUALIZATION_MODELS.gemma4, VISUALIZATION_MODELS.openrouterFallback];
    return {
      primaryModel,
      fallbackModels,
      candidateChain: [primaryModel, ...fallbackModels],
      reason:
        'Selected Nemotron 3 Ultra 550B for complex multi-step reasoning across conflicts, conditional branches, and blockers.',
    };
  }

  const primaryModel = VISUALIZATION_MODELS.gemma4;
  const fallbackModels = [VISUALIZATION_MODELS.nemotronUltra, VISUALIZATION_MODELS.openrouterFallback];
  return {
    primaryModel,
    fallbackModels,
    candidateChain: [primaryModel, ...fallbackModels],
    reason: 'Selected Gemma 4 31B for concise, linear audit diagram synthesis.',
  };
}
