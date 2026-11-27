/**
 * Normalize Supabase's runtime-injected `SUPABASE_DB_URL` for `@stripe/sync-util-postgres`
 * and `pg`.
 *
 * Hosted Supabase Edge Functions inject `SUPABASE_DB_URL` with `sslmode=prefer`.
 * `@stripe/sync-util-postgres` intentionally rejects `sslmode=prefer` because `pg`
 * cannot perform libpq's SSL-with-plaintext-fallback negotiation. Hosted Supabase
 * Postgres always supports TLS, so upgrading `sslmode=prefer` to `sslmode=require`
 * encrypts the connection without requiring a custom CA bundle.
 */
export function normalizeSupabaseDbUrl(dbUrl: string): string {
  try {
    const url = new URL(dbUrl)
    if (url.searchParams.get('sslmode')?.toLowerCase() === 'prefer') {
      url.searchParams.set('sslmode', 'require')
      return url.toString()
    }
    return dbUrl
  } catch {
    return dbUrl
  }
}

export interface SupabasePoolConfig {
  connectionString: string
  ssl: boolean | { rejectUnauthorized: boolean; checkServerIdentity?: () => undefined }
  max: number
}

/**
 * Build a `pg.Pool` config from `SUPABASE_DB_URL` with SSL query params stripped
 * so `pg-connection-string` does not overwrite the explicit `ssl` option.
 */
export function buildSupabasePoolConfig(rawDbUrl: string, max: number): SupabasePoolConfig {
  const normalized = normalizeSupabaseDbUrl(rawDbUrl)
  try {
    const url = new URL(normalized)
    const sslmode = url.searchParams.get('sslmode')
    for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey']) {
      url.searchParams.delete(key)
    }

    let ssl: SupabasePoolConfig['ssl']
    if (sslmode === null || sslmode === 'disable') {
      ssl = false
    } else if (sslmode === 'require') {
      ssl = { rejectUnauthorized: false }
    } else if (sslmode === 'verify-full') {
      ssl = { rejectUnauthorized: true }
    } else if (sslmode === 'verify-ca') {
      ssl = { rejectUnauthorized: true, checkServerIdentity: () => undefined }
    } else {
      throw new Error(
        `Unsupported Postgres sslmode "${sslmode}". Use disable, require, verify-ca, or verify-full.`
      )
    }

    return { connectionString: url.toString(), ssl, max }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Unsupported Postgres sslmode')) {
      throw err
    }
    return { connectionString: normalized, ssl: false, max }
  }
}
