// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart'
import type { Instrument } from '@katanaview/market/instruments'
import { limitPrices, rulesFor } from '@katanaview/market/rules'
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
 * 一次回放的工作量上限：品种数 × 交易日数。依据：实测（2026-12-07，本机 2 核、开发服务器加本机服务的模拟行情）——6 只 × 20 个交易日
 * 从选好到出表 3.7 秒，约 31 毫秒一只一天；一次跑完要在加载提示的 10 秒线之内（#1234），10 秒 ÷ 31 毫秒约 320，取 300。
 * 公开数据源的 1 分钟线只有最近约 320 根（约一天半，服务的 tencent.ts MINUTE_MAX），选得再长也只有这么多，界面照实写实际覆盖了几天。
 */
export const MAX_SYMBOL_DAYS = 300
/** 不管区间多短，一次最多几只：表与图都是给人看的，再多该用全市场的工具（同 RPS 一屏的量级，待定，测量票 #1969）。 */
export const MAX_SYMBOLS = 50
/** 这个区间下一次最多回放几只（近 20 个交易日是 15 只，近 5 个交易日是 50 只）。 */
export const maxSymbols = (days: number) => Math.max(1, Math.min(MAX_SYMBOLS, Math.floor(MAX_SYMBOL_DAYS / days)))
/**
 * 同时取几只：这几路请求跟同一条本机服务连接上的别的取数（图表、RPS 悬停卡）共用，公开上游还会限流，所以取小。
 * 待定（测量票 #2766）：起步值，没有实测；按总耗时、对同连接图表取数的拖累、上游限流三样定。
 */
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
/**
 * 一只票取到的分钟 K：bars 含区间前多取的一天（只为昨收），days 是区间里实际回放的交易日；
 * partial 是落在区间里、但数据源只给了后半段（缺日初）的那一天，只拿来预热、不回放（见 loadMinuteBars）。
 */
export type LoadedBars = { bars: MinuteBar[]; days: string[]; partial?: string }

/**
 * 数据窗口最早那天从哪一分钟起才算有日初：09:31（开盘时刻）。连续竞价第一根是 09:30 开盘，留一分钟给只从 09:31 给起的源；
 * 竞价柱（09:25 之类）更早，照样算有日初。推导自交易时段（rules-cn.ts 的 SH_SZ_RULES）。
 */
const DAY_START_SLACK = 9 * 60 + 31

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
  let firstMinute = 0
  for (const bar of bars) {
    const { day, minute } = beijingClock(bar.time)
    if (all.length === 0) firstMinute = minute
    if (all.at(-1) !== day) all.push(day)
  }
  // 数据源按根数截（腾讯公开分钟线最多 320 根，#2764 Codex 意见）：最早那天常常只剩下午一段。拿它当一天来算，
  // 第一根会被当成开盘，均价、日高日低、开盘 30 分钟都从那里重新累计，出完整行情里没有的信号。它只拿来预热（给后一天昨收），不回放。
  const truncated = all.length > 0 && firstMinute > DAY_START_SLACK ? all[0] : null
  const usable = truncated ? all.slice(1) : all
  const kept = usable.slice(-days)
  const first = all.length > kept.length ? all[all.length - kept.length - 1] : null
  const from = first ?? kept[0]
  return {
    bars: from ? bars.filter((bar) => beijingClock(bar.time).day >= from) : [],
    days: kept,
    // 只有它本该落在区间里（区间要的天数比完整的天多）才报：界面写「哪天因为缺上午数据没算」。
    ...(truncated && usable.length < days ? { partial: truncated } : {}),
  }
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
  /** 触发那根收在涨停价（up）或跌停价（down）上；不在、或不知道涨跌停价（没有品种规则、没有昨收）是空串。 */
  limit: 'up' | 'down' | ''
} & Record<string, number | string | null>

/**
 * 一只票的回放：区间里的触发（区间前多取的那天不算）。给了品种（数据源的品种目录）就按交易所规则算那天的涨跌停价，
 * 标出收在涨跌停价上的触发：封板时价不动、均价慢慢靠过来，穿越类信号在板上来回触发，不标的话看着像真突破（A 股特有，TSP 没有区分）。
 */
export function replayOne(
  symbol: string,
  name: string,
  loaded: LoadedBars,
  signal: MinuteSignal,
  window: VolumeWindow,
  instrument?: Instrument,
) {
  const prevClose = prevCloseFromBars(loaded.bars)
  const { triggers } = replaySignal(loaded.bars, signal, { prevClose })
  const days = new Set(loaded.days)
  const open = openDays(loaded.bars)
  return triggers
    .filter((trigger) => days.has(trigger.day))
    .map((trigger) => {
      const row = rowOf(symbol, name, trigger, window, limitAt(instrument, trigger, prevClose(trigger.day) ?? null))
      // 还没收盘的那天（今天盘中、或盘中停牌没有收盘那根）：「到收盘」不是到收盘，空着，不拿到现在的涨跌冒充。
      return open.has(trigger.day) ? { ...row, close: null } : row
    })
}

/** 收盘集合竞价的最后一根（14:59 开盘）之前就没了柱的交易日。 */
const LAST_BAR_MINUTE = 14 * 60 + 59
function openDays(bars: readonly MinuteBar[]): Set<string> {
  const last = new Map<string, number>()
  for (const bar of bars) {
    const { day, minute } = beijingClock(bar.time)
    last.set(day, minute)
  }
  return new Set([...last].filter(([, minute]) => minute < LAST_BAR_MINUTE).map(([day]) => day))
}

/** 触发那根收在涨停价还是跌停价上。昨收按前一日最后一根（除权除息日不是交易所的参考价，那天可能认不出）。 */
function limitAt(
  instrument: Instrument | undefined,
  trigger: SignalTrigger,
  prevClose: number | null,
): ReplayRow['limit'] {
  if (!instrument || prevClose === null) return ''
  const rules = rulesFor(instrument, trigger.time)
  const limits = rules ? limitPrices(rules, prevClose, rules.tickSize ?? instrument.tickSize) : null
  if (!limits) return ''
  return trigger.price >= limits.up ? 'up' : trigger.price <= limits.down ? 'down' : ''
}

function rowOf(
  symbol: string,
  name: string,
  trigger: SignalTrigger,
  window: VolumeWindow,
  limit: ReplayRow['limit'],
): ReplayRow {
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
    limit,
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
