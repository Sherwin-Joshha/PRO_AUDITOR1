const SARVAM_TTS_LANGUAGE_MAP: Record<string, string> = {
  english: 'en-IN',
  hindi: 'hi-IN',
  kannada: 'kn-IN',
  telugu: 'te-IN',
  tamil: 'ta-IN',
  malayalam: 'ml-IN',
  bengali: 'bn-IN',
  marathi: 'mr-IN',
  gujarati: 'gu-IN',
  punjabi: 'pa-IN',
  odia: 'od-IN',
};

/** Maps a UI language name to a Sarvam AI BCP-47 TTS code if supported. */
export function getSarvamTtsLanguageCode(language?: string | null): string | null {
  if (!language) return null;
  const key = language.trim().toLowerCase();
  return SARVAM_TTS_LANGUAGE_MAP[key] ?? null;
}

/** Splits input text into TTS chunks <= maxChars at sentence or word boundaries. */
export function chunkTextForTts(text: string, maxChars: number): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const chunks: string[] = [];
  let remaining = cleaned;

  while (remaining.length > maxChars) {
    const slice = remaining.slice(0, maxChars);
    let splitIdx = Math.max(
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf('। '),
      slice.lastIndexOf(', ')
    );

    if (splitIdx < Math.floor(maxChars * 0.4)) {
      splitIdx = slice.lastIndexOf(' ');
    }
    if (splitIdx <= 0) {
      splitIdx = maxChars;
    } else if (slice[splitIdx] !== ' ') {
      splitIdx += 1;
    }

    const piece = remaining.slice(0, splitIdx).trim();
    if (piece) chunks.push(piece);
    remaining = remaining.slice(splitIdx).trim();
  }

  if (remaining) {
    chunks.push(remaining);
  }

  return chunks;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length && offset + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function findWavDataChunk(wav: Uint8Array): { headerEnd: number; dataLength: number } | null {
  if (wav.length < 44) return null;
  if (readAscii(wav, 0, 4) !== 'RIFF' || readAscii(wav, 8, 4) !== 'WAVE') {
    return null;
  }

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let offset = 12;

  while (offset + 8 <= wav.length) {
    const chunkId = readAscii(wav, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'data') {
      const headerEnd = offset + 8;
      const available = Math.min(chunkSize, wav.length - headerEnd);
      return { headerEnd, dataLength: available };
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  return null;
}

/** Combines multiple WAV audio chunks into a single valid RIFF WAV buffer. */
export function combineWavBuffers(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0];

  const firstInfo = findWavDataChunk(chunks[0]);
  if (!firstInfo) {
    return chunks[0];
  }

  const headerTemplate = chunks[0].slice(0, firstInfo.headerEnd);
  const pcmParts: Uint8Array[] = [
    chunks[0].slice(firstInfo.headerEnd, firstInfo.headerEnd + firstInfo.dataLength),
  ];

  for (let i = 1; i < chunks.length; i++) {
    const info = findWavDataChunk(chunks[i]);
    if (info) {
      pcmParts.push(chunks[i].slice(info.headerEnd, info.headerEnd + info.dataLength));
    }
  }

  const totalPcmBytes = pcmParts.reduce((sum, part) => sum + part.length, 0);
  const combined = new Uint8Array(headerTemplate.length + totalPcmBytes);
  combined.set(headerTemplate, 0);

  let writeOffset = headerTemplate.length;
  for (const part of pcmParts) {
    combined.set(part, writeOffset);
    writeOffset += part.length;
  }

  const view = new DataView(combined.buffer);
  view.setUint32(4, combined.length - 8, true);
  view.setUint32(headerTemplate.length - 4, totalPcmBytes, true);

  return combined;
}
