import { SupabaseManagementAPI } from 'supabase-management-js'
import {
  setupFunctionCode,
  webhookFunctionCode,
  syncFunctionCode,
  bundledOpenApiSpec,
} from './edge-function-code.js'
import pkg from '../package.json' with { type: 'json' }
import { parseSchemaComment, StripeSchemaComment } from './schemaComment.js'

export interface DeployClientOptions {
  accessToken: string
  projectRef: string
  projectBaseUrl?: string
  supabaseManagementUrl?: string
}

export interface ProjectInfo {
  id: string
  name: string
  region: string
}

export class SupabaseSetupClient {
  api: SupabaseManagementAPI
  private projectRef: string
  private projectBaseUrl: string
  private supabaseManagementUrl?: string
  private accessToken: string
  private workerSecret: string
  private setupSecret: string

  constructor(options: DeployClientOptions) {
    this.api = new SupabaseManagementAPI({
      accessToken: options.accessToken,
      baseUrl: options.supabaseManagementUrl,
    })
    this.projectRef = options.projectRef
    this.projectBaseUrl = options.projectBaseUrl || process.env.SUPABASE_BASE_URL || 'supabase.co'
    this.supabaseManagementUrl = options.supabaseManagementUrl
    this.accessToken = options.accessToken
    this.workerSecret = crypto.randomUUID()
    this.setupSecret = crypto.randomUUID()
  }

  /**
   * Store the per-install setup secret in vault. The stripe-setup edge function
   * authenticates callers against this value, so it must exist before the
   * function is invoked.
   */
  private async storeSetupSecret(): Promise<void> {
    const escapedSetupSecret = this.setupSecret.replace(/'/g, "''")
    await this.runSQL(`
      DELETE FROM vault.secrets WHERE name = 'stripe_setup_secret';
      SELECT vault.create_secret('${escapedSetupSecret}', 'stripe_setup_secret');
    `)
  }

  /**
   * Read the per-install setup secret from vault. Used during uninstall to
   * authenticate the call to the stripe-setup edge function.
   */
  private async getSetupSecret(): Promise<string | null> {
    try {
      const result = (await this.runSQL(
        `SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'stripe_setup_secret'`
      )) as { decrypted_secret: string }[]
      return result[0]?.decrypted_secret ?? null
    } catch {
      return null
    }
  }

  /**
   * Deploy an Edge Function
   */
  async deployFunction(
    name: string,
    code: string,
    verifyJwt = false,
    staticFiles?: Array<{ path: string; content: string; type?: string }>
  ): Promise<void> {
    const files: File[] = [new File([code], 'index.ts', { type: 'application/typescript' })]
    const staticPatterns: string[] = []
    if (staticFiles?.length) {
      for (const sf of staticFiles) {
        files.push(new File([sf.content], sf.path, { type: sf.type ?? 'application/octet-stream' }))
        staticPatterns.push(sf.path)
      }
    }

    // Create or update function
    await this.api.deployAFunction(
      this.projectRef,
      {
        file: files as unknown as string[],
        metadata: {
          entrypoint_path: 'index.ts',
          verify_jwt: verifyJwt,
          name,
          ...(staticPatterns.length > 0 ? { static_patterns: staticPatterns } : {}),
        },
      },
      {
        slug: name,
      }
    )
  }

  /**
   * Inject package version into Edge Function code
   */
  private injectPackageVersion(code: string, version: string): string {
    if (version === 'latest') {
      return code
    }
    // Replace unversioned npm imports with versioned ones
    return code.replace(
      /from ['"]npm:@stripe\/sync-engine['"]/g,
      `from 'npm:@stripe/sync-engine@${version}'`
    )
  }

  /**
   * Set secrets for Edge Functions
   */
  async setSecrets(secrets: { name: string; value: string }[]): Promise<void> {
    await this.api.bulkCreateSecrets(this.projectRef, secrets)
  }

  /**
   * Run SQL against the database
   */
  async runSQL(sql: string): Promise<unknown> {
    const { data } = await this.api.runAQuery(this.projectRef, {
      query: sql,
    })
    return data
  }

  /**
   * Setup pg_cron job to invoke worker function
   * @param intervalSeconds - How often to run the worker (default: 60 seconds)
   */
  async setupPgCronJob(intervalSeconds: number = 30): Promise<void> {
    // Validate interval
    if (!Number.isInteger(intervalSeconds) || intervalSeconds < 1) {
      throw new Error(`Invalid interval: ${intervalSeconds}. Must be a positive integer.`)
    }

    // Convert interval to pg_cron schedule format
    // pg_cron supports two formats:
    // 1. Interval format: '[1-59] seconds' (only for 1-59 seconds)
    // 2. Cron format: '*/N * * * *' (for minutes and longer)
    let schedule: string
    if (intervalSeconds < 60) {
      // Use interval format for sub-minute intervals
      schedule = `${intervalSeconds} seconds`
    } else if (intervalSeconds % 60 === 0) {
      // Convert to minutes for intervals divisible by 60
      const minutes = intervalSeconds / 60
      if (minutes < 60) {
        // Use cron format for minute-based intervals
        schedule = `*/${minutes} * * * *`
      } else {
        throw new Error(
          `Invalid interval: ${intervalSeconds}. Intervals >= 3600 seconds (1 hour) are not supported. Use a value between 1-3599 seconds.`
        )
      }
    } else {
      throw new Error(
        `Invalid interval: ${intervalSeconds}. Must be either 1-59 seconds or a multiple of 60 (e.g., 60, 120, 180).`
      )
    }

    // Escape single quotes to prevent SQL injection
    const escapedWorkerSecret = this.workerSecret.replace(/'/g, "''")

    const sql = `
      -- Enable extensions
      CREATE EXTENSION IF NOT EXISTS pg_cron;
      CREATE EXTENSION IF NOT EXISTS pg_net;
      CREATE EXTENSION IF NOT EXISTS pgmq;

      -- Create pgmq queue for sync work (idempotent)
      SELECT pgmq.create('stripe_sync_work')
      WHERE NOT EXISTS (
        SELECT 1 FROM pgmq.list_queues() WHERE queue_name = 'stripe_sync_work'
      );

      -- Store unique worker secret in vault for pg_cron to use
      -- Delete existing secret if it exists, then create new one
      DELETE FROM vault.secrets WHERE name = 'stripe_sync_worker_secret';
      SELECT vault.create_secret('${escapedWorkerSecret}', 'stripe_sync_worker_secret');

      -- Delete existing jobs if they exist
      SELECT cron.unschedule('stripe-sync-worker') WHERE EXISTS (
        SELECT 1 FROM cron.job WHERE jobname = 'stripe-sync-worker'
      );
      SELECT cron.unschedule('stripe-sync-scheduler') WHERE EXISTS (
        SELECT 1 FROM cron.job WHERE jobname = 'stripe-sync-scheduler'
      );

      -- Create job to invoke worker at configured interval
      -- Worker reads from pgmq, enqueues objects if empty, and processes sync work
      SELECT cron.schedule(
        'stripe-sync-worker',
        '${schedule}',
        $$
        SELECT net.http_post(
          url := 'https://${this.projectRef}.${this.projectBaseUrl}/functions/v1/stripe-worker',
          headers := jsonb_build_object(
            'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'stripe_sync_worker_secret')
          )
        )
        WHERE NOT EXISTS (
          SELECT 1 FROM vault.decrypted_secrets
          WHERE name = 'stripe_sync_skip_until'
            AND decrypted_secret::timestamptz > NOW()
        )
        $$
      );
    `
    await this.runSQL(sql)
  }

  /**
   * Get the webhook URL for this project
   */
  getWebhookUrl(): string {
    return `https://${this.projectRef}.${this.projectBaseUrl}/functions/v1/stripe-webhook`
  }

  /**
   * Get the anon key for this project (needed for Realtime subscriptions)
   */
  async getAnonKey(): Promise<string | null | undefined> {
    const { data: apiKeys } = await this.api.getProjectApiKeys(this.projectRef)
    const anonKey = apiKeys?.find((k) => k.name === 'anon')
    if (!anonKey) {
      throw new Error('Could not find anon API key')
    }
    return anonKey.api_key
  }

  /**
   * Get the project URL
   */
  getProjectUrl(): string {
    return `https://${this.projectRef}.${this.projectBaseUrl}`
  }

  /**
   * Invoke an Edge Function
   */
  async invokeFunction(
    slug: string,
    method: string,
    bearerToken: string,
    managementApiToken?: string
  ): Promise<{ success: boolean; error?: string }> {
    const url = `https://${this.projectRef}.${this.projectBaseUrl}/functions/v1/${slug}`
    const headers: Record<string, string> = {
      Authorization: `Bearer ${bearerToken}`,
      'Content-Type': 'application/json',
    }
    // The stripe-setup function authenticates the caller via the bearer secret,
    // but performs its own Management API operations using a separate token
    // passed out-of-band in this header.
    if (managementApiToken) {
      headers['x-management-api-token'] = managementApiToken
    }
    const response = await fetch(url, {
      method,
      headers,
    })

    if (!response.ok) {
      const text = await response.text()
      return { success: false, error: `${response.status}: ${text}` }
    }

    const result = (await response.json()) as { success?: boolean; error?: string }
    if (result.success === false) {
      return { success: false, error: result.error }
    }

    return { success: true }
  }

  /**
   * Check if a schema exists in the database
   * @param schema The schema name to check (defaults to 'stripe')
   * @returns true if schema exists, false otherwise
   */
  private async schemaExists(schema = 'stripe'): Promise<boolean> {
    try {
      const schemaCheck = (await this.runSQL(
        `SELECT EXISTS (
          SELECT 1 FROM information_schema.schemata
          WHERE schema_name = '${schema}'
        ) as schema_exists`
      )) as { schema_exists: boolean }[]

      return schemaCheck[0].schema_exists === true
    } catch {
      // Return false if query fails
      return false
    }
  }

  /**
   * Reads and parses comment from a schema
   * @param schema schema to read comment from
   * @returns parsed comment or null if either schema or the comment doesn't exist
   */
  private async readAndParseComment(schema = 'stripe'): Promise<StripeSchemaComment | null> {
    const schemaExistsResult = await this.schemaExists(schema)

    if (!schemaExistsResult) {
      return null
    }

    const commentCheck = (await this.runSQL(
      `SELECT obj_description(oid, 'pg_namespace') as comment
         FROM pg_namespace
         WHERE nspname = '${schema}'`
    )) as { comment: string | null }[]

    const comment = commentCheck[0]?.comment ?? null
    const parsedComment = parseSchemaComment(comment)
    return parsedComment
  }

  /**
   * Check if stripe-sync is installed in the database.
   *
   * Uses the Supabase Management API to run SQL queries.
   * Uses duck typing (schema + migrations table) combined with comment validation.
   * Throws error for legacy installations to prevent accidental corruption.
   *
   * @param schema The schema name to check (defaults to 'stripe')
   * @returns true if properly installed with comment marker, false if not installed
   * @throws Error if legacy installation detected (schema exists without comment)
   */
  async isInstalled(schema = 'stripe'): Promise<boolean> {
    try {
      // Check if migrations table exists (either old 'migrations' or new '_migrations')
      const migrationsCheck = (await this.runSQL(
        `SELECT EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = '${schema}' AND table_name IN ('migrations', '_migrations')
        ) as table_exists`
      )) as { table_exists: boolean }[]

      const migrationsTableExists = migrationsCheck[0].table_exists === true

      if (!migrationsTableExists) {
        // Schema exists but no migrations table - incomplete/manual installation
        return false
      }

      const parsedComment = await this.readAndParseComment()

      if (!parsedComment) {
        // Schema doesn't exist - not installed
        return false
      }

      // If schema + migrations table exist but no valid comment, throw error (legacy installation)
      if (parsedComment.status === 'uninstalled') {
        throw new Error(
          `Legacy installation detected: Schema '${schema}' and migrations table exist, but missing stripe-sync comment marker. ` +
            `This may be a legacy installation or manually created schema. ` +
            `Please contact support or manually drop the schema before proceeding.`
        )
      }

      // Check for uninstallation in progress
      if (parsedComment.status === 'uninstalling') {
        return false
      }

      // Check for failed uninstallation (requires manual intervention)
      if (parsedComment.status === 'uninstall error') {
        throw new Error(
          `Uninstallation failed: Schema '${schema}' exists but uninstallation encountered an error. ` +
            `${parsedComment.errorMessage ? `Error: ${parsedComment.errorMessage}` : ''}. Manual cleanup may be required.`
        )
      }

      // Check for incomplete installation (can retry)
      if (parsedComment.status === 'installing') {
        return false
      }

      // Check for failed installation (requires manual intervention)
      if (parsedComment.status === 'install error') {
        throw new Error(
          `Installation failed: Schema '${schema}' exists but installation encountered an error. ` +
            `${parsedComment.errorMessage ? `Error: ${parsedComment.errorMessage}` : ''}. Please uninstall and install again.`
        )
      }

      // All checks passed
      return true
    } catch (error) {
      // Re-throw our custom errors
      if (
        error instanceof Error &&
        (error.message.includes('Legacy installation detected') ||
          error.message.includes('Installation failed') ||
          error.message.includes('Uninstallation failed'))
      ) {
        throw error
      }
      // Other errors return false
      return false
    }
  }

  /**
   * Update installation progress comment on the stripe schema
   */
  async updateComment(comment: StripeSchemaComment): Promise<void> {
    comment.newVersion = pkg.version
    const commentJson = JSON.stringify(comment)
    // Escape single quotes to prevent SQL injection
    const escapedComment = commentJson.replace(/'/g, "''")
    await this.runSQL(`COMMENT ON SCHEMA stripe IS '${escapedComment}'`)
  }

  /**
   * Uninstall stripe-sync from a Supabase project
   * Invokes the stripe-sync edge function's DELETE /setup endpoint which handles cleanup
   * Tracks uninstallation progress via schema comments
   */
  async uninstall(startTime?: number): Promise<void> {
    try {
      // Check if schema exists and mark uninstall as started
      const hasSchema = await this.schemaExists('stripe')
      if (hasSchema) {
        await this.updateComment({ status: 'uninstalling', startTime })
      }

      // Read the setup secret stored in vault at install time to authenticate
      // the uninstall call. The Management API token (this.accessToken) authorizes
      // reading the secret here, and is also forwarded for the function's own
      // Management API cleanup operations.
      const setupSecret = await this.getSetupSecret()
      if (!setupSecret) {
        throw new Error('Setup secret not found in vault; cannot authenticate uninstall')
      }

      const setupResult = await this.invokeFunction(
        'stripe-setup',
        'DELETE',
        setupSecret,
        this.accessToken
      )

      if (!setupResult.success) {
        throw new Error(`Uninstall failed: ${setupResult.error}`)
      }
      // On success, schema is dropped by edge function (no comment update needed)
    } catch (error) {
      // Mark schema with error if it still exists
      try {
        const hasSchema = await this.schemaExists('stripe')
        if (hasSchema) {
          const errorMessage = error instanceof Error ? error.message : String(error)
          await this.updateComment({ status: 'uninstall error', errorMessage })
        }
      } catch (error) {
        throw new Error(
          `Uninstall failed: ${error instanceof Error ? error.message : String(error)}`
        )
      }
      throw new Error(`Uninstall failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async install(
    stripeKey: string,
    packageVersion?: string,
    workerIntervalSeconds?: number,
    rateLimit?: number,
    syncIntervalSeconds?: number,
    startTime?: number,
    skipInitialSync?: boolean
  ): Promise<void> {
    const trimmedStripeKey = stripeKey.trim()
    if (!trimmedStripeKey.startsWith('sk_') && !trimmedStripeKey.startsWith('rk_')) {
      throw new Error('Stripe key should start with "sk_" or "rk_"')
    }

    // Default to 'latest' if no version specified
    const version = packageVersion || 'latest'

    try {
      // Create schema if it doesn't exist (before we can comment on it)
      await this.runSQL(`CREATE SCHEMA IF NOT EXISTS stripe`)

      const existingComment = await this.readAndParseComment()
      // new version now becomes the old version and the current package version
      // will become the new version (upgrade scenrio)
      const oldVersion = existingComment?.newVersion

      // Signal installation started
      await this.updateComment({ status: 'installing', oldVersion, startTime })

      // Set secrets first -- stripe-sync needs STRIPE_SECRET_KEY to run
      const secrets = [{ name: 'STRIPE_SECRET_KEY', value: trimmedStripeKey }]
      if (this.supabaseManagementUrl) {
        secrets.push({ name: 'MANAGEMENT_API_URL', value: this.supabaseManagementUrl })
      }
      if (rateLimit != null) {
        secrets.push({ name: 'RATE_LIMIT', value: String(rateLimit) })
      }
      if (syncIntervalSeconds != null) {
        secrets.push({ name: 'SYNC_INTERVAL', value: String(syncIntervalSeconds) })
      }
      await this.setSecrets(secrets)

      // Deploy edge functions
      const versionedSetup = this.injectPackageVersion(setupFunctionCode, version)
      const versionedWebhook = this.injectPackageVersion(webhookFunctionCode, version)
      const versionedSync = this.injectPackageVersion(syncFunctionCode, version)
      const openApiStaticFiles = [
        {
          path: `oas/${bundledOpenApiSpec.apiVersion}.json`,
          content: bundledOpenApiSpec.json,
          type: 'application/json',
        },
      ]
      await this.deployFunction('stripe-setup', versionedSetup, false)
      await this.deployFunction('stripe-webhook', versionedWebhook, false, openApiStaticFiles)
      await this.deployFunction('stripe-worker', versionedSync, false, openApiStaticFiles)

      // Store the setup secret in vault before invoking the function, since the
      // function authenticates the caller against this value.
      await this.storeSetupSecret()

      // Run setup (migrations + webhook creation)
      // Authenticate with the setup secret; pass the Management token separately
      // for the function's own Management API operations.
      const setupResult = await this.invokeFunction(
        'stripe-setup',
        'POST',
        this.setupSecret,
        this.accessToken
      )

      if (!setupResult.success) {
        throw new Error(`Setup failed: ${setupResult.error}`)
      }

      // Setup pg_cron - this is required for automatic syncing
      await this.setupPgCronJob(workerIntervalSeconds)

      // Set the comment status to installed here before invoking first sync
      // because the installation is effectively done at this time
      await this.updateComment({ status: 'installed', oldVersion })

      // Invoke sync immediately to trigger first sync for better UX on Supabase
      // dashboard. We want to see the first sync run immediately after an installation.
      // This is done after marking the installation as completed in the comment because
      // running the sync might take some time and timeout the actual installation
      // if done before.
      if (!skipInitialSync) {
        try {
          await this.invokeFunction('stripe-worker', 'POST', this.workerSecret)
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : String(error)
          console.warn(`Failed to invoke stripe-worker: ${errorMessage}`)
        }
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      try {
        await this.updateComment({ status: 'install error', errorMessage })
      } catch {
        // Schema may not exist if early steps failed -- don't mask the original error
      }
      throw error
    }
  }
}

export async function install(params: {
  supabaseAccessToken: string
  supabaseProjectRef: string
  stripeKey: string
  packageVersion?: string
  workerIntervalSeconds?: number
  baseProjectUrl?: string
  supabaseManagementUrl?: string
  rateLimit?: number
  syncIntervalSeconds?: number
  startTime?: number
  skipInitialSync?: boolean
}): Promise<void> {
  const {
    supabaseAccessToken,
    supabaseProjectRef,
    stripeKey,
    packageVersion,
    workerIntervalSeconds,
    rateLimit,
    syncIntervalSeconds,
    startTime,
    skipInitialSync,
  } = params

  const client = new SupabaseSetupClient({
    accessToken: supabaseAccessToken,
    projectRef: supabaseProjectRef,
    projectBaseUrl: params.baseProjectUrl,
    supabaseManagementUrl: params.supabaseManagementUrl,
  })

  await client.install(
    stripeKey,
    packageVersion,
    workerIntervalSeconds,
    rateLimit,
    syncIntervalSeconds,
    startTime,
    skipInitialSync
  )
}

export async function uninstall(params: {
  supabaseAccessToken: string
  supabaseProjectRef: string
  baseProjectUrl?: string
  supabaseManagementUrl?: string
  startTime?: number
}): Promise<void> {
  const { supabaseAccessToken, supabaseProjectRef, startTime } = params

  const client = new SupabaseSetupClient({
    accessToken: supabaseAccessToken,
    projectRef: supabaseProjectRef,
    projectBaseUrl: params.baseProjectUrl,
    supabaseManagementUrl: params.supabaseManagementUrl,
  })

  await client.uninstall(startTime)
}

export function getCurrentVersion(): string {
  return pkg.version
}
