// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/market/datafeed'
import { mergeBars } from '@katanaview/market/cn-minichart'
import type { DataSource } from '../../connections/sources/source-types'

// 自选「图」一组的取数（#2978）：只取看得见的格子要的品种（格子进视口才 acquire，离开就 release），同时最多 MAX_IN_FLIGHT 个请求在路上，
// 按「数据源 + 品种 + 周期」缓存，过了 TTL 再取时只取最后一根之后的（增量，照 TSP minuteBatchIncremental 的 since），按时间 upsert 合并。
// 排队是后进先出：快速滚动时最后看到的那几行先取；排着的格子在轮到之前离开视口就从队里丢掉，不发请求（划过去的行不打请求）。
// 全部格子都放手（面板关了、切走了、列关了）PURGE_MS 之后清空缓存、停掉定时器。
// 数据源的 getBars 是图表的同一个接口（照 TradingView 的 Datafeed），这里不另开通道。

export type MiniKind = 'minute' | 'day'

/** 一格的数：bars 是取到的柱（升序）；error 是最近一次取失败的原因（还留着上一次取到的柱就照画）。 */
export type MiniEntry = { bars: readonly Bar[] | null; error: string | null; loading: boolean }

/**
 * 同时在路上的请求数：4。A 股公开行情经本机服务走腾讯，服务对腾讯的请求口串行、两次至少隔 150 毫秒（service ashare/index.ts 的 TENCENT_GAP_MS），
 * 在路上的多了只是在服务里排队、又撤不回来；4 个时新滚进视口的一行最多排在 4 × 150 = 600 毫秒之后。同自选财务列（use-cn-financials.ts）的 4。
 */
const MAX_IN_FLIGHT = 4
/**
 * 过多久再取（毫秒）。分钟线 60 秒：分时一分钟一根，同本机服务分时表的盘中缓存（ashare/intraday.ts 的 LIVE_TTL 60 秒）；
 * 日 K 10 分钟：盘中最后一根跟着实时价在格子里改（WatchlistTable 用行情补最后一根），取它只为换日与补漏，同服务分时表盘后的 IDLE_TTL。
 */
const TTL: Record<MiniKind, number> = { minute: 60_000, day: 600_000 }
/**
 * 一次要多少根。分钟线 320：腾讯分钟线最多给最近 320 根（service ashare/tencent.ts 的 MINUTE_MAX），一天 240 根，多出的是前一天的尾巴，
 * 盘前画上一个交易日时要它找前收。日 K 61：最多显示 60 根，多一根给第一根算涨跌。增量时同样的数，只是从最后一根起。
 */
const LIMIT: Record<MiniKind, number> = { minute: 320, day: 61 }
const INTERVAL: Record<MiniKind, string> = { minute: 'M1', day: 'D' }
/**
 * 缓存最多留多少个品种：500，一个列表最多 250 只（kit/symbol/watchlists.ts），两张列表来回切不用重取；TSP 的分钟缓存也是 500（MINUTE_CACHE_MAX_SYMBOLS）。
 * 超了先丢没人看、最久没取的。
 */
const MAX_ENTRIES = 500
/** 全部格子放手之后多久清空：60 秒，同分钟线的 TTL；放得比 TTL 久的数回来时也要重取，留着没有用。 */
const PURGE_MS = 60_000

type Slot = {
  kind: MiniKind
  source: DataSource
  symbol: string
  entry: MiniEntry
  refs: number
  /** 上一次取到的时刻（毫秒，本机时钟）。 */
  at: number
  touched: number
  queued: boolean
  running: boolean
  timer: ReturnType<typeof setTimeout> | undefined
}

const EMPTY: MiniEntry = { bars: null, error: null, loading: false }

const slots = new Map<string, Slot>()
/** 订阅者按键放，不挂在 Slot 上：清空缓存后格子还挂着，重新取到时照样收到。 */
const listeners = new Map<string, Set<() => void>>()
const queue: string[] = []
let inFlight = 0
/** 清空一次加一：清空之前发出的请求回来时不再记账。 */
let generation = 0
let holders = 0
let touch = 0
let purgeTimer: ReturnType<typeof setTimeout> | undefined
let controller = new AbortController()

const keyOf = (kind: MiniKind, source: DataSource, symbol: string) => `${kind}|${source.id}|${symbol}`
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function publish(key: string, slot: Slot, entry: MiniEntry) {
  slot.entry = entry
  for (const listener of listeners.get(key) ?? []) listener()
}

function enqueue(key: string) {
  const slot = slots.get(key)
  if (!slot || slot.queued || slot.running) return
  slot.queued = true
  queue.push(key)
  pump()
}

function schedule(slot: Slot, key: string) {
  clearTimeout(slot.timer)
  slot.timer = slot.refs > 0 ? setTimeout(() => enqueue(key), TTL[slot.kind]) : undefined
}

function pump() {
  while (inFlight < MAX_IN_FLIGHT && queue.length > 0) {
    const key = queue.pop()!
    const slot = slots.get(key)
    if (!slot) continue
    slot.queued = false
    // 轮到之前已经离开视口：不取（回到视口时再排）。
    if (slot.refs === 0) continue
    run(key, slot)
  }
}

function run(key: string, slot: Slot) {
  const signal = controller.signal
  const round = generation
  const previous = slot.entry.bars
  const last = previous && previous.length > 0 ? previous[previous.length - 1] : null
  slot.running = true
  inFlight += 1
  if (!previous) publish(key, slot, { ...slot.entry, loading: true })
  slot.source
    .feed()
    .getBars({
      symbol: slot.symbol,
      interval: INTERVAL[slot.kind],
      limit: LIMIT[slot.kind],
      ...(last ? { start: last.time } : {}),
      signal,
    })
    .then((bars) => {
      if (signal.aborted || slots.get(key) !== slot) return
      slot.at = Date.now()
      publish(key, slot, {
        bars: last ? mergeBars(previous!, bars, LIMIT[slot.kind]) : bars,
        error: null,
        loading: false,
      })
    })
    .catch((error: unknown) => {
      if (signal.aborted || slots.get(key) !== slot) return
      slot.at = Date.now()
      publish(key, slot, { bars: previous, error: messageOf(error), loading: false })
    })
    .finally(() => {
      if (round !== generation) return
      inFlight -= 1
      slot.running = false
      if (!signal.aborted && slots.get(key) === slot) schedule(slot, key)
      pump()
    })
}

/** 超了上限先丢没人看、最久没取的；keep 是刚建的那一条（还没记引用，不能丢，#2981 评审）。 */
function trim(keep: string) {
  if (slots.size <= MAX_ENTRIES) return
  const idle = [...slots.entries()].filter(([key, slot]) => key !== keep && slot.refs === 0 && !slot.running)
  idle.sort((a, b) => a[1].touched - b[1].touched)
  for (const [key, slot] of idle.slice(0, slots.size - MAX_ENTRIES)) {
    clearTimeout(slot.timer)
    slots.delete(key)
  }
}

function purge() {
  controller.abort()
  controller = new AbortController()
  generation += 1
  for (const slot of slots.values()) clearTimeout(slot.timer)
  slots.clear()
  queue.length = 0
  inFlight = 0
  for (const set of listeners.values()) for (const listener of set) listener()
}

function slotOf(kind: MiniKind, source: DataSource, symbol: string): [string, Slot] {
  const key = keyOf(kind, source, symbol)
  let slot = slots.get(key)
  if (!slot) {
    slot = {
      kind,
      source,
      symbol,
      entry: EMPTY,
      refs: 0,
      at: 0,
      touched: (touch += 1),
      queued: false,
      running: false,
      timer: undefined,
    }
    slots.set(key, slot)
    trim(key)
  }
  return [key, slot]
}

/** 格子进了视口：要这只品种的柱。返回放手函数（离开视口、卸载时调）。缓存里的过了 TTL 才重取（增量）。 */
export function acquireMini(kind: MiniKind, source: DataSource, symbol: string): () => void {
  const [key, slot] = slotOf(kind, source, symbol)
  clearTimeout(purgeTimer)
  holders += 1
  slot.refs += 1
  slot.touched = touch += 1
  const age = Date.now() - slot.at
  if (slot.entry.bars === null || age >= TTL[kind]) enqueue(key)
  else if (slot.refs === 1) slot.timer = setTimeout(() => enqueue(key), TTL[kind] - age)
  let released = false
  return () => {
    if (released) return
    released = true
    slot.refs -= 1
    holders -= 1
    if (slot.refs === 0) clearTimeout(slot.timer)
    if (holders === 0) purgeTimer = setTimeout(purge, PURGE_MS)
  }
}

/** 读一格的数（useSyncExternalStore 用）：没取过是空的。 */
export function readMini(kind: MiniKind, source: DataSource | null, symbol: string): MiniEntry {
  if (!source) return EMPTY
  return slots.get(keyOf(kind, source, symbol))?.entry ?? EMPTY
}

/** 订阅一格的变化。 */
export function watchMini(kind: MiniKind, source: DataSource | null, symbol: string, listener: () => void): () => void {
  if (!source) return () => {}
  const key = keyOf(kind, source, symbol)
  let set = listeners.get(key)
  if (!set) listeners.set(key, (set = new Set()))
  set.add(listener)
  return () => {
    set.delete(listener)
    if (set.size === 0 && listeners.get(key) === set) listeners.delete(key)
  }
}

/** 测试用：在路上与排着的请求数、缓存里的品种数。 */
export const miniStats = () => ({ inFlight, queued: queue.length, entries: slots.size, holders })

/** 测试用：清空（每个用例从头来）。 */
export function resetMini() {
  clearTimeout(purgeTimer)
  purge()
  holders = 0
  touch = 0
}
