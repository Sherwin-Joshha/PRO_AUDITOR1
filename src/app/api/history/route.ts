import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { db } from '@/db';
import { auditHistory } from '@/db/schema';
import { eq, desc, and } from 'drizzle-orm';

export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const records = await db.select()
      .from(auditHistory)
      .where(eq(auditHistory.userId, userId))
      .orderBy(desc(auditHistory.createdAt))
      .limit(25);

    const sessions = records.map(record => ({
      id: record.id.toString(),
      title: `Audit ${new Date(record.createdAt).toLocaleTimeString()}`,
      date: record.createdAt,
      content: record.inputText,
      result: {
        summary_english: record.summary,
        summary_translated: record.summaryTranslated || record.summary,
        action_items_english: JSON.parse(record.actionItems),
        action_items_translated: JSON.parse(record.actionItemsTranslated || record.actionItems),
        possible_action_items_english: JSON.parse(record.possibleActionItems || '[]'),
        possible_action_items_translated: JSON.parse(record.possibleActionItemsTranslated || record.possibleActionItems || '[]'),
        sentiment: 'neutral',
        confidence_score: 1.0
      }
    }));

    return NextResponse.json({ sessions }, { status: 200 });
  } catch (error: any) {
    console.error("GET /api/history Error:", error);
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

    await db.delete(auditHistory)
      .where(and(
        eq(auditHistory.id, id),
        eq(auditHistory.userId, userId)
      ));

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error: any) {
    console.error("DELETE /api/history Error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
