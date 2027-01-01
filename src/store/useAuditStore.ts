import { create } from 'zustand';
import { DEFAULT_PROVIDER, normalizeProvider, type ProviderId } from '@/lib/models';
import { resolveActionItemMeta } from '@/lib/actionMeta';
import { buildDeterministicVisualizationSpec } from '@/lib/visualization';
import {
  buildSnapshotFromAuditFields,
  computeRefinementDiff,
  type AuditSnapshotPayload,
} from '@/lib/refinementDiff';
import type {
  ActionItemMeta,
  ActionItemPriority,
  AuditRefinementDiff,
  RefinementAction,
  SpeakerSegment,
  TranscriptTurn,
  VisualizationPreference,
  VisualizationSpec,
} from '@/types/audit';

export type {
  ActionItemMeta,
  ActionItemPriority,
  AuditRefinementDiff,
  RefinementAction,
  SpeakerSegment,
  TranscriptTurn,
  VisualizationPreference,
  VisualizationSpec,
};

const MAX_HISTORY_RECORDS = 25;

function sanitizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

function appendUniqueString(list: string[], value: string): string[] {
  const cleaned = value.trim();
  if (!cleaned) return list;
  const key = cleaned.toLowerCase();
  if (list.some((item) => item.trim().toLowerCase() === key)) {
    return list;
  }
  return [...list, cleaned];
}

export function sanitizeAuditResult(raw: AuditResult): AuditResult {
  const actionEn = sanitizeStringArray(raw.action_items_english);
  const actionTrRaw = sanitizeStringArray(raw.action_items_translated);
  const possibleEn = sanitizeStringArray(raw.possible_action_items_english);
  const possibleTrRaw = sanitizeStringArray(raw.possible_action_items_translated);
  const blockersEn = sanitizeStringArray(raw.open_questions_and_blockers_english);
  const blockersTrRaw = sanitizeStringArray(raw.open_questions_and_blockers_translated);
  const promotedEn = sanitizeStringArray(raw.promoted_action_items_english);
  const promotedTrRaw = sanitizeStringArray(raw.promoted_action_items_translated);

  const numericConfidence = Number(raw.confidence_score);
  const safeConfidence = Number.isFinite(numericConfidence)
    ? Math.max(0, Math.min(1, numericConfidence))
    : 0.8;

  const resolvedActionsTr = actionTrRaw.length > 0 ? actionTrRaw : actionEn;
  const resolvedPossibleTr = possibleTrRaw.length > 0 ? possibleTrRaw : possibleEn;
  const resolvedBlockersTr = blockersTrRaw.length > 0 ? blockersTrRaw : blockersEn;
  const rawActionItemMeta = Array.isArray(raw.actionItemMeta) ? raw.actionItemMeta : null;
  const snapshotIds = buildSnapshotFromAuditFields({
    summary:
      typeof raw.summary_translated === 'string' && raw.summary_translated.trim()
        ? raw.summary_translated
        : typeof raw.summary_english === 'string'
        ? raw.summary_english
        : '',
    actionItems: resolvedActionsTr,
    possibleItems: resolvedPossibleTr,
    blockerItems: resolvedBlockersTr,
    actionIds: raw.item_ids?.action,
    possibleIds: raw.item_ids?.possible,
    blockerIds: raw.item_ids?.blocker,
    actionItemMeta: rawActionItemMeta,
  });

  const resolvedItemIds = {
    action: snapshotIds.actionItems.map((i) => i.id),
    possible: snapshotIds.possibleItems.map((i) => i.id),
    blocker: snapshotIds.blockerItems.map((i) => i.id),
  };

  return {
    ...raw,
    summary_english: typeof raw.summary_english === 'string' ? raw.summary_english : '',
    summary_translated:
      typeof raw.summary_translated === 'string' && raw.summary_translated.trim()
        ? raw.summary_translated
        : typeof raw.summary_english === 'string'
        ? raw.summary_english
        : '',
    action_items_english: actionEn,
    action_items_translated: resolvedActionsTr,
    possible_action_items_english: possibleEn,
    possible_action_items_translated: resolvedPossibleTr,
    open_questions_and_blockers_english: blockersEn,
    open_questions_and_blockers_translated: resolvedBlockersTr,
    promoted_action_items_english: promotedEn,
    promoted_action_items_translated: promotedTrRaw.length > 0 ? promotedTrRaw : promotedEn,
    sentiment: typeof raw.sentiment === 'string' && raw.sentiment ? raw.sentiment : 'neutral',
    confidence_score: safeConfidence,
    detectedLanguages: Array.isArray(raw.detectedLanguages)
      ? raw.detectedLanguages.filter((l): l is string => typeof l === 'string')
      : null,
    speakerSegments: Array.isArray(raw.speakerSegments) ? raw.speakerSegments : null,
    turns: Array.isArray(raw.turns) ? raw.turns : null,
    speakerCount:
      typeof raw.speakerCount === 'number'
        ? raw.speakerCount
        : Array.isArray(raw.turns) && raw.turns.length > 0
        ? new Set(raw.turns.map((t) => t.speakerId)).size
        : Array.isArray(raw.speakerSegments) && raw.speakerSegments.length > 0
        ? new Set(raw.speakerSegments.map((s) => s.speaker)).size
        : null,
    crossReferenceTurns: Array.isArray(raw.crossReferenceTurns)
      ? raw.crossReferenceTurns
      : Array.isArray(raw.turns)
      ? raw.turns
      : null,
    actionItemMeta: rawActionItemMeta,
    providerUsed: typeof raw.providerUsed === 'string' ? raw.providerUsed : null,
    modelUsed: typeof raw.modelUsed === 'string' ? raw.modelUsed : null,
    wasAutoRouted: Boolean(raw.wasAutoRouted),
    originalModelRequested:
      typeof raw.originalModelRequested === 'string' ? raw.originalModelRequested : null,
    autoRouteReason: typeof raw.autoRouteReason === 'string' ? raw.autoRouteReason : null,
    item_ids: resolvedItemIds,
    refinement_actions: Array.isArray(raw.refinement_actions) ? raw.refinement_actions : null,
  };
}

export interface AuditResult {
  recordId?: string;
  providerUsed?: string | null;
  modelUsed?: string | null;
  wasAutoRouted?: boolean;
  originalModelRequested?: string | null;
  autoRouteReason?: string | null;
  summary_english: string;
  action_items_english: string[];
  summary_translated: string;
  action_items_translated: string[];
  possible_action_items_english: string[];
  possible_action_items_translated: string[];
  open_questions_and_blockers_english?: string[];
  open_questions_and_blockers_translated?: string[];
  sentiment: string;
  confidence_score: number;
  promoted_action_items_english?: string[];
  promoted_action_items_translated?: string[];
  rawTranscript?: string | null;
  detectedLanguages?: string[] | null;
  isMixedLanguage?: boolean;
  speakerSegments?: SpeakerSegment[] | null;
  turns?: TranscriptTurn[] | null;
  speakerCount?: number | null;
  crossReferenceTurns?: TranscriptTurn[] | null;
  flowchartMermaid?: string | null;
  actionItemMeta?: ActionItemMeta[] | null;
  visualizationSpec?: VisualizationSpec | null;
  item_ids?: {
    action: string[];
    possible: string[];
    blocker: string[];
  } | null;
  refinement_actions?: RefinementAction[] | null;
}

export interface AuditSession {
  id: string;
  title: string;
  date: string;
  content: string;
  providerUsed?: string | null;
  modelUsed?: string | null;
  wasAutoRouted?: boolean;
  originalModelRequested?: string | null;
  autoRouteReason?: string | null;
  result?: AuditResult | null;
  rawTranscript?: string | null;
  detectedLanguages?: string[] | null;
  isMixedLanguage?: boolean;
  speakerSegments?: SpeakerSegment[] | null;
  turns?: TranscriptTurn[] | null;
  speakerCount?: number | null;
  crossReferenceTurns?: TranscriptTurn[] | null;
  flowchartMermaid?: string | null;
  actionItemMeta?: ActionItemMeta[] | null;
  visualizationSpec?: VisualizationSpec | null;
}

interface AuditStore {
  history: AuditSession[];
  activeSessionId: string | null;
  activeAuditText: string;
  activeResult: AuditResult | null;
  provider: ProviderId;
  targetLanguage: string;
  visualizationPreference: VisualizationPreference;
  rawTranscript: string | null;
  detectedLanguages: string[] | null;
  isMixedLanguage: boolean;
  speakerSegments: SpeakerSegment[] | null;
  turns: TranscriptTurn[] | null;
  speakerCount: number | null;
  crossReferenceTurns: TranscriptTurn[] | null;
  flowchartMermaid: string | null;
  actionItemMeta: ActionItemMeta[] | null;
  visualizationSpec: VisualizationSpec | null;
  highlightedContextQuery: string | null;
  priorSnapshot: AuditSnapshotPayload | null;
  refinementDiff: AuditRefinementDiff | null;
  historyError: string | null;
  setActiveAuditText: (text: string) => void;
  setActiveResult: (result: AuditResult | null, sessionId?: string | null) => void;
  capturePriorSnapshot: () => void;
  applyRefinementResult: (result: AuditResult, sessionId?: string | null) => void;
  clearRefinementDiff: () => void;
  setProvider: (provider: string) => void;
  setTargetLanguage: (lang: string) => void;
  setVisualizationPreference: (pref: VisualizationPreference) => void;
  setRawTranscript: (rawTranscript: string | null) => void;
  setDetectedLanguages: (detectedLanguages: string[] | null) => void;
  setLanguageDetection: (payload: {
    rawTranscript?: string | null;
    detectedLanguages?: string[] | null;
    isMixedLanguage?: boolean;
  }) => void;
  setSpeakerSegments: (speakerSegments: SpeakerSegment[] | null) => void;
  setTurnsData: (payload: {
    turns: TranscriptTurn[] | null;
    speakerCount?: number | null;
    crossReferenceTurns?: TranscriptTurn[] | null;
  }) => void;
  setFlowchartMermaid: (flowchartMermaid: string | null) => void;
  setActionItemMeta: (actionItemMeta: ActionItemMeta[] | null) => void;
  setVisualizationSpec: (visualizationSpec: VisualizationSpec | null) => void;
  applyGeneratedVisualization: (visualizationSpec: VisualizationSpec) => void;
  setHighlightedContextQuery: (query: string | null) => void;
  addSessionToHistory: (session: AuditSession) => void;
  loadSession: (session: AuditSession) => void;
  promotePossibleActionItem: (itemIndex: number) => void;
  demoteActionItem: (itemIndex: number) => void;
  demoteMainActionItem: (itemIndex: number) => void;
  updateConfirmedActionItem: (itemIndex: number, updatedText: string) => void;
  moveConfirmedActionItem: (fromIndex: number, toIndex: number) => void;
  setHistory: (sessions: AuditSession[]) => void;
  deleteSessionFromHistory: (sessionId: string) => Promise<void>;
  fetchHistory: () => Promise<void>;
}

function recomputeResultVisualization(
  result: AuditResult,
  requestedMode: VisualizationPreference,
  speakerSegments: SpeakerSegment[] | null,
  rawText: string,
  markStaleIfGenerated = true
): AuditResult {
  const summary = result.summary_translated || result.summary_english;
  const allActionsTr = [
    ...(result.action_items_translated || []),
    ...(result.promoted_action_items_translated || []),
  ];
  const remainingPossibleTr = result.possible_action_items_translated || [];
  const nextMeta = resolveActionItemMeta(allActionsTr, result.actionItemMeta, speakerSegments);

  if (markStaleIfGenerated) {
    const existingViz = result.visualizationSpec
      ? { ...result.visualizationSpec, isStale: true }
      : null;
    return {
      ...result,
      actionItemMeta: nextMeta,
      flowchartMermaid: existingViz ? existingViz.mermaidCode : null,
      visualizationSpec: existingViz,
    };
  }

  const nextViz = buildDeterministicVisualizationSpec({
    summary,
    actionItems: allActionsTr,
    possibleActionItems: remainingPossibleTr,
    sentiment: result.sentiment,
    confidenceScore: result.confidence_score,
    actionItemMeta: nextMeta,
    speakerSegments,
    requestedMode,
    rawText,
  });

  const mergedViz: VisualizationSpec = {
    ...nextViz,
    ...(result.visualizationSpec?.modelUsed ? { modelUsed: result.visualizationSpec.modelUsed } : {}),
    ...(result.visualizationSpec?.selectionReason ? { selectionReason: result.visualizationSpec.selectionReason } : {}),
    isStale: result.visualizationSpec?.isStale ?? false,
  };

  return {
    ...result,
    actionItemMeta: nextMeta,
    flowchartMermaid: mergedViz.mermaidCode,
    visualizationSpec: mergedViz,
  };
}

function syncHistoryRecordToServer(sessionId: string | null, result: AuditResult) {
  const targetId = result.recordId || sessionId;
  if (!targetId || !/^\d+$/.test(targetId)) return;

  const allActionsEn = [
    ...(result.action_items_english || []),
    ...(result.promoted_action_items_english || []),
  ];
  const allActionsTr = [
    ...(result.action_items_translated || []),
    ...(result.promoted_action_items_translated || []),
  ];

  fetch('/api/history', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: targetId,
      actionItems: allActionsEn,
      actionItemsTranslated: allActionsTr,
      possibleActionItems: result.possible_action_items_english || [],
      possibleActionItemsTranslated: result.possible_action_items_translated || [],
      actionItemMeta: result.actionItemMeta ?? null,
      flowchartMermaid: result.flowchartMermaid ?? null,
      visualizationSpec: result.visualizationSpec ?? null,
    }),
  }).catch((err) => {
    console.warn('Background history visualization sync failed:', err);
  });
}

function syncUpdatedResultInHistory(
  history: AuditSession[],
  activeSessionId: string | null,
  updatedResult: AuditResult
): AuditSession[] {
  const matchId = activeSessionId || updatedResult.recordId;
  if (!matchId) return history;
  return history.map((session) =>
    session.id === matchId || (updatedResult.recordId && session.id === updatedResult.recordId)
      ? {
          ...session,
          result: updatedResult,
          providerUsed: updatedResult.providerUsed ?? session.providerUsed,
          modelUsed: updatedResult.modelUsed ?? session.modelUsed,
          wasAutoRouted: updatedResult.wasAutoRouted ?? session.wasAutoRouted,
          originalModelRequested:
            updatedResult.originalModelRequested ?? session.originalModelRequested,
          autoRouteReason: updatedResult.autoRouteReason ?? session.autoRouteReason,
          actionItemMeta: updatedResult.actionItemMeta ?? session.actionItemMeta,
          flowchartMermaid: updatedResult.flowchartMermaid ?? session.flowchartMermaid,
          visualizationSpec: updatedResult.visualizationSpec ?? session.visualizationSpec,
        }
      : session
  );
}

export const useAuditStore = create<AuditStore>((set) => ({
  history: [],
  activeSessionId: null,
  activeAuditText: '',
  activeResult: null,
  provider: DEFAULT_PROVIDER,
  targetLanguage: 'English',
  visualizationPreference: 'auto',
  rawTranscript: null,
  detectedLanguages: null,
  isMixedLanguage: false,
  speakerSegments: null,
  turns: null,
  speakerCount: null,
  crossReferenceTurns: null,
  flowchartMermaid: null,
  actionItemMeta: null,
  visualizationSpec: null,
  highlightedContextQuery: null,
  priorSnapshot: null,
  refinementDiff: null,
  historyError: null,
  setActiveAuditText: (text) => set({ activeAuditText: text }),
  setActiveResult: (result, sessionId) =>
    set((state) => {
      const sanitizedResult = result ? sanitizeAuditResult(result) : null;
      const existingViz = sanitizedResult?.visualizationSpec ?? null;

      return {
        activeSessionId:
          sessionId !== undefined ? sessionId : sanitizedResult?.recordId ?? (sanitizedResult ? state.activeSessionId : null),
        activeResult: sanitizedResult ? { ...sanitizedResult, visualizationSpec: existingViz } : null,
        rawTranscript: sanitizedResult?.rawTranscript ?? null,
        detectedLanguages: sanitizedResult?.detectedLanguages ?? null,
        isMixedLanguage:
          sanitizedResult?.isMixedLanguage ??
          Boolean(sanitizedResult?.detectedLanguages && sanitizedResult.detectedLanguages.length > 1),
        speakerSegments: sanitizedResult?.speakerSegments ?? null,
        turns: sanitizedResult?.turns ?? state.turns ?? null,
        speakerCount: sanitizedResult?.speakerCount ?? state.speakerCount ?? null,
        crossReferenceTurns:
          sanitizedResult?.crossReferenceTurns ??
          sanitizedResult?.turns ??
          state.crossReferenceTurns ??
          null,
        flowchartMermaid: sanitizedResult?.flowchartMermaid ?? existingViz?.mermaidCode ?? null,
        actionItemMeta: sanitizedResult?.actionItemMeta ?? null,
        visualizationSpec: existingViz,
        highlightedContextQuery: null,
        priorSnapshot: null,
        refinementDiff: null,
      };
    }),
  capturePriorSnapshot: () =>
    set((state) => {
      if (!state.activeResult) return { priorSnapshot: null };
      const r = sanitizeAuditResult(state.activeResult);
      const combinedActions = [
        ...(r.action_items_translated || []),
        ...(r.promoted_action_items_translated || []),
      ];
      const baseActionIds = r.item_ids?.action || [];
      const promotedIds = (r.promoted_action_items_translated || []).map(
        (_, idx) => `prm-${idx + 1}`
      );
      const snapshot = buildSnapshotFromAuditFields({
        summary: r.summary_translated || r.summary_english,
        actionItems: combinedActions,
        possibleItems: r.possible_action_items_translated || [],
        blockerItems: r.open_questions_and_blockers_translated || [],
        actionIds: [...baseActionIds, ...promotedIds],
        possibleIds: r.item_ids?.possible,
        blockerIds: r.item_ids?.blocker,
        actionItemMeta: r.actionItemMeta,
      });
      return { priorSnapshot: snapshot };
    }),
  applyRefinementResult: (result, sessionId) =>
    set((state) => {
      const sanitizedResult = sanitizeAuditResult(result);
      const existingViz = sanitizedResult.visualizationSpec ?? null;
      const nextSnapshot = buildSnapshotFromAuditFields({
        summary: sanitizedResult.summary_translated || sanitizedResult.summary_english,
        actionItems: [
          ...(sanitizedResult.action_items_translated || []),
          ...(sanitizedResult.promoted_action_items_translated || []),
        ],
        possibleItems: sanitizedResult.possible_action_items_translated || [],
        blockerItems: sanitizedResult.open_questions_and_blockers_translated || [],
        actionIds: sanitizedResult.item_ids?.action,
        possibleIds: sanitizedResult.item_ids?.possible,
        blockerIds: sanitizedResult.item_ids?.blocker,
        actionItemMeta: sanitizedResult.actionItemMeta,
      });

      const computedDiff = state.priorSnapshot
        ? computeRefinementDiff(
            state.priorSnapshot,
            nextSnapshot,
            sanitizedResult.refinement_actions || []
          )
        : null;

      return {
        activeSessionId:
          sessionId !== undefined ? sessionId : sanitizedResult.recordId ?? state.activeSessionId,
        activeResult: { ...sanitizedResult, visualizationSpec: existingViz },
        rawTranscript: sanitizedResult.rawTranscript ?? null,
        detectedLanguages: sanitizedResult.detectedLanguages ?? null,
        isMixedLanguage:
          sanitizedResult.isMixedLanguage ??
          Boolean(sanitizedResult.detectedLanguages && sanitizedResult.detectedLanguages.length > 1),
        speakerSegments: sanitizedResult.speakerSegments ?? null,
        turns: sanitizedResult.turns ?? state.turns ?? null,
        speakerCount: sanitizedResult.speakerCount ?? state.speakerCount ?? null,
        crossReferenceTurns:
          sanitizedResult.crossReferenceTurns ??
          sanitizedResult.turns ??
          state.crossReferenceTurns ??
          null,
        flowchartMermaid: sanitizedResult.flowchartMermaid ?? existingViz?.mermaidCode ?? null,
        actionItemMeta: sanitizedResult.actionItemMeta ?? null,
        visualizationSpec: existingViz,
        highlightedContextQuery: null,
        priorSnapshot: null,
        refinementDiff: computedDiff,
      };
    }),
  clearRefinementDiff: () => set({ refinementDiff: null, priorSnapshot: null }),
  setProvider: (provider) => set({ provider: normalizeProvider(provider) }),
  setTargetLanguage: (lang) => set({ targetLanguage: lang }),
  setVisualizationPreference: (pref) =>
    set((state) => {
      if (!state.activeResult || !state.activeResult.visualizationSpec) {
        return { visualizationPreference: pref };
      }
      const updated = recomputeResultVisualization(
        state.activeResult,
        pref,
        state.speakerSegments,
        state.activeAuditText,
        false
      );
      syncHistoryRecordToServer(state.activeSessionId, updated);
      return {
        visualizationPreference: pref,
        activeResult: updated,
        flowchartMermaid: updated.flowchartMermaid ?? null,
        visualizationSpec: updated.visualizationSpec ?? null,
        history: syncUpdatedResultInHistory(state.history, state.activeSessionId, updated),
      };
    }),
  applyGeneratedVisualization: (visualizationSpec) =>
    set((state) => {
      if (!state.activeResult) {
        return {
          visualizationSpec,
          flowchartMermaid: visualizationSpec.mermaidCode,
          visualizationPreference: visualizationSpec.requestedMode,
        };
      }
      const cleanSpec: VisualizationSpec = {
        ...visualizationSpec,
        isStale: false,
      };
      const updatedResult: AuditResult = {
        ...state.activeResult,
        visualizationSpec: cleanSpec,
        flowchartMermaid: cleanSpec.mermaidCode,
      };
      return {
        visualizationPreference: cleanSpec.requestedMode,
        activeResult: updatedResult,
        visualizationSpec: cleanSpec,
        flowchartMermaid: cleanSpec.mermaidCode,
        history: syncUpdatedResultInHistory(state.history, state.activeSessionId, updatedResult),
      };
    }),
  setRawTranscript: (rawTranscript) => set({ rawTranscript }),
  setDetectedLanguages: (detectedLanguages) =>
    set({
      detectedLanguages,
      isMixedLanguage: Boolean(detectedLanguages && detectedLanguages.length > 1),
    }),
  setLanguageDetection: ({ rawTranscript, detectedLanguages, isMixedLanguage }) =>
    set((state) => ({
      rawTranscript: rawTranscript !== undefined ? rawTranscript : state.rawTranscript,
      detectedLanguages: detectedLanguages !== undefined ? detectedLanguages : state.detectedLanguages,
      isMixedLanguage:
        isMixedLanguage !== undefined
          ? isMixedLanguage
          : Boolean(
              (detectedLanguages !== undefined ? detectedLanguages : state.detectedLanguages)?.length &&
                (detectedLanguages !== undefined ? detectedLanguages : state.detectedLanguages)!.length > 1
            ),
    })),
  setSpeakerSegments: (speakerSegments) => set({ speakerSegments }),
  setTurnsData: ({ turns, speakerCount, crossReferenceTurns }) =>
    set({
      turns,
      speakerCount:
        speakerCount !== undefined
          ? speakerCount
          : turns && turns.length > 0
          ? new Set(turns.map((t) => t.speakerId)).size
          : null,
      crossReferenceTurns:
        crossReferenceTurns !== undefined ? crossReferenceTurns : turns,
    }),
  setFlowchartMermaid: (flowchartMermaid) => set({ flowchartMermaid }),
  setActionItemMeta: (actionItemMeta) => set({ actionItemMeta }),
  setVisualizationSpec: (visualizationSpec) => set({ visualizationSpec }),
  setHighlightedContextQuery: (highlightedContextQuery) => set({ highlightedContextQuery }),
  addSessionToHistory: (session) =>
    set((state) => {
      const exists = state.history.some((s) => s.id === session.id);
      if (exists) {
        return {
          activeSessionId: session.id,
          history: state.history.map((s) => (s.id === session.id ? session : s)),
        };
      }
      return {
        activeSessionId: session.id,
        history: [session, ...state.history].slice(0, MAX_HISTORY_RECORDS),
      };
    }),
  setHistory: (sessions) => set({ history: sessions.slice(0, MAX_HISTORY_RECORDS) }),
  deleteSessionFromHistory: async (sessionId) => {
    try {
      const res = await fetch(`/api/history?id=${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
      if (res.ok) {
        set((state) => ({
          history: state.history.filter((s) => s.id !== sessionId),
          activeSessionId: state.activeSessionId === sessionId ? null : state.activeSessionId,
        }));
      }
    } catch (error) {
      console.error('Failed to delete session', error);
    }
  },
  fetchHistory: async () => {
    try {
      set({ historyError: null });
      const res = await fetch('/api/history');
      if (res.ok) {
        const rawText = await res.text();
        let data: { sessions?: AuditSession[] } | null = null;
        try {
          data = JSON.parse(rawText) as { sessions?: AuditSession[] };
        } catch {
          console.warn('History endpoint returned non-JSON payload');
          set({ historyError: 'Invalid response from history server.' });
          return;
        }
        if (Array.isArray(data?.sessions)) {
          set({ history: data.sessions.slice(0, MAX_HISTORY_RECORDS), historyError: null });
        }
      } else {
        set({ historyError: `History unavailable (HTTP ${res.status}).` });
      }
    } catch (error) {
      console.error('Failed to fetch history', error);
      set({ historyError: 'Network error loading audit history.' });
    }
  },
  loadSession: (session) =>
    set(() => {
      const detected = Array.isArray(session.detectedLanguages)
        ? session.detectedLanguages
        : Array.isArray(session.result?.detectedLanguages)
        ? session.result.detectedLanguages
        : null;
      const speakers = Array.isArray(session.speakerSegments)
        ? session.speakerSegments
        : Array.isArray(session.result?.speakerSegments)
        ? session.result.speakerSegments
        : null;
      const loadedResult = session.result ? sanitizeAuditResult(session.result) : null;
      const resolvedViz =
        session.visualizationSpec ??
        loadedResult?.visualizationSpec ??
        null;

      return {
        activeSessionId: session.id,
        activeAuditText: session.content || '',
        activeResult: loadedResult ? { ...loadedResult, visualizationSpec: resolvedViz } : null,
        rawTranscript: session.rawTranscript ?? loadedResult?.rawTranscript ?? null,
        detectedLanguages: detected,
        isMixedLanguage:
          session.isMixedLanguage ??
          loadedResult?.isMixedLanguage ??
          Boolean(detected && detected.length > 1),
        speakerSegments: speakers,
        turns:
          Array.isArray(session.turns)
            ? session.turns
            : Array.isArray(loadedResult?.turns)
            ? loadedResult.turns
            : null,
        speakerCount:
          typeof session.speakerCount === 'number'
            ? session.speakerCount
            : loadedResult?.speakerCount ?? null,
        crossReferenceTurns:
          Array.isArray(session.crossReferenceTurns)
            ? session.crossReferenceTurns
            : Array.isArray(loadedResult?.crossReferenceTurns)
            ? loadedResult.crossReferenceTurns
            : Array.isArray(session.turns)
            ? session.turns
            : null,
        flowchartMermaid:
          session.flowchartMermaid ?? loadedResult?.flowchartMermaid ?? resolvedViz?.mermaidCode ?? null,
        actionItemMeta: session.actionItemMeta ?? loadedResult?.actionItemMeta ?? null,
        visualizationSpec: resolvedViz,
        highlightedContextQuery: null,
        priorSnapshot: null,
        refinementDiff: null,
      };
    }),
  promotePossibleActionItem: (itemIndex) =>
    set((state) => {
      if (!state.activeResult || !Array.isArray(state.activeResult.possible_action_items_english)) {
        return state;
      }

      const possibleItemsEn = [...state.activeResult.possible_action_items_english];
      const possibleItemsTr = [
        ...(Array.isArray(state.activeResult.possible_action_items_translated)
          ? state.activeResult.possible_action_items_translated
          : possibleItemsEn),
      ];

      if (itemIndex < 0 || itemIndex >= possibleItemsEn.length) return state;

      const promotedItemEn = possibleItemsEn.splice(itemIndex, 1)[0];
      const promotedItemTr =
        (itemIndex < possibleItemsTr.length ? possibleItemsTr.splice(itemIndex, 1)[0] : promotedItemEn) ||
        promotedItemEn;

      if (!promotedItemEn && !promotedItemTr) return state;

      const existingMainEn = sanitizeStringArray(state.activeResult.action_items_english);
      const existingMainTr = sanitizeStringArray(state.activeResult.action_items_translated);
      const existingPromotedEn = sanitizeStringArray(state.activeResult.promoted_action_items_english);
      const existingPromotedTr = sanitizeStringArray(state.activeResult.promoted_action_items_translated);

      const nextPromotedEn = existingMainEn.some((x) => x.toLowerCase() === promotedItemEn.trim().toLowerCase())
        ? existingPromotedEn
        : appendUniqueString(existingPromotedEn, promotedItemEn);
      const nextPromotedTr = existingMainTr.some((x) => x.toLowerCase() === promotedItemTr.trim().toLowerCase())
        ? existingPromotedTr
        : appendUniqueString(existingPromotedTr, promotedItemTr);

      const nextResult = recomputeResultVisualization(
        {
          ...state.activeResult,
          promoted_action_items_english: nextPromotedEn,
          promoted_action_items_translated: nextPromotedTr,
          possible_action_items_english: possibleItemsEn,
          possible_action_items_translated: possibleItemsTr,
        },
        state.visualizationPreference,
        state.speakerSegments,
        state.activeAuditText
      );

      syncHistoryRecordToServer(state.activeSessionId, nextResult);

      return {
        activeResult: nextResult,
        actionItemMeta: nextResult.actionItemMeta ?? null,
        flowchartMermaid: nextResult.flowchartMermaid ?? null,
        visualizationSpec: nextResult.visualizationSpec ?? null,
        history: syncUpdatedResultInHistory(state.history, state.activeSessionId, nextResult),
      };
    }),
  demoteActionItem: (itemIndex) =>
    set((state) => {
      if (!state.activeResult || !Array.isArray(state.activeResult.promoted_action_items_english)) {
        return state;
      }

      const promotedItemsEn = [...state.activeResult.promoted_action_items_english];
      const promotedItemsTr = [
        ...(Array.isArray(state.activeResult.promoted_action_items_translated)
          ? state.activeResult.promoted_action_items_translated
          : promotedItemsEn),
      ];

      if (itemIndex < 0 || itemIndex >= promotedItemsEn.length) return state;

      const demotedItemEn = promotedItemsEn.splice(itemIndex, 1)[0];
      const demotedItemTr =
        (itemIndex < promotedItemsTr.length ? promotedItemsTr.splice(itemIndex, 1)[0] : demotedItemEn) ||
        demotedItemEn;

      if (!demotedItemEn && !demotedItemTr) return state;

      const nextResult = recomputeResultVisualization(
        {
          ...state.activeResult,
          possible_action_items_english: appendUniqueString(
            sanitizeStringArray(state.activeResult.possible_action_items_english),
            demotedItemEn || demotedItemTr
          ),
          possible_action_items_translated: appendUniqueString(
            sanitizeStringArray(state.activeResult.possible_action_items_translated),
            demotedItemTr || demotedItemEn
          ),
          promoted_action_items_english: promotedItemsEn,
          promoted_action_items_translated: promotedItemsTr,
        },
        state.visualizationPreference,
        state.speakerSegments,
        state.activeAuditText
      );

      syncHistoryRecordToServer(state.activeSessionId, nextResult);

      return {
        activeResult: nextResult,
        actionItemMeta: nextResult.actionItemMeta ?? null,
        flowchartMermaid: nextResult.flowchartMermaid ?? null,
        visualizationSpec: nextResult.visualizationSpec ?? null,
        history: syncUpdatedResultInHistory(state.history, state.activeSessionId, nextResult),
      };
    }),
  demoteMainActionItem: (itemIndex) =>
    set((state) => {
      if (!state.activeResult) return state;

      const mainItemsTr = [...(Array.isArray(state.activeResult.action_items_translated) ? state.activeResult.action_items_translated : [])];
      const mainItemsEn = [
        ...(Array.isArray(state.activeResult.action_items_english)
          ? state.activeResult.action_items_english
          : mainItemsTr),
      ];

      if (itemIndex < 0 || itemIndex >= mainItemsTr.length) return state;

      const demotedTr = mainItemsTr.splice(itemIndex, 1)[0];
      const demotedEn =
        itemIndex < mainItemsEn.length ? mainItemsEn.splice(itemIndex, 1)[0] : demotedTr;

      if (!demotedTr) return state;

      const remainingMeta = Array.isArray(state.activeResult.actionItemMeta)
        ? state.activeResult.actionItemMeta.filter(
            (meta, idx) =>
              idx !== itemIndex &&
              meta?.text?.trim().toLowerCase() !== demotedTr.trim().toLowerCase()
          )
        : undefined;

      const nextResult = recomputeResultVisualization(
        {
          ...state.activeResult,
          action_items_english: mainItemsEn,
          action_items_translated: mainItemsTr,
          actionItemMeta: remainingMeta,
          possible_action_items_english: appendUniqueString(
            sanitizeStringArray(state.activeResult.possible_action_items_english),
            demotedEn || demotedTr
          ),
          possible_action_items_translated: appendUniqueString(
            sanitizeStringArray(state.activeResult.possible_action_items_translated),
            demotedTr
          ),
        },
        state.visualizationPreference,
        state.speakerSegments,
        state.activeAuditText
      );

      syncHistoryRecordToServer(state.activeSessionId, nextResult);

      return {
        activeResult: nextResult,
        actionItemMeta: nextResult.actionItemMeta ?? null,
        flowchartMermaid: nextResult.flowchartMermaid ?? null,
        visualizationSpec: nextResult.visualizationSpec ?? null,
        history: syncUpdatedResultInHistory(state.history, state.activeSessionId, nextResult),
      };
    }),
  updateConfirmedActionItem: (itemIndex, updatedText) =>
    set((state) => {
      const trimmed = updatedText.trim();
      if (!state.activeResult || !trimmed) return state;

      const nextEn = [...(state.activeResult.action_items_english || [])];
      const nextTr = [...(state.activeResult.action_items_translated || nextEn)];
      if (itemIndex < 0 || itemIndex >= nextTr.length) return state;

      nextTr[itemIndex] = trimmed;
      if (itemIndex < nextEn.length) {
        nextEn[itemIndex] = trimmed;
      }

      const nextResult = recomputeResultVisualization(
        {
          ...state.activeResult,
          action_items_english: nextEn,
          action_items_translated: nextTr,
        },
        state.visualizationPreference,
        state.speakerSegments,
        state.activeAuditText
      );

      syncHistoryRecordToServer(state.activeSessionId, nextResult);

      return {
        activeResult: nextResult,
        actionItemMeta: nextResult.actionItemMeta ?? null,
        flowchartMermaid: nextResult.flowchartMermaid ?? null,
        visualizationSpec: nextResult.visualizationSpec ?? null,
        history: syncUpdatedResultInHistory(state.history, state.activeSessionId, nextResult),
      };
    }),
  moveConfirmedActionItem: (fromIndex, toIndex) =>
    set((state) => {
      if (!state.activeResult) return state;
      const nextEn = [...(state.activeResult.action_items_english || [])];
      const nextTr = [...(state.activeResult.action_items_translated || nextEn)];
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= nextTr.length ||
        toIndex >= nextTr.length ||
        fromIndex === toIndex
      ) {
        return state;
      }

      const [movedTr] = nextTr.splice(fromIndex, 1);
      nextTr.splice(toIndex, 0, movedTr);
      if (fromIndex < nextEn.length && toIndex < nextEn.length) {
        const [movedEn] = nextEn.splice(fromIndex, 1);
        nextEn.splice(toIndex, 0, movedEn);
      }

      const nextResult = recomputeResultVisualization(
        {
          ...state.activeResult,
          action_items_english: nextEn,
          action_items_translated: nextTr,
        },
        state.visualizationPreference,
        state.speakerSegments,
        state.activeAuditText
      );

      syncHistoryRecordToServer(state.activeSessionId, nextResult);

      return {
        activeResult: nextResult,
        actionItemMeta: nextResult.actionItemMeta ?? null,
        flowchartMermaid: nextResult.flowchartMermaid ?? null,
        visualizationSpec: nextResult.visualizationSpec ?? null,
        history: syncUpdatedResultInHistory(state.history, state.activeSessionId, nextResult),
      };
    }),
}));
