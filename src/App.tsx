import { startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { flushSync } from "react-dom"
import { EmptyState } from "@/components/EmptyState"
import { BackIcon, DoorIcon, RippleIcon, SearchIcon } from "@/components/icons"
import { ThemeMenu, type ThemeChoice } from "@/components/ThemeMenu"

import { Hero } from "@/components/Hero"
import { late } from "@/components/Late"
import { NodeHead } from "@/components/NodeCard"
import { NodeList } from "@/components/NodeList"
import { TipLayer } from "@/components/Tip"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { openAdmin, preloadAdmin, readMeSnapshot, recordMeSnapshot } from "@/lib/admin"
import { api, useNodes } from "@/lib/api"
import { rateLine } from "@/lib/cost"
import { chunk } from "@/lib/chunk"
import { cachedConfig, DEFAULTS, loadConfig, type Config } from "@/lib/config"
import { chooseFilters, isSortKey, narrow, NO_FILTERS, searchNodes, type FilterChoice, type Filters } from "@/lib/filter"
import { isKomariDetected } from "@/lib/komari"
import { applyPalette, transitionPalette } from "@/lib/palette"
import { hush } from "@/lib/still"
import { useRates } from "@/lib/rates"
import { PingConfig, usePingRanks } from "@/components/CardPing"
import { cn, showList } from "@/lib/utils"

const ICON_LINK = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
const INITIAL_ICON = ICON_LINK?.getAttribute("href") ?? "/favicon.svg"
const CUSTOM_ICON = !INITIAL_ICON.startsWith("/favicon.svg")

function syncTitle(nodeName: string | undefined, siteName: string | undefined) {
  document.title = [nodeName, siteName || "Monitor"].filter(Boolean).join(" · ")
}

// `history_days` is absent from hubs predating the hourly tier, which kept a
// week for anonymous callers.
type Me = { authed: boolean; github: boolean; site_name: string; public_page: boolean; history_days?: number; site?: string }

// Split out because the list page draws no chart: the node page and its charts
// are fetched immediately after the list paints.
// One request, shared by the idle prefetch, a hover and the page itself. Once it
// has arrived the component is used directly: `lazy` alone would suspend on its
// first render anyway, and React then holds the fallback up for a few hundred
// milliseconds even though the code is already here.
const detailFile = chunk(() => import("@/components/NodeDetail").then((m) => m.NodeDetail))
const prefetchDetail = () => {
  // The page asks again itself.
  detailFile.load().catch(() => {})
}
const Detail = late(detailFile, <Skeleton className="h-[34rem]" />, (retry) => (
  <EmptyState
    alert
    title="节点页加载失败"
    action={{
      label: "重试",
      onClick: () => {
        const page = location.pathname
        detailFile.load().then(
          () => {
            document.getElementById("nodes")?.focus({ preventScroll: true })
            retry()
          },
          // Not to be had while the site answers, the file is most likely gone
          // with an upgrade of the theme, and the page as it is now names the
          // new one. Offline, a reload would lose the page that still works.
          () =>
            fetch(page, { cache: "no-store" })
              .then((res) => {
                if (res.ok && location.pathname === page) location.reload()
              })
              .catch(() => {}),
        )
      },
    }}
  >
    网络中断，或主题刚刚更新过。
  </EmptyState>
))

// Storage can be switched off for the site, and then even reading it throws.
function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // The choice then lasts until the page is closed.
  }
}

// `/node/{id}` is a real page: it survives a reload, can be linked to, and back
// leaves the detail view rather than the site. The hub serves index.html for any
// unknown path, so no server-side route is required.
type DetailTab = "resources" | "latency"

/**
 * Scrolls a node page down to its charts, for a visit meant for them -- from a
 * card's latency strip, or a link with `?tab=latency` -- where they would start
 * in the lower half of the screen or below it: on a phone, under the node's name
 * and its meters. The page renders in stages, so the charts may not be there
 * yet; it then waits for them, a second and a half at most, and glides there
 * rather than jumping. False if they never came.
 */
function revealCharts(smooth: boolean) {
  const area = document.getElementById("node-charts")
  if (!area) return false
  const top = area.getBoundingClientRect().top
  if (top > innerHeight * 0.45) area.scrollIntoView({ block: "start", behavior: smooth && !MOTION.matches ? "smooth" : "instant" })
  return true
}
function revealChartsSoon() {
  const until = performance.now() + 1500
  const look = () => {
    if (!revealCharts(true) && performance.now() < until) requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}

// Each visit to the list in the history is told apart by a key in its entry's
// state, and the scroll it was left at is kept under that key: back or forward
// to a list then returns to where that visit was left, even one left by back
// or forward, whose entry can no longer be written to by then. A list left by a
// click also writes its scroll into its own entry, which outlasts a reload.
type EntryState = { k?: string; scroll?: number } | null
const newKey = () => Math.random().toString(36).slice(2, 10)
function entryKey() {
  const state = history.state as EntryState
  if (state?.k) return state.k
  const k = newKey()
  history.replaceState({ ...state, k }, "")
  return k
}

function useNodeRoute() {
  const read = (navigated = false): { id: number | null; tab: DetailTab; navigated: boolean } => {
    const match = location.pathname.match(/^\/node\/(\d+)/)
    const id = match ? Number(match[1]) : null
    const tab: DetailTab = id !== null && new URLSearchParams(location.search).get("tab") === "latency" ? "latency" : "resources"
    return { id, tab, navigated }
  }
  const [route, setRoute] = useState(() => read(false))
  const current = useRef(route)
  // Where the list was scrolled to when a node was opened, so that coming back
  // returns there.
  const listScroll = useRef(0)
  const scrolls = useRef(new Map<string, number>())
  const entry = useRef("")
  const leaveList = (scroll: number) => {
    scrolls.current.set(entry.current, scroll)
    listScroll.current = scroll
  }
  // Where to scroll and what to focus once the new page is on screen: applied
  // in the commit that shows it, so neither page is ever seen at the other's
  // scroll position.
  const arrive = useRef<{ top: number; focus: number | null | "title"; charts?: boolean } | null>(null)
  useEffect(() => {
    // Back and forward land as a click would: on the list where it was left,
    // focus back on the card that was opened; on a node, at the top, focus on
    // its name. Without this, focus fell to the body with the page it was on.
    // Back on the list, focus goes to the card of the node just left.
    entry.current = entryKey()
    const sync = () => {
      const from = current.current.id
      const next = read(true)
      current.current = next
      // Still the list's scroll: the browser restores the next entry's only
      // once this handler has run.
      if (from === null && next.id !== null) leaveList(scrollY)
      entry.current = entryKey()
      if (next.id === from) return setRoute(next)
      const back = next.id === null
      const top = back ? (scrolls.current.get(entry.current) ?? (history.state as EntryState)?.scroll ?? 0) : 0
      arrive.current = { top, focus: back ? from : "title", charts: next.tab === "latency" }
      swapPage(() => setRoute(next))
    }
    addEventListener("popstate", sync)
    return () => removeEventListener("popstate", sync)
  }, [])
  useLayoutEffect(() => {
    const next = arrive.current
    if (next) {
      arrive.current = null
      scrollTo(0, next.top)
      if (next.charts && !revealCharts(false)) revealChartsSoon()
      // Keyboard and screen-reader visitors land on the node's name, or back on
      // the card they opened, rather than at the top of the document.
      // Sent down to the charts, onto their latency tab instead, where the page now is.
      const target =
        next.focus === "title"
          ? (next.charts && document.getElementById("node-tab-latency")) || document.querySelector<HTMLElement>("h1")
          : next.focus === null
            ? null
            // The card's link, its keyboard way in (NodeLink).
            // Or the list, where a filter leaves that card out.
            : document.querySelector<HTMLElement>(`[data-node="${next.focus}"] a[href]`) ?? document.getElementById("nodes")
      if (target) {
        // Guard against `content-visibility: auto` intrinsic-height drift when
        // returning to a card far down the list.
        if (next.focus !== "title" && target.id !== "nodes") {
          const r = target.getBoundingClientRect()
          if (r.bottom < 0 || r.top > innerHeight) target.scrollIntoView({ block: "center", behavior: "instant" })
        }
        if (target.tagName === "H1" && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1")
        target.focus({ preventScroll: true })
      }
    }
    if (landed) {
      const done = landed
      landed = null
      queueMicrotask(done)
    }
  }, [route.id])
  // Stable, so the list and its cards can skip re-rendering.
  const go = useCallback((next: number | null, tab: DetailTab = "resources") => {
    const from = current.current.id
    // Already on that page -- the site name clicked on the list: no page
    // change. A view transition started for it would wait on a route commit
    // that never comes, holding a frozen picture of the page for its
    // one-second fallback. To the top instead, or to the other tab in place.
    if (next === from) {
      if (next === null || tab === current.current.tab) {
        scrollTo({ top: 0, behavior: MOTION.matches ? "instant" : "smooth" })
        return
      }
      history.replaceState({}, "", tab === "latency" ? `/node/${next}?tab=latency` : `/node/${next}`)
      const target = { id: next, tab, navigated: current.current.navigated }
      current.current = target
      setRoute(target)
      if (tab === "latency") revealChartsSoon()
      return
    }
    const path = next === null ? "/" : tab === "latency" ? `/node/${next}?tab=latency` : `/node/${next}`
    if (next !== null && from === null) {
      leaveList(scrollY)
      history.replaceState({ ...(history.state as EntryState), scroll: scrollY }, "")
    }
    if (location.pathname + location.search !== path) {
      entry.current = newKey()
      history.pushState({ k: entry.current }, "", path)
    }
    const back = next === null && from !== null
    arrive.current = {
      top: back ? listScroll.current : 0,
      focus: next === null ? (back ? from : null) : "title",
      charts: next !== null && tab === "latency",
    }
    const target = { id: next, tab: next === null ? ("resources" as const) : tab, navigated: true }
    current.current = target
    swapPage(() => setRoute(target))
  }, [])
  const setTab = useCallback((tab: DetailTab) => {
    const id = current.current.id
    if (id === null || current.current.tab === tab) return
    const path = tab === "latency" ? `/node/${id}?tab=latency` : `/node/${id}`
    if (location.pathname + location.search !== path) history.replaceState({}, "", path)
    const next = { id, tab, navigated: current.current.navigated }
    current.current = next
    setRoute(next)
  }, [])
  // Opened from a link to a node's latency, at the top of the page: down to the
  // charts once they are drawn. A reload further down keeps its place.
  useEffect(() => {
    const opening = current.current
    if (opening.id !== null && opening.tab === "latency" && scrollY === 0) revealChartsSoon()
  }, [])
  return [route.id, route.tab, route.navigated, go, setTab] as const
}

/**
 * Moving between the list and a node page. Where the browser has view
 * transitions, the page in view is held as a picture while the next one
 * renders, then fades out as the next fades and rises in (`.route-swap`,
 * index.css): opacity and a transform only, on the compositor. Elsewhere, and
 * with reduced motion, in a React transition, so the page in view stays until
 * the next can render, with no fallback flashing in between.
 */
const MOTION = matchMedia("(prefers-reduced-motion: reduce)")
let routeSwapSeq = 0
function swapPage(change: () => void) {
  if (typeof document.startViewTransition !== "function" || MOTION.matches || document.hidden) {
    startTransition(change)
    return
  }
  hush(280)
  const seq = ++routeSwapSeq
  const root = document.documentElement
  root.classList.add("route-swap")
  // The picture of the page in view stays up while React renders the next one
  // in a transition, in slices that leave the main thread free. The route
  // commit resolves the wait (`landed`, in useNodeRoute) after scrolling and
  // synchronously repainting the header scene canvas; a second at most.
  const swap = document.startViewTransition(
    () =>
      new Promise<void>((resolve) => {
        landed = resolve
        startTransition(change)
        setTimeout(resolve, 1000)
      }),
  )
  void swap.ready.catch(() => {})
  void swap.updateCallbackDone.catch(() => {})
  void swap.finished
    .finally(() => {
      if (routeSwapSeq === seq) root.classList.remove("route-swap")
    })
    .catch(() => {})
}
let landed: (() => void) | null = null
let viewLanded: (() => void) | null = null

/** Smoothly cross-fade between cards and table layouts on the compositor. */
function swapView(change: () => void) {
  if (typeof document.startViewTransition !== "function" || MOTION.matches || document.hidden) {
    startTransition(change)
    return
  }
  hush(200)
  const seq = ++routeSwapSeq
  const root = document.documentElement
  root.classList.add("route-swap")
  const swap = document.startViewTransition(
    () =>
      new Promise<void>((resolve) => {
        viewLanded = resolve
        startTransition(change)
        setTimeout(resolve, 1000)
      }),
  )
  void swap.ready.catch(() => {})
  void swap.updateCallbackDone.catch(() => {})
  void swap.finished
    .finally(() => {
      if (routeSwapSeq === seq) root.classList.remove("route-swap")
    })
    .catch(() => {})
}

const DARK_MEDIA = matchMedia("(prefers-color-scheme: dark)")

/**
 * The visitor's own choice; failing that the operator's `color_mode`; failing
 * that the system's. Only the toggle writes the choice down: persisting the
 * system's answer on load would pin it. The panel at `/admin/` shares this key
 * on one origin, so it holds to the same rule.
 *
 * `mode` is null until the hub's settings arrive. Until then the mode this
 * browser saw last time stands in for it, which is also what public/boot.js
 * paints the first frame with.
 */
function useTheme(mode: Config["color_mode"] | null) {
  const [saved, setSaved] = useState(() => stored("theme"))
  // The last choice made, which the state takes up a frame or more later.
  const wanted = useRef(saved)
  const [remembered] = useState(() => stored("inkpond:mode"))
  const system = useSyncExternalStore(
    (notify) => {
      DARK_MEDIA.addEventListener("change", notify)
      return () => DARK_MEDIA.removeEventListener("change", notify)
    },
    () => DARK_MEDIA.matches,
  )
  const site = mode ?? remembered
  const dark = saved ? saved === "dark" : site === "dark" || (site !== "light" && system)

  // A change from anywhere but the toggle -- the system's, the operator's --
  // switches at once. The toggle's own change has already been applied, inside
  // its ripple, by the time this runs.
  useEffect(() => applyPalette(dark), [dark])
  useEffect(() => {
    if (mode) store("inkpond:mode", mode)
  }, [mode])

  // Light, dark, or nothing written down: then the operator's default, and
  // failing that the system's, which the page follows live.
  const choice: ThemeChoice = saved === "light" || saved === "dark" ? saved : "auto"
  return [
    dark,
    choice,
    (next: ThemeChoice) => {
      const value = next === "auto" ? null : next
      if (value) store("theme", value)
      else {
        try {
          localStorage.removeItem("theme")
        } catch {
          // The choice then lasts until the page is closed.
        }
      }
      // Of two in quick succession, the first lands with the second's choice
      // rather than its own, which the page would then have followed back.
      wanted.current = value
      const nextDark = value ? value === "dark" : site === "dark" || (site !== "light" && system)
      if (nextDark === dark) return setSaved(value)
      transitionPalette(nextDark, () => flushSync(() => setSaved(wanted.current)))
    },
  ] as const
}

/**
 * The palette toggle, holding the palette state itself: a change re-renders this
 * button and nothing else, so the frame the view transition waits on stays short.
 */
function ThemeSwitch({ mode }: { mode: Config["color_mode"] | null }) {
  const [dark, , pick] = useTheme(mode)
  return <ThemeMenu dark={dark} onToggle={() => pick(dark ? "light" : "dark")} />
}

export default function App() {
  const [me, setMe] = useState<Me | null>(() => readMeSnapshot<Me>())
  const [meError, setMeError] = useState("")
  const [config, setConfig] = useState<Config | null>(cachedConfig)
  const settings = config ?? DEFAULTS
  // The latency block's settings, for the cards and the node page (CardPing.tsx).
  const ping = useMemo(
    () => ({ show: settings.show_ping, probes: settings.ping_probes, hours: Number(settings.ping_hours) || 1 }),
    [settings.show_ping, settings.ping_probes, settings.ping_hours],
  )
  const [open, detailTab, navigated, go, setDetailTab] = useNodeRoute()
  const rates = useRates(config ? config.live_rates : null)
  const { nodes: listed, fresh, error, closed } = useNodes()
  // An empty snapshot says only that no node is public.
  const nodes = fresh || listed?.length ? listed : null
  // What the list is narrowed to, held here so it survives a visit to a node's
  // page. The order is the visitor's preference and outlives the tab.
  const [filters, setFilters] = useState<Filters>(() => {
    const sort = stored("inkpond:sort")
    return { ...NO_FILTERS, sort: isSortKey(sort) ? sort : "default" }
  })
  useEffect(() => store("inkpond:sort", filters.sort), [filters.sort])
  // Cards or a table: the visitor's own preference.
  const [layout, setLayout] = useState<"cards" | "table">(() => (stored("inkpond:view") === "table" ? "table" : "cards"))
  useEffect(() => store("inkpond:view", layout), [layout])
  useLayoutEffect(() => {
    if (viewLanded) {
      const done = viewLanded
      viewLanded = null
      queueMicrotask(done)
    }
  }, [layout])
  const onView = useCallback((next: "cards" | "table") => {
    if (next === layout) return
    swapView(() => setLayout(next))
  }, [layout])

  const loadMe = useCallback(() => {
    return api<Me>("/me")
      .then((next) => {
        recordMeSnapshot(next)
        setMe(next)
        setMeError("")
      })
      .catch((e: Error) => setMeError(e.message))
  }, [])

  useEffect(() => {
    loadMe()
    // Requested alongside /me, not after it. It never rejects.
    void loadConfig().then(setConfig)
    // Once the page is up: prefetch the node page and admin panel on idle.
    const runIdle = () => {
      prefetchDetail()
      if (!isKomariDetected()) preloadAdmin()
    }
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(runIdle, { timeout: 1500 })
      return () => cancelIdleCallback(id)
    }
    const timer = setTimeout(runIdle, 600)
    return () => clearTimeout(timer)
  }, [loadMe])

  // The status page was closed while this tab was open: re-query, and the
  // effect below sends an anonymous visitor to the panel.
  useEffect(() => {
    if (closed) void loadMe()
  }, [closed, loadMe])
  useEffect(() => {
    if (me && !me.public_page && !me.authed) location.href = isKomariDetected() ? "/admin" : "/admin/"
  }, [me])

  const sorted = useMemo(() => [...(nodes ?? [])].sort((a, b) => a.sort - b.sort || a.id - b.id), [nodes])
  const selected = sorted.find((n) => n.id === open)
  const effectiveSort = filters.sort === "ping" && !settings.show_ping ? "default" : filters.sort
  const pingIds = useMemo(() => sorted.filter((n) => n.cpu_cores > 0 || n.mem_total > 0).map((n) => n.id), [sorted])
  const pingRanks = usePingRanks(pingIds, effectiveSort === "ping" && open === null, ping)
  // The search box answers each key at once; the list it narrows follows a beat
  // behind when there is a lot to redraw. Nothing below is keyed on the typed
  // text itself, only on its deferred copy, so the render a key press makes at
  // once narrows nothing and leaves the overview, the globe and the chips alone.
  const query = useDeferredValue(filters.query)
  const { group, region, status } = filters
  // What the group, the country and the status leave, in order. The overview sums
  // these, not what the search box has found: typing a name does not empty the
  // figures.
  const scoped = useMemo(
    () => narrow(sorted, { group, region, status, sort: effectiveSort, query: "" }, pingRanks, rates),
    [sorted, group, region, status, effectiveSort, pingRanks, rates],
  )
  const searched = useMemo(() => searchNodes(scoped.shown, query), [scoped.shown, query])
  const view = useMemo(() => ({ ...scoped, shown: searched }), [scoped, searched])
  const overview = scoped.shown
  const onFilters = useCallback((choice: FilterChoice) => {
    // Keep search typing synchronous so the controlled input caret never jumps;
    // wrap discrete filter/sort toggles in a transition to keep clicks responsive.
    if ("query" in choice) setFilters(chooseFilters(choice))
    else startTransition(() => setFilters(chooseFilters(choice)))
  }, [])
  const pickRegion = useCallback((region: string | null) => {
    onFilters({ region })
  }, [onFilters])
  // A tab or a country that has emptied is let go of, so a later one of the
  // same name does not take the page over.
  useEffect(() => {
    if (nodes && (view.group !== filters.group || view.region !== filters.region)) {
      // oxlint-disable-next-line react/set-state-in-effect
      setFilters((f) => (f === filters ? { ...f, group: view.group, region: view.region } : f))
    }
  }, [nodes, view.group, view.region, filters])

  useEffect(() => syncTitle(selected?.name, me?.site_name), [selected?.name, me?.site_name])

  if (!me || !config) return (
    <div className="relative isolate min-h-svh">
      <div className="relative grid min-h-svh place-items-center p-6 text-sm text-muted-foreground">
        {meError ? <EmptyState alert title="状态页加载失败" action={{ label: "重试", onClick: loadMe }}>{meError}</EmptyState> : <span>加载中…</span>}
      </div>
    </div>
  )

  // The status page is closed and nobody is signed in: redirect to the panel.
  if (!me.public_page && !me.authed) return null

  const primary = settings.primary_currency
  const priced = settings.show_price && sorted.some((n) => n.price > 0)
  const cost = priced && settings.show_cost
  const notice = settings.notice.trim()

  return (
    <PingConfig value={ping}>
    <div className="relative isolate flex min-h-svh flex-col">
      <div className="glass-backdrop" aria-hidden />
      <TipLayer />
      {/* For the keyboard: past the header, the overview and the globe's
          chips, straight to the nodes. Out of sight until focused, then
          shown at the top left over everything. */}
      {open === null && (
        <a
          href="#nodes"
          onClick={(e) => {
            // Focus, not only the scroll a fragment gives.
            e.preventDefault()
            showList()
          }}
          className="sr-only rounded-full border bg-popover px-4 py-2 text-sm shadow-sm outline-none focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus-visible:ring-2 focus-visible:ring-focus"
        >
          跳到节点列表
        </a>
      )}
      <header className="glass-nav sticky top-0 z-30">
        <div className="mx-auto flex h-14 w-full max-w-[1320px] items-center gap-1 px-4 sm:px-6">
          <button
            className="tap mr-auto -mx-1.5 flex min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 font-semibold tracking-tight transition-opacity outline-none hover:opacity-75 focus-visible:ring-[3px] focus-visible:ring-focus"
            onClick={() => go(null)}
          >
            {CUSTOM_ICON ? (
              <img src={INITIAL_ICON} alt="" className="size-[18px] shrink-0 rounded-xs" />
            ) : (
              <svg viewBox="0 0 24 24" fill="none" className="size-[18px] shrink-0 text-foreground" aria-hidden>
                <path d="M18.36 5.64A9 9 0 1 0 21 12" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
                <circle cx="12" cy="12" r="2.6" fill="currentColor" />
              </svg>
            )}
            <span className="truncate text-[15px]">{me.site_name || "Monitor"}</span>
          </button>
          <div className="flex shrink-0 items-center gap-1.5">
            <a
              href={isKomariDetected() ? "/admin" : "/admin/nodes"}
              onClick={isKomariDetected() ? undefined : openAdmin}
              onPointerEnter={isKomariDetected() ? undefined : preloadAdmin}
              onFocus={isKomariDetected() ? undefined : preloadAdmin}
              className="tap inline-flex h-9 items-center gap-1.5 rounded-full border border-transparent px-3 text-sm whitespace-nowrap sm:h-8 text-muted-foreground transition-all outline-none hover:border-border hover:bg-card hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-focus"
            >
              <DoorIcon className="size-4" />
              {me.authed ? "后台" : "登录"}
            </a>
            <span className="mx-0.5 h-4 w-px bg-foreground/12" aria-hidden />
            <ThemeSwitch mode={config?.color_mode ?? null} />
          </div>
        </div>
      </header>

      <div className="relative isolate">
        {notice && (
          <div className="relative mx-auto w-full max-w-[1320px] px-4 pt-4 sm:px-6">
            {/* The operator's words to every visitor. Plain text, as typed. */}
            <Card className="items-start gap-2.5 px-4 py-3 text-sm">
              <RippleIcon className="mt-0.5 size-4 shrink-0 text-marker" />
              <p className="min-w-0 leading-relaxed break-words whitespace-pre-wrap">{notice}</p>
            </Card>
          </div>
        )}

        {open !== null ? (
          selected ? <NodeHead node={selected} onBack={() => go(null)} /> : <div className="h-28" />
        ) : !nodes || !config ? (
          <div className="h-[22rem]" />
        ) : (
          <Hero
            nodes={overview}
            scope={view.inGroup}
            region={view.region}
            onRegion={pickRegion}
            onOpen={go}
            onPrefetch={prefetchDetail}
            summary={settings.show_summary}
            globe={settings.show_globe}
            cost={cost}
            rates={rates}
            primary={primary}
          />
        )}
      </div>

      {/* `nodes`: where the skip link lands; focusable by script only. */}
      <main id="nodes" tabIndex={-1} className="mx-auto w-full max-w-[1320px] flex-1 scroll-mt-16 px-4 pb-12 outline-none sm:px-6">
        {/* The list page's title, for a screen reader's outline; a node page
            has the node's name (NodeHead). */}
        {open === null && <h1 className="sr-only">{me.site_name || "Monitor"} · 节点列表</h1>}
        <div key={open === null ? "list" : "detail"} className={cn("space-y-5", navigated && "route-main-enter")}>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        {open !== null ? (
          !nodes || (!selected && !fresh) ? (
            <Skeleton className="h-96" />
          ) : selected ? (
            <Card className="flex-col p-4 sm:p-6">
              <Detail
                node={selected}
                historyDays={me.history_days ?? 7}
                price={settings.show_price}
                rates={rates}
                primary={primary}
                tab={detailTab}
                onTab={setDetailTab}
              />
            </Card>
          ) : (
            <div className="py-10">
              <EmptyState icon={SearchIcon} title="找不到这个节点" action={{ label: "返回全部节点", onClick: () => go(null), icon: BackIcon }}>
                它可能已被删除，或没有设为公开。
              </EmptyState>
            </div>
          )
        ) : !nodes || !config ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-72" />
            ))}
          </div>
        ) : (
          <NodeList
            nodes={sorted}
            authed={me.authed}
            groups={view.groups}
            ungrouped={view.ungrouped}
            group={view.group}
            shown={view.shown}
            counts={view.counts}
            filters={filters}
            onFilters={onFilters}
            onOpen={go}
            onPrefetch={prefetchDetail}
            toolbar={settings.show_toolbar}
            price={settings.show_price}
            ping={settings.show_ping}
            rates={rates}
            primary={primary}
            view={layout}
            onView={onView}
          />
        )}
        </div>
      </main>

      <footer className="mx-auto w-full max-w-[1320px] px-4 pt-6 pb-10 text-center text-xs text-muted-foreground sm:px-6">
        <div className="mb-6 h-px w-full bg-[linear-gradient(90deg,transparent,var(--border),transparent)]" aria-hidden />
        {settings.footer.trim() && <p className="mb-1 break-words">{settings.footer.trim()}</p>}
        {/* 隐藏费用总览时，仍在页脚标出列表换算采用的汇率。 */}
        {open === null && priced && !(cost && settings.show_summary) && <p className="tnum mb-1">{rateLine(rates)}</p>}
        <p>
          <a
            className="rounded-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus"
            href={isKomariDetected() ? "https://github.com/komari-monitor/komari" : "https://github.com/monitor-probe/monitor"}
            target="_blank"
            rel="noreferrer"
          >
            {isKomariDetected() ? "Komari Monitor" : "Monitor"}
          </a>
        </p>
      </footer>
    </div>
    </PingConfig>
  )
}
