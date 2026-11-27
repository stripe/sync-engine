---
title: Stripe Sync Engine
description: Sync Stripe data into PostgreSQL — backfill historical objects and keep them up to date with live events.
---

# Stripe Sync Engine

`@stripe/sync-engine` is a package that syncs Stripe objects into PostgreSQL. It discovers tables and columns from Stripe's OpenAPI specification, backfills historical data, and keeps tables current via live events. Query Stripe using SQL instead of using the API.

## Quick start

Run a sync into any Postgres database:

```sh
npx @stripe/sync-engine sync \
  --stripe-api-key sk_test_... \
  --postgres-url postgresql://localhost:5432/mydb \
  --postgres-schema stripe
```

Or deploy Edge Functions, a Stripe webhook, and a `pg_cron` job directly into a Supabase project:

```sh
npx @stripe/sync-engine supabase install \
  --project your-project-ref \
  --token sbp_... \
  --stripe-api-key sk_test_...
```

## Table of contents

- [Sync & Serve](/docs/sync-and-serve) — run a sync, stream live events, query Postgres, and run the HTTP server.
- [Supabase integration](/docs/supabase) — one-command deployment into a Supabase project.
- [CLI reference](/docs/configuration) — commands, flags, environment variables, and HTTP API endpoints.
- [Schema & Tables](/docs/schema) — generated columns, primary keys, upserts, and deletes.
