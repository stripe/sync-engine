import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { runCommand, type CommandDef } from 'citty'

export interface WizardOptions {
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  env?: NodeJS.ProcessEnv
}

type ActionId = 'sync' | 'supabase-install' | 'serve'

interface MenuOption {
  id: ActionId
  label: string
}

function createAbortError(): Error {
  const err = new Error('Cancelled')
  err.name = 'AbortError'
  return err
}

function isCancelError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

async function hasSubCommand(program: CommandDef<any>, name: string): Promise<boolean> {
  const subs =
    typeof program.subCommands === 'function' ? await program.subCommands() : await program.subCommands
  return Boolean(subs && name in subs)
}

export async function runInteractiveWizard(
  program: CommandDef<any>,
  options: WizardOptions = {}
): Promise<void> {
  const input = options.input ?? process.stdin
  const output = options.output ?? process.stdout
  const env = options.env ?? process.env
  const isTTY = Boolean((input as NodeJS.ReadStream).isTTY)

  let muted = false
  const maskedOutput = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) output.write(chunk, encoding, callback)
      else callback()
    },
  })

  const hasSupabase = await hasSubCommand(program, 'supabase')
  const rl = createInterface({ input, output: maskedOutput, terminal: isTTY })
  let cancelled = false
  rl.on('SIGINT', () => {
    cancelled = true
    rl.close()
  })
  const lines = rl[Symbol.asyncIterator]()

  const ask = async (
    label: string,
    opts: { defaultValue?: string; envHint?: string; secret?: boolean; required?: boolean } = {}
  ): Promise<string> => {
    const hint = opts.envHint
      ? ` [from ${opts.envHint}]`
      : opts.defaultValue
        ? ` [${opts.defaultValue}]`
        : ''

    while (true) {
      if (cancelled) throw createAbortError()
      output.write(`${label}${hint}: `)
      if (opts.secret) muted = true
      let result: IteratorResult<string>
      try {
        result = await lines.next()
      } finally {
        if (opts.secret) {
          muted = false
          if (isTTY && !cancelled) output.write('\n')
        }
      }
      if (cancelled || result.done) throw createAbortError()
      const value = result.value.trim() || opts.defaultValue || ''
      if (value || !opts.required) return value
      output.write('  Value is required.\n')
    }
  }

  let commandArgs: string[]
  try {
    const menu: MenuOption[] = [{ id: 'sync', label: 'Sync Stripe to Postgres (sync)' }]
    if (hasSupabase) {
      menu.push({ id: 'supabase-install', label: 'Install into Supabase (supabase install)' })
    }
    menu.push({ id: 'serve', label: 'Start HTTP API server (serve)' })

    output.write('\nStripe Sync Engine\n\nWhat would you like to do?\n')
    menu.forEach((item, idx) => output.write(`  ${idx + 1}. ${item.label}\n`))
    output.write('\n')

    let choice: MenuOption | undefined
    while (!choice) {
      const answer = await ask('Select an option', { defaultValue: '1' })
      const index = Number.parseInt(answer, 10) - 1
      if (/^\d+$/.test(answer) && index >= 0 && index < menu.length) {
        choice = menu[index]
      } else {
        output.write(`  Please enter a number between 1 and ${menu.length}.\n`)
      }
    }

    output.write('\n')
    let oneLiner: string

    if (choice.id === 'sync') {
      const stripeKey = await ask('Stripe API key', {
        defaultValue: env.STRIPE_API_KEY,
        envHint: env.STRIPE_API_KEY ? 'STRIPE_API_KEY' : undefined,
        secret: true,
        required: true,
      })
      const postgresUrl = await ask('Postgres URL', {
        defaultValue: env.POSTGRES_URL,
        envHint: env.POSTGRES_URL ? 'POSTGRES_URL' : undefined,
        secret: true,
        required: true,
      })
      const schema = await ask('Postgres schema', { defaultValue: 'public' })
      commandArgs = [
        'sync',
        '--stripe-api-key',
        stripeKey,
        '--postgres-url',
        postgresUrl,
        '--postgres-schema',
        schema,
      ]
      const schemaFlag = schema !== 'public' ? ` --postgres-schema ${schema}` : ''
      oneLiner = `npx @stripe/sync-engine sync --stripe-api-key "$STRIPE_API_KEY" --postgres-url "$POSTGRES_URL"${schemaFlag}`
    } else if (choice.id === 'supabase-install') {
      const stripeKey = await ask('Stripe API key', {
        defaultValue: env.STRIPE_API_KEY,
        envHint: env.STRIPE_API_KEY ? 'STRIPE_API_KEY' : undefined,
        secret: true,
        required: true,
      })
      const accessToken = await ask('Supabase access token', {
        defaultValue: env.SUPABASE_ACCESS_TOKEN,
        envHint: env.SUPABASE_ACCESS_TOKEN ? 'SUPABASE_ACCESS_TOKEN' : undefined,
        secret: true,
        required: true,
      })
      const projectRef = await ask('Supabase project ref', {
        defaultValue: env.SUPABASE_PROJECT_REF,
        required: true,
      })
      commandArgs = [
        'supabase',
        'install',
        '--stripe-api-key',
        stripeKey,
        '--supabase-access-token',
        accessToken,
        '--supabase-project-ref',
        projectRef,
      ]
      oneLiner = `npx @stripe/sync-engine supabase install --stripe-api-key "$STRIPE_API_KEY" --supabase-access-token "$SUPABASE_ACCESS_TOKEN" --supabase-project-ref ${projectRef}`
    } else {
      const port = await ask('Port', { defaultValue: env.PORT || '3000' })
      commandArgs = ['serve', '--port', port]
      oneLiner = `npx @stripe/sync-engine serve --port ${port}`
    }

    output.write(`\nEquivalent command:\n  ${oneLiner}\n\n`)
  } catch (err) {
    if (isCancelError(err)) {
      output.write('\nCancelled.\n')
      return
    }
    throw err
  } finally {
    rl.close()
  }

  await runCommand(program, { rawArgs: commandArgs })
}
