import type { SourceState } from '@stripe/sync-protocol'

/**
 * Check whether a single persisted per-stream state represents a completed backfill.
 *
 * v2 `source-stripe` represents completion via `remaining: []` (an empty array of
 * remaining ranges). Legacy state rows without `remaining` fall back to checking
 * `status === 'complete'`.
 */
export function isStreamBackfillComplete(streamState: unknown): boolean {
  if (!streamState || typeof streamState !== 'object' || Array.isArray(streamState)) {
    return false
  }
  const record = streamState as Record<string, unknown>
  if ('remaining' in record) {
    return Array.isArray(record.remaining) && record.remaining.length === 0
  }
  return record.status === 'complete'
}

/**
 * Check whether persisted sync state contains at least one stream and every
 * stream has completed its backfill.
 */
export function areAllStreamsComplete(
  state: Pick<SourceState, 'streams'> | null | undefined
): boolean {
  if (!state || !state.streams || typeof state.streams !== 'object') {
    return false
  }
  const entries = Object.values(state.streams)
  return entries.length > 0 && entries.every(isStreamBackfillComplete)
}

export type SyncDebounceDecision =
  | { action: 'continue' }
  | { action: 'skip'; elapsedSec: number; remainingSec: number; skipUntilMs: number }
  | { action: 'reset' }

/**
 * Decide whether the cron-triggered sync edge function should:
 * - `'continue'`: backfill is not yet complete (or state is empty) — keep syncing
 * - `'skip'`: all streams completed within `syncIntervalSeconds` — debounce until next window
 * - `'reset'`: all streams completed and `syncIntervalSeconds` elapsed (or timestamp missing) — clear state for fresh re-sync
 */
export function evaluateSyncDebounce(params: {
  state: Pick<SourceState, 'streams'> | null | undefined
  lastUpdate: string | Date | null | undefined
  syncIntervalSeconds: number
  nowMs?: number
}): SyncDebounceDecision {
  const { state, lastUpdate, syncIntervalSeconds, nowMs = Date.now() } = params

  if (!areAllStreamsComplete(state)) {
    return { action: 'continue' }
  }

  if (lastUpdate != null) {
    const lastUpdateMs =
      lastUpdate instanceof Date ? lastUpdate.getTime() : new Date(lastUpdate).getTime()
    if (Number.isFinite(lastUpdateMs)) {
      const elapsedSec = Math.max(0, (nowMs - lastUpdateMs) / 1000)
      if (elapsedSec < syncIntervalSeconds) {
        const remainingSec = Math.max(0, syncIntervalSeconds - elapsedSec)
        return {
          action: 'skip',
          elapsedSec,
          remainingSec,
          skipUntilMs: Math.round(nowMs + remainingSec * 1000),
        }
      }
    }
  }

  return { action: 'reset' }
}
