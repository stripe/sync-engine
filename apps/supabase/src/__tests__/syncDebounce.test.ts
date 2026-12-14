import { describe, expect, it } from 'vitest'
import type { StreamState } from '@stripe/sync-source-stripe'
import {
  areAllStreamsComplete,
  evaluateSyncDebounce,
  isStreamBackfillComplete,
} from '../syncDebounce.js'

const completedStream: StreamState = {
  accounted_range: {
    gte: '2020-01-01T00:00:00.000Z',
    lt: '2026-01-01T00:00:00.000Z',
  },
  remaining: [],
}

const inProgressStream: StreamState = {
  accounted_range: {
    gte: '2020-01-01T00:00:00.000Z',
    lt: '2026-01-01T00:00:00.000Z',
  },
  remaining: [
    {
      gte: '2020-01-01T00:00:00.000Z',
      lt: '2023-01-01T00:00:00.000Z',
      cursor: 'cus_123',
    },
  ],
}

describe('isStreamBackfillComplete', () => {
  it('returns true for v2 StreamState with empty remaining array', () => {
    expect(isStreamBackfillComplete(completedStream)).toBe(true)
    expect(isStreamBackfillComplete({ remaining: [] })).toBe(true)
  })

  it('returns false for v2 StreamState with non-empty remaining ranges', () => {
    expect(isStreamBackfillComplete(inProgressStream)).toBe(false)
  })

  it('prefers remaining over legacy status if both are present', () => {
    expect(isStreamBackfillComplete({ ...inProgressStream, status: 'complete' })).toBe(false)
    expect(isStreamBackfillComplete({ remaining: null, status: 'complete' })).toBe(false)
  })

  it('supports legacy status === complete when remaining is absent', () => {
    expect(isStreamBackfillComplete({ status: 'complete' })).toBe(true)
    expect(isStreamBackfillComplete({ status: 'syncing' })).toBe(false)
  })

  it('returns false for null, undefined, primitives, arrays, and empty objects', () => {
    expect(isStreamBackfillComplete(null)).toBe(false)
    expect(isStreamBackfillComplete(undefined)).toBe(false)
    expect(isStreamBackfillComplete('complete')).toBe(false)
    expect(isStreamBackfillComplete(42)).toBe(false)
    expect(isStreamBackfillComplete([])).toBe(false)
    expect(isStreamBackfillComplete({})).toBe(false)
  })
})

describe('areAllStreamsComplete', () => {
  it('returns false when state is undefined, null, or has no streams', () => {
    expect(areAllStreamsComplete(undefined)).toBe(false)
    expect(areAllStreamsComplete(null)).toBe(false)
    expect(areAllStreamsComplete({ streams: {} })).toBe(false)
  })

  it('returns true when every stream has completed backfill', () => {
    expect(
      areAllStreamsComplete({
        streams: {
          customer: completedStream,
          invoice: { remaining: [] },
        },
      })
    ).toBe(true)
  })

  it('returns false when streams are mixed (some complete, some in progress)', () => {
    expect(
      areAllStreamsComplete({
        streams: {
          customer: completedStream,
          invoice: inProgressStream,
        },
      })
    ).toBe(false)
  })

  it('returns false when any stream entry is malformed or null', () => {
    expect(
      areAllStreamsComplete({
        streams: {
          customer: completedStream,
          charge: null,
        },
      })
    ).toBe(false)
  })
})

describe('evaluateSyncDebounce', () => {
  const nowMs = Date.parse('2026-12-14T12:00:00.000Z')
  const oneWeekSec = 60 * 60 * 24 * 7

  it('returns continue when state is empty or backfill is still in progress', () => {
    expect(
      evaluateSyncDebounce({
        state: undefined,
        lastUpdate: new Date(nowMs - 10_000),
        syncIntervalSeconds: oneWeekSec,
        nowMs,
      })
    ).toEqual({ action: 'continue' })

    expect(
      evaluateSyncDebounce({
        state: { streams: { customer: completedStream, invoice: inProgressStream } },
        lastUpdate: new Date(nowMs - 10_000),
        syncIntervalSeconds: oneWeekSec,
        nowMs,
      })
    ).toEqual({ action: 'continue' })
  })

  it('returns skip with remaining window when all streams completed recently', () => {
    const decision = evaluateSyncDebounce({
      state: { streams: { customer: completedStream, invoice: completedStream } },
      lastUpdate: new Date(nowMs - 60_000).toISOString(),
      syncIntervalSeconds: 3600,
      nowMs,
    })

    expect(decision).toEqual({
      action: 'skip',
      elapsedSec: 60,
      remainingSec: 3540,
      skipUntilMs: nowMs + 3540 * 1000,
    })
  })

  it('returns reset when debounce window has expired', () => {
    expect(
      evaluateSyncDebounce({
        state: { streams: { customer: completedStream } },
        lastUpdate: new Date(nowMs - 3600 * 1000),
        syncIntervalSeconds: 3600,
        nowMs,
      })
    ).toEqual({ action: 'reset' })

    expect(
      evaluateSyncDebounce({
        state: { streams: { customer: completedStream } },
        lastUpdate: new Date(nowMs - (oneWeekSec + 5) * 1000).toISOString(),
        syncIntervalSeconds: oneWeekSec,
        nowMs,
      })
    ).toEqual({ action: 'reset' })
  })

  it('returns reset when all streams are complete but lastUpdate is missing or invalid', () => {
    expect(
      evaluateSyncDebounce({
        state: { streams: { customer: completedStream } },
        lastUpdate: null,
        syncIntervalSeconds: 3600,
        nowMs,
      })
    ).toEqual({ action: 'reset' })

    expect(
      evaluateSyncDebounce({
        state: { streams: { customer: completedStream } },
        lastUpdate: 'not-a-date',
        syncIntervalSeconds: 3600,
        nowMs,
      })
    ).toEqual({ action: 'reset' })
  })

  it('clamps future lastUpdate timestamps cleanly under clock skew', () => {
    const decision = evaluateSyncDebounce({
      state: { streams: { customer: completedStream } },
      lastUpdate: new Date(nowMs + 30_000),
      syncIntervalSeconds: 3600,
      nowMs,
    })

    expect(decision).toEqual({
      action: 'skip',
      elapsedSec: 0,
      remainingSec: 3600,
      skipUntilMs: nowMs + 3600 * 1000,
    })
  })
})
