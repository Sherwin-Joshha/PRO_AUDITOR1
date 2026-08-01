import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { z } from 'zod';
import crypto from 'crypto';

// Zod Schema matching the exact requirements
const outputSchema = z.object({
  summary: z.string(),
  key_points: z.array(z.string()),
  action_items: z.array(z.string()),
  sentiment: z.enum(['positive', 'neutral', 'negative']),
  confidence: z.number().min(0.0).max(1.0)
});

type OutputType = z.infer<typeof outputSchema>;

// In-memory cache for idempotency and API saving
const cache = new Map<string, OutputType>();

// Initialize Gemini Client
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || 'placeholder');
const model = genAI.getGenerativeModel({ model: 'gemini-3.6-flash' });

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { text, forceRegenerate } = body;

    if (!text || typeof text !== 'string') {
      return NextResponse.json(
        { error: "Invalid payload: 'text' field is required and must be a string." },
        { status: 400 }
      );
    }

    // Hash the incoming raw text using SHA-256
    const hash = crypto.createHash('sha256').update(text).digest('hex');

    // Idempotency: Check if hash exists in cache
    if (!forceRegenerate && cache.has(hash)) {
      return NextResponse.json({ data: cache.get(hash), cached: true }, { status: 200 });
    }

    const schemaDescription = `{
  "summary": "string",
  "key_points": ["string"],
  "action_items": ["string"],
  "sentiment": "positive | neutral | negative",
  "confidence": number (0.0 to 1.0)
}`;
    
    let prompt = `Analyze the following text and extract the key information. 
Return exactly and ONLY a JSON object matching this schema, with no markdown tags or extra text:
${schemaDescription}

Text to analyze:
${text}`;

    let attempts = 0;
    const maxAttempts = 2; // Initial attempt + exactly one retry

    while (attempts < maxAttempts) {
      attempts++;
      try {
        // Call Gemini API
        const result = await model.generateContent({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json"
          }
        });
        
        const responseText = result.response.text();
        
        // Parse and validate using Zod
        const parsed = JSON.parse(responseText);
        const validated = outputSchema.parse(parsed);

        // Success: store in cache and return
        cache.set(hash, validated);
        return NextResponse.json({ data: validated, cached: false }, { status: 200 });
        
      } catch (error: any) {
        // Determine the type of failure
        const isRateLimit = error?.status === 429 || error?.message?.includes('429');
        const isTimeout = error?.name === 'TimeoutError' || error?.message?.toLowerCase().includes('timeout');
        const isValidationError = error instanceof z.ZodError || error instanceof SyntaxError;

        // If we have exhausted all attempts, return 422 Unprocessable Entity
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

        // Retry logic based on failure type
        if (isValidationError) {
          // The AI returned malformed JSON or failed Zod validation
          prompt = `The previous response was malformed. Please return strict JSON matching this schema exactly, without any markdown formatting:\n${schemaDescription}\n\nText to analyze:\n${text}`;
        } else if (isRateLimit || isTimeout) {
          // Retryable API failure: apply brief backoff
          await new Promise(res => setTimeout(res, 1000));
        } else {
          // Non-retryable API failure (e.g., Auth, Invalid Request)
          return NextResponse.json(
            { error: "A non-retryable error occurred while communicating with the AI API.", details: error?.message }, 
            { status: 422 }
          );
        }
      }
    }
  } catch (err: any) {
    return NextResponse.json({ error: "Internal Server Error", details: err?.message }, { status: 500 });
  }
}
