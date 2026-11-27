import { describe, expect, it } from 'vitest'
import type { ProgressPayload } from '@stripe/sync-protocol'
import { formatProgress } from './progress.js'

describe('formatProgress', () => {
  it('formats a fresh sync with no records yet', () => {
    const progress: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 0,
      global_state_count: 0,
      derived: { status: 'started', records_per_second: 0, states_per_second: 0 },
      streams: {
        customer: { status: 'not_started', state_count: 0, record_count: 0 },
        invoice: { status: 'not_started', state_count: 0, record_count: 0 },
      },
    }

    expect(formatProgress(progress)).toMatchInlineSnapshot(`
      "Syncing 2 streams (2 not_started) — 0.0s — started Jan 1, 12:00 AM UTC
             0 records               0.0/s
       ○ 2 queued: customer, invoice"
    `)
  })

  it('formats active sync with many streams', () => {
    const progress: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 12400,
      global_state_count: 18,
      derived: { status: 'started', records_per_second: 245.2, states_per_second: 1.5 },
      streams: {
        accounts: { status: 'completed', state_count: 1, record_count: 1 },
        customer: { status: 'completed', state_count: 4, record_count: 1200 },
        invoice: { status: 'completed', state_count: 3, record_count: 850 },
        charge: { status: 'started', state_count: 5, record_count: 980 },
        payment_intent: { status: 'started', state_count: 3, record_count: 420 },
        subscription: { status: 'not_started', state_count: 0, record_count: 0 },
        product: { status: 'not_started', state_count: 0, record_count: 0 },
        price: { status: 'not_started', state_count: 0, record_count: 0 },
        balance_transactions: { status: 'not_started', state_count: 0, record_count: 0 },
        payouts: { status: 'not_started', state_count: 0, record_count: 0 },
      },
    }

    expect(formatProgress(progress)).toMatchInlineSnapshot(`
      "Syncing 10 streams (3 completed, 2 started, 5 not_started) — 12.4s — started Jan 1, 12:00 AM UTC
          3451 records             245.2/s       18 checkpoints               1.5/s
       ● charge                                  980 records
       ● payment_intent                          420 records
       ● 3 completed
       ○ 5 queued: subscription, product, price, balance_transactions, payouts"
    `)
  })

  it('formats failed sync with connection error', () => {
    const progress: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 1500,
      global_state_count: 0,
      derived: { status: 'failed', records_per_second: 0, states_per_second: 0 },
      streams: {
        customer: { status: 'errored', state_count: 0, record_count: 0 },
      },
      connection_status: { status: 'failed', message: 'Invalid API key' },
    }

    expect(formatProgress(progress)).toMatchInlineSnapshot(`
      "Sync failed 1 streams (1 errored) — 1.5s — started Jan 1, 12:00 AM UTC
             0 records               0.0/s
       ● customer

      Invalid API key"
    `)
  })

  it('formats sync with skipped streams', () => {
    const progress: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 5000,
      global_state_count: 2,
      derived: { status: 'started', records_per_second: 50, states_per_second: 0.4 },
      streams: {
        customer: { status: 'completed', state_count: 2, record_count: 100 },
        invoice: {
          status: 'skipped',
          state_count: 0,
          record_count: 0,
          message: 'Only available in testmode',
        },
      },
    }

    expect(formatProgress(progress)).toMatchInlineSnapshot(`
      "Syncing 2 streams (1 completed, 1 skipped) — 5.0s — started Jan 1, 12:00 AM UTC
           100 records              50.0/s        2 checkpoints               0.4/s
       ● 1 completed
       ⏭ 1 skipped"
    `)
  })

  it('range bar only fills columns that are 100% covered', () => {
    const progress: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 5000,
      global_state_count: 3,
      derived: { status: 'started', records_per_second: 100, states_per_second: 0.6 },
      streams: {
        customer: {
          status: 'started',
          state_count: 3,
          record_count: 500,
          total_range: { gte: '2020-01-01T00:00:00Z', lt: '2025-01-01T00:00:00Z' },
          completed_ranges: [
            // First 2 years complete (40% of 5-year span)
            { gte: '2020-01-01T00:00:00Z', lt: '2022-01-01T00:00:00Z' },
            // Last year complete (20% of 5-year span)
            { gte: '2024-01-01T00:00:00Z', lt: '2025-01-01T00:00:00Z' },
          ],
        },
      },
    }

    const output = formatProgress(progress)
    // Extract the bar portion between [ and ]
    const barMatch = output.match(/\[.*?([\u2588\u2591]+).*?\]/)
    expect(barMatch).not.toBeNull()
    const bar = barMatch![1]
    expect(bar).toHaveLength(40)

    // First 40% (16 chars) should be filled
    const filledPrefix = bar.slice(0, 16)
    expect(filledPrefix).toMatch(/^\u2588+$/)

    // Middle section (40%-80%, 16 chars) should be empty
    const emptyMiddle = bar.slice(16, 32)
    expect(emptyMiddle).toMatch(/^\u2591+$/)

    // Last 20% (8 chars) should be filled
    const filledSuffix = bar.slice(32, 40)
    expect(filledSuffix).toMatch(/^\u2588+$/)
  })

  it('range bar column stays empty when only partially covered', () => {
    const progress: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 1000,
      global_state_count: 1,
      derived: {
        status: 'started',
        records_per_second: 50,
        states_per_second: 1,
        total_record_count: 0,
        total_state_count: 0,
      },
      streams: {
        customer: {
          status: 'started',
          state_count: 1,
          record_count: 50,
          total_range: { gte: '2020-01-01T00:00:00Z', lt: '2025-01-01T00:00:00Z' },
          completed_ranges: [
            // A tiny 1-second range in the middle — should NOT light up its column
            { gte: '2022-06-15T12:00:00Z', lt: '2022-06-15T12:00:01Z' },
          ],
        },
      },
    }

    const output = formatProgress(progress)
    const barMatch = output.match(/\[.*?([\u2588\u2591]+).*?\]/)
    expect(barMatch).not.toBeNull()
    const bar = barMatch![1]
    // A 1-second range in a ~1-month column should NOT fill it
    expect(bar).toMatch(/^\u2591+$/)
  })

  it('shows deltas when previous progress is provided', () => {
    const prev: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 2000,
      global_state_count: 2,
      derived: {
        status: 'started',
        records_per_second: 100,
        states_per_second: 1,
        total_record_count: 0,
        total_state_count: 0,
      },
      streams: {
        customer: { status: 'started', state_count: 1, record_count: 150 },
        invoice: { status: 'started', state_count: 1, record_count: 50 },
        charge: { status: 'not_started', state_count: 0, record_count: 0 },
      },
    }

    const current: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 4000,
      global_state_count: 5,
      derived: { status: 'started', records_per_second: 112.5, states_per_second: 1.25 },
      streams: {
        customer: { status: 'completed', state_count: 2, record_count: 200 },
        invoice: { status: 'started', state_count: 2, record_count: 180 },
        charge: { status: 'started', state_count: 1, record_count: 70 },
      },
    }

    expect(formatProgress(current, prev)).toMatchInlineSnapshot(`
      "Syncing 3 streams (1 completed, 2 started) — 4.0s — started Jan 1, 12:00 AM UTC
           450 records   (+250)    112.5/s        5 checkpoints     (+3)      1.3/s
       ● invoice                                 180 records   (+130)
       ● charge                                   70 records    (+70)
       ● 1 completed"
    `)
  })

  it('keeps a 53-stream sync compact with single-line summaries', () => {
    const streams: ProgressPayload['streams'] = {
      charge: { status: 'started', state_count: 8, record_count: 4200 },
      invoice: { status: 'started', state_count: 4, record_count: 1500 },
      payment_intent: { status: 'started', state_count: 3, record_count: 890 },
    }
    for (let i = 0; i < 11; i++) {
      streams[`completed_stream_${i}`] = {
        status: 'completed',
        state_count: 2,
        record_count: (i + 1) * 100,
      }
    }
    for (let i = 0; i < 27; i++) {
      streams[`empty_stream_${i}`] = {
        status: 'completed',
        state_count: 1,
        record_count: 0,
      }
    }
    for (let i = 0; i < 8; i++) {
      streams[`issuing_stream_${i}`] = {
        status: 'skipped',
        state_count: 0,
        record_count: 0,
        message: 'Issuing is not enabled on this Stripe account',
      }
    }
    for (let i = 0; i < 4; i++) {
      streams[`queued_stream_with_a_long_name_${i}`] = {
        status: 'not_started',
        state_count: 0,
        record_count: 0,
      }
    }

    const progress: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 15200,
      global_state_count: 64,
      derived: { status: 'started', records_per_second: 867.8, states_per_second: 4.2 },
      streams,
    }

    const output = formatProgress(progress, undefined, { maxWidth: 90 })
    const lines = output.split('\n')

    expect(lines).toHaveLength(8)
    expect(output).toContain('● 38 completed (27 empty)')
    expect(output).toContain('⏭ 8 skipped')
    expect(output).toContain('○ 4 queued:')
    expect(output).not.toContain('Issuing is not enabled')
  })

  it('shows a concise top non-empty completed summary when sync finishes', () => {
    const progress: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 18200,
      global_state_count: 90,
      derived: { status: 'succeeded', records_per_second: 420.5, states_per_second: 4.9 },
      streams: {
        charge: { status: 'completed', state_count: 10, record_count: 5200 },
        customer: { status: 'completed', state_count: 5, record_count: 1800 },
        invoice: { status: 'completed', state_count: 4, record_count: 650 },
        coupons: { status: 'completed', state_count: 1, record_count: 0 },
        tax_rates: { status: 'completed', state_count: 1, record_count: 0 },
        issuing_cards: {
          status: 'skipped',
          state_count: 0,
          record_count: 0,
          message: 'Not enabled',
        },
      },
    }

    expect(formatProgress(progress)).toMatchInlineSnapshot(`
      "Sync complete 6 streams (5 completed, 1 skipped) — 18.2s — started Jan 1, 12:00 AM UTC
          7650 records             420.5/s       90 checkpoints               4.9/s
       ● 5 completed (2 empty)
         charge (5,200), customer (1,800), invoice (650)
       ⏭ 1 skipped"
    `)
  })

  it('caps active rows when maxVisibleRows is set', () => {
    const streams: ProgressPayload['streams'] = {}
    for (let i = 0; i < 10; i++) {
      streams[`active_${i}`] = { status: 'started', state_count: 1, record_count: i * 10 }
    }
    const progress: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 3000,
      global_state_count: 10,
      derived: { status: 'started', records_per_second: 150, states_per_second: 3.3 },
      streams,
    }

    const output = formatProgress(progress, undefined, { maxVisibleRows: 4 })
    const lines = output.split('\n')

    // 2 header lines + 3 active rows + 1 overflow line = 6 lines
    expect(lines).toHaveLength(6)
    expect(output).toContain('… +7 more active')
  })

  it('preserves space between status icon and stream name on narrow widths', () => {
    const progress: ProgressPayload = {
      started_at: '2026-01-01T00:00:00Z',
      elapsed_ms: 2000,
      global_state_count: 2,
      derived: { status: 'started', records_per_second: 100, states_per_second: 1 },
      streams: {
        account: { status: 'started', state_count: 1, record_count: 12345 },
        customer: { status: 'started', state_count: 1, record_count: 6789 },
      },
    }

    const output = formatProgress(progress, undefined, { maxWidth: 55 })
    expect(output).toContain('● account')
    expect(output).toContain('● customer')
    expect(output).not.toContain('●account')
    expect(output).not.toContain('●customer')
  })
})
