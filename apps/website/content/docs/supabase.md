---
title: Supabase integration
description: Deploy Stripe Sync Edge Functions, a managed webhook, and a pg_cron job to a Supabase project.
---

# Supabase integration

The `supabase` subcommand installs Stripe Sync directly into a Supabase project, syncing Stripe data into a `stripe` schema automatically.

## Prerequisites

- A **Supabase project ref**
- A **Supabase personal access token** (`sbp_...`) from [supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens)
- A **Stripe API key** (`sk_...` or `rk_...`)

## Install

```sh
npx @stripe/sync-engine supabase install \
  --project your-project-ref \
  --token sbp_... \
  --stripe-api-key sk_test_...
```

Or use environment variables:

```sh
export SUPABASE_PROJECT_REF=your-project-ref
export SUPABASE_ACCESS_TOKEN=sbp_...
export STRIPE_API_KEY=sk_test_...

npx @stripe/sync-engine supabase install
```

| Flag | Environment variable | Description |
| --- | --- | --- |
| `--project` | `SUPABASE_PROJECT_REF` | Supabase project reference ID |
| `--token` | `SUPABASE_ACCESS_TOKEN` | Supabase Management API access token |
| `--stripe-api-key` | `STRIPE_API_KEY` | Stripe API key (`sk_...` or `rk_...`) |

## What gets installed in your Supabase Project

1. **The `stripe` schema** — target tables plus four metadata objects (`_migrations`, `_sync_state`, `_sync_runs`, and the `sync_runs` view).
2. **Three Edge Functions**:
   - `stripe-setup` — runs migrations, registers the webhook, reports status, and handles uninstall.
   - `stripe-webhook` — verifies signatures and applies live Stripe webhook events.
   - `stripe-worker` — runs bounded backfill passes and persists per-stream checkpoints in `stripe._sync_state`.
3. **Managed Stripe webhook** — registered in Stripe (`enabled_events: ['*']`) pointing to `/functions/v1/stripe-webhook`.
4. **`pg_cron` job (`stripe-sync-worker`)** — invokes `stripe-worker` every **30 seconds** by default, authenticated via a Supabase Vault secret.

### Default synced objects

Supabase installs sync 18 default Stripe objects:

`product`, `coupon`, `price`, `plan`, `customer`, `subscription`, `subscription_schedule`, `invoice`, `charge`, `setup_intent`, `payment_method`, `payment_intent`, `tax_id`, `credit_note`, `dispute`, `early_fraud_warning`, `refund`, `checkout_session`.

Once installation finishes, open the Supabase Table Editor to browse the `stripe` schema:

```text
https://supabase.com/dashboard/project/<your-project-ref>/editor
```

## Uninstall

Remove the Edge Functions, managed Stripe webhook, `pg_cron` job, secrets, and `stripe` schema:

```sh
npx @stripe/sync-engine supabase uninstall \
  --project your-project-ref \
  --token sbp_...
```

> **Warning:** `supabase uninstall` runs `DROP SCHEMA IF EXISTS "stripe" CASCADE`. Back up any custom views or dependent objects first.

## Appendix

[Supabase's Stripe Sync Engine announcement](https://supabase.com/blog/stripe-sync-engine-integration)