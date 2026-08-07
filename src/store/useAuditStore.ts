import { create } from 'zustand';

export interface AuditResult {
  summary_english: string;
  action_items_english: string[];
  summary_translated: string;
  action_items_translated: string[];
  possible_action_items_english: string[];
  possible_action_items_translated: string[];
  sentiment: string;
  confidence_score: number;
  promoted_action_items_english?: string[];
  promoted_action_items_translated?: string[];
}

export interface AuditSession {
  id: string;
  title: string;
  date: string;
  content: string;
  result?: AuditResult | null;
}

interface AuditStore {
  history: AuditSession[];
  activeAuditText: string;
  activeResult: AuditResult | null;
  provider: string;
  targetLanguage: string;
  setActiveAuditText: (text: string) => void;
  setActiveResult: (result: AuditResult | null) => void;
  setProvider: (provider: string) => void;
  setTargetLanguage: (lang: string) => void;
  addSessionToHistory: (session: AuditSession) => void;
  loadSession: (session: AuditSession) => void;
  promotePossibleActionItem: (itemIndex: number) => void;
  demoteActionItem: (itemIndex: number) => void;
  setHistory: (sessions: AuditSession[]) => void;
  deleteSessionFromHistory: (sessionId: string) => Promise<void>;
  fetchHistory: () => Promise<void>;
}

export const useAuditStore = create<AuditStore>((set) => ({
  history: [],
  activeAuditText: '',
  activeResult: null,
  provider: 'gemini',
  targetLanguage: 'English',
  setActiveAuditText: (text) => set({ activeAuditText: text }),
  setActiveResult: (result) => set({ activeResult: result }),
  setProvider: (provider) => set({ provider }),
  setTargetLanguage: (lang) => set({ targetLanguage: lang }),
  addSessionToHistory: (session) =>
    set((state) => {
      // If session with same ID exists, replace it. Otherwise, prepend.
      const exists = state.history.some(s => s.id === session.id);
      if (exists) {
        return { history: state.history.map(s => s.id === session.id ? session : s) };
      }
      return { history: [session, ...state.history] };
    }),
  setHistory: (sessions) => set({ history: sessions }),
  deleteSessionFromHistory: async (sessionId) => {
    try {
      const res = await fetch(`/api/history?id=${sessionId}`, { method: 'DELETE' });
      if (res.ok) {
        set((state) => ({ history: state.history.filter((s) => s.id !== sessionId) }));
      }
    } catch (error) {
      console.error('Failed to delete session', error);
    }
  },
  fetchHistory: async () => {
    try {
      const res = await fetch('/api/history');
      if (res.ok) {
        const data = await res.json();
        if (data.sessions) {
          set({ history: data.sessions });
        }
      }
    } catch (error) {
      console.error('Failed to fetch history', error);
    }
  },
  loadSession: (session) => set({ 
    activeAuditText: session.content, 
    activeResult: session.result || null 
  }),
  promotePossibleActionItem: (itemIndex) => set((state) => {
    if (!state.activeResult || !state.activeResult.possible_action_items_english) return state;
    
    const possibleItemsEn = [...state.activeResult.possible_action_items_english];
    const possibleItemsTr = [...(state.activeResult.possible_action_items_translated || possibleItemsEn)];
    
    const promotedItemEn = possibleItemsEn.splice(itemIndex, 1)[0];
    const promotedItemTr = possibleItemsTr.splice(itemIndex, 1)[0];
    
    if (!promotedItemEn) return state;

    return {
      activeResult: {
        ...state.activeResult,
        promoted_action_items_english: [...(state.activeResult.promoted_action_items_english || []), promotedItemEn],
        promoted_action_items_translated: [...(state.activeResult.promoted_action_items_translated || []), promotedItemTr || promotedItemEn],
        possible_action_items_english: possibleItemsEn,
        possible_action_items_translated: possibleItemsTr
      }
    };
  }),
  demoteActionItem: (itemIndex) => set((state) => {
    if (!state.activeResult || !state.activeResult.promoted_action_items_english) return state;
    
    const promotedItemsEn = [...state.activeResult.promoted_action_items_english];
    const promotedItemsTr = [...(state.activeResult.promoted_action_items_translated || promotedItemsEn)];
    
    const demotedItemEn = promotedItemsEn.splice(itemIndex, 1)[0];
    const demotedItemTr = promotedItemsTr.splice(itemIndex, 1)[0];
    
    if (!demotedItemEn) return state;

    return {
      activeResult: {
        ...state.activeResult,
        possible_action_items_english: [...(state.activeResult.possible_action_items_english || []), demotedItemEn],
        possible_action_items_translated: [...(state.activeResult.possible_action_items_translated || []), demotedItemTr || demotedItemEn],
        promoted_action_items_english: promotedItemsEn,
        promoted_action_items_translated: promotedItemsTr
      }
    };
  })
}));
