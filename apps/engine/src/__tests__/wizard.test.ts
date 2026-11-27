import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { defineCommand } from 'citty'
import { runInteractiveWizard } from '../cli/wizard.js'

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

function createMockProgram(includeSupabase = false) {
  const syncRun = vi.fn()
  const serveRun = vi.fn()
  const supabaseInstallRun = vi.fn()

  const subCommands: Record<string, ReturnType<typeof defineCommand>> = {
    sync: defineCommand({
      meta: { name: 'sync' },
      args: {
        'stripe-api-key': { type: 'string' },
        'postgres-url': { type: 'string' },
        'postgres-schema': { type: 'string', default: 'public' },
      },
      run: syncRun,
    }),
    serve: defineCommand({
      meta: { name: 'serve' },
      args: {
        port: { type: 'string' },
      },
      run: serveRun,
    }),
  }

  if (includeSupabase) {
    subCommands.supabase = defineCommand({
      meta: { name: 'supabase' },
      subCommands: {
        install: defineCommand({
          meta: { name: 'install' },
          args: {
            'stripe-api-key': { type: 'string' },
            'supabase-access-token': { type: 'string' },
            'supabase-project-ref': { type: 'string' },
          },
          run: supabaseInstallRun,
        }),
      },
    })
  }

  const program = defineCommand({
    meta: { name: 'sync-engine' },
    subCommands,
  })

  return { program, syncRun, serveRun, supabaseInstallRun }
}

describe('runInteractiveWizard', () => {
  it('runs sync with explicit inputs and redacts secrets in the printed command', async () => {
    const { program, syncRun } = createMockProgram()
    const { input, output, getOutput } = createIO([
      '1',
      'sk_test_secret_123',
      'postgresql://user:pass@localhost:5432/db',
      'stripe',
    ])

    await runInteractiveWizard(program, { input, output, env: {} })

    expect(syncRun).toHaveBeenCalledOnce()
    expect(syncRun.mock.calls[0][0].args).toMatchObject({
      'stripe-api-key': 'sk_test_secret_123',
      'postgres-url': 'postgresql://user:pass@localhost:5432/db',
      'postgres-schema': 'stripe',
    })

    const out = getOutput()
    expect(out).not.toContain('sk_test_secret_123')
    expect(out).not.toContain('postgresql://user:pass@localhost:5432/db')
    expect(out).toContain(
      'npx @stripe/sync-engine sync --stripe-api-key "$STRIPE_API_KEY" --postgres-url "$POSTGRES_URL" --postgres-schema stripe'
    )
    expect(out).not.toContain('Install into Supabase')
  })

  it('uses env defaults for sync when pressing Enter', async () => {
    const { program, syncRun } = createMockProgram()
    const { input, output, getOutput } = createIO(['', '', '', ''])

    await runInteractiveWizard(program, {
      input,
      output,
      env: {
        STRIPE_API_KEY: 'sk_live_from_env',
        POSTGRES_URL: 'postgresql://env-host/db',
      },
    })

    expect(syncRun).toHaveBeenCalledOnce()
    expect(syncRun.mock.calls[0][0].args).toMatchObject({
      'stripe-api-key': 'sk_live_from_env',
      'postgres-url': 'postgresql://env-host/db',
      'postgres-schema': 'public',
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

  it('automatically shows and runs supabase install when supabase subcommand is registered', async () => {
    const { program, supabaseInstallRun } = createMockProgram(true)
    const { input, output, getOutput } = createIO([
      '2',
      'sk_test_supa',
      'sbp_secret_token',
      'abcdefghijklmnop',
    ])

    await runInteractiveWizard(program, { input, output, env: {} })

    expect(supabaseInstallRun).toHaveBeenCalledOnce()
    expect(supabaseInstallRun.mock.calls[0][0].args).toMatchObject({
      'stripe-api-key': 'sk_test_supa',
      'supabase-access-token': 'sbp_secret_token',
      'supabase-project-ref': 'abcdefghijklmnop',
    })

    const out = getOutput()
    expect(out).toContain('2. Install into Supabase (supabase install)')
    expect(out).toContain('3. Start HTTP API server (serve)')
    expect(out).not.toContain('sk_test_supa')
    expect(out).not.toContain('sbp_secret_token')
    expect(out).toContain(
      'npx @stripe/sync-engine supabase install --stripe-api-key "$STRIPE_API_KEY" --supabase-access-token "$SUPABASE_ACCESS_TOKEN" --supabase-project-ref abcdefghijklmnop'
    )
  })

  it('runs serve with PORT env default or explicit port', async () => {
    const { program, serveRun } = createMockProgram()
    const { input, output, getOutput } = createIO(['2', ''])

    await runInteractiveWizard(program, { input, output, env: { PORT: '4040' } })

    expect(serveRun).toHaveBeenCalledOnce()
    expect(serveRun.mock.calls[0][0].args).toMatchObject({ port: '4040' })
    expect(getOutput()).toContain('npx @stripe/sync-engine serve --port 4040')
  })

  it('handles EOF cancellation cleanly without invoking any command', async () => {
    const { program, syncRun, serveRun } = createMockProgram()
    const { input, output, getOutput } = createIO([])

    await runInteractiveWizard(program, { input, output, env: {} })

    expect(syncRun).not.toHaveBeenCalled()
    expect(serveRun).not.toHaveBeenCalled()
    expect(getOutput()).toContain('Cancelled.')
  })

  it('handles AbortError (Ctrl+C) cleanly without throwing', async () => {
    const { program, syncRun, serveRun } = createMockProgram()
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
    expect(syncRun).not.toHaveBeenCalled()
    expect(serveRun).not.toHaveBeenCalled()
    expect(out).toContain('Cancelled.')
  })
})
