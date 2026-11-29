---
title: Overview
description: High-level architecture of the Stripe Sync Engine — deployment targets, core components, transport-agnostic design, and a minimal filesystem example.
---

# Architecture overview

## Sync Engine

The Sync Engine is a composable, transport-decoupled runtime built around a typed NDJSON message stream. Unifying pull-based async iterables and push-based event streams under one protocol lets the same runtime execute paginated backfills and real-time webhook updates without separate pipelines.

- a message-driven runtime for moving data between systems
- transport agnostic
- supports both pull (iterable) and push (events)

## many deployment targets

Because the core runtime decouples message passing from scheduling and hosting, the same engine embeds in-process as a library, runs directly from a CLI, or serves stateless HTTP requests in a container.

- as a library
  - embed the runtime inside another product or integration surface
  - useful when the caller already owns scheduling, persistence, and API boundaries
  - examples mentioned in the outline: Replit, Supabase
  - usage example
    ```ts
    import { createEngine } from '@stripe/sync-engine'

    const engine = await createEngine(resolver)
    const eof = await engine.pipeline_sync_batch(pipeline, { run_id: 'run_demo' })
    ```
- as cli
  - easiest surface for direct users and contributors
  - good for local debugging, one-off syncs, and connector development
  - usage example
    ```sh
    npx @stripe/sync-engine \
      --stripe.api_key sk_live_xxx \
      --postgres.url postgresql://...
    ```
- docker
  - package the runtime for Kubernetes and custom deployment targets
  - makes the runtime environment consistent across machines and services
  - usage example
    ```sh
    docker run --rm -p 4010:4010 stripe/sync-engine
    ```
  - what that means
    - the engine image entrypoint is `node --use-env-proxy dist/bin/serve.js`
    - running the container starts the stateless HTTP API server by default
    - the service image is a different entrypoint (`dist/bin/sync-service.js`)

## 3 components and their roles

Every pipeline enforces a strict boundary between reading, orchestrating, and writing. `Source` and `Destination` never couple to each other directly; they exchange typed protocol messages mediated by the `Engine`.

### Source

Reads from an upstream system and emits protocol messages.

### Engine

Composes source and destination into a sync run and handles routing, limits, and orchestration surfaces.

### Destination

Consumes messages and writes durably into a downstream system.

## transport agnostic

Because protocol messages are plain structured records, the transport boundary between `Source`, `Engine`, and `Destination` can move across in-memory async iterables, subprocess pipes, or HTTP without changing connector logic.

- in-memory
  - direct async iterable composition
  - simplest path for tests and library usage
- stdin / out
  - NDJSON over stdout/stdin for subprocess execution
  - keeps connectors language-agnostic and process-isolated
- http
  - remote execution surface for engine and service APIs
  - useful when orchestration and execution live in separate processes

## dummy source & destination, simply using the file system

Because the wire format is line-delimited JSON, a minimal connector pair reduces to a Unix pipe; inserting the engine between the two processes adds schema validation, routing, and durable checkpointing.

- let's try it out. echo source | cat destination
  ```bash
  ./demo/dummy-source.sh | cat
  ```
- now add the engine in there, and we get to keep track of the progress of sync
  - the engine adds validation, routing, catalog enforcement, and checkpoint handling
  - this is where “pipe some data” becomes “run a sync safely”

Next, see [Protocol & interfaces](/docs/protocol) for the exact message union, TypeScript interfaces, and commit-fence semantics behind these three components.
