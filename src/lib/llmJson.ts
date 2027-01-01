export function safeJsonStringify(value: unknown, fallback: string): string {
  try {
    return JSON.stringify(value);
  } catch {
    return fallback;
  }
}

export function extractAssistantText(response: unknown): string {
  const res = response as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ text?: string }> | null;
        reasoning?: string | null;
        reasoning_content?: string | null;
      };
    }>;
  };
  const message = res?.choices?.[0]?.message;
  if (!message) return '';

  if (typeof message.content === 'string' && message.content.trim()) {
    return message.content;
  }
  if (Array.isArray(message.content)) {
    const joined = message.content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();
    if (joined) return joined;
  }
  if (typeof message.reasoning === 'string' && message.reasoning.includes('{')) {
    return message.reasoning;
  }
  if (typeof message.reasoning_content === 'string' && message.reasoning_content.includes('{')) {
    return message.reasoning_content;
  }
  return '';
}

export function toStringArray(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (typeof item === 'number' || typeof item === 'boolean') return String(item);
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const candidate = obj.text ?? obj.item ?? obj.title ?? obj.description ?? obj.action;
          if (typeof candidate === 'string') return candidate.trim();
        }
        return '';
      })
      .filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/\r?\n|;\s+/)
      .map((s) => s.replace(/^[-*•\d.)]+\s*/, '').trim())
      .filter(Boolean);
  }
  return undefined;
}

export function extractJsonPayload(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  if (candidate.startsWith('{') && candidate.endsWith('}')) {
    return candidate;
  }
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

/**
 * Repairs common non-strict LLM JSON quirks (trailing commas before `}`/`]`,
 * unescaped control chars inside strings, single-line comments, unquoted keys,
 * and unclosed delimiters from token truncation) without altering valid strings.
 */
export function repairJsonString(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  const stack: string[] = [];

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      out += ch;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    // Strip JS-style // comments outside strings
    if (ch === '/' && input[i + 1] === '/') {
      while (i < input.length && input[i] !== '\n') {
        i++;
      }
      if (i < input.length) out += '\n';
      continue;
    }

    // Drop trailing commas before } or ]
    if (ch === ',') {
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j])) {
        j++;
      }
      if (input[j] === '}' || input[j] === ']') {
        continue;
      }
    }

    if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if ((ch === '}' || ch === ']') && stack.length > 0 && stack[stack.length - 1] === ch) {
      stack.pop();
    }

    out += ch;
  }

  const withQuotedKeys = out.replace(
    /([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/g,
    '$1"$2"$3'
  );

  let balanced = withQuotedKeys;
  if (inString) {
    balanced += '"';
  }
  while (stack.length > 0) {
    balanced += stack.pop();
  }

  return balanced;
}

export function parseJsonResilient(rawText: string): unknown {
  const payload = extractJsonPayload(rawText);
  try {
    return JSON.parse(payload);
  } catch {
    const repaired = repairJsonString(payload);
    return JSON.parse(repaired);
  }
}
