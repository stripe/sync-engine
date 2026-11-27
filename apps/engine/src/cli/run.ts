import {
  runCommand,
  showUsage as defaultShowUsage,
  type ArgsDef,
  type CommandDef,
  type Resolvable,
} from 'citty'
import { runInteractiveWizard } from './wizard.js'

export interface RunCliOptions<T extends ArgsDef = ArgsDef> {
  isTTY?: boolean
  stdout?: Pick<NodeJS.WritableStream, 'write'>
  showUsage?: typeof defaultShowUsage
  runWizard?: (program: CommandDef<T>) => Promise<void>
}

async function resolveValue<T>(input: Resolvable<T> | undefined): Promise<T | undefined> {
  if (typeof input === 'function') {
    return await (input as () => T | Promise<T>)()
  }
  return await input
}

export async function resolveSubCommand<T extends ArgsDef = ArgsDef>(
  cmd: CommandDef<T>,
  rawArgs: string[],
  parent?: CommandDef<ArgsDef>
): Promise<[CommandDef<ArgsDef>, CommandDef<ArgsDef> | undefined]> {
  const current = cmd as CommandDef<ArgsDef>
  const subCommands = await resolveValue(current.subCommands)
  if (!subCommands) return [current, parent]

  const subCommandArgIndex = rawArgs.findIndex((arg) => !arg.startsWith('-'))
  if (subCommandArgIndex === -1) return [current, parent]

  const subCommandName = rawArgs[subCommandArgIndex]
  if (!subCommandName || !Object.hasOwn(subCommands, subCommandName)) {
    return [current, parent]
  }

  const subCommand = await resolveValue(subCommands[subCommandName])
  if (!subCommand) return [current, parent]

  return resolveSubCommand(subCommand, rawArgs.slice(subCommandArgIndex + 1), current)
}

function isCLIError(err: unknown): err is Error {
  return err instanceof Error && err.name === 'CLIError'
}

export async function runCli<T extends ArgsDef = ArgsDef>(
  program: CommandDef<T>,
  rawArgs: string[],
  options: RunCliOptions<T> = {}
): Promise<void> {
  const isTTY = options.isTTY ?? Boolean(process.stdin.isTTY && process.stdout.isTTY)
  const stdout = options.stdout ?? process.stdout
  const showUsage = options.showUsage ?? defaultShowUsage
  const runWizard = options.runWizard ?? runInteractiveWizard

  if (rawArgs.includes('--help') || rawArgs.includes('-h')) {
    const [cmd, parent] = await resolveSubCommand(program, rawArgs)
    await showUsage(cmd, parent)
    return
  }

  if (rawArgs.length === 1 && rawArgs[0] === '--version') {
    const meta = await resolveValue(program.meta)
    if (!meta?.version) {
      throw new Error('No version specified')
    }
    stdout.write(`${meta.version}\n`)
    return
  }

  if (rawArgs.length === 0 && isTTY) {
    await runWizard(program)
    return
  }

  try {
    await runCommand(program, { rawArgs })
  } catch (err) {
    if (isCLIError(err)) {
      const [cmd, parent] = await resolveSubCommand(program, rawArgs)
      await showUsage(cmd, parent)
    }
    throw err
  }
}
