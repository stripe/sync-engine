---
title: CLI reference
description: Reference for @stripe/sync-engine commands, flags, environment variables, and HTTP API endpoints.
---

# CLI reference

`@stripe/sync-engine` exposes three user-facing commands depending on how you want to run your sync:

| Command | When to use it |
| --- | --- |
| `sync` | One-shot backfill into any Postgres database, or live test-mode streaming (`--websocket`) during local development. |
| `supabase install` / `uninstall` | Hands-off continuous sync in a Supabase project — deploys Edge Functions, a managed webhook, and a `pg_cron` worker. |
| `serve` | Self-hosted stateless HTTP microservice for syncing data from your backend, cron, or container. |

## `sync`

**When to use it:** You want to backfill Stripe objects into any PostgreSQL database from your terminal or CI, or stream live test-mode events locally with `--websocket`.

```sh
npx @stripe/sync-engine sync \
  --stripe-api-key sk_test_... \
  --postgres-url postgresql://localhost:5432/mydb \
  --postgres-schema stripe
```

### Source (Stripe)

| Flag | Env var | Default | Description |
| --- | --- | --- | --- |
| `--stripe-api-key` | `STRIPE_API_KEY` | — | Stripe API key (required) |
| `--stripe-base-url` | — | `https://api.stripe.com` | Override Stripe API base URL |
| `--stripe-rate-limit` | — | `20` live / `10` test | Max Stripe API requests per second |
| `--websocket` | — | `false` | Stay alive for real-time WebSocket events (test-mode `sk_test_...` keys only) |
| `--backfill-limit <n>` | — | — | Max records to backfill per stream |

### Destination (Postgres)

| Flag | Env var | Default | Description |
| --- | --- | --- | --- |
| `--postgres-url` | `POSTGRES_URL` | — | Postgres connection string (required) |
| `--postgres-schema` | — | `public` | Target Postgres schema (e.g. `stripe`) |

### Sync behavior

| Flag | Default | Description |
| --- | --- | --- |
| `--streams` | all | Comma-separated stream names (e.g. `customer,invoice`) |
| `--time-limit <sec>` | — | Stop the sync after N seconds |
| `--engine-url <url>` | — | Send the sync to a running `serve` instance instead of running in-process |
| `--plain` | `false` | Plain text output without Ink/ANSI UI (useful in CI or pipes) |

## `supabase`

**When to use it:** You already use Supabase and want continuous Stripe sync without hosting a server or worker yourself. `supabase install` deploys Edge Functions, registers a managed Stripe webhook, and schedules a `pg_cron` worker that writes into a `stripe` schema.

```sh
npx @stripe/sync-engine supabase install \
  --project your-project-ref \
  --token sbp_... \
  --stripe-api-key sk_test_...
```

To remove the Edge Functions, webhook, `pg_cron` job, secrets, and `stripe` schema:

```sh
npx @stripe/sync-engine supabase uninstall \
  --project your-project-ref \
  --token sbp_...
```

| Flag | Env var | Required for | Description |
| --- | --- | --- | --- |
| `--project` | `SUPABASE_PROJECT_REF` | `install`, `uninstall` | Supabase project reference ID |
| `--token` | `SUPABASE_ACCESS_TOKEN` | `install`, `uninstall` | Supabase Management API access token (`sbp_...`) |
| `--stripe-api-key` | `STRIPE_API_KEY` | `install` | Stripe API key (`sk_...` or `rk_...`) |

See [Supabase integration](/docs/supabase) for a full walkthrough of what gets installed.

## `serve`

**When to use it:** You want to run `@stripe/sync-engine` as a stateless HTTP microservice (for example, in Docker, Kubernetes, or alongside your backend) so your own services, cron jobs, or webhook handlers can:

- Trigger bounded, resumable syncs over HTTP (`POST /pipeline_sync` streams NDJSON with checkpoint `state` and `time_limit`; `POST /pipeline_sync_batch` returns a single JSON summary).
- Push incoming Stripe webhook events directly into Postgres without running a backfill (by passing `stdin` messages to `POST /pipeline_sync`).
- Offload `npx @stripe/sync-engine sync --engine-url http://...` runs to a remote instance that already has network access to Postgres.

```sh
npx @stripe/sync-engine serve --port 3000
```

For Docker and self-hosted deployments, the package also ships `sync-engine-serve` — a bundled-only server binary that reads `PORT` and disables dynamic PATH/npm connector discovery.

### Flags

| Flag | Env var | Default | Description |
| --- | --- | --- | --- |
| `--port <n>` | `PORT` | `3000` | Port to listen on |
| `--connectors-from-command-map` | — | — | *(Advanced)* Explicit custom connector command mappings (JSON or `@file`) |
| `--no-connectors-from-path` | — | `false` | *(Advanced)* Disable PATH-based connector discovery |
| `--connectors-from-npm` | — | `false` | *(Advanced)* Enable automatic npm connector downloads |

### HTTP API endpoints

When running `serve`, the stateless HTTP API exposes:

| Method & path | Description |
| --- | --- |
| `GET /health` | Health check |
| `GET /docs` | Interactive API reference (Scalar) |
| `GET /openapi.json` | OpenAPI 3.1 specification |
| `POST /pipeline_sync` | Stream a sync run as NDJSON (supports `state` checkpoints, `time_limit`, and push-mode `stdin`) |
| `POST /pipeline_sync_batch` | Run a bounded sync and return the final JSON summary |
| `POST /pipeline_setup` | Create destination schema and tables |
| `POST /pipeline_check` | Validate source and destination connectivity |
| `POST /pipeline_teardown` | Drop non-protected destination schema |
| `POST /source_discover` | Discover available streams and schemas from a source |

## Configuration precedence

Explicit CLI flags override environment variables, which override built-in defaults. A `.env` file in the current working directory is loaded automatically.
