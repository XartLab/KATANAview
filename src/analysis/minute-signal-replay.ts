// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart'
import {
  DEFAULT_HORIZONS,
  DEFAULT_SURGE_MULTIPLE,
  beijingClock,
  builtinSignal,
  horizonKey,
  replaySignal,
  summarizeTriggers,
  type BuiltinSignal,
  type MinuteBar,
  type MinuteSignal,
  type PrevCloseOf,
  type SignalTrigger,
  type VolumeWindow,
} from '@katanaview/market/cn-minute-signals'

// 盘中信号回放（TSP G04，#2760）的取数与整理：按品种取近 N 个交易日的 1 分钟 K，交给市场包的 replaySignal 重放，整理成表格行与汇总。
// 只碰数据源的 getBars，不读时间（「现在」由数据源的 now 给），界面在 adapters/MinuteSignalReplayView.tsx。
// TSP 的回放接口（backend/app/api/signals.py 第 306 行起，ef7a9c9，MIT）只回触发的日期、时刻与代码；这里每次触发多给价、当时的特征与之后的表现。

/** A 股的品种 id（600519.XSHG 这种写法）：回放只认这几个交易所，别的跳过并在界面上写出跳过了几个。 */
export const ASHARE_SYMBOL = /^\d{6}\.(XSHG|XSHE|BJSE)$/

/**
 * 区间最长几个交易日。依据：实测（#2760 PR「数字的依据」）——模拟行情源上 20 个交易日 × 1 只取数加重放约 0.4 秒；
 * 上限按「最多的品种数 × 最长的区间」一次跑完在加载提示的 10 秒线之内（#1234）定。公开数据源的 1 分钟线只有最近约 320 根（约一天半，
 * 服务的 tencent.ts MINUTE_MAX），选得再长也只有这么多，界面照实写实际覆盖了几天。
 */
export const MAX_DAYS = 20
/** 一次最多回放几只（自选列表超出的只回放前这么多只，界面写出另有几只没回放）。依据同 MAX_DAYS。 */
export const MAX_SYMBOLS = 50
/** 同时取几只：本机服务一条连接上的并发请求数，跟 RPS 悬停卡等别的取数共用，取小（待定，没实测）。 */
const PARALLEL = 4
/** 一个交易日最多几根 1 分钟线：连续竞价 237 根加收盘集合竞价 3 根（240），有的源另给开盘竞价一根。 */
const BARS_PER_DAY = 241
/** 交易日折成自然日：周末与长假，十个交易日最多跨约 16 个自然日（国庆、春节），推导，留余量取 1.6 倍加 10 天。 */
const calendarDays = (days: number) => Math.ceil(days * 1.6) + 10
const DAY = 86_400_000

export const REPLAY_DAYS = [1, 3, 5, 10, 20] as const
export const COOLDOWNS = [0, 5, 15, 30] as const
export const SURGE_MULTIPLES = [1.5, 2, 3, 5] as const

/** 回放的参数（存在工具的 params 里）：信号与它的可调项、区间（交易日数）、范围（联动的品种或面板的自选列表）。 */
export type ReplayParams = {
  signal: BuiltinSignal
  window: VolumeWindow
  multiple: number
  cooldown: number
  days: number
  scope: 'symbol' | 'watchlist'
}

export const DEFAULT_REPLAY: ReplayParams = {
  signal: 'avgCrossUp',
  window: 1,
  multiple: DEFAULT_SURGE_MULTIPLE,
  cooldown: 0,
  days: 5,
  scope: 'symbol',
}

const oneOf = <T>(value: unknown, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? (value as T) : fallback

/** 存下来的参数（字符串也认）→ 合法的参数；认不出的项用默认。 */
export function replayParams(raw: Record<string, unknown>, signals: readonly BuiltinSignal[]): ReplayParams {
  const number = (value: unknown) => (typeof value === 'string' && value !== '' ? Number(value) : value)
  return {
    signal: oneOf(raw.signal, signals, DEFAULT_REPLAY.signal),
    window: oneOf(number(raw.window), [1, 3, 5] as const, DEFAULT_REPLAY.window),
    multiple: oneOf(number(raw.multiple), SURGE_MULTIPLES, DEFAULT_REPLAY.multiple),
    cooldown: oneOf(number(raw.cooldown), COOLDOWNS, DEFAULT_REPLAY.cooldown),
    days: oneOf(number(raw.days), REPLAY_DAYS, DEFAULT_REPLAY.days),
    scope: oneOf(raw.scope, ['symbol', 'watchlist'] as const, DEFAULT_REPLAY.scope),
  }
}

export const signalOf = (params: ReplayParams): MinuteSignal =>
  builtinSignal(params.signal, { window: params.window, multiple: params.multiple, cooldownMinutes: params.cooldown })

/** 昨收按前一个交易日最后一根的收盘：分钟 K 里第一天没有前一天，是 null（那天的涨跌幅类特征为空）。除权除息日不是交易所的除权参考价。 */
export function prevCloseFromBars(bars: readonly MinuteBar[]): PrevCloseOf {
  const lastClose = new Map<string, number>()
  const days: string[] = []
  for (const bar of bars) {
    const { day } = beijingClock(bar.time)
    if (days.at(-1) !== day) days.push(day)
    lastClose.set(day, bar.close)
  }
  const before = new Map(days.slice(1).map((day, i) => [day, lastClose.get(days[i]) ?? null]))
  return (day) => before.get(day) ?? null
}

/** 一只票取到的分钟 K：bars 含区间前多取的一天（只为昨收），days 是区间里实际有柱的交易日。 */
export type LoadedBars = { bars: MinuteBar[]; days: string[] }

/** 取近 days 个交易日的 1 分钟 K（多取前一天给昨收）；数据源给得少（公开源只有约 320 根）就是少，不补。 */
export async function loadMinuteBars(
  feed: Datafeed,
  symbol: string,
  days: number,
  now: number,
  signal: AbortSignal,
): Promise<LoadedBars> {
  const raw = await feed.getBars({
    symbol,
    interval: 'M1',
    start: now - calendarDays(days + 1) * DAY,
    end: now,
    limit: (days + 1) * BARS_PER_DAY,
    signal,
  })
  // 只要走完的柱：正在走的那一根（开盘时刻 + 1 分钟还没到 now）不算。
  const bars = raw.filter((bar) => bar.time + 60_000 <= now)
  const all: string[] = []
  for (const bar of bars) {
    const { day } = beijingClock(bar.time)
    if (all.at(-1) !== day) all.push(day)
  }
  const kept = all.slice(-days)
  const first = all.length > kept.length ? all[all.length - kept.length - 1] : null
  const from = first ?? kept[0]
  return { bars: from ? bars.filter((bar) => beijingClock(bar.time).day >= from) : [], days: kept }
}

/** 一次触发在表上的一行（之后的表现按档展开成 m5、m15、m30、close 几列）。 */
export type ReplayRow = {
  id: string
  symbol: string
  name: string
  time: number
  day: string
  price: number
  change: number | null
  vwapGap: number | null
  volRatio: number | null
} & Record<string, number | string | null>

/** 一只票的回放：区间里的触发（区间前多取的那天不算）。 */
export function replayOne(
  symbol: string,
  name: string,
  loaded: LoadedBars,
  signal: MinuteSignal,
  window: VolumeWindow,
) {
  const { triggers } = replaySignal(loaded.bars, signal, { prevClose: prevCloseFromBars(loaded.bars) })
  const days = new Set(loaded.days)
  return triggers.filter((trigger) => days.has(trigger.day)).map((trigger) => rowOf(symbol, name, trigger, window))
}

function rowOf(symbol: string, name: string, trigger: SignalTrigger, window: VolumeWindow): ReplayRow {
  const { features } = trigger
  return {
    id: `${symbol}:${trigger.time}`,
    symbol,
    name,
    time: trigger.time,
    day: trigger.day,
    price: trigger.price,
    change: features.pctPrevClose,
    vwapGap: features.vwap !== null && features.vwap > 0 ? trigger.price / features.vwap - 1 : null,
    volRatio: features[window === 1 ? 'volRatio1' : window === 3 ? 'volRatio3' : 'volRatio5'],
    ...trigger.after,
  }
}

/** 新的在上，同一刻按代码。 */
export const sortRows = (rows: readonly ReplayRow[]): ReplayRow[] =>
  [...rows].sort((a, b) => b.time - a.time || a.symbol.localeCompare(b.symbol))

export const HORIZONS = DEFAULT_HORIZONS
export const HORIZON_KEYS = HORIZONS.map(horizonKey)
export const summarize = (rows: readonly ReplayRow[]) =>
  summarizeTriggers(
    rows.map((row) => ({ after: Object.fromEntries(HORIZON_KEYS.map((key) => [key, row[key] as number | null])) })),
    HORIZONS,
  )

/** 一天里什么时候触发得多：240 个交易分钟按 bin 分钟一格计数（午休不占格，竞价柱算进第一格）。 */
export function timeOfDay(rows: readonly Pick<ReplayRow, 'time'>[], bin: number): number[] {
  const counts = Array.from({ length: Math.ceil(240 / bin) }, () => 0)
  for (const row of rows) {
    const { minute } = beijingClock(row.time)
    const traded = minute < 12 * 60 ? minute - (9 * 60 + 30) : 120 + minute - 13 * 60
    const at = Math.min(counts.length - 1, Math.max(0, Math.floor(traded / bin)))
    counts[at] += 1
  }
  return counts
}

/** 并发跑 tasks，最多 limit 个同时；中止了就不再起新的。 */
export async function inParallel<T>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < items.length && !signal.aborted) await run(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}
export const PARALLEL_FETCHES = PARALLEL

/** 面板选的自选列表（名字与品种）：宿主在列表变了时 set，件用 useSyncExternalStore 读。不进数据模型的 /watchlist：绑了它，列表空着时整块停在「列表里还没有品种」，范围选联动品种时也用不了。 */
export type ListScope = { name: string; symbols: readonly string[] }
export type ListScopeStore = {
  get(): ListScope
  set(value: ListScope): void
  subscribe(listener: () => void): () => void
}

export function createListScope(initial: ListScope): ListScopeStore {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(next) {
      if (next.name === value.name && next.symbols === value.symbols) return
      value = next
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
