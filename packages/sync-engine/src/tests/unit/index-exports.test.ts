import { describe, it, expect } from 'vitest'
import * as syncEngine from '../../index'
import { SUPPORTED_WEBHOOK_EVENTS } from '../../types'

describe('package entry', () => {
  it('exports SUPPORTED_WEBHOOK_EVENTS as a value', () => {
    expect(syncEngine.SUPPORTED_WEBHOOK_EVENTS).toBe(SUPPORTED_WEBHOOK_EVENTS)
    expect(Array.isArray(syncEngine.SUPPORTED_WEBHOOK_EVENTS)).toBe(true)
    expect(syncEngine.SUPPORTED_WEBHOOK_EVENTS).toContain('charge.succeeded')
  })
})
