"use client";
import AudioRecorder from "@/components/AudioRecorder";

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuditStore } from '@/store/useAuditStore';
import { Save, Plus, Sparkles, ChevronDown, AlignLeft, List, Target, Send, Cpu, Globe, Bot } from 'lucide-react';
import { ResultCard } from '@/components/ResultCard';
import { ErrorCard } from '@/components/ErrorCard';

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
  }
];

export default function Home() {
  const {
    activeAuditText,
    setActiveAuditText,
    activeResult,
    setActiveResult,
    addSessionToHistory,
    provider,
    setProvider,
    targetLanguage,
    setTargetLanguage
  } = useAuditStore();

  const [isLoading, setIsLoading] = useState(false);
  const [length, setLength] = useState<'Short' | 'Medium' | 'Extensive'>('Medium');
  const [format, setFormat] = useState<'Paragraph' | 'Bullet Points'>('Paragraph');
  const [showSamples, setShowSamples] = useState(false);
  const [refinementText, setRefinementText] = useState('');
  const [errorState, setErrorState] = useState<{ error: string, details?: string } | null>(null);

  const handleSave = () => {
    if (!activeAuditText.trim()) return;
    addSessionToHistory({
      id: Date.now().toString(),
      title: `Audit Session ${new Date().toLocaleTimeString()}`,
      date: new Date().toISOString(),
      content: activeAuditText,
      result: activeResult
    });
  };

  const handleProcess = async (forceRegenerate = false, refinement = '') => {
    if (!activeAuditText.trim()) return;
    setIsLoading(true);
    if (!forceRegenerate) setActiveResult(null);
    setErrorState(null);

    try {
      let enrichedText = `[User Preferences: Summary Length = ${length}, Summary Format = ${format}]\n\n${activeAuditText}`;

      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: enrichedText, refinement, forceRegenerate, provider, targetLanguage })
      });

      const data = await res.json();
      if (res.ok) {
        setActiveResult(data.data);

        // Auto-save to history on success
        addSessionToHistory({
          id: Date.now().toString(), // We could use a stable ID for the current session if we wanted it to overwrite
          title: `Audit ${new Date().toLocaleTimeString()}`,
          date: new Date().toISOString(),
          content: activeAuditText,
          result: data.data
        });

        setRefinementText('');
      } else {
        setErrorState({ error: data.error || 'Something went wrong', details: data.details });
      }
    } catch (error: any) {
      console.error(error);
      setErrorState({ error: 'Network error occurred.', details: error.message });
    } finally {
      setIsLoading(false);
    }
  };

  const handleTranscriptionComplete = (transcribedText: string) => {
    // Appends the new audio text to existing text, or sets it if empty
    const newText = activeAuditText.trim()
      ? `${activeAuditText}\n\n${transcribedText}`
      : transcribedText;
    setActiveAuditText(newText);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="flex flex-col h-full max-w-5xl mx-auto w-full gap-6 pb-24"
    >
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-extrabold text-gray-900 tracking-tight">Active Audit</h1>
          <p className="text-gray-500 mt-1">Review, edit, and process your current audit session.</p>
        </div>

        <div className="flex gap-3">
          <motion.button
            onClick={() => { setActiveAuditText(''); setActiveResult(null); setErrorState(null); }}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/80 backdrop-blur-sm text-gray-700 font-semibold border border-gray-200 shadow-sm hover:bg-white hover:border-gray-300 transition-colors"
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.97 }}
          >
            <Plus size={18} />
            New
          </motion.button>

          <motion.button
            onClick={handleSave}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/80 backdrop-blur-sm text-gray-700 font-semibold border border-gray-200 shadow-sm hover:bg-white transition-colors"
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.97 }}
          >
            <Save size={18} />
            Save Draft
          </motion.button>

          <motion.button
            onClick={() => handleProcess(true)}
            disabled={isLoading || !activeAuditText.trim()}
            className="relative flex items-center gap-2 px-6 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-semibold shadow-lg shadow-cyan-500/30 hover:shadow-cyan-500/50 transition-all disabled:opacity-70 disabled:cursor-not-allowed overflow-hidden border border-cyan-400/30"
            whileHover={!isLoading && activeAuditText.trim() ? { scale: 1.03 } : {}}
            whileTap={!isLoading && activeAuditText.trim() ? { scale: 0.97 } : {}}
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
                  <motion.div animate={{ rotate: 360 }} transition={{ duration: 4, repeat: Infinity, ease: "linear" }}>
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
      <div className="relative z-20 flex items-center justify-between bg-white/50 backdrop-blur-md p-3 rounded-2xl border border-white/60 shadow-sm">
        <div className="relative">
          <button
            onClick={() => setShowSamples(!showSamples)}
            className="flex items-center gap-2 px-4 py-2 bg-white rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors shadow-sm"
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
                className="absolute top-full left-0 mt-2 w-64 bg-white rounded-xl shadow-xl border border-gray-100 py-2 z-50 overflow-hidden"
              >
                {sampleTexts.map((sample) => (
                  <button
                    key={sample.id}
                    onClick={() => {
                      setActiveAuditText(sample.text);
                      setShowSamples(false);
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-blue-50 hover:text-blue-700 transition-colors"
                  >
                    {sample.label}
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 w-full ml-4">
          <div className="flex items-center bg-gray-100/80 p-1 rounded-xl relative group">
            <Bot size={16} className="text-gray-500 ml-2 mr-1" />
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="bg-transparent text-sm font-medium text-gray-700 py-1.5 pl-2 pr-6 rounded-lg outline-none appearance-none cursor-pointer hover:text-gray-900"
            >
              <option value="gemini">Google Gemini</option>
              <option value="claude">Claude 3.5 Sonnet</option>
              <option value="openai">GPT-4o Mini</option>
              <option value="deepseek">DeepSeek V3</option>
            </select>
            <ChevronDown size={14} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
          </div>

          <div className="flex items-center bg-gray-100/80 p-1 rounded-xl relative group">
            <Globe size={16} className="text-gray-500 ml-2 mr-1" />
            <select
              value={targetLanguage}
              onChange={(e) => setTargetLanguage(e.target.value)}
              className="bg-transparent text-sm font-medium text-gray-700 py-1.5 pl-2 pr-6 rounded-lg outline-none appearance-none cursor-pointer hover:text-gray-900"
            >
              {['English', 'Hindi', 'Kannada', 'Telugu', 'Tamil', 'Malayalam', 'French', 'Mandarin', 'Korean', 'Spanish', 'German'].map((lang) => (
                <option key={lang} value={lang}>{lang}</option>
              ))}
            </select>
            <ChevronDown size={14} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
          </div>

          <div className="flex items-center bg-gray-100/80 p-1 rounded-xl">
            {(['Short', 'Medium', 'Extensive'] as const).map((l) => (
              <button
                key={l}
                onClick={() => setLength(l)}
                className={`relative px-4 py-1.5 text-sm font-medium rounded-lg transition-colors ${length === l ? 'text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
              >
                {length === l && (
                  <motion.div
                    layoutId="length-bg"
                    className="absolute inset-0 bg-white rounded-lg shadow-sm"
                    transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                  />
                )}
                <span className="relative z-10">{l}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center bg-gray-100/80 p-1 rounded-xl">
            <button
              onClick={() => setFormat('Paragraph')}
              className={`relative flex items-center gap-2 px-4 py-1.5 text-sm font-medium rounded-lg transition-colors ${format === 'Paragraph' ? 'text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
            >
              {format === 'Paragraph' && (
                <motion.div
                  layoutId="format-bg"
                  className="absolute inset-0 bg-white rounded-lg shadow-sm"
                  transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                />
              )}
              <AlignLeft size={16} className="relative z-10" />
              <span className="relative z-10">Paragraph</span>
            </button>
            <button
              onClick={() => setFormat('Bullet Points')}
              className={`relative flex items-center gap-2 px-4 py-1.5 text-sm font-medium rounded-lg transition-colors ${format === 'Bullet Points' ? 'text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
            >
              {format === 'Bullet Points' && (
                <motion.div
                  layoutId="format-bg"
                  className="absolute inset-0 bg-white rounded-lg shadow-sm"
                  transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                />
              )}
              <List size={16} className="relative z-10" />
              <span className="relative z-10">Bullets</span>
            </button>
          </div>
        </div>
      </div>

      <motion.div
        className="flex-1 bg-white/70 backdrop-blur-xl rounded-2xl border border-white/80 shadow-xl overflow-hidden relative group min-h-[300px]"
        whileHover={{ boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.08)" }}
        transition={{ duration: 0.3 }}
      >
        <div className="absolute inset-0 bg-gradient-to-br from-cyan-50/40 to-blue-50/40 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500"></div>

        <textarea
          value={activeAuditText}
          onChange={(e) => setActiveAuditText(e.target.value)}
          placeholder="Start typing your audit findings here, use the microphone, or load a sample..."
          // Added pb-24 here so text doesn't hide behind the microphone button
          className="w-full h-full p-8 pb-24 bg-transparent resize-none outline-none text-gray-800 text-lg leading-relaxed placeholder:text-gray-400 relative z-10"
        />

        {/* The new Audio Recorder floating in the bottom right corner */}
        <div className="absolute bottom-4 right-4 z-20 flex items-center gap-3 bg-white/80 backdrop-blur-md p-2 rounded-full border border-gray-200 shadow-sm">
          <span className="text-sm font-medium text-gray-500 px-2 hidden sm:block">
            {isLoading ? 'Processing...' : 'Dictate'}
          </span>
          <AudioRecorder
            onTranscriptionComplete={handleTranscriptionComplete}
            isProcessing={isLoading}
          />
        </div>
      </motion.div>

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
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="flex flex-col gap-6"
          >
            <ResultCard
              result={activeResult}
              format={format}
              onRegenerate={() => handleProcess(true)}
              isLoading={isLoading}
            />

            {/* Dynamic Parameter Overrides */}
            <div className="bg-white/80 backdrop-blur-xl p-6 rounded-2xl border border-indigo-100 shadow-lg">
              <div className="flex items-center gap-2 mb-4">
                <Target className="text-indigo-600" size={20} />
                <h3 className="text-lg font-bold text-gray-900">Refine Assumptions</h3>
              </div>
              <p className="text-sm text-gray-600 mb-4">
                Did the AI hallucinate or assume missing values? Type specific corrections here to override the output immediately.
              </p>

              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  value={refinementText}
                  onChange={(e) => setRefinementText(e.target.value)}
                  placeholder="e.g. Set the budget to $5,000, The deadline is Next Friday..."
                  className="flex-1 px-4 py-3 rounded-xl border border-gray-200 bg-white shadow-inner focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all text-gray-800"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && refinementText.trim() && !isLoading) {
                      handleProcess(true, refinementText);
                    }
                  }}
                />

                <motion.button
                  onClick={() => handleProcess(true, refinementText)}
                  disabled={isLoading || !refinementText.trim()}
                  className="flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-bold shadow-lg shadow-cyan-500/30 hover:shadow-cyan-500/50 transition-all disabled:opacity-50 disabled:cursor-not-allowed border border-cyan-400/30"
                  whileHover={!isLoading && refinementText.trim() ? { scale: 1.03 } : {}}
                  whileTap={!isLoading && refinementText.trim() ? { scale: 0.97 } : {}}
                >
                  <Send size={18} className={isLoading ? "animate-pulse" : ""} />
                  Apply Corrections
                </motion.button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
