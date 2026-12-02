import type { DashboardEvent } from '../services/buildDashboardEvents'
import { trackUsageEvent } from '../services/usageEvents'

type EventTimelineProps = {
  events: DashboardEvent[]
}

function formatEventDateTime(timestamp: string | null): string {
  if (!timestamp) {
    return 'Time to be confirmed'
  }

  const parsed = new Date(timestamp)

  if (Number.isNaN(parsed.valueOf())) {
    return 'Time to be confirmed'
  }

  return parsed.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatEventWindow(event: DashboardEvent): string {
  if (event.kind === 'incident') {
    return `Observed ${formatEventDateTime(event.startsAt)}`
  }

  if (event.startsAt && event.endsAt) {
    return `${formatEventDateTime(event.startsAt)} – ${formatEventDateTime(event.endsAt)}`
  }

  if (event.startsAt) {
    return `Starts ${formatEventDateTime(event.startsAt)}`
  }

  if (event.endsAt) {
    return `Until ${formatEventDateTime(event.endsAt)}`
  }

  return 'Time to be confirmed'
}

export function EventTimeline({ events }: EventTimelineProps) {
  return (
    <section className="event-timeline" aria-labelledby="events-heading">
      <header className="event-timeline__header">
        <div>
          <p className="event-timeline__eyebrow">Live overview</p>
          <h2 id="events-heading" className="event-timeline__title">Events</h2>
        </div>
        <span className="event-timeline__count">
          {events.length} {events.length === 1 ? 'event' : 'events'}
        </span>
      </header>

      {events.length === 0 ? (
        <p className="event-timeline__empty">No active incidents or upcoming maintenance.</p>
      ) : (
        <ul className="event-timeline__list">
          {events.map((event) => (
            <li key={event.id}>
              <article className={`event-card event-card--${event.kind} event-card--${event.severity}`}>
                <header className="event-card__header">
                  <div>
                    <p className="event-card__source">{event.pageName}</p>
                    <h3 className="event-card__title">{event.title}</h3>
                  </div>
                  <span className="event-card__status">{event.status}</span>
                </header>
                <p className="event-card__detail">{event.detail}</p>
                <footer className="event-card__footer">
                  <time dateTime={event.startsAt ?? undefined}>{formatEventWindow(event)}</time>
                  <a
                    href={event.pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackUsageEvent('event_source_opened', { kind: event.kind })}
                  >
                    View source <span aria-hidden="true">↗</span>
                  </a>
                </footer>
              </article>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
