"use client";

import { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Clock, FileText, ChevronRight, Trash2 } from 'lucide-react';
import { useAuditStore } from '@/store/useAuditStore';

export function Sidebar() {
  const { history, loadSession, fetchHistory, deleteSessionFromHistory } = useAuditStore();

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  return (
    <aside className="w-80 h-[calc(100vh-4rem)] border-r border-white/40 bg-white/60 backdrop-blur-xl flex flex-col p-4 overflow-y-auto shadow-[4px_0_24px_rgba(0,0,0,0.02)]">
      <div className="flex items-center gap-2 mb-6 px-2">
        <Clock className="text-cyan-600 drop-shadow-sm" size={20} />
        <h2 className="text-sm font-bold uppercase tracking-wider text-gray-800">Audit Session Log</h2>
      </div>

      <div className="flex flex-col gap-2">
        {history.length === 0 ? (
          <div className="text-sm text-gray-500 px-2 italic">No audit history found.</div>
        ) : (
          <AnimatePresence>
            {history.map((session, index) => {
              const confidence = session.result?.confidence_score;
              let confColor = "bg-gray-100 text-gray-500";
              if (confidence !== undefined) {
                if (confidence > 0.8) confColor = "bg-emerald-100 text-emerald-700";
                else if (confidence >= 0.5) confColor = "bg-amber-100 text-amber-700";
                else confColor = "bg-red-100 text-red-700";
              }

              return (
                <motion.div
                  key={session.id || index}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, height: 0, marginBottom: 0 }}
                  transition={{ duration: 0.2 }}
                  className="flex flex-col p-3 rounded-xl bg-white/70 hover:bg-white border border-white/50 hover:border-cyan-300 transition-all group shadow-sm hover:shadow-md gap-2 cursor-pointer"
                  onClick={() => loadSession(session)}
                >
                  <div className="flex items-center justify-between w-full">
                    <div className="flex items-center gap-2 overflow-hidden">
                      <FileText size={14} className="text-blue-500 flex-shrink-0" />
                      <span className="text-sm font-semibold text-gray-800 truncate">
                        {session.title}
                      </span>
                    </div>
                    {confidence !== undefined && (
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${confColor} flex-shrink-0`}>
                        {confidence.toFixed(2)}
                      </span>
                    )}
                  </div>
                  
                  <p className="text-xs text-gray-500 line-clamp-2 w-full pr-4">
                    {session.content || "Empty session..."}
                  </p>
                  
                  <div className="flex items-center justify-between w-full mt-1">
                    <span className="text-[10px] text-gray-400 font-medium">
                      {new Date(session.date).toLocaleString(undefined, { 
                        month: 'short', day: 'numeric', hour: 'numeric', minute: 'numeric' 
                      })}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteSessionFromHistory(session.id);
                        }}
                        className="text-gray-400 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-all p-1 rounded-full hover:bg-red-50"
                        title="Delete Session"
                      >
                        <Trash2 size={14} />
                      </button>
                      <ChevronRight size={14} className="text-gray-400 group-hover:text-blue-500 opacity-0 group-hover:opacity-100 transition-all transform group-hover:translate-x-1" />
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        )}
      </div>
    </aside>
  );
}
