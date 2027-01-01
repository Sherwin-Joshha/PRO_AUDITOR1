export type ActionItemPriority = 'High' | 'Medium' | 'Low';

export interface SpeakerSegment {
  speaker: string;
  language?: string;
  text: string;
  timestamp?: string;
}

export interface TranscriptTurn {
  turnIndex: number;
  speakerId: string;
  speakerLabel: string;
  languages: string[];
  languageTag: string;
  text: string;
  startSec?: number;
  endSec?: number;
}

export type RefinementOperation =
  | 'overwrote'
  | 'added'
  | 'removed'
  | 'moved_to_main'
  | 'moved_to_possible'
  | 'updated_summary';

export interface RefinementAction {
  id?: string;
  operation: RefinementOperation;
  reason: string;
}

export type ItemDiffStatus = 'added' | 'updated' | 'removed' | 'unchanged';

export type DiffSection = 'action' | 'possible' | 'blocker';

export interface AuditDiffItem {
  id: string;
  text: string;
  section: DiffSection;
  status: ItemDiffStatus;
  previousText?: string;
  operation?: RefinementOperation;
  reason?: string;
}

export interface AuditRefinementDiff {
  summaryChanged: boolean;
  previousSummary?: string;
  counts: {
    updated: number;
    added: number;
    removed: number;
    unchanged: number;
  };
  itemStatusByKey: Record<string, AuditDiffItem>;
  removedItems: AuditDiffItem[];
  actions: RefinementAction[];
}

export interface ActionItemMeta {
  id?: string;
  text: string;
  owner?: string;
  priority?: ActionItemPriority;
  dueHint?: string;
  conflictNote?: string;
  conditionHint?: string;
  refinedNote?: string;
  source_line?: string | null;
  grounding_status?: 'verified' | 'unverified' | null;
  grounding_note?: string | null;
  quote_snippet?: string | null;
  condition_tag?: string | null;
  conflict_note?: string | null;
}

export type VisualizationMode = 'flowchart' | 'hierarchy' | 'flow' | 'matrix';
export type VisualizationPreference = 'auto' | VisualizationMode;

export interface VisualizationNode {
  id: string;
  label: string;
  category?: 'summary' | 'action' | 'decision' | 'topic' | 'stage' | 'outcome';
  priority?: ActionItemPriority;
  owner?: string;
  weight?: number;
}

export interface VisualizationLink {
  source: string;
  target: string;
  label?: string;
  value?: number;
}

export interface VisualizationMatrixRow {
  rowLabel: string;
  cells: Array<{
    column: string;
    value: string;
    score?: number;
  }>;
}

export interface VisualizationMetric {
  label: string;
  value: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
}

export interface VisualizationSpec {
  selectedMode: VisualizationMode;
  requestedMode: VisualizationPreference;
  rationale: string;
  mermaidCode: string;
  nodes: VisualizationNode[];
  links: VisualizationLink[];
  matrix: {
    columns: string[];
    rows: VisualizationMatrixRow[];
  };
  metrics: VisualizationMetric[];
  modelUsed?: string;
  selectionReason?: string;
  isStale?: boolean;
}

export interface AdditiveAuditFields {
  rawTranscript?: string | null;
  detectedLanguages?: string[] | null;
  speakerSegments?: SpeakerSegment[] | null;
  turns?: TranscriptTurn[] | null;
  speakerCount?: number | null;
  crossReferenceTurns?: TranscriptTurn[] | null;
  flowchartMermaid?: string | null;
  actionItemMeta?: ActionItemMeta[] | null;
  visualizationSpec?: VisualizationSpec | null;
}

/** Safely parses a JSON string into T, returning fallback on null or parse failure. */
export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
