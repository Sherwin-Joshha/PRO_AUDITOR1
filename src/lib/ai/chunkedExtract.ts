import type { ActionItemMeta, RefinementAction } from '@/types/audit';

export const CHUNKING_WORD_THRESHOLD = 3000;
export const CHUNK_TARGET_WORDS = 1200;
export const CHUNK_OVERLAP_WORDS = 150;
export const CHUNK_CONCURRENCY_LIMIT = 3;

export interface TranscriptChunk {
  index: number;
  taggedText: string;
  wordCount: number;
}

export interface ChunkAuditPayload {
  summary_english: string;
  action_items_english: string[];
  summary_translated: string;
  action_items_translated: string[];
  possible_action_items_english: string[];
  possible_action_items_translated: string[];
  open_questions_and_blockers_english?: string[];
  open_questions_and_blockers_translated?: string[];
  sentiment: 'positive' | 'neutral' | 'negative';
  confidence_score: number;
  detected_languages?: string[];
  is_mixed_language?: boolean;
  action_item_meta?: ActionItemMeta[];
  possible_item_meta?: Array<{
    id?: string | null;
    text: string;
    source_line?: string | null;
    quote_snippet?: string | null;
    condition_tag?: string | null;
    conflict_note?: string | null;
  }>;
  blocker_meta?: Array<{
    id?: string | null;
    text: string;
    source_line?: string | null;
    quote_snippet?: string | null;
    condition_tag?: string | null;
    conflict_note?: string | null;
  }>;
  item_ids?: {
    action?: string[];
    possible?: string[];
    blocker?: string[];
  };
  refinement_actions?: Array<Omit<RefinementAction, 'id'> & { id?: string | null }>;
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/**
 * Splits `lineMap` (`L1`, `L2`, ...) into overlapping line-tagged chunks (~1,200 words
 * each with ~150 words overlap) while preserving global `[L#]` references.
 */
export function buildOverlappingChunks(
  lineMap: Record<string, string>,
  preferenceHeader: string | null = null,
  targetWords = CHUNK_TARGET_WORDS,
  overlapWords = CHUNK_OVERLAP_WORDS
): TranscriptChunk[] {
  const entries = Object.entries(lineMap);
  if (entries.length === 0) return [];

  const chunks: TranscriptChunk[] = [];
  let startIdx = 0;

  while (startIdx < entries.length) {
    let wordsInChunk = 0;
    let endIdx = startIdx;

    while (endIdx < entries.length) {
      const lineWords = countWords(entries[endIdx][1]);
      if (endIdx > startIdx && wordsInChunk + lineWords > targetWords) {
        break;
      }
      wordsInChunk += lineWords;
      endIdx++;
    }

    const slice = entries.slice(startIdx, endIdx);
    const taggedBody = slice.map(([id, text]) => `[${id}] ${text}`).join('\n');
    chunks.push({
      index: chunks.length,
      taggedText: preferenceHeader ? `${preferenceHeader}\n\n${taggedBody}` : taggedBody,
      wordCount: wordsInChunk,
    });

    if (endIdx >= entries.length) {
      break;
    }

    // Backtrack from endIdx to preserve ~overlapWords along clean line boundaries
    let carriedWords = 0;
    let nextStart = endIdx;
    while (nextStart > startIdx + 1 && carriedWords < overlapWords) {
      nextStart--;
      carriedWords += countWords(entries[nextStart][1]);
    }
    startIdx = Math.max(nextStart, startIdx + 1);
  }

  return chunks;
}

/** Runs async factory tasks in parallel with a strict maximum concurrency cap. */
export async function runWithConcurrencyLimit<T>(
  tasks: Array<() => Promise<T>>,
  concurrency = CHUNK_CONCURRENCY_LIMIT
): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const myIndex = cursor++;
      if (myIndex >= tasks.length) return;
      results[myIndex] = await tasks[myIndex]();
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), tasks.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function normalizeForDedupe(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function dedupePairedItems(
  enList: string[],
  trList: string[]
): { en: string[]; tr: string[] } {
  const seen = new Set<string>();
  const outEn: string[] = [];
  const outTr: string[] = [];

  for (let i = 0; i < enList.length; i++) {
    const enItem = enList[i]?.trim();
    const trItem = (trList[i] ?? enList[i])?.trim();
    if (!enItem) continue;
    const key = normalizeForDedupe(enItem);
    if (!seen.has(key)) {
      seen.add(key);
      outEn.push(enItem);
      outTr.push(trItem || enItem);
    }
  }

  return { en: outEn, tr: outTr };
}

function stitchSummaries(summaries: string[]): string {
  const seenSentences = new Set<string>();
  const orderedSentences: string[] = [];

  for (const summary of summaries) {
    const sentences = summary
      .split(/(?<=[.!?।])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sentence of sentences) {
      const key = normalizeForDedupe(sentence);
      if (!seenSentences.has(key)) {
        seenSentences.add(key);
        orderedSentences.push(sentence);
      }
    }
  }

  return orderedSentences.join(' ').trim();
}

/**
 * Deterministically merges parallel chunk extraction results while deduplicating
 * overlapping action items, possible items, blockers, and metadata entries.
 */
export function mergeChunkAuditResults(
  chunks: ChunkAuditPayload[]
): ChunkAuditPayload {
  if (chunks.length === 1) {
    return chunks[0];
  }

  const allMainEn: string[] = [];
  const allMainTr: string[] = [];
  const allPossibleEn: string[] = [];
  const allPossibleTr: string[] = [];
  const allBlockersEn: string[] = [];
  const allBlockersTr: string[] = [];
  const allActionMeta: ActionItemMeta[] = [];
  const allPossibleMeta: NonNullable<ChunkAuditPayload['possible_item_meta']> = [];
  const allBlockerMeta: NonNullable<ChunkAuditPayload['blocker_meta']> = [];
  const langs = new Set<string>();

  let sentimentScore = 0;
  let confidenceSum = 0;

  for (const chunk of chunks) {
    allMainEn.push(...chunk.action_items_english);
    allMainTr.push(...chunk.action_items_translated);
    allPossibleEn.push(...chunk.possible_action_items_english);
    allPossibleTr.push(...chunk.possible_action_items_translated);
    allBlockersEn.push(...(chunk.open_questions_and_blockers_english || []));
    allBlockersTr.push(...(chunk.open_questions_and_blockers_translated || []));

    if (chunk.action_item_meta) allActionMeta.push(...chunk.action_item_meta);
    if (chunk.possible_item_meta) allPossibleMeta.push(...chunk.possible_item_meta);
    if (chunk.blocker_meta) allBlockerMeta.push(...chunk.blocker_meta);
    if (chunk.detected_languages) {
      chunk.detected_languages.forEach((l) => langs.add(l));
    }

    sentimentScore += chunk.sentiment === 'positive' ? 1 : chunk.sentiment === 'negative' ? -1 : 0;
    confidenceSum += chunk.confidence_score;
  }

  const dedupedMain = dedupePairedItems(allMainEn, allMainTr);
  const mainKeys = new Set(dedupedMain.en.map(normalizeForDedupe));

  const dedupedPossibleRaw = dedupePairedItems(allPossibleEn, allPossibleTr);
  const dedupedPossibleEn: string[] = [];
  const dedupedPossibleTr: string[] = [];
  dedupedPossibleRaw.en.forEach((item, idx) => {
    if (!mainKeys.has(normalizeForDedupe(item))) {
      dedupedPossibleEn.push(item);
      dedupedPossibleTr.push(dedupedPossibleRaw.tr[idx]);
    }
  });

  const dedupedBlockers = dedupePairedItems(allBlockersEn, allBlockersTr);
  const detectedLanguages = Array.from(langs);
  const mergedSentiment: 'positive' | 'neutral' | 'negative' =
    sentimentScore > 0 ? 'positive' : sentimentScore < 0 ? 'negative' : 'neutral';

  return {
    summary_english: stitchSummaries(chunks.map((c) => c.summary_english)),
    summary_translated: stitchSummaries(chunks.map((c) => c.summary_translated)),
    action_items_english: dedupedMain.en,
    action_items_translated: dedupedMain.tr,
    possible_action_items_english: dedupedPossibleEn,
    possible_action_items_translated: dedupedPossibleTr,
    open_questions_and_blockers_english: dedupedBlockers.en,
    open_questions_and_blockers_translated: dedupedBlockers.tr,
    sentiment: mergedSentiment,
    confidence_score: Number((confidenceSum / chunks.length).toFixed(2)),
    detected_languages: detectedLanguages.length > 0 ? detectedLanguages : undefined,
    is_mixed_language: detectedLanguages.length > 1 || chunks.some((c) => Boolean(c.is_mixed_language)),
    action_item_meta: allActionMeta.length > 0 ? allActionMeta : undefined,
    possible_item_meta: allPossibleMeta.length > 0 ? allPossibleMeta : undefined,
    blocker_meta: allBlockerMeta.length > 0 ? allBlockerMeta : undefined,
  };
}
