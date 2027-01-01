import type {
  ActionItemMeta,
  AuditDiffItem,
  AuditRefinementDiff,
  DiffSection,
  ItemDiffStatus,
  RefinementAction,
} from '@/types/audit';

export interface SnapshotItemEntry {
  id: string;
  text: string;
  section: DiffSection;
}

export interface AuditSnapshotPayload {
  summary: string;
  actionItems: SnapshotItemEntry[];
  possibleItems: SnapshotItemEntry[];
  blockerItems: SnapshotItemEntry[];
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function makeFallbackId(section: DiffSection, idx: number): string {
  const prefix = section === 'action' ? 'act' : section === 'possible' ? 'pos' : 'blk';
  return `${prefix}-${idx + 1}`;
}

export function diffItemKeyById(section: DiffSection, id: string): string {
  return `${section}:id:${id}`;
}

export function diffItemKeyByText(section: DiffSection, text: string): string {
  return `${section}:txt:${normalizeText(text)}`;
}

/**
 * Resolves stable IDs for each section from explicit `itemIds` or `actionItemMeta`,
 * generating deterministic fallback IDs (`act-1`, `pos-1`, `blk-1`) when missing.
 */
export function buildSnapshotFromAuditFields(params: {
  summary: string;
  actionItems: string[];
  possibleItems: string[];
  blockerItems?: string[];
  actionIds?: string[] | null;
  possibleIds?: string[] | null;
  blockerIds?: string[] | null;
  actionItemMeta?: ActionItemMeta[] | null;
}): AuditSnapshotPayload {
  const buildSection = (
    section: DiffSection,
    texts: string[],
    explicitIds?: string[] | null
  ): SnapshotItemEntry[] => {
    const usedIds = new Set<string>();
    return texts.map((text, idx) => {
      const metaId =
        section === 'action'
          ? params.actionItemMeta?.find(
              (m) => m.id && normalizeText(m.text) === normalizeText(text)
            )?.id ?? params.actionItemMeta?.[idx]?.id
          : undefined;
      let candidate = explicitIds?.[idx]?.trim() || metaId?.trim() || makeFallbackId(section, idx);
      while (usedIds.has(candidate)) {
        candidate = `${candidate}_${idx + 1}`;
      }
      usedIds.add(candidate);
      return { id: candidate, text, section };
    });
  };

  return {
    summary: params.summary || '',
    actionItems: buildSection('action', params.actionItems, params.actionIds),
    possibleItems: buildSection('possible', params.possibleItems, params.possibleIds),
    blockerItems: buildSection('blocker', params.blockerItems || [], params.blockerIds),
  };
}

/** Looks up the diff status for a rendered row using stable ID first, then text fallback. */
export function lookupAuditItemDiff(
  diff: AuditRefinementDiff | null | undefined,
  section: DiffSection,
  id: string | undefined,
  text: string
): AuditDiffItem | null {
  if (!diff) return null;
  if (id) {
    const byId = diff.itemStatusByKey[diffItemKeyById(section, id)];
    if (byId) return byId;
  }
  return diff.itemStatusByKey[diffItemKeyByText(section, text)] ?? null;
}

/**
 * Computes exact item-level diff statuses (`added`, `updated`, `removed`, `unchanged`)
 * across Main Action Items, Possible Action Items, and Open Blockers using preserved
 * stable IDs first and normalized text matching as fallback.
 */
export function computeRefinementDiff(
  prior: AuditSnapshotPayload,
  next: AuditSnapshotPayload,
  actions: RefinementAction[] = []
): AuditRefinementDiff {
  const itemStatusByKey: Record<string, AuditDiffItem> = {};
  const removedItems: AuditDiffItem[] = [];

  let updatedCount = 0;
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;

  const priorAll = [...prior.actionItems, ...prior.possibleItems, ...prior.blockerItems];
  const nextAll = [...next.actionItems, ...next.possibleItems, ...next.blockerItems];

  const priorById = new Map<string, SnapshotItemEntry>();
  const priorByNormText = new Map<string, SnapshotItemEntry>();
  for (const p of priorAll) {
    if (p.id) priorById.set(p.id, p);
    const key = normalizeText(p.text);
    if (key && !priorByNormText.has(key)) priorByNormText.set(key, p);
  }

  const actionsById = new Map<string, RefinementAction>();
  for (const act of actions) {
    if (act.id) actionsById.set(act.id, act);
  }

  const matchedPriorIds = new Set<string>();

  for (const item of nextAll) {
    const idMatch = item.id ? priorById.get(item.id) : undefined;
    const textMatch = !idMatch ? priorByNormText.get(normalizeText(item.text)) : undefined;
    const matchedPrior = idMatch ?? textMatch;
    const actionMeta = (item.id ? actionsById.get(item.id) : undefined) ??
      (matchedPrior?.id ? actionsById.get(matchedPrior.id) : undefined);

    let status: ItemDiffStatus = 'added';
    let previousText: string | undefined;

    if (matchedPrior) {
      matchedPriorIds.add(matchedPrior.id);
      const sameText = normalizeText(matchedPrior.text) === normalizeText(item.text);
      const sameSection = matchedPrior.section === item.section;
      const isMarkedUpdated =
        !sameText ||
        !sameSection ||
        actionMeta?.operation === 'overwrote' ||
        actionMeta?.operation === 'moved_to_main' ||
        actionMeta?.operation === 'moved_to_possible';

      if (isMarkedUpdated) {
        status = 'updated';
        previousText = matchedPrior.text;
        updatedCount++;
      } else {
        status = 'unchanged';
        unchangedCount++;
      }
    } else {
      status = 'added';
      addedCount++;
    }

    const diffRecord: AuditDiffItem = {
      id: item.id,
      text: item.text,
      section: item.section,
      status,
      ...(previousText ? { previousText } : {}),
      ...(actionMeta ? { operation: actionMeta.operation, reason: actionMeta.reason } : {}),
    };

    itemStatusByKey[diffItemKeyById(item.section, item.id)] = diffRecord;
    itemStatusByKey[diffItemKeyByText(item.section, item.text)] = diffRecord;
  }

  for (const priorItem of priorAll) {
    if (!matchedPriorIds.has(priorItem.id)) {
      removedCount++;
      const actionMeta = actionsById.get(priorItem.id);
      removedItems.push({
        id: priorItem.id,
        text: priorItem.text,
        section: priorItem.section,
        status: 'removed',
        ...(actionMeta ? { operation: actionMeta.operation, reason: actionMeta.reason } : {}),
      });
    }
  }

  const summaryChanged = normalizeText(prior.summary) !== normalizeText(next.summary);

  return {
    summaryChanged,
    ...(summaryChanged ? { previousSummary: prior.summary } : {}),
    counts: {
      updated: updatedCount,
      added: addedCount,
      removed: removedCount,
      unchanged: unchangedCount,
    },
    itemStatusByKey,
    removedItems,
    actions,
  };
}
