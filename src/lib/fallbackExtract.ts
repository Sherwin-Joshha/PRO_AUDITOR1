import { inferConditionHint, inferConflictNote, resolveActionItemMeta } from '@/lib/actionMeta';
import { detectLanguagesFromText, mergeDetectedLanguages } from '@/lib/language';
import type { ActionItemMeta, SpeakerSegment } from '@/types/audit';

export interface DeterministicAuditFallbackInput {
  text: string;
  refinement?: string;
  targetLanguage?: string;
  detectedLanguages?: string[] | null;
  speakerSegments?: SpeakerSegment[] | null;
  currentResult?: {
    summary?: string;
    actionItems?: string[];
    possibleActionItems?: string[];
    openQuestionsAndBlockers?: string[];
  } | null;
}

export interface DeterministicAuditFallbackOutput {
  summary_english: string;
  action_items_english: string[];
  summary_translated: string;
  action_items_translated: string[];
  possible_action_items_english: string[];
  possible_action_items_translated: string[];
  open_questions_and_blockers_english: string[];
  open_questions_and_blockers_translated: string[];
  sentiment: 'positive' | 'neutral' | 'negative';
  confidence_score: number;
  detected_languages: string[];
  is_mixed_language: boolean;
  action_item_meta: ActionItemMeta[];
}

function stripPreferencesPrefix(raw: string): string {
  return raw.replace(/^\[User Preferences:[^\]]*\]\s*/i, '').trim();
}

function splitCandidateClauses(text: string): string[] {
  return text
    .split(/(?<=[.!?।])\s+|\r?\n+/)
    .map((line) =>
      line.replace(/^Speaker\s+(?:\[\d+\]|\d+)(?:\s*\([^)]+\))?(?:\s*\[[^\]]+\])?:\s*/i, '').trim()
    )
    .map((line) => line.replace(/^[-*•\d.)]+\s*/, '').trim())
    .filter((line) => line.length >= 6);
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const cleaned = item.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

function inferSentiment(text: string): 'positive' | 'neutral' | 'negative' {
  const lower = text.toLowerCase();
  if (/(urgent|critical|do not|conflict|discrepanc|missing|risk|error|fail|drop|problem)/.test(lower)) {
    return 'negative';
  }
  if (/(approved|completed|resolved|success|confirmed|achieved|great)/.test(lower)) {
    return 'positive';
  }
  return 'neutral';
}

function looksConditionalOrTentative(clause: string): boolean {
  return /\b(if|maybe|perhaps|possibly|might|unclear|unless|wait|ignore the previous|or don't|or not|whether|tentative|could be)\b/i.test(
    clause
  );
}

function looksOpenQuestionOrBlocker(clause: string): boolean {
  return (
    clause.trim().endsWith('?') ||
    /\b(missing receipts?|blocker|blocked|pending|unclear|which month|discrepanc|can someone remind|don't know|do not know)\b/i.test(
      clause
    )
  );
}

function looksImperativeOrActionable(clause: string): boolean {
  return /\b(approve|buy|sell|sign|ensure|check|review|reconcile|verify|confirm|send|prepare|schedule|update|submit|complete|need to|needs to|must|should|asap|before tomorrow)\b/i.test(
    clause
  );
}

/**
 * Deterministic holistic extractor used when upstream OpenRouter models return
 * malformed JSON or hit temporary upstream availability/rate-limit failures.
 */
export function buildDeterministicAuditFallback(
  input: DeterministicAuditFallbackInput
): DeterministicAuditFallbackOutput {
  const cleanText = stripPreferencesPrefix(input.text || '');
  const langState = mergeDetectedLanguages(
    input.detectedLanguages,
    detectLanguagesFromText(cleanText).detectedLanguages
  );
  const detectedLanguages =
    langState.detectedLanguages.length > 0 ? langState.detectedLanguages : ['English'];

  const clauses = splitCandidateClauses(cleanText);
  const hasConflictInText = Boolean(inferConflictNote(cleanText));

  const mainActions: string[] = [];
  const possibleActions: string[] = [];
  const openQuestions: string[] = [];

  if (input.refinement && input.currentResult) {
    const refinementClean = input.refinement.trim();
    const baseMain = dedupeStrings(input.currentResult.actionItems || []);
    const basePossible = dedupeStrings(input.currentResult.possibleActionItems || []);
    const baseQuestions = dedupeStrings(input.currentResult.openQuestionsAndBlockers || []);

    const isNegativeConfirm = /\b(do not|don't|cancel|reject|never approve|remove|drop)\b/i.test(
      refinementClean
    );
    if (isNegativeConfirm) {
      for (const item of baseMain) {
        if (!/\bapprove\b/i.test(item)) {
          mainActions.push(item);
        }
      }
      mainActions.unshift(refinementClean);
      for (const item of basePossible) {
        if (!/\bdo not approve\b/i.test(item)) {
          possibleActions.push(item);
        }
      }
    } else {
      mainActions.push(...baseMain, refinementClean);
      possibleActions.push(...basePossible);
    }
    openQuestions.push(...baseQuestions);
  } else {
    for (const clause of clauses) {
      const normalizedClause = clause.replace(/\s+/g, ' ').trim();
      const lower = normalizedClause.toLowerCase();

      if (/\bdo not approve\b/i.test(lower) && /\b(maybe|wait|approve)\b/i.test(cleanText.toLowerCase())) {
        possibleActions.push('Do not approve the conflicting transfer or request until clarified.');
        const targetMatch = normalizedClause.match(/do not\s+(approve[^.!?]+)/i);
        if (targetMatch?.[1]) {
          mainActions.push(
            `${targetMatch[1].charAt(0).toUpperCase()}${targetMatch[1].slice(1)} (verify conflicting instructions)`
          );
        }
        continue;
      }

      if (looksConditionalOrTentative(normalizedClause)) {
        possibleActions.push(normalizedClause);
      } else if (looksImperativeOrActionable(normalizedClause)) {
        mainActions.push(normalizedClause);
      } else if (looksOpenQuestionOrBlocker(normalizedClause)) {
        openQuestions.push(normalizedClause);
      }
    }
  }

  const finalMain = dedupeStrings(mainActions).slice(0, 8);
  const finalPossible = dedupeStrings(possibleActions)
    .filter((p) => !finalMain.some((m) => m.toLowerCase() === p.toLowerCase()))
    .slice(0, 8);
  const finalQuestions = dedupeStrings(openQuestions).slice(0, 6);

  if (finalMain.length === 0 && clauses.length > 0 && finalPossible.length === 0) {
    finalMain.push(`Review transcript point: ${clauses[0]}`);
  }

  const summaryBase =
    input.refinement && input.currentResult?.summary
      ? `${input.currentResult.summary} Refined per user instruction: ${input.refinement.trim()}.`
      : clauses.slice(0, 3).join(' ') || cleanText.slice(0, 320) || 'Transcript processed.';

  const conflictSuffix =
    hasConflictInText && !input.refinement
      ? ' Conflicting or ambiguous details detected in the input; verify before execution.'
      : '';

  const summary = `${summaryBase}${conflictSuffix}`.replace(/\s+/g, ' ').trim();
  const sentiment = inferSentiment(input.refinement ? `${cleanText} ${input.refinement}` : cleanText);
  const confidenceScore = 0.65;

  const baseMeta = resolveActionItemMeta(finalMain, null, input.speakerSegments);
  const enrichedMeta: ActionItemMeta[] = baseMeta.map((meta, idx) => {
    const inferredConflict = meta.conflictNote || (idx === 0 ? inferConflictNote(cleanText) : undefined);
    const inferredCondition = meta.conditionHint || inferConditionHint(meta.text);
    return {
      ...meta,
      ...(inferredConflict ? { conflictNote: inferredConflict } : {}),
      ...(inferredCondition ? { conditionHint: inferredCondition } : {}),
      ...(input.refinement ? { refinedNote: 'Refined (Fallback)' } : {}),
    };
  });

  return {
    summary_english: summary,
    action_items_english: finalMain,
    summary_translated: summary,
    action_items_translated: finalMain,
    possible_action_items_english: finalPossible,
    possible_action_items_translated: finalPossible,
    open_questions_and_blockers_english: finalQuestions,
    open_questions_and_blockers_translated: finalQuestions,
    sentiment,
    confidence_score: confidenceScore,
    detected_languages: detectedLanguages,
    is_mixed_language: langState.isMixedLanguage,
    action_item_meta: enrichedMeta,
  };
}
