"use client";

import AudioRecorder, { type TranscriptionMetadata } from "@/components/AudioRecorder";
import { useState, useCallback, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useShallow } from 'zustand/react/shallow';
import { Show, SignInButton } from '@clerk/nextjs';
import { useAuditStore } from '@/store/useAuditStore';
import { PROVIDER_MODELS, normalizeProvider } from '@/lib/models';
import {
  BASE_OUTPUT_LANGUAGES,
  SAME_AS_INPUT_LANGUAGE,
  detectLanguagesFromText,
  mergeDetectedLanguages,
} from '@/lib/language';
import { formatISTTime } from '@/lib/date';
import { parseTranscriptLines, parseTurnsFromFormattedText } from '@/lib/contextMatch';
import {
  Save,
  Plus,
  ChevronDown,
  AlignLeft,
  List,
  Target,
  Send,
  Cpu,
  Globe,
  Bot,
  Lock,
  Languages,
} from 'lucide-react';
import { ResultCard } from '@/components/ResultCard';
import { ErrorCard } from '@/components/ErrorCard';
import { ErrorBoundary } from '@/components/ErrorBoundary';

const sampleTexts = [
  {
    id: 1,
    label: 'Messy Meeting Transcript (Tech)',
    text: "uh so john said we should do the thing by tuesday but then sarah was like no wait the budget is only 5k... so we dont know. also need to email clients about the delay. Wait, I think Mike mentioned that the 5k budget doesn't include the marketing spend, which is another 2k. We have to make sure the UI mockups are sent to the design team by tomorrow afternoon otherwise we'll miss the sprint deadline. Can someone remind me if we are still using AWS or switching to Azure? Anyway, let's schedule a follow-up on Thursday to finalize the staging environment."
  },
  {
    id: 2,
    label: 'Scattered Project Idea (Startup)',
    text: "app for dogs... maybe cats too. gps tracking. needs bluetooth. oh and a social feed for pets. funding is an issue but we can pitch to VC next month. The main feature should be a collar attachment that syncs with the phone app. Users can earn points for taking their pets on long walks. We could partner with local pet stores for discount rewards. Security is a big concern though, we don't want strangers tracking locations. We need a privacy mode. I think a subscription model of $4.99 a month might work, but maybe free with ads first to build the user base."
  },
  {
    id: 3,
    label: 'Poorly Translated Email (Logistics)',
    text: "Hello the sir. Your package is having delay because weather bad. We give you refund maybe if you ask to support. Very sorry of this. The delivery driver truck was break down near the highway yesterday. We try to send another truck but the snow is too much. Please do not worry, the items inside the box are safe and not damaged. We hope to deliver by next week wednesday. If you want cancel, please contact the customer service in 24 hours. Thank you for your patience and sorry again for inconvenience caused by nature."
  },
  {
    id: 4,
    label: 'High Confidence: Clinical Trial Report (Healthcare)',
    text: "Clinical Trial Phase III Results - Protocol RX-782. The double-blind, placebo-controlled study involved 450 participants over a 12-week period. The primary endpoint was a statistically significant reduction in systolic blood pressure. Results indicate that the experimental group experienced an average decrease of 14 mmHg, compared to 2 mmHg in the placebo group (p < 0.001). Adverse events were mild and consistent with previous phases, primarily consisting of minor headaches in 4% of participants. Action items: Submit findings to the FDA review board by Q3, begin drafting the manuscript for peer review, and notify the manufacturing team to scale production for Q4."
  },
  {
    id: 5,
    label: 'Medium Confidence: Informal Support Log (E-commerce)',
    text: "Customer called in really upset about order #88392. They said they ordered the blue shoes but got the red ones? I checked the system and it says blue was out of stock, so maybe the warehouse substituted it? I'm not sure if we're supposed to do that. Anyway, I offered a 20% discount but they hung up. We should probably email them a return label just in case. Also, the inventory system has been acting weird all morning, it keeps showing negative stock for the winter jackets. Someone needs to tell IT before more people buy stuff we don't have."
  },
  {
    id: 6,
    label: 'Low Confidence: Corrupted Financial Memo (Finance)',
    text: "URGENT RE: Q3 BUDGET. DO NOT approve the the the transfer to offshore acct 993. Wait, maybe approve it? The numbers from legal say 50,000 but the spreadsheet says 500,000. I think John said 50k was fine last week. We need to buy the stocks before tomorrow but also sell them if the market drops. If the audit happens on Tuesday we are missing the receipts for January. Or was it February? Just make sure the compliance form is signed by someone. Also, buy coffee for the breakroom. Ignore the previous sentence about the offshore account, or don't. Please advise ASAP."
  },
  {
    id: 7,
    label: 'Mixed Language: Kannada + English Standup',
    text: "ಈ ವಾರದ deployment timeline ಸ್ವಲ್ಪ tight ಆಗಿದೆ. Client demo Friday afternoon ಇದೆ, so UI fixes ನಾಳೆ morning ಒಳಗೆ complete ಮಾಡಬೇಕು. Budget approval ಇನ್ನೂ pending ಇದೆ—maybe we should confirm with finance before scaling the database cluster."
  }
];

export function AuditWorkspace() {
  const {
    activeAuditText,
    setActiveAuditText,
    activeResult,
    setActiveResult,
    capturePriorSnapshot,
    applyRefinementResult,
    addSessionToHistory,
    provider,
    setProvider,
    targetLanguage,
    setTargetLanguage,
    rawTranscript,
    detectedLanguages: storedDetectedLanguages,
    isMixedLanguage: storedIsMixedLanguage,
    speakerSegments,
    turns,
    speakerCount,
    crossReferenceTurns,
    highlightedContextQuery,
    setLanguageDetection,
    setSpeakerSegments,
    setTurnsData,
    setHighlightedContextQuery,
  } = useAuditStore(
    useShallow((state) => ({
      activeAuditText: state.activeAuditText,
      setActiveAuditText: state.setActiveAuditText,
      activeResult: state.activeResult,
      setActiveResult: state.setActiveResult,
      capturePriorSnapshot: state.capturePriorSnapshot,
      applyRefinementResult: state.applyRefinementResult,
      addSessionToHistory: state.addSessionToHistory,
      provider: state.provider,
      setProvider: state.setProvider,
      targetLanguage: state.targetLanguage,
      setTargetLanguage: state.setTargetLanguage,
      rawTranscript: state.rawTranscript,
      detectedLanguages: state.detectedLanguages,
      isMixedLanguage: state.isMixedLanguage,
      speakerSegments: state.speakerSegments,
      turns: state.turns,
      speakerCount: state.speakerCount,
      crossReferenceTurns: state.crossReferenceTurns,
      highlightedContextQuery: state.highlightedContextQuery,
      setLanguageDetection: state.setLanguageDetection,
      setSpeakerSegments: state.setSpeakerSegments,
      setTurnsData: state.setTurnsData,
      setHighlightedContextQuery: state.setHighlightedContextQuery,
    }))
  );

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [length, setLength] = useState<'Short' | 'Medium' | 'Extensive'>('Medium');
  const [format, setFormat] = useState<'Paragraph' | 'Bullet Points'>('Paragraph');
  const [showSamples, setShowSamples] = useState(false);
  const [refinementText, setRefinementText] = useState('');
  const [errorState, setErrorState] = useState<{ error: string; details?: string } | null>(null);

  const textLanguageDetection = useMemo(
    () => detectLanguagesFromText(activeAuditText),
    [activeAuditText]
  );

  const mergedLanguageState = useMemo(
    () =>
      mergeDetectedLanguages(
        textLanguageDetection.detectedLanguages,
        storedDetectedLanguages
      ),
    [storedDetectedLanguages, textLanguageDetection.detectedLanguages]
  );

  const detectedLanguages = mergedLanguageState.detectedLanguages;
  const isMixedLanguage =
    storedIsMixedLanguage || mergedLanguageState.isMixedLanguage;

  const availableOutputLanguages = useMemo(() => {
    const extras = detectedLanguages.filter(
      (lang) =>
        lang !== SAME_AS_INPUT_LANGUAGE &&
        !(BASE_OUTPUT_LANGUAGES as readonly string[]).includes(lang)
    );
    return [SAME_AS_INPUT_LANGUAGE, ...BASE_OUTPUT_LANGUAGES, ...extras];
  }, [detectedLanguages]);

  const speakerTurnLines = useMemo(() => {
    const sourceTurns = crossReferenceTurns ?? turns;
    const lines = parseTranscriptLines(activeAuditText, speakerSegments, sourceTurns);
    return lines.filter((l) => Boolean(l.speaker));
  }, [activeAuditText, crossReferenceTurns, speakerSegments, turns]);

  const resolvedSpeakerCount = useMemo(() => {
    if (speakerTurnLines.length > 0) {
      return new Set(speakerTurnLines.map((l) => l.speaker?.trim()).filter(Boolean)).size;
    }
    if (typeof speakerCount === 'number' && speakerCount > 0) {
      return speakerCount;
    }
    if (speakerSegments && speakerSegments.length > 0) {
      return new Set(speakerSegments.map((s) => s.speaker)).size;
    }
    return 0;
  }, [speakerCount, speakerSegments, speakerTurnLines]);

  const handleTurnPillClick = useCallback(
    (turnText: string, rawLine?: string) => {
      const nextSelected = highlightedContextQuery === turnText ? null : turnText;
      setHighlightedContextQuery(nextSelected);

      const el = textareaRef.current;
      if (!el || !activeAuditText) return;
      const needle = rawLine && activeAuditText.includes(rawLine) ? rawLine : turnText;
      const startIdx = activeAuditText.indexOf(needle);
      if (startIdx >= 0) {
        const endIdx = startIdx + needle.length;
        el.focus();
        el.setSelectionRange(startIdx, endIdx);
        const textBefore = activeAuditText.slice(0, startIdx);
        const lineIndex = textBefore.split('\n').length - 1;
        const approxLineHeight = 26;
        el.scrollTop = Math.max(0, lineIndex * approxLineHeight - 40);
      }
    },
    [activeAuditText, highlightedContextQuery, setHighlightedContextQuery]
  );

  const handleReset = useCallback(() => {
    setActiveAuditText('');
    setActiveResult(null);
    setSpeakerSegments(null);
    setTurnsData({ turns: null, speakerCount: null, crossReferenceTurns: null });
    setLanguageDetection({
      rawTranscript: null,
      detectedLanguages: null,
      isMixedLanguage: false,
    });
    setErrorState(null);
  }, [setActiveAuditText, setActiveResult, setLanguageDetection, setSpeakerSegments, setTurnsData]);

  const handleSave = useCallback(() => {
    if (!activeAuditText.trim()) return;
    const now = new Date();
    addSessionToHistory({
      id: Date.now().toString(),
      title: `Audit Session ${formatISTTime(now)}`,
      date: now.toISOString(),
      content: activeAuditText,
      result: activeResult,
      rawTranscript,
      detectedLanguages: detectedLanguages.length > 0 ? detectedLanguages : null,
      isMixedLanguage,
      speakerSegments,
      turns,
      speakerCount: resolvedSpeakerCount || speakerCount,
      crossReferenceTurns,
    });
  }, [
    activeAuditText,
    activeResult,
    addSessionToHistory,
    crossReferenceTurns,
    detectedLanguages,
    isMixedLanguage,
    rawTranscript,
    resolvedSpeakerCount,
    speakerCount,
    speakerSegments,
    turns,
  ]);

  const handleProcess = useCallback(async (forceRegenerate = false, refinement = '') => {
    if (!activeAuditText.trim()) return;
    setIsLoading(true);
    if (!forceRegenerate) setActiveResult(null);
    setErrorState(null);

    try {
      const isRefinementRun = Boolean(refinement && refinement.trim() && activeResult);
      if (isRefinementRun) {
        capturePriorSnapshot();
      }
      const priorVisualizationSpec =
        refinement && activeResult?.visualizationSpec ? activeResult.visualizationSpec : null;
      const enrichedText = `[User Preferences: Summary Length = ${length}, Summary Format = ${format}]\n\n${activeAuditText}`;

      const formatContextItems = (texts: string[], ids?: string[] | null, prefix = 'act') =>
        texts.map((itemText, idx) => ({
          id: ids?.[idx] || `${prefix}-${idx + 1}`,
          text: itemText,
        }));

      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: enrichedText,
          refinement,
          forceRegenerate,
          provider,
          targetLanguage,
          rawTranscript: rawTranscript ?? activeAuditText,
          detectedLanguages: detectedLanguages.length > 0 ? detectedLanguages : null,
          speakerSegments,
          turns,
          speakerCount: resolvedSpeakerCount || speakerCount,
          crossReferenceTurns,
          currentResult:
            isRefinementRun && activeResult
              ? {
                  summary: activeResult.summary_translated || activeResult.summary_english,
                  actionItems: formatContextItems(
                    [
                      ...(activeResult.action_items_translated || []),
                      ...(activeResult.promoted_action_items_translated || []),
                    ],
                    activeResult.item_ids?.action,
                    'act'
                  ),
                  possibleActionItems: formatContextItems(
                    activeResult.possible_action_items_translated || [],
                    activeResult.item_ids?.possible,
                    'pos'
                  ),
                  openQuestionsAndBlockers: formatContextItems(
                    activeResult.open_questions_and_blockers_translated || [],
                    activeResult.item_ids?.blocker,
                    'blk'
                  ),
                }
              : null,
        }),
      });

      const rawResponseText = await res.text();
      let data: {
        data?: Parameters<typeof setActiveResult>[0] & { recordId?: string };
        error?: string;
        details?: string;
      } | null = null;
      try {
        data = JSON.parse(rawResponseText);
      } catch {
        setErrorState({
          error: `Server returned an unexpected response (HTTP ${res.status}).`,
          details: rawResponseText.slice(0, 220) || 'Non-JSON response body',
        });
        return;
      }

      if (res.ok && data?.data) {
        const persistedId = data.data?.recordId || Date.now().toString();
        const nextPayload = priorVisualizationSpec
          ? {
              ...data.data,
              visualizationSpec: { ...priorVisualizationSpec, isStale: true },
              flowchartMermaid: priorVisualizationSpec.mermaidCode,
            }
          : data.data;
        if (isRefinementRun) {
          applyRefinementResult(nextPayload, persistedId);
        } else {
          setActiveResult(nextPayload, persistedId);
        }

        const now = new Date();
        addSessionToHistory({
          id: persistedId,
          title: `Audit ${formatISTTime(now)}`,
          date: now.toISOString(),
          content: activeAuditText,
          providerUsed: nextPayload?.providerUsed ?? null,
          modelUsed: nextPayload?.modelUsed ?? null,
          wasAutoRouted: Boolean(nextPayload?.wasAutoRouted),
          originalModelRequested: nextPayload?.originalModelRequested ?? null,
          autoRouteReason: nextPayload?.autoRouteReason ?? null,
          result: nextPayload,
          rawTranscript: nextPayload?.rawTranscript ?? rawTranscript,
          detectedLanguages: nextPayload?.detectedLanguages ?? (detectedLanguages.length > 0 ? detectedLanguages : null),
          isMixedLanguage: nextPayload?.isMixedLanguage ?? isMixedLanguage,
          speakerSegments: nextPayload?.speakerSegments ?? speakerSegments,
          turns: nextPayload?.turns ?? turns,
          speakerCount: nextPayload?.speakerCount ?? (resolvedSpeakerCount || speakerCount),
          crossReferenceTurns: nextPayload?.crossReferenceTurns ?? crossReferenceTurns,
          flowchartMermaid: nextPayload?.flowchartMermaid ?? null,
          actionItemMeta: nextPayload?.actionItemMeta ?? null,
          visualizationSpec: nextPayload?.visualizationSpec ?? null,
        });

        setRefinementText('');
      } else {
        setErrorState({
          error: data?.error || `Something went wrong (HTTP ${res.status})`,
          details: data?.details,
        });
      }
    } catch (error: unknown) {
      console.error(error);
      const message = error instanceof Error ? error.message : 'Unknown error';
      setErrorState({ error: 'Network error occurred.', details: message });
    } finally {
      setIsLoading(false);
    }
  }, [
    activeAuditText,
    activeResult,
    addSessionToHistory,
    applyRefinementResult,
    capturePriorSnapshot,
    crossReferenceTurns,
    detectedLanguages,
    format,
    isMixedLanguage,
    length,
    provider,
    rawTranscript,
    resolvedSpeakerCount,
    setActiveResult,
    speakerCount,
    speakerSegments,
    targetLanguage,
    turns,
  ]);

  const handleTranscriptionComplete = useCallback(
    (transcribedText: string, metadata?: TranscriptionMetadata) => {
      const newText = activeAuditText.trim()
        ? `${activeAuditText}\n\n${transcribedText}`
        : transcribedText;
      setActiveAuditText(newText);

      const merged = mergeDetectedLanguages(
        storedDetectedLanguages,
        metadata?.detectedLanguages,
        detectLanguagesFromText(newText).detectedLanguages
      );

      if (metadata?.speakerSegments) {
        const mergedSegments = speakerSegments
          ? [...speakerSegments, ...metadata.speakerSegments]
          : metadata.speakerSegments;
        setSpeakerSegments(mergedSegments);
      }

      if (metadata?.turns && metadata.turns.length > 0) {
        const baseOffset = turns ? turns.length : 0;
        const appendedTurns = metadata.turns.map((t, idx) => ({
          ...t,
          turnIndex: baseOffset + idx,
        }));
        const nextTurns = turns ? [...turns, ...appendedTurns] : appendedTurns;
        const nextCount = new Set(nextTurns.map((t) => t.speakerId)).size;
        setTurnsData({
          turns: nextTurns,
          speakerCount: nextCount,
          crossReferenceTurns: nextTurns,
        });
      }

      setLanguageDetection({
        rawTranscript: metadata?.rawTranscript
          ? (rawTranscript ? `${rawTranscript}\n\n${metadata.rawTranscript}` : metadata.rawTranscript)
          : newText,
        detectedLanguages: merged.detectedLanguages.length > 0 ? merged.detectedLanguages : null,
        isMixedLanguage: Boolean(metadata?.isMixedLanguage || merged.isMixedLanguage),
      });
      setErrorState(null);
    },
    [
      activeAuditText,
      rawTranscript,
      setActiveAuditText,
      setLanguageDetection,
      setSpeakerSegments,
      setTurnsData,
      speakerSegments,
      storedDetectedLanguages,
      turns,
    ]
  );

  const handleTranscriptionError = useCallback((message: string) => {
    setErrorState({
      error: 'Audio transcription unavailable',
      details: `${message} You can still paste or type text directly.`,
    });
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col min-h-full max-w-5xl mx-auto w-full gap-6 pb-40"
    >
      <Show when="signed-out">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-cyan-200/80 bg-cyan-50/70 backdrop-blur-md px-4 py-3 text-sm text-slate-700 shadow-sm">
          <div className="flex items-center gap-2.5">
            <Lock size={16} className="text-cyan-700 flex-shrink-0" />
            <span>Sign in to run AI extractions and sync your user-scoped Turso session history.</span>
          </div>
          <SignInButton mode="modal">
            <button className="self-start sm:self-auto rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer">
              Sign In to Process
            </button>
          </SignInButton>
        </div>
      </Show>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">Active Audit</h1>
          <p className="text-slate-500 mt-1 text-sm sm:text-base">
            Start dictating or paste any language—spoken &amp; mixed languages are auto-detected.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5 sm:gap-3">
          <motion.button
            onClick={handleReset}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/90 backdrop-blur-sm text-slate-700 font-semibold border border-slate-200 shadow-sm hover:bg-white hover:border-slate-300 transition-colors cursor-pointer"
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
          >
            <Plus size={18} />
            New
          </motion.button>

          <motion.button
            onClick={handleSave}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/90 backdrop-blur-sm text-slate-700 font-semibold border border-slate-200 shadow-sm hover:bg-white transition-colors cursor-pointer"
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
          >
            <Save size={18} />
            Save Draft
          </motion.button>

          <motion.button
            onClick={() => handleProcess(true)}
            disabled={isLoading || !activeAuditText.trim()}
            className="relative flex items-center gap-2 px-5 sm:px-6 py-2 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 text-white font-semibold shadow-lg shadow-cyan-500/25 hover:shadow-cyan-500/40 transition-all disabled:opacity-60 disabled:cursor-not-allowed overflow-hidden border border-cyan-400/30 cursor-pointer"
            whileHover={!isLoading && activeAuditText.trim() ? { scale: 1.02 } : {}}
            whileTap={!isLoading && activeAuditText.trim() ? { scale: 0.98 } : {}}
          >
            <AnimatePresence mode="wait">
              {isLoading ? (
                <motion.div
                  key="loading"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  className="flex items-center gap-2"
                >
                  <div className="relative w-4 h-5 bg-white/20 rounded overflow-hidden">
                    <motion.div
                      className="absolute inset-x-0 h-0.5 bg-cyan-300 shadow-[0_0_8px_2px_rgba(103,232,249,0.8)]"
                      animate={{ top: ["0%", "100%", "0%"] }}
                      transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }}
                    />
                  </div>
                  <span>Processing...</span>
                </motion.div>
              ) : (
                <motion.div
                  key="idle"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  className="flex items-center gap-2"
                >
                  <motion.div animate={{ rotate: 360 }} transition={{ duration: 6, repeat: Infinity, ease: "linear" }}>
                    <Cpu size={18} />
                  </motion.div>
                  <span>Process Audit</span>
                </motion.div>
              )}
            </AnimatePresence>

            {isLoading && (
              <motion.div
                className="absolute inset-0 bg-white/20"
                animate={{ opacity: [0, 0.3, 0] }}
                transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
              />
            )}
          </motion.button>
        </div>
      </div>

      {/* Configuration Controls & Samples */}
      <div className="relative z-20 flex flex-col gap-3 bg-white/75 backdrop-blur-md p-3 rounded-2xl border border-slate-200/70 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative">
            <button
              onClick={() => setShowSamples(!showSamples)}
              className="flex items-center gap-2 px-4 py-2 bg-white rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors shadow-sm cursor-pointer"
            >
              Load Sample Text
              <ChevronDown size={16} className={`transition-transform ${showSamples ? 'rotate-180' : ''}`} />
            </button>

            <AnimatePresence>
              {showSamples && (
                <motion.div
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 5 }}
                  className="absolute top-full left-0 mt-2 w-72 bg-white rounded-xl shadow-xl border border-slate-100 py-2 z-50 overflow-hidden"
                >
                  {sampleTexts.map((sample) => (
                    <button
                      key={sample.id}
                      onClick={() => {
                        setActiveAuditText(sample.text);
                        setSpeakerSegments(null);
                        setLanguageDetection({
                          rawTranscript: null,
                          detectedLanguages: null,
                          isMixedLanguage: false,
                        });
                        setShowSamples(false);
                      }}
                      className="w-full text-left px-4 py-2 text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700 transition-colors cursor-pointer"
                    >
                      {sample.label}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="flex flex-wrap items-center lg:justify-end gap-2.5 flex-1">
            <div className="flex items-center bg-slate-100/90 p-1 rounded-xl relative group">
              <Bot size={16} className="text-slate-500 ml-2 mr-1" />
              <select
                id="provider-select"
                name="provider"
                value={normalizeProvider(provider)}
                onChange={(e) => setProvider(e.target.value)}
                className="bg-transparent text-sm font-medium text-slate-700 py-1.5 pl-2 pr-6 rounded-lg outline-none appearance-none cursor-pointer hover:text-slate-900"
              >
                {PROVIDER_MODELS.map((modelOption) => (
                  <option key={modelOption.id} value={modelOption.id}>
                    {modelOption.label}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
            </div>

            <div className="flex items-center bg-slate-100/90 p-1 rounded-xl relative group">
              <Globe size={16} className="text-slate-500 ml-2 mr-1" />
              <select
                id="target-language-select"
                name="targetLanguage"
                value={targetLanguage}
                onChange={(e) => setTargetLanguage(e.target.value)}
                className="bg-transparent text-sm font-medium text-slate-700 py-1.5 pl-2 pr-6 rounded-lg outline-none appearance-none cursor-pointer hover:text-slate-900"
              >
                {availableOutputLanguages.map((lang) => (
                  <option key={lang} value={lang}>{lang}</option>
                ))}
              </select>
              <ChevronDown size={14} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
            </div>

            <div className="flex items-center bg-slate-100/90 p-1 rounded-xl">
              {(['Short', 'Medium', 'Extensive'] as const).map((l) => (
                <button
                  key={l}
                  onClick={() => setLength(l)}
                  className={`relative px-3.5 py-1.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${length === l ? 'text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}
                >
                  {length === l && (
                    <motion.div
                      layoutId="length-bg"
                      className="absolute inset-0 bg-white rounded-lg shadow-sm"
                      transition={{ type: "spring", bounce: 0.2, duration: 0.45 }}
                    />
                  )}
                  <span className="relative z-10">{l}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center bg-slate-100/90 p-1 rounded-xl">
              <button
                onClick={() => setFormat('Paragraph')}
                className={`relative flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${format === 'Paragraph' ? 'text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}
              >
                {format === 'Paragraph' && (
                  <motion.div
                    layoutId="format-bg"
                    className="absolute inset-0 bg-white rounded-lg shadow-sm"
                    transition={{ type: "spring", bounce: 0.2, duration: 0.45 }}
                  />
                )}
                <AlignLeft size={16} className="relative z-10" />
                <span className="relative z-10">Paragraph</span>
              </button>
              <button
                onClick={() => setFormat('Bullet Points')}
                className={`relative flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${format === 'Bullet Points' ? 'text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}
              >
                {format === 'Bullet Points' && (
                  <motion.div
                    layoutId="format-bg"
                    className="absolute inset-0 bg-white rounded-lg shadow-sm"
                    transition={{ type: "spring", bounce: 0.2, duration: 0.45 }}
                  />
                )}
                <List size={16} className="relative z-10" />
                <span className="relative z-10">Bullets</span>
              </button>
            </div>
          </div>
        </div>

        {/* Auto-detected Input Language(s) & One-Click Output Language Chips */}
        {detectedLanguages.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold border ${
                  isMixedLanguage
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                    : 'bg-cyan-50 text-cyan-800 border-cyan-200'
                }`}
              >
                <Languages size={13} />
                {isMixedLanguage
                  ? `Detected: ${detectedLanguages.join(', ')} (Mixed)`
                  : `Detected: ${detectedLanguages.join(', ')}`}
              </span>
              {resolvedSpeakerCount >= 1 && (
                <span className="inline-flex items-center rounded-full px-2.5 py-1 font-semibold border border-slate-200 bg-slate-100 text-slate-700">
                  {resolvedSpeakerCount} Speakers Detected
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500 font-medium mr-1">Output in:</span>
              <button
                type="button"
                onClick={() => setTargetLanguage(SAME_AS_INPUT_LANGUAGE)}
                className={`px-2.5 py-1 rounded-full font-semibold border transition-colors cursor-pointer ${
                  targetLanguage === SAME_AS_INPUT_LANGUAGE
                    ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-cyan-300 hover:text-cyan-700'
                }`}
              >
                {SAME_AS_INPUT_LANGUAGE}
              </button>
              {detectedLanguages.map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setTargetLanguage(lang)}
                  className={`px-2.5 py-1 rounded-full font-semibold border transition-colors cursor-pointer ${
                    targetLanguage === lang
                      ? 'bg-cyan-600 text-white border-cyan-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-cyan-300 hover:text-cyan-700'
                  }`}
                >
                  {lang}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <motion.div
        className="flex-none bg-white/85 backdrop-blur-xl rounded-2xl border border-slate-200/80 shadow-xl overflow-hidden relative group min-h-[280px] sm:min-h-[320px]"
        whileHover={{ boxShadow: "0 25px 50px -12px rgba(15, 23, 42, 0.08)" }}
        transition={{ duration: 0.25 }}
      >
        <div className="absolute inset-0 bg-gradient-to-br from-cyan-50/40 to-blue-50/40 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500"></div>

        <textarea
          ref={textareaRef}
          id="audit-findings-input"
          name="auditFindings"
          value={activeAuditText}
          onChange={(e) => {
            const val = e.target.value;
            setActiveAuditText(val);
            if (!val.trim()) {
              setSpeakerSegments(null);
              setTurnsData({ turns: null, speakerCount: null, crossReferenceTurns: null });
              setLanguageDetection({
                rawTranscript: null,
                detectedLanguages: null,
                isMixedLanguage: false,
              });
            } else {
              const parsedTurns = parseTurnsFromFormattedText(val);
              if (parsedTurns.length > 0) {
                setTurnsData({
                  turns: parsedTurns,
                  speakerCount: new Set(parsedTurns.map((t) => t.speakerId)).size,
                  crossReferenceTurns: parsedTurns,
                });
                setSpeakerSegments(
                  parsedTurns.map((t) => ({
                    speaker: t.speakerId,
                    language: t.languageTag,
                    text: t.text,
                  }))
                );
              }
            }
          }}
          placeholder="Start typing your audit findings in any language, use the microphone to auto-detect speech, or load a sample..."
          className="w-full min-h-[280px] sm:min-h-[320px] p-6 sm:p-8 pb-24 bg-transparent resize-y outline-none text-slate-800 text-base sm:text-lg leading-relaxed placeholder:text-slate-400 relative z-10"
        />

        {/* Audio Recorder floating in the bottom right corner */}
        <div className="absolute bottom-4 right-4 z-20 flex items-center gap-3 bg-white/90 backdrop-blur-md p-2 rounded-full border border-slate-200 shadow-sm">
          <span className="text-sm font-medium text-slate-500 px-2 hidden sm:block">
            {isLoading ? 'Processing...' : 'Auto-Detect Dictate'}
          </span>
          <AudioRecorder
            onTranscriptionComplete={handleTranscriptionComplete}
            onTranscriptionError={handleTranscriptionError}
            isProcessing={isLoading}
          />
        </div>
      </motion.div>

      {/* Compact Speaker-Turn Cross-Reference Chips (maps 1:1 to chronological turns) */}
      {speakerTurnLines.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white/75 px-3.5 py-2.5 text-xs">
          <span className="font-semibold text-slate-500 mr-1">Cross-reference turn:</span>
          {speakerTurnLines.map((turn) => {
            const isSelected = highlightedContextQuery === turn.text;
            return (
              <button
                key={turn.id}
                type="button"
                onClick={() => handleTurnPillClick(turn.text, turn.rawLine)}
                className={`px-2.5 py-1 rounded-full font-semibold border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-cyan-600 text-white border-cyan-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-cyan-300 hover:text-cyan-700'
                }`}
                title={turn.text}
              >
                {turn.speaker}{turn.language ? ` [${turn.language}]` : ''}
              </button>
            );
          })}
        </div>
      )}

      {/* Results or Error Display */}
      <AnimatePresence mode="wait">
        {errorState && (
          <ErrorCard
            key="error"
            error={errorState.error}
            details={errorState.details}
            onRetry={() => handleProcess(true)}
            isLoading={isLoading}
          />
        )}

        {activeResult && !errorState && (
          <motion.div
            key="result"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.25 }}
            className="flex flex-col gap-6"
          >
            <ErrorBoundary
              title="Audit results could not be rendered cleanly"
              onReset={() => setActiveResult(null)}
            >
              <ResultCard
                key={activeResult.recordId ?? (activeResult.summary_english ? activeResult.summary_english.slice(0, 32) : 'active-result')}
                result={activeResult}
                format={format}
                onRegenerate={() => handleProcess(true)}
                isLoading={isLoading}
              />
            </ErrorBoundary>

            {/* Dynamic Parameter Overrides */}
            <div className="bg-white/90 backdrop-blur-xl p-6 rounded-2xl border border-indigo-100 shadow-lg">
              <div className="flex items-center gap-2 mb-4">
                <Target className="text-indigo-600" size={20} />
                <h3 className="text-lg font-bold text-slate-900">Refine Assumptions</h3>
              </div>
              <p className="text-sm text-slate-600 mb-4">
                Did the AI hallucinate or assume missing values? Type specific corrections here to override the output immediately.
              </p>

              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  id="refinement-input"
                  name="refinementText"
                  type="text"
                  value={refinementText}
                  onChange={(e) => setRefinementText(e.target.value)}
                  placeholder="e.g. Set the budget to $5,000, The deadline is Next Friday..."
                  className="flex-1 px-4 py-3 rounded-xl border border-slate-200 bg-white shadow-inner focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all text-slate-800"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && refinementText.trim() && !isLoading) {
                      handleProcess(true, refinementText);
                    }
                  }}
                />

                <motion.button
                  onClick={() => handleProcess(true, refinementText)}
                  disabled={isLoading || !refinementText.trim()}
                  className="flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 text-white font-bold shadow-lg shadow-cyan-500/25 hover:shadow-cyan-500/40 transition-all disabled:opacity-50 disabled:cursor-not-allowed border border-cyan-400/30 cursor-pointer"
                  whileHover={!isLoading && refinementText.trim() ? { scale: 1.02 } : {}}
                  whileTap={!isLoading && refinementText.trim() ? { scale: 0.98 } : {}}
                >
                  <Send size={18} className={isLoading ? "animate-pulse" : ""} />
                  Apply Corrections
                </motion.button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Extra bottom scroll buffer so errors/results never sit clipped at the viewport edge */}
      <div className="h-20 flex-shrink-0" aria-hidden="true" />
    </motion.div>
  );
}
