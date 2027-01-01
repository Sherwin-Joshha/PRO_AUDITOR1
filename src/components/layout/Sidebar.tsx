"use client";

import { memo, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Clock, FileText, ChevronRight, Trash2, X } from 'lucide-react';
import { useAuth } from '@clerk/nextjs';
import { useShallow } from 'zustand/react/shallow';
import { useAuditStore, type AuditSession } from '@/store/useAuditStore';
import { formatISTDateTime } from '@/lib/date';

interface SessionRowProps {
  session: AuditSession;
  onSelect: (session: AuditSession) => void;
  onDelete: (sessionId: string) => void;
}

const SessionRow = memo(function SessionRow({ session, onSelect, onDelete }: SessionRowProps) {
  const confidence = session.result?.confidence_score;
  let confColor = "bg-slate-100 text-slate-600";
  if (confidence !== undefined) {
    if (confidence > 0.8) confColor = "bg-emerald-100 text-emerald-700";
    else if (confidence >= 0.5) confColor = "bg-amber-100 text-amber-700";
    else confColor = "bg-red-100 text-red-700";
  }

  const formattedDate = useMemo(() => formatISTDateTime(session.date), [session.date]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, height: 0, marginBottom: 0 }}
      transition={{ duration: 0.18 }}
      className="flex flex-col p-3 rounded-xl bg-white/80 hover:bg-white border border-slate-200/70 hover:border-cyan-300 transition-all group shadow-sm hover:shadow-md gap-2 cursor-pointer"
      onClick={() => onSelect(session)}
    >
      <div className="flex items-center justify-between w-full">
        <div className="flex items-center gap-2 overflow-hidden">
          <FileText size={14} className="text-blue-600 flex-shrink-0" />
          <span className="text-sm font-semibold text-slate-800 truncate">
            {session.title}
          </span>
        </div>
        {confidence !== undefined && (
          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${confColor} flex-shrink-0`}>
            {confidence.toFixed(2)}
          </span>
        )}
      </div>

      <p className="text-xs text-slate-500 line-clamp-2 w-full pr-4">
        {session.content || "Empty session..."}
      </p>

      <div className="flex items-center justify-between w-full mt-1">
        <span className="text-[10px] text-slate-400 font-medium">
          {formattedDate}
        </span>
        <div className="flex items-center gap-2">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDelete(session.id);
            }}
            className="text-slate-400 hover:text-red-500 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all p-1 rounded-full hover:bg-red-50 cursor-pointer"
            title="Delete Session"
            aria-label={`Delete ${session.title}`}
          >
            <Trash2 size={14} />
          </button>
          <ChevronRight size={14} className="text-slate-400 group-hover:text-blue-600 opacity-0 group-hover:opacity-100 transition-all transform group-hover:translate-x-0.5" />
        </div>
      </div>
    </motion.div>
  );
});

interface SidebarProps {
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

export function Sidebar({ mobileOpen = false, onMobileClose }: SidebarProps) {
  const { isLoaded, isSignedIn } = useAuth();
  const { history, historyError, loadSession, fetchHistory, deleteSessionFromHistory } = useAuditStore(
    useShallow((state) => ({
      history: state.history,
      historyError: state.historyError,
      loadSession: state.loadSession,
      fetchHistory: state.fetchHistory,
      deleteSessionFromHistory: state.deleteSessionFromHistory,
    }))
  );

  useEffect(() => {
    if (isLoaded && isSignedIn) {
      fetchHistory();
    }
  }, [fetchHistory, isLoaded, isSignedIn]);

  const handleSelectSession = (session: AuditSession) => {
    loadSession(session);
    onMobileClose?.();
  };

  const sidebarContent = (
    <div className="flex flex-col h-full p-4 overflow-y-auto">
      <div className="flex items-center justify-between mb-6 px-2">
        <div className="flex items-center gap-2">
          <Clock className="text-cyan-600 drop-shadow-sm" size={20} />
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-800">Audit Session Log</h2>
        </div>
        {onMobileClose && (
          <button
            onClick={onMobileClose}
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Close session log"
          >
            <X size={18} />
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        {historyError && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 space-y-2">
            <p className="font-medium">{historyError}</p>
            <button
              type="button"
              onClick={() => fetchHistory()}
              className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 font-semibold text-amber-900 hover:bg-amber-100 transition-colors cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}
        {isLoaded && !isSignedIn && history.length === 0 ? (
          <div className="text-sm text-slate-500 px-2 italic">Sign in to sync your saved audit sessions.</div>
        ) : history.length === 0 ? (
          <div className="text-sm text-slate-500 px-2 italic">No audit history found.</div>
        ) : (
          <AnimatePresence>
            {history.map((session, index) => (
              <SessionRow
                key={session.id || index}
                session={session}
                onSelect={handleSelectSession}
                onDelete={deleteSessionFromHistory}
              />
            ))}
          </AnimatePresence>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:flex w-80 h-[calc(100vh-4rem)] border-r border-slate-200/70 bg-white/70 backdrop-blur-xl flex-col shadow-[4px_0_24px_rgba(0,0,0,0.02)] flex-shrink-0">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={onMobileClose}
              className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs"
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 280 }}
              className="relative z-10 w-80 max-w-[85vw] h-full bg-white/95 backdrop-blur-xl border-r border-slate-200 shadow-2xl"
            >
              {sidebarContent}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
