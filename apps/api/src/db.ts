import pg from "pg";

const { Pool } = pg;

export type PoolClient = pg.PoolClient;

function resolveSslConfig(databaseUrl: string): pg.PoolConfig["ssl"] {
  const explicit = process.env.DATABASE_SSL?.trim().toLowerCase();
  if (explicit === "false" || explicit === "0") {
    return false;
  }
  if (explicit === "true" || explicit === "1") {
    return {
      rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === "true",
    };
  }

  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "postgres";
    if (isLocal) {
      return false;
    }
    return {
      rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === "true",
    };
  } catch {
    return false;
  }
}

let poolInstance: pg.Pool | null = null;

export function getPool(): pg.Pool | null {
  if (poolInstance) {
    return poolInstance;
  }
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    return null;
  }

  poolInstance = new Pool({
    connectionString: databaseUrl,
    ssl: resolveSslConfig(databaseUrl),
    max: Number(process.env.DATABASE_POOL_MAX || 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  poolInstance.on("error", (err) => {
    console.error("[db] Unexpected PostgreSQL pool error:", err.message);
  });

  return poolInstance;
}

export interface DbHealthStatus {
  configured: boolean;
  connected: boolean;
  database?: string;
  latencyMs?: number;
  error?: string;
}

export async function checkDbHealth(): Promise<DbHealthStatus> {
  const pool = getPool();
  if (!pool) {
    return {
      configured: false,
      connected: false,
      error: "DATABASE_URL is not configured",
    };
  }

  const startedAt = Date.now();
  try {
    const result = await pool.query<{ database: string }>(
      "SELECT current_database() AS database"
    );
    return {
      configured: true,
      connected: true,
      database: result.rows[0]?.database,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : "Unknown database error",
    };
  }
}

/**
 * Runs a callback inside a transaction scoped to a single tenant via PostgreSQL RLS
 * (`set_config('app.current_tenant_id', ..., true)` is transaction-local and works
 * with both Supabase Transaction Pooler and Session Pooler).
 */
export async function withTenant<T>(
  tenantId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const pool = getPool();
  if (!pool) {
    throw new Error("DATABASE_URL is not configured");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    const toClose = poolInstance;
    poolInstance = null;
    await toClose.end();
  }
}

/**
 * Applies idempotent additive schema updates on boot so both Local Docker
 * and Supabase Cloud DB stay in sync without manual ALTER TABLE steps.
 */
export async function ensureSchemaMigrations(): Promise<void> {
  const pool = getPool();
  if (!pool) return;
  try {
    await pool.query(
      "ALTER TABLE properties ADD COLUMN IF NOT EXISTS drive_folder_url TEXT"
    );
    await pool.query(
      "CREATE INDEX IF NOT EXISTS idx_property_media_prop ON property_media(property_id, sort_order, created_at)"
    );
  } catch (err) {
    console.warn(
      "[db] Schema migration check skipped:",
      err instanceof Error ? err.message : err
    );
  }
}
