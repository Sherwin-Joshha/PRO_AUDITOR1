import type { SpeakerSegment, TranscriptTurn } from '@/types/audit';

export interface TranscriptLine {
  id: string;
  speaker?: string;
  speakerLabel?: string;
  language?: string;
  text: string;
  rawLine: string;
}

const PREFERENCE_LINE_RE = /^\[User Preferences:[^\]]*\]$/i;
const SPEAKER_LINE_RE =
  /^(Speaker\s+(?:\[(\d+)\]|(\d+))(?:\s*\(([^)]+)\))?)(?:\s*\[([^\]]+)\])?\s*:\s*(.+)$/i;

/** Converts `Speaker [1] (Name)` -> `Speaker 1 (Name)` for clean pill labels. */
function toPillSpeakerName(rawSpeaker: string): string {
  return rawSpeaker.replace(/^Speaker\s+\[(\d+)\]/i, 'Speaker $1').trim();
}

/** Converts `Speaker 1 (Name)` -> `Speaker [1] (Name)` for structured transcript box display. */
export function toBracketedSpeakerLabel(rawSpeaker: string): string {
  if (/^Speaker\s+\[\d+\]/i.test(rawSpeaker)) return rawSpeaker.trim();
  return rawSpeaker.replace(/^Speaker\s+(\d+)/i, 'Speaker [$1]').trim();
}

/** Parses manually edited or normalized transcript text cleanly into `TranscriptTurn[]`. */
export function parseTurnsFromFormattedText(rawText: string): TranscriptTurn[] {
  const cleanedLines = (rawText || '')
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter((line) => Boolean(line) && !PREFERENCE_LINE_RE.test(line));

  const turns: TranscriptTurn[] = [];
  for (const line of cleanedLines) {
    const m = line.match(SPEAKER_LINE_RE);
    if (!m) continue;
    const speakerId = toPillSpeakerName(m[1]);
    const speakerLabel = toBracketedSpeakerLabel(m[1]);
    const languageTag = (m[5] || 'English').trim();
    const languages = languageTag
      .split(/\s*\+\s*/)
      .map((l) => l.trim())
      .filter(Boolean);
    turns.push({
      turnIndex: turns.length,
      speakerId,
      speakerLabel,
      languages: languages.length > 0 ? languages : ['English'],
      languageTag,
      text: m[6].trim(),
    });
  }
  return turns;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'have',
  'will', 'need', 'must', 'should', 'about', 'before', 'after', 'until', 'next',
  'team', 'make', 'sure', 'also', 'please', 'item', 'action', 'send', 'email',
]);

/** Extracts meaningful lowercase keywords from a phrase for cross-referencing. */
export function extractContextKeywords(text: string): string[] {
  const rawTokens = text
    .toLowerCase()
    .split(/[\s,.;:!?()[\]"'/-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));

  return Array.from(new Set(rawTokens));
}

/** Parses transcript text into speaker-attributed or plain lines for context matching. */
export function parseTranscriptLines(
  rawText: string,
  speakerSegments?: SpeakerSegment[] | null,
  turns?: TranscriptTurn[] | null
): TranscriptLine[] {
  if (turns && turns.length > 0) {
    return turns.map((t, idx) => ({
      id: `turn-${idx}`,
      speaker: t.speakerId,
      speakerLabel: t.speakerLabel,
      language: t.languageTag,
      text: t.text,
      rawLine: `${t.speakerLabel} [${t.languageTag}]: ${t.text}`,
    }));
  }

  const parsedFromText = (rawText || '')
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter((line) => Boolean(line) && !PREFERENCE_LINE_RE.test(line))
    .map((line, idx) => {
      const speakerMatch = line.match(SPEAKER_LINE_RE);
      if (speakerMatch) {
        return {
          id: `line-${idx}`,
          speaker: toPillSpeakerName(speakerMatch[1]),
          speakerLabel: toBracketedSpeakerLabel(speakerMatch[1]),
          language: speakerMatch[5]?.trim(),
          text: speakerMatch[6].trim(),
          rawLine: line,
        };
      }
      return {
        id: `line-${idx}`,
        text: line,
        rawLine: line,
      };
    });

  if (parsedFromText.some((l) => Boolean(l.speaker))) {
    return parsedFromText;
  }

  if (speakerSegments && speakerSegments.length > 0) {
    return speakerSegments.map((seg, idx) => ({
      id: `seg-${idx}`,
      speaker: toPillSpeakerName(seg.speaker),
      speakerLabel: toBracketedSpeakerLabel(seg.speaker),
      language: seg.language,
      text: seg.text,
      rawLine: seg.language ? `${toBracketedSpeakerLabel(seg.speaker)} [${seg.language}]: ${seg.text}` : `${toBracketedSpeakerLabel(seg.speaker)}: ${seg.text}`,
    }));
  }

  return parsedFromText;
}

/** Computes keyword overlap score between a query string and a target string. */
export function computeContextMatchScore(query: string, target: string): number {
  const keywords = extractContextKeywords(query);
  if (keywords.length === 0) return 0;
  const lowerTarget = target.toLowerCase();
  let matches = 0;
  for (const kw of keywords) {
    if (lowerTarget.includes(kw)) {
      matches++;
    }
  }
  return matches;
}

/** Finds the best matching transcript lines/turns for a given action item or query. */
export function findMatchingTranscriptLines(
  query: string,
  lines: TranscriptLine[],
  limit = 3
): TranscriptLine[] {
  if (!query.trim() || lines.length === 0) return [];
  return lines
    .map((line) => ({
      line,
      score: computeContextMatchScore(query, `${line.speaker || ''} ${line.text}`),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.line);
}
