import { describe, expect, it, vi, beforeEach } from 'vitest'

const mockClientCtor = vi.fn()
const mockConnect = vi.fn()
const mockEnd = vi.fn()

vi.mock('pg', () => ({
  Client: class MockClient {
    constructor(config: unknown) {
      mockClientCtor(config)
    }
    connect = mockConnect
    query = vi.fn()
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
