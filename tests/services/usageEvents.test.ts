import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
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
})
