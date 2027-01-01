import OpenAI from 'openai';
import { z } from 'zod';
import { getEnvVar } from '@/lib/env';
import {
  detectLanguagesFromText,
  mergeDetectedLanguages,
  normalizeLanguageName,
} from '@/lib/language';
import type { SpeakerSegment } from '@/types/audit';

export interface RawAsrSegment {
  start?: number;
  end?: number;
  text: string;
}

export interface AudioAttributionResult {
  rawTranscript: string;
  formattedTranscript: string;
  speakerSegments: SpeakerSegment[] | null;
  hasMultipleSpeakers: boolean;
  detectedLanguages: string[];
  isMixedLanguage: boolean;
}

const attributionResponseSchema = z.object({
  has_multiple_speakers: z.boolean(),
  detected_languages: z.array(z.string()).optional(),
  is_mixed_language: z.boolean().optional(),
  segments: z.array(
    z.object({
      speaker: z.string().min(1),
      language: z.string().optional(),
      text: z.string().min(1),
      timestamp: z.string().optional(),
    })
  ),
});

const ATTRIBUTION_CANDIDATE_MODELS = [
  'google/gemini-3.6-flash',
  'meta/muse-ember-1.1:free',
  'openai/gpt-6-luna',
] as const;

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
 * Formats speaker-attributed turns cleanly for direct editing inside the workspace input box.
 * Falls back to plain text when only one speaker (or no identifiable turns) is present.
 */
export function formatSpeakerConversation(
  segments: SpeakerSegment[] | null | undefined,
  fallbackPlainText: string,
  hasMultipleSpeakers = false
): string {
  if (!segments || segments.length === 0) {
    return fallbackPlainText;
  }

  const distinctSpeakers = new Set(
    segments.map((s) => s.speaker.trim().toLowerCase()).filter(Boolean)
  );

  if (!hasMultipleSpeakers && distinctSpeakers.size < 2) {
    return fallbackPlainText;
  }

  const lines = segments
    .map((segment) => {
      const text = segment.text.trim();
      if (!text) return null;
      const speaker = segment.speaker.trim() || 'Speaker 1';
      const normalizedLangs = (segment.language || '')
        .split(/[+,/]/)
        .map((part) => normalizeLanguageName(part))
        .filter((part): part is string => Boolean(part));
      const lang = normalizedLangs.length > 0 ? Array.from(new Set(normalizedLangs)).join(' + ') : null;
      return lang ? `${speaker} [${lang}]: ${text}` : `${speaker}: ${text}`;
    })
    .filter((line): line is string => Boolean(line));

  return lines.length > 0 ? lines.join('\n') : fallbackPlainText;
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  if (candidate.startsWith('{') && candidate.endsWith('}')) {
    return candidate;
  }
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start !== -1 && end > start) {
    return candidate.slice(start, end + 1);
  }
  return candidate;
}

function buildHeuristicAttribution(
  rawTranscript: string,
  asrSegments: RawAsrSegment[] | undefined,
  primaryLanguageCode?: string | null
): AudioAttributionResult {
  const baseDetection = detectLanguagesFromText(rawTranscript, primaryLanguageCode);

  // If ASR returned multiple timed segments with noticeable pauses (> 1.4s) or language switches,
  // infer turn changes deterministically without failing when no LLM key is available.
  if (asrSegments && asrSegments.length >= 2) {
    let speakerIdx = 1;
    let prevEnd = asrSegments[0]?.end ?? 0;
    let prevLang = detectLanguagesFromText(
      asrSegments[0]?.text || '',
      primaryLanguageCode
    ).detectedLanguages[0];

    const mapped: SpeakerSegment[] = [];
    for (let i = 0; i < asrSegments.length; i++) {
      const seg = asrSegments[i];
      const segText = seg.text.trim();
      if (!segText) continue;

      const segLangs = detectLanguagesFromText(segText, primaryLanguageCode).detectedLanguages;
      const segLang = segLangs.length > 1 ? segLangs.join(' + ') : segLangs[0];
      const gap = typeof seg.start === 'number' ? seg.start - prevEnd : 0;

      if (i > 0 && (gap > 1.4 || (prevLang && segLangs[0] && segLangs[0] !== prevLang))) {
        speakerIdx = speakerIdx === 1 ? 2 : 1;
      }

      mapped.push({
        speaker: `Speaker ${speakerIdx}`,
        language: segLang,
        text: segText,
        timestamp: formatSecondsClock(seg.start),
      });

      if (typeof seg.end === 'number') prevEnd = seg.end;
      if (segLangs[0]) prevLang = segLangs[0];
    }

    const distinctSpeakers = new Set(mapped.map((m) => m.speaker));
    if (distinctSpeakers.size >= 2) {
      return {
        rawTranscript,
        formattedTranscript: formatSpeakerConversation(mapped, rawTranscript, true),
        speakerSegments: mapped,
        hasMultipleSpeakers: true,
        detectedLanguages: baseDetection.detectedLanguages,
        isMixedLanguage: baseDetection.isMixedLanguage,
      };
    }
  }

  return {
    rawTranscript,
    formattedTranscript: rawTranscript,
    speakerSegments: null,
    hasMultipleSpeakers: false,
    detectedLanguages: baseDetection.detectedLanguages,
    isMixedLanguage: baseDetection.isMixedLanguage,
  };
}

/**
 * Runs a fast speaker-turn & per-turn language attribution pass over transcribed audio,
 * falling back cleanly to heuristic/plain transcript when single-speaker or unconfigured.
 */
export async function analyzeAudioTranscript(params: {
  rawTranscript: string;
  segments?: RawAsrSegment[];
  primaryLanguageCode?: string | null;
}): Promise<AudioAttributionResult> {
  const rawTranscript = params.rawTranscript.trim();
  const baseDetection = detectLanguagesFromText(rawTranscript, params.primaryLanguageCode);

  if (!rawTranscript) {
    return {
      rawTranscript: '',
      formattedTranscript: '',
      speakerSegments: null,
      hasMultipleSpeakers: false,
      detectedLanguages: baseDetection.detectedLanguages,
      isMixedLanguage: baseDetection.isMixedLanguage,
    };
  }

  const wordCount = rawTranscript.split(/\s+/).filter(Boolean).length;
  const openRouterKey = getEnvVar('OPENROUTER_API_KEY');

  // Skip remote LLM attribution for very short single phrases or when OPENROUTER_API_KEY is unset.
  if (!openRouterKey || wordCount < 6) {
    return buildHeuristicAttribution(rawTranscript, params.segments, params.primaryLanguageCode);
  }

  const openai = new OpenAI({
    baseURL: 'https://openrouter.ai/api/v1',
    apiKey: openRouterKey,
    defaultHeaders: {
      'HTTP-Referer': getEnvVar('NEXT_PUBLIC_APP_URL') || 'http://localhost:3000',
      'X-Title': 'Pro Auditor',
    },
  });

  const formattedSegmentsContext =
    params.segments && params.segments.length > 0
      ? params.segments
          .slice(0, 60)
          .map((s) => {
            const ts = formatSecondsClock(s.start);
            return ts ? `[${ts}] ${s.text.trim()}` : s.text.trim();
          })
          .join('\n')
      : null;

  const systemPrompt = `You are a multilingual speech-transcript diarization and language-tagging engine.
Given an audio transcript (and optional timed segments), determine whether multiple speakers are talking (such as dialogue, Q&A, back-and-forth replies, or distinct speaker turns across languages).

RULES:
1. Preserve EVERY speaker's exact dialogue verbatim in its original spoken language and script (do NOT translate or summarize).
2. Output segments in strict chronological order of the conversation.
3. Label distinct speakers sequentially as "Speaker 1", "Speaker 2", "Speaker 3", etc.
4. For each segment, set "language" to the spoken language name (e.g. "English", "Kannada", "Hindi", or "Kannada + English" if code-mixed within that turn).
5. If the audio is clearly a single monologue with one speaker, set "has_multiple_speakers": false and return a single segment for "Speaker 1".
6. Output ONLY valid JSON matching:
{
  "has_multiple_speakers": boolean,
  "detected_languages": ["string"],
  "is_mixed_language": boolean,
  "segments": [
    { "speaker": "Speaker 1", "language": "string", "text": "string", "timestamp": "0:00" }
  ]
}`;

  const userContent = formattedSegmentsContext
    ? `Primary ASR Language Hint: ${params.primaryLanguageCode || 'unknown'}\n\nTimed ASR Segments:\n${formattedSegmentsContext}\n\nFull Transcript:\n${rawTranscript}`
    : `Primary ASR Language Hint: ${params.primaryLanguageCode || 'unknown'}\n\nFull Transcript:\n${rawTranscript}`;

  for (const model of ATTRIBUTION_CANDIDATE_MODELS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);

      const response = await openai.chat.completions.create(
        {
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
          response_format: { type: 'json_object' },
          max_tokens: 2500,
        },
        { signal: controller.signal }
      );

      clearTimeout(timer);

      const content = response.choices?.[0]?.message?.content || '{}';
      const parsed = attributionResponseSchema.parse(JSON.parse(extractJsonObject(content)));

      const normalizedSegments: SpeakerSegment[] = parsed.segments.map((seg) => ({
        speaker: seg.speaker.trim(),
        language: seg.language?.trim(),
        text: seg.text.trim(),
        timestamp: seg.timestamp?.trim(),
      }));

      const segmentLangNames = normalizedSegments.flatMap((seg) =>
        (seg.language || '')
          .split(/[+,/]/)
          .map((part) => part.trim())
          .filter(Boolean)
      );

      const merged = mergeDetectedLanguages(
        parsed.detected_languages,
        segmentLangNames,
        baseDetection.detectedLanguages
      );

      const distinctSpeakers = new Set(
        normalizedSegments.map((s) => s.speaker.toLowerCase())
      );
      const hasMultipleSpeakers =
        parsed.has_multiple_speakers && distinctSpeakers.size >= 2;

      const formattedTranscript = formatSpeakerConversation(
        normalizedSegments,
        rawTranscript,
        hasMultipleSpeakers
      );

      return {
        rawTranscript,
        formattedTranscript,
        speakerSegments: normalizedSegments.length > 0 ? normalizedSegments : null,
        hasMultipleSpeakers,
        detectedLanguages: merged.detectedLanguages,
        isMixedLanguage: parsed.is_mixed_language ?? merged.isMixedLanguage,
      };
    } catch {
      // Try next candidate model or fall back cleanly to heuristic attribution.
    }
  }

  return buildHeuristicAttribution(rawTranscript, params.segments, params.primaryLanguageCode);
}
