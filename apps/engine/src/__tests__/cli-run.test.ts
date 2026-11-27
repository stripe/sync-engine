import { describe, expect, it, vi } from 'vitest'
import { defineCommand } from 'citty'
import { resolveSubCommand, runCli } from '../cli/run.js'

function createTestProgram(hooks?: { rootSetup?: () => void; apiSetup?: () => void }) {
  const checkCmd = defineCommand({
    meta: { name: 'check', description: 'Check connection' },
    args: {
      target: { type: 'string', required: true, description: 'Target URL' },
    },
    run() {},
  })

  const pipelineCmd = defineCommand({
    meta: { name: 'pipeline', description: 'Pipeline operations' },
    subCommands: {
      check: () => Promise.resolve(checkCmd),
    },
  })

  const apiCmd = defineCommand({
    meta: { name: 'api', description: 'Raw API operations' },
    setup: hooks?.apiSetup,
    subCommands: {
      pipeline: pipelineCmd,
    },
  })

  const failingCmd = defineCommand({
    meta: { name: 'fail', description: 'Always fails' },
    run() {
      throw new Error('Invalid --port "abc"')
    },
  })

  const program = defineCommand({
    meta: { name: 'sync-engine', version: '1.2.3', description: 'Test CLI' },
    setup: hooks?.rootSetup,
    subCommands: {
      api: apiCmd,
      fail: failingCmd,
    },
  })

  return { program, apiCmd, pipelineCmd, checkCmd, failingCmd }
}

describe('runCli', () => {
  it('shows subcommand usage and rethrows CLIError without re-running command setup', async () => {
    const rootSetup = vi.fn()
    const apiSetup = vi.fn()
    const { program, checkCmd, pipelineCmd } = createTestProgram({ rootSetup, apiSetup })
    const showUsage = vi.fn(async () => {})

    await expect(
      runCli(program, ['api', 'pipeline', 'check'], { isTTY: false, showUsage })
    ).rejects.toThrow(/Missing required argument: --target/)

    expect(rootSetup).toHaveBeenCalledOnce()
    expect(apiSetup).toHaveBeenCalledOnce()
    expect(showUsage).toHaveBeenCalledOnce()
    expect(showUsage).toHaveBeenCalledWith(checkCmd, pipelineCmd)
  })

  it('shows usage for unknown or missing subcommands and rethrows CLIError', async () => {
    const { program, apiCmd, pipelineCmd } = createTestProgram()
    const showUsage = vi.fn(async () => {})

    await expect(runCli(program, ['bogus'], { isTTY: false, showUsage })).rejects.toThrow(
      /Unknown command `bogus`/
    )
    expect(showUsage).toHaveBeenLastCalledWith(program, undefined)

    await expect(runCli(program, ['api', 'pipeline'], { isTTY: false, showUsage })).rejects.toThrow(
      /No command specified/
    )
    expect(showUsage).toHaveBeenLastCalledWith(pipelineCmd, apiCmd)
  })

  it('does not show usage for non-CLI runtime errors', async () => {
    const { program } = createTestProgram()
    const showUsage = vi.fn(async () => {})

    await expect(runCli(program, ['fail'], { isTTY: false, showUsage })).rejects.toThrow(
      'Invalid --port "abc"'
    )
    expect(showUsage).not.toHaveBeenCalled()
  })

  it('prints usage for nested subcommands on --help and -h', async () => {
    const { program, pipelineCmd, apiCmd } = createTestProgram()
    const showUsage = vi.fn(async () => {})

    await runCli(program, ['api', 'pipeline', '--help'], { isTTY: false, showUsage })
    expect(showUsage).toHaveBeenCalledWith(pipelineCmd, apiCmd)

    showUsage.mockClear()
    await runCli(program, ['-h'], { isTTY: false, showUsage })
    expect(showUsage).toHaveBeenCalledWith(program, undefined)
  })

  it('prints program version on --version', async () => {
    const { program } = createTestProgram()
    let output = ''
    const stdout = {
      write(chunk: string | Uint8Array) {
        output += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()
        return true
      },
    }

    await runCli(program, ['--version'], { isTTY: false, stdout })
    expect(output).toBe('1.2.3\n')
  })

  it('launches interactive wizard when invoked with no args in a TTY', async () => {
    const { program } = createTestProgram()
    const runWizard = vi.fn(async () => {})

    await runCli(program, [], { isTTY: true, runWizard })
    expect(runWizard).toHaveBeenCalledOnce()
    expect(runWizard).toHaveBeenCalledWith(program)
  })

  it('ignores prototype property names when resolving subcommands', async () => {
    const { program } = createTestProgram()
    const [cmd, parent] = await resolveSubCommand(program, ['toString'])
    expect(cmd).toBe(program)
    expect(parent).toBeUndefined()
  })
})
