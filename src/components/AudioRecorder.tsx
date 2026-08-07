"use client";

import { useState, useRef } from "react";
import { motion } from "framer-motion";
import { Mic, Square } from "lucide-react";

interface AudioRecorderProps {
    onTranscriptionComplete: (text: string) => void;
    isProcessing: boolean;
}

export default function AudioRecorder({ onTranscriptionComplete, isProcessing }: AudioRecorderProps) {
    const [isRecording, setIsRecording] = useState(false);
    const [sttProvider, setSttProvider] = useState<'groq' | 'sarvam'>('groq');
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
                await handleAudioUpload(audioBlob);
                // Stop all tracks to release the microphone
                stream.getTracks().forEach(track => track.stop());
            };

            mediaRecorder.start();
            setIsRecording(true);
        } catch (error) {
            console.error("Microphone access denied or failed", error);
            alert("Please allow microphone access to use this feature.");
        }
    };

    const stopRecording = () => {
        if (mediaRecorderRef.current && isRecording) {
            mediaRecorderRef.current.stop();
            setIsRecording(false);
        }
    };

    const handleAudioUpload = async (audioBlob: Blob) => {
        const formData = new FormData();
        // Append the audio file with a dummy name
        formData.append("file", audioBlob, "recording.webm");
        formData.append("provider", sttProvider);

        try {
            const response = await fetch("/api/extract/transcribe", {
                method: "POST",
                body: formData,
            });

            if (!response.ok) throw new Error("Transcription failed");

            const data = await response.json();
            if (data.text) {
                // Pass the transcribed text back to your main UI
                onTranscriptionComplete(data.text);
            }
        } catch (error) {
            console.error("Error sending audio to backend:", error);
        }
    };

    return (
        <div className="flex items-center gap-2">
            <div className="flex bg-gray-100 rounded-full p-0.5 shadow-inner border border-gray-200">
                <button
                    onClick={() => setSttProvider('groq')}
                    disabled={isRecording || isProcessing}
                    className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${sttProvider === 'groq' ? 'bg-white shadow-sm text-cyan-600' : 'text-gray-500 hover:text-gray-700'}`}
                >
                    Groq
                </button>
                <button
                    onClick={() => setSttProvider('sarvam')}
                    disabled={isRecording || isProcessing}
                    className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${sttProvider === 'sarvam' ? 'bg-white shadow-sm text-cyan-600' : 'text-gray-500 hover:text-gray-700'}`}
                >
                    Sarvam
                </button>
            </div>
            <motion.button
                type="button"
                disabled={isProcessing}
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={isRecording ? stopRecording : startRecording}
                className={`relative flex h-10 w-10 items-center justify-center rounded-full text-white shadow-md transition-colors ${isRecording ? "bg-red-500 hover:bg-red-600" : "bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500"
                    } ${isProcessing ? "opacity-50 cursor-not-allowed" : ""}`}
            >
                {isRecording ? (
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