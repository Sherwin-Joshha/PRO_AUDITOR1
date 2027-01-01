import {
  AUTO_ROUTER_POOLS,
  expandAutoRouterCandidateTargets,
  getAuditModelRegistryEntry,
  type AiProviderName,
} from '@/lib/ai/modelRegistry';
import {
  profileAuditInput,
  type ProfileAuditInputResult,
  type ProfileRefinementInputResult,
} from '@/lib/ai/profileInput';
import {
  PROVIDER_ADAPTERS,
  PROVIDER_DISPLAY_NAMES,
  ProviderCallError,
  isProviderConfigured,
  type ProviderAdapterFn,
} from '@/lib/ai/providers';

export interface FailoverAttemptLog {
  provider: AiProviderName;
  modelId: string;
  reason: string;
  status?: number;
  tier?: 'direct' | 'auto_router';
}

export class ProviderBadRequestError extends Error {
  constructor(
    public readonly provider: AiProviderName,
    message: string
  ) {
    super(message);
    this.name = 'ProviderBadRequestError';
  }
}

export class NoConfiguredProvidersError extends Error {
  constructor(message = 'No AI provider API keys are configured on the server.') {
    super(message);
    this.name = 'NoConfiguredProvidersError';
  }
}

export class AllProvidersFailedError extends Error {
  constructor(
    message: string,
    public readonly attempts: FailoverAttemptLog[],
    public readonly statusCode: 429 | 503 = 503,
    public readonly lastErrorWasValidation = false
  ) {
    super(message);
    this.name = 'AllProvidersFailedError';
  }
}

export interface ExecuteWithFallbackParams<T = string> {
  modelKey?: string | null;
  selectedModelId?: string | null;
  operation?: 'extract' | 'refine' | 'normalize';
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  responseFormat?: 'json_object' | null;
  /** Optional metadata / precomputed profile used by Tier 5 Intelligent Auto-Router. */
  rawText?: string;
  wordCount?: number;
  detectedLanguages?: string[];
  outputLanguage?: string;
  profileResult?: ProfileAuditInputResult | ProfileRefinementInputResult;
  attemptedPairs?: Set<string>;
  enableAutoRouter?: boolean;
  /** Optional parser/validator run on provider text; if it throws, fails over cleanly. */
  parseOutput?: (text: string) => T;
  validateOutput?: (text: string) => T;
  /** Optional dependency injection overrides for deterministic testing. */
  adapters?: Partial<Record<AiProviderName, ProviderAdapterFn>>;
  isConfiguredFn?: (provider: AiProviderName) => boolean;
}

export interface ExecuteWithFallbackResult<T = string> {
  data: T;
  parsedData: T;
  text: string;
  providerUsed: AiProviderName;
  modelUsed: string;
  attempts: FailoverAttemptLog[];
  wasAutoRouted: boolean;
  originalModelRequested: string;
  autoRouteReason: string | null;
}

interface CandidateTarget {
  provider: AiProviderName;
  modelId: string;
  supportsResponseFormat?: boolean;
  disableReasoning?: boolean;
  fallbackModels?: readonly string[];
  isGeminiCompatible?: boolean;
  maxTokens?: number;
}

const MAX_AUTO_ROUTER_CANDIDATES = 4;
const MAX_AUTO_ROUTER_TARGET_ATTEMPTS = 10;
const AUTO_ROUTER_TIMEOUT_MS = 15_000;

function isFailoverStatusCode(status?: number): boolean {
  return (
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404 ||
    status === 429 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

function describeFailure(err: ProviderCallError): string {
  if (err.options.isTimeout) return 'timeout';
  if (err.options.isNetworkError) return 'network_error';
  if (typeof err.options.status === 'number') return String(err.options.status);
  return 'error';
}

async function runSingleCandidate<T>(params: {
  target: CandidateTarget;
  adapter: ProviderAdapterFn;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens: number;
  timeoutMs: number;
  tier: 'direct' | 'auto_router';
  nextLabel?: string;
  attemptLogs: FailoverAttemptLog[];
  parseOutput?: (text: string) => T;
}): Promise<{
  ok: true;
  data: T;
  text: string;
  providerUsed: AiProviderName;
  modelUsed: string;
} | {
  ok: false;
  lastWasValidation: boolean;
  fatalError?: unknown;
}> {
  const {
    target,
    adapter,
    systemPrompt,
    userPrompt,
    maxTokens: initialMaxTokens,
    timeoutMs,
    tier,
    nextLabel,
    attemptLogs,
    parseOutput,
  } = params;

  let maxTokens = initialMaxTokens;
  let activeTemperature = params.temperature;
  let activeSupportsResponseFormat = target.supportsResponseFormat;
  let activeDisableReasoning = target.disableReasoning;
  const logPrefix = tier === 'direct' ? '[AI Fallback]' : '[AI Auto-Router]';

  for (let budgetAttempt = 0; budgetAttempt < 2; budgetAttempt++) {
    try {
      const result = await adapter({
        systemPrompt,
        userPrompt,
        modelId: target.modelId,
        temperature: activeTemperature,
        maxTokens,
        timeoutMs,
        supportsResponseFormat: activeSupportsResponseFormat,
        disableReasoning: activeDisableReasoning,
        fallbackModels: target.fallbackModels,
        isGeminiCompatible: target.isGeminiCompatible,
      });

      try {
        const parsed = parseOutput
          ? parseOutput(result.text)
          : (result.text as unknown as T);
        return {
          ok: true,
          data: parsed,
          text: result.text,
          providerUsed: result.providerUsed,
          modelUsed: result.modelUsed,
        };
      } catch (parseErr: unknown) {
        const parseMsg =
          parseErr instanceof Error ? parseErr.message : 'Invalid JSON output';
        attemptLogs.push({
          provider: target.provider,
          modelId: target.modelId,
          reason: parseMsg,
          status: 422,
          tier,
        });
        console.warn(
          nextLabel
            ? `${logPrefix} ${target.provider}:${target.modelId} failed (invalid JSON) -> trying ${nextLabel}`
            : `${logPrefix} ${target.provider}:${target.modelId} failed (invalid JSON); no further candidates in this tier.`
        );
        return { ok: false, lastWasValidation: true };
      }
    } catch (err: unknown) {
      const isProviderErr =
        err instanceof ProviderCallError ||
        (Boolean(err) &&
          typeof err === 'object' &&
          (err as { name?: unknown }).name === 'ProviderCallError');
      if (isProviderErr) {
        const providerErr = err as ProviderCallError;
        const status = providerErr.options?.status;

        // Strip unsupported optional capability flags once before failing over
        if (status === 400 && budgetAttempt === 0) {
          const lowerErr = providerErr.message.toLowerCase();
          if (activeDisableReasoning && lowerErr.includes('reasoning')) {
            activeDisableReasoning = false;
            continue;
          }
          if (activeSupportsResponseFormat !== false && lowerErr.includes('response_format')) {
            activeSupportsResponseFormat = false;
            continue;
          }
          if (activeTemperature === 0 && lowerErr.includes('temperature')) {
            activeTemperature = 0.1;
            continue;
          }
        }

        // Strictly do NOT fall back on HTTP 400 Bad Request from client/prompt payload in direct tiers
        if (status === 400) {
          if (tier === 'direct') {
            return {
              ok: false,
              lastWasValidation: false,
              fatalError: new ProviderBadRequestError(target.provider, providerErr.message),
            };
          }
          attemptLogs.push({
            provider: target.provider,
            modelId: target.modelId,
            reason: providerErr.message,
            status,
            tier,
          });
          console.warn(
            nextLabel
              ? `${logPrefix} ${target.provider}:${target.modelId} returned 400 -> trying ${nextLabel}`
              : `${logPrefix} ${target.provider}:${target.modelId} returned 400; tier exhausted.`
          );
          return { ok: false, lastWasValidation: false };
        }

        // Clamp OpenRouter 402 max_tokens once if an affordable budget >= 850 is reported
        if (
          target.provider === 'openrouter' &&
          status === 402 &&
          budgetAttempt === 0
        ) {
          const affordMatch = providerErr.message.match(/can only afford\s+(\d+)/i);
          const affordable = affordMatch ? parseInt(affordMatch[1], 10) : 0;
          if (affordable >= 850 && maxTokens > affordable) {
            maxTokens = Math.max(800, affordable - 80);
            continue;
          }
        }

        if (providerErr.options?.isMissingKey) {
          return { ok: false, lastWasValidation: false };
        }

        const eligible =
          isFailoverStatusCode(status) ||
          Boolean(providerErr.options?.isTimeout) ||
          Boolean(providerErr.options?.isNetworkError);

        const codeTag = describeFailure(providerErr);
        attemptLogs.push({
          provider: target.provider,
          modelId: target.modelId,
          reason: providerErr.message,
          status,
          tier,
        });

        if (!eligible) {
          return { ok: false, lastWasValidation: false, fatalError: providerErr };
        }

        console.warn(
          nextLabel
            ? `${logPrefix} ${target.provider} failed (${codeTag}) -> trying ${nextLabel}`
            : `${logPrefix} ${target.provider} failed (${codeTag}); tier exhausted.`
        );
        return { ok: false, lastWasValidation: false };
      }

      const msg = err instanceof Error ? err.message : 'Unknown provider error';
      attemptLogs.push({
        provider: target.provider,
        modelId: target.modelId,
        reason: msg,
        tier,
      });
      if (nextLabel) {
        console.warn(`${logPrefix} ${target.provider} failed (error) -> trying ${nextLabel}`);
        return { ok: false, lastWasValidation: false };
      }
      return { ok: false, lastWasValidation: false, fatalError: err };
    }
  }

  return { ok: false, lastWasValidation: false };
}

/**
 * Executes an LLM completion with strict 4-tier direct failover followed by
 * Tier 5 Intelligent Auto-Router when all direct tiers fail due to quota/rate-limit/transient errors:
 *   1. OpenRouter (primary)
 *   2. Vercel AI Gateway
 *   3. Google AI Studio (strictly for Gemini-compatible entries)
 *   4. Hugging Face Inference Providers
 *   5. Intelligent Auto-Router across profile-ranked OpenRouter / Gateway / Studio / HF candidates
 */
export async function executeWithFallback<T = string>(
  params: ExecuteWithFallbackParams<T>
): Promise<ExecuteWithFallbackResult<T>> {
  const effectiveModelKey = params.modelKey ?? params.selectedModelId;
  const effectiveParseOutput = params.parseOutput ?? params.validateOutput;
  const operation = params.operation ?? 'extract';
  const entry = getAuditModelRegistryEntry(effectiveModelKey);
  const checkConfigured = params.isConfiguredFn ?? isProviderConfigured;
  const adapters: Record<AiProviderName, ProviderAdapterFn> = {
    openrouter: params.adapters?.openrouter ?? PROVIDER_ADAPTERS.openrouter,
    vercel_gateway: params.adapters?.vercel_gateway ?? PROVIDER_ADAPTERS.vercel_gateway,
    gemini: params.adapters?.gemini ?? PROVIDER_ADAPTERS.gemini,
    huggingface: params.adapters?.huggingface ?? PROVIDER_ADAPTERS.huggingface,
  };

  const forceJsonObject = params.responseFormat === 'json_object';

  // Build strict candidate sequence: OpenRouter -> ordered compatible fallbacks
  const orderedTargets: CandidateTarget[] = [
    {
      provider: 'openrouter',
      modelId: entry.openrouter,
      supportsResponseFormat: forceJsonObject ? true : entry.supportsResponseFormat,
      disableReasoning: entry.disableReasoning,
      fallbackModels: [entry.openrouter, ...entry.openrouterFallbacks],
      isGeminiCompatible: entry.isGeminiCompatible,
      maxTokens: entry.maxTokens,
    },
    ...entry.fallbacks
      .filter((fb) => fb.provider !== 'gemini' || Boolean(entry.isGeminiCompatible))
      .map((fb) => ({
        provider: fb.provider,
        modelId: fb.modelId,
        supportsResponseFormat: fb.provider !== 'huggingface',
        disableReasoning: false,
        isGeminiCompatible: entry.isGeminiCompatible,
        maxTokens: entry.maxTokens,
      })),
  ];

  // Skip providers whose API keys are missing/blank without crashing startup
  const configuredTargets = orderedTargets.filter((target) =>
    checkConfigured(target.provider)
  );

  const attemptLogs: FailoverAttemptLog[] = [];
  const attemptedPairs = new Set<string>(params.attemptedPairs);
  const authInvalidProviders = new Set<AiProviderName>();
  let lastWasValidation = false;

  const PER_PROVIDER_DEFAULT_TIMEOUT: Record<AiProviderName, number> = {
    openrouter: 15_000,
    vercel_gateway: 20_000,
    gemini: 20_000,
    huggingface: 15_000,
  };

  // --- Tiers 1-4: Direct Provider Failover ---
  for (let i = 0; i < configuredTargets.length; i++) {
    const target = configuredTargets[i];
    const nextTarget = configuredTargets[i + 1];

    attemptedPairs.add(`${target.provider}:${target.modelId}`);
    if (target.provider === 'openrouter' && target.fallbackModels) {
      for (const fm of target.fallbackModels) {
        attemptedPairs.add(`openrouter:${fm}`);
      }
    }

    const outcome = await runSingleCandidate({
      target,
      adapter: adapters[target.provider],
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      temperature: params.temperature,
      maxTokens: params.maxTokens ?? target.maxTokens ?? 1500,
      timeoutMs: params.timeoutMs ?? PER_PROVIDER_DEFAULT_TIMEOUT[target.provider],
      tier: 'direct',
      nextLabel: nextTarget?.provider,
      attemptLogs,
      parseOutput: effectiveParseOutput,
    });

    if ('data' in outcome) {
      return {
        data: outcome.data,
        parsedData: outcome.data,
        text: outcome.text,
        providerUsed: outcome.providerUsed,
        modelUsed: outcome.modelUsed,
        attempts: attemptLogs,
        wasAutoRouted: false,
        originalModelRequested: entry.label,
        autoRouteReason: null,
      };
    } else {
      if (outcome.fatalError) {
        throw outcome.fatalError;
      }
      lastWasValidation = outcome.lastWasValidation;
    }
    const lastLog = attemptLogs[attemptLogs.length - 1];
    if (lastLog?.status === 401) {
      authInvalidProviders.add(target.provider);
    }
  }

  // --- Tier 5: Intelligent Auto-Router Emergency Failover ---
  if (params.enableAutoRouter !== false) {
    const profileSourceText = params.rawText ?? params.userPrompt;
    const computedWordCount =
      params.wordCount ??
      (profileSourceText ? profileSourceText.split(/\s+/).filter(Boolean).length : 0);

    const profileResult =
      params.profileResult ??
      profileAuditInput({
        rawText: profileSourceText,
        wordCount: computedWordCount,
        detectedLanguages: params.detectedLanguages,
        outputLanguage: params.outputLanguage,
      });

    // Up to 4 ranked candidates, expanded per candidate in strict OpenRouter -> Vercel -> Gemini -> HF order
    const expandedPoolTargets = AUTO_ROUTER_POOLS[profileResult.profile]
      .slice(0, MAX_AUTO_ROUTER_CANDIDATES)
      .flatMap((candidate) => expandAutoRouterCandidateTargets(candidate))
      .filter((target) => {
        if (!checkConfigured(target.provider)) return false;
        if (authInvalidProviders.has(target.provider)) return false;
        return !attemptedPairs.has(`${target.provider}:${target.modelId}`);
      })
      .slice(0, MAX_AUTO_ROUTER_TARGET_ATTEMPTS);

    for (let i = 0; i < expandedPoolTargets.length; i++) {
      const target = expandedPoolTargets[i];
      const nextTarget = expandedPoolTargets[i + 1];
      attemptedPairs.add(`${target.provider}:${target.modelId}`);

      const outcome = await runSingleCandidate({
        target: {
          provider: target.provider,
          modelId: target.modelId,
          supportsResponseFormat:
            target.provider === 'huggingface'
              ? false
              : forceJsonObject
              ? true
              : target.supportsResponseFormat,
          disableReasoning: target.disableReasoning,
          isGeminiCompatible:
            target.isGeminiCompatible ?? target.provider === 'gemini',
          maxTokens: target.maxTokens,
        },
        adapter: adapters[target.provider],
        systemPrompt: params.systemPrompt,
        userPrompt: params.userPrompt,
        temperature: params.temperature ?? 0.0,
        maxTokens: params.maxTokens ?? target.maxTokens ?? 1500,
        timeoutMs: Math.min(params.timeoutMs ?? AUTO_ROUTER_TIMEOUT_MS, AUTO_ROUTER_TIMEOUT_MS),
        tier: 'auto_router',
        nextLabel: nextTarget
          ? `${nextTarget.provider}:${nextTarget.modelId}`
          : undefined,
        attemptLogs,
        parseOutput: effectiveParseOutput,
      });

      if ('data' in outcome) {
        const logPrefix =
          operation === 'refine' ? '[AI Refine Auto-Router]' : '[AI Auto-Router]';
        const logVerb =
          operation === 'refine' ? 'Direct tiers exhausted' : 'All direct tiers exhausted';
        console.warn(
          `${logPrefix} ${logVerb} for ${entry.label}. Profile=${profileResult.profile}. Succeeded via ${outcome.providerUsed}:${outcome.modelUsed}.`
        );
        return {
          data: outcome.data,
          parsedData: outcome.data,
          text: outcome.text,
          providerUsed: outcome.providerUsed,
          modelUsed: outcome.modelUsed,
          attempts: attemptLogs,
          wasAutoRouted: true,
          originalModelRequested: entry.label,
          autoRouteReason: profileResult.reason,
        };
      } else {
        if (outcome.fatalError) {
          throw outcome.fatalError;
        }
        lastWasValidation = outcome.lastWasValidation;
      }
      const lastLog = attemptLogs[attemptLogs.length - 1];
      if (lastLog?.status === 401) {
        authInvalidProviders.add(target.provider);
      }
    }
  }

  if (attemptLogs.length === 0) {
    throw new NoConfiguredProvidersError(
      'No AI provider API keys are configured. Add OPENROUTER_API_KEY (or fallback provider keys) to your server environment.'
    );
  }

  const allRateLimited =
    attemptLogs.length > 0 && attemptLogs.every((a) => a.status === 429);
  const summaryNames = attemptLogs
    .map((a) => `${PROVIDER_DISPLAY_NAMES[a.provider]} (${a.status ?? a.reason})`)
    .join(', ');

  throw new AllProvidersFailedError(
    `All configured AI providers failed for ${entry.label}: ${summaryNames}`,
    attemptLogs,
    allRateLimited ? 429 : 503,
    lastWasValidation
  );
}
