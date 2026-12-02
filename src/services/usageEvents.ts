export const USAGE_EVENTS_STORAGE_KEY = 'status-monitor-usage-events'
export const USAGE_EVENT_DOM_NAME = 'statusdashboard:usage'

const MAX_STORED_EVENTS = 100
const MAX_BATCH_EVENTS = 50
const BATCH_WINDOW_MS = 10000
const endpoint = import.meta.env.VITE_USAGE_EVENTS_ENDPOINT?.trim()

export type UsageEventName =
  | 'app_opened'
  | 'route_viewed'
  | 'dashboard_refreshed'
  | 'dashboard_shared'
  | 'status_page_add_started'
  | 'status_page_added'
  | 'status_page_settings_opened'
  | 'status_page_updated'
  | 'status_page_deleted'
  | 'status_page_source_opened'
  | 'shared_dashboard_imported'
  | 'event_source_opened'
  | 'settings_exported'
  | 'settings_imported'
  | 'settings_reset'
  | 'repository_opened'

type UsageEventProperty = string | number | boolean | null

export interface UsageEvent {
  event: UsageEventName
  occurredAt: string
  sessionId: string
  properties: Record<string, UsageEventProperty>
}

type FetchLaterInit = RequestInit & { activateAfter?: number }
type FetchLaterResult = { readonly activated: boolean }
type FetchLaterFunction = (url: string, init?: FetchLaterInit) => FetchLaterResult

declare global {
  interface WindowEventMap {
    'statusdashboard:usage': CustomEvent<UsageEvent>
  }

  interface Window {
    posthog?: {
      capture: (event: string, properties?: Record<string, UsageEventProperty>) => void
    }
  }
}

const sessionId = crypto.randomUUID()
const pendingEvents: UsageEvent[] = []
let scheduledResult: FetchLaterResult | null = null
let scheduledController: AbortController | null = null
const recentEventTimes = new Map<string, number>()

function readStoredEvents(): UsageEvent[] {
  try {
    const raw = localStorage.getItem(USAGE_EVENTS_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? (parsed as UsageEvent[]) : []
  } catch {
    return []
  }
}

function storeEvent(event: UsageEvent): void {
  try {
    const next = [...readStoredEvents(), event].slice(-MAX_STORED_EVENTS)
    localStorage.setItem(USAGE_EVENTS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Usage measurement must never interrupt the dashboard.
  }
}

function getFetchLater(): FetchLaterFunction {
  const nativeFetchLater = (globalThis as typeof globalThis & { fetchLater?: FetchLaterFunction })
    .fetchLater

  if (nativeFetchLater) {
    return nativeFetchLater.bind(globalThis)
  }

  return (url, init = {}) => {
    let activated = false
    let timeoutHandle: number | undefined

    const destroy = () => {
      document.removeEventListener('visibilitychange', sendNow)
      if (timeoutHandle !== undefined) {
        window.clearTimeout(timeoutHandle)
      }
    }

    const sendNow = () => {
      if (!init.signal?.aborted) {
        void fetch(url, { ...init, keepalive: true }).catch(() => undefined)
        activated = true
      }
      destroy()
    }

    if (document.visibilityState === 'hidden') {
      queueMicrotask(sendNow)
    } else {
      document.addEventListener('visibilitychange', sendNow)
      timeoutHandle = window.setTimeout(sendNow, init.activateAfter ?? BATCH_WINDOW_MS)
    }

    init.signal?.addEventListener('abort', destroy, { once: true })

    return {
      get activated() {
        return activated
      },
    }
  }
}

function scheduleBatchDelivery(): void {
  if (!endpoint) {
    return
  }

  if (scheduledResult?.activated || pendingEvents.length > MAX_BATCH_EVENTS) {
    pendingEvents.splice(0, pendingEvents.length - 1)
    scheduledResult = null
    scheduledController = null
  }

  scheduledController?.abort()
  scheduledController = new AbortController()

  try {
    scheduledResult = getFetchLater()(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ events: pendingEvents }),
      signal: scheduledController.signal,
      activateAfter: BATCH_WINDOW_MS,
    })
  } catch {
    scheduledController = null
    scheduledResult = null
  }
}

export function trackUsageEvent(
  eventName: UsageEventName,
  properties: Record<string, UsageEventProperty> = {},
): void {
  const now = Date.now()
  const signature = JSON.stringify([eventName, properties])
  const previousEventAt = recentEventTimes.get(signature) ?? 0

  if (now - previousEventAt < 1000) {
    return
  }

  recentEventTimes.set(signature, now)

  const event: UsageEvent = {
    event: eventName,
    occurredAt: new Date(now).toISOString(),
    sessionId,
    properties,
  }

  storeEvent(event)
  window.dispatchEvent(new CustomEvent<UsageEvent>(USAGE_EVENT_DOM_NAME, { detail: event }))

  try {
    window.posthog?.capture(eventName, properties)
  } catch {
    // A provider integration must never interrupt the dashboard.
  }

  if (endpoint) {
    pendingEvents.push(event)
    scheduleBatchDelivery()
  }
}

export function getStoredUsageEvents(): UsageEvent[] {
  return readStoredEvents()
}
