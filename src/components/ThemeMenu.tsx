import { MoonIcon, SunIcon } from "@/components/icons"

export type ThemeChoice = "light" | "dark" | "auto"

/** 顶栏一键明暗切换按钮。 */
export function ThemeMenu({ dark, onToggle }: { dark: boolean; onToggle: () => void }) {
  const label = dark ? "切换浅色" : "切换深色"
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      data-tip={label}
      className="tap inline-flex size-9 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground transition-colors outline-none hover:border-border hover:bg-card hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-focus sm:size-8"
    >
      {dark ? <SunIcon className="size-[18px]" /> : <MoonIcon className="size-[18px]" />}
    </button>
  )
}
