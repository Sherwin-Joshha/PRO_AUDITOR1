"use client";

import { useState, useRef } from "react";
import { motion } from "framer-motion";
import { Mic, Square, Loader2 } from "lucide-react";
import type { SpeakerSegment, TranscriptTurn } from "@/types/audit";

export interface TranscriptionMetadata {
    rawTranscript: string;
    formattedTranscript: string;
    speakerSegments: SpeakerSegment[] | null;
    turns: TranscriptTurn[] | null;
    speakerCount: number | null;
    crossReferenceTurns: TranscriptTurn[] | null;
    speakerMap?: Record<string, string> | null;
    hasMultipleSpeakers: boolean;
    detectedLanguages: string[];
    isMixedLanguage: boolean;
    providerUsed?: string;
}

interface AudioRecorderProps {
    onTranscriptionComplete: (text: string, metadata?: TranscriptionMetadata) => void;
    onTranscriptionError?: (message: string) => void;
    isProcessing: boolean;
}

export default function AudioRecorder({
    onTranscriptionComplete,
    onTranscriptionError,
    isProcessing,
}: AudioRecorderProps) {
    const [isRecording, setIsRecording] = useState(false);
    const [isTranscribing, setIsTranscribing] = useState(false);
    const [sttProvider, setSttProvider] = useState<'assemblyai' | 'sarvam'>('assemblyai');
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<BlobPart[]>([]);

    const startRecording = async () => {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mediaRecorder = new MediaRecorder(stream);
            mediaRecorderRef.current = mediaRecorder;
            chunksRef.current = [];

            mediaRecorder.ondataavailable = (e) => {
                if (e.data.size > 0) chunksRef.current.push(e.data);
            };

            mediaRecorder.onstop = async () => {
                const audioBlob = new Blob(chunksRef.current, { type: "audio/webm" });
                stream.getTracks().forEach(track => track.stop());
                await handleAudioUpload(audioBlob);
            };

            mediaRecorder.start();
            setIsRecording(true);
        } catch (error) {
            console.error("Microphone access denied or failed", error);
            onTranscriptionError?.("Please allow microphone access to dictate audio.");
        }
    };

    const stopRecording = () => {
        if (mediaRecorderRef.current && isRecording) {
            mediaRecorderRef.current.stop();
            setIsRecording(false);
        }
    };

    const handleAudioUpload = async (audioBlob: Blob) => {
        setIsTranscribing(true);
        const formData = new FormData();
        formData.append("file", audioBlob, "recording.webm");
        formData.append("provider", sttProvider);

        try {
            const response = await fetch("/api/extract/transcribe", {
                method: "POST",
                body: formData,
            });

            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(data.error || "Transcription failed");
            }

            const formattedTranscript = String(data.formattedTranscript || data.text || data.rawTranscript || "");
            const rawTranscript = String(data.rawTranscript || data.text || formattedTranscript);
            if (formattedTranscript) {
                const speakerSegments = Array.isArray(data.speakerSegments) ? data.speakerSegments : null;
                const turns = Array.isArray(data.turns) ? data.turns : null;
                const crossReferenceTurns = Array.isArray(data.crossReferenceTurns)
                    ? data.crossReferenceTurns
                    : turns;
                const speakerCount =
                    typeof data.speakerCount === "number"
                        ? data.speakerCount
                        : turns && turns.length > 0
                        ? new Set(turns.map((t: TranscriptTurn) => t.speakerId)).size
                        : speakerSegments && speakerSegments.length > 0
                        ? new Set(speakerSegments.map((s: SpeakerSegment) => s.speaker)).size
                        : null;
                onTranscriptionComplete(formattedTranscript, {
                    rawTranscript,
                    formattedTranscript,
                    speakerSegments,
                    turns,
                    speakerCount,
                    crossReferenceTurns,
                    speakerMap: data.speakerMap && typeof data.speakerMap === "object" ? data.speakerMap : null,
                    hasMultipleSpeakers: Boolean(data.hasMultipleSpeakers),
                    detectedLanguages: Array.isArray(data.detectedLanguages) ? data.detectedLanguages : [],
                    isMixedLanguage: Boolean(data.isMixedLanguage),
                    providerUsed: data.providerUsed,
                });
            }
        } catch (error: unknown) {
            console.error("Error sending audio to backend:", error);
            const message = error instanceof Error ? error.message : "Transcription failed.";
            onTranscriptionError?.(message);
        } finally {
            setIsTranscribing(false);
        }
    };

    const busy = isProcessing || isTranscribing;

    return (
        <div className="flex items-center gap-2">
            {isTranscribing && (
                <span className="text-xs font-medium text-cyan-700 px-1.5 hidden sm:inline">
                    {sttProvider === 'assemblyai'
                        ? 'Transcribing with AssemblyAI...'
                        : 'Transcribing with Sarvam...'}
                </span>
            )}
            <div className="flex bg-slate-100 rounded-full p-0.5 shadow-inner border border-slate-200">
                <button
                    type="button"
                    onClick={() => setSttProvider('assemblyai')}
                    disabled={isRecording || busy}
                    className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors cursor-pointer ${sttProvider === 'assemblyai' ? 'bg-white shadow-xs text-cyan-700' : 'text-slate-500 hover:text-slate-700'}`}
                >
                    AssemblyAI
                </button>
                <button
                    type="button"
                    onClick={() => setSttProvider('sarvam')}
                    disabled={isRecording || busy}
                    className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors cursor-pointer ${sttProvider === 'sarvam' ? 'bg-white shadow-xs text-cyan-700' : 'text-slate-500 hover:text-slate-700'}`}
                >
                    Sarvam
                </button>
            </div>
            <motion.button
                type="button"
                disabled={busy}
                whileHover={!busy ? { scale: 1.05 } : {}}
                whileTap={!busy ? { scale: 0.95 } : {}}
                onClick={isRecording ? stopRecording : startRecording}
                title={isRecording ? "Stop recording" : "Auto-detect speakers & languages"}
                aria-label={isRecording ? "Stop recording" : "Start audio dictation"}
                className={`relative flex h-10 w-10 items-center justify-center rounded-full text-white shadow-md transition-colors cursor-pointer ${
                    isRecording
                        ? "bg-red-500 hover:bg-red-600"
                        : "bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500"
                } ${busy ? "opacity-60 cursor-not-allowed" : ""}`}
            >
                {isTranscribing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                ) : isRecording ? (
                    <>
                        <Square className="h-4 w-4 fill-current" />
                        <motion.div
                            className="absolute inset-0 rounded-full border-2 border-red-400"
                            animate={{ scale: [1, 1.4], opacity: [1, 0] }}
                            transition={{ duration: 1.2, repeat: Infinity, ease: "easeOut" }}
                        />
                    </>
                ) : (
                    <Mic className="h-4 w-4" />
                )}
            </motion.button>
        </div>
    );
}
