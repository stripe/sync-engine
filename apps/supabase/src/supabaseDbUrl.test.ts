import { describe, expect, it } from 'vitest'
import { buildPoolConfig } from '@stripe/sync-destination-postgres'
import { buildSupabasePoolConfig, normalizeSupabaseDbUrl } from './supabaseDbUrl.js'

const base = 'postgresql://postgres.ref:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres'

describe('normalizeSupabaseDbUrl', () => {
  it('upgrades sslmode=prefer to sslmode=require', () => {
    expect(normalizeSupabaseDbUrl(`${base}?sslmode=prefer`)).toBe(`${base}?sslmode=require`)
  })

  it('handles case-insensitive sslmode=PREFER and preserves other query params', () => {
    expect(normalizeSupabaseDbUrl(`${base}?pgbouncer=true&sslmode=PREFER&connect_timeout=10`)).toBe(
      `${base}?pgbouncer=true&sslmode=require&connect_timeout=10`
    )
  })

  it('leaves URLs without sslmode unchanged', () => {
    expect(normalizeSupabaseDbUrl(base)).toBe(base)
  })

  it('leaves other sslmode values unchanged', () => {
    expect(normalizeSupabaseDbUrl(`${base}?sslmode=disable`)).toBe(`${base}?sslmode=disable`)
    expect(normalizeSupabaseDbUrl(`${base}?sslmode=require`)).toBe(`${base}?sslmode=require`)
    expect(normalizeSupabaseDbUrl(`${base}?sslmode=verify-ca`)).toBe(`${base}?sslmode=verify-ca`)
    expect(normalizeSupabaseDbUrl(`${base}?sslmode=verify-full`)).toBe(
      `${base}?sslmode=verify-full`
    )
  })

  it('returns invalid URLs unchanged', () => {
    expect(normalizeSupabaseDbUrl('not-a-url')).toBe('not-a-url')
  })

  it('produces a URL accepted by destination-postgres buildPoolConfig', async () => {
    const normalized = normalizeSupabaseDbUrl(`${base}?sslmode=prefer`)
    const poolConfig = await buildPoolConfig({
      connection_string: normalized,
      schema: 'stripe',
      batch_size: 100,
    })

    expect(poolConfig.connectionString).toBe(base)
    expect(poolConfig.ssl).toEqual({ rejectUnauthorized: false })
  })
})

describe('buildSupabasePoolConfig', () => {
  it('maps sslmode=prefer to ssl:{rejectUnauthorized:false} and strips sslmode', () => {
    expect(buildSupabasePoolConfig(`${base}?sslmode=prefer`, 2)).toEqual({
      connectionString: base,
      ssl: { rejectUnauthorized: false },
      max: 2,
    })
  })

  it('preserves non-SSL query params while stripping ssl params', () => {
    expect(
      buildSupabasePoolConfig(`${base}?sslmode=prefer&connect_timeout=10&sslrootcert=/tmp/ca`, 1)
    ).toEqual({
      connectionString: `${base}?connect_timeout=10`,
      ssl: { rejectUnauthorized: false },
      max: 1,
    })
  })

  it('disables ssl when sslmode is absent or disable', () => {
    expect(buildSupabasePoolConfig(base, 2)).toEqual({
      connectionString: base,
      ssl: false,
      max: 2,
    })
    expect(buildSupabasePoolConfig(`${base}?sslmode=disable`, 2)).toEqual({
      connectionString: base,
      ssl: false,
      max: 2,
    })
  })

  it('supports verify-full and verify-ca', () => {
    expect(buildSupabasePoolConfig(`${base}?sslmode=verify-full`, 2)).toEqual({
      connectionString: base,
      ssl: { rejectUnauthorized: true },
      max: 2,
    })

    const verifyCa = buildSupabasePoolConfig(`${base}?sslmode=verify-ca`, 2)
    expect(verifyCa.connectionString).toBe(base)
    expect(verifyCa.max).toBe(2)
    expect(verifyCa.ssl).toMatchObject({ rejectUnauthorized: true })
    expect(
      typeof (verifyCa.ssl as { checkServerIdentity?: unknown }).checkServerIdentity
    ).toBe('function')
  })

  it('throws on unsupported sslmode values like allow', () => {
    expect(() => buildSupabasePoolConfig(`${base}?sslmode=allow`, 2)).toThrow(
      /Unsupported Postgres sslmode "allow"/
    )
  })
})
