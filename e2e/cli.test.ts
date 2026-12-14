/**
 * Hermetic black-box E2E tests for the built `sync-engine` CLI binary.
 *
 * Spawns `node apps/engine/dist/bin/sync-engine.js` directly against a local
 * in-process mock Stripe HTTP server (no external network, no Docker required).
 * Also verifies the `sync` subcommand against Postgres when `POSTGRES_URL` is
 * set and reachable (e.g. in CI).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createServer as createNetServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BUNDLED_API_VERSION } from '@stripe/sync-openapi'

const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const CLI_BIN = path.join(REPO_ROOT, 'apps/engine/dist/bin/sync-engine.js')
const ENGINE_PKG = JSON.parse(
  readFileSync(path.join(REPO_ROOT, 'apps/engine/package.json'), 'utf8')
) as { version: string }

interface CliResult {
  exitCode: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}

interface MockCustomer {
  id: string
  object: 'customer'
  name: string
  email: string
  created: number
}

const MOCK_CUSTOMERS: MockCustomer[] = [
  {
    id: 'cus_cli_1',
    object: 'customer',
    name: 'CLI Customer 1',
    email: 'cli1@example.com',
    created: 1700000100,
  },
  {
    id: 'cus_cli_2',
    object: 'customer',
    name: 'CLI Customer 2',
    email: 'cli2@example.com',
    created: 1700000200,
  },
  {
    id: 'cus_cli_3',
    object: 'customer',
    name: 'CLI Customer 3',
    email: 'cli3@example.com',
    created: 1700000300,
  },
]

interface MockStripeServer {
  url: string
  close: () => Promise<void>
}

async function startMockStripeServer(): Promise<MockStripeServer> {
  const server: Server = createServer((req, res) => {
    const requestUrl = new URL(req.url ?? '/', 'http://127.0.0.1')

    const sendJson = (status: number, payload: unknown) => {
      const body = JSON.stringify(payload)
      res.statusCode = status
      res.setHeader('Content-Type', 'application/json')
      res.setHeader('Content-Length', Buffer.byteLength(body))
      res.end(body)
    }

    if (req.headers.authorization === 'Bearer sk_test_invalid') {
      sendJson(401, {
        error: {
          type: 'authentication_error',
          message: 'Invalid API Key provided',
        },
      })
      return
    }

    if (requestUrl.pathname === '/v1/account') {
      sendJson(200, {
        id: 'acct_test_cli',
        object: 'account',
        type: 'standard',
        charges_enabled: true,
        payouts_enabled: true,
        details_submitted: true,
        country: 'US',
        default_currency: 'usd',
        created: 1700000000,
        settings: { dashboard: { display_name: 'CLI Mock Account' } },
      })
      return
    }

    if (requestUrl.pathname === '/v1/customers') {
      const gteRaw = requestUrl.searchParams.get('created[gte]')
      const ltRaw = requestUrl.searchParams.get('created[lt]')
      const gte = gteRaw !== null ? Number(gteRaw) : undefined
      const lt = ltRaw !== null ? Number(ltRaw) : undefined

      const filtered = MOCK_CUSTOMERS.filter((c) => {
        if (gte !== undefined && c.created < gte) return false
        if (lt !== undefined && c.created >= lt) return false
        return true
      }).sort((a, b) => b.created - a.created)

      sendJson(200, {
        object: 'list',
        url: '/v1/customers',
        has_more: false,
        data: filtered,
      })
      return
    }

    if (requestUrl.pathname.startsWith('/v1/')) {
      sendJson(200, {
        object: 'list',
        url: requestUrl.pathname,
        has_more: false,
        data: [],
      })
      return
    }

    sendJson(404, { error: 'not_found' })
  })

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const port = (server.address() as AddressInfo).port

  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      }),
  }
}

async function allocateFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createNetServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as AddressInfo
      srv.close((err) => (err ? reject(err) : resolve(port)))
    })
  })
}

function buildCleanEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of [
    'STRIPE_API_KEY',
    'POSTGRES_URL',
    'PORT',
    'SUPABASE_ACCESS_TOKEN',
    'SUPABASE_PROJECT_REF',
    'VITEST',
    'VITEST_POOL_ID',
    'VITEST_WORKER_ID',
    'TEST',
    'NODE_ENV',
  ]) {
    delete env[key]
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete env[k]
    else env[k] = v
  }
  return env
}

function runCliProcess(
  args: string[],
  opts: { env?: Record<string, string | undefined>; timeoutMs?: number } = {}
): Promise<CliResult> {
  const timeoutMs = opts.timeoutMs ?? 25_000
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], {
      cwd: REPO_ROOT,
      env: buildCleanEnv(opts.env),
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })

    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(
        new Error(
          `CLI timed out after ${timeoutMs}ms: sync-engine ${args.join(' ')}\nstdout:\n${stdout}\nstderr:\n${stderr}`
        )
      )
    }, timeoutMs)

    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })

    child.on('close', (exitCode, signal) => {
      clearTimeout(timer)
      resolve({ exitCode, signal, stdout, stderr })
    })
  })
}

async function stopChildProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>((resolve) => {
    child.once('close', () => resolve())
  })
  child.kill('SIGTERM')
  const forceTimer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
    }
  }, 3000)
  await exited
  clearTimeout(forceTimer)
}

function parseNdjson(stdout: string): Array<Record<string, unknown>> {
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
}

async function isPostgresReachable(url: string | undefined): Promise<boolean> {
  if (!url) return false
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 })
  try {
    await pool.query('SELECT 1')
    return true
  } catch {
    return false
  } finally {
    await pool.end().catch(() => {})
  }
}

describe('sync-engine built CLI binary E2E', () => {
  let mockStripe: MockStripeServer
  let tmpDir: string

  beforeAll(async () => {
    mockStripe = await startMockStripeServer()
    tmpDir = mkdtempSync(path.join(tmpdir(), 'sync-engine-cli-e2e-'))
  })

  afterAll(async () => {
    await mockStripe?.close()
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('--version prints version matching apps/engine/package.json and exits 0', async () => {
    const res = await runCliProcess(['--version'])
    expect(res.exitCode).toBe(0)
    expect(res.stdout.trim()).toBe(ENGINE_PKG.version)
  })

  it('--help lists real subcommands and exits 0', async () => {
    const res = await runCliProcess(['--help'])
    expect(res.exitCode).toBe(0)
    expect(res.stdout).toContain('sync')
    expect(res.stdout).toContain('serve')
    expect(res.stdout).toContain('supabase')
    expect(res.stdout).toContain('api')
  })

  it('invalid subcommand and invalid flags exit non-zero cleanly', async () => {
    const [badSubcommand, badPort, badUrl] = await Promise.all([
      runCliProcess(['definitely-not-a-command']),
      runCliProcess(['serve', '--port', 'not-a-port']),
      runCliProcess([
        'sync',
        '--stripe-api-key',
        'sk_test_valid',
        '--postgres-url',
        'not-a-postgres-url',
      ]),
    ])

    expect(badSubcommand.exitCode).not.toBe(0)
    expect(badPort.exitCode).not.toBe(0)
    expect(badPort.stderr).toMatch(/Invalid --port/)
    expect(badUrl.exitCode).not.toBe(0)
    expect(badUrl.stderr).toMatch(/Invalid --postgres-url/)
  })

  it('api pipeline pipeline-check emits parsed NDJSON connection_status against local mock Stripe server', async () => {
    const sqlitePath = path.join(tmpDir, 'check.sqlite')
    const validPipeline = {
      source: {
        type: 'stripe',
        stripe: {
          api_key: 'sk_test_valid',
          api_version: BUNDLED_API_VERSION,
          base_url: mockStripe.url,
        },
      },
      destination: {
        type: 'sqlite',
        sqlite: { path: sqlitePath },
      },
      streams: [{ name: 'customer' }],
    }

    const invalidPipeline = {
      ...validPipeline,
      source: {
        type: 'stripe',
        stripe: {
          ...validPipeline.source.stripe,
          api_key: 'sk_test_invalid',
        },
      },
      destination: {
        type: 'sqlite',
        sqlite: { path: path.join(tmpDir, 'check-invalid.sqlite') },
      },
    }

    const [okRes, failRes] = await Promise.all([
      runCliProcess([
        'api',
        'pipeline',
        'pipeline-check',
        '--pipeline',
        JSON.stringify(validPipeline),
      ]),
      runCliProcess([
        'api',
        'pipeline',
        'pipeline-check',
        '--pipeline',
        JSON.stringify(invalidPipeline),
      ]),
    ])
    expect(okRes.exitCode, okRes.stderr).toBe(0)

    const okMessages = parseNdjson(okRes.stdout)
    const okStatuses = okMessages.filter((m) => m.type === 'connection_status')
    expect(okStatuses.length).toBeGreaterThan(0)
    expect(
      okStatuses.every(
        (m) => (m.connection_status as { status?: string } | undefined)?.status === 'succeeded'
      )
    ).toBe(true)

    const failMessages = parseNdjson(failRes.stdout)
    const failStatuses = failMessages.filter((m) => m.type === 'connection_status')
    expect(
      failStatuses.some(
        (m) => (m.connection_status as { status?: string } | undefined)?.status === 'failed'
      )
    ).toBe(true)
  })

  it('api pipeline pipeline-sync syncs mock Stripe customers into SQLite end-to-end', async () => {
    const sqlitePath = path.join(tmpDir, 'sync.sqlite')
    const pipeline = {
      source: {
        type: 'stripe',
        stripe: {
          api_key: 'sk_test_valid',
          api_version: BUNDLED_API_VERSION,
          base_url: mockStripe.url,
          rate_limit: 100,
        },
      },
      destination: {
        type: 'sqlite',
        sqlite: { path: sqlitePath },
      },
      streams: [{ name: 'customer' }],
    }

    const setupRes = await runCliProcess([
      'api',
      'pipeline',
      'pipeline-setup',
      '--pipeline',
      JSON.stringify(pipeline),
    ])
    expect(setupRes.exitCode, setupRes.stderr).toBe(0)

    const syncRes = await runCliProcess([
      'api',
      'pipeline',
      'pipeline-sync',
      '--pipeline',
      JSON.stringify(pipeline),
    ])
    expect(syncRes.exitCode, syncRes.stderr).toBe(0)

    const messages = parseNdjson(syncRes.stdout)
    const eof = messages.find((m) => m.type === 'eof') as
      | { eof?: { run_progress?: { streams?: { customer?: { record_count?: number } } } } }
      | undefined
    expect(eof).toBeDefined()
    expect(eof?.eof?.run_progress?.streams?.customer?.record_count).toBe(MOCK_CUSTOMERS.length)

    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(sqlitePath, { readOnly: true })
    try {
      const rows = db.prepare('SELECT id FROM "customer" ORDER BY id').all() as Array<{
        id: string
      }>
      expect(rows.map((r) => r.id)).toEqual(['cus_cli_1', 'cus_cli_2', 'cus_cli_3'])
    } finally {
      db.close()
    }
  })

  it('serve starts HTTP server on requested port and responds to GET /health with { ok: true }', async () => {
    const port = await allocateFreePort()
    const child = spawn(process.execPath, [CLI_BIN, 'serve', '--port', String(port)], {
      cwd: REPO_ROOT,
      env: buildCleanEnv({ LOG_LEVEL: 'error' }),
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let output = ''
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })

    try {
      const deadline = Date.now() + 15_000
      let healthBody: unknown = null
      let lastError: unknown = null

      while (Date.now() < deadline) {
        if (child.exitCode !== null) {
          throw new Error(`serve exited early with code ${child.exitCode}. Output:\n${output}`)
        }
        try {
          const res = await fetch(`http://127.0.0.1:${port}/health`)
          if (res.status === 200) {
            healthBody = await res.json()
            break
          }
        } catch (err) {
          lastError = err
        }
        await new Promise((r) => setTimeout(r, 150))
      }

      expect(
        healthBody,
        `Timed out waiting for /health (${String(lastError)}). Output:\n${output}`
      ).toMatchObject({
        ok: true,
      })
    } finally {
      await stopChildProcess(child)
    }
  })

  it('sync subcommand syncs mock Stripe customers into Postgres when POSTGRES_URL is reachable', async (ctx) => {
    const postgresUrl = process.env.POSTGRES_URL
    if (!(await isPostgresReachable(postgresUrl))) {
      ctx.skip()
      return
    }

    const schema = `cli_e2e_${Date.now()}_${Math.floor(Math.random() * 100_000)}`
    const pool = new pg.Pool({ connectionString: postgresUrl })
    try {
      const res = await runCliProcess([
        'sync',
        '--stripe-api-key',
        'sk_test_valid',
        '--stripe-base-url',
        mockStripe.url,
        '--postgres-url',
        postgresUrl!,
        '--postgres-schema',
        schema,
        '--streams',
        'customer',
        '--plain',
      ])
      expect(res.exitCode, `stdout:\n${res.stdout}\nstderr:\n${res.stderr}`).toBe(0)

      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM "${schema}"."customer" ORDER BY id`
      )
      expect(rows.map((r) => r.id)).toEqual(['cus_cli_1', 'cus_cli_2', 'cus_cli_3'])
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {})
      await pool.end().catch(() => {})
    }
  })
})
