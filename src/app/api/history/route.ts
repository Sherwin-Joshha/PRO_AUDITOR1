import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { db, ensureSchemaReady, isTransientDbError, withDbRetry } from '@/db';
import { auditHistory } from '@/db/schema';
import { eq, desc, and } from 'drizzle-orm';
import { EnvConfigError } from '@/lib/env';
import { formatISTTime } from '@/lib/date';
import { visualizationPayloadSchema } from '@/lib/visualization';
import {
  safeJsonParse,
  type ActionItemMeta,
  type SpeakerSegment,
  type TranscriptTurn,
  type VisualizationSpec,
} from '@/types/audit';

export const runtime = 'nodejs';

const tolerantMetaItemSchema = z.object({
  text: z.string(),
  owner: z.string().nullable().optional(),
  priority: z.enum(['High', 'Medium', 'Low']).nullable().optional(),
  dueHint: z.string().nullable().optional(),
  conflictNote: z.string().nullable().optional(),
  conditionHint: z.string().nullable().optional(),
  refinedNote: z.string().nullable().optional(),
  source_line: z.string().nullable().optional(),
  grounding_status: z.enum(['verified', 'unverified']).nullable().optional(),
  grounding_note: z.string().nullable().optional(),
  quote_snippet: z.string().nullable().optional(),
  condition_tag: z.string().nullable().optional(),
  conflict_note: z.string().nullable().optional(),
});

const patchHistorySchema = z.object({
  id: z.union([z.string(), z.number()]),
  actionItems: z.array(z.string()).optional(),
  actionItemsTranslated: z.array(z.string()).optional(),
  possibleActionItems: z.array(z.string()).optional(),
  possibleActionItemsTranslated: z.array(z.string()).optional(),
  actionItemMeta: z.array(tolerantMetaItemSchema).nullable().optional(),
  flowchartMermaid: z.string().nullable().optional(),
  visualizationSpec: visualizationPayloadSchema.nullable().optional(),
});

function safeJsonStringify(value: unknown, fallback: string): string {
  try {
    return JSON.stringify(value);
  } catch {
    return fallback;
  }
}

export async function GET() {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const records = await withDbRetry(async () => {
      await ensureSchemaReady();
      return db.select()
        .from(auditHistory)
        .where(eq(auditHistory.userId, userId))
        .orderBy(desc(auditHistory.createdAt))
        .limit(25);
    });

    const sessions = records.map(record => {
      const actionItemsEn = safeJsonParse<string[]>(record.actionItems, []);
      const safeActionEn = Array.isArray(actionItemsEn) ? actionItemsEn.filter((x): x is string => typeof x === 'string') : [];
      const rawActionTr = safeJsonParse<string[]>(record.actionItemsTranslated || record.actionItems, safeActionEn);
      const actionItemsTr = Array.isArray(rawActionTr) ? rawActionTr.filter((x): x is string => typeof x === 'string') : safeActionEn;

      const possibleEnRaw = safeJsonParse<string[]>(record.possibleActionItems, []);
      const possibleEn = Array.isArray(possibleEnRaw) ? possibleEnRaw.filter((x): x is string => typeof x === 'string') : [];
      const possibleTrRaw = safeJsonParse<string[]>(record.possibleActionItemsTranslated || record.possibleActionItems, possibleEn);
      const possibleTr = Array.isArray(possibleTrRaw) ? possibleTrRaw.filter((x): x is string => typeof x === 'string') : possibleEn;

      const detectedRaw = safeJsonParse<string[] | null>(record.detectedLanguages, null);
      const detectedLanguages = Array.isArray(detectedRaw) ? detectedRaw.filter((x): x is string => typeof x === 'string') : null;
      const speakerRaw = safeJsonParse<SpeakerSegment[] | null>(record.speakerSegments, null);
      const speakerSegments = Array.isArray(speakerRaw) ? speakerRaw : null;
      const turnsRaw = safeJsonParse<TranscriptTurn[] | null>(record.turnsJson, null);
      const turns = Array.isArray(turnsRaw) ? turnsRaw : null;
      const speakerCount =
        typeof record.speakerCount === 'number'
          ? record.speakerCount
          : turns && turns.length > 0
          ? new Set(turns.map((t) => t.speakerId)).size
          : speakerSegments && speakerSegments.length > 0
          ? new Set(speakerSegments.map((s) => s.speaker)).size
          : null;
      const metaRaw = safeJsonParse<ActionItemMeta[] | null>(record.actionItemMeta, null);
      const actionItemMeta = Array.isArray(metaRaw) ? metaRaw : null;
      const visualizationSpec = safeJsonParse<VisualizationSpec | null>(record.visualizationSpec, null);
      const rawTranscript = record.rawTranscript ?? null;
      const flowchartMermaid = record.flowchartMermaid ?? visualizationSpec?.mermaidCode ?? null;
      const isMixedLanguage = Boolean(detectedLanguages && detectedLanguages.length > 1);

      return {
        id: record.id.toString(),
        title: `Audit ${formatISTTime(record.createdAt)}`,
        date: record.createdAt,
        content: record.inputText || '',
        rawTranscript,
        detectedLanguages,
        isMixedLanguage,
        speakerSegments,
        turns,
        speakerCount,
        crossReferenceTurns: turns,
        flowchartMermaid,
        actionItemMeta,
        visualizationSpec,
        providerUsed: record.providerUsed ?? null,
        modelUsed: record.modelUsed ?? null,
        wasAutoRouted: Boolean(record.wasAutoRouted),
        originalModelRequested: record.originalModelRequested ?? null,
        autoRouteReason: record.autoRouteReason ?? null,
        result: {
          recordId: record.id.toString(),
          summary_english: record.summary || '',
          summary_translated: record.summaryTranslated || record.summary || '',
          action_items_english: safeActionEn,
          action_items_translated: actionItemsTr,
          possible_action_items_english: possibleEn,
          possible_action_items_translated: possibleTr,
          sentiment: 'neutral',
          confidence_score: 1.0,
          rawTranscript,
          detectedLanguages,
          isMixedLanguage,
          speakerSegments,
          turns,
          speakerCount,
          crossReferenceTurns: turns,
          flowchartMermaid,
          actionItemMeta,
          visualizationSpec,
          providerUsed: record.providerUsed ?? null,
          modelUsed: record.modelUsed ?? null,
          wasAutoRouted: Boolean(record.wasAutoRouted),
          originalModelRequested: record.originalModelRequested ?? null,
          autoRouteReason: record.autoRouteReason ?? null,
        }
      };
    });

    return NextResponse.json({ sessions }, { status: 200 });
  } catch (error: unknown) {
    if (error instanceof EnvConfigError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    if (isTransientDbError(error)) {
      return NextResponse.json(
        { error: "History database temporarily timed out. Please retry shortly." },
        { status: 503 }
      );
    }
    console.error("GET /api/history Error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const parsed = patchHistorySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid history update payload" }, { status: 400 });
    }

    const numericId =
      typeof parsed.data.id === 'number'
        ? parsed.data.id
        : parseInt(parsed.data.id, 10);

    if (Number.isNaN(numericId)) {
      return NextResponse.json({ error: "Invalid session ID" }, { status: 400 });
    }

    const updateValues: Partial<typeof auditHistory.$inferInsert> = {};
    if (parsed.data.actionItems !== undefined) {
      updateValues.actionItems = safeJsonStringify(parsed.data.actionItems, '[]');
    }
    if (parsed.data.actionItemsTranslated !== undefined) {
      updateValues.actionItemsTranslated = safeJsonStringify(parsed.data.actionItemsTranslated, '[]');
    }
    if (parsed.data.possibleActionItems !== undefined) {
      updateValues.possibleActionItems = safeJsonStringify(parsed.data.possibleActionItems, '[]');
    }
    if (parsed.data.possibleActionItemsTranslated !== undefined) {
      updateValues.possibleActionItemsTranslated = safeJsonStringify(parsed.data.possibleActionItemsTranslated, '[]');
    }
    if (parsed.data.actionItemMeta !== undefined) {
      updateValues.actionItemMeta = parsed.data.actionItemMeta
        ? safeJsonStringify(parsed.data.actionItemMeta, '[]')
        : null;
    }
    if (parsed.data.flowchartMermaid !== undefined) {
      updateValues.flowchartMermaid = parsed.data.flowchartMermaid;
    }
    if (parsed.data.visualizationSpec !== undefined) {
      updateValues.visualizationSpec = parsed.data.visualizationSpec
        ? safeJsonStringify(parsed.data.visualizationSpec, '{}')
        : null;
    }

    if (Object.keys(updateValues).length === 0) {
      return NextResponse.json({ success: true }, { status: 200 });
    }

    await withDbRetry(async () => {
      await ensureSchemaReady();
      await db
        .update(auditHistory)
        .set(updateValues)
        .where(and(eq(auditHistory.id, numericId), eq(auditHistory.userId, userId)));
    });

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error: unknown) {
    if (error instanceof EnvConfigError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    if (isTransientDbError(error)) {
      return NextResponse.json(
        { error: "History database temporarily timed out. Please retry shortly." },
        { status: 503 }
      );
    }
    console.error("PATCH /api/history Error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const searchParams = req.nextUrl.searchParams;
    const idParam = searchParams.get('id');

    if (!idParam) {
      return NextResponse.json({ error: "Missing session ID" }, { status: 400 });
    }

    const id = parseInt(idParam, 10);
    if (isNaN(id)) {
      return NextResponse.json({ error: "Invalid session ID" }, { status: 400 });
    }

    await withDbRetry(async () => {
      await ensureSchemaReady();
      await db.delete(auditHistory)
        .where(and(
          eq(auditHistory.id, id),
          eq(auditHistory.userId, userId)
        ));
    });

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error: unknown) {
    if (error instanceof EnvConfigError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    if (isTransientDbError(error)) {
      return NextResponse.json(
        { error: "History database temporarily timed out. Please retry shortly." },
        { status: 503 }
      );
    }
    console.error("DELETE /api/history Error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
