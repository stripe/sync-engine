import { describe, expect, it, vi, beforeEach } from 'vitest'

const mockClientCtor = vi.fn()
const mockConnect = vi.fn()
const mockEnd = vi.fn()
const mockQuery = vi.fn()

vi.mock('pg', () => ({
  Client: class MockClient {
    constructor(config: unknown) {
      mockClientCtor(config)
    }
    connect = mockConnect
    query = mockQuery
    end = mockEnd
  },
}))

import { runMigrationsFromContent } from './migrate.js'

describe('runMigrationsFromContent', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockConnect.mockRejectedValue(new Error('stop-after-connect'))
    mockEnd.mockResolvedValue(undefined)
  })

  it('strips sslmode from connectionString so pg does not overwrite explicit ssl config', async () => {
    await expect(
      runMigrationsFromContent(
        {
          databaseUrl: 'postgres://user:pass@host:5432/mydb?sslmode=require&connect_timeout=5',
          schemaName: 'stripe',
        },
        []
      )
    ).rejects.toThrow('stop-after-connect')

    expect(mockClientCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionString: 'postgres://user:pass@host:5432/mydb?connect_timeout=5',
        ssl: { rejectUnauthorized: false },
      })
    )
  })
})

describe('runMigrationsFromContent schema reset', () => {
  const migrations = [{ name: '0000_initial_migration.sql', sql: 'select 1' }]

  // Simulates a database whose _migrations table holds the given rows.
  function mockDatabase(appliedMigrations: { id: number; name: string; hash: string }[]) {
    const queries: string[] = []
    mockQuery.mockImplementation(async (text: string, params?: unknown[]) => {
      queries.push(text)
      if (text.includes('information_schema.tables')) {
        return { rows: [{ exists: params?.[1] === '_migrations' }] }
      }
      if (text.includes('SELECT COUNT(*)')) {
        return { rows: [{ count: String(appliedMigrations.length) }] }
      }
      if (text.includes('SELECT id, name, hash')) {
        return { rows: appliedMigrations }
      }
      return { rows: [] }
    })
    return queries
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockConnect.mockResolvedValue(undefined)
    mockEnd.mockResolvedValue(undefined)
  })

  it('refuses to drop the schema when the initial migration differs and allowSchemaReset is false', async () => {
    const queries = mockDatabase([
      { id: 0, name: 'initial_migration', hash: 'from-another-version' },
    ])

    await expect(
      runMigrationsFromContent(
        { databaseUrl: 'postgres://localhost/db', schemaName: 'stripe', allowSchemaReset: false },
        migrations
      )
    ).rejects.toThrow('Refusing to drop and recreate schema "stripe"')

    expect(queries.some((query) => query.includes('DROP SCHEMA'))).toBe(false)
  })

  it('refuses to drop the schema when the migrations table is empty and allowSchemaReset is false', async () => {
    const queries = mockDatabase([])

    await expect(
      runMigrationsFromContent(
        { databaseUrl: 'postgres://localhost/db', schemaName: 'stripe', allowSchemaReset: false },
        migrations
      )
    ).rejects.toThrow('the _migrations table is empty')

    expect(queries.some((query) => query.includes('DROP SCHEMA'))).toBe(false)
  })

  it('still resets the schema by default when the initial migration differs', async () => {
    const queries = mockDatabase([
      { id: 0, name: 'initial_migration', hash: 'from-another-version' },
    ])

    await runMigrationsFromContent(
      { databaseUrl: 'postgres://localhost/db', schemaName: 'stripe' },
      migrations
    )

    expect(queries).toContain('DROP SCHEMA IF EXISTS "stripe" CASCADE')
  })
})
