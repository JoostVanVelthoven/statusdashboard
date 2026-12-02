import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { StatusDashboard } from './components/StatusDashboard'
import type { StatusDashboardHandle } from './components/StatusDashboard'
import { loadStatusPages, saveStatusPages } from './services/localStorageStatusPages'
import {
  buildDashboardShareHash,
  mergeResolvedSharedPages,
  parseDashboardShareHash,
} from './services/shareDashboard'
import { detectStatusPageProvider } from './services/detectStatusPageProvider'
import { updateAppBadge } from './services/updateAppBadge'
import { getUsageErrorReason, trackUsageEvent } from './services/usageEvents'
import { JsonImportExportPage } from './pages/JsonImportExportPage'
import type { AtlassianIndicator, StoredStatusPage } from './types/status'



type ShareOption = 'copy' | 'native' | 'email' | 'whatsapp' | 'slack'

type MonitorChromeState = {
  color: string
  title: string
}

const DEFAULT_CHROME_STATE: MonitorChromeState = {
  color: '#38bdf8',
  title: 'Status Page Aggregator - Monitor Multiple Status Pages',
}

const MAX_PROCESSED_SHARE_HASHES = 20

function rememberProcessedShareHash(processedShareHashes: Set<string>, rawHash: string): void {
  processedShareHashes.add(rawHash)

  while (processedShareHashes.size > MAX_PROCESSED_SHARE_HASHES) {
    const oldestHash = processedShareHashes.values().next().value

    if (typeof oldestHash !== 'string') {
      return
    }

    processedShareHashes.delete(oldestHash)
  }
}

function getMonitorChromeState(indicator: AtlassianIndicator): MonitorChromeState {
  switch (indicator) {
    case 'none':
      return {
        color: '#22c55e',
        title: 'All systems operational',
      }
    case 'minor':
      return {
        color: '#f59e0b',
        title: 'Service degradation detected',
      }
    case 'major':
      return {
        color: '#f97316',
        title: 'Major outage detected',
      }
    case 'critical':
      return {
        color: '#ef4444',
        title: 'Major outage detected',
      }
    default:
      return {
        color: '#94a3b8',
        title: 'Status unknown',
      }
  }
}

function buildFaviconDataUrl(color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" rx="22" fill="#020617"/>
  <rect x="28" y="30" width="10" height="40" rx="3" fill="#10b981"/>
  <circle cx="65" cy="50" r="14" fill="${color}"/>
</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}


function buildShareDashboardNamesText(pages: StoredStatusPage[]): string {
  const names = pages
    .map((page) => page.name.trim())
    .filter((name) => name.length > 0)

  if (names.length === 0) {
    return 'this dashboard'
  }

  if (names.length === 1) {
    return names[0]
  }

  if (names.length === 2) {
    return `${names[0]} and ${names[1]}`
  }

  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
}

function clearWindowHash(): void {
  if (typeof window === 'undefined') {
    return
  }

  const url = new URL(window.location.href)
  url.hash = ''
  window.history.replaceState(null, '', url.toString())
}

function NavLink({ to, label, isActive }: { to: string; label: string; isActive: boolean }) {
  return (
    <Link
      to={to}
      className={`whitespace-nowrap border-b-2 pb-1 text-lg transition sm:text-xl md:text-2xl ${
        isActive
          ? 'border-emerald-400 text-emerald-300'
          : 'border-transparent text-slate-400 hover:text-slate-200'
      }`}
    >
      {label}
    </Link>
  )
}

export default function App() {
  const [pages, setPages] = useState<StoredStatusPage[]>(() => loadStatusPages())
  const [refreshToken, setRefreshToken] = useState(0)
  const [overallIndicator, setOverallIndicator] = useState<AtlassianIndicator>('unknown')
  const [incidentPageCount, setIncidentPageCount] = useState(0)
  const location = useLocation()
  const pagesRef = useRef(pages)
  const dashboardRef = useRef<StatusDashboardHandle | null>(null)
  const processedShareHashesRef = useRef(new Set<string>())
  const activeShareAbortControllerRef = useRef<AbortController | null>(null)
  const initialPageCountRef = useRef(pages.length)

  const isDashboardRoute = location.pathname === '/'
  const effectiveOverallIndicator =
    pages.length > 0 && overallIndicator === 'unknown' ? 'none' : overallIndicator

  const handlePagesChange = useCallback((nextPages: StoredStatusPage[]) => {
    setPages(nextPages)
    saveStatusPages(nextPages)
  }, [])

  const handleOverallIndicatorChange = useCallback(
    (indicator: AtlassianIndicator, nextIncidentPageCount: number) => {
      setOverallIndicator(indicator)
      setIncidentPageCount(nextIncidentPageCount)
    },
    [],
  )

  const [isShareMenuOpen, setIsShareMenuOpen] = useState(false)
  const shareMenuRef = useRef<HTMLDivElement | null>(null)
  const hasNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  const shareOptions = useMemo(() => {
    const options: { key: ShareOption; label: string }[] = [
      { key: 'copy', label: 'Copy link' },
      { key: 'email', label: 'Email' },
      { key: 'whatsapp', label: 'WhatsApp' },
      { key: 'slack', label: 'Open Slack' },
    ]

    if (hasNativeShare) {
      options.splice(1, 0, { key: 'native', label: 'Share via phone' })
    }

    return options
  }, [hasNativeShare])

  const buildRawDashboardLink = useCallback(() => {
    const shareUrl = new URL(window.location.href)
    shareUrl.pathname = '/'
    shareUrl.search = ''
    shareUrl.hash = ''
    return shareUrl.toString()
  }, [])

  const buildShareLink = useCallback(async (signal?: AbortSignal) => {
    const hashPayload = await buildDashboardShareHash(pages, { signal })
    const shareUrl = new URL(window.location.href)
    shareUrl.pathname = '/'
    shareUrl.search = ''
    shareUrl.hash = hashPayload
    return shareUrl.toString()
  }, [pages])

  const handleShareDashboard = useCallback(async (option: ShareOption) => {
    activeShareAbortControllerRef.current?.abort()
    const abortController = new AbortController()
    activeShareAbortControllerRef.current = abortController
    trackUsageEvent('dashboard_share_started', { method: option, monitorCount: pages.length })

    const trackShared = () => {
      trackUsageEvent('dashboard_shared', { method: option, monitorCount: pages.length })
    }

    try {
      const shareLink =
        pages.length === 0 ? buildRawDashboardLink() : await buildShareLink(abortController.signal)

      if (option === 'copy') {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(shareLink)
          trackShared()
          return
        }

        window.prompt('Copy this dashboard share link:', shareLink)
        trackShared()
        return
      }

      const dashboardNamesText = buildShareDashboardNamesText(pages)
      const shareText = `Want to know if ${dashboardNamesText} are sailing smooth? Use this dashboard: ${shareLink}`

      if (option === 'native') {
        if (hasNativeShare) {
          await navigator.share({
            title: 'Status Page Aggregator - Monitor Multiple Status Pages',
            text: shareText,
            url: shareLink,
          })
          trackShared()
          return
        }

        window.prompt('Native share is not supported here. Copy this link:', shareLink)
        trackShared()
        return
      }

      if (option === 'email') {
        const mailtoUrl = `mailto:?subject=${encodeURIComponent('Shared Status Dashboard')}&body=${encodeURIComponent(shareText)}`
        window.location.href = mailtoUrl
        trackShared()
        return
      }

      if (option === 'whatsapp') {
        const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`
        window.open(whatsappUrl, '_blank', 'noopener,noreferrer')
        trackShared()
        return
      }

      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(shareLink)
      }

      window.open('slack://open', '_blank', 'noopener,noreferrer')
      window.open('https://app.slack.com/client', '_blank', 'noopener,noreferrer')
      trackShared()
    } catch (error) {
      if (abortController.signal.aborted) {
        return
      }

      const reason = getUsageErrorReason(error)
      trackUsageEvent(
        reason === 'cancelled' ? 'dashboard_share_cancelled' : 'dashboard_share_failed',
        { method: option, reason },
      )

      console.error('[App] share dashboard failed', error)
    } finally {
      if (activeShareAbortControllerRef.current === abortController) {
        activeShareAbortControllerRef.current = null
      }
    }
  }, [buildRawDashboardLink, buildShareLink, hasNativeShare, pages])

  useEffect(() => {
    return () => {
      activeShareAbortControllerRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    pagesRef.current = pages
  }, [pages])

  useEffect(() => {
    trackUsageEvent('app_opened', { monitorCount: initialPageCountRef.current })
  }, [])

  useEffect(() => {
    trackUsageEvent('route_viewed', { route: location.pathname })
  }, [location.pathname])

  useEffect(() => {
    if (!isShareMenuOpen) {
      return
    }

    const handleClickOutside = (event: MouseEvent) => {
      if (shareMenuRef.current && !shareMenuRef.current.contains(event.target as Node)) {
        setIsShareMenuOpen(false)
      }
    }

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsShareMenuOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleEscape)

    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [isShareMenuOpen])
  useEffect(() => {
    const rawHash = location.hash.trim()

    if (!rawHash || rawHash === '#') {
      return
    }

    if (processedShareHashesRef.current.has(rawHash)) {
      return
    }

    rememberProcessedShareHash(processedShareHashesRef.current, rawHash)
    const abortController = new AbortController()

    const mergeSharedPages = async () => {
      let shouldClearHash = false

      try {
        const payload = await parseDashboardShareHash(rawHash)

        if (!payload) {
          processedShareHashesRef.current.delete(rawHash)
          return
        }

        shouldClearHash = true

        if (payload.pages.length === 0) {
          clearWindowHash()
          return
        }

        const resolvedPages = await Promise.all(
          payload.pages.map(async (page) => ({
            detection: await detectStatusPageProvider(page.url, {
              signal: abortController.signal,
            }),
            selectionMode: page.selectionMode,
            monitoredComponentIds: page.monitoredComponentIds,
          })),
        )
        const mergeResult = mergeResolvedSharedPages(pagesRef.current, resolvedPages)

        if (mergeResult.hasChanges) {
          handlePagesChange(mergeResult.pages)
          trackUsageEvent('shared_dashboard_imported', {
            addedCount: mergeResult.addedCount,
            updatedCount: mergeResult.updatedCount,
          })
        }
      } catch (error) {
        processedShareHashesRef.current.delete(rawHash)
        if (abortController.signal.aborted) {
          return
        }
        shouldClearHash = true
        trackUsageEvent('shared_dashboard_import_failed', {
          reason: getUsageErrorReason(error),
        })
        console.error('[App] invalid or failed dashboard share hash', error)
      } finally {
        if (shouldClearHash) {
          clearWindowHash()
        }
      }
    }

    void mergeSharedPages()

    return () => {
      abortController.abort()
    }
  }, [handlePagesChange, location.hash])

  useEffect(() => {
    void updateAppBadge(incidentPageCount).catch((error) => {
      console.warn('[App] updating app badge failed', error)
    })
  }, [incidentPageCount])

  useEffect(() => {
    const state = pages.length === 0 ? DEFAULT_CHROME_STATE : getMonitorChromeState(effectiveOverallIndicator)
    document.title = state.title
    ;(window as Window & { title?: string }).title = state.title

    const faviconHref = buildFaviconDataUrl(state.color)
    const relValues = ['icon', 'shortcut icon']

    for (const rel of relValues) {
      let faviconLink = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`)

      if (!faviconLink) {
        faviconLink = document.createElement('link')
        faviconLink.rel = rel
        document.head.appendChild(faviconLink)
      }

      faviconLink.type = 'image/svg+xml'
      faviconLink.href = faviconHref
    }
  }, [effectiveOverallIndicator, pages.length])

  return (
    <div className="flex min-h-screen flex-col bg-[#101512] text-slate-100">
      <nav className="sticky top-0 z-50 border-b border-slate-800/80 bg-[#0a1612]/90 shadow-md shadow-black/20 backdrop-blur">
        <div className="app-chrome-inner mx-auto flex w-full max-w-[1480px] items-center justify-between gap-3 px-4 py-3 sm:px-6 md:px-8">
          <div className="min-w-0 flex items-center gap-8">
            <div className="flex min-w-0 items-center gap-2 sm:gap-3 md:gap-4">
              <svg className="h-8 w-8 shrink-0" viewBox="0 0 100 100" aria-hidden="true">
                <rect width="100" height="100" rx="22" fill="#020617" />
                <rect x="28" y="30" width="10" height="40" rx="3" fill="#10b981" />
                <circle cx="65" cy="50" r="14" fill="#34d399" />
              </svg>
              <NavLink to="/" label="All Status Pages" isActive={isDashboardRoute} />
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-end gap-2 text-slate-300 md:gap-4">
            <span className="hidden text-lg lg:block">Free status page aggregator · 60s refresh</span>
            {isDashboardRoute ? (
              <button
                type="button"
                className="rounded-md bg-emerald-400 px-3 py-2 text-sm font-semibold text-[#042416] shadow-sm shadow-emerald-950/30 transition hover:brightness-110"
                onClick={() => dashboardRef.current?.openAddPageDialog()}
              >
                Add
              </button>
            ) : null}
            <div className="relative" ref={shareMenuRef}>
              <button
                type="button"
                className="rounded-md border border-slate-600 px-3 py-2 text-sm font-semibold text-slate-200 transition hover:border-slate-400 hover:bg-slate-800/70"
                onClick={() => setIsShareMenuOpen((current) => {
                  const next = !current
                  if (next) {
                    trackUsageEvent('dashboard_share_menu_opened', { monitorCount: pages.length })
                  }
                  return next
                })}
                title="Share dashboard"
                aria-haspopup="menu"
                aria-expanded={isShareMenuOpen}
              >
                <span className="sm:hidden">Share ▾</span>
                <span className="hidden sm:inline">Share dashboard ▾</span>
              </button>

              {isShareMenuOpen ? (
                <div
                  className="absolute right-0 mt-2 w-[min(16rem,calc(100vw-2rem))] max-h-[min(20rem,calc(100dvh-6rem))] overflow-y-auto overflow-x-hidden rounded-md border border-slate-700 bg-[#101e18] shadow-lg md:w-64"
                  role="menu"
                >
                  {shareOptions.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      className="block w-full px-4 py-2 text-left text-sm text-slate-100 transition hover:bg-slate-800/80"
                      role="menuitem"
                      onClick={() => {
                        setIsShareMenuOpen(false)
                        void handleShareDashboard(option.key)
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className="rounded-md p-2 transition hover:bg-slate-800/70"
              onClick={() => {
                trackUsageEvent('dashboard_refreshed', { monitorCount: pages.length })
                setRefreshToken((current) => current + 1)
              }}
              title="Refresh now"
            >
              ↻
            </button>
          </div>
        </div>
      </nav>

      <div className="flex-1">
        <Routes>
          <Route
            path="/"
            element={
              <StatusDashboard
                ref={dashboardRef}
                pages={pages}
                refreshToken={refreshToken}
                onPagesChange={handlePagesChange}
                onOverallIndicatorChange={handleOverallIndicatorChange}
              />
            }
          />
          <Route path="/settings" element={<Navigate to="/" replace />} />
          <Route
            path="/settings-json"
            element={<JsonImportExportPage pages={pages} onPagesChange={handlePagesChange} />}
          />
        </Routes>
      </div>

      <footer className="border-t border-slate-800/80 bg-[#0b1310]/80">
        <div className="app-footer-inner mx-auto flex w-full max-w-[1920px] justify-center px-8 py-3 text-sm text-slate-400 md:px-10">
          <a
            href="https://github.com/joostvanvelthoven/statusdashboard"
            target="_blank"
            rel="noreferrer"
            className="transition hover:text-slate-200"
            onClick={() => trackUsageEvent('repository_opened')}
          >
            Fork on Github
          </a>
        </div>
      </footer>
    </div>
  )
}
