import { beforeEach, describe, expect, it, vi } from 'vitest'

const createEngine = vi.fn()
const createRemoteEngine = vi.fn()
const render = vi.fn(() => ({
  rerender: vi.fn(),
  unmount: vi.fn(),
}))

vi.mock('../lib/index.js', () => ({
  createEngine,
  createRemoteEngine,
}))

vi.mock('../cli/source-config-cache.js', () => ({
  applyControlToPipeline: vi.fn((pipeline) => pipeline),
}))

vi.mock('@stripe/sync-logger/progress', () => ({
  ProgressView: () => null,
  formatProgress: vi.fn(() => 'progress'),
}))

vi.mock('ink', () => ({
  render,
}))

describe('sync cli', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()

    const localEngine = {
      pipeline_setup: async function* () {},
      pipeline_sync: async function* () {
        yield {
          type: 'eof',
          eof: {
            run_progress: {
              started_at: new Date().toISOString(),
              elapsed_ms: 1,
              global_state_count: 0,
              derived: { status: 'completed' },
              streams: {},
            },
          },
        }
      },
    }
    createEngine.mockResolvedValue(localEngine)
    createRemoteEngine.mockReturnValue(localEngine)
  })

  it('runs against an in-process engine by default', async () => {
    const { createSyncCmd } = await import('../cli/sync.js')
    const resolver = { resolveSource: vi.fn(), resolveDestination: vi.fn() }
    const command = createSyncCmd(Promise.resolve(resolver as never))

    await command.run?.({
      args: {
        'stripe-api-key': 'sk_test_123',
        'postgres-url': 'postgresql://localhost/test',
        'postgres-schema': 'public',
        plain: true,
      } as never,
    })

    expect(createEngine).toHaveBeenCalledWith(resolver)
    expect(createRemoteEngine).not.toHaveBeenCalled()
  })

  it('uses a remote engine only when engine-url is provided', async () => {
    const { createSyncCmd } = await import('../cli/sync.js')
    const resolver = { resolveSource: vi.fn(), resolveDestination: vi.fn() }
    const command = createSyncCmd(Promise.resolve(resolver as never))

    await command.run?.({
      args: {
        'stripe-api-key': 'sk_test_123',
        'postgres-url': 'postgresql://localhost/test',
        'postgres-schema': 'public',
        plain: true,
        'engine-url': 'http://localhost:4010',
      } as never,
    })

    expect(createRemoteEngine).toHaveBeenCalledWith('http://localhost:4010')
    expect(createEngine).not.toHaveBeenCalled()
  })

  it('does not pass unrecognized port field to postgres destination config', async () => {
    const setupSpy = vi.fn(async function* () {})
    const syncSpy = vi.fn(async function* () {
      yield {
        type: 'eof',
        eof: {
          run_progress: {
            started_at: new Date().toISOString(),
            elapsed_ms: 1,
            global_state_count: 0,
            derived: { status: 'completed' },
            streams: {},
          },
        },
      }
    })
    createEngine.mockResolvedValue({ pipeline_setup: setupSpy, pipeline_sync: syncSpy })

    const { createSyncCmd } = await import('../cli/sync.js')
    const resolver = { resolveSource: vi.fn(), resolveDestination: vi.fn() }
    const command = createSyncCmd(Promise.resolve(resolver as never))

    await command.run?.({
      args: {
        'stripe-api-key': 'sk_test_123',
        'postgres-url': 'postgresql://localhost/test',
        'postgres-schema': 'stripe',
        'stripe-rate-limit': '15',
        'backfill-limit': '100',
        'time-limit': '30',
        streams: 'customers, invoices',
        plain: true,
      } as never,
    })

    const pipeline = setupSpy.mock.calls[0]?.[0]
    expect(pipeline.destination).toEqual({
      type: 'postgres',
      postgres: { url: 'postgresql://localhost/test', schema: 'stripe' },
    })
    expect(pipeline.source.stripe).toMatchObject({
      api_key: 'sk_test_123',
      rate_limit: 15,
      backfill_limit: 100,
    })
    expect(pipeline.streams).toEqual([{ name: 'customers' }, { name: 'invoices' }])
  })

  it('validates numeric, url, and streams flags cleanly before running', async () => {
    const { createSyncCmd } = await import('../cli/sync.js')
    const resolver = { resolveSource: vi.fn(), resolveDestination: vi.fn() }
    const command = createSyncCmd(Promise.resolve(resolver as never))
    const baseArgs = {
      'stripe-api-key': 'sk_test_123',
      'postgres-url': 'postgresql://localhost/test',
      'postgres-schema': 'public',
      plain: true,
    }

    await expect(
      command.run?.({ args: { ...baseArgs, 'postgres-url': 'not-a-url' } as never })
    ).rejects.toThrow(/Invalid --postgres-url/)

    await expect(
      command.run?.({ args: { ...baseArgs, 'stripe-rate-limit': 'abc' } as never })
    ).rejects.toThrow(/Invalid --stripe-rate-limit/)

    await expect(
      command.run?.({ args: { ...baseArgs, 'backfill-limit': '0' } as never })
    ).rejects.toThrow(/Invalid --backfill-limit/)

    await expect(
      command.run?.({ args: { ...baseArgs, 'time-limit': '-5' } as never })
    ).rejects.toThrow(/Invalid --time-limit/)

    await expect(
      command.run?.({ args: { ...baseArgs, streams: ' , , ' } as never })
    ).rejects.toThrow(/Invalid --streams/)

    await expect(
      command.run?.({ args: { ...baseArgs, 'engine-url': 'not-a-url' } as never })
    ).rejects.toThrow(/Invalid --engine-url/)

    expect(createEngine).not.toHaveBeenCalled()
    expect(createRemoteEngine).not.toHaveBeenCalled()
  })

  it('throttles plain mode progress and passes lastRenderedProgress as prev', async () => {
    const { formatProgress } = await import('@stripe/sync-logger/progress')
    const formatProgressMock = vi.mocked(formatProgress)
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    let now = 1_000_000
    const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const p1 = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 100,
      global_state_count: 1,
      derived: { status: 'started', records_per_second: 10, states_per_second: 1 },
      streams: { charge: { status: 'started', state_count: 1, record_count: 100 } },
    }
    const p2Dropped = {
      ...p1,
      elapsed_ms: 300,
      global_state_count: 2,
      streams: { charge: { status: 'started', state_count: 2, record_count: 250 } },
    }
    const p3Rendered = {
      ...p1,
      elapsed_ms: 2300,
      global_state_count: 4,
      streams: { charge: { status: 'started', state_count: 4, record_count: 500 } },
    }
    const p4Final = {
      ...p1,
      elapsed_ms: 2600,
      global_state_count: 5,
      derived: { status: 'succeeded', records_per_second: 200, states_per_second: 2 },
      streams: { charge: { status: 'completed', state_count: 5, record_count: 600 } },
    }

    createEngine.mockResolvedValue({
      pipeline_setup: async function* () {},
      pipeline_sync: async function* () {
        yield { type: 'progress', progress: p1 }
        now += 200
        yield { type: 'progress', progress: p2Dropped }
        now += 2000
        yield { type: 'progress', progress: p3Rendered }
        now += 300
        yield { type: 'eof', eof: { run_progress: p4Final } }
      },
    })

    try {
      const { createSyncCmd } = await import('../cli/sync.js')
      const resolver = { resolveSource: vi.fn(), resolveDestination: vi.fn() }
      const command = createSyncCmd(Promise.resolve(resolver as never))

      await command.run?.({
        args: {
          'stripe-api-key': 'sk_test_123',
          'postgres-url': 'postgresql://localhost/test',
          'postgres-schema': 'public',
          plain: true,
        } as never,
      })

      // p1 (first), p3Rendered (after >=2s), p4Final (eof) — p2Dropped was skipped
      expect(formatProgressMock).toHaveBeenCalledTimes(3)
      expect(formatProgressMock).toHaveBeenNthCalledWith(1, p1, undefined)
      // Crucially, prev for p3Rendered is p1 (last rendered), NOT p2Dropped!
      expect(formatProgressMock).toHaveBeenNthCalledWith(2, p3Rendered, p1)
      expect(formatProgressMock).toHaveBeenNthCalledWith(3, p4Final, p3Rendered)
    } finally {
      dateNowSpy.mockRestore()
      stderrWriteSpy.mockRestore()
    }
  })

  it('suppresses raw protocol log JSON on stdout during in-process sync', async () => {
    const { createLogger } = await import('@stripe/sync-logger')
    const stdoutWriteSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    const engineLogger = createLogger({ name: 'engine' })
    const pgLogger = createLogger({ name: 'destination-postgres' })

    createEngine.mockResolvedValue({
      pipeline_setup: async function* () {
        engineLogger.info('Starting pipeline setup')
        pgLogger.info('Creating schema "stripe" (53 streams)')
      },
      pipeline_sync: async function* () {
        engineLogger.info('Starting sync')
        yield {
          type: 'eof',
          eof: {
            run_progress: {
              started_at: new Date().toISOString(),
              elapsed_ms: 1,
              global_state_count: 0,
              derived: { status: 'succeeded', records_per_second: 0, states_per_second: 0 },
              streams: {},
            },
          },
        }
      },
    })

    try {
      const { createSyncCmd } = await import('../cli/sync.js')
      const resolver = { resolveSource: vi.fn(), resolveDestination: vi.fn() }
      const command = createSyncCmd(Promise.resolve(resolver as never))

      await command.run?.({
        args: {
          'stripe-api-key': 'sk_test_123',
          'postgres-url': 'postgresql://localhost/test',
          'postgres-schema': 'stripe',
          plain: true,
        } as never,
      })

      const stdoutOutput = stdoutWriteSpy.mock.calls.map(([chunk]) => String(chunk)).join('')
      expect(stdoutOutput).not.toContain('"type":"log"')
      expect(stdoutOutput).toBe('')
    } finally {
      stdoutWriteSpy.mockRestore()
      stderrWriteSpy.mockRestore()
    }
  })
})
