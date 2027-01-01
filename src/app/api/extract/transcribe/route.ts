import { NextResponse } from "next/server";
import { z } from "zod";
import { EnvConfigError, getEnvVar } from "@/lib/env";
import {
    normalizeTranscript,
    type RawTranscriptSegment,
} from "@/lib/ai/normalizeTranscript";
import { transcribeWithAssemblyAI } from "@/lib/stt/assemblyai";

export const runtime = 'nodejs';
export const maxDuration = 60;

const sttProviderSchema = z.enum(["assemblyai", "sarvam"]).default("assemblyai");

interface TranscriptionProviderResult {
    text: string;
    segments?: RawTranscriptSegment[];
    primaryLanguageCode: string | null;
    providerUsed: "assemblyai" | "sarvam";
    modelUsed: string;
}

function parseSarvamWordTimestamps(
    data: Record<string, unknown>,
    fallbackLangCode: string | null
): RawTranscriptSegment[] | undefined {
    const ts = data.timestamps as
        | {
              words?: unknown[];
              start_time_seconds?: unknown[];
              end_time_seconds?: unknown[];
          }
        | undefined;
    if (!ts || !Array.isArray(ts.words) || ts.words.length === 0) return undefined;

    const words = ts.words;
    const starts = Array.isArray(ts.start_time_seconds) ? ts.start_time_seconds : [];
    const ends = Array.isArray(ts.end_time_seconds) ? ts.end_time_seconds : [];

    const segments: RawTranscriptSegment[] = [];
    let buf: string[] = [];
    let curStart: number | undefined;
    let prevEnd: number | undefined;

    const flush = () => {
        const text = buf.join(" ").trim();
        if (text) {
            segments.push({
                speakerId: undefined,
                start: curStart,
                end: prevEnd,
                startSec: curStart,
                endSec: prevEnd,
                text,
                languageCode: fallbackLangCode,
            });
        }
        buf = [];
        curStart = undefined;
    };

    for (let i = 0; i < words.length; i++) {
        const w = String(words[i] ?? "").trim();
        if (!w) continue;
        const s = typeof starts[i] === "number" ? starts[i] : undefined;
        const e = typeof ends[i] === "number" ? ends[i] : undefined;

        if (buf.length > 0) {
            const gap = typeof s === "number" && typeof prevEnd === "number" ? s - prevEnd : 0;
            const prevWord = buf[buf.length - 1];
            if (gap >= 0.55 || /[.!?।]$/.test(prevWord)) {
                flush();
            }
        }

        if (curStart === undefined && typeof s === "number") curStart = s;
        if (typeof e === "number") prevEnd = e;
        buf.push(w);
    }
    flush();

    return segments.length > 0 ? segments : undefined;
}

function parseSarvamDiarizedEntries(data: Record<string, unknown>, fallbackLangCode: string | null): RawTranscriptSegment[] | undefined {
    const diarized = data.diarized_transcript as { entries?: unknown[] } | undefined;
    const rawEntries = Array.isArray(diarized?.entries)
        ? diarized.entries
        : Array.isArray(data.segments)
        ? (data.segments as unknown[])
        : null;

    if (!rawEntries || rawEntries.length === 0) {
        return parseSarvamWordTimestamps(data, fallbackLangCode);
    }

    const segments: RawTranscriptSegment[] = [];
    for (const raw of rawEntries) {
        if (!raw || typeof raw !== "object") continue;
        const entry = raw as Record<string, unknown>;
        const text = String(entry.transcript ?? entry.text ?? "").trim();
        if (!text) continue;
        const speakerRaw = entry.speaker_id ?? entry.speaker;
        const speakerId =
            typeof speakerRaw === "string" || typeof speakerRaw === "number"
                ? String(speakerRaw).trim()
                : undefined;
        const start =
            typeof entry.start_time_seconds === "number"
                ? entry.start_time_seconds
                : typeof entry.start_time === "number"
                ? entry.start_time
                : typeof entry.start === "number"
                ? entry.start
                : undefined;
        const end =
            typeof entry.end_time_seconds === "number"
                ? entry.end_time_seconds
                : typeof entry.end_time === "number"
                ? entry.end_time
                : typeof entry.end === "number"
                ? entry.end
                : undefined;
        const lang =
            typeof entry.language_code === "string"
                ? entry.language_code
                : typeof entry.language === "string"
                ? entry.language
                : fallbackLangCode ?? undefined;

        segments.push({
            speakerId,
            start,
            end,
            startSec: start,
            endSec: end,
            text,
            languageCode: lang || null,
        });
    }

    if (segments.length === 0) {
        return parseSarvamWordTimestamps(data, fallbackLangCode);
    }

    // If Sarvam collapsed >=2 sentences into 1 speaker bucket, clear locked speakerId so
    // normalizeTranscript() can check turn boundaries & language shifts cleanly.
    const uniqueSpeakers = new Set(segments.map((s) => s.speakerId).filter(Boolean));
    if (uniqueSpeakers.size < 2 && segments.length === 1) {
        const sentenceParts = segments[0].text
            .split(/(?<=[.!?।])\s+/)
            .map((p) => p.trim())
            .filter(Boolean);
        if (sentenceParts.length >= 2) {
            return sentenceParts.map((part) => ({
                speakerId: undefined,
                text: part,
                languageCode: segments[0].languageCode,
            }));
        }
    }

    return segments;
}

async function transcribeWithSarvam(file: File, apiKey: string): Promise<TranscriptionProviderResult> {
    // Strictly use Sarvam /speech-to-text (NEVER /speech-to-text-translate) with native
    // "transcribe" mode first so Indic speech is preserved in native script alongside true language_code.
    const attempts: Array<{ model: string; mode: string; withDiarization: boolean }> = [
        { model: "saaras:v4", mode: "transcribe", withDiarization: true },
        { model: "saaras:v4", mode: "transcribe", withDiarization: false },
        { model: "saaras:v3", mode: "transcribe", withDiarization: true },
        { model: "saaras:v3", mode: "transcribe", withDiarization: false },
        { model: "saaras:v4", mode: "codemix", withDiarization: false },
    ];

    let lastErrorStatus = 500;
    let lastErrorBody: unknown = {};

    for (const attempt of attempts) {
        const sarvamFormData = new FormData();
        sarvamFormData.append("file", file, file.name || "audio.webm");
        sarvamFormData.append("model", attempt.model);
        sarvamFormData.append("language_code", "unknown");
        sarvamFormData.append("mode", attempt.mode);
        if (attempt.withDiarization) {
            sarvamFormData.append("with_diarization", "true");
        }

        const response = await fetch("https://api.sarvam.ai/speech-to-text", {
            method: "POST",
            headers: {
                "api-subscription-key": apiKey,
            },
            body: sarvamFormData,
        });

        if (response.ok) {
            const data = (await response.json()) as Record<string, unknown>;
            const primaryLang =
                typeof data.language_code === "string" && data.language_code.toLowerCase() !== "unknown"
                    ? data.language_code
                    : null;
            const segments = parseSarvamDiarizedEntries(data, primaryLang);
            const joinedFromSegments = segments?.map((s) => s.text).join(" ").trim() || "";
            const transcriptText = String(data.transcript || joinedFromSegments || "").trim();

            return {
                text: transcriptText,
                segments,
                primaryLanguageCode: primaryLang,
                providerUsed: "sarvam",
                modelUsed: `${attempt.model}:${attempt.mode}`,
            };
        }

        lastErrorStatus = response.status;
        lastErrorBody = await response.json().catch(() => ({}));

        // Only retry alternate Sarvam model/mode when parameter combination is rejected.
        if (response.status !== 400 && response.status !== 404 && response.status !== 422) {
            break;
        }
    }

    const err = new Error(`Sarvam API error (${lastErrorStatus})`) as Error & {
        status?: number;
        details?: unknown;
    };
    err.status = lastErrorStatus;
    err.details = lastErrorBody;
    throw err;
}

async function runAssemblyAIProvider(file: File, apiKey: string): Promise<TranscriptionProviderResult> {
    const res = await transcribeWithAssemblyAI(file, apiKey);
    return {
        text: res.text,
        segments: res.segments,
        primaryLanguageCode: res.language_code,
        providerUsed: "assemblyai",
        modelUsed: "assemblyai-universal",
    };
}

export async function POST(request: Request) {
    try {
        const formData = await request.formData();
        const file = formData.get("file");
        const rawProviderValue = formData.get("provider");
        const normalizedProviderInput =
            typeof rawProviderValue === "string" && rawProviderValue.trim()
                ? rawProviderValue.trim().toLowerCase()
                : undefined;

        const providerParsed = sttProviderSchema.safeParse(normalizedProviderInput);
        if (!providerParsed.success) {
            return NextResponse.json(
                { error: "Invalid STT provider. Expected 'assemblyai' or 'sarvam'." },
                { status: 400 }
            );
        }
        const requestedProvider = providerParsed.data;

        if (!file || typeof file === "string") {
            return NextResponse.json({ error: "No valid audio file provided" }, { status: 400 });
        }

        const assemblyAiKey = getEnvVar("ASSEMBLYAI_API_KEY");
        const sarvamKey = getEnvVar("SARVAM_API_KEY");
        let result: TranscriptionProviderResult;

        switch (requestedProvider) {
            case "sarvam": {
                if (!sarvamKey) {
                    return NextResponse.json(
                        { error: "Sarvam AI API key is not configured on the server." },
                        { status: 503 }
                    );
                }
                try {
                    result = await transcribeWithSarvam(file, sarvamKey);
                } catch (sarvamErr) {
                    if (assemblyAiKey) {
                        console.warn("Sarvam STT failed, falling back to AssemblyAI:", sarvamErr);
                        result = await runAssemblyAIProvider(file, assemblyAiKey);
                    } else {
                        throw sarvamErr;
                    }
                }
                break;
            }
            case "assemblyai":
            default: {
                if (!assemblyAiKey) {
                    return NextResponse.json(
                        { error: "AssemblyAI API key is not configured on the server." },
                        { status: 503 }
                    );
                }
                try {
                    result = await runAssemblyAIProvider(file, assemblyAiKey);
                } catch (assemblyErr) {
                    if (sarvamKey) {
                        console.warn("AssemblyAI STT failed, falling back to Sarvam AI:", assemblyErr);
                        result = await transcribeWithSarvam(file, sarvamKey);
                    } else {
                        throw assemblyErr;
                    }
                }
                break;
            }
        }

        // Run shared post-STT language tagging, Romanization & speaker resolution pass
        const normalized = await normalizeTranscript({
            rawTranscript: result.text,
            segments: result.segments,
            primaryLanguageCode: result.primaryLanguageCode,
            sttProvider: result.providerUsed,
        });

        return NextResponse.json({
            text: normalized.formattedTranscript,
            formattedTranscript: normalized.formattedTranscript,
            rawTranscript: normalized.rawTranscript,
            speakerSegments: normalized.speakerSegments,
            turns: normalized.turns,
            speakerCount: normalized.speakerCount,
            crossReferenceTurns: normalized.crossReferenceTurns,
            speakerMap: normalized.speakerMap,
            hasMultipleSpeakers: normalized.hasMultipleSpeakers,
            detectedLanguages: normalized.detectedLanguages,
            isMixedLanguage: normalized.isMixedLanguage,
            rawSegments: normalized.rawSegments,
            primaryLanguageCode: result.primaryLanguageCode,
            providerUsed: result.providerUsed,
            modelUsed: result.modelUsed,
        });
    } catch (error: unknown) {
        if (error instanceof EnvConfigError) {
            return NextResponse.json({ error: error.message }, { status: 503 });
        }
        const errObj = error as { status?: number; message?: string; details?: unknown };
        console.error("Transcription Route Error:", errObj.details || error);
        const status =
            errObj.status === 429
                ? 429
                : errObj.status === 504
                ? 504
                : errObj.status === 400
                ? 400
                : 500;
        return NextResponse.json(
            {
                error:
                    errObj.status === 429
                        ? "Speech-to-text rate limit reached. Please retry shortly or switch STT provider."
                        : errObj.message || "Failed to process audio.",
            },
            { status }
        );
    }
}
