import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const installMock = vi.fn()
const uninstallMock = vi.fn()

vi.mock('@stripe/sync-integration-supabase', () => ({
  install: installMock,
  uninstall: uninstallMock,
}))

type SubCmd = { run?: (ctx: { args: Record<string, unknown> }) => Promise<void> }

describe('supabase cli', () => {
  const envKeys = [
    'STRIPE_API_KEY',
    'SUPABASE_ACCESS_TOKEN',
    'SUPABASE_PROJECT_REF',
    'SUPABASE_MANAGEMENT_URL',
  ]
  const savedEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    vi.clearAllMocks()
    for (const key of envKeys) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
    installMock.mockResolvedValue(undefined)
    uninstallMock.mockResolvedValue(undefined)
  })

  afterEach(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
  })

  it('throws clear errors when required args/env are missing', async () => {
    const { createSupabaseCmd } = await import('../cli/supabase.js')
    const installCmd = createSupabaseCmd().subCommands?.install as SubCmd
    const uninstallCmd = createSupabaseCmd().subCommands?.uninstall as SubCmd

    await expect(installCmd.run?.({ args: {} })).rejects.toThrow(/STRIPE_API_KEY/)
    await expect(
      installCmd.run?.({ args: { 'stripe-api-key': 'sk_test_123' } })
    ).rejects.toThrow(/SUPABASE_ACCESS_TOKEN/)
    await expect(
      uninstallCmd.run?.({ args: { token: 'sbp_tok' } })
    ).rejects.toThrow(/SUPABASE_PROJECT_REF/)
  })

  it('forwards flags and SUPABASE_MANAGEMENT_URL env to install()', async () => {
    process.env.SUPABASE_MANAGEMENT_URL = 'http://127.0.0.1:9999'
    const { createSupabaseCmd } = await import('../cli/supabase.js')
    const installCmd = createSupabaseCmd().subCommands?.install as SubCmd

    await installCmd.run?.({
      args: { token: 'sbp_tok', project: 'proj_123', 'stripe-api-key': 'sk_test_123' },
    })

    expect(installMock).toHaveBeenCalledWith(
      expect.objectContaining({
        supabaseAccessToken: 'sbp_tok',
        supabaseProjectRef: 'proj_123',
        supabaseManagementUrl: 'http://127.0.0.1:9999',
        stripeKey: 'sk_test_123',
      })
    )
  })

  it('forwards env vars to uninstall()', async () => {
    process.env.SUPABASE_ACCESS_TOKEN = 'sbp_env_tok'
    process.env.SUPABASE_PROJECT_REF = 'proj_env'
    process.env.SUPABASE_MANAGEMENT_URL = 'http://127.0.0.1:9999'
    const { createSupabaseCmd } = await import('../cli/supabase.js')
    const uninstallCmd = createSupabaseCmd().subCommands?.uninstall as SubCmd

    await uninstallCmd.run?.({ args: {} })

    expect(uninstallMock).toHaveBeenCalledWith(
      expect.objectContaining({
        supabaseAccessToken: 'sbp_env_tok',
        supabaseProjectRef: 'proj_env',
        supabaseManagementUrl: 'http://127.0.0.1:9999',
      })
    )
  })
})
