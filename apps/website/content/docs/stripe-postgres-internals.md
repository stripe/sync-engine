---
title: Stripe & Postgres internals
description: How source-stripe, binary subdivision, destination-postgres, the engine, backfill loops, real-time webhooks, and local proxy workflows fit together.
---

# Stripe & Postgres internals

The shipped production path pairs `source-stripe` with `destination-postgres` through the core engine over the Sync Message Protocol. This page walks through OpenAPI-driven discovery, time-range binary subdivision, catalog-driven schema projection, bounded backfill loops, real-time webhook ingress, and local proxy debugging.

## source-stripe

`source-stripe` derives its stream catalog directly from Stripe's OpenAPI specification rather than hand-maintained table definitions, and isolates token-bucket rate limiting from HTTP retry backoff so concurrent workers stay within account limits.

- `discover`
  - OpenAPI-driven and cached by API version
  - stamps account-specific catalog details such as `_account_id` enum constraints
- `setup`
  - resolves account metadata
  - creates or reuses managed webhook configuration
- `read`
  - supports both backfill and event-driven flows
  - emits records, checkpoints, logs, and stream status events
- `rate limits`
  - every list API page fetch goes through `withRateLimit(listFn, rateLimiter)`
  - default token bucket is `config.rate_limit ?? (liveMode ? 50 : 10)` requests/sec
  - HTTP retries are separate: `429`, `5xx`, and retryable network errors back off and honor `Retry-After`

## source-stripe: binary subdivision

Sequential cursor pagination bottlenecks on one request at a time over large accounts. When an endpoint supports `created` range filters, `source-stripe` uses time-range binary subdivision—recursively splitting older history into a bounded concurrent work queue that adapts to skewed data density.

- only used when the Stripe endpoint supports created-time filtering
- oldest record on the fetched page becomes the boundary
- boundary slice keeps the cursor
- older remainder is split into equal time slices with `cursor = null`
- `streamingSubdivide` runs child ranges as a concurrent work queue
- if a child still has more data, split again
- if created filters are unsupported, fall back to sequential pagination
- density intuition:
  ```text
  [Jan ------------------------------- Apr)
  sparse     sparse     dense dense dense
                           ^
                        boundary
  ```

```text
[Initial time range: [Jan 1 .. Apr 1)]
                  |
                  v
          [Fetch one page]  <--- - - [Rate limiter: wait before every fetch]
                  |
                  v
         {Cursor returned?}
           /            \
         No              Yes
         /                \
        v                  v
     [Done]    [Oldest record on page becomes boundary]
                  /                               \
                 v                                 v
   [Keep boundary slice               [Split older remainder
       with cursor]                   into equal time slices] <----------------+
            |                           /                 \                    |
            v                          v                   v                   |
    [Boundary range          [Older range A        [Older range B              |
      cursor kept]            cursor = null]        cursor = null]             |
            \                       |                     /                    |
             \                      |                    /                     |
              +------------> [streamingSubdivide        /                      |
                                 work queue] <---------+                       |
                                    |                                          |
                                    v                                          |
                        [Fetch children in parallel]                           |
                                    |                                          |
                                    v                                          |
                         {Child returns cursor?}                               |
                           /                 \                                 |
                         No                   Yes -----------------------------+
                         /
                        v
                     [Done]
```

## destination-postgres

`destination-postgres` is intentionally source-agnostic: it projects tables and constraints from the source-emitted catalog and uses source-stamped metadata such as `_updated_at` to enforce staleness gating against out-of-order writes at the database boundary.

- `setup`
  - projects schema from the discovered catalog
  - does not need hardcoded table definitions
- `write`
  - flows through upsert and delete paths
  - enforces staleness gating and enum constraints at the database boundary
- important point
  - behavior stays generic
  - it relies on the protocol contract, the catalog, and source-stamped fields such as `_updated_at`

## role of the engine

The engine turns raw connector streams into bounded, observable sync runs that can stop cleanly at any destination-acknowledged `source_state` boundary rather than requiring a single process to exhaust the source in one shot.

- concept of a single sync run
  - one bounded attempt to move state forward
  - includes params, current checkpoint state, and a resulting output stream
  - may stop at a safe continuation boundary instead of exhausting the source
- progress tracking
  - progress comes from state, stream status, logs, and terminal output
  - orchestration can only make good decisions if liveness is explicit

## source-stripe | destination-postgres

Composing the two connectors through the engine yields the shipped Stripe → PostgreSQL pipeline:

- main production-shaped path in the repo
- Stripe source discovers streams and emits source-owned state
- Postgres destination projects schema and applies durable writes
- engine and service glue the two into resumable sync behavior

## Putting it all together: backfill

A full backfill loops over bounded sync batches, threading each destination-committed `syncState` into the next step until `eof.has_more` is `false`.

```ts
pipelineBackfill(pipelineId, { syncState }) {
  while (true) {
    result = backfillStep({ pipelineSync }, pipelineId, {
      syncState,
    })

    syncState = result.syncState

    if (!result.eof.has_more) {
      return result.eof
    }
  }
}
```

## Putting it all together: webhook real time

Real-time updates reuse the exact same `Source` → `Engine` → `Destination` pipeline; verified Stripe webhook payloads simply enter `source-stripe.read` via `stdin` through `/pipeline_handle_events`.

```ts
POST /webhooks/{pipeline_id} {
  verifyStripeSignature(body, headers)
  pipeline = pipelineStore.get(pipeline_id)
  engine = createRemoteEngine(...) or createEngine(...)

  output = POST /pipeline_handle_events {
    pipeline: {
      source: pipeline.source,
      destination: pipeline.destination,
      streams: pipeline.streams,
    },
    stdin: [verifiedEvent]
  }

  return ndjsonResponse(output)
}
```

## developer workflow

To inspect outbound Stripe API traffic or internal service-to-engine RPCs locally, the repository includes `mitmweb` forward and reverse proxy scripts.

- forward proxy
  - `source scripts/mitmweb-forward-proxy.sh`
  - starts proxy on `127.0.0.1:9080`, UI on `127.0.0.1:9081`
  - exports `HTTP_PROXY` / `HTTPS_PROXY`
  - adds `NODE_OPTIONS=--use-env-proxy` because Node fetch otherwise bypasses the proxy
- reverse proxy
  - `scripts/mitmweb-reverse-proxy.sh http://localhost:3000`
  - starts proxy on `127.0.0.1:9090`, UI on `127.0.0.1:9091`
  - forwards traffic to a local engine listening on `:3000`
- `--engine-mitm`
  - `sync-service --engine-mitm` starts a local engine on `:3000`
  - the service then points its engine traffic at `http://127.0.0.1:9090`
  - this lets you inspect service → engine requests in the reverse proxy UI

```text
[dev shell]
  -- HTTP_PROXY / HTTPS_PROXY, NODE_OPTIONS=--use-env-proxy -->
  [mitmweb forward :9080 (UI :9081)] --> [external HTTP APIs]

[sync-service --engine-mitm]
  -- engine requests -->
  [mitmweb reverse :9090 (UI :9091)]
  -- reverse to localhost:3000 -->
  [local engine serve.js :3000]
```
