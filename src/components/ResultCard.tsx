"use client";

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ShieldAlert, ShieldCheck, Shield, RotateCw, Code2, CheckCircle2, Circle } from 'lucide-react';

interface ResultCardProps {
  result: any;
  format: 'Paragraph' | 'Bullet Points';
  onRegenerate: () => void;
  isLoading: boolean;
}

export function ResultCard({ result, format, onRegenerate, isLoading }: ResultCardProps) {
  const [showRaw, setShowRaw] = useState(false);
  const [checkedItems, setCheckedItems] = useState<number[]>([]);

  const toggleCheck = (index: number) => {
    if (checkedItems.includes(index)) {
      setCheckedItems(checkedItems.filter(i => i !== index));
    } else {
      setCheckedItems([...checkedItems, index]);
    }
  };

  const confidence = result?.confidence || 0;
  let confidenceColor = "text-red-500 bg-red-50 border-red-200";
  let ConfidenceIcon = ShieldAlert;
  let confidenceLabel = "Low Confidence";

  if (confidence > 0.8) {
    confidenceColor = "text-emerald-600 bg-emerald-50 border-emerald-200";
    ConfidenceIcon = ShieldCheck;
    confidenceLabel = "High Confidence";
  } else if (confidence >= 0.5) {
    confidenceColor = "text-amber-600 bg-amber-50 border-amber-200";
    ConfidenceIcon = Shield;
    confidenceLabel = "Moderate Confidence";
  }

  return (
    <motion.div 
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white/90 backdrop-blur-xl rounded-2xl border border-white/60 shadow-xl overflow-hidden mb-12"
    >
      {/* Header section */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center p-6 border-b border-gray-100 bg-gray-50/50 gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-800">Audit Results</h2>
          <div className="flex items-center gap-2 mt-2">
            <span className="text-sm font-medium text-gray-500">Sentiment:</span>
            <span className="capitalize px-2 py-0.5 rounded text-xs font-semibold bg-gray-200 text-gray-700">
              {result?.sentiment || 'Neutral'}
            </span>
          </div>
        </div>
        
        {/* Trust Indicator */}
        <div className={`flex items-center gap-2 px-4 py-2 rounded-xl border ${confidenceColor}`}>
          <ConfidenceIcon size={20} />
          <div className="flex flex-col">
            <span className="text-xs font-bold uppercase tracking-wider">{confidenceLabel}</span>
            <span className="text-sm font-medium leading-none">{confidence.toFixed(2)} Score</span>
          </div>
        </div>
      </div>

      <div className="p-6 space-y-8">
        {/* Executive Summary */}
        <section>
          <h3 className="text-lg font-bold text-gray-900 mb-3">Executive Summary</h3>
          <div className="text-gray-700 leading-relaxed bg-white p-5 rounded-xl border border-gray-100 shadow-sm">
            {format === 'Paragraph' ? (
              <p>{result?.summary}</p>
            ) : (
              <ul className="list-disc pl-5 space-y-2">
                {result?.key_points?.map((pt: string, idx: number) => (
                  <li key={idx}>{pt}</li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Action Items */}
        {result?.action_items && result.action_items.length > 0 && (
          <section>
            <h3 className="text-lg font-bold text-gray-900 mb-3">Action Items</h3>
            <div className="space-y-2">
              {result.action_items.map((item: string, idx: number) => {
                const isChecked = checkedItems.includes(idx);
                return (
                  <motion.button
                    key={idx}
                    onClick={() => toggleCheck(idx)}
                    className={`w-full flex items-start gap-3 p-4 rounded-xl border transition-all text-left ${
                      isChecked 
                        ? 'bg-emerald-50/50 border-emerald-200 opacity-70' 
                        : 'bg-white border-gray-200 hover:border-blue-300 hover:shadow-md'
                    }`}
                    whileTap={{ scale: 0.99 }}
                  >
                    <div className="mt-0.5 flex-shrink-0">
                      {isChecked ? (
                        <CheckCircle2 className="text-emerald-500" size={20} />
                      ) : (
                        <Circle className="text-gray-300" size={20} />
                      )}
                    </div>
                    <span className={`text-base ${isChecked ? 'line-through text-gray-500' : 'text-gray-800'}`}>
                      {item}
                    </span>
                  </motion.button>
                );
              })}
            </div>
          </section>
        )}

        {/* Developer Controls */}
        <div className="pt-6 border-t border-gray-100 flex flex-col sm:flex-row gap-4 justify-between items-center">
          <button 
            onClick={() => setShowRaw(!showRaw)}
            className="flex items-center gap-2 text-sm font-semibold text-gray-500 hover:text-gray-800 transition-colors"
          >
            <Code2 size={16} />
            {showRaw ? 'Hide Raw JSON' : 'Show Raw JSON'}
          </button>

          <motion.button
            onClick={onRegenerate}
            disabled={isLoading}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gray-900 text-white font-semibold shadow-md hover:bg-gray-800 transition-colors disabled:opacity-50"
            whileHover={!isLoading ? { scale: 1.02 } : {}}
            whileTap={!isLoading ? { scale: 0.98 } : {}}
          >
            <RotateCw size={18} className={isLoading ? "animate-spin" : ""} />
            {isLoading ? 'Regenerating...' : 'Regenerate'}
          </motion.button>
        </div>

        {/* Raw JSON Toggle */}
        <AnimatePresence>
          {showRaw && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <pre className="bg-gray-900 text-gray-100 p-4 rounded-xl text-xs overflow-x-auto shadow-inner mt-4">
                {JSON.stringify(result, null, 2)}
              </pre>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
