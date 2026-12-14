---
title: Protocol & interfaces
description: The NDJSON Sync Message Protocol, TypeScript interfaces for Source, Destination, and Engine, and the durable source_state commit-fence sequence.
---

# Protocol & interfaces

Every connector and orchestration surface communicates over the Sync Message Protocol—the same typed contract that drives the shipped Stripe → PostgreSQL path today. Keeping the wire union small and explicit lets `Source`, `Engine`, and `Destination` implementations compose across transports without tight coupling.

## Sync Message Protocol

Data (`record`), resumable checkpoints (`source_state`), schema discovery (`catalog`, `spec`), configuration updates (`control`), and liveness telemetry (`log`, `stream_status`, `progress`) share one discriminated NDJSON union. Separating these message classes lets the engine route, validate, and observe a run without inspecting connector-specific payloads.

- `record` — carries one data record for one stream
  ```json
  {"type":"record","record":{"stream":"customers","data":{"id":"cus_123","email":"a@b.com"},"emitted_at":"2026-01-01T00:00:00.000Z"}}
  ```
- `source_state` — checkpoints source progress so the sync can resume safely
  ```json
  {"type":"source_state","source_state":{"state_type":"stream","stream":"customers","data":{"cursor":"cus_123"}}}
  ```
- `catalog` — advertises available streams and their schemas
  ```json
  {"type":"catalog","catalog":{"streams":[{"name":"customers","primary_key":[["id"]],"newer_than_field":"_updated_at"}]}}
  ```
- `log` — emits diagnostics without polluting the data stream
  ```json
  {"type":"log","log":{"level":"info","message":"Fetched page 1","data":{"stream":"customers"}}}
  ```
- `spec` — returns connector configuration and state/input schemas
  ```json
  {"type":"spec","spec":{"config":{"type":"object","properties":{"api_key":{"type":"string"}}},"source_state_stream":{"type":"object"},"source_input":{"type":"object"}}}
  ```
- `connection_status` — reports whether a connector check succeeded or failed
  ```json
  {"type":"connection_status","connection_status":{"status":"failed","message":"invalid api key"}}
  ```
- `stream_status` — reports per-stream lifecycle and liveness
  ```json
  {"type":"stream_status","stream_status":{"stream":"customers","status":"complete"}}
  ```
- `control` — lets a connector ask the orchestrator to replace config
  ```json
  {"type":"control","control":{"control_type":"destination_config","destination_config":{"spreadsheet_title":"Stripe export","spreadsheet_id":"sheet_123","access_token":"ya29.a0AfH6SMAExampleAccessToken","refresh_token":"1//0gExampleRefreshToken"}}}
  ```
  ```json
  {"type":"control","control":{"control_type":"source_config","source_config":{"api_version":"2025-04-30.basil","webhook_url":"https://example.com/webhooks/pipe_123","webhook_secret":"whsec_123"}}}
  ```
- `progress` — engine-emitted full progress snapshot for the current run
  ```json
  {"type":"progress","progress":{"started_at":"2026-01-01T00:00:00.000Z","elapsed_ms":1200,"global_state_count":2,"derived":{"status":"started","records_per_second":80,"states_per_second":2,"total_record_count":96,"total_state_count":2},"streams":{"customers":{"status":"started","state_count":2,"record_count":96}}}}
  ```

## source interface

A `Source` exposes schema discovery, credential checks, optional lifecycle hooks, and a streaming `read` method. Pull-based backfills invoke `read` with checkpoint state, while push-based webhook flows feed verified events in through the optional `$stdin` async iterable.

```ts
export interface Source {
  spec(): AsyncIterable<SpecMessage | LogMessage>
  check(
    params: { config: TConfig }
  ): AsyncIterable<ConnectionStatusMessage | LogMessage>
  discover(
    params: { config: TConfig }
  ): AsyncIterable<CatalogMessage | LogMessage>
  read(
    params: {
      config: TConfig
      catalog: ConfiguredCatalog
      state?: { streams: Record<string, TSourceState>; global: Record<string, unknown> }
    },
    $stdin?: AsyncIterable<TInput>
  ): AsyncIterable<Message>
  setup?(params: {
    config: TConfig
    catalog: ConfiguredCatalog
  }): AsyncIterable<ControlMessage | LogMessage>
  teardown?(params: {
    config: TConfig
  }): AsyncIterable<LogMessage>
}
```

## destination interface

A `Destination` mirrors the same lifecycle (`spec`, `check`, optional `setup`/`teardown`) and implements `write` as a stream transformer: it consumes `record` and `source_state` messages from `$stdin` and yields logs alongside committed state checkpoints.

```ts
export interface Destination {
  spec(): AsyncIterable<SpecMessage | LogMessage>
  check(
    params: { config: TConfig }
  ): AsyncIterable<ConnectionStatusMessage | LogMessage>
  write(
    params: {
      config: TConfig
      catalog: ConfiguredCatalog
    },
    $stdin: AsyncIterable<DestinationInput>
  ): AsyncIterable<DestinationOutput>
  setup?(params: {
    config: TConfig
    catalog: ConfiguredCatalog
  }): AsyncIterable<ControlMessage | LogMessage>
  teardown?(params: {
    config: TConfig
  }): AsyncIterable<LogMessage>
}
```

## engine interface

The `Engine` binds a configured `Source` and `Destination` behind a single orchestration contract—handling catalog discovery, resource provisioning or teardown, and bounded sync batches that return updated state and progress snapshots.

```ts
export interface Engine {
  source_discover(source: PipelineConfig['source']): AsyncIterable<CatalogMessage | LogMessage>
  pipeline_setup(
    pipeline: PipelineConfig,
    opts?: { only?: 'source' | 'destination' }
  ): AsyncIterable<ControlMessage | LogMessage>
  pipeline_teardown(
    pipeline: PipelineConfig,
    opts?: { only?: 'source' | 'destination' }
  ): AsyncIterable<LogMessage>
  pipeline_sync_batch(
    pipeline: PipelineConfig,
    opts?: BatchSyncOptions
  ): Promise<EofPayload>
}
```

Example output: `source_discover`

```json
{"type":"catalog","catalog":{"streams":[{"name":"customer","primary_key":[["id"]],"newer_than_field":"_updated_at"}]}}
```

Example output: `pipeline_setup`

```json
{"type":"log","log":{"level":"info","message":"Starting pipeline setup","data":{"source_type":"stripe","destination_type":"postgres","run_source":true,"run_destination":true}}}
{"type":"control","control":{"control_type":"source_config","source_config":{"api_key":"sk_test_...","api_version":"2025-04-30.basil","account_id":"acct_test_123","account_created":1700000000}}}
```

Example output: `pipeline_teardown`

```json
{"type":"log","log":{"level":"info","message":"Tearing down destination resources","data":{"destination_type":"postgres"}}}
```

Example output: `pipeline_sync_batch`

```json
{
  "status": "succeeded",
  "has_more": true,
  "ending_state": {
    "source": { "streams": { "customer": { "cursor": "2" } }, "global": {} },
    "destination": {},
    "sync_run": { "run_id": "run_batch" }
  },
  "run_progress": { "derived": { "status": "started" }, "streams": {} },
  "request_progress": { "derived": { "status": "started" }, "streams": {} }
}
```

## source_state re-emit sequence

Persisting a source cursor on emission would drop records if the destination crashed before flushing. Instead, the engine forwards `source_state` through the destination, establishing a destination-acknowledged commit fence for resumable at-least-once delivery.

```text
Client        Engine        source-stripe      destination-postgres      Durable store
  |             |                 |                     |                      |
  |-- pipeline_sync(...)          |                     |                      |
  |------------>|                 |                     |                      |
  |             |-- read(config, catalog, state)        |                      |
  |             |---------------->|                     |                      |
  |             |                 |-- record {stream: "customers", data: {...}}
  |             |<----------------|                     |                      |
  |             |-- record {stream: "customers", data: {...}}                  |
  |             |-------------------------------------->|                      |
  |             |                 |-- source_state {stream: "customers", data: {cursor: "cus_123"}}
  |             |<----------------|                     |                      |
  |             |-- source_state {stream: "customers", data: {cursor: "cus_123"}}
  |             |-------------------------------------->|                      |
  |             |                 |                     |-- persist all preceding records
  |             |                 |                     |--------------------->|
  |             |                 |                     |<-- commit complete --|
  |             |<-- source_state {stream: "customers", data: {cursor: "cus_123"}}
  |             |<--------------------------------------|                      |
  |<-- source_state {stream: "customers", data: {cursor: "cus_123"}}           |
  |<------------|                 |                     |                      |
```

`source_state` is a commit fence: destination re-emits the same payload only after preceding writes are durable.
