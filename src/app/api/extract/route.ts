import { NextRequest, NextResponse } from 'next/server';
import OpenAI from 'openai';
import { z } from 'zod';
import crypto from 'crypto';
import { auth, currentUser } from '@clerk/nextjs/server';
import { db } from '@/db';
import { users, auditHistory } from '@/db/schema';
import { eq, and, desc, inArray } from 'drizzle-orm';

// Zod Schema matching the exact requirements
const outputSchema = z.object({
  summary_english: z.string(),
  action_items_english: z.array(z.string()),
  summary_translated: z.string(),
  action_items_translated: z.array(z.string()),
  possible_action_items_english: z.array(z.string()),
  possible_action_items_translated: z.array(z.string()),
  sentiment: z.enum(['positive', 'neutral', 'negative']),
  confidence_score: z.number().min(0.0).max(1.0)
});

type OutputType = z.infer<typeof outputSchema>;

// Initialize OpenRouter Client
const openai = new OpenAI({
  baseURL: 'https://openrouter.ai/api/v1',
  apiKey: process.env.OPENROUTER_API_KEY || 'placeholder',
  defaultHeaders: {
    'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
    'X-Title': 'Pro Auditor',
  }
});

const getModelId = (provider: string) => {
  switch (provider) {
    case 'claude': return 'anthropic/claude-3.5-sonnet';
    case 'openai': return 'openai/gpt-4o-mini';
    case 'deepseek': return 'deepseek/deepseek-chat';
    case 'gemini':
    default: return 'google/gemini-2.5-flash';
  }
};

export async function POST(req: NextRequest) {
  try {
    // 1. Clerk Authentication & User Provisioning
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Ensure user exists in our DB
    const existingUsers = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (existingUsers.length === 0) {
      const user = await currentUser();
      const email = user?.emailAddresses?.[0]?.emailAddress || 'no-email@placeholder.com';
      await db.insert(users).values({ id: userId, email });
    }

    const body = await req.json();
    const { text, refinement, provider = 'gemini', targetLanguage = 'English', forceRegenerate } = body;

    if (!text || typeof text !== 'string') {
      return NextResponse.json(
        { error: "Invalid payload: 'text' field is required and must be a string." },
        { status: 400 }
      );
    }

    // 2. Database-Backed Idempotency
    const hashData = refinement ? `${userId}:${text}:${refinement}` : `${userId}:${text}`;
    const hash = crypto.createHash('sha256').update(hashData).digest('hex');

    if (!forceRegenerate) {
      // In a more complex setup, you'd match hash or text + refinement. We'll stick to exact match.
      // Assuming we just match on inputText for cache hits (or you might want to consider refinement).
      const cachedRecords = await db.select().from(auditHistory)
        .where(and(
          eq(auditHistory.userId, userId),
          eq(auditHistory.inputText, refinement ? `${text}\n\n[USER CORRECTION / REFINEMENT]:\n${refinement}` : text)
        ))
        .limit(1);

      if (cachedRecords.length > 0) {
        const record = cachedRecords[0];

        const cachedData: OutputType = {
          summary_english: record.summary,
          summary_translated: record.summaryTranslated || record.summary,
          action_items_english: JSON.parse(record.actionItems),
          action_items_translated: JSON.parse(record.actionItemsTranslated || record.actionItems),
          possible_action_items_english: JSON.parse(record.possibleActionItems || '[]'),
          possible_action_items_translated: JSON.parse(record.possibleActionItemsTranslated || record.possibleActionItems || '[]'),
          sentiment: 'neutral', // Defaults for non-persisted fields
          confidence_score: 1.0
        };

        return NextResponse.json({ data: cachedData, cached: true }, { status: 200 });
      }
    }

    const schemaDescription = `{
  "summary_english": "string",
  "action_items_english": ["string"],
  "summary_translated": "string",
  "action_items_translated": ["string"],
  "possible_action_items_english": ["string"],
  "possible_action_items_translated": ["string"],
  "sentiment": "positive | neutral | negative",
  "confidence_score": number (0.0 to 1.0)
}`;

    // Strict System Prompt Engineering
    const systemPrompt = `You are a professional audio transcript analyzer. 
Analyze the user's text and extract the key information.

TARGET LANGUAGE RULE: The requested target language is: ${targetLanguage}. 
All output fields (\`summary_translated\`, \`action_items_translated\`, \`possible_action_items_translated\`) MUST be generated entirely and strictly in ${targetLanguage}. If the target language is English, output in English and do NOT translate to Spanish or any other language. 
The \`_english\` counterparts must always be strictly in English.

INTELLIGENT CORRECTION & CATEGORIZATION LOGIC:
When analyzing incoming text containing user refinements/corrections:
a) SUMMARY INTEGRATION: Seamlessly integrate the new/corrected facts into the \`summary\` in {targetLanguage}, updating or overriding any conflicting prior information.
b) TASK VS. DECISION CATEGORIZATION:
  - CONCRETE ACTION ITEMS: If a correction turns an ambiguous statement into a definite, non-conditional task (e.g., 'finish prototype design for new drone'), add/update it as an item in \`action_items\`.
  - DECISION SCENARIOS / HYPOTHETICALS: If a correction describes a conditional option, trade-off, or choice (e.g., 'considering stopping sales vs. designing a new product'), place each option as an individual entry in \`possible_action_items\`.
c) RE-EVALUATION: Ensure outdated or corrected items are replaced or updated rather than duplicated in the final arrays.

JSON Formatting: Output ONLY valid JSON adhering strictly to the schema properties. Do not wrap the JSON in markdown blocks. 
Schema:
${schemaDescription}`;

    let attempts = 0;
    const maxAttempts = 2;

    const fullTextToAnalyze = refinement
      ? `Original Context:\n${text}\n\n[USER CORRECTION / REFINEMENT]:\n${refinement}\n\n[TARGET LANGUAGE]: ${targetLanguage}`
      : `Text to analyze:\n${text}\n\n[TARGET LANGUAGE]: ${targetLanguage}`;

    while (attempts < maxAttempts) {
      attempts++;
      try {
        const selectedModel = getModelId(provider);

        // Call OpenRouter API via OpenAI SDK
        const response = await openai.chat.completions.create({
          model: selectedModel,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: fullTextToAnalyze }
          ],
          response_format: { type: "json_object" },
          max_tokens: 2000,
        });

        // Safely access choices and provide fallback
        const responseText = response?.choices?.[0]?.message?.content || '{}';

        // Parse and validate using Zod
        const parsed = JSON.parse(responseText);
        const validated = outputSchema.parse(parsed);

        // 3. Saving the AI Output
        await db.insert(auditHistory).values({
          userId: userId,
          inputText: refinement ? `${text}\n\n[USER CORRECTION / REFINEMENT]:\n${refinement}` : text,
          summary: validated.summary_english,
          summaryTranslated: validated.summary_translated,
          actionItems: JSON.stringify(validated.action_items_english),
          actionItemsTranslated: JSON.stringify(validated.action_items_translated),
          possibleActionItems: JSON.stringify(validated.possible_action_items_english),
          possibleActionItemsTranslated: JSON.stringify(validated.possible_action_items_translated),
          outputLanguage: targetLanguage,
        });

        // 4. Enforce 25-record cap
        const overLimitRecords = await db.select({ id: auditHistory.id })
          .from(auditHistory)
          .where(eq(auditHistory.userId, userId))
          .orderBy(desc(auditHistory.createdAt))
          .limit(1000)
          .offset(25);

        if (overLimitRecords.length > 0) {
          const idsToDelete = overLimitRecords.map(r => r.id);
          await db.delete(auditHistory).where(inArray(auditHistory.id, idsToDelete));
        }

        return NextResponse.json({ data: validated, cached: false }, { status: 200 });

      } catch (error: any) {
        const isRateLimit = error?.status === 429;
        const isTimeout = error?.name === 'TimeoutError' || error?.message?.toLowerCase().includes('timeout');
        const isValidationError = error instanceof z.ZodError || error instanceof SyntaxError;

        if (attempts >= maxAttempts) {
          return NextResponse.json(
            {
              error: "Data extraction failed after retries.",
              details: error?.message || 'Unknown error',
              type: isValidationError ? 'Validation/Parsing Error' : 'API Error'
            },
            { status: 422 }
          );
        }

        if (isValidationError) {
          // Keep same prompt, just trying again to see if it fixes formatting
        } else if (isRateLimit || isTimeout) {
          await new Promise(res => setTimeout(res, 1000));
        } else {
          return NextResponse.json(
            { error: "A non-retryable error occurred while communicating with the AI API.", details: error?.message },
            { status: 422 }
          );
        }
      }
    }
  } catch (err: any) {
    console.error("API Error:", err);
    return NextResponse.json({ error: "Internal Server Error", details: err?.message }, { status: 500 });
  }
}
