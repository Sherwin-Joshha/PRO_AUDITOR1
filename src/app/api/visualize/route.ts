import { NextRequest, NextResponse } from 'next/server';
import OpenAI from 'openai';
import { z } from 'zod';
import { auth } from '@clerk/nextjs/server';
import { db, ensureSchemaReady, withDbRetry } from '@/db';
import { auditHistory } from '@/db/schema';
import { and, eq } from 'drizzle-orm';
import { EnvConfigError, getEnvVar, requireEnvVar } from '@/lib/env';
import {
  extractAssistantText,
  parseJsonResilient,
  safeJsonStringify,
} from '@/lib/llmJson';
import {
  selectOptimalVisualizationModel,
  supportsJsonResponseFormat,
} from '@/lib/models';
import {
  buildDeterministicVisualizationSpec,
  normalizeVisualizationSpec,
  visualizationPreferenceSchema,
} from '@/lib/visualization';
import type { ActionItemMeta, SpeakerSegment, VisualizationSpec } from '@/types/audit';

export const runtime = 'nodejs';

const speakerSegmentSchema = z.object({
  speaker: z.string(),
  language: z.string().optional(),
  text: z.string(),
  timestamp: z.string().optional(),
});

const tolerantMetaSchema = z.object({
  text: z.string(),
  owner: z.string().nullable().optional(),
  priority: z.enum(['High', 'Medium', 'Low']).nullable().optional(),
  dueHint: z.string().nullable().optional(),
  conflictNote: z.string().nullable().optional(),
  conditionHint: z.string().nullable().optional(),
  refinedNote: z.string().nullable().optional(),
});

const visualizeRequestSchema = z.object({
  summary: z.string().min(1),
  action_items: z.array(z.string()).optional(),
  actionItems: z.array(z.string()).optional(),
  possible_action_items: z.array(z.string()).optional(),
  possibleActionItems: z.array(z.string()).optional(),
  open_questions_and_blockers: z.array(z.string()).optional(),
  openQuestionsAndBlockers: z.array(z.string()).optional(),
  targetLanguage: z.string().optional().default('English'),
  detectedLanguages: z.array(z.string()).nullable().optional(),
  speakerSegments: z.array(speakerSegmentSchema).nullable().optional(),
  actionItemMeta: z.array(tolerantMetaSchema).nullable().optional(),
  sentiment: z.string().optional(),
  confidence_score: z.number().optional(),
  visualizationMode: visualizationPreferenceSchema.optional().default('auto'),
  auditId: z.union([z.string(), z.number()]).nullable().optional(),
});

function getOpenRouterClient(): OpenAI {
  const apiKey = requireEnvVar('OPENROUTER_API_KEY');
  return new OpenAI({
    baseURL: 'https://openrouter.ai/api/v1',
    apiKey,
    timeout: 22_000,
    maxRetries: 0,
    defaultHeaders: {
      'HTTP-Referer': getEnvVar('NEXT_PUBLIC_APP_URL') || 'http://localhost:3000',
      'X-Title': 'Pro Auditor Visualization',
    },
  });
}

function cleanActionMeta(
  rawMeta?: z.infer<typeof tolerantMetaSchema>[] | null
): ActionItemMeta[] | null {
  if (!Array.isArray(rawMeta)) return null;
  return rawMeta.map((item) => ({
    text: item.text,
    ...(item.owner ? { owner: item.owner } : {}),
    ...(item.priority ? { priority: item.priority } : {}),
    ...(item.dueHint ? { dueHint: item.dueHint } : {}),
    ...(item.conflictNote ? { conflictNote: item.conflictNote } : {}),
    ...(item.conditionHint ? { conditionHint: item.conditionHint } : {}),
    ...(item.refinedNote ? { refinedNote: item.refinedNote } : {}),
  }));
}

function normalizeVisualizeJsonPayload(parsed: unknown): Record<string, unknown> {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SyntaxError('Visualization model returned non-object JSON.');
  }
  const obj = parsed as Record<string, unknown>;
  const rawMode =
    typeof obj.selectedMode === 'string'
      ? obj.selectedMode.trim().toLowerCase()
      : typeof obj.selected_visualization_mode === 'string'
      ? obj.selected_visualization_mode.trim().toLowerCase()
      : '';
  const selectedMode =
    rawMode === 'flowchart' || rawMode === 'hierarchy' || rawMode === 'flow' || rawMode === 'matrix'
      ? rawMode
      : undefined;
  const rationale =
    typeof obj.rationale === 'string' && obj.rationale.trim()
      ? obj.rationale.trim()
      : typeof obj.visualization_rationale === 'string' && obj.visualization_rationale.trim()
      ? obj.visualization_rationale.trim()
      : undefined;
  const mermaidCode =
    typeof obj.mermaidCode === 'string' && obj.mermaidCode.trim()
      ? obj.mermaidCode.trim()
      : typeof obj.flowchart_mermaid === 'string' && obj.flowchart_mermaid.trim()
      ? obj.flowchart_mermaid.trim()
      : undefined;

  return {
    ...obj,
    selectedMode,
    rationale,
    mermaidCode,
  };
}

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const parsed = visualizeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid visualization request payload', details: parsed.error.message },
        { status: 400 }
      );
    }

    const reqData = parsed.data;
    const actionItems = reqData.action_items ?? reqData.actionItems ?? [];
    const possibleActionItems = reqData.possible_action_items ?? reqData.possibleActionItems ?? [];
    const openQuestions = reqData.open_questions_and_blockers ?? reqData.openQuestionsAndBlockers ?? [];
    const cleanedMeta = cleanActionMeta(reqData.actionItemMeta);
    const speakers: SpeakerSegment[] | null = reqData.speakerSegments ?? null;
    const requestedMode = reqData.visualizationMode ?? 'auto';

    // Select exclusively from the 3 visualization-dedicated OpenRouter models
    const modelSelection = selectOptimalVisualizationModel({
      summary: reqData.summary,
      actionItems,
      possibleActionItems,
      openQuestionsAndBlockers: openQuestions,
      detectedLanguages: reqData.detectedLanguages,
      targetLanguage: reqData.targetLanguage,
      actionItemMeta: cleanedMeta,
    });

    const fallbackBuildInput = {
      summary: reqData.summary,
      actionItems,
      possibleActionItems,
      sentiment: reqData.sentiment,
      confidenceScore: reqData.confidence_score,
      actionItemMeta: cleanedMeta,
      speakerSegments: speakers,
      requestedMode,
      rawText: openQuestions.join(' '),
    };

    const systemPrompt = `You are a structured audit visualization architect.
Given an already-extracted audit report (executive summary, confirmed action items, possible decision branches, and open questions/blockers), synthesize the clearest visual diagram specification.

OUTPUT LANGUAGE: Write node labels and rationale in ${reqData.targetLanguage || 'English'}.
${
  requestedMode === 'auto'
    ? 'Select the single most optimal `selectedMode`: "flowchart" (sequential steps/conflicts/decisions), "hierarchy" (priority/topic grouping), "flow" (multi-stage triage to outcomes), or "matrix" (multi-speaker or owner/priority comparison).'
    : `Set \`selectedMode\` to "${requestedMode}".`
}

MERMAID SYNTAX RULE:
- \`mermaidCode\` MUST begin with \`flowchart TD\` or \`flowchart LR\`.
- Always wrap node labels in double quotes, e.g. \`S["Executive Summary"] --> A1["Action 1"]\`.
- Avoid raw parentheses, brackets, quotes, or HTML tags inside node label text.
- Connect the core summary node to confirmed action items, conflicting decision branches (from possible_action_items), and any open questions/blockers.

Return ONLY valid JSON without markdown code fences matching:
{
  "selectedMode": "flowchart | hierarchy | flow | matrix",
  "rationale": "1-sentence explanation why this layout best fits the audit structure",
  "mermaidCode": "valid Mermaid flowchart TD or LR string"
}`;

    const userContent = JSON.stringify({
      summary: reqData.summary,
      action_items: actionItems,
      possible_action_items: possibleActionItems,
      open_questions_and_blockers: openQuestions,
      action_item_meta: cleanedMeta ?? undefined,
      speakers: speakers ? Array.from(new Set(speakers.map((s) => s.speaker))) : undefined,
      targetLanguage: reqData.targetLanguage,
    });

    let finalSpec: VisualizationSpec | null = null;
    let modelUsed = modelSelection.primaryModel;
    let usedFallback = false;
    let fallbackReason: string | undefined;

    let attempts = 0;
    const candidateChain = modelSelection.candidateChain;
    const maxAttempts = candidateChain.length + 1;
    let cursor = 0;
    let forceDisableResponseFormat = false;
    let maxTokensOverride: number | null = null;

    while (attempts < maxAttempts && !finalSpec) {
      const selectedModel = candidateChain[Math.min(cursor, candidateChain.length - 1)];
      const useResponseFormat = !forceDisableResponseFormat && supportsJsonResponseFormat(selectedModel);
      const requestedMaxTokens = maxTokensOverride ?? 1400;
      maxTokensOverride = null;
      attempts++;

      try {
        const openai = getOpenRouterClient();
        const response = await openai.chat.completions.create({
          model: selectedModel,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
          ...(useResponseFormat ? { response_format: { type: 'json_object' } } : {}),
          max_tokens: requestedMaxTokens,
        });

        const text = extractAssistantText(response);
        if (!text.trim()) {
          throw new SyntaxError(`Model ${selectedModel} returned empty visualization response.`);
        }

        const rawParsed = parseJsonResilient(text);
        const normalized = normalizeVisualizeJsonPayload(rawParsed);
        const merged = normalizeVisualizationSpec(normalized, fallbackBuildInput);

        finalSpec = {
          ...merged,
          modelUsed: selectedModel,
          selectionReason: modelSelection.reason,
          isStale: false,
        };
        modelUsed = selectedModel;
      } catch (err: unknown) {
        if (err instanceof EnvConfigError) {
          fallbackReason = err.message;
          break;
        }
        const apiError = err as { status?: number; message?: string };
        const status = apiError?.status;
        const message = String(apiError?.message || 'Visualization error');

        if (status === 401 || status === 403) {
          return NextResponse.json(
            {
              error: 'OpenRouter rejected API credentials. Verify OPENROUTER_API_KEY in .env.local.',
              details: message,
            },
            { status }
          );
        }

        if (status === 400 && message.toLowerCase().includes('response_format')) {
          forceDisableResponseFormat = true;
        }

        const affordMatch = status === 402 ? message.match(/can only afford\s+(\d+)/i) : null;
        const affordableTokens = affordMatch ? parseInt(affordMatch[1], 10) : 0;
        if (affordableTokens >= 700 && requestedMaxTokens > affordableTokens) {
          maxTokensOverride = Math.max(650, affordableTokens - 80);
          continue;
        }

        console.warn(`[visualize] Attempt ${attempts}/${maxAttempts} failed for ${selectedModel}:`, message);
        fallbackReason = message;
        cursor++;
      }
    }

    // Deterministic fallback if all 3 visualization models failed or API key is unavailable
    if (!finalSpec) {
      usedFallback = true;
      modelUsed = 'deterministic-fallback';
      const deterministic = buildDeterministicVisualizationSpec(fallbackBuildInput);
      finalSpec = {
        ...deterministic,
        modelUsed,
        selectionReason: `${modelSelection.reason} Built deterministically after upstream fallback.`,
        isStale: false,
      };
    }

    // Persist generated visualization to Turso SQLite if auditId is supplied
    if (reqData.auditId !== undefined && reqData.auditId !== null) {
      const numericId =
        typeof reqData.auditId === 'number'
          ? reqData.auditId
          : parseInt(String(reqData.auditId), 10);

      if (!Number.isNaN(numericId)) {
        try {
          await withDbRetry(async () => {
            await ensureSchemaReady();
            await db
              .update(auditHistory)
              .set({
                flowchartMermaid: finalSpec.mermaidCode,
                visualizationSpec: safeJsonStringify(finalSpec, '{}'),
              })
              .where(and(eq(auditHistory.id, numericId), eq(auditHistory.userId, userId)));
          });
        } catch (dbErr) {
          console.warn('[visualize] Non-fatal DB persistence warning:', dbErr);
        }
      }
    }

    return NextResponse.json(
      {
        data: {
          visualizationSpec: finalSpec,
          flowchartMermaid: finalSpec.mermaidCode,
          modelUsed,
          selectionReason: modelSelection.reason,
          fallback: usedFallback,
          ...(fallbackReason && usedFallback ? { fallbackReason } : {}),
        },
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    const details = err instanceof Error ? err.message : undefined;
    console.error('POST /api/visualize Error:', err);
    return NextResponse.json({ error: 'Failed to generate visualization', details }, { status: 500 });
  }
}
