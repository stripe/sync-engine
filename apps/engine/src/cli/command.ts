import { Readable } from 'node:stream'
import { defineCommand } from 'citty'
import { runWithLogContext } from '@stripe/sync-logger'
import { createCliFromSpec } from '@stripe/sync-ts-cli/openapi'
import type { ConnectorResolver } from '../lib/index.js'
import { startApiServer } from '../api/server.js'
import { createApp } from '../api/app.js'
import { VERSION } from '../version.js'
import { createSyncCmd } from './sync.js'
import { createSupabaseCmd } from './supabase.js'
import { createResolverFromFlags } from './resolver-flags.js'

/** Connector discovery flags for `serve`. */
const connectorArgs = {
  'connectors-from-command-map': {
    type: 'string' as const,
    description: 'Explicit connector command mappings (JSON object or @file)',
  },
  'no-connectors-from-path': {
    type: 'boolean' as const,
    default: false,
    description: 'Disable PATH-based connector discovery',
  },
  'connectors-from-npm': {
    type: 'boolean' as const,
    default: false,
    description: 'Enable npm auto-download of connectors (disabled by default)',
  },
}

function parsePort(value: string | undefined, source = '--port'): number | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid ${source} "${value}": must be an integer between 1 and 65535`)
  }
  const port = Number(trimmed)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid ${source} "${value}": must be an integer between 1 and 65535`)
  }
  return port
}

function createServeCmd(resolverPromise: Promise<ConnectorResolver>) {
  return defineCommand({
    meta: { name: 'serve', description: 'Start the HTTP API server' },
    args: {
      port: { type: 'string', description: 'Port to listen on (default: 3000, or PORT env)' },
      ...connectorArgs,
    },
    async run({ args }) {
      const port =
        args.port !== undefined
          ? parsePort(args.port, '--port')
          : parsePort(process.env['PORT'], 'PORT')
      const resolver = await resolverPromise
      await startApiServer({ resolver, port })
    },
  })
}

async function buildApiCmd(appPromise: ReturnType<typeof createApp>) {
  const app = await appPromise
  const openapiResponse = await runWithLogContext({ suppressProtocolStdout: true }, () =>
    Promise.resolve(app.request('/openapi.json'))
  )
  const spec = await openapiResponse.json()

  // Remap verbose spec tags to CLI-friendly group names
  const tagRenames: Record<string, string> = { 'Stateless Sync API': 'pipeline' }
  for (const methods of Object.values(spec.paths ?? {}) as Record<string, { tags?: string[] }>[]) {
    for (const op of Object.values(methods)) {
      if (op.tags) op.tags = op.tags.map((t: string) => tagRenames[t] ?? t)
    }
  }

  return createCliFromSpec({
    spec,
    handler: (req) =>
      runWithLogContext({ suppressProtocolStdout: true }, () => Promise.resolve(app.fetch(req))),
    exclude: ['health'],
    groupByTag: true,
    tagDescriptions: {
      pipeline: 'Stateless sync operations (check, setup, read, write, sync)',
      Meta: 'Connector metadata and discovery',
      Internal: 'Internal database utilities',
    },
    ndjsonBodyStream: () =>
      process.stdin.isTTY ? null : (Readable.toWeb(process.stdin) as ReadableStream),
    meta: {
      name: 'api',
      description: 'Raw API operations (runs against a local in-process engine by default)',
      version: VERSION,
    },
  })
}

export async function createProgram() {
  const resolverPromise = createResolverFromFlags()
  const appPromise = resolverPromise.then((resolver) => createApp(resolver))

  return defineCommand({
    meta: {
      name: 'sync-engine',
      description: 'Stripe Sync Engine — sync Stripe data to Postgres',
      version: VERSION,
    },
    subCommands: {
      sync: createSyncCmd(resolverPromise),
      serve: createServeCmd(resolverPromise),
      supabase: createSupabaseCmd(),
      api: await buildApiCmd(appPromise),
    },
  })
}
