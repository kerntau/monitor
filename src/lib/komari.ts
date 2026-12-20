import type { Metrics, Node } from "./api.ts"

/** Komari `/api/public` 返回的站点公开设置 */
export type KomariPublicInfo = {
  sitename?: string
  description?: string
  private_site?: boolean
  metric_retention_days?: number
  theme?: string
  theme_settings?: Record<string, unknown>
}

/** Komari `/api/nodes` 返回的节点基础信息 */
export type KomariNodeBasic = {
  uuid: string
  name: string
  cpu_name?: string
  virtualization?: string
  arch?: string
  cpu_cores?: number
  os?: string
  kernel_version?: string
  region?: string
  mem_total?: number
  swap_total?: number
  disk_total?: number
  version?: string
  weight?: number
  price?: number
  billing_cycle?: number
  currency?: string
  group?: string
  public_remark?: string
  remark?: string
  traffic_limit?: number
  traffic_limit_type?: string
  expired_at?: string
  updated_at?: string
  hidden?: boolean
}

/** Komari `/api/clients` WebSocket 或最新状态上报 */
export type KomariLiveRecord = {
  cpu?: { usage?: number } | number
  ram?: { used?: number; total?: number } | number
  swap?: { used?: number; total?: number } | number
  load?: { load1?: number; load5?: number; load15?: number } | number
  load5?: number
  load15?: number
  disk?: { used?: number; total?: number } | number
  network?: { up?: number; down?: number; totalUp?: number; totalDown?: number }
  net_in?: number
  net_out?: number
  net_total_up?: number
  net_total_down?: number
  net_total_in?: number
  net_total_out?: number
  connections?: { tcp?: number; udp?: number } | number
  connections_udp?: number
  uptime?: number
  process?: number
  updated_at?: string
}

export type KomariLivePayload = {
  online?: string[]
  data?: Record<string, KomariLiveRecord>
}

type KomariLoadRecord = {
  time?: string
  cpu?: number
  ram?: number
  ram_total?: number
  swap?: number
  swap_total?: number
  disk?: number
  disk_total?: number
  load?: number
  net_in?: number
  net_out?: number
  connections?: number
  connections_udp?: number
  process?: number
}

type KomariPingRecord = {
  task_id?: number
  time?: string
  value?: number
}

type KomariPingTask = {
  id?: number
  name?: string
  loss?: number
}

let modePromise: Promise<"komari" | "monitor"> | null = null
let detectedMode: "komari" | "monitor" | null = null
let cachedPublicInfo: KomariPublicInfo | null = null

const uuidToId = new Map<string, number>()
const idToUuid = new Map<number, string>()

/** 确定性将 Komari UUID 映射为稳定正整数 ID，确保 `/node/{id}` 刷新和书签不漂移。 */
export function komariNodeId(uuid: string): number {
  const existing = uuidToId.get(uuid)
  if (existing !== undefined) return existing
  let h = 0x811c9dc5
  for (let i = 0; i < uuid.length; i++) {
    h ^= uuid.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  let id = (h >>> 0) % 900_000_000 + 1
  while (idToUuid.has(id) && idToUuid.get(id) !== uuid) id++
  uuidToId.set(uuid, id)
  idToUuid.set(id, uuid)
  return id
}

export function komariUuidOf(id: number): string | undefined {
  return idToUuid.get(id)
}

/** 当前是否确认运行在 Komari 后端上。 */
export function isKomariDetected(): boolean {
  return detectedMode === "komari"
}

export function getCachedKomariPublic(): KomariPublicInfo | null {
  return cachedPublicInfo
}

/** 探测后端协议：Demo 模式固定走 monitor 模拟，否则探测 `/api/public`。 */
export function detectBackend(): Promise<"komari" | "monitor"> {
  if (detectedMode) return Promise.resolve(detectedMode)
  if (typeof window === "undefined" || import.meta.env?.MODE === "demo") {
    detectedMode = "monitor"
    return Promise.resolve("monitor")
  }
  return (modePromise ??= fetch("/api/public", { signal: AbortSignal.timeout(8000) })
    .then(async (res): Promise<"komari" | "monitor"> => {
      if (!res.ok) return "monitor"
      const ct = res.headers.get("content-type") ?? ""
      if (!ct.includes("application/json")) return "monitor"
      const body = (await res.json()) as { status?: string; data?: KomariPublicInfo }
      if (body && typeof body === "object" && body.data && typeof body.data === "object" && "sitename" in body.data) {
        cachedPublicInfo = body.data
        return "komari"
      }
      return "monitor"
    })
    .catch((): "monitor" => "monitor")
    .then((mode): "komari" | "monitor" => {
      detectedMode = mode
      return mode
    }))
}

/** 拉取最新的 Komari `/api/public`。 */
export async function fetchKomariPublic(): Promise<KomariPublicInfo> {
  const res = await fetch("/api/public", { signal: AbortSignal.timeout(12_000) })
  if (!res.ok) throw new Error(`服务暂时无法访问（HTTP ${res.status}）`)
  const body = (await res.json()) as { data?: KomariPublicInfo }
  cachedPublicInfo = body?.data ?? {}
  return cachedPublicInfo
}

/** 拉取 Komari `/api/me` + `/api/public` 并转换为主题的 Me 结构。 */
export async function fetchKomariMe(): Promise<{
  authed: boolean
  github: boolean
  site_name: string
  public_page: boolean
  history_days: number
}> {
  const [pub, me] = await Promise.all([
    cachedPublicInfo ? Promise.resolve(cachedPublicInfo) : fetchKomariPublic(),
    fetch("/api/me", { signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? (r.json() as Promise<{ logged_in?: boolean }>) : { logged_in: false }))
      .catch(() => ({ logged_in: false })),
  ])
  return {
    authed: Boolean(me?.logged_in),
    github: false,
    site_name: pub.sitename || "Komari Monitor",
    public_page: !pub.private_site,
    history_days: typeof pub.metric_retention_days === "number" && pub.metric_retention_days > 0 ? pub.metric_retention_days : 7,
  }
}

/** 将国旗 Emoji（如 🇯🇵）或地区字符串标准化为 ISO 3166-1 alpha-2 代码（如 JP）。 */
export function normalizeRegion(raw?: string): string {
  if (!raw) return ""
  const trimmed = raw.trim()
  if (!trimmed) return ""
  const cps = [...trimmed].map((c) => c.codePointAt(0) ?? 0)
  for (let i = 0; i < cps.length - 1; i++) {
    const a = cps[i], b = cps[i + 1]
    if (a >= 0x1f1e6 && a <= 0x1f1ff && b >= 0x1f1e6 && b <= 0x1f1ff) {
      return String.fromCharCode(a - 0x1f1e6 + 65, b - 0x1f1e6 + 65)
    }
  }
  const letters = trimmed.match(/^[A-Za-z]{2}$/)
  if (letters) return letters[0].toUpperCase()
  const prefix = trimmed.match(/^([A-Za-z]{2})[-_\s]/)
  return prefix ? prefix[1].toUpperCase() : ""
}

const CURRENCY_MAP: Record<string, string> = {
  "$": "USD",
  "US$": "USD",
  "USD": "USD",
  "¥": "CNY",
  "￥": "CNY",
  "RMB": "CNY",
  "CNY": "CNY",
  "€": "EUR",
  "EUR": "EUR",
  "£": "GBP",
  "GBP": "GBP",
  "HK$": "HKD",
  "HKD": "HKD",
  "NT$": "TWD",
  "TWD": "TWD",
  "S$": "SGD",
  "SGD": "SGD",
  "JP¥": "JPY",
  "JPY": "JPY",
  "₩": "KRW",
  "KRW": "KRW",
  "₽": "RUB",
  "RUB": "RUB",
  "C$": "CAD",
  "CAD": "CAD",
  "A$": "AUD",
  "AUD": "AUD",
}

/** 将 Komari 的货币符号或代码转换为标准 ISO 代码。 */
export function normalizeCurrency(raw?: string): string {
  if (!raw) return "USD"
  const key = raw.trim()
  return CURRENCY_MAP[key] ?? CURRENCY_MAP[key.toUpperCase()] ?? key.toUpperCase()
}

/** 将 Komari 的账单周期（天数）转换为主题的 billing_cycle 字符串。 */
export function normalizeBillingCycle(days?: number): string {
  if (typeof days !== "number" || !Number.isFinite(days) || days === 0) return ""
  if (days < 0) return "once"
  if (days >= 28 && days <= 32) return "monthly"
  if (days >= 88 && days <= 93) return "quarterly"
  if (days >= 178 && days <= 186) return "semiannual"
  if (days >= 360 && days <= 370) return "yearly"
  if (days >= 720 && days <= 740) return "biennial"
  if (days >= 1080 && days <= 1110) return "triennial"
  const months = Math.max(1, Math.round(days / 30.4375))
  return `${months}m`
}

function normalizeExpiry(raw?: string): string | null {
  if (!raw) return null
  const s = raw.trim()
  if (!s || s.startsWith("0001-01-01") || s.startsWith("1970-01-01")) return null
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : s
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0
}

/** 将 Komari 节点基础信息与实时记录合并为主题统一的 Node 结构。 */
export function adaptKomariNodes(basics: KomariNodeBasic[], live?: KomariLivePayload | null): Node[] {
  const onlineSet = new Set(live?.online ?? [])
  const liveMap = live?.data ?? {}
  const nowSec = Math.floor(Date.now() / 1000)

  return basics.map((b, idx) => {
    const id = komariNodeId(b.uuid)
    const rec = liveMap[b.uuid]
    const online = onlineSet.has(b.uuid)
    const memTotal = num(b.mem_total)
    const swapTotal = num(b.swap_total)
    const diskTotal = num(b.disk_total)

    let metrics: Metrics | null = null
    let totalRx = 0
    let totalTx = 0
    let lastSeen = 0

    if (rec) {
      const cpu = typeof rec.cpu === "number" ? num(rec.cpu) : num(rec.cpu?.usage)
      const memUsed = typeof rec.ram === "number" ? num(rec.ram) : num(rec.ram?.used)
      const swapUsed = typeof rec.swap === "number" ? num(rec.swap) : num(rec.swap?.used)
      const diskUsed = typeof rec.disk === "number" ? num(rec.disk) : num(rec.disk?.used)
      const l1 = typeof rec.load === "number" ? num(rec.load) : num(rec.load?.load1)
      const l5 = typeof rec.load === "number" ? num(rec.load5) : num(rec.load?.load5)
      const l15 = typeof rec.load === "number" ? num(rec.load15) : num(rec.load?.load15)
      const netRx = rec.network ? num(rec.network.down) : num(rec.net_in)
      const netTx = rec.network ? num(rec.network.up) : num(rec.net_out)
      totalRx = rec.network ? num(rec.network.totalDown) : num(rec.net_total_down ?? rec.net_total_in)
      totalTx = rec.network ? num(rec.network.totalUp) : num(rec.net_total_up ?? rec.net_total_out)
      const tcp = typeof rec.connections === "number" ? num(rec.connections) : num(rec.connections?.tcp)
      const udp = typeof rec.connections === "number" ? num(rec.connections_udp) : num(rec.connections?.udp)

      metrics = {
        uptime: num(rec.uptime),
        cpu,
        load: [l1, l5, l15],
        mem_total: memTotal,
        mem_used: memUsed,
        swap_total: swapTotal,
        swap_used: swapUsed,
        disk_total: diskTotal,
        disk_used: diskUsed,
        net_rx: netRx,
        net_tx: netTx,
        total_rx: totalRx,
        total_tx: totalTx,
        month_rx: totalRx,
        month_tx: totalTx,
        tcp,
        udp,
        procs: num(rec.process),
      }
      if (rec.updated_at) {
        const parsed = Date.parse(rec.updated_at)
        if (!Number.isNaN(parsed)) lastSeen = Math.floor(parsed / 1000)
      }
    }

    if (!lastSeen && b.updated_at) {
      const parsed = Date.parse(b.updated_at)
      if (!Number.isNaN(parsed)) lastSeen = Math.floor(parsed / 1000)
    }

    const rawPrice = typeof b.price === "number" && Number.isFinite(b.price) ? b.price : 0
    const price = rawPrice > 0 ? rawPrice : 0
    const mode = b.traffic_limit_type === "up" || b.traffic_limit_type === "down" || b.traffic_limit_type === "max"
      ? b.traffic_limit_type
      : "both"

    return {
      id,
      name: b.name || b.uuid.slice(0, 8),
      sort: typeof b.weight === "number" ? b.weight : idx,
      public: !b.hidden,
      online,
      country: normalizeRegion(b.region),
      group: b.group || "",
      public_remark: b.public_remark || "",
      last_seen: lastSeen || (online ? nowSec : 0),
      last_seen_ago: online ? 0 : lastSeen ? Math.max(0, nowSec - lastSeen) : null,
      metrics,
      os: b.os || "",
      kernel: b.kernel_version || "",
      arch: b.arch || "",
      virt: b.virtualization || "none",
      cpu_name: b.cpu_name || "",
      cpu_cores: num(b.cpu_cores),
      mem_total: memTotal,
      swap_total: swapTotal,
      disk_total: diskTotal,
      agent_version: b.version || "",
      price,
      currency: normalizeCurrency(b.currency),
      billing_cycle: normalizeBillingCycle(b.billing_cycle),
      expires_at: normalizeExpiry(b.expired_at),
      traffic_base: 1024,
      traffic_limit: num(b.traffic_limit),
      traffic_mode: mode,
      traffic_reset_day: 0,
      total_rx: totalRx,
      total_tx: totalTx,
      month_rx: totalRx,
      month_tx: totalTx,
      month_start: "",
      day_rx: totalRx,
      day_tx: totalTx,
    }
  })
}

/** 拉取 Komari 节点基础列表。 */
export async function fetchKomariNodeBasics(): Promise<KomariNodeBasic[]> {
  const res = await fetch("/api/nodes", { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`获取节点失败（HTTP ${res.status}）`)
  const body = (await res.json()) as { data?: KomariNodeBasic[] }
  return Array.isArray(body?.data) ? body.data : []
}

/** 适配主题 `/nodes/{id}/metrics?...` 历史资源与延迟查询到 Komari `/api/records/*`。 */
export async function fetchKomariHistory(path: string): Promise<unknown> {
  const match = path.match(/^\/nodes\/(\d+)\/metrics(?:\?(.*))?$/)
  if (!match) return {}
  const id = Number(match[1])
  const uuid = komariUuidOf(id)
  if (!uuid) return { metrics: [], ping: [], probes: {}, loss: {} }

  const qs = new URLSearchParams(match[2] ?? "")
  const hours = Math.max(1, Math.round(Number(qs.get("hours")) || 1))
  const series = qs.get("series") ?? "all"
  const needMetrics = series === "all" || series === "metrics"
  const needPing = series === "all" || series === "ping"

  const [loadData, pingData] = await Promise.all([
    needMetrics
      ? fetch(`/api/records/load?uuid=${encodeURIComponent(uuid)}&hours=${hours}`, { signal: AbortSignal.timeout(20_000) })
          .then((r) => (r.ok ? (r.json() as Promise<{ data?: { records?: KomariLoadRecord[] } }>) : null))
          .catch(() => null)
      : Promise.resolve(null),
    needPing
      ? fetch(`/api/records/ping?uuid=${encodeURIComponent(uuid)}&hours=${hours}`, { signal: AbortSignal.timeout(20_000) })
          .then((r) => (r.ok ? (r.json() as Promise<{ data?: { records?: KomariPingRecord[]; tasks?: KomariPingTask[] } }>) : null))
          .catch(() => null)
      : Promise.resolve(null),
  ])

  const out: Record<string, unknown> = {}

  if (needMetrics) {
    const raw = loadData?.data?.records ?? []
    const points = raw
      .map((r) => {
        const ts = r.time ? Math.floor(Date.parse(r.time) / 1000) : 0
        if (!ts || Number.isNaN(ts)) return null
        const cpu = num(r.cpu)
        const netRx = num(r.net_in)
        const netTx = num(r.net_out)
        const tcp = num(r.connections)
        const udp = num(r.connections_udp)
        return {
          ts,
          cpu,
          cpu_min: cpu,
          cpu_max: cpu,
          mem_used: num(r.ram),
          swap_used: num(r.swap),
          disk_used: num(r.disk),
          net_rx: netRx,
          net_tx: netTx,
          net_rx_max: netRx,
          net_tx_max: netTx,
          load1: num(r.load),
          tcp: Math.max(0, tcp - udp),
          udp,
          procs: num(r.process),
        }
      })
      .filter((p): p is NonNullable<typeof p> => p !== null)
      .sort((a, b) => a.ts - b.ts)

    let step = 60
    if (points.length >= 2) {
      const diffs: number[] = []
      for (let i = 1; i < Math.min(points.length, 32); i++) {
        const d = points[i].ts - points[i - 1].ts
        if (d > 0) diffs.push(d)
      }
      if (diffs.length) {
        diffs.sort((a, b) => a - b)
        step = diffs[diffs.length >> 1]
      }
    }
    out.metrics = points
    out.step = step
  }

  if (needPing) {
    const tasks = pingData?.data?.tasks ?? []
    const records = pingData?.data?.records ?? []
    const probes: Record<string, string> = {}
    const loss: Record<string, number> = {}
    for (const t of tasks) {
      if (typeof t.id === "number") {
        probes[String(t.id)] = t.name || `Task ${t.id}`
        if (typeof t.loss === "number" && Number.isFinite(t.loss)) loss[String(t.id)] = t.loss
      }
    }
    const ping = records
      .map((r) => {
        const ts = r.time ? Math.floor(Date.parse(r.time) / 1000) : 0
        if (!ts || Number.isNaN(ts) || typeof r.task_id !== "number") return null
        const val = typeof r.value === "number" && r.value >= 0 ? r.value : null
        return { task_id: r.task_id, ts, latency: val }
      })
      .filter((p): p is NonNullable<typeof p> => p !== null)
      .sort((a, b) => a.ts - b.ts)

    out.probes = probes
    out.loss = loss
    out.ping = ping
  }

  return out
}
