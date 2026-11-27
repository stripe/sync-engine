import { parseJsonOrFile } from '@stripe/sync-ts-cli'
import { createConnectorResolver, type ConnectorResolver } from '../lib/index.js'
import { defaultConnectors } from '../lib/default-connectors.js'

export interface ConnectorFlags {
  connectorsFromPath: boolean
  connectorsFromNpm: boolean
  connectorsFromCommandMap?: string
}

const COMMAND_MAP_FLAGS = ['--connectors-from-command-map', '--connectorsFromCommandMap'] as const

function extractFlagValue(argv: string[], names: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    for (const name of names) {
      if (arg === name) {
        const next = argv[i + 1]
        if (next === undefined || next.startsWith('-')) {
          throw new Error(`Missing value for ${name}`)
        }
        return next
      }
      if (arg.startsWith(`${name}=`)) {
        const val = arg.slice(name.length + 1)
        if (!val) throw new Error(`Missing value for ${name}`)
        return val
      }
    }
  }
  return undefined
}

function parseCommandMap(raw: string | undefined): Record<string, string> {
  if (raw === undefined) return {}
  const trimmed = raw.trim()
  const input = trimmed.startsWith('@') ? trimmed.slice(1) : trimmed

  let parsed: unknown
  try {
    parsed = parseJsonOrFile(input)
  } catch (err) {
    if (err instanceof SyntaxError) {
      throw new Error(`Invalid --connectors-from-command-map JSON: ${err.message}`)
    }
    throw err
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(
      'Invalid --connectors-from-command-map: expected a JSON object mapping connector names to commands'
    )
  }
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v !== 'string') {
      throw new Error(
        `Invalid --connectors-from-command-map: command for "${k}" must be a string`
      )
    }
  }
  return parsed as Record<string, string>
}

export function parseConnectorFlags(argv = process.argv): ConnectorFlags {
  const noPath =
    argv.includes('--no-connectors-from-path') || argv.includes('--noConnectorsFromPath')
  const npm = argv.includes('--connectors-from-npm') || argv.includes('--connectorsFromNpm')
  const commandMap = extractFlagValue(argv, COMMAND_MAP_FLAGS)
  return {
    connectorsFromPath: !noPath,
    connectorsFromNpm: npm,
    connectorsFromCommandMap: commandMap,
  }
}

export async function createResolverFromFlags(argv = process.argv): Promise<ConnectorResolver> {
  const flags = parseConnectorFlags(argv)
  return createConnectorResolver(defaultConnectors, {
    path: flags.connectorsFromPath,
    npm: flags.connectorsFromNpm,
    commandMap: parseCommandMap(flags.connectorsFromCommandMap),
  })
}
