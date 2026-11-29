---
title: Repo map & experimental
description: Repository layout, shipped vs. experimental packages, deployment models, experimental connector pairs, and how specs/ is used.
---

# Repo map & experimental

The Sync Message Protocol currently powers Stripe to PostgreSQL via the npm package and Supabase connector. The other connectors (`source-metronome`, `destination-redis`, `destination-google-sheets`, `destination-sqlite`) and `apps/service` (Temporal) are experimental implementations and not officially released.

## Repository map

### `apps/`

| Directory | Status | Purpose |
| --- | --- | --- |
| `apps/engine` | **Shipped** | Core engine library, `npx @stripe/sync-engine` CLI (`sync`, `serve`, `supabase`), and stateless HTTP API. |
| `apps/supabase` | **Shipped** | Deno Edge Functions deployed by `npx @stripe/sync-engine supabase install`. |
| `apps/website` | **Shipped** | Documentation and landing site (Next.js). |
| `apps/service` | Experimental / unreleased | Stateful Temporal workflow service for long-running multi-pipeline orchestration and webhook ingress. |
| `apps/dashboard` | Experimental / unreleased | React SPA for managing pipelines against `apps/service`. |
| `apps/visualizer` | Experimental / unreleased | Next.js browser tool for exploring synced Stripe data locally with PGlite. |

### `packages/`

| Directory | Status | Purpose |
| --- | --- | --- |
| `packages/protocol` | **Shipped / Core** | NDJSON message schemas, `Source` / `Destination` interfaces, Zod schemas, and connector CLI helpers. |
| `packages/source-stripe` | **Shipped** | Stripe source connector (OpenAPI discovery, binary-subdivision backfill, Events API, webhooks, WebSocket). |
| `packages/destination-postgres` | **Shipped** | PostgreSQL destination connector (catalog-driven schema projection, batched upserts/deletes, staleness gating). |
| `packages/state-postgres` | **Shipped** | PostgreSQL state store and embedded migrations for persisting sync checkpoints. |
| `packages/openapi` | **Shipped / Core** | Stripe OpenAPI spec bundling, version resolution, and schema parsing. |
| `packages/util-postgres` | **Shipped / Core** | Shared Postgres utilities (connection helpers, upserts, rate limiting). |
| `packages/logger` | **Shipped / Core** | Structured `pino` logging and terminal progress rendering (`ink`). |
| `packages/hono-zod-openapi` | **Shipped / Core** | Hono + Zod OpenAPI integration powering the `serve` HTTP API spec. |
| `packages/source-metronome` | Experimental / unreleased | Metronome billing API source connector. |
| `packages/source-postgres` | Experimental / unreleased | PostgreSQL source connector (for reverse-sync pipelines). |
| `packages/destination-stripe` | Experimental / unreleased | Stripe API destination connector (reverse sync). |
| `packages/destination-redis` | Experimental / unreleased | Redis destination connector. |
| `packages/destination-google-sheets` | Experimental / unreleased | Google Sheets destination connector. |
| `packages/destination-sqlite` | Experimental / unreleased | SQLite destination connector. |
| `packages/test-utils` | Internal | Shared test fixtures, Postgres helpers, and mock servers. |
| `packages/ts-cli` | Internal | Generic TypeScript module CLI runner used during development. |

## Deployment models

See [Overview → many deployment targets](/docs/architecture#many-deployment-targets) for library, CLI, and Docker usage snippets. Here is how each deployment shape maps to the monorepo:

| Model | Package / entrypoint | Status | When to use |
| --- | --- | --- | --- |
| Library | `apps/engine` (`@stripe/sync-engine`) | **Shipped** | Embedding the runtime in a product or integration that already owns scheduling and persistence. |
| CLI (`sync`) | `apps/engine` (`npx @stripe/sync-engine sync`) | **Shipped** | One-shot backfills, scheduled cron jobs, local debugging, and connector development. |
| Stateless HTTP / Docker (`serve`) | `apps/engine` (`dist/bin/serve.js`) | **Shipped** | Remote workers, webhooks, or CLIs (`--engine-url`) invoking `POST /pipeline_sync` and `POST /pipeline_sync_batch`. |
| Supabase Edge Functions | `apps/supabase` (`supabase install`) | **Shipped** | One-command install of Deno Edge Functions, managed Stripe webhook, and `pg_cron` backfill inside Supabase. |
| Temporal orchestration service | `apps/service` (`dist/bin/sync-service.js`) | Experimental / unreleased | Stateful multi-pipeline orchestrator built on Temporal workflows for continuous sync management. |

## Experimental connector pairs

### source-metronome | destination-redis

Exercises the protocol against a low-latency serving target rather than a relational warehouse.

- single seconds data sync latency
  - goal is near-real-time movement into a fast serving layer
  - pressures orchestration overhead, batching, and transport choices
- single ms query latency without relying on the internet
  - downstream shape can optimize for local low-latency reads
  - shows the architecture is not limited to warehouse-style sinks

### source-postgres | destination-stripe

Exercises reverse sync—streaming relational records from PostgreSQL back into Stripe for both standard and custom objects.

- Sync both standard AND custom objects into Stripe
  - shows the architecture can also support reverse sync paths
  - destination semantics matter as much as source semantics here
- standard
  - customer
    - canonical standard object example
  - products
    - another standard object with a different lifecycle and shape
- custom
  - locations
    - example tenant-specific entity
  - devices
    - another custom entity showing the pattern is reusable

## About `specs/`

The [`specs/`](https://github.com/stripe/sync-engine/tree/dev/specs) directory in the GitHub repository contains working architecture notes, protocol specifications, and design decision records (DDRs) maintained during development — including context written for contributors and coding agents.

Treat `specs/` as living engineering notes rather than proofread user-facing documentation. User-facing guides and reference docs live here under `/docs`.
