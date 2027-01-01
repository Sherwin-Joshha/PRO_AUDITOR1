export const SAME_AS_INPUT_LANGUAGE = 'Same as Input Language';

export const BASE_OUTPUT_LANGUAGES = [
  'English',
  'Hindi',
  'Kannada',
  'Telugu',
  'Tamil',
  'Malayalam',
  'French',
  'Mandarin',
  'Korean',
  'Spanish',
  'German',
] as const;

const LANGUAGE_CODE_MAP: Record<string, string> = {
  en: 'English',
  'en-in': 'English',
  'en-us': 'English',
  'en-gb': 'English',
  english: 'English',
  hi: 'Hindi',
  'hi-in': 'Hindi',
  hindi: 'Hindi',
  kn: 'Kannada',
  'kn-in': 'Kannada',
  kannada: 'Kannada',
  te: 'Telugu',
  'te-in': 'Telugu',
  telugu: 'Telugu',
  ta: 'Tamil',
  'ta-in': 'Tamil',
  tamil: 'Tamil',
  ml: 'Malayalam',
  'ml-in': 'Malayalam',
  malayalam: 'Malayalam',
  bn: 'Bengali',
  'bn-in': 'Bengali',
  bengali: 'Bengali',
  mr: 'Marathi',
  'mr-in': 'Marathi',
  marathi: 'Marathi',
  gu: 'Gujarati',
  'gu-in': 'Gujarati',
  gujarati: 'Gujarati',
  pa: 'Punjabi',
  'pa-in': 'Punjabi',
  punjabi: 'Punjabi',
  od: 'Odia',
  or: 'Odia',
  'or-in': 'Odia',
  odia: 'Odia',
  fr: 'French',
  'fr-fr': 'French',
  french: 'French',
  zh: 'Mandarin',
  'zh-cn': 'Mandarin',
  'zh-tw': 'Mandarin',
  mandarin: 'Mandarin',
  chinese: 'Mandarin',
  ko: 'Korean',
  'ko-kr': 'Korean',
  korean: 'Korean',
  es: 'Spanish',
  'es-es': 'Spanish',
  spanish: 'Spanish',
  de: 'German',
  'de-de': 'German',
  german: 'German',
  ja: 'Japanese',
  japanese: 'Japanese',
  ar: 'Arabic',
  arabic: 'Arabic',
};

const SCRIPT_RULES: ReadonlyArray<{ language: string; pattern: RegExp }> = [
  { language: 'Hindi', pattern: /[\u0900-\u097F]/g },
  { language: 'Kannada', pattern: /[\u0C80-\u0CFF]/g },
  { language: 'Telugu', pattern: /[\u0C00-\u0C7F]/g },
  { language: 'Tamil', pattern: /[\u0B80-\u0BFF]/g },
  { language: 'Malayalam', pattern: /[\u0D00-\u0D7F]/g },
  { language: 'Bengali', pattern: /[\u0980-\u09FF]/g },
  { language: 'Gujarati', pattern: /[\u0A80-\u0AFF]/g },
  { language: 'Punjabi', pattern: /[\u0A00-\u0A7F]/g },
  { language: 'Odia', pattern: /[\u0B00-\u0B7F]/g },
  { language: 'Korean', pattern: /[\uAC00-\uD7AF\u1100-\u11FF]/g },
  { language: 'Mandarin', pattern: /[\u4E00-\u9FFF]/g },
  { language: 'Arabic', pattern: /[\u0600-\u06FF]/g },
];

export interface LanguageDetectionResult {
  detectedLanguages: string[];
  isMixedLanguage: boolean;
}

/** Normalizes a BCP-47 tag, ISO-639-1 code, or language name to a readable label. */
export function normalizeLanguageName(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'unknown' || lower === 'auto') return null;
  if (LANGUAGE_CODE_MAP[lower]) {
    return LANGUAGE_CODE_MAP[lower];
  }
  const base = lower.split(/[-_]/)[0];
  if (LANGUAGE_CODE_MAP[base]) {
    return LANGUAGE_CODE_MAP[base];
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

const ROMANIZED_LANGUAGE_MARKERS: ReadonlyArray<{
  language: string;
  tokens: ReadonlySet<string>;
  strongTokens?: ReadonlySet<string>;
}> = [
  {
    language: 'Hindi',
    tokens: new Set([
      'abhi', 'tak', 'nahi', 'nahin', 'hue', 'hain', 'hai', 'hoon', 'kya', 'kyun',
      'kyunki', 'kaise', 'karo', 'karna', 'karke', 'karta', 'karti', 'karte', 'aap',
      'hum', 'tum', 'mera', 'meri', 'mere', 'yeh', 'woh', 'bhi', 'lekin', 'aur',
      'theek', 'thik', 'namaste', 'kal', 'aaj', 'baad', 'pehle', 'chahiye', 'hoga',
      'hogaya', 'gaya', 'raha', 'rahi', 'kuch', 'haan', 'hanji', 'accha', 'achha',
      'bhai', 'yaar', 'baat', 'kaam', 'batao', 'dekho', 'suno', 'chalo', 'samjhe',
      'bilkul', 'zaroor', 'shukriya', 'dhanyawad', 'mujhe', 'tumhe', 'unhe', 'iske',
    ]),
    strongTokens: new Set([
      'nahi', 'nahin', 'kyunki', 'chahiye', 'namaste', 'shukriya', 'dhanyawad',
      'hogaya', 'karta', 'karti', 'batao', 'dekho', 'samjhe',
    ]),
  },
  {
    language: 'Kannada',
    tokens: new Set([
      'ivathu', 'ivattu', 'sainkala', 'gantege', 'nanna', 'namma', 'nam', 'manege',
      'manega', 'baa', 'alli', 'illi', 'illa', 'ide', 'aagide', 'maadi', 'madi',
      'beku', 'naale', 'olage', 'svapla', 'swalpa', 'hegiddira', 'chennagide',
      'houdu', 'yenu', 'yaake', 'yelli', 'nimma', 'hogona', 'banni', 'madbeku',
    ]),
    strongTokens: new Set([
      'ivathu', 'ivattu', 'sainkala', 'gantege', 'manege', 'manega', 'hegiddira',
      'chennagide', 'madbeku', 'aagide', 'hogona',
    ]),
  },
  {
    language: 'Tamil',
    tokens: new Set([
      'vanakkam', 'epdi', 'eppadi', 'irukkinga', 'irukku', 'illai', 'illa', 'naan',
      'namma', 'unga', 'inga', 'anga', 'pannunga', 'pannalam', 'venum', 'vendaam',
      'innaiku', 'naalaiku', 'romba', 'nalla', 'seri', 'vaanga', 'ponga',
    ]),
    strongTokens: new Set([
      'vanakkam', 'irukkinga', 'pannunga', 'pannalam', 'innaiku', 'naalaiku', 'vendaam',
    ]),
  },
  {
    language: 'Malayalam',
    tokens: new Set([
      'namaskaram', 'engane', 'undu', 'illa', 'njan', 'nammal', 'ningal', 'ivide',
      'avide', 'cheyyam', 'cheyyuka', 'venam', 'venda', 'innu', 'naale', 'valare',
      'nannayi', 'sheri', 'varoo', 'pokaam',
    ]),
    strongTokens: new Set([
      'namaskaram', 'engane', 'cheyyam', 'cheyyuka', 'nannayi', 'pokaam',
    ]),
  },
  {
    language: 'Telugu',
    tokens: new Set([
      'namaskaram', 'ela', 'unnaru', 'undi', 'ledu', 'nenu', 'manam', 'meeru',
      'ikkada', 'akkada', 'cheyandi', 'cheyyali', 'kavali', 'vaddu', 'ivala', 'repu',
      'chala', 'bagundi', 'sari', 'randi', 'vellandi',
    ]),
    strongTokens: new Set([
      'unnaru', 'cheyandi', 'cheyyali', 'bagundi', 'vellandi',
    ]),
  },
];

/** Strips `[User Preferences: ...]` and `Speaker [N]` / `Speaker N` prefixes cleanly. */
export function stripSpeakerLabels(text: string): string {
  return text
    .replace(/^\[User Preferences:[^\]]*\]\s*/gim, '')
    .replace(
      /^[ \t]*Speaker\s+(?:\[\d+\]|\d+)(?:\s*\([^)]+\))?(?:\s*\[[^\]]+\])?\s*:\s*/gim,
      ''
    );
}

/** Detects Romanized Indic language tokens (Hinglish, Kanglish, Tanglish, Manglish, Telugu). */
export function detectRomanizedIndicLanguages(text: string): {
  languages: string[];
  hasEnglishTokens: boolean;
} {
  const words = stripSpeakerLabels(text)
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);

  if (words.length === 0) {
    return { languages: [], hasEnglishTokens: false };
  }

  const matchedLangs: string[] = [];
  const allIndicTokenHits = new Set<string>();

  for (const rule of ROMANIZED_LANGUAGE_MARKERS) {
    let hits = 0;
    let strongHits = 0;
    for (const w of words) {
      if (rule.tokens.has(w)) {
        hits++;
        allIndicTokenHits.add(w);
        if (rule.strongTokens?.has(w)) {
          strongHits++;
        }
      }
    }
    if (hits >= 2 || strongHits >= 1) {
      matchedLangs.push(rule.language);
    }
  }

  const nonIndicEnglishLike = words.filter(
    (w) => w.length >= 2 && !allIndicTokenHits.has(w)
  );
  // Require strong English prose presence when paired with Romanized Indic tokens
  const hasEnglishTokens = nonIndicEnglishLike.length >= 2;

  return { languages: matchedLangs, hasEnglishTokens };
}

/**
 * Detects spoken/written language(s) from text scripts and an optional ASR primary-language hint,
 * identifying code-mixed transcripts such as Indic + English.
 */
export function detectLanguagesFromText(
  text: string,
  primaryHint?: string | null
): LanguageDetectionResult {
  const detected: string[] = [];
  const addLang = (lang: string | null) => {
    if (lang && !detected.includes(lang)) {
      detected.push(lang);
    }
  };

  const normalizedHint = normalizeLanguageName(primaryHint);
  const trimmed = stripSpeakerLabels(text).trim();

  if (!trimmed) {
    addLang(normalizedHint);
    return {
      detectedLanguages: detected,
      isMixedLanguage: detected.length > 1,
    };
  }

  let hasNonLatinScript = false;
  for (const rule of SCRIPT_RULES) {
    const matches = trimmed.match(rule.pattern);
    if (matches && matches.length > 0) {
      hasNonLatinScript = true;
      // Preserve Marathi/Konkani/Nepali hint when Devanagari script is detected.
      if (
        rule.language === 'Hindi' &&
        normalizedHint &&
        ['Marathi', 'Nepali', 'Konkani'].includes(normalizedHint)
      ) {
        addLang(normalizedHint);
      } else {
        addLang(rule.language);
      }
    }
  }

  // Check for meaningful Latin/English tokens in code-mixed or purely Latin text.
  const latinWords = trimmed.match(/\b[A-Za-z]{2,}\b/g) || [];
  if (hasNonLatinScript) {
    if (latinWords.length >= 1) {
      addLang('English');
    }
    if (normalizedHint && !detected.includes(normalizedHint)) {
      detected.unshift(normalizedHint);
    }
  } else if (latinWords.length > 0) {
    // Check common non-English Latin-script diacritics/markers when no ASR hint overrides.
    const romanizedCheck = detectRomanizedIndicLanguages(trimmed);
    if (romanizedCheck.languages.length > 0) {
      for (const rl of romanizedCheck.languages) {
        addLang(rl);
      }
      if (normalizedHint && normalizedHint !== 'English' && !detected.includes(normalizedHint)) {
        detected.unshift(normalizedHint);
      }
      if (romanizedCheck.hasEnglishTokens || normalizedHint === 'English') {
        addLang('English');
      }
    } else if (normalizedHint) {
      addLang(normalizedHint);
      if (normalizedHint !== 'English' && latinWords.length >= 3) {
        addLang('English');
      }
    } else if (/[äöüßÄÖÜ]/.test(trimmed)) {
      addLang('German');
    } else if (/[ñ¿¡]/i.test(trimmed)) {
      addLang('Spanish');
    } else if (/[éèêëàâçîïôûù]/i.test(trimmed)) {
      addLang('French');
    } else {
      addLang('English');
    }
  } else {
    addLang(normalizedHint);
  }

  if (detected.length === 0 && trimmed.length > 0) {
    addLang(normalizedHint || 'English');
  }

  return {
    detectedLanguages: detected,
    isMixedLanguage: detected.length > 1,
  };
}

/** Merges multiple language lists into a deduplicated, normalized array. */
export function mergeDetectedLanguages(
  ...lists: Array<ReadonlyArray<string> | null | undefined>
): LanguageDetectionResult {
  const merged: string[] = [];
  for (const list of lists) {
    if (!list) continue;
    for (const item of list) {
      const normalized = normalizeLanguageName(item);
      if (normalized && !merged.includes(normalized)) {
        merged.push(normalized);
      }
    }
  }
  return {
    detectedLanguages: merged,
    isMixedLanguage: merged.length > 1,
  };
}
