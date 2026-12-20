import { GridIcon, RowsIcon } from "@/components/icons"

export type View = "cards" | "table"

/** 列表栏右侧视图切换器（卡片 / 列表）。 */
export function Toolbar({ view, onView }: {
  view: View
  onView: (view: View) => void
}) {
  return (
    <div role="group" aria-label="显示方式" className="glass-pill hidden h-[34px] items-center gap-0.5 rounded-xl p-0.5 xl:ml-auto xl:flex">
      {([["cards", "卡片", GridIcon], ["table", "列表", RowsIcon]] as const).map(([value, label, Icon]) => (
        <button
          key={value}
          data-tip={label}
          aria-label={label}
          aria-pressed={view === value}
          onClick={() => onView(value)}
          className={`inline-flex size-[28px] items-center justify-center rounded-lg transition-all outline-none focus-visible:ring-[3px] focus-visible:ring-focus ${
            view === value ? "bg-foreground/10 text-foreground shadow-xs dark:bg-white/15" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Icon className="size-4" />
        </button>
      ))}
    </div>
  )
}
