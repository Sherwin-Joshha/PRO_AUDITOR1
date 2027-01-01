import type { RawTranscriptSegment } from '@/lib/ai/normalizeTranscript';

export interface AssemblyAIUtterance {
  speaker: string;
  text: string;
  start: number;
  end: number;
  confidence?: number;
}

export interface AssemblyAIWord {
  text: string;
  start: number;
  end: number;
  confidence?: number;
  speaker?: string | null;
}

export interface AssemblyAITranscriptResult {
  text: string;
  utterances: AssemblyAIUtterance[];
  segments: RawTranscriptSegment[];
  language_code: string | null;
  language_confidence: number | null;
  audio_duration: number | null;
}

const ASSEMBLYAI_BASE_URL = 'https://api.assemblyai.com/v2';
const DEFAULT_POLL_INTERVAL_MS = 1200;
const DEFAULT_TIMEOUT_MS = 55_000;
const PAUSE_SPLIT_MS = 550;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithDeadline(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  remainingMs: number
): Promise<Response> {
  if (remainingMs <= 0) {
    const err = new Error('AssemblyAI transcription timed out before completion.') as Error & {
      status?: number;
    };
    err.status = 504;
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), remainingMs);
  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err: unknown) {
    const errObj = err as { name?: string; message?: string };
    if (errObj?.name === 'AbortError' || errObj?.name === 'TimeoutError') {
      const timeoutErr = new Error('AssemblyAI request timed out.') as Error & {
        status?: number;
      };
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function parseJsonErrorMessage(res: Response, fallback: string): Promise<string> {
  const raw = await res.text().catch(() => '');
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: string; message?: string };
    return parsed.error || parsed.message || fallback;
  } catch {
    return raw.slice(0, 220) || fallback;
  }
}

function buildSegmentsFromWords(
  words: AssemblyAIWord[],
  languageCode: string | null,
  keepRawSpeakerIds: boolean
): RawTranscriptSegment[] {
  const speakerOrderMap = new Map<string, number>();
  let nextSpeakerNumber = 1;
  const segments: RawTranscriptSegment[] = [];

  let currentWords: AssemblyAIWord[] = [];

  const flush = () => {
    if (currentWords.length === 0) return;
    const text = currentWords.map((w) => w.text.trim()).filter(Boolean).join(' ').trim();
    if (!text) {
      currentWords = [];
      return;
    }
    const first = currentWords[0];
    const last = currentWords[currentWords.length - 1];
    const startSec = Number((first.start / 1000).toFixed(2));
    const endSec = Number((last.end / 1000).toFixed(2));

    let speakerId: string | undefined;
    if (keepRawSpeakerIds && first.speaker) {
      const rawSpeaker = String(first.speaker).trim();
      if (!speakerOrderMap.has(rawSpeaker)) {
        speakerOrderMap.set(rawSpeaker, nextSpeakerNumber++);
      }
      speakerId = `Speaker ${speakerOrderMap.get(rawSpeaker)}`;
    }

    segments.push({
      speakerId,
      start: startSec,
      end: endSec,
      startSec,
      endSec,
      text,
      languageCode,
    });
    currentWords = [];
  };

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const prev = currentWords[currentWords.length - 1];

    if (prev) {
      const gapMs = word.start - prev.end;
      const speakerChanged =
        keepRawSpeakerIds &&
        Boolean(word.speaker && prev.speaker && word.speaker !== prev.speaker);
      const prevEndedSentence = /[.!?।]$/.test(prev.text.trim());

      if (speakerChanged || gapMs >= PAUSE_SPLIT_MS || prevEndedSentence) {
        flush();
      }
    }

    currentWords.push(word);
  }
  flush();

  return segments;
}

/**
 * Maps AssemblyAI `utterances[]` (speakers `"A"`, `"B"`, ...) in chronological order of
 * first appearance into normalized `Speaker 1`, `Speaker 2`, ... `RawTranscriptSegment` entries.
 * If AssemblyAI omits `utterances` or collapses multiple sentences/pauses into 1 speaker,
 * builds timestamp-grounded unconfirmed turn segments so `normalizeTranscript()` can
 * reconcile genuine dialogue turn boundaries without hallucinating extra speakers on monologues.
 */
export function mapAssemblyAIUtterancesToSegments(
  utterances: AssemblyAIUtterance[] | undefined | null,
  fallbackText: string,
  languageCode: string | null,
  words?: AssemblyAIWord[] | null
): RawTranscriptSegment[] {
  const validUtterances = Array.isArray(utterances)
    ? utterances.filter((u) => Boolean(u && String(u.text || '').trim()))
    : [];

  const distinctSpeakers = new Set(
    validUtterances.map((u) => String(u.speaker || '').trim()).filter(Boolean)
  );

  // Clean multi-speaker diarization directly from AssemblyAI
  if (distinctSpeakers.size >= 2) {
    const speakerOrderMap = new Map<string, number>();
    let nextSpeakerNumber = 1;
    const segments: RawTranscriptSegment[] = [];

    for (const utterance of validUtterances) {
      const text = String(utterance.text).trim();
      const rawSpeaker = String(utterance.speaker || 'A').trim() || 'A';
      if (!speakerOrderMap.has(rawSpeaker)) {
        speakerOrderMap.set(rawSpeaker, nextSpeakerNumber++);
      }
      const speakerNum = speakerOrderMap.get(rawSpeaker)!;
      const startSec =
        typeof utterance.start === 'number' && Number.isFinite(utterance.start)
          ? Number((utterance.start / 1000).toFixed(2))
          : undefined;
      const endSec =
        typeof utterance.end === 'number' && Number.isFinite(utterance.end)
          ? Number((utterance.end / 1000).toFixed(2))
          : undefined;

      segments.push({
        speakerId: `Speaker ${speakerNum}`,
        start: startSec,
        end: endSec,
        startSec,
        endSec,
        text,
        languageCode,
      });
    }

    return segments;
  }

  // Word-level timestamps give exact pause boundaries when utterances were collapsed/empty
  if (Array.isArray(words) && words.length > 0) {
    const distinctWordSpeakers = new Set(
      words.map((w) => (w.speaker ? String(w.speaker).trim() : '')).filter(Boolean)
    );
    const wordSegs = buildSegmentsFromWords(
      words,
      languageCode,
      distinctWordSpeakers.size >= 2
    );
    if (wordSegs.length > 0) {
      return wordSegs;
    }
  }

  // Collapsed single-bucket utterances -> split into unconfirmed sentence turns if >=2 sentences
  if (validUtterances.length > 0) {
    const out: RawTranscriptSegment[] = [];
    for (const u of validUtterances) {
      const sentences = String(u.text)
        .split(/(?<=[.!?।])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const uStart = typeof u.start === 'number' ? u.start / 1000 : undefined;
      const uEnd = typeof u.end === 'number' ? u.end / 1000 : undefined;
      if (sentences.length <= 1) {
        out.push({
          speakerId: validUtterances.length === 1 ? 'Speaker 1' : undefined,
          start: uStart,
          end: uEnd,
          startSec: uStart,
          endSec: uEnd,
          text: String(u.text).trim(),
          languageCode,
        });
      } else {
        for (const sentence of sentences) {
          out.push({
            speakerId: undefined,
            text: sentence,
            languageCode,
          });
        }
      }
    }
    return out;
  }

  const clean = fallbackText.trim();
  if (!clean) return [];
  const sentences = clean
    .split(/(?<=[.!?।])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return (sentences.length > 0 ? sentences : [clean]).map((sentence) => ({
    speakerId: sentences.length <= 1 ? 'Speaker 1' : undefined,
    text: sentence,
    languageCode,
  }));
}

/**
 * Runs AssemblyAI's 3-step async transcription flow with speaker diarization & language detection:
 *   1. `POST /v2/upload` (raw audio bytes -> `upload_url`)
 *   2. `POST /v2/transcript` (`speaker_labels: true`, `language_detection: true` -> `id`)
 *   3. `GET /v2/transcript/:id` (poll every 1200ms up to 55000ms)
 */
export async function transcribeWithAssemblyAI(
  file: Blob,
  apiKey: string,
  options?: {
    timeoutMs?: number;
    pollIntervalMs?: number;
    fetchFn?: typeof fetch;
  }
): Promise<AssemblyAITranscriptResult> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const fetchImpl = options?.fetchFn ?? fetch;
  const deadline = Date.now() + timeoutMs;

  const audioBuffer = await file.arrayBuffer();
  if (audioBuffer.byteLength === 0) {
    const emptyErr = new Error('Recorded audio buffer is empty.') as Error & {
      status?: number;
    };
    emptyErr.status = 400;
    throw emptyErr;
  }

  // Step A: Upload Audio Buffer
  const uploadRes = await fetchWithDeadline(
    fetchImpl,
    `${ASSEMBLYAI_BASE_URL}/upload`,
    {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(audioBuffer),
    },
    deadline - Date.now()
  );

  if (!uploadRes.ok) {
    const msg = await parseJsonErrorMessage(
      uploadRes,
      `AssemblyAI upload failed (HTTP ${uploadRes.status})`
    );
    const err = new Error(msg) as Error & { status?: number };
    err.status = uploadRes.status;
    throw err;
  }

  const uploadData = (await uploadRes.json()) as { upload_url?: string };
  if (!uploadData?.upload_url) {
    throw new Error('AssemblyAI upload succeeded without returning upload_url.');
  }

  // Step B: Start Transcription Job with Diarization & Language Detection
  const startRes = await fetchWithDeadline(
    fetchImpl,
    `${ASSEMBLYAI_BASE_URL}/transcript`,
    {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        audio_url: uploadData.upload_url,
        speaker_labels: true,
        language_detection: true,
      }),
    },
    deadline - Date.now()
  );

  if (!startRes.ok) {
    const msg = await parseJsonErrorMessage(
      startRes,
      `AssemblyAI transcript job start failed (HTTP ${startRes.status})`
    );
    const err = new Error(msg) as Error & { status?: number };
    err.status = startRes.status;
    throw err;
  }

  const startData = (await startRes.json()) as { id?: string; status?: string; error?: string };
  const jobId = startData?.id;
  if (!jobId) {
    throw new Error('AssemblyAI did not return a transcript job id.');
  }

  // Step C: Poll Until Completed (or Error / Timeout Guard)
  while (Date.now() < deadline) {
    const pollRes = await fetchWithDeadline(
      fetchImpl,
      `${ASSEMBLYAI_BASE_URL}/transcript/${encodeURIComponent(jobId)}`,
      {
        method: 'GET',
        headers: {
          authorization: apiKey,
        },
      },
      deadline - Date.now()
    );

    if (!pollRes.ok) {
      const msg = await parseJsonErrorMessage(
        pollRes,
        `AssemblyAI polling failed (HTTP ${pollRes.status})`
      );
      const err = new Error(msg) as Error & { status?: number };
      err.status = pollRes.status;
      throw err;
    }

    const jobData = (await pollRes.json()) as {
      status?: string;
      text?: string | null;
      utterances?: AssemblyAIUtterance[] | null;
      words?: AssemblyAIWord[] | null;
      language_code?: string | null;
      language_confidence?: number | null;
      audio_duration?: number | null;
      error?: string | null;
    };

    if (jobData.status === 'completed') {
      const text = String(jobData.text || '').trim();
      const languageCode =
        typeof jobData.language_code === 'string' && jobData.language_code.trim()
          ? jobData.language_code.trim()
          : null;
      const utterances = Array.isArray(jobData.utterances) ? jobData.utterances : [];
      const words = Array.isArray(jobData.words) ? jobData.words : null;
      const segments = mapAssemblyAIUtterancesToSegments(
        utterances,
        text,
        languageCode,
        words
      );

      return {
        text: text || segments.map((s) => s.text).join(' ').trim(),
        utterances,
        segments,
        language_code: languageCode,
        language_confidence:
          typeof jobData.language_confidence === 'number'
            ? jobData.language_confidence
            : null,
        audio_duration:
          typeof jobData.audio_duration === 'number' ? jobData.audio_duration : null,
      };
    }

    if (jobData.status === 'error') {
      const err = new Error(
        jobData.error || 'AssemblyAI transcription job failed with status=error.'
      ) as Error & { status?: number };
      err.status = 502;
      throw err;
    }

    const remainingBeforeWait = deadline - Date.now();
    if (remainingBeforeWait <= 0) {
      break;
    }
    await sleep(Math.min(pollIntervalMs, remainingBeforeWait));
  }

  const timeoutErr = new Error(
    `AssemblyAI transcription timed out after ${Math.round(timeoutMs / 1000)}s.`
  ) as Error & { status?: number };
  timeoutErr.status = 504;
  throw timeoutErr;
}
