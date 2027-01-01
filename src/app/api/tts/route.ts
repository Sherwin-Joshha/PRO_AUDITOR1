import { NextRequest, NextResponse } from 'next/server';
import { getEnvVar } from '@/lib/env';
import { chunkTextForTts, combineWavBuffers, getSarvamTtsLanguageCode } from '@/lib/tts';

export const runtime = 'nodejs';

type VoiceGender = 'male' | 'female';

const MAX_TTS_TEXT_CHARS = 4500;

async function synthesizeWithGroqOrpheus(
  text: string,
  gender: VoiceGender,
  apiKey: string
): Promise<Uint8Array> {
  const voice = gender === 'male' ? 'leo' : 'tara';
  const chunks = chunkTextForTts(text, 180);
  const wavChunks: Uint8Array[] = [];

  for (const chunk of chunks) {
    const response = await fetch('https://api.groq.com/openai/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'canopylabs/orpheus-v1-english',
        input: chunk,
        voice,
        response_format: 'wav',
      }),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      const err = new Error(`Groq Orpheus TTS failed (${response.status}): ${errorText}`) as Error & {
        status?: number;
      };
      err.status = response.status;
      throw err;
    }

    const arrayBuf = await response.arrayBuffer();
    wavChunks.push(new Uint8Array(arrayBuf));
  }

  return combineWavBuffers(wavChunks);
}

async function synthesizeSarvamChunk(
  chunk: string,
  languageCode: string,
  gender: VoiceGender,
  apiKey: string
): Promise<Uint8Array> {
  const attempts: Array<{ model: string; speaker: string; langKey: 'language_code' | 'target_language_code' }> = [
    {
      model: 'bulbul:v4-flash',
      speaker: gender === 'male' ? 'shubh' : 'ritu',
      langKey: 'language_code',
    },
    {
      model: 'bulbul:v3',
      speaker: gender === 'male' ? 'shubh' : 'ritu',
      langKey: 'language_code',
    },
    {
      model: 'bulbul:v3',
      speaker: gender === 'male' ? 'shubh' : 'ritu',
      langKey: 'target_language_code',
    },
  ];

  let lastStatus = 500;
  let lastError = '';

  for (const attempt of attempts) {
    const payload: Record<string, unknown> = {
      text: chunk,
      model: attempt.model,
      speaker: attempt.speaker,
      pace: 1.0,
      [attempt.langKey]: languageCode,
    };

    const response = await fetch('https://api.sarvam.ai/text-to-speech', {
      method: 'POST',
      headers: {
        'api-subscription-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      const data = await response.json();
      const base64Audio = Array.isArray(data?.audios) ? data.audios[0] : null;
      if (typeof base64Audio === 'string' && base64Audio.length > 0) {
        return new Uint8Array(Buffer.from(base64Audio, 'base64'));
      }
      throw new Error('Sarvam TTS returned empty audio payload.');
    }

    lastStatus = response.status;
    lastError = await response.text().catch(() => '');

    if (response.status !== 400 && response.status !== 404 && response.status !== 422) {
      break;
    }
  }

  const err = new Error(`Sarvam TTS failed (${lastStatus}): ${lastError}`) as Error & {
    status?: number;
  };
  err.status = lastStatus;
  throw err;
}

async function synthesizeWithSarvam(
  text: string,
  languageCode: string,
  gender: VoiceGender,
  apiKey: string
): Promise<Uint8Array> {
  const chunks = chunkTextForTts(text, 1500);
  const wavChunks: Uint8Array[] = [];

  for (const chunk of chunks) {
    const audio = await synthesizeSarvamChunk(chunk, languageCode, gender, apiKey);
    wavChunks.push(audio);
  }

  return combineWavBuffers(wavChunks);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawText = typeof body?.text === 'string' ? body.text.trim() : '';
    const gender: VoiceGender = body?.voiceGender === 'male' ? 'male' : 'female';
    const language = typeof body?.language === 'string' ? body.language : 'English';

    if (!rawText) {
      return NextResponse.json({ error: 'Text is required for speech synthesis.' }, { status: 400 });
    }

    const text =
      rawText.length > MAX_TTS_TEXT_CHARS
        ? `${rawText.slice(0, MAX_TTS_TEXT_CHARS - 3).trim()}...`
        : rawText;

    const groqKey = getEnvVar('GROQ_API_KEY');
    const sarvamKey = getEnvVar('SARVAM_API_KEY');
    const sarvamLangCode = getSarvamTtsLanguageCode(language);
    const isEnglish = !language || language.trim().toLowerCase() === 'english';

    let audioBytes: Uint8Array | null = null;
    let providerUsed = '';

    // Prefer Sarvam AI for Indian languages; prefer Groq Orpheus for English (with cross-fallback).
    if (!isEnglish && sarvamKey && sarvamLangCode) {
      try {
        audioBytes = await synthesizeWithSarvam(text, sarvamLangCode, gender, sarvamKey);
        providerUsed = 'sarvam';
      } catch (err) {
        console.warn('Sarvam TTS error, checking fallback:', err);
        if (groqKey) {
          audioBytes = await synthesizeWithGroqOrpheus(text, gender, groqKey);
          providerUsed = 'groq-orpheus';
        }
      }
    } else if (groqKey && isEnglish) {
      try {
        audioBytes = await synthesizeWithGroqOrpheus(text, gender, groqKey);
        providerUsed = 'groq-orpheus';
      } catch (err) {
        console.warn('Groq Orpheus TTS error, checking Sarvam fallback:', err);
        if (sarvamKey) {
          audioBytes = await synthesizeWithSarvam(text, sarvamLangCode || 'en-IN', gender, sarvamKey);
          providerUsed = 'sarvam';
        }
      }
    } else if (sarvamKey) {
      audioBytes = await synthesizeWithSarvam(text, sarvamLangCode || 'en-IN', gender, sarvamKey);
      providerUsed = 'sarvam';
    } else if (groqKey) {
      audioBytes = await synthesizeWithGroqOrpheus(text, gender, groqKey);
      providerUsed = 'groq-orpheus';
    }

    if (!audioBytes || audioBytes.length === 0) {
      return NextResponse.json(
        {
          error: 'No server TTS provider is available (configure GROQ_API_KEY or SARVAM_API_KEY).',
          fallback: 'browser',
        },
        { status: 503 }
      );
    }

    return new NextResponse(Buffer.from(audioBytes), {
      status: 200,
      headers: {
        'Content-Type': 'audio/wav',
        'Cache-Control': 'no-store',
        'X-TTS-Provider': providerUsed,
        'X-TTS-Voice-Gender': gender,
      },
    });
  } catch (error: unknown) {
    const errObj = error as { status?: number; message?: string };
    console.error('POST /api/tts Error:', error);
    return NextResponse.json(
      {
        error: errObj?.message || 'Speech synthesis failed.',
        fallback: 'browser',
      },
      { status: errObj?.status === 429 ? 429 : 500 }
    );
  }
}
