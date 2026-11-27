---
title: Sync & Serve
description: Sync Stripe data to Postgres, stream live events, and run the HTTP server with @stripe/sync-engine.
---

# Sync & Serve

Run `@stripe/sync-engine` directly with `npx`, no global install is required.

## Prerequisites

- **Node.js 24+**
- A **Stripe API key** (`sk_test_...`, `sk_live_...`, or a restricted key `rk_...`)
- A **PostgreSQL** connection string

## 1. Run a sync

```sh
npx @stripe/sync-engine sync \
  --stripe-api-key sk_test_... \
  --postgres-url postgresql://localhost:5432/mydb \
  --postgres-schema stripe
```

Or pass credentials via environment variables (a `.env` file in the working directory is loaded automatically):

```sh
export STRIPE_API_KEY=sk_test_...
export POSTGRES_URL=postgresql://localhost:5432/mydb

npx @stripe/sync-engine sync --postgres-schema stripe
```

### Common options

Sync a subset of streams instead of all discovered streams:

```sh
npx @stripe/sync-engine sync \
  --postgres-schema stripe \
  --streams customer,invoice,subscription
```

Stay alive after backfill to receive real-time events over WebSocket (requires a test-mode `sk_test_...` key):

```sh
npx @stripe/sync-engine sync \
  --postgres-schema stripe \
  --websocket
```

Cap records per stream or total runtime (mostly for testing locally):

```sh
npx @stripe/sync-engine sync \
  --postgres-schema stripe \
  --backfill-limit 100 \
  --time-limit 60
```

## 2. Query your data

```sql
SELECT id, email, name, created
FROM stripe.customer
ORDER BY created DESC
LIMIT 10;
```

```sql
SELECT status, count(*), sum(amount_paid) AS total_paid
FROM stripe.invoice
GROUP BY status;
```

## 3. Run the HTTP server (optional)

If you want to self-host `@stripe/sync-engine` as a stateless HTTP service, e.g in Docker or alongside your backend so cron jobs, workers, or webhook handlers can trigger syncs over HTTP: start the server (defaults to port `3000`)

```sh
npx @stripe/sync-engine serve --port 3000
```

You can also point the `sync` CLI at a running server with `--engine-url` to offload execution:

```sh
npx @stripe/sync-engine sync \
  --engine-url http://localhost:3000 \
  --postgres-schema stripe
```

The server exposes interactive API docs at `GET /docs` (an OpenAPI 3.1 spec at `GET /openapi.json`) and sync endpoints at `POST /pipeline_sync` and `POST /pipeline_sync_batch`.

## Next steps

- Deploying to Supabase? See [Supabase integration](/docs/supabase).
- Need all commands, flags, and endpoints? See [CLI reference](/docs/configuration).
- Want to inspect the generated table layout? See [Schema & Tables](/docs/schema).
