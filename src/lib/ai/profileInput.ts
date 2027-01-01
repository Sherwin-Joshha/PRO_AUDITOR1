import { detectRomanizedIndicLanguages, SAME_AS_INPUT_LANGUAGE } from '@/lib/language';

export type AuditInputProfile =
  | 'multilingual'
  | 'long_context'
  | 'high_conflict_english'
  | 'standard';

export interface ProfileAuditInputParams {
  rawText: string;
  wordCount: number;
  detectedLanguages?: string[];
  outputLanguage?: string;
}

export interface ProfileAuditInputResult {
  profile: AuditInputProfile;
  isMultilingual: boolean;
  isLongContext: boolean;
  hasConflicts: boolean;
  reason: string;
}

export interface ProfileRefinementInputParams {
  refinementInstruction: string;
  currentAudit: {
    summary?: string;
    action_items?: unknown[];
    possible_action_items?: unknown[];
    open_questions_and_blockers?: unknown[];
    actionItems?: unknown[];
    possibleActionItems?: unknown[];
    openQuestionsAndBlockers?: unknown[];
  };
  detectedLanguages?: string[];
  outputLanguage?: string;
  wordCount?: number;
}

export interface ProfileRefinementInputResult {
  profile: AuditInputProfile;
  isMultilingual: boolean;
  isComplexDelta: boolean;
  isLongContext: boolean;
  reason: string;
}

const PREFERENCE_PREFIX_RE = /^\[User Preferences:[^\]]*\]\s*/i;
const INDIC_AND_NON_LATIN_RE =
  /[\u0900-\u0DFF\u0600-\u06FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/;
const LANGUAGE_TAG_BRACKET_RE =
  /\[(?:Hindi|Kannada|Tamil|Telugu|Malayalam|Marathi|Bengali|Gujarati|Punjabi|Odia|Urdu|Spanish|French|German|Arabic|Japanese|Korean|Chinese)(?:\s*\+\s*[^\]]+)?\]/i;
const CONFLICT_MARKERS_RE =
  /\b(?:don'?t|do\s+not|instead|hold\s+off|on\s+hold|cancel|cancelled|canceled|but|however|versus|vs\.?|or\s+maybe|ignore\s+the\s+previous|never\s+mind|not\s+sure|unless|retract)\b/i;
const COMPLEX_DELTA_RE =
  /\b(?:cancel|cancelled|canceled|drop|remove|delete|replace|overwrite|move|shift|promote|demote|instead|update\s+all|all\s+items|both|conflict|contradict|approved|approve|retract|supersede|versus|vs\.?)\b/i;

function evaluateMultilingualSignals(params: {
  text: string;
  detectedLanguages?: string[];
  outputLanguage?: string;
}): {
  isMultilingual: boolean;
  hasNonEnglishOutput: boolean;
  outLang: string;
  hasNonEnglishDetected: boolean;
  hasUnicodeNonLatin: boolean;
  hasSpeakerLanguageTag: boolean;
} {
  const normalizedDetected = (params.detectedLanguages || [])
    .map((lang) => lang.trim())
    .filter(Boolean);
  const hasNonEnglishDetected =
    normalizedDetected.length > 1 ||
    normalizedDetected.some((lang) => lang.toLowerCase() !== 'english');

  const outLang = (params.outputLanguage || 'English').trim();
  const outLangLower = outLang.toLowerCase();
  const hasNonEnglishOutput =
    Boolean(outLang) &&
    outLangLower !== 'english' &&
    outLangLower !== SAME_AS_INPUT_LANGUAGE.toLowerCase();

  const hasUnicodeNonLatin = INDIC_AND_NON_LATIN_RE.test(params.text);
  const hasSpeakerLanguageTag = LANGUAGE_TAG_BRACKET_RE.test(params.text);
  const hasRomanizedIndic =
    detectRomanizedIndicLanguages(params.text).languages.length > 0;

  return {
    isMultilingual:
      hasNonEnglishDetected ||
      hasNonEnglishOutput ||
      hasUnicodeNonLatin ||
      hasSpeakerLanguageTag ||
      hasRomanizedIndic,
    hasNonEnglishOutput,
    outLang,
    hasNonEnglishDetected,
    hasUnicodeNonLatin,
    hasSpeakerLanguageTag,
  };
}

function unwrapAuditTextEntries(entries?: unknown[]): string[] {
  if (!Array.isArray(entries)) return [];
  const out: string[] = [];
  for (const entry of entries) {
    if (typeof entry === 'string' && entry.trim()) {
      out.push(entry.trim());
    } else if (entry && typeof entry === 'object' && 'text' in entry) {
      const textVal = (entry as { text?: unknown }).text;
      if (typeof textVal === 'string' && textVal.trim()) {
        out.push(textVal.trim());
      }
    }
  }
  return out;
}

/**
 * Deterministically profiles an audit request so Tier 5 Auto-Router can pick the
 * strongest backup model candidate pool when all 4 direct tiers fail.
 */
export function profileAuditInput(
  params: ProfileAuditInputParams
): ProfileAuditInputResult {
  const cleanText = (params.rawText || '').replace(PREFERENCE_PREFIX_RE, '').trim();
  const wordCount =
    typeof params.wordCount === 'number' && Number.isFinite(params.wordCount)
      ? params.wordCount
      : cleanText
      ? cleanText.split(/\s+/).filter(Boolean).length
      : 0;

  const multi = evaluateMultilingualSignals({
    text: cleanText,
    detectedLanguages: params.detectedLanguages,
    outputLanguage: params.outputLanguage,
  });

  const isLongContext = wordCount >= 2500;
  const hasConflicts = CONFLICT_MARKERS_RE.test(cleanText);

  if (multi.isMultilingual) {
    const reason =
      multi.hasNonEnglishOutput &&
      !multi.hasNonEnglishDetected &&
      !multi.hasUnicodeNonLatin &&
      !multi.hasSpeakerLanguageTag
        ? `Multilingual output requested (${multi.outLang})`
        : 'Multilingual/code-mixed input detected';
    return {
      profile: 'multilingual',
      isMultilingual: true,
      isLongContext,
      hasConflicts,
      reason,
    };
  }

  if (isLongContext) {
    return {
      profile: 'long_context',
      isMultilingual: false,
      isLongContext: true,
      hasConflicts,
      reason: `Long transcript (${wordCount.toLocaleString('en-US')} words >= 2,500)`,
    };
  }

  if (hasConflicts) {
    return {
      profile: 'high_conflict_english',
      isMultilingual: false,
      isLongContext: false,
      hasConflicts: true,
      reason: 'Conflicting or conditional instructions detected in transcript',
    };
  }

  return {
    profile: 'standard',
    isMultilingual: false,
    isLongContext: false,
    hasConflicts: false,
    reason: 'Standard English audit transcript',
  };
}

/**
 * Deterministically profiles BOTH the existing audit output and the user's Refine Assumption
 * instruction so Tier 5 Auto-Router selects the strongest delta-patching backup pool.
 */
export function profileRefinementInput(
  params: ProfileRefinementInputParams
): ProfileRefinementInputResult {
  const instruction = (params.refinementInstruction || '').trim();
  const audit = params.currentAudit || {};
  const summaryText = typeof audit.summary === 'string' ? audit.summary.trim() : '';
  const actionTexts = unwrapAuditTextEntries(audit.action_items ?? audit.actionItems);
  const possibleTexts = unwrapAuditTextEntries(
    audit.possible_action_items ?? audit.possibleActionItems
  );
  const blockerTexts = unwrapAuditTextEntries(
    audit.open_questions_and_blockers ?? audit.openQuestionsAndBlockers
  );

  const combinedItemCount =
    actionTexts.length + possibleTexts.length + blockerTexts.length;
  const combinedText = [instruction, summaryText, ...actionTexts, ...possibleTexts, ...blockerTexts]
    .filter(Boolean)
    .join('\n');

  let serializedLength = combinedText.length;
  try {
    serializedLength = JSON.stringify(audit).length + instruction.length;
  } catch {
    // Keep string fallback length
  }

  const computedWordCount = combinedText ? combinedText.split(/\s+/).filter(Boolean).length : 0;
  const effectiveWordCount =
    typeof params.wordCount === 'number' && Number.isFinite(params.wordCount)
      ? Math.max(params.wordCount, computedWordCount)
      : computedWordCount;

  const multi = evaluateMultilingualSignals({
    text: combinedText,
    detectedLanguages: params.detectedLanguages,
    outputLanguage: params.outputLanguage,
  });

  const isLongContext = effectiveWordCount >= 2500 || serializedLength >= 12_000;
  const hasDeltaKeywords = COMPLEX_DELTA_RE.test(instruction);
  const isComplexDelta = hasDeltaKeywords || combinedItemCount >= 10;

  if (multi.isMultilingual) {
    const reason =
      multi.hasNonEnglishOutput &&
      !multi.hasNonEnglishDetected &&
      !multi.hasUnicodeNonLatin &&
      !multi.hasSpeakerLanguageTag
        ? `Multilingual refinement output requested (${multi.outLang})`
        : 'Multilingual/code-mixed refinement context detected';
    return {
      profile: 'multilingual',
      isMultilingual: true,
      isComplexDelta,
      isLongContext,
      reason,
    };
  }

  if (isLongContext) {
    return {
      profile: 'long_context',
      isMultilingual: false,
      isComplexDelta,
      isLongContext: true,
      reason: `Long refinement payload (${effectiveWordCount.toLocaleString('en-US')} words, ${serializedLength.toLocaleString('en-US')} chars)`,
    };
  }

  if (isComplexDelta) {
    return {
      profile: 'high_conflict_english',
      isMultilingual: false,
      isComplexDelta: true,
      isLongContext: false,
      reason: hasDeltaKeywords
        ? 'Multi-section/conflict delta refinement instruction'
        : `Large delta refinement (${combinedItemCount} audit items)`,
    };
  }

  return {
    profile: 'standard',
    isMultilingual: false,
    isComplexDelta: false,
    isLongContext: false,
    reason: 'Standard English assumption refinement',
  };
}
