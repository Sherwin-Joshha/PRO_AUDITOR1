/** Error thrown when a required environment variable is missing or unconfigured. */
export class EnvConfigError extends Error {
  constructor(public readonly variableName: string, message?: string) {
    super(
      message ||
        `Missing required environment variable: ${variableName}. Please configure it in .env.local.`
    );
    this.name = 'EnvConfigError';
  }
}

/** Returns a trimmed environment variable if configured and non-placeholder, otherwise null. */
export function getEnvVar(name: string): string | null {
  const value = process.env[name]?.trim();
  if (!value || value === 'placeholder') {
    return null;
  }
  return value;
}

/** Returns a configured environment variable or throws EnvConfigError. */
export function requireEnvVar(name: string, hint?: string): string {
  const value = getEnvVar(name);
  if (!value) {
    const suffix = hint ? ` (${hint})` : '';
    throw new EnvConfigError(
      name,
      `Missing required environment variable ${name}${suffix}. Please set it in .env.local.`
    );
  }
  return value;
}
