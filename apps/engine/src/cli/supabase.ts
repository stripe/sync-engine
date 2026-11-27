import { defineCommand } from 'citty'

const projectArgs = {
  token: {
    type: 'string' as const,
    description: 'Supabase access token (or SUPABASE_ACCESS_TOKEN env)',
  },
  project: {
    type: 'string' as const,
    description: 'Supabase project ref (or SUPABASE_PROJECT_REF env)',
  },
}

function resolveProject(args: { token?: string; project?: string }) {
  const supabaseAccessToken = args.token || process.env.SUPABASE_ACCESS_TOKEN
  const supabaseProjectRef = args.project || process.env.SUPABASE_PROJECT_REF
  if (!supabaseAccessToken) throw new Error('Missing --token or SUPABASE_ACCESS_TOKEN env')
  if (!supabaseProjectRef) throw new Error('Missing --project or SUPABASE_PROJECT_REF env')
  const supabaseManagementUrl = process.env.SUPABASE_MANAGEMENT_URL
  return { supabaseAccessToken, supabaseProjectRef, supabaseManagementUrl }
}

const installCmd = defineCommand({
  meta: {
    name: 'install',
    description: 'Deploy Stripe sync edge functions, webhook, and pg_cron job to a Supabase project',
  },
  args: {
    ...projectArgs,
    'stripe-api-key': {
      type: 'string',
      description: 'Stripe API key (or STRIPE_API_KEY env)',
    },
  },
  async run({ args }) {
    const stripeKey = args['stripe-api-key'] || process.env.STRIPE_API_KEY
    if (!stripeKey) throw new Error('Missing --stripe-api-key or STRIPE_API_KEY env')
    const project = resolveProject(args)

    const { install } = await import('@stripe/sync-integration-supabase')
    process.stderr.write(`Installing Stripe Sync into Supabase project ${project.supabaseProjectRef}...\n`)
    await install({ ...project, stripeKey, startTime: Date.now() })
    process.stderr.write(
      `Installed. Stripe data will sync into the "stripe" schema:\n` +
        `  https://supabase.com/dashboard/project/${project.supabaseProjectRef}/editor\n`
    )
  },
})

const uninstallCmd = defineCommand({
  meta: {
    name: 'uninstall',
    description: 'Remove Stripe sync edge functions, webhook, cron job, and the stripe schema',
  },
  args: projectArgs,
  async run({ args }) {
    const project = resolveProject(args)

    const { uninstall } = await import('@stripe/sync-integration-supabase')
    process.stderr.write(`Uninstalling Stripe Sync from Supabase project ${project.supabaseProjectRef}...\n`)
    await uninstall({ ...project, startTime: Date.now() })
    process.stderr.write('Uninstalled.\n')
  },
})

export function createSupabaseCmd() {
  return defineCommand({
    meta: { name: 'supabase', description: 'Install Stripe Sync into a Supabase project' },
    subCommands: { install: installCmd, uninstall: uninstallCmd },
  })
}
