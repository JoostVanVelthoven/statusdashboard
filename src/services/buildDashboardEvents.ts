import type { AtlassianIndicator, RuntimeStatus, StoredStatusPage } from '../types/status'

export type DashboardEventKind = 'incident' | 'maintenance'

export interface DashboardEvent {
  id: string
  kind: DashboardEventKind
  pageName: string
  pageUrl: string
  title: string
  detail: string
  status: string
  severity: AtlassianIndicator
  startsAt: string | null
  endsAt: string | null
}

function formatComponentNames(names: string[]): string {
  if (names.length === 0) {
    return 'No affected components reported'
  }

  const visibleNames = names.slice(0, 3)
  const hiddenCount = names.length - visibleNames.length
  return hiddenCount > 0
    ? `${visibleNames.join(', ')} +${hiddenCount} more`
    : visibleNames.join(', ')
}

function eventSortValue(event: DashboardEvent): number {
  if (event.kind === 'incident') {
    return Number.NEGATIVE_INFINITY
  }

  if (!event.startsAt) {
    return Number.POSITIVE_INFINITY
  }

  const parsed = Date.parse(event.startsAt)
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed
}

export function buildDashboardEvents(
  pages: StoredStatusPage[],
  statusByPageId: Record<string, RuntimeStatus>,
): DashboardEvent[] {
  const events = pages.flatMap<DashboardEvent>((page) => {
    const status = statusByPageId[page.id]

    if (!status || status.isLoading) {
      return []
    }

    const pageEvents: DashboardEvent[] = []

    if (status.indicator !== 'none' && status.indicator !== 'unknown') {
      pageEvents.push({
        id: `${page.id}-incident`,
        kind: 'incident',
        pageName: page.name,
        pageUrl: page.url,
        title: status.description,
        detail: formatComponentNames(status.degradedComponents.map((component) => component.name)),
        status: 'Active',
        severity: status.indicator,
        startsAt: status.fetchedAt,
        endsAt: null,
      })
    }

    for (const maintenance of status.plannedMaintenances) {
      pageEvents.push({
        id: `${page.id}-maintenance-${maintenance.id}`,
        kind: 'maintenance',
        pageName: page.name,
        pageUrl: page.url,
        title: maintenance.name,
        detail: formatComponentNames(
          maintenance.impactedComponents.map((component) => component.name),
        ),
        status: maintenance.status.replace(/_/g, ' '),
        severity: 'minor',
        startsAt: maintenance.scheduledFor,
        endsAt: maintenance.scheduledUntil,
      })
    }

    return pageEvents
  })

  return events.sort((left, right) => {
    const kindDifference = Number(left.kind === 'maintenance') - Number(right.kind === 'maintenance')

    if (kindDifference !== 0) {
      return kindDifference
    }

    return eventSortValue(left) - eventSortValue(right)
  })
}
