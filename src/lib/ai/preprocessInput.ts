export interface PreprocessAuditInputResult {
  normalizedText: string;
  taggedText: string;
  lineMap: Record<string, string>;
  wordCount: number;
  preferenceHeader: string | null;
}

const PREFERENCE_PREFIX_RE = /^(\[User Preferences:[^\]]*\])\s*/i;

// Common English hesitation/stutter/function words safe to deduplicate when
// consecutively repeated ("the the the" -> "the", "is is" -> "is"), without
// touching speaker names, numbers, dates, or Indian/multilingual scripts.
const FILLER_REPEAT_RE =
  /\b(the|a|an|is|are|was|were|be|to|of|in|on|at|for|with|from|by|and|or|but|so|um|uh|er|ah|hmm|well|like|we|you|they|he|she|it|i|this|that|these|those|please|just|also|very|really)\b(?:\s+\1\b)+/gi;

function collapseDuplicateFillers(segment: string): string {
  return segment
    .replace(FILLER_REPEAT_RE, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function splitLineIntoSentences(line: string): string[] {
  const speakerPrefixMatch = line.match(
    /^((?:Speaker\s+(?:\[\d+\]|\d+)(?:\s*\([^)]+\))?|[\p{L}][\p{L}0-9_.-]{1,24})(?:\s*\[[^\]]+\])?:\s*)(.+)$/iu
  );
  if (speakerPrefixMatch && line.length <= 220) {
    // Keep compact speaker turns intact as single verifiable line entries
    return [line];
  }

  const parts = line
    .split(/(?<=[.!?।])\s+(?=[^\s])/)
    .map((part) => part.trim())
    .filter(Boolean);

  return parts.length > 0 ? parts : [line];
}

/**
 * Deterministically normalizes raw user text, strips consecutive duplicate
 * hesitation/filler stutters, and prefixes logical sentences/turns with
 * `[L1]`, `[L2]`, ... alongside an exact `lineMap` for zero-drift quote hydration.
 */
export function preprocessAuditInput(rawText: string): PreprocessAuditInputResult {
  const safeInput = typeof rawText === 'string' ? rawText : '';
  const normalizedLineEndings = safeInput.replace(/\r\n?/g, '\n').trim();

  let preferenceHeader: string | null = null;
  let bodyText = normalizedLineEndings;

  const prefMatch = normalizedLineEndings.match(PREFERENCE_PREFIX_RE);
  if (prefMatch) {
    preferenceHeader = prefMatch[1].trim();
    bodyText = normalizedLineEndings.slice(prefMatch[0].length).trim();
  }

  const rawLines = bodyText
    .split(/\n+/)
    .map((line) => collapseDuplicateFillers(line))
    .filter(Boolean);

  const logicalUnits: string[] = [];
  for (const line of rawLines) {
    const sentences = splitLineIntoSentences(line);
    for (const sentence of sentences) {
      const cleaned = collapseDuplicateFillers(sentence);
      if (cleaned) {
        logicalUnits.push(cleaned);
      }
    }
  }

  if (logicalUnits.length === 0 && bodyText.trim()) {
    logicalUnits.push(collapseDuplicateFillers(bodyText));
  }

  const lineMap: Record<string, string> = {};
  const taggedLines: string[] = [];

  logicalUnits.forEach((unit, index) => {
    const lineId = `L${index + 1}`;
    lineMap[lineId] = unit;
    taggedLines.push(`[${lineId}] ${unit}`);
  });

  const normalizedBody = logicalUnits.join('\n');
  const normalizedText = normalizedBody || bodyText;
  const taggedBody = taggedLines.join('\n');
  const taggedText = preferenceHeader
    ? `${preferenceHeader}\n\n${taggedBody}`
    : taggedBody;

  const wordCount = normalizedText
    ? normalizedText.split(/\s+/).filter(Boolean).length
    : 0;

  return {
    normalizedText,
    taggedText,
    lineMap,
    wordCount,
    preferenceHeader,
  };
}
