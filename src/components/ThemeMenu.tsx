import { ChoiceMenu } from "@/components/ChoiceMenu"
import { AutoIcon, MoonIcon, SunIcon } from "@/components/icons"

export type ThemeChoice = "light" | "dark" | "auto"

const CHOICES = [
  { value: "light", label: "浅色", Icon: SunIcon },
  { value: "dark", label: "深色", Icon: MoonIcon },
  { value: "auto", label: "跟随系统", Icon: AutoIcon },
] as const

// 顶栏圆形图标按钮，展示当前生效的配色选项
const ICON_BUTTON =
  "inline-flex size-9 items-center sm:size-8 justify-center rounded-full border border-transparent text-muted-foreground transition-colors outline-none hover:border-border hover:bg-card hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-focus"

/**
 * 访客配色菜单：浅色、深色或跟随系统。
 */
export function ThemeMenu({ choice, onPick }: { choice: ThemeChoice; onPick: (choice: ThemeChoice) => void }) {
  const current = CHOICES.find((c) => c.value === choice)!
  return (
    <ChoiceMenu
      label="配色"
      title={`配色：${current.label}`}
      value={choice}
      items={CHOICES}
      onPick={(next) => onPick(next)}
      buttonClassName={ICON_BUTTON}
    >
      <current.Icon className="size-[18px]" />
    </ChoiceMenu>
  )
}
