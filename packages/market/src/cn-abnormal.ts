// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from './instruments'
import { boardOf, flagsOf, isTradingDay, limitPrices, rulesFor, type DeviationRule, type TradingRules } from './rules'
import type { DatasetRow } from './wire/dataset'

// 异动边缘（cn.abnormalEdge）的算法：纯函数，本机服务拿全市场日线存档调它，模拟源拿合成日线调它。
// 阈值、基准、起算分组都从交易规则取（rules-cn.ts）。没做的两条：「连续 10 日 4 次（创业板、科创板、北交所 3 次）同向异常波动」
// 与换手率比值那一项（日线里没有流通股本）。公告按「算出触发的那天交易所当天公告」推，不读公告库。

export const ABNORMAL_EDGE = 0.7
export const ABNORMAL_WATCH = 0.5
/** 判得了的最多列多少行（判不了的另列，不占名额）。 */
export const ABNORMAL_LIMIT = 200

/** 一只票的日线：与 calendar 对齐，没有行情是 NaN（amount 为 0 也当停牌）。names 是简称的变动（认往日的 ST）。 */
export type AbnormalSeries = {
  ref: string
  name: string
  names?: readonly { at: number; name: string }[]
  close: ArrayLike<number>
  /** 交易所昨收（除权日是除权参考价）。 */
  prev: ArrayLike<number>
  amount?: ArrayLike<number>
}

export type AbnormalInput = {
  /** 交易日（从早到晚）。 */
  calendar: readonly string[]
  /** 那天存没存档。 */
  stored: readonly boolean[]
  end: number
  series: readonly AbnormalSeries[]
  /** 基准指数品种 id → 日期 → 当日涨跌幅（小数）。 */
  benchmarks: ReadonlyMap<string, ReadonlyMap<string, number>>
}

type Reason = 'suspended' | 'newListing' | 'archiveGap' | 'noBenchmark' | 'oldRules'
type Level = { sum: Float64Array; missing: Int32Array }
type Windowed = { days: number; value: number; threshold: number; closeness: number; benchmark: string } | null
type Judged = { windows: Windowed[]; reason: Reason | null }
type Restart = Record<'abnormal' | 'severe', number>

const EPS = 1e-9
const valid = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0
const round4 = (value: number) => Math.round(value * 10_000) / 10_000

function nextTradingDay(date: string): string {
  let at = Date.parse(`${date}T00:00:00Z`)
  do at += 86_400_000
  while (!isTradingDay(new Date(at).toISOString().slice(0, 10), 'cn'))
  return new Date(at).toISOString().slice(0, 10)
}

/** 一个指数在 calendar 上的累计点位（sum[i + 1] 是第 i 天收盘，起点 1）与缺数天数的前缀和。 */
function levelOf(calendar: readonly string[], changes: ReadonlyMap<string, number>): Level {
  const sum = new Float64Array(calendar.length + 1).fill(1)
  const missing = new Int32Array(calendar.length + 1)
  calendar.forEach((date, i) => {
    const change = changes.get(date)
    const known = change !== undefined && Number.isFinite(change)
    sum[i + 1] = sum[i]! * (known ? 1 + change : 1)
    missing[i + 1] = missing[i]! + (known ? 0 : 1)
  })
  return { sum, missing }
}

export function abnormalRows(input: AbnormalInput): { rows: DatasetRow[]; computed: number } {
  const { calendar, stored, end } = input
  const date = calendar[end]!
  const tomorrow = nextTradingDay(date)
  const firstStored = stored.indexOf(true)
  const levels = new Map([...input.benchmarks].map(([ref, changes]) => [ref, levelOf(calendar, changes)]))
  const cache = new Map<string, TradingRules | null>()

  const judged: DatasetRow[] = []
  const unjudged: DatasetRow[] = []
  let computed = 0

  for (const series of input.series) {
    const [code = '', venue = ''] = series.ref.split('.')
    const board = boardOf(venue, code)
    if (!board) continue
    const nameAt = (i: number) => {
      let name = series.names?.[0]?.name ?? series.name
      for (const item of series.names ?? []) if (item.at <= i) name = item.name
      return name
    }
    const instrument = (name: string): Instrument => ({
      ref: series.ref,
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
      ...(flagsOf(name).length > 0 ? { flags: flagsOf(name) } : {}),
    })
    const rulesOn = (day: string, name: string) => {
      const key = `${venue}|${board}|${flagsOf(name).join()}|${day}`
      let rules = cache.get(key)
      if (rules === undefined) {
        rules = rulesFor(instrument(name), Date.parse(`${day}T07:00:00Z`))
        cache.set(key, rules)
      }
      return rules
    }
    const traded = (i: number) => valid(series.close[i]) && valid(series.prev[i]) && series.amount?.[i] !== 0

    let first = -1
    for (let i = 0; i <= end; i++)
      if (traded(i)) {
        first = i
        break
      }
    if (first < 0) continue
    const todayRules = rulesOn(date, nameAt(end))
    if (!todayRules || todayRules.deviation === undefined) continue
    // 存档头一天之后才出现的票当新上市：头几个交易日不设涨跌幅，这几天不纳入计算。
    const unlimitedUntil = first > firstStored ? first + (todayRules.noLimitListingDays ?? 0) : -1

    const restart: Restart = { abnormal: 0, severe: 0 }
    /** 到 t 为止、从 from 起的有行情日子（从近到远），最多 max 个；complete 是没有因为缺存档而断掉。 */
    const walk = (t: number, from: number, max: number) => {
      const days: number[] = []
      let i = t
      for (; i >= from && days.length < max; i--) {
        if (!stored[i]) return { days, complete: false }
        if (!traded(i)) continue
        if (i < unlimitedUntil) return { days, complete: true }
        days.push(i)
      }
      // 走到存档开头还没数够：存档头一天就在的老股，更早的日子是缺的；后来才上市的到头就是全部。
      return { days, complete: days.length >= max || from > 0 || first > firstStored }
    }
    /** 从 start 到 t 的基准区间点位比；取不到用回退，都缺是 null。 */
    const benchmarkSpan = (rule: DeviationRule, start: number, t: number) => {
      for (const ref of rule.benchmarks) {
        const level = levels.get(ref)
        if (level && level.missing[t + 1]! === level.missing[start]!)
          return { ref, ratio: level.sum[t + 1]! / level.sum[start]! }
      }
      return null
    }

    const judge = (t: number, rule: DeviationRule): Judged => {
      let reason: Reason | null = null
      const windows = rule.windows.map((window): Windowed => {
        const { days, complete } = walk(t, restart[window.group], window.days)
        let best: Windowed = null
        let gap: Reason | null = complete ? null : 'archiveGap'
        let product = 1
        for (const start of days) {
          product *= series.close[start]! / series.prev[start]!
          const bench = benchmarkSpan(rule, start, t)
          if (!bench) {
            gap = 'noBenchmark'
            continue
          }
          const value = product - bench.ratio
          const threshold = value >= 0 ? window.up : window.down
          const closeness = Math.abs(value) / threshold
          if (!best || closeness > best.closeness)
            best = { days: window.days, value, threshold, closeness, benchmark: bench.ref }
        }
        // 数据不全又没到阈值：不能说没触发。
        if (gap && !(best && best.closeness >= 1 - EPS)) {
          reason ??= gap
          return null
        }
        return best
      })
      return { windows, reason }
    }

    /** 明天收盘涨跌多少会触发（指数按不动估）：涨跌停以内够得着的里面最小的那个。 */
    const nextMove = (): number | null => {
      if (end + 1 < unlimitedUntil) return null
      const rules = rulesOn(tomorrow, nameAt(end))
      const rule = rules?.deviation
      if (!rules || !rule) return null
      let up = Number.POSITIVE_INFINITY
      let down = Number.NEGATIVE_INFINITY
      for (const window of rule.windows) {
        const { days } = walk(end, restart[window.group], window.days - 1)
        let product = 1
        for (let n = 0; n <= days.length; n++) {
          let ratio = 1
          if (n > 0) {
            const start = days[n - 1]!
            product *= series.close[start]! / series.prev[start]!
            const bench = benchmarkSpan(rule, start, end)
            if (!bench) continue
            ratio = bench.ratio
          }
          up = Math.min(up, (window.up + ratio) / product - 1)
          down = Math.max(down, (ratio - window.down) / product - 1)
        }
      }
      const close = series.close[end]!
      const limit = rules.priceLimitPercent
      const prices = limit === null ? null : limitPrices({ priceLimitPercent: limit }, close, 0.01)
      const candidates = [
        ...(!prices || up <= prices.up / close - 1 + EPS ? [Math.ceil(up * 10_000 - 1e-6) / 10_000] : []),
        ...(!prices || down >= prices.down / close - 1 - EPS ? [Math.floor(down * 10_000 + 1e-6) / 10_000] : []),
      ].filter(Number.isFinite)
      return candidates.sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? null
    }

    const row = (at: number, result: Judged | null, reason: Reason | null): DatasetRow => {
      const name = nameAt(at)
      const windows = result?.windows ?? [null, null, null]
      const top = windows.reduce<Windowed>((a, b) => (b && (!a || b.closeness > a.closeness) ? b : a), null)
      const [w3, w10, w30] = windows
      const value = (w: Windowed | undefined, key: 'value' | 'threshold' | 'closeness') => (w ? round4(w[key]) : null)
      return {
        symbol: series.ref,
        name,
        board,
        st: flagsOf(name).length > 0,
        status: 'na',
        maxCloseness: value(top, 'closeness'),
        close: series.close[at] ?? null,
        change: traded(at) ? round4(series.close[at]! / series.prev[at]! - 1) : null,
        deviate3: value(w3, 'value'),
        threshold3: value(w3, 'threshold'),
        closeness3: value(w3, 'closeness'),
        deviate10: value(w10, 'value'),
        threshold10: value(w10, 'threshold'),
        closeness10: value(w10, 'closeness'),
        deviate30: value(w30, 'value'),
        threshold30: value(w30, 'threshold'),
        closeness30: value(w30, 'closeness'),
        nextMove: null,
        benchmark: top?.benchmark ?? null,
        reason,
      }
    }

    // 从头回放，记下每次公告后重新起算的那天。停牌的票算到最后一个有行情的日子。
    let last = end
    while (last >= 0 && !traded(last)) last--
    let result: Judged | null = null
    for (let t = first; t <= last; t++) {
      if (!traded(t) || t < unlimitedUntil) continue
      const rule = rulesOn(calendar[t]!, nameAt(t))?.deviation
      if (!rule) continue
      const now = judge(t, rule)
      if (t === last) result = now
      rule.windows.forEach((window, i) => {
        if ((now.windows[i]?.closeness ?? 0) >= 1 - EPS) restart[window.group] = t + 1
      })
    }

    if (last < end) {
      // 停牌：停牌前已在观察以上的照停牌前的数列出。停牌中间缺存档的认不出是不是停牌，也走这里。
      const before = row(last, result, stored.slice(last + 1, end + 1).every(Boolean) ? 'suspended' : 'archiveGap')
      if (((before.maxCloseness as number | null) ?? 0) >= ABNORMAL_WATCH)
        unjudged.push({ ...before, maxCloseness: null })
      continue
    }
    if (end < unlimitedUntil) {
      unjudged.push(row(end, null, 'newListing'))
      continue
    }
    if (!todayRules.deviation) {
      unjudged.push(row(end, null, 'oldRules'))
      continue
    }
    if (!result) continue
    if (result.windows.some((window) => window !== null)) computed++
    const full = row(end, result, result.reason)
    const closeness = (full.maxCloseness as number | null) ?? 0
    if (closeness >= ABNORMAL_WATCH) {
      full.status = closeness >= 1 ? 'triggered' : closeness >= ABNORMAL_EDGE ? 'edge' : 'watch'
      full.nextMove = result.reason ? null : nextMove()
      judged.push(full)
    } else if (result.reason) unjudged.push({ ...full, maxCloseness: null })
  }

  const order = (a: DatasetRow, b: DatasetRow) =>
    Number(b.maxCloseness) - Number(a.maxCloseness) || String(a.symbol).localeCompare(String(b.symbol))
  return { rows: [...judged.sort(order).slice(0, ABNORMAL_LIMIT), ...unjudged.sort(order)], computed }
}
