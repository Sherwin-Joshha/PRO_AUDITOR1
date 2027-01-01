export interface MermaidFallbackInput {
  summary: string;
  actionItems: string[];
  possibleActionItems?: string[];
}

/** Sanitizes text for safe inclusion inside quoted Mermaid node labels. */
export function sanitizeMermaidLabel(raw: string, maxLength = 52): string {
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/["'`<>[\]{}()\\;|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return 'Item';
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 3).trim()}...`;
}

/** Builds a deterministic, valid Mermaid flowchart from summary, action items, and decisions. */
export function buildFallbackMermaid({
  summary,
  actionItems,
  possibleActionItems = [],
}: MermaidFallbackInput): string {
  const lines: string[] = [
    'flowchart TD',
    `  S["Audit Summary: ${sanitizeMermaidLabel(summary, 54)}"]`,
  ];

  const topActions = actionItems.filter((a) => a.trim()).slice(0, 4);
  const topDecisions = possibleActionItems.filter((d) => d.trim()).slice(0, 3);

  if (topActions.length === 0 && topDecisions.length === 0) {
    lines.push('  R["Review Complete"]');
    lines.push('  S --> R');
    return lines.join('\n');
  }

  topActions.forEach((item, idx) => {
    const id = `A${idx + 1}`;
    lines.push(`  ${id}["Action ${idx + 1}: ${sanitizeMermaidLabel(item)}"]`);
    lines.push(`  S --> ${id}`);
  });

  if (topDecisions.length > 0) {
    lines.push('  Q{"Decision Branches"}');
    lines.push('  S --> Q');
    topDecisions.forEach((item, idx) => {
      const id = `D${idx + 1}`;
      lines.push(`  ${id}["Option ${idx + 1}: ${sanitizeMermaidLabel(item)}"]`);
      lines.push(`  Q -.-> ${id}`);
    });
  }

  return lines.join('\n');
}

/**
 * Validates and normalizes LLM-generated Mermaid flowchart code,
 * falling back cleanly to a deterministic diagram if invalid or unsafe.
 */
export function normalizeMermaidCode(
  rawCode: string | null | undefined,
  fallbackInput: MermaidFallbackInput
): string {
  if (!rawCode || typeof rawCode !== 'string') {
    return buildFallbackMermaid(fallbackInput);
  }

  const stripped = rawCode
    .trim()
    .replace(/^```(?:mermaid)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!stripped) {
    return buildFallbackMermaid(fallbackInput);
  }

  const firstLine = stripped.split(/\r?\n/)[0]?.trim() || '';
  const hasValidHeader = /^(?:flowchart|graph)\s+(?:TD|TB|BT|RL|LR)\b/i.test(firstLine);
  const hasUnsafeTag = /<\s*(?:script|iframe|object|embed|img|svg|on\w+)/i.test(stripped);
  const hasEdge = /-->|-\.->|==>/.test(stripped);

  if (!hasValidHeader || hasUnsafeTag || !hasEdge) {
    return buildFallbackMermaid(fallbackInput);
  }

  return stripped;
}
