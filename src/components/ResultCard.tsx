"use client";

import { useState } from 'react';
import { motion, AnimatePresence, TargetAndTransition, Variants } from 'framer-motion';
import { ShieldAlert, RotateCw, Code2, CheckCircle2, Circle, ScanText, Crosshair, Radar, AlertCircle } from 'lucide-react';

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
  let confidenceColor = "text-red-600 bg-red-50 border-red-500/50 shadow-[0_0_15px_rgba(220,38,38,0.3)]";
  let ConfidenceIcon = ShieldAlert;
  let confidenceLabel = "Low Confidence";
  let confidenceAnimation: TargetAndTransition = { x: [-4, 4, -4, 4, 0], transition: { duration: 0.4, ease: "easeInOut" } };

  if (confidence > 0.8) {
    confidenceColor = "text-emerald-500 bg-emerald-50 border-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.3)]";
    ConfidenceIcon = Radar;
    confidenceLabel = "High Confidence";
    confidenceAnimation = { scale: [1, 1.03, 1], boxShadow: ["0 0 10px rgba(16,185,129,0.2)", "0 0 20px rgba(16,185,129,0.5)", "0 0 10px rgba(16,185,129,0.2)"], transition: { duration: 2, repeat: Infinity } };
  } else if (confidence >= 0.5) {
    confidenceColor = "text-amber-600 bg-amber-50 border-amber-400 shadow-[0_0_15px_rgba(245,158,11,0.2)]";
    ConfidenceIcon = AlertCircle;
    confidenceLabel = "Moderate Confidence";
    confidenceAnimation = {};
  }

  const containerVariants: Variants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: { staggerChildren: 0.15 }
    }
  };

  const itemVariants: Variants = {
    hidden: { opacity: 0, y: 20 },
    visible: { 
      opacity: 1, y: 0,
      transition: { type: "spring", stiffness: 300, damping: 24 }
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white/80 backdrop-blur-xl rounded-2xl border border-white/80 shadow-xl overflow-hidden mb-12"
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
        <motion.div 
          className={`flex items-center gap-2 px-4 py-2 rounded-xl border ${confidenceColor}`}
          animate={confidenceAnimation}
        >
          <ConfidenceIcon size={20} />
          <div className="flex flex-col">
            <span className="text-xs font-bold uppercase tracking-wider">{confidenceLabel}</span>
            <span className="text-sm font-medium leading-none">{confidence.toFixed(2)} Score</span>
          </div>
        </motion.div>
      </div>

      <motion.div 
        variants={containerVariants}
        initial="hidden"
        animate="visible"
        className="p-6 space-y-8"
      >
        {/* Executive Summary */}
        <motion.section variants={itemVariants}>
          <div className="flex items-center gap-2 mb-3">
            <ScanText className="text-cyan-500" size={22} />
            <h3 className="text-lg font-bold text-gray-900">Executive Summary</h3>
          </div>
          <div className="text-gray-700 leading-relaxed bg-white/80 p-5 rounded-xl border border-gray-100 shadow-sm">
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
        </motion.section>

        {/* Action Items */}
        {result?.action_items && result.action_items.length > 0 && (
          <motion.section variants={itemVariants}>
            <div className="flex items-center gap-2 mb-3">
              <Crosshair className="text-purple-500" size={22} />
              <h3 className="text-lg font-bold text-gray-900">Action Items</h3>
            </div>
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
                        : 'bg-white/80 border-gray-200 hover:border-cyan-300 hover:shadow-md'
                    }`}
                    whileHover={{ scale: 1.01 }}
                    whileTap={{ scale: 0.98 }}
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
          </motion.section>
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
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gray-900 text-white font-semibold shadow-lg hover:shadow-xl hover:bg-gray-800 transition-all disabled:opacity-50"
            whileHover={!isLoading ? { scale: 1.03 } : {}}
            whileTap={!isLoading ? { scale: 0.97 } : {}}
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
      </motion.div>
    </motion.div>
  );
}
