export type GroundingStatus = 'verified' | 'unverified';
export type GroundedSection = 'action' | 'possible' | 'blocker';

export interface GroundedItemInput {
  text: string;
  englishText?: string | null;
  section?: GroundedSection;
  source_line?: string | null;
  quote_snippet?: string | null;
  condition_tag?: string | null;
  conflict_note?: string | null;
  owner?: string | null;
  priority?: 'High' | 'Medium' | 'Low' | null;
  dueHint?: string | null;
  refinedNote?: string | null;
}

export interface VerifiedGroundedItem {
  text: string;
  section: GroundedSection;
  source_line: string | null;
  quote_snippet: string | null;
  grounding_status: GroundingStatus;
  grounding_note: string | null;
  condition_tag: string | null;
  conflict_note: string | null;
  owner?: string;
  priority?: 'High' | 'Medium' | 'Low';
  dueHint?: string;
  refinedNote?: string;
}

const WEEKDAYS_RE =
  /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi;
const MONTHS_RE =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/gi;
const QUARTERS_RE = /\bq[1-4]\b/gi;
const NUMERIC_OR_CURRENCY_RE = /(?:^|[^a-z0-9])((?:[$€£₹]\s*)?\d[\d,]*(?:\.\d+)?(?:k|m|b|%)?)(?=$|[^a-z0-9])/gi;

const WEEKDAY_STOP_CONTEXT_RE = /\bmay\b/i;

const INDIC_DIGIT_ZERO_CODES = [
  0x0966, // Devanagari ०-९
  0x09e6, // Bengali ০-৯
  0x0a66, // Gurmukhi ੦-૯
  0x0ae6, // Gujarati ૦-૯
  0x0b66, // Odia ୦-୯
  0x0be6, // Tamil ௦-௯
  0x0c66, // Telugu ౦-౯
  0x0ce6, // Kannada ೦-೯
  0x0d66, // Malayalam ൦-൯
  0x0660, // Arabic-Indic ٠-٩
];

function normalizeDigitsToAscii(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    let converted: string | null = null;
    for (const zeroCode of INDIC_DIGIT_ZERO_CODES) {
      if (code >= zeroCode && code <= zeroCode + 9) {
        converted = String(code - zeroCode);
        break;
      }
    }
    out += converted ?? input[i];
  }
  return out;
}

function normalizeForSubstring(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSourceLineRefs(rawSourceLine?: string | null): string[] {
  if (!rawSourceLine || typeof rawSourceLine !== 'string') return [];
  const matches = rawSourceLine.toUpperCase().match(/\bL?\d+\b/g);
  if (!matches) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of matches) {
    const id = token.startsWith('L') ? token : `L${token}`;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function buildNumericVariants(token: string): string[] {
  const lower = token.toLowerCase().replace(/[$€£₹,\s]/g, '');
  const variants = new Set<string>([lower]);

  if (lower.endsWith('%')) {
    variants.add(lower.slice(0, -1));
  }
  if (/^\d+(?:\.\d+)?k$/.test(lower)) {
    const num = Number(lower.slice(0, -1));
    if (Number.isFinite(num)) {
      variants.add(String(num * 1000));
    }
  }
  if (/^\d+(?:\.\d+)?$/.test(lower)) {
    const num = Number(lower);
    if (Number.isFinite(num) && num >= 1000 && num % 1000 === 0) {
      variants.add(`${num / 1000}k`);
    }
  }
  return Array.from(variants);
}

function findMissingFactsInSource(
  itemText: string,
  normalizedText: string,
  isCrossScript = false
): string[] {
  const missing: string[] = [];
  const asciiItemText = normalizeDigitsToAscii(itemText);
  const sourceLower = normalizeDigitsToAscii(normalizedText).toLowerCase();
  const sourceNumbersNormalized = sourceLower.replace(/,/g, '');

  // 1. Standalone numbers, currency amounts, percentages (excluding Q1-Q4 or alphanumeric codes)
  const rawNums = Array.from(asciiItemText.matchAll(NUMERIC_OR_CURRENCY_RE), (m) => m[1]);
  for (const rawNum of rawNums) {
    const variants = buildNumericVariants(rawNum);
    const found = variants.some((v) => {
      if (!v) return true;
      const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?:^|[^0-9a-z])${escaped}(?:$|[^0-9a-z])`, 'i').test(
        sourceNumbersNormalized
      );
    });
    if (!found) {
      missing.push(rawNum);
    }
  }

  if (isCrossScript) {
    // Translated non-English text uses translated weekday/month names cleanly verified via English counterpart
    return Array.from(new Set(missing));
  }

  // 2. Weekdays
  const weekdays = asciiItemText.match(WEEKDAYS_RE) || [];
  for (const day of weekdays) {
    if (!new RegExp(`\\b${day}\\b`, 'i').test(sourceLower)) {
      missing.push(day);
    }
  }

  // 3. Month names ("may" only checked as capitalized Month or prepositional date context)
  const months = asciiItemText.match(MONTHS_RE) || [];
  for (const month of months) {
    if (WEEKDAY_STOP_CONTEXT_RE.test(month)) {
      const explicitMayDate =
        /\bMay\b/.test(asciiItemText) &&
        /\b(in|by|on|before|after|until|during)\s+May\b|\bMay\s+\d{1,2}\b/.test(
          asciiItemText
        );
      if (!explicitMayDate) continue;
    }
    if (!new RegExp(`\\b${month}\\b`, 'i').test(sourceLower)) {
      missing.push(month);
    }
  }

  // 4. Fiscal quarters (Q1-Q4)
  const quarters = asciiItemText.match(QUARTERS_RE) || [];
  for (const q of quarters) {
    if (!new RegExp(`\\b${q}\\b`, 'i').test(sourceLower)) {
      missing.push(q);
    }
  }

  return Array.from(new Set(missing));
}

/**
 * Hydrates `quote_snippet` verbatim from `lineMap[source_line]` and runs a fast
 * deterministic verification pass (substring quote check + numbers/currency/dates check)
 * over extracted items. Handles cross-script translations cleanly without false flags.
 */
export function verifyAuditGrounding(params: {
  items: GroundedItemInput[];
  normalizedText: string;
  lineMap: Record<string, string>;
  targetLanguage?: string;
}): VerifiedGroundedItem[] {
  const { items, normalizedText, lineMap, targetLanguage } = params;
  const normalizedSource = normalizeForSubstring(normalizedText);
  const isCrossScriptTarget = Boolean(
    targetLanguage &&
      targetLanguage.trim().toLowerCase() !== 'english' &&
      targetLanguage.trim().toLowerCase() !== 'same as input language'
  );

  return items
    .filter((item) => item && typeof item.text === 'string' && item.text.trim())
    .map((item) => {
      const lineRefs = parseSourceLineRefs(item.source_line);
      const matchedLineIds = lineRefs.filter((id) => Boolean(lineMap[id]));

      let resolvedSourceLine: string | null =
        matchedLineIds.length > 0 ? matchedLineIds.join(',') : null;
      let resolvedQuote: string | null = null;
      let groundingStatus: GroundingStatus = 'verified';
      const notes: string[] = [];

      const textForLexicalCheck = item.englishText?.trim() || item.text.trim();

      if (matchedLineIds.length > 0) {
        resolvedQuote = matchedLineIds.map((id) => lineMap[id]).join(' ');
      } else {
        const modelQuote =
          typeof item.quote_snippet === 'string' && item.quote_snippet.trim()
            ? item.quote_snippet.trim()
            : null;
        resolvedQuote = modelQuote;

        if (modelQuote) {
          const normQuote = normalizeForSubstring(modelQuote);
          if (!normQuote || !normalizedSource.includes(normQuote)) {
            groundingStatus = 'unverified';
            notes.push('Quote snippet not found verbatim in source text');
          }
        } else if (lineRefs.length > 0) {
          resolvedSourceLine = lineRefs.join(',');
          groundingStatus = 'unverified';
          notes.push(`Referenced line (${resolvedSourceLine}) does not exist in source`);
        } else if (normalizedSource.length > 0) {
          // Fallback lexical overlap check against English counterpart (never false-flagging non-Latin translation)
          const itemTokens = normalizeForSubstring(textForLexicalCheck)
            .split(' ')
            .filter((t) => t.length >= 4);
          const matchedTokens = itemTokens.filter((t) => normalizedSource.includes(t));
          if (!isCrossScriptTarget && itemTokens.length > 0 && matchedTokens.length === 0) {
            groundingStatus = 'unverified';
            notes.push('No matching source line or lexical overlap found');
          }
        }
      }

      const missingFacts = findMissingFactsInSource(
        textForLexicalCheck,
        normalizedText,
        isCrossScriptTarget && !item.englishText
      );
      if (missingFacts.length > 0) {
        groundingStatus = 'unverified';
        notes.push(
          `Numeric/date detail not found in source text (${missingFacts.slice(0, 3).join(', ')})`
        );
      }

      return {
        text: item.text.trim(),
        section: item.section ?? 'action',
        source_line: resolvedSourceLine,
        quote_snippet: resolvedQuote,
        grounding_status: groundingStatus,
        grounding_note: notes.length > 0 ? notes.join('; ') : null,
        condition_tag:
          typeof item.condition_tag === 'string' && item.condition_tag.trim()
            ? item.condition_tag.trim()
            : null,
        conflict_note:
          typeof item.conflict_note === 'string' && item.conflict_note.trim()
            ? item.conflict_note.trim()
            : null,
        ...(typeof item.owner === 'string' && item.owner.trim()
          ? { owner: item.owner.trim() }
          : {}),
        ...(item.priority ? { priority: item.priority } : {}),
        ...(typeof item.dueHint === 'string' && item.dueHint.trim()
          ? { dueHint: item.dueHint.trim() }
          : {}),
        ...(typeof item.refinedNote === 'string' && item.refinedNote.trim()
          ? { refinedNote: item.refinedNote.trim() }
          : {}),
      };
    });
}
