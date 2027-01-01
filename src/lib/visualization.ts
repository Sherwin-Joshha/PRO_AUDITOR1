import { z } from 'zod';
import { resolveActionItemMeta } from '@/lib/actionMeta';
import {
  buildFallbackMermaid,
  normalizeMermaidCode,
  sanitizeMermaidLabel,
} from '@/lib/mermaid';
import type {
  ActionItemMeta,
  SpeakerSegment,
  VisualizationLink,
  VisualizationMatrixRow,
  VisualizationMetric,
  VisualizationMode,
  VisualizationNode,
  VisualizationPreference,
  VisualizationSpec,
} from '@/types/audit';

export const visualizationModeSchema = z.enum(['flowchart', 'hierarchy', 'flow', 'matrix']);
export const visualizationPreferenceSchema = z.enum(['auto', 'flowchart', 'hierarchy', 'flow', 'matrix']);

export const visualizationPayloadSchema = z.object({
  selectedMode: visualizationModeSchema.optional(),
  rationale: z.string().optional(),
  mermaidCode: z.string().optional(),
  nodes: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        category: z.enum(['summary', 'action', 'decision', 'topic', 'stage', 'outcome']).optional(),
        priority: z.enum(['High', 'Medium', 'Low']).optional(),
        owner: z.string().optional(),
        weight: z.number().optional(),
      })
    )
    .optional(),
  links: z
    .array(
      z.object({
        source: z.string(),
        target: z.string(),
        label: z.string().optional(),
        value: z.number().optional(),
      })
    )
    .optional(),
  matrix: z
    .object({
      columns: z.array(z.string()),
      rows: z.array(
        z.object({
          rowLabel: z.string(),
          cells: z.array(
            z.object({
              column: z.string(),
              value: z.string(),
              score: z.number().optional(),
            })
          ),
        })
      ),
    })
    .optional(),
  metrics: z
    .array(
      z.object({
        label: z.string(),
        value: z.string(),
        tone: z.enum(['neutral', 'positive', 'warning', 'danger']).optional(),
      })
    )
    .optional(),
});

export interface VisualizationBuildInput {
  summary: string;
  actionItems: string[];
  possibleActionItems?: string[];
  sentiment?: string;
  confidenceScore?: number;
  actionItemMeta?: ActionItemMeta[] | null;
  speakerSegments?: SpeakerSegment[] | null;
  requestedMode?: VisualizationPreference;
  rawText?: string;
}

const STAGE_FLOW_KEYWORDS = /\b(stage|phase|step|triage|approve|migrate|deploy|pipeline|workflow|route|review board|scale)\b/i;

/** Selects the optimal visualization mode and rationale based on conversation structure. */
export function selectOptimalVisualizationMode(input: VisualizationBuildInput): {
  mode: VisualizationMode;
  rationale: string;
} {
  const requested = input.requestedMode ?? 'auto';
  if (requested !== 'auto') {
    const manualRationales: Record<VisualizationMode, string> = {
      flowchart: 'Step-by-step action and decision branching view selected.',
      hierarchy: 'Priority and category breakdown view selected for topic volume clarity.',
      flow: 'End-to-end stage progression view selected from intake to outcomes.',
      matrix: 'Cross-cutting matrix comparing speakers/owners, priorities, and deadlines.',
    };
    return { mode: requested, rationale: manualRationales[requested] };
  }

  const speakers = new Set(
    (input.speakerSegments || []).map((s) => s.speaker.trim()).filter(Boolean)
  );
  const meta =
    input.actionItemMeta && input.actionItemMeta.length > 0
      ? input.actionItemMeta
      : resolveActionItemMeta(input.actionItems, null, input.speakerSegments);
  const owners = new Set(meta.map((m) => m.owner).filter(Boolean));
  const decisionsCount = input.possibleActionItems?.length || 0;
  const actionsCount = input.actionItems.length;
  const combinedText = `${input.summary} ${input.rawText || ''}`;

  if (speakers.size >= 2 || (owners.size >= 2 && actionsCount >= 2)) {
    return {
      mode: 'matrix',
      rationale:
        'Cross-cutting speaker/owner responsibilities and priorities make a comparison matrix clearest.',
    };
  }

  if (decisionsCount >= 2 || (decisionsCount >= 1 && STAGE_FLOW_KEYWORDS.test(combinedText))) {
    return {
      mode: 'flow',
      rationale:
        'Multiple decision branches and staged handoffs fit a directional flow from triage to outcomes.',
    };
  }

  if (actionsCount >= 4 && decisionsCount === 0) {
    return {
      mode: 'hierarchy',
      rationale:
        'High action-item density without branching options is best viewed as a priority hierarchy breakdown.',
    };
  }

  return {
    mode: 'flowchart',
    rationale:
      'Sequential summary, confirmed actions, and decision checks map cleanly to a structured flowchart.',
  };
}

function buildFlowMermaid(
  summary: string,
  actionItems: string[],
  possibleActionItems: string[]
): string {
  const lines = [
    'flowchart LR',
    `  T["Intake: ${sanitizeMermaidLabel(summary, 42)}"]`,
    '  A["Action Commitments"]',
    '  T --> A',
  ];

  actionItems.slice(0, 4).forEach((item, idx) => {
    lines.push(`  O${idx + 1}["${sanitizeMermaidLabel(item, 40)}"]`);
    lines.push(`  A --> O${idx + 1}`);
  });

  if (possibleActionItems.length > 0) {
    lines.push('  G{"Decision Gate"}');
    lines.push('  T --> G');
    possibleActionItems.slice(0, 3).forEach((item, idx) => {
      lines.push(`  D${idx + 1}["${sanitizeMermaidLabel(item, 40)}"]`);
      lines.push(`  G -.-> D${idx + 1}`);
    });
  }

  return lines.join('\n');
}

/** Deterministically builds a complete VisualizationSpec from extracted audit data. */
export function buildDeterministicVisualizationSpec(
  input: VisualizationBuildInput
): VisualizationSpec {
  const possibleItems = input.possibleActionItems || [];
  const requestedMode = input.requestedMode ?? 'auto';
  const { mode, rationale } = selectOptimalVisualizationMode(input);
  const resolvedMeta = resolveActionItemMeta(
    input.actionItems,
    input.actionItemMeta,
    input.speakerSegments
  );

  const nodes: VisualizationNode[] = [
    {
      id: 'summary',
      label: sanitizeMermaidLabel(input.summary, 80),
      category: 'summary',
      weight: Math.max(2, input.actionItems.length + possibleItems.length),
    },
  ];
  const links: VisualizationLink[] = [];

  resolvedMeta.forEach((meta, idx) => {
    const id = `action_${idx + 1}`;
    const priorityWeight = meta.priority === 'High' ? 3 : meta.priority === 'Medium' ? 2 : 1;
    nodes.push({
      id,
      label: meta.text,
      category: 'action',
      priority: meta.priority || 'Medium',
      owner: meta.owner,
      weight: priorityWeight,
    });
    links.push({
      source: 'summary',
      target: id,
      label: meta.priority || 'Action',
      value: priorityWeight,
    });
  });

  possibleItems.forEach((item, idx) => {
    const id = `decision_${idx + 1}`;
    nodes.push({
      id,
      label: item,
      category: 'decision',
      priority: 'Medium',
      weight: 1,
    });
    links.push({
      source: 'summary',
      target: id,
      label: 'Decision',
      value: 1,
    });
  });

  const matrixColumns = ['Owner / Speaker', 'Priority', 'Deadline', 'Type'];
  const matrixRows: VisualizationMatrixRow[] = [
    ...resolvedMeta.map((meta) => ({
      rowLabel: meta.text,
      cells: [
        { column: 'Owner / Speaker', value: meta.owner || 'Unassigned', score: meta.owner ? 2 : 1 },
        {
          column: 'Priority',
          value: meta.priority || 'Medium',
          score: meta.priority === 'High' ? 3 : meta.priority === 'Low' ? 1 : 2,
        },
        { column: 'Deadline', value: meta.dueHint || 'Flexible', score: meta.dueHint ? 3 : 1 },
        { column: 'Type', value: 'Confirmed Action', score: 3 },
      ],
    })),
    ...possibleItems.map((item) => ({
      rowLabel: item,
      cells: [
        { column: 'Owner / Speaker', value: 'TBD', score: 1 },
        { column: 'Priority', value: 'Review', score: 2 },
        { column: 'Deadline', value: 'Pending Decision', score: 1 },
        { column: 'Type', value: 'Decision Scenario', score: 2 },
      ],
    })),
  ];

  const highPriorityCount = resolvedMeta.filter((m) => m.priority === 'High').length;
  const confidencePct =
    typeof input.confidenceScore === 'number'
      ? `${Math.round(input.confidenceScore * 100)}%`
      : '100%';

  const metrics: VisualizationMetric[] = [
    { label: 'Confirmed Actions', value: String(input.actionItems.length), tone: 'positive' },
    {
      label: 'Decision Scenarios',
      value: String(possibleItems.length),
      tone: possibleItems.length > 0 ? 'warning' : 'neutral',
    },
    {
      label: 'High Priority',
      value: String(highPriorityCount),
      tone: highPriorityCount > 0 ? 'danger' : 'neutral',
    },
    { label: 'Confidence', value: confidencePct, tone: 'neutral' },
  ];

  const mermaidCode =
    mode === 'flow'
      ? buildFlowMermaid(input.summary, input.actionItems, possibleItems)
      : buildFallbackMermaid({
          summary: input.summary,
          actionItems: input.actionItems,
          possibleActionItems: possibleItems,
        });

  return {
    selectedMode: mode,
    requestedMode,
    rationale,
    mermaidCode,
    nodes,
    links,
    matrix: {
      columns: matrixColumns,
      rows: matrixRows,
    },
    metrics,
  };
}

/**
 * Merges and validates LLM-generated visualization fields with deterministic fallbacks
 * so missing or malformed LLM chart data never fails rendering or Zod parsing.
 */
export function normalizeVisualizationSpec(
  rawSpec: unknown,
  fallbackInput: VisualizationBuildInput & { fallbackMermaid?: string | null }
): VisualizationSpec {
  const deterministic = buildDeterministicVisualizationSpec(fallbackInput);
  const parsed = visualizationPayloadSchema.safeParse(rawSpec);
  if (!parsed.success) {
    if (fallbackInput.fallbackMermaid) {
      return {
        ...deterministic,
        mermaidCode: normalizeMermaidCode(fallbackInput.fallbackMermaid, {
          summary: fallbackInput.summary,
          actionItems: fallbackInput.actionItems,
          possibleActionItems: fallbackInput.possibleActionItems,
        }),
      };
    }
    return deterministic;
  }

  const data = parsed.data;
  const requestedMode = fallbackInput.requestedMode ?? 'auto';
  const selectedMode =
    requestedMode !== 'auto'
      ? requestedMode
      : data.selectedMode || deterministic.selectedMode;

  const mermaidSource = data.mermaidCode || fallbackInput.fallbackMermaid;
  const mermaidCode =
    selectedMode === 'flow' && !data.mermaidCode
      ? deterministic.mermaidCode
      : normalizeMermaidCode(mermaidSource, {
          summary: fallbackInput.summary,
          actionItems: fallbackInput.actionItems,
          possibleActionItems: fallbackInput.possibleActionItems,
        });

  return {
    selectedMode,
    requestedMode,
    rationale:
      requestedMode !== 'auto'
        ? deterministic.rationale
        : data.rationale?.trim() || deterministic.rationale,
    mermaidCode,
    nodes: data.nodes && data.nodes.length > 0 ? data.nodes : deterministic.nodes,
    links: data.links && data.links.length > 0 ? data.links : deterministic.links,
    matrix:
      data.matrix && data.matrix.rows.length > 0 ? data.matrix : deterministic.matrix,
    metrics:
      data.metrics && data.metrics.length > 0 ? data.metrics : deterministic.metrics,
  };
}
