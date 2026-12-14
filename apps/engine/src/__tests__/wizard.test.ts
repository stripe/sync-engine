import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineCommand, runCommand } from 'citty'

const {
  supabaseInstallMock,
  supabaseUninstallMock,
  startApiServerMock,
  createEngineMock,
  createRemoteEngineMock,
  pipelineSetupMock,
  pipelineSyncMock,
} = vi.hoisted(() => ({
  supabaseInstallMock: vi.fn(),
  supabaseUninstallMock: vi.fn(),
  startApiServerMock: vi.fn(),
  createEngineMock: vi.fn(),
  createRemoteEngineMock: vi.fn(),
  pipelineSetupMock: vi.fn(),
  pipelineSyncMock: vi.fn(),
}))

vi.mock('@stripe/sync-integration-supabase', () => ({
  install: supabaseInstallMock,
  uninstall: supabaseUninstallMock,
}))

vi.mock('../api/server.js', () => ({
  startApiServer: startApiServerMock,
}))

vi.mock('../lib/index.js', () => ({
  createEngine: createEngineMock,
  createRemoteEngine: createRemoteEngineMock,
  createConnectorResolver: vi.fn(),
}))

vi.mock('../cli/source-config-cache.js', () => ({
  applyControlToPipeline: vi.fn((pipeline) => pipeline),
}))

vi.mock('@stripe/sync-logger/progress', () => ({
  ProgressView: () => null,
  formatProgress: vi.fn(() => 'progress'),
}))

vi.mock('ink', () => ({
  render: vi.fn(() => ({
    rerender: vi.fn(),
    unmount: vi.fn(),
  })),
}))

import { createServeCmd } from '../cli/command.js'
import { createSupabaseCmd } from '../cli/supabase.js'
import { createSyncCmd } from '../cli/sync.js'
import { runInteractiveWizard } from '../cli/wizard.js'

const mockResolver = {
  resolveSource: vi.fn(),
  resolveDestination: vi.fn(),
  sources: () => new Map(),
  destinations: () => new Map(),
}

function createIO(lines: string[]) {
  const input = new PassThrough()
  const output = new PassThrough()
  let text = ''
  output.on('data', (chunk) => {
    text += chunk.toString()
  })
  input.end(lines.length > 0 ? `${lines.join('\n')}\n` : '')
  return { input, output, getOutput: () => text }
}

function createRealProgram(includeSupabase = false) {
  const resolverPromise = Promise.resolve(mockResolver as never)
  const subCommands: Record<string, ReturnType<typeof defineCommand>> = {
    sync: createSyncCmd(resolverPromise),
    serve: createServeCmd(resolverPromise),
  }

  if (includeSupabase) {
    subCommands.supabase = createSupabaseCmd()
  }

  return defineCommand({
    meta: { name: 'sync-engine' },
    subCommands,
  })
}

describe('runInteractiveWizard', () => {
  const envKeys = [
    'STRIPE_API_KEY',
    'POSTGRES_URL',
    'SUPABASE_ACCESS_TOKEN',
    'SUPABASE_PROJECT_REF',
    'SUPABASE_MANAGEMENT_URL',
    'PORT',
  ]
  const savedEnv: Record<string, string | undefined> = {}
  let stderrWriteSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    for (const key of envKeys) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
    stderrWriteSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    supabaseInstallMock.mockResolvedValue(undefined)
    supabaseUninstallMock.mockResolvedValue(undefined)
    startApiServerMock.mockResolvedValue({ close: vi.fn() })
    pipelineSetupMock.mockImplementation(async function* () {})
    pipelineSyncMock.mockImplementation(async function* () {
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
    })
    createEngineMock.mockResolvedValue({
      pipeline_setup: pipelineSetupMock,
      pipeline_sync: pipelineSyncMock,
    })
  })

  afterEach(() => {
    stderrWriteSpy.mockRestore()
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
  })

  it('runs real sync subcommand with explicit inputs and redacts secrets in the printed command', async () => {
    const program = createRealProgram()
    const { input, output, getOutput } = createIO([
      '1',
      'sk_test_secret_123',
      'postgresql://user:pass@localhost:5432/db',
      'stripe',
    ])

    await runInteractiveWizard(program, { input, output, env: {} })

    expect(createEngineMock).toHaveBeenCalledWith(mockResolver)
    expect(pipelineSetupMock).toHaveBeenCalledOnce()
    expect(pipelineSetupMock).toHaveBeenCalledWith({
      source: { type: 'stripe', stripe: { api_key: 'sk_test_secret_123' } },
      destination: {
        type: 'postgres',
        postgres: { url: 'postgresql://user:pass@localhost:5432/db', schema: 'stripe' },
      },
      streams: undefined,
    })
    expect(pipelineSyncMock).toHaveBeenCalledOnce()

    const out = getOutput()
    expect(out).not.toContain('sk_test_secret_123')
    expect(out).not.toContain('postgresql://user:pass@localhost:5432/db')
    expect(out).toContain(
      'npx @stripe/sync-engine sync --stripe-api-key "$STRIPE_API_KEY" --postgres-url "$POSTGRES_URL" --postgres-schema stripe'
    )
    expect(out).not.toContain('Install into Supabase')
  })

  it('uses env defaults for sync when pressing Enter', async () => {
    const program = createRealProgram()
    const { input, output, getOutput } = createIO(['', '', '', ''])

    await runInteractiveWizard(program, {
      input,
      output,
      env: {
        STRIPE_API_KEY: 'sk_live_from_env',
        POSTGRES_URL: 'postgresql://env-host/db',
      },
    })

    expect(pipelineSetupMock).toHaveBeenCalledOnce()
    expect(pipelineSetupMock).toHaveBeenCalledWith({
      source: { type: 'stripe', stripe: { api_key: 'sk_live_from_env' } },
      destination: {
        type: 'postgres',
        postgres: { url: 'postgresql://env-host/db', schema: 'public' },
      },
      streams: undefined,
    })

    const out = getOutput()
    expect(out).toContain('[from STRIPE_API_KEY]')
    expect(out).toContain('[from POSTGRES_URL]')
    expect(out).not.toContain('sk_live_from_env')
    expect(out).not.toContain('postgresql://env-host/db')
    expect(out).toContain(
      'npx @stripe/sync-engine sync --stripe-api-key "$STRIPE_API_KEY" --postgres-url "$POSTGRES_URL"\n'
    )
  })

  it('shows and invokes real supabase install subcommand with matching CLI flags', async () => {
    const program = createRealProgram(true)
    const { input, output, getOutput } = createIO([
      '2',
      'sk_test_supa',
      'sbp_secret_token',
      'abcdefghijklmnop',
    ])

    await runInteractiveWizard(program, { input, output, env: {} })

    expect(supabaseInstallMock).toHaveBeenCalledOnce()
    expect(supabaseInstallMock).toHaveBeenCalledWith(
      expect.objectContaining({
        stripeKey: 'sk_test_supa',
        supabaseAccessToken: 'sbp_secret_token',
        supabaseProjectRef: 'abcdefghijklmnop',
      })
    )

    const out = getOutput()
    expect(out).toContain('2. Install into Supabase (supabase install)')
    expect(out).toContain('3. Start HTTP API server (serve)')
    expect(out).not.toContain('sk_test_supa')
    expect(out).not.toContain('sbp_secret_token')
    expect(out).toContain(
      'npx @stripe/sync-engine supabase install --stripe-api-key "$STRIPE_API_KEY" --token "$SUPABASE_ACCESS_TOKEN" --project abcdefghijklmnop'
    )
  })

  it('rejects legacy mismatched supabase flags on real createSupabaseCmd()', async () => {
    const program = createRealProgram(true)
    await expect(
      runCommand(program, {
        rawArgs: [
          'supabase',
          'install',
          '--stripe-api-key',
          'sk_test_supa',
          '--supabase-access-token',
          'sbp_secret_token',
          '--supabase-project-ref',
          'abcdefghijklmnop',
        ],
      })
    ).rejects.toThrow(/Missing --token or SUPABASE_ACCESS_TOKEN env/)
    expect(supabaseInstallMock).not.toHaveBeenCalled()
  })

  it('runs real serve subcommand with PORT env default or explicit port', async () => {
    const program = createRealProgram()
    const { input, output, getOutput } = createIO(['2', ''])

    await runInteractiveWizard(program, { input, output, env: { PORT: '4040' } })

    expect(startApiServerMock).toHaveBeenCalledOnce()
    expect(startApiServerMock).toHaveBeenCalledWith({ resolver: mockResolver, port: 4040 })
    expect(getOutput()).toContain('npx @stripe/sync-engine serve --port 4040')
  })

  it('handles EOF cancellation cleanly without invoking any command', async () => {
    const program = createRealProgram(true)
    const { input, output, getOutput } = createIO([])

    await runInteractiveWizard(program, { input, output, env: {} })

    expect(pipelineSetupMock).not.toHaveBeenCalled()
    expect(startApiServerMock).not.toHaveBeenCalled()
    expect(supabaseInstallMock).not.toHaveBeenCalled()
    expect(getOutput()).toContain('Cancelled.')
  })

  it('handles AbortError (Ctrl+C) cleanly without throwing', async () => {
    const program = createRealProgram(true)
    const input = new PassThrough()
    const output = new PassThrough()
    let out = ''
    output.on('data', (chunk) => {
      out += chunk.toString()
    })

    // Simulate SIGINT / Ctrl+C on a TTY-like stream
    Object.assign(input, { isTTY: true })
    const promise = runInteractiveWizard(program, { input, output, env: {} })
    // Send Ctrl+C (ETX)
    input.write('\x03')

    await expect(promise).resolves.toBeUndefined()
    expect(pipelineSetupMock).not.toHaveBeenCalled()
    expect(startApiServerMock).not.toHaveBeenCalled()
    expect(supabaseInstallMock).not.toHaveBeenCalled()
    expect(out).toContain('Cancelled.')
  })
})
