import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getUsageErrorReason,
  getStoredUsageEvents,
  trackUsageEvent,
  USAGE_EVENT_DOM_NAME,
  USAGE_EVENTS_STORAGE_KEY,
} from '../../src/services/usageEvents'

describe('usageEvents', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('stores anonymous product events locally', () => {
    trackUsageEvent('dashboard_refreshed', { monitorCount: 3 })

    expect(getStoredUsageEvents()).toEqual([
      expect.objectContaining({
        event: 'dashboard_refreshed',
        properties: { monitorCount: 3 },
      }),
    ])
    expect(localStorage.getItem(USAGE_EVENTS_STORAGE_KEY)).not.toContain('http')
  })

  it('dispatches a DOM event for provider adapters', () => {
    const listener = vi.fn()
    window.addEventListener(USAGE_EVENT_DOM_NAME, listener)

    trackUsageEvent('settings_exported', { monitorCount: 2 })

    expect(listener).toHaveBeenCalledOnce()
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toEqual(
      expect.objectContaining({ event: 'settings_exported' }),
    )

    window.removeEventListener(USAGE_EVENT_DOM_NAME, listener)
  })

  it('stores outcome events without sensitive status-page details', () => {
    trackUsageEvent('status_page_add_failed', {
      source: 'quick',
      stage: 'url_validation',
      reason: 'unsupported_or_invalid',
    })

    expect(getStoredUsageEvents()[0]).toEqual(
      expect.objectContaining({
        event: 'status_page_add_failed',
        properties: {
          source: 'quick',
          stage: 'url_validation',
          reason: 'unsupported_or_invalid',
        },
      }),
    )
  })

  it.each([
    [new DOMException('Cancelled', 'AbortError'), 'cancelled'],
    [new Error('This status page is already in the list.'), 'duplicate'],
    [new Error('Network request failed'), 'network'],
    [new Error('Unsupported status page'), 'unsupported_or_invalid'],
    [new Error('Something else happened'), 'unknown'],
  ])('classifies errors without recording their messages', (error, expectedReason) => {
    expect(getUsageErrorReason(error)).toBe(expectedReason)
  })
})
