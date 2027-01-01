import dns from 'node:dns';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { createClient, type Client } from '@libsql/client';
import { getEnvVar, requireEnvVar } from '@/lib/env';

// Prefer IPv4 DNS results first on dual-stack Windows/Node environments to avoid
// 10s Undici connect timeouts when IPv6 routing to remote Turso endpoints stalls.
try {
    dns.setDefaultResultOrder('ipv4first');
} catch {
    // Safe no-op in runtimes where dns.setDefaultResultOrder is unavailable
}

let cachedClient: Client | null = null;
let cachedDb: LibSQLDatabase | null = null;
let schemaReadyPromise: Promise<void> | null = null;

const ADDITIVE_AUDIT_HISTORY_COLUMNS = [
    { name: 'raw_transcript', ddl: 'ALTER TABLE audit_history ADD COLUMN raw_transcript TEXT' },
    { name: 'detected_languages', ddl: 'ALTER TABLE audit_history ADD COLUMN detected_languages TEXT' },
    { name: 'speaker_segments', ddl: 'ALTER TABLE audit_history ADD COLUMN speaker_segments TEXT' },
    { name: 'speaker_count', ddl: 'ALTER TABLE audit_history ADD COLUMN speaker_count INTEGER' },
    { name: 'turns_json', ddl: 'ALTER TABLE audit_history ADD COLUMN turns_json TEXT' },
    { name: 'flowchart_mermaid', ddl: 'ALTER TABLE audit_history ADD COLUMN flowchart_mermaid TEXT' },
    { name: 'action_item_meta', ddl: 'ALTER TABLE audit_history ADD COLUMN action_item_meta TEXT' },
    { name: 'visualization_spec', ddl: 'ALTER TABLE audit_history ADD COLUMN visualization_spec TEXT' },
    { name: 'provider_used', ddl: 'ALTER TABLE audit_history ADD COLUMN provider_used TEXT' },
    { name: 'model_used', ddl: 'ALTER TABLE audit_history ADD COLUMN model_used TEXT' },
    { name: 'was_auto_routed', ddl: 'ALTER TABLE audit_history ADD COLUMN was_auto_routed INTEGER' },
    { name: 'original_model_requested', ddl: 'ALTER TABLE audit_history ADD COLUMN original_model_requested TEXT' },
    { name: 'auto_route_reason', ddl: 'ALTER TABLE audit_history ADD COLUMN auto_route_reason TEXT' },
] as const;

const TRANSIENT_NETWORK_CODES = new Set([
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_BODY_TIMEOUT',
    'UND_ERR_SOCKET',
    'ETIMEDOUT',
    'ECONNRESET',
    'ECONNREFUSED',
    'EAI_AGAIN',
    'ENOTFOUND',
    'SQLITE_BUSY',
]);

/** Returns true when an error (or nested cause) reflects a transient Turso/network failure. */
export function isTransientDbError(error: unknown): boolean {
    let current: unknown = error;
    for (let depth = 0; depth < 6 && current; depth++) {
        if (typeof current === 'object') {
            const errObj = current as { code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
            const code = typeof errObj.code === 'string' ? errObj.code : '';
            const name = typeof errObj.name === 'string' ? errObj.name : '';
            const message = typeof errObj.message === 'string' ? errObj.message.toLowerCase() : '';

            if (
                TRANSIENT_NETWORK_CODES.has(code) ||
                name === 'ConnectTimeoutError' ||
                message.includes('connect timeout') ||
                message.includes('fetch failed') ||
                message.includes('sqlite_busy') ||
                message.includes('econnreset')
            ) {
                return true;
            }
            current = errObj.cause;
        } else {
            break;
        }
    }
    return false;
}

/** Retries a Turso/Drizzle database operation on transient TCP/connect/busy failures. */
export async function withDbRetry<T>(
    operation: () => Promise<T>,
    maxAttempts = 3,
    baseDelayMs = 500
): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await operation();
        } catch (error) {
            lastError = error;
            if (attempt >= maxAttempts || !isTransientDbError(error)) {
                throw error;
            }
            await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt));
        }
    }
    throw lastError;
}

/**
 * Custom fetch passed to `@libsql/client` that retries transient connection timeouts
 * cleanly by buffering any Request body before each attempt.
 */
async function resilientTursoFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    let bufferedBody: ArrayBuffer | undefined;
    let url = '';
    let method = init?.method || 'GET';
    let headers: HeadersInit | undefined = init?.headers;

    if (typeof Request !== 'undefined' && input instanceof Request) {
        url = input.url;
        method = input.method;
        headers = input.headers;
        if (method !== 'GET' && method !== 'HEAD') {
            bufferedBody = await input.clone().arrayBuffer();
        }
    } else {
        url = String(input);
    }

    const maxFetchAttempts = 3;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxFetchAttempts; attempt++) {
        try {
            const requestInit: RequestInit = {
                ...init,
                method,
                headers,
                ...(bufferedBody !== undefined ? { body: bufferedBody } : {}),
            };
            return await globalThis.fetch(url, requestInit);
        } catch (error) {
            lastError = error;
            if (attempt >= maxFetchAttempts || !isTransientDbError(error)) {
                throw error;
            }
            await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
        }
    }

    throw lastError;
}

function getClient(): Client {
    if (cachedClient) return cachedClient;

    const url = requireEnvVar('TURSO_DATABASE_URL', 'e.g. libsql://your-db.turso.io or file:local.db');
    const authToken = getEnvVar('TURSO_AUTH_TOKEN');

    cachedClient = createClient({
        url,
        ...(authToken ? { authToken } : {}),
        ...(url.startsWith('http') || url.startsWith('libsql') ? { fetch: resilientTursoFetch } : {}),
    });

    return cachedClient;
}

/** Lazily initializes and returns the Drizzle libSQL database client on first use. */
export function getDb(): LibSQLDatabase {
    if (cachedDb) return cachedDb;

    cachedDb = drizzle(getClient());
    return cachedDb;
}

/**
 * Idempotently ensures additive nullable columns exist on `audit_history` in Turso/SQLite
 * without modifying or dropping existing rows. Runs at most once per server instance.
 */
export async function ensureSchemaReady(): Promise<void> {
    if (schemaReadyPromise) {
        return schemaReadyPromise;
    }

    schemaReadyPromise = withDbRetry(async () => {
        const client = getClient();
        const tableInfo = await client.execute('PRAGMA table_info(audit_history)');
        if (!tableInfo.rows.length) {
            return;
        }

        const existingColumns = new Set(
            tableInfo.rows.map((row) => String(row.name ?? '')).filter(Boolean)
        );

        for (const col of ADDITIVE_AUDIT_HISTORY_COLUMNS) {
            if (!existingColumns.has(col.name)) {
                await client.execute(col.ddl);
            }
        }

        await client.execute(
            'CREATE INDEX IF NOT EXISTS idx_audit_history_user_created ON audit_history (user_id, created_at DESC)'
        );
    }).catch((err) => {
        schemaReadyPromise = null;
        throw err;
    });

    return schemaReadyPromise;
}

export const db: LibSQLDatabase = new Proxy({} as LibSQLDatabase, {
    get(_target, prop) {
        const instance = getDb();
        const value = Reflect.get(instance, prop, instance);
        return typeof value === 'function' ? value.bind(instance) : value;
    },
});
