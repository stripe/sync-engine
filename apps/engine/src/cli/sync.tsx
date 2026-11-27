import React from 'react'
import { render } from 'ink'
import { defineCommand } from 'citty'
import { createEngine, createRemoteEngine, type ConnectorResolver } from '../lib/index.js'
import { type PipelineConfig, type ProgressPayload } from '@stripe/sync-protocol'
import { runWithLogContext } from '@stripe/sync-logger'
import { ProgressView, formatProgress } from '@stripe/sync-logger/progress'
import { applyControlToPipeline } from './source-config-cache.js'

const PROGRESS_RENDER_INTERVAL_MS = 200
const PLAIN_PROGRESS_RENDER_INTERVAL_MS = 2000

function hasUrgentTransition(prev: ProgressPayload | undefined, next: ProgressPayload): boolean {
  if (!prev) return true
  if (prev.derived.status !== next.derived.status) return true
  for (const [name, stream] of Object.entries(next.streams)) {
    if (stream.status === 'errored' && prev.streams[name]?.status !== 'errored') {
      return true
    }
  }
  return false
}

function hasProgressChanged(prev: ProgressPayload | undefined, next: ProgressPayload): boolean {
  if (!prev) return true
  if (prev.derived.status !== next.derived.status) return true
  if (prev.global_state_count !== next.global_state_count) return true
  const nextEntries = Object.entries(next.streams)
  if (Object.keys(prev.streams).length !== nextEntries.length) return true
  for (const [name, stream] of nextEntries) {
    const prevStream = prev.streams[name]
    if (
      !prevStream ||
      prevStream.status !== stream.status ||
      prevStream.record_count !== stream.record_count
    ) {
      return true
    }
  }
  return false
}

function parsePositiveInt(flag: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid ${flag} "${value}": must be a positive integer`)
  }
  const parsed = Number(trimmed)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${flag} "${value}": must be a positive integer`)
  }
  return parsed
}

function validateUrl(flag: string, value: string, protocols: readonly string[]): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`Invalid ${flag} "${value}": expected a ${protocols.join(' or ')} URL`)
  }
  if (!protocols.includes(parsed.protocol)) {
    throw new Error(`Invalid ${flag} "${value}": expected a ${protocols.join(' or ')} URL`)
  }
  return value
}

function parseStreamsArg(value: string | undefined): Array<{ name: string }> | undefined {
  if (value === undefined) return undefined
  const names = value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (names.length === 0) {
    throw new Error('Invalid --streams: provide at least one stream name (comma-separated)')
  }
  return names.map((name) => ({ name }))
}

export function createSyncCmd(resolverPromise: Promise<ConnectorResolver>) {
  return defineCommand({
    meta: {
      name: 'sync',
      description: 'Sync Stripe data to Postgres',
    },
    args: {
      // Source (Stripe)
      'stripe-api-key': {
        type: 'string',
        description: 'Stripe API key (or STRIPE_API_KEY env)',
      },
      'stripe-base-url': {
        type: 'string',
        description: 'Stripe API base URL (default: https://api.stripe.com)',
      },
      'stripe-rate-limit': {
        type: 'string',
        description: 'Max Stripe API requests per second (default: 20 live, 10 test)',
      },
      // Destination (Postgres)
      'postgres-url': {
        type: 'string',
        description: 'Postgres connection string (or POSTGRES_URL env)',
      },
      'postgres-schema': {
        type: 'string',
        default: 'public',
        description: 'Target Postgres schema',
      },
      // Sync behavior
      streams: {
        type: 'string',
        description: 'Comma-separated stream names (default: all)',
      },
      'backfill-limit': {
        type: 'string',
        description: 'Max records to backfill per stream',
      },
      'time-limit': {
        type: 'string',
        description: 'Stop after N seconds',
      },
      'engine-url': {
        type: 'string',
        description: 'URL of a running sync-engine server (default: in-process)',
      },
      websocket: {
        type: 'boolean',
        default: false,
        description: 'Stay alive for real-time WebSocket events',
      },
      plain: {
        type: 'boolean',
        default: false,
        description: 'Plain text output (no Ink/ANSI, for non-TTY or piping)',
      },
    },
    async run({ args }) {
      const stripeApiKey = args['stripe-api-key'] || process.env.STRIPE_API_KEY
      const postgresUrl = args['postgres-url'] || process.env.POSTGRES_URL
      if (!stripeApiKey) throw new Error('Missing --stripe-api-key or STRIPE_API_KEY env')
      if (!postgresUrl) throw new Error('Missing --postgres-url or POSTGRES_URL env')

      validateUrl('--postgres-url', postgresUrl, ['postgres:', 'postgresql:'])
      if (args['stripe-base-url']) {
        validateUrl('--stripe-base-url', args['stripe-base-url'], ['http:', 'https:'])
      }
      if (args['engine-url']) {
        validateUrl('--engine-url', args['engine-url'], ['http:', 'https:'])
      }

      const schema = args['postgres-schema']
      const rateLimit = parsePositiveInt('--stripe-rate-limit', args['stripe-rate-limit'])
      const backfillLimit = parsePositiveInt('--backfill-limit', args['backfill-limit'])
      const timeLimit = parsePositiveInt('--time-limit', args['time-limit'])
      const streams = parseStreamsArg(args.streams)

      const stripeConfig: Record<string, unknown> = {
        api_key: stripeApiKey,
      }
      if (args['stripe-base-url']) stripeConfig.base_url = args['stripe-base-url']
      if (rateLimit !== undefined) stripeConfig.rate_limit = rateLimit
      if (backfillLimit !== undefined) stripeConfig.backfill_limit = backfillLimit
      if (args.websocket) stripeConfig.websocket = true

      let pipeline: PipelineConfig = {
        source: { type: 'stripe', stripe: stripeConfig },
        destination: {
          type: 'postgres',
          postgres: { url: postgresUrl, schema },
        },
        streams,
      }

      await runWithLogContext({ suppressProtocolStdout: true }, async () => {
        const engine = args['engine-url']
          ? createRemoteEngine(args['engine-url'])
          : await createEngine(await resolverPromise)

        // Run connector setup and apply any config updates before syncing.
        for await (const msg of engine.pipeline_setup(pipeline)) {
          if (msg.type !== 'control') continue
          pipeline = applyControlToPipeline(pipeline, msg.control)
        }

        const output = engine.pipeline_sync(pipeline, { time_limit: timeLimit })

        let lastRenderedProgress: ProgressPayload | undefined
        const plain = args.plain || !process.stderr.isTTY
        let lastRenderAt = 0

        // Ink for TTY, plain text for non-TTY / --plain
        const inkInstance = plain ? null : render(<></>, { stdout: process.stderr })

        function renderProgress(next: ProgressPayload) {
          const previous = lastRenderedProgress
          if (inkInstance) {
            inkInstance.rerender(<ProgressView progress={next} prev={previous} />)
          } else {
            process.stderr.write(formatProgress(next, previous) + '\n')
          }
          lastRenderedProgress = next
          lastRenderAt = Date.now()
        }

        try {
          for await (const msg of output) {
            if (msg.type === 'control') {
              pipeline = applyControlToPipeline(pipeline, msg.control)
            } else if (msg.type === 'progress') {
              const next = msg.progress
              const elapsedSinceRender = Date.now() - lastRenderAt
              if (plain) {
                const shouldRender =
                  !lastRenderedProgress ||
                  hasUrgentTransition(lastRenderedProgress, next) ||
                  (elapsedSinceRender >= PLAIN_PROGRESS_RENDER_INTERVAL_MS &&
                    hasProgressChanged(lastRenderedProgress, next))
                if (shouldRender) {
                  renderProgress(next)
                }
              } else if (elapsedSinceRender >= PROGRESS_RENDER_INTERVAL_MS) {
                renderProgress(next)
              }
            } else if (msg.type === 'eof') {
              renderProgress(msg.eof.run_progress)
            }
          }
        } finally {
          inkInstance?.unmount()
        }
      })
    },
  })
}
