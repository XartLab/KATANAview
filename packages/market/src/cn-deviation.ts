// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from './instruments'
import { boardOf, flagsOf, isTradingDay, limitPrices, rulesFor, type DeviationRule } from './rules'

// A 股偏离异动（#2659，TSP 对齐表 A04）：按交易所异常波动的偏离值口径，算每只股票 3 / 10 / 30 日的累计偏离值、到阈值的接近度，
// 以及「明天涨跌多少会触发」。纯函数，不碰网络与文件；本机服务拿全市场日线存档调它，模拟源拿合成的日线调它，两边是同一套算法。
// 口径照 tick-stock-panel（MIT）backend/app/services/abnormal_moves.py（2026-12-05 读，只照口径，代码自己写），不同处：
// - 累计：TSP 用 N 日区间涨幅之差（close / close[N] − 1 减指数同期），这里照交易所「单日偏离值累计」的写法，最近 N 个有行情的交易日单日偏离直接相加
//   （单日偏离 = 个股涨跌幅 − 基准涨跌幅，个股涨跌幅用交易所口径的昨收，除权那天不算大跌）。深市是否复利折算待核对。
// - 停牌：停牌日不计入窗口（往前数够 N 个有行情的日子）；今天没有行情的票不判今天，若停牌前已在观察以上，照停牌前的数列出、写明停牌。
// - 新股：上市头几个交易日不设涨跌幅（规则表的 noLimitListingDays），这几天不计入；够不上 N 天的窗口没有数，写明「新股」。
// - 阈值、基准都从品种的交易规则取（rules-cn.ts，决策记录 0019），这里不写死；规则写了 null（如主板 ST 2026-07-06 前的特别规定）的不判，写明原因。
// - 每个窗口触发后是否清零重算，TSP 不清零，这里也不清零（交易所做法待核对）。「10 日内 4 次同向异常波动」要逐日计数，这一版没做。

/** 接近度分档：≥1 已触发、≥0.7 边缘、≥0.5 观察。依据：tick-stock-panel abnormal_moves.py:16、117-122（2026-12-05 读）。 */
export const DEVIATION_EDGE = 0.7
export const DEVIATION_WATCH = 0.5

export type DeviationStatus = 'triggered' | 'edge' | 'watch' | 'calm' | 'na'
/** 一个窗口算不出来的原因（只写最先碰到的那个）。 */
export type DeviationReason = 'suspended' | 'newListing' | 'stLegacy' | 'noBenchmark' | 'archiveGap' | 'short'
/** 明天能不能触发：certain 跌停（涨停）也触发、possible 涨跌停以内可以、impossible 超过涨跌停（都按取整后的涨跌停价算）。 */
export type DeviationReach = 'certain' | 'possible' | 'impossible'

/** 一只票的日线：与 calendar 对齐，没有行情是 NaN；amount 为 0 也当没成交（停牌）。 */
export type DeviationSeries = {
  ref: string
  name: string
  close: ArrayLike<number>
  prev: ArrayLike<number>
  amount?: ArrayLike<number>
}

export type DeviationInput = {
  /** 交易日（从早到晚）。 */
  calendar: readonly string[]
  /** 这一天存没存档（没存的日子全市场都没数）。 */
  stored: readonly boolean[]
  /** 算到哪一天（calendar 的下标）。 */
  end: number
  series: readonly DeviationSeries[]
  /** 基准指数品种 id → 日期 → 当日涨跌幅（%）。 */
  benchmarks: ReadonlyMap<string, ReadonlyMap<string, number>>
}

/** 输出的三个窗口。规则里没有的窗口那几列是 null。 */
export const DEVIATION_WINDOWS = [3, 10, 30] as const

export type DeviationRow = {
  symbol: string
  name: string
  board: string | null
  st: boolean
  /** 这只票算到的那天的收盘与涨跌幅（%）；停牌的是停牌前最后一天。 */
  last: number | null
  changePercent: number | null
  /** 算到的那天（停牌的是停牌前最后一天）。 */
  date: string
  /** 那天用的基准指数。 */
  benchmark: string | null
  dev3: number | null
  dev10: number | null
  dev30: number | null
  /** 各窗口的接近度：|偏离| ÷ 该方向阈值，带方向（向下为负）。 */
  close3: number | null
  close10: number | null
  close30: number | null
  /** 三个窗口里最接近的那个：接近度（带方向）、窗口天数、阈值（%，带方向）。 */
  closeness: number | null
  window: number | null
  threshold: number | null
  status: DeviationStatus
  reason: DeviationReason | null
  /** 明天至少涨多少（%）会触发向上的某个窗口、哪个窗口；跌同理（负数）。按明天基准不动估。 */
  nextUp: number | null
  nextUpDays: number | null
  nextUpReach: DeviationReach | null
  nextDown: number | null
  nextDownDays: number | null
  nextDownReach: DeviationReach | null
  /** 明天的涨跌幅限制（%）；不设涨跌幅是 null。 */
  limitPercent: number | null
}

const DAY = 86_400_000
const valid = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0
const round = (value: number | null, digits: number) =>
  value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits
/** 交易所当地这一天收盘那一刻（北京时间 15:00）。 */
const closeAt = (date: string) => Date.parse(`${date}T07:00:00Z`)

function nextTradingDay(date: string): string {
  let at = Date.parse(`${date}T00:00:00Z`)
  do at += DAY
  while (!isTradingDay(new Date(at).toISOString().slice(0, 10), 'cn'))
  return new Date(at).toISOString().slice(0, 10)
}

/** 「代码.场所」与简称 → 认板块与 ST 用的品种（规则只看场所、板块、标记）。认不出板块的是 null。 */
export function deviationInstrument(ref: string, name: string): Instrument | null {
  const [code = '', venue = ''] = ref.split('.')
  const board = boardOf(venue, code)
  if (!board) return null
  const flags = flagsOf(name)
  return {
    ref,
    code,
    symbol: code,
    venue,
    category: 'stocks',
    product: 'spot',
    base: code,
    quote: 'CNY',
    precision: 2,
    tickSize: 0.01,
    name,
    board,
    ...(flags.length > 0 ? { flags } : {}),
  }
}

export function statusOf(closeness: number | null): DeviationStatus {
  if (closeness === null) return 'na'
  const size = Math.abs(closeness)
  return size >= 1 ? 'triggered' : size >= DEVIATION_EDGE ? 'edge' : size >= DEVIATION_WATCH ? 'watch' : 'calm'
}

/**
 * 明天收盘涨跌 need（%）能不能触发：range 是明天实际能到的涨跌幅（%，由取整后的涨跌停价算，低价股跟名义的 ±10% 差一截），null 是不设涨跌幅。
 * 向上（收盘涨跌 ≥ need 触发）：need ≤ 跌停那一档是跌停也触发，need > 涨停那一档是够不着；向下反过来。
 */
export function reachOf(need: number, range: { up: number; down: number } | null, side: 'up' | 'down'): DeviationReach {
  if (range === null) return 'possible'
  // 一点点容差：阈值是整数百分比，偏离是浮点相加。
  const eps = 1e-6
  if (side === 'up') return need <= range.down + eps ? 'certain' : need > range.up + eps ? 'impossible' : 'possible'
  return need >= range.up - eps ? 'certain' : need < range.down - eps ? 'impossible' : 'possible'
}

/** 明天能到的涨跌幅（%）：前收盘是今天的收盘，涨跌停价按规则表的 limitPrices 取整到最小价位。 */
function rangeOf(limit: number | null, close: number, tickSize: number): { up: number; down: number } | null {
  if (limit === null) return null
  const prices = limitPrices({ priceLimitPercent: limit }, close, tickSize)
  return prices ? { up: (prices.up / close - 1) * 100, down: (prices.down / close - 1) * 100 } : null
}

type Walk = { devs: number[]; stop: DeviationReason | null; benchmark: string | null }

/** 从 at 往回收单日偏离（%），最多 max 个，停在第一个算不下去的地方。 */
function walk(
  input: DeviationInput,
  series: DeviationSeries,
  at: number,
  rule: DeviationRule,
  unlimitedUntil: number,
  max: number,
): Walk {
  const devs: number[] = []
  let benchmark: string | null = null
  for (let i = at; i >= 0 && devs.length < max; i--) {
    if (!input.stored[i]) return { devs, stop: 'archiveGap', benchmark }
    const close = series.close[i]
    const prev = series.prev[i]
    const amount = series.amount?.[i]
    // 停牌（没有行情或没成交）的日子不计入，往前接着数。
    if (!valid(close) || !valid(prev) || amount === 0) continue
    if (i < unlimitedUntil) return { devs, stop: 'newListing', benchmark }
    const date = input.calendar[i]!
    let change: number | undefined
    for (const ref of rule.benchmarks) {
      change = input.benchmarks.get(ref)?.get(date)
      if (change !== undefined && Number.isFinite(change)) {
        if (i === at) benchmark = ref
        break
      }
      change = undefined
    }
    if (change === undefined) return { devs, stop: 'noBenchmark', benchmark }
    devs.push((close / prev - 1) * 100 - change)
  }
  return { devs, stop: devs.length < max ? 'short' : null, benchmark }
}

const sum = (values: readonly number[], count: number) => {
  let total = 0
  for (let i = 0; i < count; i++) total += values[i]!
  return total
}

type Judged = Pick<
  DeviationRow,
  | 'benchmark'
  | 'dev3'
  | 'dev10'
  | 'dev30'
  | 'close3'
  | 'close10'
  | 'close30'
  | 'closeness'
  | 'window'
  | 'threshold'
  | 'reason'
  | 'nextUp'
  | 'nextUpDays'
  | 'nextDown'
  | 'nextDownDays'
>

/** 一只票到 at 这天的各窗口偏离、接近度与明天触发所需涨跌幅。 */
function judge(
  input: DeviationInput,
  series: DeviationSeries,
  at: number,
  rule: DeviationRule,
  unlimitedUntil: number,
): Judged {
  const longest = Math.max(...rule.windows.map((window) => window.days))
  const { devs, stop, benchmark } = walk(input, series, at, rule, unlimitedUntil, longest)
  const out: Judged = {
    benchmark,
    dev3: null,
    dev10: null,
    dev30: null,
    close3: null,
    close10: null,
    close30: null,
    closeness: null,
    window: null,
    threshold: null,
    reason: null,
    nextUp: null,
    nextUpDays: null,
    nextDown: null,
    nextDownDays: null,
  }
  for (const window of rule.windows) {
    const key = DEVIATION_WINDOWS.find((days) => days === window.days)
    if (devs.length >= window.days) {
      const value = sum(devs, window.days)
      const closeness = value >= 0 ? value / window.up : -(-value / window.down)
      if (key) {
        out[`dev${key}`] = round(value, 2)
        out[`close${key}`] = round(closeness, 4)
      }
      if (out.closeness === null || Math.abs(closeness) > Math.abs(out.closeness)) {
        out.closeness = round(closeness, 4)
        out.window = window.days
        out.threshold = value >= 0 ? window.up : -window.down
      }
    } else out.reason ??= stop
    // 明天的窗口 = 明天一天 + 往前 days − 1 天：明天要的单日偏离 = 阈值 − 前 days − 1 天之和，基准不动时就是要的涨跌幅。
    if (devs.length >= window.days - 1) {
      const partial = sum(devs, window.days - 1)
      const up = window.up - partial
      const down = -window.down - partial
      if (out.nextUp === null || up < out.nextUp) {
        out.nextUp = round(up, 2)
        out.nextUpDays = window.days
      }
      if (out.nextDown === null || down > out.nextDown) {
        out.nextDown = round(down, 2)
        out.nextDownDays = window.days
      }
    }
  }
  return out
}

const ORDER: Readonly<Record<DeviationStatus, number>> = { triggered: 0, edge: 1, watch: 2, na: 3, calm: 4 }

/**
 * 全市场的偏离异动表：已触发、边缘、观察的票，加上判不了的票（新股、旧 ST 规则、停牌前已在观察以上的）各一行，写原因；
 * 平静的（接近度不到观察）不列。按档位、再按接近度的大小排。
 * computed 是这一天算出了至少一个窗口的票数（全是 0 说明存档或基准不够，调用方写「没准备好」）。
 */
export function deviationRows(input: DeviationInput): { rows: DeviationRow[]; computed: number } {
  const { calendar, stored, end } = input
  const date = calendar[end]!
  const firstStored = stored.indexOf(true)
  const tomorrow = nextTradingDay(date)
  const rows: DeviationRow[] = []
  let computed = 0
  for (const series of input.series) {
    const instrument = deviationInstrument(series.ref, series.name)
    if (!instrument) continue
    const rules = rulesFor(instrument, closeAt(date))
    if (!rules || rules.deviation === undefined) continue
    const st = (instrument.flags?.length ?? 0) > 0
    const base = { symbol: series.ref, name: series.name, board: instrument.board ?? null, st }
    let first = -1
    for (let i = 0; i < calendar.length; i++)
      if (valid(series.close[i])) {
        first = i
        break
      }
    // 存档头一天之后才出现的票当新上市（同 day-bars-calc 的 limitStates）：头 noLimitListingDays 个交易日不设涨跌幅。
    const unlimitedUntil = first > firstStored ? first + (rules.noLimitListingDays ?? 0) : -1
    const blank: Judged = {
      benchmark: null,
      dev3: null,
      dev10: null,
      dev30: null,
      close3: null,
      close10: null,
      close30: null,
      closeness: null,
      window: null,
      threshold: null,
      reason: null,
      nextUp: null,
      nextUpDays: null,
      nextDown: null,
      nextDownDays: null,
    }
    // 明天的涨跌幅：按明天的规则；明天还在新股不设涨跌幅的那几天里，明天没有涨跌幅、也不计入窗口，没有「明天触发」。
    // 判不了的行也写（板块列的涨跌幅档位读它）。
    const unlimitedTomorrow = end + 1 < unlimitedUntil
    const limit = unlimitedTomorrow ? null : (rulesFor(instrument, closeAt(tomorrow))?.priceLimitPercent ?? null)
    const quiet = { nextUpReach: null, nextDownReach: null, limitPercent: limit }
    if (rules.deviation === null) {
      rows.push({
        ...base,
        ...blank,
        ...quiet,
        last: valid(series.close[end]) ? series.close[end]! : null,
        changePercent: changeAt(series, end),
        date,
        status: 'na',
        reason: 'stLegacy',
      })
      continue
    }
    const rule = rules.deviation
    // 今天没有行情：停牌。找停牌前最后一个有行情的日子，那时已在观察以上才列出来（交易所常在严重异动后停牌核查）。
    let at = end
    const traded = (i: number) => valid(series.close[i]) && valid(series.prev[i]) && series.amount?.[i] !== 0
    if (!traded(end)) {
      at = -1
      for (let i = end - 1; i >= 0 && stored[i]; i--)
        if (traded(i)) {
          at = i
          break
        }
      if (at < 0) continue
      const judged = judge(input, series, at, rule, unlimitedUntil)
      if (statusOf(judged.closeness) === 'calm' || judged.closeness === null) continue
      rows.push({
        ...base,
        ...judged,
        ...quiet,
        nextUp: null,
        nextUpDays: null,
        nextDown: null,
        nextDownDays: null,
        last: series.close[at]!,
        changePercent: changeAt(series, at),
        date: calendar[at]!,
        status: 'na',
        reason: 'suspended',
      })
      continue
    }
    const judged = judge(input, series, end, rule, unlimitedUntil)
    if (judged.closeness !== null) computed++
    const status = statusOf(judged.closeness)
    if (status === 'calm') continue
    const next = unlimitedTomorrow ? { nextUp: null, nextUpDays: null, nextDown: null, nextDownDays: null } : {}
    const row: DeviationRow = {
      ...base,
      ...judged,
      ...next,
      last: series.close[end]!,
      changePercent: changeAt(series, end),
      date,
      status,
      limitPercent: limit,
      nextUpReach: null,
      nextDownReach: null,
    }
    const range = rangeOf(limit, series.close[end]!, instrument.tickSize)
    if (row.nextUp !== null) row.nextUpReach = reachOf(row.nextUp, range, 'up')
    if (row.nextDown !== null) row.nextDownReach = reachOf(row.nextDown, range, 'down')
    rows.push(row)
  }
  rows.sort(
    (a, b) =>
      ORDER[a.status] - ORDER[b.status] ||
      Math.abs(b.closeness ?? 0) - Math.abs(a.closeness ?? 0) ||
      a.symbol.localeCompare(b.symbol),
  )
  return { rows, computed }
}

function changeAt(series: DeviationSeries, at: number): number | null {
  const close = series.close[at]
  const prev = series.prev[at]
  return valid(close) && valid(prev) ? round((close / prev - 1) * 100, 2) : null
}
