import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth, currentUser } from '@clerk/nextjs/server';
import { db, ensureSchemaReady, isTransientDbError, withDbRetry } from '@/db';
import { users, auditHistory } from '@/db/schema';
import { eq, and, sql } from 'drizzle-orm';
import { EnvConfigError } from '@/lib/env';
import {
  parseJsonResilient,
  safeJsonStringify,
  toStringArray,
} from '@/lib/llmJson';
import {
  safeJsonParse,
  type ActionItemMeta,
  type RefinementAction,
  type RefinementOperation,
  type SpeakerSegment,
  type TranscriptTurn,
} from '@/types/audit';
import { buildSnapshotFromAuditFields } from '@/lib/refinementDiff';
import { DEFAULT_PROVIDER } from '@/lib/models';
import {
  AllProvidersFailedError,
  NoConfiguredProvidersError,
  ProviderBadRequestError,
  executeWithFallback,
} from '@/lib/ai/executeWithFallback';
import {
  SAME_AS_INPUT_LANGUAGE,
  detectLanguagesFromText,
  mergeDetectedLanguages,
} from '@/lib/language';
import { resolveActionItemMeta } from '@/lib/actionMeta';
import { buildDeterministicAuditFallback } from '@/lib/fallbackExtract';
import { preprocessAuditInput } from '@/lib/ai/preprocessInput';
import { profileRefinementInput } from '@/lib/ai/profileInput';
import {
  CHUNKING_WORD_THRESHOLD,
  CHUNK_CONCURRENCY_LIMIT,
  buildOverlappingChunks,
  mergeChunkAuditResults,
  runWithConcurrencyLimit,
  type ChunkAuditPayload,
} from '@/lib/ai/chunkedExtract';
import {
  verifyAuditGrounding,
  type GroundedItemInput,
  type VerifiedGroundedItem,
} from '@/lib/ai/verifyGrounding';

export const runtime = 'nodejs';

const speakerSegmentSchema = z.object({
  speaker: z.string(),
  language: z.string().optional(),
  text: z.string(),
  timestamp: z.string().optional(),
});

const actionItemMetaSchema = z.object({
  id: z.string().nullable().optional(),
  text: z.string(),
  owner: z.string().nullable().optional(),
  priority: z.enum(['High', 'Medium', 'Low']).nullable().optional(),
  dueHint: z.string().nullable().optional(),
  conflictNote: z.string().nullable().optional(),
  conditionHint: z.string().nullable().optional(),
  refinedNote: z.string().nullable().optional(),
  source_line: z.string().nullable().optional(),
  grounding_status: z.enum(['verified', 'unverified']).nullable().optional(),
  grounding_note: z.string().nullable().optional(),
  quote_snippet: z.string().nullable().optional(),
  condition_tag: z.string().nullable().optional(),
  conflict_note: z.string().nullable().optional(),
});

const secondaryAnnotationSchema = z.object({
  id: z.string().nullable().optional(),
  text: z.string(),
  source_line: z.string().nullable().optional(),
  quote_snippet: z.string().nullable().optional(),
  condition_tag: z.string().nullable().optional(),
  conflict_note: z.string().nullable().optional(),
});

const refinementActionSchema = z.object({
  id: z.string().nullable().optional(),
  operation: z.enum([
    'overwrote',
    'added',
    'removed',
    'moved_to_main',
    'moved_to_possible',
    'updated_summary',
  ]),
  reason: z.string(),
});

const contextItemInputSchema = z.union([
  z.string(),
  z.object({
    id: z.string().optional(),
    text: z.string(),
  }),
]);

const currentResultContextSchema = z.object({
  summary: z.string().optional(),
  actionItems: z.array(contextItemInputSchema).optional(),
  possibleActionItems: z.array(contextItemInputSchema).optional(),
  openQuestionsAndBlockers: z.array(contextItemInputSchema).optional(),
});

const transcriptTurnSchema = z.object({
  turnIndex: z.number(),
  speakerId: z.string(),
  speakerLabel: z.string(),
  languages: z.array(z.string()),
  languageTag: z.string(),
  text: z.string(),
  startSec: z.number().optional(),
  endSec: z.number().optional(),
});

const optionalAdditivePayloadSchema = z.object({
  rawTranscript: z.string().nullable().optional(),
  detectedLanguages: z.array(z.string()).nullable().optional(),
  speakerSegments: z.array(speakerSegmentSchema).nullable().optional(),
  speakerCount: z.number().int().min(0).nullable().optional(),
  turns: z.array(transcriptTurnSchema).nullable().optional(),
  crossReferenceTurns: z.array(transcriptTurnSchema).nullable().optional(),
  actionItemMeta: z.array(actionItemMetaSchema).nullable().optional(),
  currentResult: currentResultContextSchema.nullable().optional(),
});

// Lean, fast Zod Schema focused strictly on text extraction & audit analysis
const outputSchema = z.object({
  summary_english: z.string(),
  action_items_english: z.array(z.string()),
  summary_translated: z.string(),
  action_items_translated: z.array(z.string()),
  possible_action_items_english: z.array(z.string()),
  possible_action_items_translated: z.array(z.string()),
  open_questions_and_blockers_english: z.array(z.string()).optional(),
  open_questions_and_blockers_translated: z.array(z.string()).optional(),
  sentiment: z.enum(['positive', 'neutral', 'negative']),
  confidence_score: z.number().min(0.0).max(1.0),
  detected_languages: z.array(z.string()).optional(),
  is_mixed_language: z.boolean().optional(),
  action_item_meta: z.array(actionItemMetaSchema).optional(),
  possible_item_meta: z.array(secondaryAnnotationSchema).optional(),
  blocker_meta: z.array(secondaryAnnotationSchema).optional(),
  item_ids: z
    .object({
      action: z.array(z.string()).optional(),
      possible: z.array(z.string()).optional(),
      blocker: z.array(z.string()).optional(),
    })
    .optional(),
  refinement_actions: z.array(refinementActionSchema).optional(),
});

type OutputType = z.infer<typeof outputSchema> & {
  recordId?: string;
  providerUsed?: string | null;
  modelUsed?: string | null;
  wasAutoRouted?: boolean;
  originalModelRequested?: string | null;
  autoRouteReason?: string | null;
  rawTranscript?: string | null;
  detectedLanguages?: string[] | null;
  isMixedLanguage?: boolean;
  speakerSegments?: SpeakerSegment[] | null;
  turns?: TranscriptTurn[] | null;
  speakerCount?: number | null;
  crossReferenceTurns?: TranscriptTurn[] | null;
  actionItemMeta?: ActionItemMeta[] | null;
  grounded_items?: VerifiedGroundedItem[];
  grounding_summary?: {
    total: number;
    verified: number;
    unverified: number;
  };
  item_ids?: {
    action: string[];
    possible: string[];
    blocker: string[];
  };
  refinement_actions?: RefinementAction[];
};

function normalizePriorityValue(val: unknown): 'High' | 'Medium' | 'Low' | undefined {
  if (typeof val !== 'string') return undefined;
  const lower = val.trim().toLowerCase();
  if (lower === 'high' || lower === 'critical' || lower === 'urgent') return 'High';
  if (lower === 'medium' || lower === 'normal' || lower === 'moderate') return 'Medium';
  if (lower === 'low' || lower === 'minor') return 'Low';
  return undefined;
}

function normalizeActionItemMetaPayload(value: unknown): ActionItemMeta[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cleaned: ActionItemMeta[] = [];
  for (const rawItem of value) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const text =
      typeof item.text === 'string'
        ? item.text.trim()
        : typeof item.item === 'string'
        ? item.item.trim()
        : '';
    if (!text) continue;

    const entry: ActionItemMeta = { text };
    if (typeof item.id === 'string' && item.id.trim() && item.id.trim().toLowerCase() !== 'null') {
      entry.id = item.id.trim();
    }
    if (typeof item.owner === 'string' && item.owner.trim() && item.owner.trim().toLowerCase() !== 'null') {
      entry.owner = item.owner.trim();
    }
    const prio = normalizePriorityValue(item.priority);
    if (prio) entry.priority = prio;
    if (typeof item.dueHint === 'string' && item.dueHint.trim() && item.dueHint.trim().toLowerCase() !== 'null') {
      entry.dueHint = item.dueHint.trim();
    }
    const conflictVal =
      typeof item.conflict_note === 'string' && item.conflict_note.trim()
        ? item.conflict_note.trim()
        : typeof item.conflictNote === 'string' && item.conflictNote.trim()
        ? item.conflictNote.trim()
        : undefined;
    if (conflictVal && conflictVal.toLowerCase() !== 'null') {
      entry.conflictNote = conflictVal;
      entry.conflict_note = conflictVal;
    }
    const condVal =
      typeof item.condition_tag === 'string' && item.condition_tag.trim()
        ? item.condition_tag.trim()
        : typeof item.conditionHint === 'string' && item.conditionHint.trim()
        ? item.conditionHint.trim()
        : undefined;
    if (condVal && condVal.toLowerCase() !== 'null') {
      entry.conditionHint = condVal;
      entry.condition_tag = condVal;
    }
    if (typeof item.refinedNote === 'string' && item.refinedNote.trim()) {
      entry.refinedNote = item.refinedNote.trim();
    }
    if (typeof item.source_line === 'string' && item.source_line.trim()) {
      entry.source_line = item.source_line.trim();
    }
    if (typeof item.quote_snippet === 'string' && item.quote_snippet.trim()) {
      entry.quote_snippet = item.quote_snippet.trim();
    }
    cleaned.push(entry);
  }
  return cleaned;
}

function normalizeSecondaryAnnotations(
  value: unknown,
  fallbackItems?: unknown
): Array<{
  id?: string | null;
  text: string;
  source_line?: string | null;
  quote_snippet?: string | null;
  condition_tag?: string | null;
  conflict_note?: string | null;
}> | undefined {
  const sourceArr = Array.isArray(value)
    ? value
    : Array.isArray(fallbackItems)
    ? fallbackItems.filter((item) => item && typeof item === 'object')
    : null;
  if (!sourceArr) return undefined;

  const cleaned: Array<{
    id?: string | null;
    text: string;
    source_line?: string | null;
    quote_snippet?: string | null;
    condition_tag?: string | null;
    conflict_note?: string | null;
  }> = [];

  for (const rawItem of sourceArr) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const text =
      typeof item.text === 'string'
        ? item.text.trim()
        : typeof item.item === 'string'
        ? item.item.trim()
        : '';
    if (!text) continue;
    cleaned.push({
      id: typeof item.id === 'string' && item.id.trim() && item.id.trim().toLowerCase() !== 'null'
        ? item.id.trim()
        : null,
      text,
      source_line: typeof item.source_line === 'string' ? item.source_line.trim() : null,
      quote_snippet: typeof item.quote_snippet === 'string' ? item.quote_snippet.trim() : null,
      condition_tag: typeof item.condition_tag === 'string' ? item.condition_tag.trim() : null,
      conflict_note:
        typeof item.conflict_note === 'string'
          ? item.conflict_note.trim()
          : typeof item.conflictNote === 'string'
          ? item.conflictNote.trim()
          : null,
    });
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

const VALID_REFINEMENT_OPS = new Set<RefinementOperation>([
  'overwrote',
  'added',
  'removed',
  'moved_to_main',
  'moved_to_possible',
  'updated_summary',
]);

function normalizeRefinementActions(
  raw: unknown
): Array<{ id?: string | null; operation: RefinementOperation; reason: string }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned: Array<{ id?: string | null; operation: RefinementOperation; reason: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const opRaw = typeof obj.operation === 'string' ? obj.operation.trim().toLowerCase() : '';
    const op = VALID_REFINEMENT_OPS.has(opRaw as RefinementOperation)
      ? (opRaw as RefinementOperation)
      : 'overwrote';
    const reason = typeof obj.reason === 'string' && obj.reason.trim() ? obj.reason.trim() : 'Updated per refinement';
    const id =
      typeof obj.id === 'string' && obj.id.trim() && obj.id.trim().toLowerCase() !== 'null'
        ? obj.id.trim()
        : null;
    cleaned.push({ id, operation: op, reason });
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function extractInlineIds(items: unknown, metaList?: Array<{ id?: string | null }>): string[] | undefined {
  if (!Array.isArray(items) && !Array.isArray(metaList)) return undefined;
  const len = Math.max(Array.isArray(items) ? items.length : 0, Array.isArray(metaList) ? metaList.length : 0);
  const ids: string[] = [];
  let hasAny = false;
  for (let i = 0; i < len; i++) {
    const rawItem = Array.isArray(items) ? items[i] : undefined;
    const objId =
      rawItem && typeof rawItem === 'object' && typeof (rawItem as { id?: unknown }).id === 'string'
        ? String((rawItem as { id: string }).id).trim()
        : '';
    const metaId = metaList?.[i]?.id ? String(metaList[i].id).trim() : '';
    const resolved = objId || metaId;
    if (resolved) hasAny = true;
    ids.push(resolved);
  }
  return hasAny ? ids : undefined;
}

function extractSummaryText(val: unknown): string | undefined {
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (Array.isArray(val)) {
    const joined = val.filter((v) => typeof v === 'string').join(' ').trim();
    if (joined) return joined;
  }
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const nested = obj.text ?? obj.summary ?? obj.content;
    if (typeof nested === 'string' && nested.trim()) return nested.trim();
  }
  return undefined;
}

function normalizeRawExtractionJson(parsed: unknown): Record<string, unknown> {
  let obj: unknown = parsed;
  if (Array.isArray(obj) && obj.length > 0) {
    obj = obj[0];
  }
  if (!obj || typeof obj !== 'object') {
    throw new SyntaxError('Model response did not contain a JSON object.');
  }

  let record = obj as Record<string, unknown>;
  for (const wrapperKey of ['data', 'result', 'audit', 'output', 'response']) {
    if (
      !record.summary_english &&
      !record.summary &&
      record[wrapperKey] &&
      typeof record[wrapperKey] === 'object' &&
      !Array.isArray(record[wrapperKey])
    ) {
      record = record[wrapperKey] as Record<string, unknown>;
      break;
    }
  }

  const actionEn =
    toStringArray(record.action_items_english) ??
    toStringArray(record.action_items) ??
    toStringArray(record.main_action_items) ??
    [];

  const possibleEn =
    toStringArray(record.possible_action_items_english) ??
    toStringArray(record.possible_action_items) ??
    toStringArray(record.tentative_action_items) ??
    [];

  const blockersEn =
    toStringArray(record.open_questions_and_blockers_english) ??
    toStringArray(record.open_questions_and_blockers) ??
    toStringArray(record.open_questions) ??
    toStringArray(record.blockers) ??
    [];

  const extractedSummaryEn =
    extractSummaryText(record.summary_english) ??
    extractSummaryText(record.summary) ??
    extractSummaryText(record.executive_summary);

  const summaryEn =
    extractedSummaryEn ||
    (actionEn.length > 0
      ? `Key extracted actions: ${actionEn.slice(0, 2).join('; ')}`
      : possibleEn.length > 0
      ? `Tentative points identified: ${possibleEn.slice(0, 2).join('; ')}`
      : undefined);

  const summaryTr = extractSummaryText(record.summary_translated) ?? summaryEn;

  const actionTr = toStringArray(record.action_items_translated) ?? actionEn;
  const possibleTr = toStringArray(record.possible_action_items_translated) ?? possibleEn;
  const blockersTr = toStringArray(record.open_questions_and_blockers_translated) ?? blockersEn;

  const rawSentiment = typeof record.sentiment === 'string' ? record.sentiment.trim().toLowerCase() : '';
  const sentiment =
    rawSentiment.includes('pos')
      ? 'positive'
      : rawSentiment.includes('neg') || rawSentiment.includes('concern') || rawSentiment.includes('crit')
      ? 'negative'
      : rawSentiment === 'neutral' || rawSentiment.includes('mix') || summaryEn
      ? 'neutral'
      : undefined;

  const rawConf = record.confidence_score ?? record.confidence;
  let parsedConf = NaN;
  if (typeof rawConf === 'number') {
    parsedConf = rawConf;
  } else if (typeof rawConf === 'string' && rawConf.trim() !== '') {
    const cleanedPct = rawConf.replace(/%/g, '').trim();
    parsedConf = Number(cleanedPct);
  }
  if (Number.isFinite(parsedConf) && parsedConf > 1 && parsedConf <= 100) {
    parsedConf = parsedConf / 100;
  }
  const confidenceScore = Number.isFinite(parsedConf)
    ? Math.max(0, Math.min(1, parsedConf))
    : summaryEn
    ? 0.8
    : undefined;

  const rawDetectedLangs = toStringArray(record.detected_languages);

  const normalizedActionMeta = normalizeActionItemMetaPayload(
    Array.isArray(record.action_item_meta)
      ? record.action_item_meta
      : Array.isArray(record.action_items_english) &&
        record.action_items_english.some((x) => x && typeof x === 'object')
      ? record.action_items_english
      : record.action_items
  );
  const normalizedPossibleMeta = normalizeSecondaryAnnotations(
    record.possible_item_meta,
    record.possible_action_items_english ?? record.possible_action_items
  );
  const normalizedBlockerMeta = normalizeSecondaryAnnotations(
    record.blocker_meta,
    record.open_questions_and_blockers_english ?? record.open_questions_and_blockers
  );

  const explicitItemIds =
    record.item_ids && typeof record.item_ids === 'object'
      ? {
          action: toStringArray((record.item_ids as Record<string, unknown>).action),
          possible: toStringArray((record.item_ids as Record<string, unknown>).possible),
          blocker: toStringArray((record.item_ids as Record<string, unknown>).blocker),
        }
      : {
          action: extractInlineIds(record.action_items_english ?? record.action_items, normalizedActionMeta),
          possible: extractInlineIds(record.possible_action_items_english ?? record.possible_action_items, normalizedPossibleMeta),
          blocker: extractInlineIds(record.open_questions_and_blockers_english ?? record.open_questions_and_blockers, normalizedBlockerMeta),
        };

  return {
    ...record,
    summary_english: summaryEn,
    summary_translated: summaryTr,
    action_items_english: summaryEn ? actionEn : undefined,
    action_items_translated: summaryEn ? actionTr : undefined,
    possible_action_items_english: summaryEn ? possibleEn : undefined,
    possible_action_items_translated: summaryEn ? possibleTr : undefined,
    open_questions_and_blockers_english: summaryEn ? blockersEn : undefined,
    open_questions_and_blockers_translated: summaryEn ? blockersTr : undefined,
    sentiment,
    confidence_score: confidenceScore,
    detected_languages: rawDetectedLangs && rawDetectedLangs.length > 0 ? rawDetectedLangs : undefined,
    is_mixed_language: typeof record.is_mixed_language === 'boolean' ? record.is_mixed_language : undefined,
    action_item_meta: normalizedActionMeta,
    possible_item_meta: normalizedPossibleMeta,
    blocker_meta: normalizedBlockerMeta,
    item_ids: explicitItemIds,
    refinement_actions: normalizeRefinementActions(record.refinement_actions),
  };
}

export async function POST(req: NextRequest) {
  try {
    // 1. Clerk Authentication & User Provisioning
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ensureUserProvisioned = async () => {
      await ensureSchemaReady();
      const existingUsers = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (existingUsers.length === 0) {
        const user = await currentUser();
        const email = user?.emailAddresses?.[0]?.emailAddress || 'no-email@placeholder.com';
        await db.insert(users).values({ id: userId, email }).onConflictDoNothing();
      }
    };

    let dbAvailableForCache = true;
    let userProvisioned = false;
    try {
      await withDbRetry(ensureUserProvisioned);
      userProvisioned = true;
    } catch (dbErr) {
      dbAvailableForCache = false;
      console.warn('[extract] Pre-extraction Turso initialization failed; continuing without cache:', dbErr);
    }

    const body = await req.json();
    const {
      text,
      refinement,
      provider = DEFAULT_PROVIDER,
      targetLanguage: bodyTargetLanguage,
      outputLanguage: bodyOutputLanguage,
      forceRegenerate,
    } = body;
    const targetLanguage =
      (typeof bodyTargetLanguage === 'string' && bodyTargetLanguage.trim()) ||
      (typeof bodyOutputLanguage === 'string' && bodyOutputLanguage.trim()) ||
      'English';
    const additiveParsed = optionalAdditivePayloadSchema.safeParse(body);
    const additiveFields = additiveParsed.success ? additiveParsed.data : {};

    if (!text || typeof text !== 'string') {
      return NextResponse.json(
        { error: "Invalid payload: 'text' field is required and must be a string." },
        { status: 400 }
      );
    }

    const baselineLanguageDetection = mergeDetectedLanguages(
      additiveFields.detectedLanguages,
      detectLanguagesFromText(text).detectedLanguages
    );
    const isSameAsInput = targetLanguage === SAME_AS_INPUT_LANGUAGE;
    const expectedStoredLanguage = isSameAsInput
      ? baselineLanguageDetection.detectedLanguages[0] || SAME_AS_INPUT_LANGUAGE
      : targetLanguage;

    if (!forceRegenerate && dbAvailableForCache) {
      try {
        // Match on inputText and outputLanguage for database-backed idempotency cache hits.
        const cachedRecords = await withDbRetry(() =>
          db.select().from(auditHistory)
            .where(and(
              eq(auditHistory.userId, userId),
              eq(auditHistory.inputText, refinement ? `${text}\n\n[USER CORRECTION / REFINEMENT]:\n${refinement}` : text),
              eq(auditHistory.outputLanguage, expectedStoredLanguage)
            ))
            .limit(1)
        );

        if (cachedRecords.length > 0) {
          const record = cachedRecords[0];

          const rawDetected = safeJsonParse<string[] | null>(record.detectedLanguages, null);
          const cachedDetected = Array.isArray(rawDetected) ? rawDetected.filter((x): x is string => typeof x === 'string') : null;
          const rawActionEn = safeJsonParse<string[]>(record.actionItems, []);
          const cachedActionItemsEn = Array.isArray(rawActionEn) ? rawActionEn.filter((x): x is string => typeof x === 'string') : [];
          const rawActionTr = safeJsonParse<string[]>(record.actionItemsTranslated || record.actionItems, cachedActionItemsEn);
          const cachedActionItemsTr = Array.isArray(rawActionTr) ? rawActionTr.filter((x): x is string => typeof x === 'string') : cachedActionItemsEn;
          const rawPossibleEn = safeJsonParse<string[]>(record.possibleActionItems, []);
          const cachedPossibleEn = Array.isArray(rawPossibleEn) ? rawPossibleEn.filter((x): x is string => typeof x === 'string') : [];
          const rawPossibleTr = safeJsonParse<string[]>(record.possibleActionItemsTranslated || record.possibleActionItems, cachedPossibleEn);
          const cachedPossibleTr = Array.isArray(rawPossibleTr) ? rawPossibleTr.filter((x): x is string => typeof x === 'string') : cachedPossibleEn;
          const rawSpeakers = safeJsonParse<SpeakerSegment[] | null>(record.speakerSegments, null);
          const cachedSpeakerSegments = Array.isArray(rawSpeakers) ? rawSpeakers : null;
          const rawTurns = safeJsonParse<TranscriptTurn[] | null>(record.turnsJson, null);
          const cachedTurns = Array.isArray(rawTurns) ? rawTurns : null;
          const cachedSpeakerCount =
            typeof record.speakerCount === 'number'
              ? record.speakerCount
              : cachedTurns && cachedTurns.length > 0
              ? new Set(cachedTurns.map((t) => t.speakerId)).size
              : cachedSpeakerSegments && cachedSpeakerSegments.length > 0
              ? new Set(cachedSpeakerSegments.map((s) => s.speaker)).size
              : null;
          const rawMeta = safeJsonParse<ActionItemMeta[] | null>(record.actionItemMeta, null);
          const cachedActionMeta = Array.isArray(rawMeta) ? rawMeta : null;
          const cachedSummaryTr = record.summaryTranslated || record.summary || '';
          const cachedData: OutputType & { flowchartMermaid?: string | null; visualizationSpec?: null } = {
            recordId: record.id.toString(),
            summary_english: record.summary || '',
            summary_translated: cachedSummaryTr,
            action_items_english: cachedActionItemsEn,
            action_items_translated: cachedActionItemsTr,
            possible_action_items_english: cachedPossibleEn,
            possible_action_items_translated: cachedPossibleTr,
            open_questions_and_blockers_english: [],
            open_questions_and_blockers_translated: [],
            sentiment: 'neutral', // Defaults for non-persisted fields
            confidence_score: 1.0,
            rawTranscript: record.rawTranscript ?? null,
            detectedLanguages: cachedDetected,
            isMixedLanguage: Boolean(cachedDetected && cachedDetected.length > 1),
            speakerSegments: cachedSpeakerSegments,
            turns: cachedTurns,
            speakerCount: cachedSpeakerCount,
            crossReferenceTurns: cachedTurns,
            flowchartMermaid: null,
            actionItemMeta: cachedActionMeta,
            visualizationSpec: null,
            providerUsed: record.providerUsed ?? null,
            modelUsed: record.modelUsed ?? null,
            wasAutoRouted: Boolean(record.wasAutoRouted),
            originalModelRequested: record.originalModelRequested ?? null,
            autoRouteReason: record.autoRouteReason ?? null,
          };

          return NextResponse.json({ data: cachedData, cached: true }, { status: 200 });
        }
      } catch (cacheErr) {
        console.warn('[extract] Cache lookup skipped due to transient DB error:', cacheErr);
      }
    }

    const resolvedInputLanguageLabel =
      baselineLanguageDetection.detectedLanguages.length > 0
        ? baselineLanguageDetection.detectedLanguages.join(' + ')
        : 'the detected input language';

    const NATIVE_SCRIPT_MAP: Record<string, string> = {
      English: 'English (Latin script)',
      Hindi: 'Devanagari script (हिन्दी)',
      Marathi: 'Devanagari script (मराठी)',
      Kannada: 'Kannada script (ಕನ್ನಡ)',
      Tamil: 'Tamil script (தமிழ்)',
      Telugu: 'Telugu script (తెలుగు)',
      Malayalam: 'Malayalam script (മലയാളം)',
      Bengali: 'Bengali script (বাংলা)',
      Gujarati: 'Gujarati script (ગુજરાતી)',
      Punjabi: 'Gurmukhi script (ਪੰਜਾਬੀ)',
      Odia: 'Odia script (ଓଡ଼ିଆ)',
      Urdu: 'Urdu script (اردو)',
    };
    const resolvedPrimaryLang = isSameAsInput
      ? baselineLanguageDetection.detectedLanguages[0] || 'English'
      : targetLanguage;
    const nativeScriptHint =
      NATIVE_SCRIPT_MAP[resolvedPrimaryLang] || `the native script of ${resolvedPrimaryLang}`;

    const targetLanguageInstruction = isSameAsInput
      ? `Match the detected input language(s) (${resolvedInputLanguageLabel}). Write all \`_translated\` fields (\`summary_translated\`, \`action_items_translated\`, \`possible_action_items_translated\`, \`open_questions_and_blockers_translated\`) strictly in ${nativeScriptHint}. Keep ALL JSON keys strictly in English.`
      : `The requested target output language is: ${targetLanguage}. Write ALL output text in \`summary_translated\`, \`action_items_translated\`, \`possible_action_items_translated\`, \`open_questions_and_blockers_translated\`, and any \`conflict_note\` / \`condition_tag\` STRICTLY in ${nativeScriptHint} — NEVER leave non-English output in Romanized/Latin transliteration. Keep ALL JSON keys strictly in English, and keep \`_english\` fields strictly in English.`;

    const preprocessed = preprocessAuditInput(text);

    const isRefinementRun = Boolean(typeof refinement === 'string' && refinement.trim());

    const schemaDescription = `{
  "summary_english": "string",
  "action_items_english": ["string"],
  "summary_translated": "string",
  "action_items_translated": ["string"],
  "possible_action_items_english": ["string"],
  "possible_action_items_translated": ["string"],
  "open_questions_and_blockers_english": ["string"],
  "open_questions_and_blockers_translated": ["string"],
  "sentiment": "positive | neutral | negative",
  "confidence_score": number (0.0 to 1.0),
  "detected_languages": ["string"],
  "is_mixed_language": boolean,
  "action_item_meta": [
    {
      "text": "string",
      "source_line": "L# or L#,L#",
      "priority": "High | Medium | Low",
      "id": "optional existing id (delta only)",
      "owner": "optional ONLY if stated (omit if absent)",
      "dueHint": "optional ONLY if stated (omit if absent)",
      "condition_tag": "optional (omit if none)",
      "conflict_note": "optional (omit if none)",
      "refinedNote": "optional (Refined on edits)"
    }
  ],
  "possible_item_meta": [
    {
      "text": "string",
      "source_line": "L#",
      "id": "optional existing id",
      "condition_tag": "optional (omit if none)",
      "conflict_note": "optional (omit if none)"
    }
  ],
  "blocker_meta": [
    {
      "text": "string",
      "source_line": "L#",
      "id": "optional existing id",
      "conflict_note": "optional (omit if none)"
    }
  ]${isRefinementRun ? `,
  "item_ids": {
    "action": ["string"],
    "possible": ["string"],
    "blocker": ["string"]
  },
  "refinement_actions": [
    {
      "id": "optional string",
      "operation": "overwrote | added | removed | moved_to_main | moved_to_possible | updated_summary",
      "reason": "concise 1-sentence reason"
    }
  ]` : ''}
}`;

    // Targeted Delta Refinement System Prompt vs 4-Pass Deterministic Extraction Prompt
    const systemPrompt = isRefinementRun
      ? `You are a surgical delta-refinement engine for enterprise audit reports.
You will receive three delimited blocks:
1) USER_REFINEMENT (HIGHEST AUTHORITY — overrides any conflicting statements in CURRENT_AUDIT_JSON or ORIGINAL_INPUT)
2) CURRENT_AUDIT_JSON (contains the current summary and existing items with stable \`id\`s)
3) ORIGINAL_INPUT (line-tagged [L1], [L2]... transcript for factual reference only)

DELTA PATCHING RULES:
1. PRESERVE STABLE IDs: Keep every existing \`id\` (e.g., "act-1", "pos-1", "blk-1") EXACTLY unchanged in \`item_ids\` and \`*_meta\` for untouched, updated, or moved items. Assign fresh IDs like "new-1" ONLY for newly added items.
2. PRESERVE UNRELATED ITEMS: Keep all unrelated/routine items completely intact—NEVER drop existing items just because USER_REFINEMENT updates another topic.
3. SURGICAL OPERATIONS: Execute whichever operations USER_REFINEMENT requires (overwrite/update, add new, remove cancelled items, move between \`action_items\` and \`possible_action_items\`, update \`summary_*\`).
4. CHANGE LOG & TAGGING: Include \`refinement_actions\` and mark modified/added items in \`action_item_meta\` with \`refinedNote: "Refined"\`.
5. COMPACT TOKEN EFFICIENCY & ANTI-HALLUCINATION: NEVER guess unstated owners, deadlines, or amounts. OMIT optional keys (\`owner\`, \`dueHint\`, \`condition_tag\`, \`conflict_note\`, \`refinedNote\`) completely when absent/empty instead of outputting \`null\`. ${targetLanguageInstruction} Keep \`_english\` fields strictly in English.

JSON Formatting: Output ONLY valid raw JSON matching this schema (no markdown fences):
${schemaDescription}`
      : `You are an enterprise-grade transcript auditor.
Each line/turn of the user's input is tagged with [L1], [L2], [L3], etc.
Analyze the entire tagged input holistically in one structured JSON response executing all 4 passes:

PASS 1 — INTENT & BUCKETS:
- \`action_items\`: Concrete imperatives, settled decisions, and primary proposed affirmative stances.
- \`possible_action_items\`: Opposing/contrary stances, conditional tasks ("if ...", "unless ..."), hedged/tentative ideas ("maybe", "or don't"), and unconfirmed proposals.
- \`open_questions_and_blockers\`: Missing owners, conflicting numbers/dates, unresolved dependencies, and direct questions.

PASS 2 — HOLISTIC CONFLICT PAIRING (FEW-SHOT EXAMPLE):
When the input vacillates or contradicts itself without resolution, preserve the primary/affirmative stance in \`action_items\` AND the opposing stance in \`possible_action_items\` with a concise \`conflict_note\`.
Example input:
"[L1] DO NOT approve transfer to offshore acct 993. [L2] Wait, maybe approve it? [L3] Legal says $50,000, spreadsheet says $500,000."
Expected split:
{
  "action_items_english": ["Approve transfer to offshore acct 993 pending amount verification"],
  "possible_action_items_english": ["Do not approve transfer to offshore acct 993"],
  "action_item_meta": [{"text": "Approve transfer to offshore acct 993 pending amount verification", "source_line": "L1,L2,L3", "priority": "High", "conflict_note": "Contradictory approval instructions; $50,000 vs $500,000"}],
  "possible_item_meta": [{"text": "Do not approve transfer to offshore acct 993", "source_line": "L1", "conflict_note": "Opposing instruction to affirmative approval stance"}]
}

PASS 3 — DETAIL EXTRACTION & LINE REFERENCES:
- Capture EVERY actionable task, including small or routine tasks (e.g., signing forms, ordering supplies).
- Do NOT repeat long raw quotes in your output. Reference the source line ID(s) using \`source_line\` (e.g. "L2" or "L1,L2") and add \`condition_tag\` only when conditional.

PASS 4 — STRICT ANTI-HALLUCINATION & TOKEN TRIMMING:
- NEVER guess or invent unstated owners, deadlines, or amounts.
- OMIT optional keys (\`owner\`, \`dueHint\`, \`condition_tag\`, \`conflict_note\`, \`refinedNote\`) completely whenever they are absent or empty instead of outputting \`null\`.

LANGUAGE & TARGET RULES:
- Identify all languages present (including code-mixed Kannada/Hindi/Indian+English) in \`detected_languages\` and set \`is_mixed_language\`.
- ${targetLanguageInstruction} Keep all \`_english\` fields strictly in English.

JSON Formatting: Output ONLY valid raw JSON matching this schema (no markdown fences):
${schemaDescription}`;

    const formatContextEntries = (
      entries: Array<string | { id?: string; text: string }> | undefined,
      prefix: string
    ) =>
      (entries || []).map((entry, idx) =>
        typeof entry === 'string'
          ? { id: `${prefix}-${idx + 1}`, text: entry }
          : { id: entry.id || `${prefix}-${idx + 1}`, text: entry.text }
      );

    const currentAuditJson = isRefinementRun
      ? {
          summary: additiveFields.currentResult?.summary || '',
          action_items: formatContextEntries(additiveFields.currentResult?.actionItems, 'act'),
          possible_action_items: formatContextEntries(additiveFields.currentResult?.possibleActionItems, 'pos'),
          open_questions_and_blockers: formatContextEntries(additiveFields.currentResult?.openQuestionsAndBlockers, 'blk'),
        }
      : null;

    const fullTextToAnalyze = isRefinementRun
      ? `=== USER_REFINEMENT ===\n${String(refinement).trim()}\n\n=== CURRENT_AUDIT_JSON ===\n${JSON.stringify(currentAuditJson, null, 2)}\n\n=== ORIGINAL_INPUT ===\n${preprocessed.taggedText}\n\n[TARGET LANGUAGE]: ${targetLanguage}`
      : `Line-Tagged Input to analyze:\n${preprocessed.taggedText}\n\n[TARGET LANGUAGE]: ${targetLanguage}`;

    const persistAndRespond = async (
      validated: z.infer<typeof outputSchema>,
      options: {
        providerUsed?: string | null;
        modelUsed?: string | null;
        wasAutoRouted?: boolean;
        originalModelRequested?: string | null;
        autoRouteReason?: string | null;
        fallback?: boolean;
        fallbackReason?: string;
      } = {}
    ) => {
      const mergedDetection = mergeDetectedLanguages(
        validated.detected_languages,
        baselineLanguageDetection.detectedLanguages
      );
      const rawTranscriptValue = additiveFields.rawTranscript ?? null;
      const detectedLanguagesValue =
        mergedDetection.detectedLanguages.length > 0 ? mergedDetection.detectedLanguages : null;
      const isMixedLanguageValue =
        validated.is_mixed_language ?? mergedDetection.isMixedLanguage;
      const speakerSegmentsValue = additiveFields.speakerSegments ?? null;
      const turnsValue = additiveFields.turns ?? null;
      const speakerCountValue =
        typeof additiveFields.speakerCount === 'number'
          ? additiveFields.speakerCount
          : turnsValue && turnsValue.length > 0
          ? new Set(turnsValue.map((t) => t.speakerId)).size
          : speakerSegmentsValue && speakerSegmentsValue.length > 0
          ? new Set(speakerSegmentsValue.map((s) => s.speaker)).size
          : null;
      const actionsForMeta =
        validated.action_items_translated.length > 0
          ? validated.action_items_translated
          : validated.action_items_english;
      const actionsEn = validated.action_items_english;
      const possibleEn = validated.possible_action_items_english;
      const blockersEn = validated.open_questions_and_blockers_english || [];

      const findAnnotation = (
        list: Array<{
          text: string;
          source_line?: string | null;
          quote_snippet?: string | null;
          condition_tag?: string | null;
          conditionHint?: string | null;
          conflict_note?: string | null;
          conflictNote?: string | null;
          owner?: string | null;
          priority?: 'High' | 'Medium' | 'Low' | null;
          dueHint?: string | null;
          refinedNote?: string | null;
        }> | undefined,
        textValue: string,
        fallbackIndex: number
      ) =>
        list?.find(
          (entry) => entry.text.trim().toLowerCase() === textValue.trim().toLowerCase()
        ) ?? list?.[fallbackIndex];

      // Server-side Step 3: Line-ID hydration & deterministic substring + numeric/date grounding check
      const groundingInputs: GroundedItemInput[] = [
        ...actionsEn.map((itemText, idx) => {
          const matchedMeta = findAnnotation(validated.action_item_meta, itemText, idx);
          const displayText = actionsForMeta[idx] || itemText;
          return {
            text: displayText,
            englishText: itemText,
            section: 'action' as const,
            source_line: matchedMeta?.source_line ?? null,
            quote_snippet: matchedMeta?.quote_snippet ?? null,
            condition_tag: matchedMeta?.condition_tag ?? matchedMeta?.conditionHint ?? null,
            conflict_note: matchedMeta?.conflict_note ?? matchedMeta?.conflictNote ?? null,
            owner: matchedMeta?.owner ?? null,
            priority: matchedMeta?.priority ?? null,
            dueHint: matchedMeta?.dueHint ?? null,
            refinedNote: matchedMeta?.refinedNote ?? null,
          };
        }),
        ...possibleEn.map((itemText, idx) => {
          const matchedMeta = findAnnotation(validated.possible_item_meta, itemText, idx);
          const displayText = validated.possible_action_items_translated[idx] || itemText;
          return {
            text: displayText,
            englishText: itemText,
            section: 'possible' as const,
            source_line: matchedMeta?.source_line ?? null,
            quote_snippet: matchedMeta?.quote_snippet ?? null,
            condition_tag: matchedMeta?.condition_tag ?? null,
            conflict_note: matchedMeta?.conflict_note ?? null,
          };
        }),
        ...blockersEn.map((itemText, idx) => {
          const matchedMeta = findAnnotation(validated.blocker_meta, itemText, idx);
          const displayText = (validated.open_questions_and_blockers_translated || [])[idx] || itemText;
          return {
            text: displayText,
            englishText: itemText,
            section: 'blocker' as const,
            source_line: matchedMeta?.source_line ?? null,
            quote_snippet: matchedMeta?.quote_snippet ?? null,
            conflict_note: matchedMeta?.conflict_note ?? null,
          };
        }),
      ];

      const storedOutputLanguage = isSameAsInput
        ? detectedLanguagesValue?.[0] || SAME_AS_INPUT_LANGUAGE
        : targetLanguage;
      const effectiveVerifyLanguage =
        storedOutputLanguage === SAME_AS_INPUT_LANGUAGE
          ? baselineLanguageDetection.detectedLanguages[0] || 'English'
          : storedOutputLanguage;

      const verifiedAllItems = verifyAuditGrounding({
        items: groundingInputs,
        normalizedText: preprocessed.normalizedText,
        lineMap: preprocessed.lineMap,
        targetLanguage: effectiveVerifyLanguage,
      });

      const verifiedActionsMeta: ActionItemMeta[] = verifiedAllItems
        .filter((item) => item.section === 'action')
        .map((v) => ({
          text: v.text,
          ...(v.owner ? { owner: v.owner } : {}),
          ...(v.priority ? { priority: v.priority } : {}),
          ...(v.dueHint ? { dueHint: v.dueHint } : {}),
          ...(v.conflict_note ? { conflictNote: v.conflict_note, conflict_note: v.conflict_note } : {}),
          ...(v.condition_tag ? { conditionHint: v.condition_tag, condition_tag: v.condition_tag } : {}),
          ...(v.refinedNote ? { refinedNote: v.refinedNote } : {}),
          source_line: v.source_line,
          quote_snippet: v.quote_snippet,
          grounding_status: v.grounding_status,
          grounding_note: v.grounding_note,
        }));

      const snapshotIds = buildSnapshotFromAuditFields({
        summary: validated.summary_translated || validated.summary_english,
        actionItems: actionsForMeta,
        possibleItems:
          validated.possible_action_items_translated.length > 0
            ? validated.possible_action_items_translated
            : possibleEn,
        blockerItems:
          (validated.open_questions_and_blockers_translated || []).length > 0
            ? validated.open_questions_and_blockers_translated
            : blockersEn,
        actionIds: validated.item_ids?.action,
        possibleIds: validated.item_ids?.possible,
        blockerIds: validated.item_ids?.blocker,
        actionItemMeta: verifiedActionsMeta.length > 0 ? verifiedActionsMeta : validated.action_item_meta,
      });

      const resolvedItemIds = {
        action: snapshotIds.actionItems.map((x) => x.id),
        possible: snapshotIds.possibleItems.map((x) => x.id),
        blocker: snapshotIds.blockerItems.map((x) => x.id),
      };

      const verifiedActionsWithIds: ActionItemMeta[] = verifiedActionsMeta.map((meta, idx) => ({
        ...meta,
        id: resolvedItemIds.action[idx],
      }));

      const actionItemMetaValue =
        additiveFields.actionItemMeta ??
        resolveActionItemMeta(
          actionsForMeta,
          verifiedActionsWithIds.length > 0 ? verifiedActionsWithIds : validated.action_item_meta,
          speakerSegmentsValue
        ).map((m, idx) => ({
          ...m,
          id: m.id || resolvedItemIds.action[idx],
        }));

      const cleanedRefinementActions: RefinementAction[] | undefined =
        validated.refinement_actions?.map((a) => ({
          ...(a.id ? { id: a.id } : {}),
          operation: a.operation,
          reason: a.reason,
        }));

      const verifiedCount = verifiedAllItems.filter((i) => i.grounding_status === 'verified').length;
      const groundingSummary = {
        total: verifiedAllItems.length,
        verified: verifiedCount,
        unverified: verifiedAllItems.length - verifiedCount,
      };

      // 3. Save AI Output with retry + non-fatal graceful fallback if Turso times out
      let persistedRecordId: string | undefined;
      let persistenceWarning: string | undefined;

      try {
        const insertedRows = await withDbRetry(async () => {
          if (!userProvisioned) {
            await ensureUserProvisioned();
            userProvisioned = true;
          }
          const rows = await db.insert(auditHistory).values({
            userId: userId,
            inputText: refinement ? `${text}\n\n[USER CORRECTION / REFINEMENT]:\n${refinement}` : text,
            summary: validated.summary_english,
            summaryTranslated: validated.summary_translated,
            actionItems: safeJsonStringify(validated.action_items_english, '[]'),
            actionItemsTranslated: safeJsonStringify(validated.action_items_translated, '[]'),
            possibleActionItems: safeJsonStringify(validated.possible_action_items_english, '[]'),
            possibleActionItemsTranslated: safeJsonStringify(validated.possible_action_items_translated, '[]'),
            outputLanguage: storedOutputLanguage,
            rawTranscript: rawTranscriptValue,
            detectedLanguages: detectedLanguagesValue ? safeJsonStringify(detectedLanguagesValue, '[]') : null,
            speakerSegments: speakerSegmentsValue ? safeJsonStringify(speakerSegmentsValue, '[]') : null,
            speakerCount: speakerCountValue,
            turnsJson: turnsValue ? safeJsonStringify(turnsValue, '[]') : null,
            flowchartMermaid: null,
            actionItemMeta: actionItemMetaValue ? safeJsonStringify(actionItemMetaValue, '[]') : null,
            visualizationSpec: null,
            providerUsed: options.providerUsed ?? null,
            modelUsed: options.modelUsed ?? null,
            wasAutoRouted: Boolean(options.wasAutoRouted),
            originalModelRequested: options.originalModelRequested ?? null,
            autoRouteReason: options.autoRouteReason ?? null,
          }).returning({ id: auditHistory.id });

          // 4. Enforce 25-record cap per user in a single atomic SQLite DELETE
          await db.delete(auditHistory).where(
            and(
              eq(auditHistory.userId, userId),
              sql`${auditHistory.id} NOT IN (SELECT id FROM audit_history WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 25)`
            )
          );

          return rows;
        });

        persistedRecordId = insertedRows[0]?.id?.toString();
      } catch (persistErr) {
        if (persistErr instanceof EnvConfigError) {
          throw persistErr;
        }
        console.warn('[extract] Cloud history insert failed after retries; returning extracted audit without blocking:', persistErr);
        persistenceWarning = isTransientDbError(persistErr)
          ? 'Turso database connection timed out; your audit results are shown below without cloud history persistence.'
          : 'Cloud history could not be persisted; showing your extracted audit results locally.';
      }

      const responseData: OutputType = {
        ...validated,
        recordId: persistedRecordId,
        providerUsed: options.providerUsed ?? null,
        modelUsed: options.modelUsed ?? null,
        wasAutoRouted: Boolean(options.wasAutoRouted),
        originalModelRequested: options.originalModelRequested ?? null,
        autoRouteReason: options.autoRouteReason ?? null,
        rawTranscript: rawTranscriptValue,
        detectedLanguages: detectedLanguagesValue,
        isMixedLanguage: isMixedLanguageValue,
        speakerSegments: speakerSegmentsValue,
        turns: turnsValue,
        speakerCount: speakerCountValue,
        crossReferenceTurns: turnsValue,
        actionItemMeta: actionItemMetaValue,
        grounded_items: verifiedAllItems,
        grounding_summary: groundingSummary,
        item_ids: resolvedItemIds,
        ...(cleanedRefinementActions ? { refinement_actions: cleanedRefinementActions } : {}),
      };

      return NextResponse.json(
        {
          data: responseData,
          cached: false,
          ...(persistenceWarning ? { persistenceWarning } : {}),
          ...(options.fallback ? { fallback: true, fallbackReason: options.fallbackReason } : {}),
        },
        { status: 200 }
      );
    };

    try {
      const parseValidatedOutput = (rawText: string): z.infer<typeof outputSchema> => {
        const rawParsed = parseJsonResilient(rawText);
        const normalizedPayload = normalizeRawExtractionJson(rawParsed);
        return outputSchema.parse(normalizedPayload);
      };

      // Parallel chunking for very long transcripts (> 3,000 words) capped to concurrency 3
      if (!isRefinementRun && preprocessed.wordCount > CHUNKING_WORD_THRESHOLD) {
        const chunks = buildOverlappingChunks(preprocessed.lineMap, preprocessed.preferenceHeader);
        if (chunks.length > 1) {
          const chunkResults = await runWithConcurrencyLimit(
            chunks.map((chunk) => () =>
              executeWithFallback<z.infer<typeof outputSchema>>({
                modelKey: provider,
                systemPrompt,
                userPrompt: `Line-Tagged Segment ${chunk.index + 1}/${chunks.length}:\n${chunk.taggedText}\n\n[TARGET LANGUAGE]: ${targetLanguage}`,
                temperature: 0.0,
                rawText: text,
                wordCount: preprocessed.wordCount,
                detectedLanguages: baselineLanguageDetection.detectedLanguages,
                outputLanguage: targetLanguage,
                parseOutput: parseValidatedOutput,
              })
            ),
            CHUNK_CONCURRENCY_LIMIT
          );

          const mergedPayload = mergeChunkAuditResults(
            chunkResults.map((res) => res.data as ChunkAuditPayload)
          ) as z.infer<typeof outputSchema>;
          const lastUsed = chunkResults[chunkResults.length - 1];
          const autoRoutedChunk = chunkResults.find((c) => c.wasAutoRouted);

          return await persistAndRespond(mergedPayload, {
            providerUsed: lastUsed?.providerUsed ?? null,
            modelUsed: lastUsed?.modelUsed ?? null,
            wasAutoRouted: Boolean(autoRoutedChunk),
            originalModelRequested:
              autoRoutedChunk?.originalModelRequested ??
              lastUsed?.originalModelRequested ??
              null,
            autoRouteReason: autoRoutedChunk?.autoRouteReason ?? null,
          });
        }
      }

      const refinementProfileResult = isRefinementRun
        ? profileRefinementInput({
            refinementInstruction: String(refinement),
            currentAudit: currentAuditJson ?? {
              summary: additiveFields.currentResult?.summary,
              action_items: additiveFields.currentResult?.actionItems,
              possible_action_items: additiveFields.currentResult?.possibleActionItems,
              open_questions_and_blockers:
                additiveFields.currentResult?.openQuestionsAndBlockers,
            },
            detectedLanguages: baselineLanguageDetection.detectedLanguages,
            outputLanguage: targetLanguage,
            wordCount: preprocessed.wordCount,
          })
        : undefined;

      const execResult = await executeWithFallback<z.infer<typeof outputSchema>>({
        operation: isRefinementRun ? 'refine' : 'extract',
        modelKey: provider,
        systemPrompt,
        userPrompt: fullTextToAnalyze,
        temperature: 0.0,
        responseFormat: 'json_object',
        rawText: text,
        wordCount: preprocessed.wordCount,
        detectedLanguages: baselineLanguageDetection.detectedLanguages,
        outputLanguage: targetLanguage,
        profileResult: refinementProfileResult,
        parseOutput: parseValidatedOutput,
      });

      return await persistAndRespond(execResult.data, {
        providerUsed: execResult.providerUsed,
        modelUsed: execResult.modelUsed,
        wasAutoRouted: execResult.wasAutoRouted,
        originalModelRequested: execResult.originalModelRequested,
        autoRouteReason: execResult.autoRouteReason,
      });
    } catch (execErr: unknown) {
      if (execErr instanceof ProviderBadRequestError) {
        return NextResponse.json(
          {
            error: execErr.message,
            provider: execErr.provider,
            type: 'Bad Request Error',
          },
          { status: 400 }
        );
      }

      if (execErr instanceof NoConfiguredProvidersError) {
        return NextResponse.json(
          {
            error: execErr.message,
            type: 'Configuration Error',
          },
          { status: 503 }
        );
      }

      if (execErr instanceof AllProvidersFailedError) {
        if (execErr.lastErrorWasValidation) {
          console.warn('[extract] Configured AI providers returned invalid JSON; activating deterministic fallback extractor.');
          const unwrapContextTexts = (entries?: Array<string | { id?: string; text: string }>) =>
            entries?.map((e) => (typeof e === 'string' ? e : e.text)) ?? [];

          const deterministicFallback = buildDeterministicAuditFallback({
            text,
            refinement,
            targetLanguage,
            detectedLanguages: baselineLanguageDetection.detectedLanguages,
            speakerSegments: additiveFields.speakerSegments,
            currentResult: additiveFields.currentResult
              ? {
                  summary: additiveFields.currentResult.summary,
                  actionItems: unwrapContextTexts(additiveFields.currentResult.actionItems),
                  possibleActionItems: unwrapContextTexts(additiveFields.currentResult.possibleActionItems),
                  openQuestionsAndBlockers: unwrapContextTexts(additiveFields.currentResult.openQuestionsAndBlockers),
                }
              : null,
          });
          return await persistAndRespond(deterministicFallback, {
            providerUsed: 'deterministic-fallback',
            modelUsed: 'deterministic-fallback',
            fallback: true,
            fallbackReason: execErr.message,
          });
        }

        return NextResponse.json(
          {
            error: execErr.message,
            details: execErr.attempts.map((a) => `${a.provider}: ${a.reason}`).join(' | '),
            type: execErr.statusCode === 429 ? 'Rate Limit Error' : 'Provider Availability Error',
            attempts: execErr.attempts,
          },
          { status: execErr.statusCode }
        );
      }

      throw execErr;
    }
  } catch (err: unknown) {
    if (err instanceof EnvConfigError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    const details = err instanceof Error ? err.message : undefined;
    console.error("API Error:", err);
    return NextResponse.json({ error: "Internal Server Error", details }, { status: 500 });
  }
}
