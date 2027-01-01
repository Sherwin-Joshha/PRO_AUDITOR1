import { z } from 'zod';
import { executeWithFallback } from '@/lib/ai/executeWithFallback';
import { parseJsonResilient } from '@/lib/llmJson';
import {
  detectLanguagesFromText,
  detectRomanizedIndicLanguages,
  mergeDetectedLanguages,
  normalizeLanguageName,
} from '@/lib/language';
import type { SpeakerSegment, TranscriptTurn } from '@/types/audit';

export interface RawTranscriptSegment {
  speakerId?: string;
  start?: number;
  end?: number;
  startSec?: number;
  endSec?: number;
  text: string;
  languageCode?: string | null;
}

export interface NormalizedTranscriptResult {
  rawTranscript: string;
  formattedTranscript: string;
  detectedLanguages: string[];
  isMixedLanguage: boolean;
  hasMultipleSpeakers: boolean;
  speakerCount: number;
  speakerMap: Record<string, string>;
  speakerSegments: SpeakerSegment[];
  turns: TranscriptTurn[];
  crossReferenceTurns: TranscriptTurn[];
  rawSegments: RawTranscriptSegment[];
}

const normalizeLlmSchema = z.object({
  has_multiple_speakers: z.boolean(),
  detected_languages: z.array(z.string()).optional(),
  is_mixed_language: z.boolean().optional(),
  speaker_map: z.record(z.string(), z.string()).optional(),
  segments: z.array(
    z.object({
      speaker: z.string().min(1),
      speaker_name: z.string().nullable().optional(),
      language: z.string().min(1),
      text: z.string().min(1),
      timestamp: z.string().nullable().optional(),
    })
  ),
});

const NON_LATIN_SCRIPT_RE = /[\u0900-\u0DFF\u0600-\u06FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/;
const CONVERSATIONAL_REPLY_START_RE =
  /^(?:yes|yeah|yep|no|nope|sure|okay|ok|sorry|hi|hello|hey|good\s+(?:morning|afternoon|evening)|namaste|haan|hanji|nahi|nahin|accha|achha|theek|abhi|ivathu|ivattu|vanakkam|namaskaram)\b/i;

function normalizeSpeakerBase(rawSpeaker: string): { numberStr: string; baseId: string } {
  const numMatch = rawSpeaker.match(/\d+/);
  const numberStr = numMatch ? numMatch[0] : '1';
  return { numberStr, baseId: `Speaker ${numberStr}` };
}

function buildDisplayNames(
  rawSpeaker: string,
  verifiedName?: string | null
): { speakerId: string; speakerLabel: string; baseId: string } {
  const { numberStr, baseId } = normalizeSpeakerBase(rawSpeaker);
  const cleanName =
    verifiedName &&
    verifiedName.trim() &&
    verifiedName.trim().toLowerCase() !== 'null' &&
    verifiedName.trim().toLowerCase() !== 'unknown'
      ? verifiedName.trim()
      : null;

  return {
    baseId,
    speakerId: cleanName ? `Speaker ${numberStr} (${cleanName})` : `Speaker ${numberStr}`,
    speakerLabel: cleanName ? `Speaker [${numberStr}] (${cleanName})` : `Speaker [${numberStr}]`,
  };
}

/** Formats seconds as M:SS for concise segment timestamps. */
export function formatSecondsClock(seconds?: number): string | undefined {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return undefined;
  }
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Normalizes a per-segment language tag while ensuring Indic languages appear consistently
 * before `English` in code-mixed tags (e.g. `Hindi + English`, `Kannada + English`).
 */
export function formatCanonicalLanguageTag(rawLangs: string[]): string {
  const unique: string[] = [];
  for (const raw of rawLangs) {
    const parts = raw
      .split(/[+,/]/)
      .map((p) => normalizeLanguageName(p))
      .filter((p): p is string => Boolean(p));
    for (const p of parts) {
      if (!unique.includes(p)) unique.push(p);
    }
  }
  if (unique.length === 0) return 'English';
  const nonEnglish = unique.filter((l) => l !== 'English').sort();
  const hasEnglish = unique.includes('English');
  return hasEnglish ? [...nonEnglish, 'English'].join(' + ') : nonEnglish.join(' + ');
}

/**
 * Deterministically detects per-segment spoken language(s) from the segment's own text first,
 * falling back to ASR `segmentLangCode` / `globalLangCode` only when text script/tokens are ambiguous.
 */
export function detectSegmentLanguagesDeterministic(
  text: string,
  segmentLangCode?: string | null,
  globalLangCode?: string | null
): {
  languages: string[];
  tag: string;
  hasNonLatinScript: boolean;
  needsRomanization: boolean;
} {
  // Inspect segment text on its own WITHOUT injecting global language hint blindly across turns
  const textOnlyRes = detectLanguagesFromText(text, null);
  const romanCheck = detectRomanizedIndicLanguages(text);
  const hasNonLatinScript = NON_LATIN_SCRIPT_RE.test(text);

  const combined = new Set<string>();
  const nonEnglishScriptFromText = textOnlyRes.detectedLanguages.filter((l) => l !== 'English');
  for (const l of nonEnglishScriptFromText) {
    combined.add(l);
  }
  for (const rl of romanCheck.languages) {
    combined.add(rl);
  }

  const cleanAsciiWords = text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 2);
  const hasEnglishProse =
    textOnlyRes.detectedLanguages.includes('English') &&
    (combined.size === 0 || romanCheck.hasEnglishTokens || cleanAsciiWords.length >= 3);

  if (hasEnglishProse) {
    combined.add('English');
  }

  // Only consult ASR segment/global code if text inspection found nothing at all
  if (combined.size === 0) {
    const fallbackHint = normalizeLanguageName(segmentLangCode || globalLangCode);
    combined.add(fallbackHint || 'English');
  }

  const list = Array.from(combined);
  const nonEnglish = list.filter((l) => l !== 'English');
  const tag = formatCanonicalLanguageTag(list);
  const needsRomanization = hasNonLatinScript || nonEnglish.length > 0;

  return {
    languages:
      nonEnglish.length > 0 && list.includes('English')
        ? [...nonEnglish.sort(), 'English']
        : list,
    tag,
    hasNonLatinScript,
    needsRomanization,
  };
}

/** Formats transcript turns as `Speaker [N] [(Name)] [Language]: text`. */
export function formatNormalizedTranscriptLines(
  turns: Array<SpeakerSegment | TranscriptTurn>,
  speakerMap: Record<string, string>,
  fallbackPlainText: string,
  hasMultipleSpeakers?: boolean
): string {
  void hasMultipleSpeakers;
  if (!turns || turns.length === 0) {
    return fallbackPlainText;
  }

  const lines = turns
    .map((entry) => {
      const text = entry.text.trim();
      if (!text) return null;
      const rawSpeaker = 'speakerLabel' in entry ? entry.speakerLabel : entry.speaker;
      const existingNameMatch = rawSpeaker.match(/\(([^)]+)\)/);
      const { baseId } = normalizeSpeakerBase(rawSpeaker);
      const verifiedName = existingNameMatch?.[1] || speakerMap[baseId] || null;
      const { speakerLabel } = buildDisplayNames(baseId, verifiedName);
      const rawTag = 'languageTag' in entry ? entry.languageTag : entry.language || 'English';
      const langTag = formatCanonicalLanguageTag([rawTag]);
      return `${speakerLabel} [${langTag}]: ${text}`;
    })
    .filter((line): line is string => Boolean(line));

  return lines.length > 0 ? lines.join('\n') : fallbackPlainText;
}

function splitRawTextFallbackSegments(
  rawTranscript: string,
  segments?: RawTranscriptSegment[]
): RawTranscriptSegment[] {
  if (segments && segments.length > 0) {
    return segments.filter((s) => s.text.trim().length > 0);
  }
  const sentences = rawTranscript
    .split(/(?<=[.!?।])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return sentences.map((text) => ({ text }));
}

function shouldSwitchSpeakerOnTurnBoundary(params: {
  prevText: string;
  curText: string;
  prevLangs: string[];
  curLangs: string[];
  pauseGapSec: number;
}): boolean {
  const { prevText, curText, prevLangs, curLangs, pauseGapSec } = params;
  const prevPrimary = prevLangs[0] || 'English';
  const curPrimary = curLangs[0] || 'English';
  const languageShifted = prevPrimary !== curPrimary;
  const prevAskedQuestion = prevText.trim().endsWith('?');
  const curStartsLikeReply = CONVERSATIONAL_REPLY_START_RE.test(curText.trim());

  if (pauseGapSec >= 0.75 && (prevAskedQuestion || curStartsLikeReply || languageShifted)) {
    return true;
  }
  if (languageShifted && (prevAskedQuestion || curStartsLikeReply || pauseGapSec >= 0.4)) {
    return true;
  }
  if (prevAskedQuestion && curStartsLikeReply) {
    return true;
  }
  return false;
}

function buildTurnsAndSegments(params: {
  items: Array<{
    speakerRaw: string;
    verifiedName?: string | null;
    languages: string[];
    languageTag: string;
    text: string;
    startSec?: number;
    endSec?: number;
  }>;
  speakerMap: Record<string, string>;
}): {
  speakerSegments: SpeakerSegment[];
  turns: TranscriptTurn[];
  speakerCount: number;
} {
  const speakerSegments: SpeakerSegment[] = [];
  const turns: TranscriptTurn[] = [];
  const distinctBaseIds = new Set<string>();

  for (let i = 0; i < params.items.length; i++) {
    const item = params.items[i];
    const cleanText = item.text.trim();
    if (!cleanText) continue;

    const { baseId } = normalizeSpeakerBase(item.speakerRaw);
    const verifiedName = item.verifiedName || params.speakerMap[baseId] || null;
    const { speakerId, speakerLabel } = buildDisplayNames(baseId, verifiedName);
    distinctBaseIds.add(baseId);

    const startSec =
      typeof item.startSec === 'number' && Number.isFinite(item.startSec)
        ? item.startSec
        : undefined;
    const endSec =
      typeof item.endSec === 'number' && Number.isFinite(item.endSec)
        ? item.endSec
        : undefined;
    const clock = formatSecondsClock(startSec);

    speakerSegments.push({
      speaker: speakerId,
      language: item.languageTag,
      text: cleanText,
      ...(clock ? { timestamp: clock } : {}),
    });

    turns.push({
      turnIndex: turns.length,
      speakerId,
      speakerLabel,
      languages: item.languages.length > 0 ? item.languages : ['English'],
      languageTag: item.languageTag,
      text: cleanText,
      ...(startSec !== undefined ? { startSec } : {}),
      ...(endSec !== undefined ? { endSec } : {}),
    });
  }

  return {
    speakerSegments,
    turns,
    speakerCount: Math.max(distinctBaseIds.size, turns.length > 0 ? 1 : 0),
  };
}

function buildDeterministicFallbackResult(
  rawTranscript: string,
  rawSegments: RawTranscriptSegment[],
  primaryLanguageCode?: string | null
): NormalizedTranscriptResult {
  const speakerNumberMap = new Map<string, number>();
  let nextSpeakerNum = 1;
  let currentSpeaker = 'Speaker 1';
  let prevEnd = rawSegments[0]?.endSec ?? rawSegments[0]?.end ?? 0;
  let prevText = '';
  let prevLangs: string[] = [];

  const items: Array<{
    speakerRaw: string;
    languages: string[];
    languageTag: string;
    text: string;
    startSec?: number;
    endSec?: number;
  }> = [];
  const allLangs = new Set<string>();

  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i];
    const det = detectSegmentLanguagesDeterministic(
      seg.text,
      seg.languageCode,
      primaryLanguageCode
    );
    det.languages.forEach((l) => allLangs.add(l));

    const segStart = seg.startSec ?? seg.start;
    const segEnd = seg.endSec ?? seg.end;

    if (seg.speakerId) {
      if (!speakerNumberMap.has(seg.speakerId)) {
        speakerNumberMap.set(seg.speakerId, nextSpeakerNum++);
      }
      currentSpeaker = `Speaker ${speakerNumberMap.get(seg.speakerId)}`;
    } else if (i > 0) {
      const pauseGapSec =
        typeof segStart === 'number' && typeof prevEnd === 'number'
          ? Math.max(0, segStart - prevEnd)
          : 0;
      if (
        shouldSwitchSpeakerOnTurnBoundary({
          prevText,
          curText: seg.text,
          prevLangs,
          curLangs: det.languages,
          pauseGapSec,
        })
      ) {
        currentSpeaker = currentSpeaker === 'Speaker 1' ? 'Speaker 2' : 'Speaker 1';
      }
    }

    if (typeof segEnd === 'number') prevEnd = segEnd;
    prevText = seg.text;
    prevLangs = det.languages;

    items.push({
      speakerRaw: currentSpeaker,
      languages: det.languages,
      languageTag: det.tag,
      text: seg.text.trim(),
      startSec: segStart,
      endSec: segEnd,
    });
  }

  const built = buildTurnsAndSegments({ items, speakerMap: {} });
  const detectedLanguages = Array.from(allLangs);
  const hasMultipleSpeakers = built.speakerCount >= 2;
  const formattedTranscript = formatNormalizedTranscriptLines(
    built.turns,
    {},
    rawTranscript,
    hasMultipleSpeakers
  );

  return {
    rawTranscript,
    formattedTranscript,
    detectedLanguages: detectedLanguages.length > 0 ? detectedLanguages : ['English'],
    isMixedLanguage: detectedLanguages.length > 1,
    hasMultipleSpeakers,
    speakerCount: built.speakerCount,
    speakerMap: {},
    speakerSegments: built.speakerSegments,
    turns: built.turns,
    crossReferenceTurns: built.turns,
    rawSegments,
  };
}

/**
 * Shared post-STT normalization pipeline (executed immediately after either Sarvam AI
 * or AssemblyAI):
 *  1. Runs deterministic per-segment Unicode script & Romanized Indic detection.
 *  2. Executes a single fast `temperature: 0.0` LLM pass (via `executeWithFallback`) to:
 *     - Separate multi-speaker dialogue turns faithfully when diarization omitted speakers,
 *       while keeping single-speaker monologues at 1 speaker,
 *     - Romanize ONLY non-English / code-mixed utterances phonetically into natural Latin script
 *       (Hinglish, Kanglish, Tanglish, Manglish, etc.) WITHOUT translating them into English,
 *     - Leave pure English utterances strictly verbatim,
 *     - Resolve speaker names ONLY when unambiguously introduced or addressed.
 */
export async function normalizeTranscript(params: {
  rawTranscript: string;
  segments?: RawTranscriptSegment[];
  primaryLanguageCode?: string | null;
  sttProvider?: 'assemblyai' | 'sarvam' | 'groq';
  skipLlm?: boolean;
}): Promise<NormalizedTranscriptResult> {
  const rawTranscript = (params.rawTranscript || '').trim();
  const rawSegments = splitRawTextFallbackSegments(rawTranscript, params.segments);

  if (!rawTranscript || rawSegments.length === 0) {
    const fallbackLang = normalizeLanguageName(params.primaryLanguageCode) || 'English';
    return {
      rawTranscript: '',
      formattedTranscript: '',
      detectedLanguages: [fallbackLang],
      isMixedLanguage: false,
      hasMultipleSpeakers: false,
      speakerCount: 0,
      speakerMap: {},
      speakerSegments: [],
      turns: [],
      crossReferenceTurns: [],
      rawSegments: [],
    };
  }

  const distinctInputSpeakers = new Set(
    rawSegments.map((s) => s.speakerId).filter((id): id is string => Boolean(id))
  );
  const hasConfirmedMultiSpeaker = distinctInputSpeakers.size >= 2;
  const diarizationUncertain = !hasConfirmedMultiSpeaker && rawSegments.length >= 2;

  const preAnnotated = rawSegments.map((seg, idx) => {
    const det = detectSegmentLanguagesDeterministic(
      seg.text,
      seg.languageCode,
      params.primaryLanguageCode
    );
    const prevEnd =
      idx > 0
        ? rawSegments[idx - 1].endSec ?? rawSegments[idx - 1].end
        : undefined;
    const curStart = seg.startSec ?? seg.start;
    const gapAfterPrevSec =
      typeof curStart === 'number' && typeof prevEnd === 'number'
        ? Number(Math.max(0, curStart - prevEnd).toFixed(2))
        : null;

    return {
      index: idx + 1,
      rawSpeaker: seg.speakerId || null,
      timestamp: formatSecondsClock(curStart) || null,
      gapAfterPrevSec,
      preDetectedLangs: det.languages,
      preTag: det.tag,
      hasNonLatinScript: det.hasNonLatinScript,
      needsRomanization: det.needsRomanization,
      text: seg.text.trim(),
    };
  });

  const anyNeedsRomanization = preAnnotated.some((s) => s.needsRomanization);
  const wordCount = rawTranscript.split(/\s+/).filter(Boolean).length;

  // Deterministic fast-path only when explicitly skipped or a tiny single-sentence non-Indic clip
  if (
    params.skipLlm ||
    (wordCount < 4 && !anyNeedsRomanization && rawSegments.length <= 1)
  ) {
    return buildDeterministicFallbackResult(
      rawTranscript,
      rawSegments,
      params.primaryLanguageCode
    );
  }

  const systemPrompt = `You are a precision multilingual STT post-processor and speaker diarization reconciler.
Analyze the ASR segments (from ${params.sttProvider || 'ASR'}) and return clean speaker turns in chronological order.

STRICT NON-TRANSLATION & ROMANIZATION RULES:
1. PURE ENGLISH TURNS: For any turn spoken in pure English, leave "text" STRICTLY VERBATIM in standard English and set "language": "English".
2. NON-ENGLISH & CODE-MIXED TURNS:
   - NEVER translate non-English speech into English!
   - If non-English words appear in Devanagari, Kannada, Tamil, Malayalam, Telugu, Bengali, Gujarati, etc. (or garbled phonetic ASR), transliterate/romanize ONLY the non-English words into clean, natural Roman script (Hinglish, Kanglish, Tanglish, Manglish, etc.) while keeping genuine English words in standard English spelling.
   - Example Hindi+English: "Abhi tak credentials active nahi hue hain." -> language: "Hindi + English" (or "Hindi" if zero English words).
   - Example Kannada: "Ivathu sainkala 5 gantege nanna manega baa." -> language: "Kannada".
   - Example Kannada+English: "Tomorrow nam college alli event is taking place." -> language: "Kannada + English".
3. PER-TURN LANGUAGE TAGS: Label EACH turn independently from what was spoken in THAT turn ("English", "Hindi", "Hindi + English", "Kannada", "Kannada + English", etc.). Never copy one turn's language blindly onto all turns.
4. MULTI-SPEAKER SEPARATION & RECONCILIATION:
   - If rawSpeaker IDs already separate multiple speakers ("Speaker 1", "Speaker 2"...), preserve those exact speaker assignments in chronological order.
   - If diarizationUncertain is true (rawSpeaker is null or collapsed to 1 speaker across multiple segments), inspect pause gaps (gapAfterPrevSec >= 0.55), Q&A alternation, greetings/direct address shifts, and language shifts to assign distinct alternating turns ("Speaker 1", "Speaker 2", ...) ONLY when distinct voices/conversational turns clearly exist.
   - If the audio is clearly a single-speaker monologue, narration, or report with no conversational turn exchanges, keep ALL turns under "Speaker 1" and set "has_multiple_speakers": false. NEVER invent extra speakers for a monologue.
   - Populate "speaker_map" (e.g. {"Speaker 1": "Ananya", "Speaker 2": "Rajesh"}) and "speaker_name" ONLY when explicitly introduced or addressed directly in the dialogue. Otherwise omit/set null.

Return ONLY valid JSON without markdown code fences:
{
  "has_multiple_speakers": boolean,
  "detected_languages": ["string"],
  "is_mixed_language": boolean,
  "speaker_map": { "Speaker 1": "OptionalVerifiedName" },
  "segments": [
    {
      "speaker": "Speaker 1",
      "speaker_name": "OptionalVerifiedName or null",
      "language": "English | Hindi | Hindi + English | Kannada | ...",
      "text": "string",
      "timestamp": "optional M:SS or null"
    }
  ]
}`;

  const userPrompt = JSON.stringify({
    primaryLanguageHint: params.primaryLanguageCode || 'unknown',
    diarizationUncertain,
    segments: preAnnotated,
  });

  try {
    const preDetectedAll = Array.from(
      new Set(preAnnotated.flatMap((s) => s.preDetectedLangs))
    );
    const execResult = await executeWithFallback({
      modelKey: 'gemini',
      operation: 'normalize',
      systemPrompt,
      userPrompt,
      temperature: 0.0,
      maxTokens: 1600,
      timeoutMs: 14_000,
      rawText: rawTranscript,
      wordCount,
      detectedLanguages: preDetectedAll,
      outputLanguage: 'English',
      parseOutput: (rawText) => normalizeLlmSchema.parse(parseJsonResilient(rawText)),
    });

    const parsed = execResult.data;
    const cleanSpeakerMap: Record<string, string> = {};

    if (parsed.speaker_map) {
      for (const [spkKey, spkVal] of Object.entries(parsed.speaker_map)) {
        const { baseId } = normalizeSpeakerBase(spkKey);
        const cleanVal = spkVal.trim();
        if (cleanVal && cleanVal.toLowerCase() !== 'null' && cleanVal.toLowerCase() !== 'unknown') {
          cleanSpeakerMap[baseId] = cleanVal;
        }
      }
    }

    const mappedItems = parsed.segments.map((seg, idx) => {
      const { baseId } = normalizeSpeakerBase(seg.speaker);
      const verifiedName =
        seg.speaker_name &&
        seg.speaker_name.trim() &&
        seg.speaker_name.trim().toLowerCase() !== 'null' &&
        seg.speaker_name.trim().toLowerCase() !== 'unknown'
          ? seg.speaker_name.trim()
          : cleanSpeakerMap[baseId];

      if (verifiedName && !cleanSpeakerMap[baseId]) {
        cleanSpeakerMap[baseId] = verifiedName;
      }

      // Guard against LLM accidentally dropping a non-English per-turn language label
      const detTurn = detectSegmentLanguagesDeterministic(seg.text, null, null);
      const canonicalTag = formatCanonicalLanguageTag(
        detTurn.needsRomanization ? [seg.language, ...detTurn.languages] : [seg.language]
      );
      const languages = canonicalTag
        .split(/\s*\+\s*/)
        .map((l) => l.trim())
        .filter(Boolean);

      const matchedRaw =
        parsed.segments.length === rawSegments.length ? rawSegments[idx] : undefined;

      return {
        speakerRaw: baseId,
        verifiedName,
        languages: languages.length > 0 ? languages : ['English'],
        languageTag: canonicalTag,
        text: seg.text.trim(),
        startSec: matchedRaw?.startSec ?? matchedRaw?.start,
        endSec: matchedRaw?.endSec ?? matchedRaw?.end,
      };
    });

    const built = buildTurnsAndSegments({
      items: mappedItems,
      speakerMap: cleanSpeakerMap,
    });

    const segmentLangs = built.turns.flatMap((t) => t.languages);
    const deterministicLangs = preAnnotated.flatMap((s) => s.preDetectedLangs);
    const mergedLangs = mergeDetectedLanguages(
      parsed.detected_languages,
      segmentLangs,
      deterministicLangs
    );

    const hasMultipleSpeakers = built.speakerCount >= 2 || parsed.has_multiple_speakers;
    const formattedTranscript = formatNormalizedTranscriptLines(
      built.turns,
      cleanSpeakerMap,
      rawTranscript,
      hasMultipleSpeakers
    );

    return {
      rawTranscript,
      formattedTranscript,
      detectedLanguages:
        mergedLangs.detectedLanguages.length > 0 ? mergedLangs.detectedLanguages : ['English'],
      isMixedLanguage:
        parsed.is_mixed_language ?? mergedLangs.isMixedLanguage,
      hasMultipleSpeakers,
      speakerCount: built.speakerCount,
      speakerMap: cleanSpeakerMap,
      speakerSegments: built.speakerSegments,
      turns: built.turns,
      crossReferenceTurns: built.turns,
      rawSegments,
    };
  } catch (err) {
    console.warn('[normalizeTranscript] Falling back to deterministic normalization:', err);
    return buildDeterministicFallbackResult(
      rawTranscript,
      rawSegments,
      params.primaryLanguageCode
    );
  }
}
