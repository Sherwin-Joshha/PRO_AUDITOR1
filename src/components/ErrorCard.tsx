"use client";

import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { AlertOctagon, RefreshCw } from 'lucide-react';

interface ErrorCardProps {
  error: string;
  details?: string;
  onRetry: () => void;
  isLoading: boolean;
}

export function ErrorCard({ error, details, onRetry, isLoading }: ErrorCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [error, details]);

  return (
    <motion.div
      ref={cardRef}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      className="bg-white/95 backdrop-blur-xl rounded-2xl border border-red-200 shadow-2xl mb-16 flex flex-col sm:flex-row items-start sm:items-center p-6 sm:p-8 gap-5 sm:gap-6 relative"
    >
      <div className="absolute top-0 left-0 w-2 h-full rounded-l-2xl bg-red-500"></div>

      <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-red-50 flex items-center justify-center flex-shrink-0 border border-red-100">
        <AlertOctagon className="text-red-500" size={30} />
      </div>

      <div className="flex-1 min-w-0 w-full text-left space-y-1.5">
        <h2 className="text-xl font-bold text-slate-900">Processing Failed</h2>
        <p className="text-slate-700 font-medium break-words">{error}</p>
        {details && (
          <p className="text-sm text-slate-600 font-mono bg-slate-50 border border-slate-200/70 px-3 py-2 rounded-lg break-words whitespace-pre-wrap">
            {details}
          </p>
        )}
      </div>

      <motion.button
        type="button"
        onClick={onRetry}
        disabled={isLoading}
        className="flex-shrink-0 flex items-center gap-2 px-6 py-3 rounded-xl bg-red-50 text-red-600 font-bold border border-red-200 shadow-sm hover:bg-red-100 transition-colors disabled:opacity-50 cursor-pointer"
        whileHover={!isLoading ? { scale: 1.03 } : {}}
        whileTap={!isLoading ? { scale: 0.97 } : {}}
      >
        <RefreshCw size={18} className={isLoading ? "animate-spin" : ""} />
        {isLoading ? 'Retrying...' : 'Retry'}
      </motion.button>
    </motion.div>
  );
}
