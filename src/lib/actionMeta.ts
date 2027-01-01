import type { ActionItemMeta, ActionItemPriority, SpeakerSegment } from '@/types/audit';

const HIGH_PRIORITY_RE = /\b(urgent|asap|immediately|critical|deadline|tomorrow|today|blocker|compliance|offshore)\b/i;
const LOW_PRIORITY_RE = /\b(maybe|optional|eventually|coffee|breakroom|nice to have|later)\b/i;
const DUE_HINT_RE =
  /\b(by\s+(?:tomorrow(?:\s+(?:morning|afternoon|evening))?|today|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next\s+\w+|end\s+of\s+\w+|q[1-4]|\d{1,2}\s*(?:am|pm))|within\s+\d+\s+(?:hours?|days?|weeks?)|next\s+(?:week|month|quarter|friday|thursday|tuesday)|on\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|q[1-4])\b/i;
const CONDITION_HINT_RE =
  /\b((?:if|unless|pending|depending on|in case|should the)\s+[^.,;]{3,60})/i;
const CONFLICT_NOTE_RE =
  /\b(conflict(?:ing)?|discrepancy|contradict(?:ory|ing)?|ambiguous|unclear|vs\.?|versus|unsettled|reconcile|verify\s+(?:amount|figure|date))\b/i;

function inferPriority(text: string): ActionItemPriority {
  if (HIGH_PRIORITY_RE.test(text)) return 'High';
  if (LOW_PRIORITY_RE.test(text)) return 'Low';
  return 'Medium';
}

function inferDueHint(text: string): string | undefined {
  const match = text.match(DUE_HINT_RE);
  if (!match?.[0]) return undefined;
  return match[0].trim();
}

export function inferConditionHint(text: string): string | undefined {
  const match = text.match(CONDITION_HINT_RE);
  if (!match?.[1]) return undefined;
  return match[1].trim();
}

export function inferConflictNote(text: string): string | undefined {
  const match = text.match(CONFLICT_NOTE_RE);
  if (!match) return undefined;
  const parenMatch = text.match(/\(([^)]*(?:vs|conflict|discrepancy|or|unclear)[^)]*)\)/i);
  if (parenMatch?.[1]) {
    return parenMatch[1].trim();
  }
  return 'Ambiguous or competing stance — review before finalizing';
}

function inferOwner(
  text: string,
  speakerSegments?: SpeakerSegment[] | null
): string | undefined {
  const lower = text.toLowerCase();
  if (speakerSegments && speakerSegments.length > 0) {
    const tokens = lower
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4);

    let bestSpeaker: string | undefined;
    let bestScore = 0;

    for (const seg of speakerSegments) {
      const segLower = seg.text.toLowerCase();
      let score = 0;
      for (const t of tokens) {
        if (segLower.includes(t)) score++;
      }
      if (score > bestScore) {
        bestScore = score;
        bestSpeaker = seg.speaker;
      }
    }
    if (bestSpeaker && bestScore >= 2) {
      return bestSpeaker;
    }
  }

  const teamMatch = text.match(/\b(design team|manufacturing team|it|legal|finance|support|client|marketing)\b/i);
  if (teamMatch?.[1]) {
    return teamMatch[1].charAt(0).toUpperCase() + teamMatch[1].slice(1);
  }

  return undefined;
}

/**
 * Merges LLM-provided `action_item_meta` with lightweight deterministic inference
 * so every action item can surface optional owner, priority, due, conflict, and condition hints safely.
 */
export function resolveActionItemMeta(
  actionItems: string[],
  llmMeta?: ActionItemMeta[] | null,
  speakerSegments?: SpeakerSegment[] | null
): ActionItemMeta[] {
  return actionItems.map((item, idx) => {
    const byText = llmMeta?.find(
      (m) => m.text.trim().toLowerCase() === item.trim().toLowerCase()
    );
    const byIndex = llmMeta?.[idx];
    const matched = byText || (byIndex && byIndex.text === item ? byIndex : undefined) || byIndex;

    const conflictNote =
      matched?.conflictNote?.trim() ||
      matched?.conflict_note?.trim() ||
      inferConflictNote(item);
    const conditionHint =
      matched?.conditionHint?.trim() ||
      matched?.condition_tag?.trim() ||
      inferConditionHint(item);

    return {
      text: item,
      owner: matched?.owner?.trim() || inferOwner(item, speakerSegments),
      priority: matched?.priority || inferPriority(item),
      dueHint: matched?.dueHint?.trim() || inferDueHint(item),
      conflictNote,
      conditionHint,
      refinedNote: matched?.refinedNote?.trim() || undefined,
      ...(matched?.source_line !== undefined ? { source_line: matched.source_line } : {}),
      ...(matched?.grounding_status !== undefined ? { grounding_status: matched.grounding_status } : {}),
      ...(matched?.grounding_note !== undefined ? { grounding_note: matched.grounding_note } : {}),
      ...(matched?.quote_snippet !== undefined ? { quote_snippet: matched.quote_snippet } : {}),
      ...(matched?.condition_tag !== undefined ? { condition_tag: matched.condition_tag } : {}),
      ...(matched?.conflict_note !== undefined ? { conflict_note: matched.conflict_note } : {}),
    };
  });
}
