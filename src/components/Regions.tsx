import { useMemo, useState, useSyncExternalStore } from "react"

import { Flag } from "@/components/Flag"
import { late } from "@/components/Late"
import { chunk } from "@/lib/chunk"
import type { Node } from "@/lib/api"
import { countryName } from "@/lib/countries"
import { cn } from "@/lib/utils"

// 地球仪加载失败时保留地区按钮，用户仍能切换筛选。
const GLOBE_BOX = "mx-auto aspect-square w-full max-w-[9.5rem] sm:max-w-[17rem] lg:max-w-[19rem]"
const globeFile = chunk(() => import("@/components/Globe").then((m) => m.Globe))
globeFile.load().catch(() => {})
const Globe = late(globeFile, <div className={GLOBE_BOX} aria-hidden />, (retry) => (
  <button type="button" className="glass-pill tap rounded-full px-3 py-2 text-sm" onClick={retry}>重新加载地球仪</button>
))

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
    "glass-pill tap inline-flex h-9 items-center gap-1.5 rounded-full sm:h-7 touch:h-9 px-2.5 text-xs transition-all outline-none hover:border-ring focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-focus"

  return (
    <div className="flex min-w-0 flex-col items-center gap-3 sm:gap-4 lg:w-[28.5rem]">
      <div className="relative flex w-full items-center justify-center">
        {/* 极简柔和轨道环 */}
        <svg
          aria-hidden
          viewBox="0 0 320 320"
          className="orbit-ring pointer-events-none absolute hidden size-[19.8rem] text-foreground/10 lg:block"
        >
          <circle cx="160" cy="160" r="154" fill="none" stroke="currentColor" strokeWidth="0.75" strokeDasharray="2 8" />
          <circle cx="160" cy="6" r="1.8" fill="currentColor" opacity="0.65" />
        </svg>
        <Globe countries={regions} selected={selected} onPick={onPick} />
      </div>
      {regions.length > 0 && (
        // Below sm, one row that scrolls sideways (bleeding to the screen's
        // edges, so a chip cut off there says there are more), rather than
        // three or four wrapped rows pushing the first card further down.
        <div
          role="group"
          aria-label="地区"
          className="flex max-w-[28.5rem] flex-wrap justify-center gap-1.5 touch:gap-y-2 md:max-lg:max-w-[34rem] max-sm:-mx-4 max-sm:w-[calc(100%+2rem)] max-sm:max-w-none max-sm:flex-nowrap max-sm:justify-start max-sm:overflow-x-auto max-sm:px-4 max-sm:py-1 max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden"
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
