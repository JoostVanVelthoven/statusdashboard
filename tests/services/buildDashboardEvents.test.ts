import { describe, expect, it } from 'vitest'
import { buildDashboardEvents } from '../../src/services/buildDashboardEvents'
import type { RuntimeStatus, StoredStatusPage } from '../../src/types/status'

const page: StoredStatusPage = {
  id: 'page-1',
  name: 'Example Status',
  url: 'https://status.example.com',
  provider: 'atlassian-statuspage',
  statusApiUrl: 'https://status.example.com/api/v2/status.json',
  monitoredComponentIds: [],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
}

function createStatus(overrides: Partial<RuntimeStatus> = {}): RuntimeStatus {
  return {
    indicator: 'none',
    description: 'All systems operational',
    degradedComponents: [],
    plannedMaintenances: [],
    fetchedAt: '2026-12-01T12:00:00.000Z',
    lastSuccessfulAt: '2026-12-01T12:00:00.000Z',
    latencyMs: 42,
    error: null,
    isLoading: false,
    ...overrides,
  }
}

describe('buildDashboardEvents', () => {
  it('creates an active incident event for a degraded page', () => {
    const events = buildDashboardEvents([page], {
      [page.id]: createStatus({
        indicator: 'major',
        description: 'Partial service outage',
        degradedComponents: [{ id: 'api', name: 'API', status: 'partial_outage' }],
      }),
    })

    expect(events).toEqual([
      expect.objectContaining({
        kind: 'incident',
        title: 'Partial service outage',
        detail: 'API',
        severity: 'major',
      }),
    ])
  })

  it('sorts active incidents before upcoming maintenance', () => {
    const events = buildDashboardEvents([page], {
      [page.id]: createStatus({
        indicator: 'minor',
        description: 'Degraded performance',
        plannedMaintenances: [
          {
            id: 'maintenance-1',
            name: 'Database upgrade',
            status: 'scheduled',
            scheduledFor: '2026-12-02T18:00:00.000Z',
            scheduledUntil: '2026-12-02T19:00:00.000Z',
            impactedComponents: [{ id: 'db', name: 'Database', status: 'under_maintenance' }],
          },
        ],
      }),
    })

    expect(events.map((event) => event.kind)).toEqual(['incident', 'maintenance'])
    expect(events[1]).toEqual(expect.objectContaining({ title: 'Database upgrade', detail: 'Database' }))
  })

  it('returns no events for an operational page without maintenance', () => {
    expect(buildDashboardEvents([page], { [page.id]: createStatus() })).toEqual([])
  })
})
