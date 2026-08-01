import { create } from 'zustand';

export interface AuditSession {
  id: string;
  title: string;
  date: string;
  content: string;
  result?: any;
}

interface AuditStore {
  history: AuditSession[];
  activeAuditText: string;
  activeResult: any | null;
  setActiveAuditText: (text: string) => void;
  setActiveResult: (result: any) => void;
  addSessionToHistory: (session: AuditSession) => void;
  loadSession: (session: AuditSession) => void;
}

export const useAuditStore = create<AuditStore>((set) => ({
  history: [],
  activeAuditText: '',
  activeResult: null,
  setActiveAuditText: (text) => set({ activeAuditText: text }),
  setActiveResult: (result) => set({ activeResult: result }),
  addSessionToHistory: (session) =>
    set((state) => {
      // If session with same ID exists, replace it. Otherwise, prepend.
      const exists = state.history.some(s => s.id === session.id);
      if (exists) {
        return { history: state.history.map(s => s.id === session.id ? session : s) };
      }
      return { history: [session, ...state.history] };
    }),
  loadSession: (session) => set({ 
    activeAuditText: session.content, 
    activeResult: session.result || null 
  }),
}));
