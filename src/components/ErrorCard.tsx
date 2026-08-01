"use client";

import { motion } from 'framer-motion';
import { AlertOctagon, RefreshCw } from 'lucide-react';

interface ErrorCardProps {
  error: string;
  details?: string;
  onRetry: () => void;
  isLoading: boolean;
}

export function ErrorCard({ error, details, onRetry, isLoading }: ErrorCardProps) {
  return (
    <motion.div 
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      className="bg-white/90 backdrop-blur-xl rounded-2xl border border-red-200 shadow-2xl overflow-hidden mb-12 flex flex-col sm:flex-row items-center p-8 gap-6 relative"
    >
      <div className="absolute top-0 left-0 w-2 h-full bg-red-500"></div>
      
      <div className="w-16 h-16 rounded-full bg-red-50 flex items-center justify-center flex-shrink-0 border border-red-100">
        <AlertOctagon className="text-red-500" size={32} />
      </div>
      
      <div className="flex-1 text-center sm:text-left">
        <h2 className="text-xl font-bold text-gray-900 mb-2">Processing Failed</h2>
        <p className="text-gray-600 font-medium mb-1">{error}</p>
        {details && (
          <p className="text-sm text-gray-400 font-mono bg-gray-50 inline-block px-2 py-1 rounded">
            {details}
          </p>
        )}
      </div>

      <motion.button
        onClick={onRetry}
        disabled={isLoading}
        className="flex items-center gap-2 px-6 py-3 rounded-xl bg-red-50 text-red-600 font-bold border border-red-200 shadow-sm hover:bg-red-100 transition-colors disabled:opacity-50"
        whileHover={!isLoading ? { scale: 1.05 } : {}}
        whileTap={!isLoading ? { scale: 0.95 } : {}}
      >
        <RefreshCw size={18} className={isLoading ? "animate-spin" : ""} />
        {isLoading ? 'Retrying...' : 'Retry'}
      </motion.button>
    </motion.div>
  );
}
