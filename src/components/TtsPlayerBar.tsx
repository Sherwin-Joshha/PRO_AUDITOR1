"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Square, Volume2 } from 'lucide-react';

interface TtsPlayerBarProps {
  summaryText: string;
  actionItemsText: string;
  language: string;
}

type ActiveTarget = 'summary' | 'actions' | null;
type VoiceGender = 'female' | 'male';

const FEMALE_VOICE_HINTS = /female|woman|samantha|victoria|karen|zira|aria|jenny|natasha|tara|swara|heera/i;
const MALE_VOICE_HINTS = /male|man|daniel|david|mark|alex|george|ravi|prabhat|leo|ryan/i;

export function TtsPlayerBar({ summaryText, actionItemsText, language }: TtsPlayerBarProps) {
  const [voiceGender, setVoiceGender] = useState<VoiceGender>('female');
  const [activeTarget, setActiveTarget] = useState<ActiveTarget>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stopPlayback = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    setActiveTarget(null);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    return () => {
      stopPlayback();
    };
  }, [stopPlayback]);

  const speakWithBrowserFallback = useCallback(
    (text: string, gender: VoiceGender) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setStatusError('Voice playback is unavailable in this browser.');
        setActiveTarget(null);
        return;
      }

      const utterance = new SpeechSynthesisUtterance(text);
      const voices = window.speechSynthesis.getVoices();
      const hintRegex = gender === 'male' ? MALE_VOICE_HINTS : FEMALE_VOICE_HINTS;
      const matched = voices.find((v) => hintRegex.test(v.name));
      if (matched) {
        utterance.voice = matched;
      }
      utterance.pitch = gender === 'male' ? 0.92 : 1.06;
      utterance.onend = () => setActiveTarget(null);
      utterance.onerror = () => setActiveTarget(null);

      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    },
    []
  );

  const handlePlay = useCallback(
    async (target: Exclude<ActiveTarget, null>) => {
      if (activeTarget === target) {
        stopPlayback();
        return;
      }

      const textToRead = target === 'summary' ? summaryText.trim() : actionItemsText.trim();
      if (!textToRead) return;

      stopPlayback();
      setStatusError(null);
      setActiveTarget(target);
      setIsLoading(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: textToRead,
            voiceGender,
            language,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errPayload = await res.json().catch(() => ({}));
          if (errPayload?.fallback === 'browser') {
            setIsLoading(false);
            speakWithBrowserFallback(textToRead, voiceGender);
            return;
          }
          throw new Error(errPayload?.error || 'TTS request failed');
        }

        const audioBlob = await res.blob();
        const url = URL.createObjectURL(audioBlob);
        objectUrlRef.current = url;

        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => {
          stopPlayback();
        };
        audio.onerror = () => {
          stopPlayback();
          setStatusError('Unable to play generated audio.');
        };

        setIsLoading(false);
        await audio.play();
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') {
          return;
        }
        setIsLoading(false);
        speakWithBrowserFallback(textToRead, voiceGender);
      }
    },
    [actionItemsText, activeTarget, language, speakWithBrowserFallback, stopPlayback, summaryText, voiceGender]
  );

  const isSummaryActive = activeTarget === 'summary';
  const isActionsActive = activeTarget === 'actions';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/80 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600 mr-1">
          <Volume2 size={14} className="text-cyan-600" />
          AI Voice
        </span>

        <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 border border-slate-200">
          <button
            type="button"
            onClick={() => setVoiceGender('female')}
            disabled={isLoading}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              voiceGender === 'female'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Female
          </button>
          <button
            type="button"
            onClick={() => setVoiceGender('male')}
            disabled={isLoading}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              voiceGender === 'male'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Male
          </button>
        </div>

        <button
          type="button"
          onClick={() => handlePlay('summary')}
          disabled={!summaryText.trim() || (isLoading && !isSummaryActive)}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-50 cursor-pointer ${
            isSummaryActive
              ? 'bg-cyan-600 text-white border-cyan-600 shadow-xs'
              : 'bg-white text-slate-700 border-slate-200 hover:border-cyan-300 hover:text-cyan-700'
          }`}
        >
          {isSummaryActive && isLoading ? (
            <Loader2 size={13} className="animate-spin" />
          ) : isSummaryActive ? (
            <Square size={12} className="fill-current" />
          ) : (
            <Volume2 size={13} />
          )}
          {isSummaryActive ? 'Stop Summary' : 'Listen to Summary'}
        </button>

        <button
          type="button"
          onClick={() => handlePlay('actions')}
          disabled={!actionItemsText.trim() || (isLoading && !isActionsActive)}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-50 cursor-pointer ${
            isActionsActive
              ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
              : 'bg-white text-slate-700 border-slate-200 hover:border-purple-300 hover:text-purple-700'
          }`}
        >
          {isActionsActive && isLoading ? (
            <Loader2 size={13} className="animate-spin" />
          ) : isActionsActive ? (
            <Square size={12} className="fill-current" />
          ) : (
            <Volume2 size={13} />
          )}
          {isActionsActive ? 'Stop Action Items' : 'Listen to Action Items'}
        </button>
      </div>

      {statusError && (
        <span className="text-xs text-amber-700 font-medium">{statusError}</span>
      )}
    </div>
  );
}
