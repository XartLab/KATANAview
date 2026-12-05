// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from './instruments'
import { boardOf, flagsOf, limitPrices, rulesFor, type Board } from './rules'

// 近一年牛股（#2724，复盘吧 Z63 / Z102）：由全市场日线存档算「每只票涨幅最大的 N 日窗口」与它的路径、见顶、回撤、上涨原因。纯函数，
// 本机服务（packages/service 的 ashare）与模拟源跑同一份；口径写在 wire/cn/history.ts 的 CN_BULL_HISTORY 与 #2724 正文。
// - 存档一行是 [代码.交易所, 简称, 开, 高, 低, 收, 昨收, …]（day-bars.ts 的 DayRow）；昨收是交易所口径（除权除息后的参考价），涨幅逐日用 收 ÷ 昨收 连乘。
// - 涨停用规则表（rules.ts 的 rulesFor 与 limitPrices：板块、那一天的简称认 ST、上市初期不设涨跌幅、四舍五入到分），不另写一套；
//   收盘 ≥ 涨停价 − 半分钱算涨停（存档里是浮点，同 day-bars-calc.ts 的 limitStates）。交叉核对：tick-stock-panel 的 backend/app/price_limits.py
//   （MIT，提交 51f0929，2026-12-06 读）的板块涨跌幅与上市初期窗口跟规则表一致；它认 ST 用「简称里含 ST」，我们照规则表用「以 ST / *ST 开头」。
// - 上市日：调用方给（品种主表的上市日期）就用；没给的取这只票在存档里第一次有行情的那天，前提是晚于存档的第一天（存档第一天就在的当老股）。
//   长期停牌后复牌的票也会被这样认成新股，复牌头几天的窗口就不算了：偏保守（少算，不多算）。

/** 存档的一行：前 7 项是 [代码.交易所, 简称, 开, 高, 低, 收, 昨收]，后面的（量、额）不用。 */
export type CnBullBar = readonly [string, string, number, number, number, number, number, ...number[]]
export type CnBullDay = { date: string; rows: readonly CnBullBar[] }

type Stock = {
  ref: string
  code: string
  venue: 'XSHG' | 'XSHE' | 'BJSE'
  board: Board
  close: Float64Array
  prev: Float64Array
  /** 每天的简称（那天没行情是 undefined）。 */
  names: (string | undefined)[]
}

/** 摆好的存档：交易日历（含没存到的日子）、哪些天存了、每只股票按日历的数组。一份存档摆一次，换窗口、换回放日都用它。 */
export type CnBullArchive = { calendar: readonly string[]; stored: readonly boolean[]; stocks: readonly Stock[] }

const VENUES = new Set(['XSHG', 'XSHE', 'BJSE'])
const valid = (value: number) => Number.isFinite(value) && value > 0
/** 那天北京时间 15:00：规则表按交易所当地日期分层（如主板 ST 2026-07-06 起改 10%）。 */
const closeTime = (date: string) => Date.parse(`${date}T07:00:00Z`)
/** 半分钱：涨停价是四舍五入到分的，存档里的收盘是浮点。 */
const HALF_TICK = 0.005
/** 并列：涨幅（%）取到小数点后 4 位相等就算并列。依据：推导——界面写 1 位小数，连乘的浮点误差在 1e-12 量级，4 位既分得开真的不同、又不被浮点误差拆开。 */
const TIE_DIGITS = 1e4

/** calendar 是该有的交易日（从早到晚），days 是存下的那些天。认不出板块的（基金、指数）不收。 */
export function cnBullArchive(calendar: readonly string[], days: readonly CnBullDay[]): CnBullArchive {
  const index = new Map(calendar.map((date, at) => [date, at]))
  const stored = calendar.map(() => false)
  const byRef = new Map<string, Stock>()
  const size = calendar.length
  for (const day of days) {
    const at = index.get(day.date)
    if (at === undefined) continue
    stored[at] = true
    for (const [ref, name, , , , close, prev] of day.rows) {
      let stock = byRef.get(ref)
      if (!stock) {
        const [code = '', venue = ''] = ref.split('.')
        const board = VENUES.has(venue) ? boardOf(venue, code) : null
        if (!board) continue
        stock = {
          ref,
          code,
          venue: venue as Stock['venue'],
          board,
          close: new Float64Array(size).fill(Number.NaN),
          prev: new Float64Array(size).fill(Number.NaN),
          names: Array.from({ length: size }, () => undefined),
        }
        byRef.set(ref, stock)
      }
      stock.close[at] = close
      stock.prev[at] = prev
      stock.names[at] = name
    }
  }
  return { calendar: [...calendar], stored, stocks: [...byRef.values()].sort((a, b) => (a.ref < b.ref ? -1 : 1)) }
}

export type CnBullOptions = {
  /** 回放日（PIT）：只用 ≤ 这天的日线。 */
  end: string
  window: number
  includeBse?: boolean
  /** 前几只；不给是全部。 */
  limit?: number
  /** 品种主表的上市日期（代码.交易所 → YYYY-MM-DD）；没给的从存档认（见文件头）。 */
  listedOn?: Readonly<Record<string, string>>
}

export type CnBullRow = {
  rank: number
  symbol: string
  name: string
  board: Board
  changePercent: number
  startDate: string
  endDate: string
  launchPrice: number
  limitUpDays: number
  maxStreak: number
  /** 逐日累计涨幅（%，两位小数），N 个。 */
  path: number[]
  /** 逐日一个字：1 涨停、0 不是。 */
  limitDays: string
  /** 窗口里的涨停日（找涨停原因用）。 */
  limitDates: string[]
  peakDate: string | null
  peakPercent: number | null
  drawdownPercent: number | null
  lastClose: number
  lastDate: string
  gapDate: string | null
}

export type CnBullRanked = {
  /** 回放日之前（含）存档的第一天与天数；一天都没有是 null 与 0。 */
  archiveFrom: string | null
  archiveDays: number
  /** 实际的终点（≤ end 的最后一个存了档的交易日）；没有是 null。 */
  endDate: string | null
  rows: CnBullRow[]
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits
const tieKey = (percent: number) => Math.floor(percent * TIE_DIGITS + 0.5)

function instrumentOf(stock: Stock, name: string, listedOn: string | undefined): Instrument {
  const flags = flagsOf(name)
  return {
    ref: stock.ref,
    code: stock.code,
    symbol: stock.code,
    venue: stock.venue,
    category: 'stocks',
    product: 'spot',
    base: stock.code,
    quote: 'CNY',
    precision: 2,
    tickSize: 0.01,
    name,
    board: stock.board,
    ...(flags.length > 0 ? { flags } : {}),
    ...(listedOn ? { listedOn } : {}),
  }
}

/** 这只票上市初期不设涨跌幅的那几天（日历下标）：从上市日往后问规则表，直到它给出涨跌幅为止。 */
function noLimitDays(archive: CnBullArchive, stock: Stock, listedOn: string | undefined, head: number): Set<number> {
  const out = new Set<number>()
  let listed = listedOn
  if (!listed) {
    const first = stock.close.findIndex((value) => valid(value))
    if (first < 0 || first <= head) return out
    listed = archive.calendar[first]
  }
  const from = archive.calendar.findIndex((date) => date >= listed)
  if (from < 0) return out
  // 规则表最多 5 天不设（沪深），多问几天作余量；第一天给出涨跌幅就停。
  for (let at = from; at < archive.calendar.length && at < from + 30; at++) {
    const rules = rulesFor(instrumentOf(stock, stock.names[at] ?? '', listed), closeTime(archive.calendar[at]))
    if (rules?.priceLimitPercent !== null) break
    out.add(at)
  }
  return out
}

/** 这一天收在涨停价上没有（那天的简称认 ST）；没有涨跌幅、没有数是 false。 */
function isLimitUp(stock: Stock, at: number, date: string, listedOn: string | undefined): boolean {
  const close = stock.close[at]
  const prev = stock.prev[at]
  if (!valid(close) || !valid(prev)) return false
  const rules = rulesFor(instrumentOf(stock, stock.names[at] ?? '', listedOn), closeTime(date))
  const limits = rules ? limitPrices(rules, prev, 0.01) : null
  return limits !== null && close >= limits.up - HALF_TICK
}

/** 每只票涨幅最大的 N 日窗口，按涨幅从高到低（并列：起点早的在前，再按代码）。 */
export function cnBullRank(archive: CnBullArchive, options: CnBullOptions): CnBullRanked {
  const { calendar, stored } = archive
  const N = Math.max(1, Math.floor(options.window))
  let end = -1
  for (let at = calendar.length - 1; at >= 0; at--)
    if (stored[at] && calendar[at] <= options.end) {
      end = at
      break
    }
  const head = stored.indexOf(true)
  if (end < 0 || head < 0 || head > end) return { archiveFrom: null, archiveDays: 0, endDate: null, rows: [] }
  const archiveDays = stored.slice(0, end + 1).filter(Boolean).length

  type Pick = { stock: Stock; start: number; percent: number; key: number; listedOn: string | undefined }
  const picks: Pick[] = []
  for (const stock of archive.stocks) {
    if (stock.board === 'bse' && !options.includeBse) continue
    const listedOn = options.listedOn?.[stock.ref]
    const blocked = noLimitDays(archive, stock, listedOn, head)
    // 每天能不能进窗口：有行情（没存档的日子 cnBullArchive 不填，是 NaN）、那天不是 ST、不在上市初期。bad[t] 是到 t（不含）为止不能进的天数，窗口 [s, e] 能算 ⇔ bad[e + 1] − bad[s] = 0。
    const bad = new Int32Array(end + 2)
    for (let at = 0; at <= end; at++) {
      const name = stock.names[at]
      const ok =
        valid(stock.close[at]) &&
        valid(stock.prev[at]) &&
        name !== undefined &&
        flagsOf(name).length === 0 &&
        !blocked.has(at)
      bad[at + 1] = bad[at] + (ok ? 0 : 1)
    }
    let best: Pick | null = null
    for (let start = 0; start + N - 1 <= end; start++) {
      if (bad[start + N] - bad[start] !== 0) continue
      let product = 1
      for (let at = start; at < start + N; at++) product *= stock.close[at] / stock.prev[at]
      const percent = (product - 1) * 100
      const key = tieKey(percent)
      // 同一只票几个窗口一样大：取起点早的（从早往晚扫，只有更大才换）。
      if (!best || key > best.key) best = { stock, start, percent, key, listedOn }
    }
    if (best) picks.push(best)
  }
  picks.sort((a, b) => b.key - a.key || a.start - b.start || (a.stock.ref < b.stock.ref ? -1 : 1))
  const chosen = options.limit === undefined ? picks : picks.slice(0, options.limit)

  const rows = chosen.map(({ stock, start, percent, listedOn }, index): CnBullRow => {
    const stop = start + N - 1
    const path: number[] = []
    let limitDays = ''
    const limitDates: string[] = []
    let cum = 1
    let run = 0
    let maxStreak = 0
    for (let at = start; at <= stop; at++) {
      cum *= stock.close[at] / stock.prev[at]
      path.push(round((cum - 1) * 100, 2))
      const up = isLimitUp(stock, at, calendar[at], listedOn)
      limitDays += up ? '1' : '0'
      if (up) limitDates.push(calendar[at])
      run = up ? run + 1 : 0
      maxStreak = Math.max(maxStreak, run)
    }
    // 见顶与回撤：从窗口第一天一路连乘到终点；这只票停牌的日子（存了档、它没行情）跳过，整天没存档的日子接不上。
    let level = 1
    let peak = -Infinity
    let peakAt = -1
    let last = start
    let gap: number | null = null
    for (let at = start; at <= end; at++) {
      if (!stored[at]) {
        gap = at
        break
      }
      if (!valid(stock.close[at]) || !valid(stock.prev[at])) continue
      level *= stock.close[at] / stock.prev[at]
      if (level > peak) {
        peak = level
        peakAt = at
      }
      last = at
    }
    let name = stock.names[last] ?? stock.ref
    for (let at = end; at >= last; at--)
      if (stock.names[at] !== undefined) {
        name = stock.names[at]!
        break
      }
    return {
      rank: index + 1,
      symbol: stock.ref,
      name,
      board: stock.board,
      changePercent: round(percent, 2),
      startDate: calendar[start],
      endDate: calendar[stop],
      launchPrice: stock.prev[start],
      limitUpDays: limitDates.length,
      maxStreak,
      path,
      limitDays,
      limitDates,
      peakDate: gap === null ? calendar[peakAt] : null,
      peakPercent: gap === null ? round((peak - 1) * 100, 2) : null,
      drawdownPercent: gap === null ? round((level / peak - 1) * 100, 2) : null,
      lastClose: stock.close[last],
      lastDate: calendar[last],
      gapDate: gap === null ? null : calendar[gap],
    }
  })
  return { archiveFrom: calendar[head], archiveDays, endDate: calendar[end], rows }
}

/** 涨停原因存档：from 是存档的第一天（一天都没有是 null），days 是 日期 → 代码.交易所 → 原因（上游原样，「+」连起来的几条）。 */
export type CnBullReasons = {
  from: string | null
  days: Readonly<Record<string, Readonly<Record<string, string>> | undefined>>
}
export type CnBullReasonState = 'found' | 'none' | 'early' | 'missing'

/** 一只票窗口里的涨停原因：各涨停日的原因出现最多的那条，一样多取先出现的。 */
export function cnBullReason(
  symbol: string,
  limitDates: readonly string[],
  reasons: CnBullReasons,
): { reason: string | null; reasonState: CnBullReasonState } {
  if (limitDates.length === 0) return { reason: null, reasonState: 'none' }
  const counts = new Map<string, number>()
  for (const date of limitDates) {
    const reason = reasons.days[date]?.[symbol]
    if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1)
  }
  let best: string | null = null
  let most = 0
  // Map 按第一次放进去的次序走：一样多时先出现的留着。
  for (const [reason, count] of counts)
    if (count > most) {
      best = reason
      most = count
    }
  if (best !== null) return { reason: best, reasonState: 'found' }
  const early = reasons.from === null || limitDates.some((date) => date < reasons.from!)
  return { reason: null, reasonState: early ? 'early' : 'missing' }
}

export type CnBullHistoryRow = Omit<CnBullRow, 'limitDates'> & { reason: string | null; reasonState: CnBullReasonState }

/** 排名加上涨原因，一次算完（金样例与模拟源用；本机服务分两步，只读排进前几名的那些天的涨停原因存档）。 */
export function cnBullHistory(
  calendar: readonly string[],
  days: readonly CnBullDay[],
  options: CnBullOptions & { reasons?: CnBullReasons },
): Omit<CnBullRanked, 'rows'> & { rows: CnBullHistoryRow[] } {
  const ranked = cnBullRank(cnBullArchive(calendar, days), options)
  const reasons = options.reasons ?? { from: null, days: {} }
  return {
    ...ranked,
    rows: ranked.rows.map(({ limitDates, ...row }) => ({ ...row, ...cnBullReason(row.symbol, limitDates, reasons) })),
  }
}
