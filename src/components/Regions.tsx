import { lazy, Suspense, useMemo, useState, useSyncExternalStore } from "react"

import { Flag } from "@/components/Flag"
import type { Node } from "@/lib/api"
import { countryName } from "@/lib/countries"
import { cn } from "@/lib/utils"

/**
 * The globe, and the land it draws, in a file of their own: 21 kB the first
 * paint does not wait on. Fetched as soon as this module runs, alongside the
 * page's own first render, so it is usually there before the summary is; until
 * then an empty square of the globe's own size holds its place.
 */
type GlobeComponent = typeof import("@/components/Globe").Globe
let globeReady: GlobeComponent | null = null
const globeFile = import("@/components/Globe").then((m) => {
  globeReady = m.Globe
  return { default: m.Globe }
})
const LazyGlobe = lazy(() => globeFile)
const GLOBE_BOX = "mx-auto aspect-square w-full max-w-[9.5rem] sm:max-w-[17rem] lg:max-w-[19rem]"

/** How many countries are listed before the rest fold behind a count. */
const SHOWN = 8

const NARROW = matchMedia("(max-width: 639px)")

/** Below Tailwind's `sm`, where the chips sit in one scrolling row. */
function useNarrow() {
  return useSyncExternalStore(
    (notify) => {
      NARROW.addEventListener("change", notify)
      return () => NARROW.removeEventListener("change", notify)
    },
    () => NARROW.matches,
  )
}

/**
 * Where the nodes are: the globe, and under it one chip a country, the most
 * nodes first. Either narrows the list to a country, and the same press again
 * lets go of it. The fish swim round it (`data-pond-avoid`).
 */
export function Regions({ nodes, selected, onPick }: {
  nodes: Node[]
  selected: string | null
  onPick: (code: string | null) => void
}) {
  const [all, setAll] = useState(false)
  const phone = useNarrow()

  const regions = useMemo(() => {
    const by = new Map<string, { code: string; count: number; online: number }>()
    for (const n of nodes) {
      if (!n.country) continue
      const code = n.country.toUpperCase()
      const region = by.get(code) ?? { code, count: 0, online: 0 }
      region.count++
      if (n.online) region.online++
      by.set(code, region)
    }
    // The order met breaks a tie, so chips do not swap places as nodes come and go.
    return [...by.values()].sort((a, b) => b.count - a.count)
  }, [nodes])

  // One more than the limit is listed whole: a chip saying "+1" would take the
  // room of the country it stands for.
  // A phone lists every country in one row that scrolls sideways, so nothing
  // needs folding there; the fold is for the wrapped rows of a wider screen.
  const fold = !all && regions.length > SHOWN + 1
  const listed = fold ? regions.filter((r, i) => i < SHOWN || r.code === selected) : regions
  const chip =
    "glass-pill inline-flex h-9 items-center gap-1.5 rounded-full sm:h-7 px-2.5 text-xs transition-all outline-none hover:border-ring focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-focus"

  const ActiveGlobe = globeReady ?? LazyGlobe
  return (
    <div className="flex min-w-0 flex-col items-center gap-3 sm:gap-4 lg:w-[28.5rem]">
      <div className="relative flex w-full items-center justify-center">
        {/* 外围极简精密轨道装饰环与微坐标准星 */}
        <svg
          aria-hidden
          viewBox="0 0 320 320"
          className="orbit-ring pointer-events-none absolute hidden size-[19.8rem] text-foreground/15 lg:block"
        >
          <circle cx="160" cy="160" r="154" fill="none" stroke="currentColor" strokeWidth="0.75" strokeDasharray="2 7" />
          <circle cx="160" cy="6" r="2.2" fill="var(--marker)" opacity="0.75" />
          <circle cx="160" cy="314" r="1.6" fill="var(--tx)" opacity="0.6" />
        </svg>
        <span
          aria-hidden
          className="tnum pointer-events-none absolute top-0 left-3 hidden text-[10px] tracking-[0.18em] text-muted-foreground/55 uppercase lg:inline"
        >
          GLOBAL · {regions.length} REGIONS
        </span>
        <span aria-hidden className="pointer-events-none absolute top-0 right-3 hidden font-mono text-xs text-muted-foreground/35 lg:inline">+</span>
        <span aria-hidden className="pointer-events-none absolute bottom-0 left-3 hidden font-mono text-xs text-muted-foreground/35 lg:inline">+</span>
        <Suspense fallback={<div className={GLOBE_BOX} aria-hidden />}>
          <ActiveGlobe countries={regions} selected={selected} onPick={onPick} />
        </Suspense>
      </div>
      {regions.length > 0 && (
        // Below sm, one row that scrolls sideways (bleeding to the screen's
        // edges, so a chip cut off there says there are more), rather than
        // three or four wrapped rows pushing the first card further down.
        <div
          role="group"
          aria-label="地区"
          className="flex max-w-[28.5rem] flex-wrap justify-center gap-1.5 md:max-lg:max-w-[34rem] max-sm:-mx-4 max-sm:w-[calc(100%+2rem)] max-sm:max-w-none max-sm:flex-nowrap max-sm:justify-start max-sm:overflow-x-auto max-sm:px-4 max-sm:py-0.5 max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden"
        >
          {(phone ? regions : listed).map((r) => {
            const on = r.code === selected
            const name = countryName(r.code)
            return (
              <button
                key={r.code}
                aria-pressed={on}
                data-tip={`${name} · ${r.count} 台${r.online < r.count ? `，${r.online} 在线` : ""}`}
                onClick={() => onPick(on ? null : r.code)}
                className={cn(chip, "shrink-0", on && "!border-marker/60 !bg-marker/18 text-foreground")}
              >
                <Flag code={r.code} named className="h-2.5 w-3.5 rounded-[2px]" />
                {name}
                <span className="tnum text-muted-foreground">{r.count}</span>
              </button>
            )
          })}
          {!phone && regions.length > SHOWN + 1 && (
            <button
              onClick={() => setAll(!all)}
              aria-expanded={all}
              className={cn(chip, "text-muted-foreground")}
            >
              {/* Named by what it shows, "+3" first, so that saying it to voice control finds it. */}
              {all ? "收起" : `+${regions.length - listed.length}`}
              <span className="sr-only">{all ? "地区" : " 个地区"}</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}
