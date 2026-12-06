// SPDX-License-Identifier: AGPL-3.0-only
import { CN_FORMULAS, cnFormulaScan, type CnFormulaBar, type CnFormulaSettings } from './cn-formulas'
import { flagsOf } from './rules'
import { CN_FORMULA_HISTORY_DAYS } from './wire/cn/formulas'
import type { DatasetRow } from './wire/dataset'

// 选股公式库（#2733）对全市场跑一遍：本机服务（全市场日线存档）与模拟源都把日线摆成「日历 × 票」的列，交给这里出两张表
// （wire/cn/formulas.ts 的 cn.formulaHits、cn.formulaCounts）。每只票、每个要看的交易日都走同一个纯函数 cnFormulaScan，口径只在一处。
// - 存档里有一整天没存到（stored 为 false）的：只用那天之后的日线（不跳过那天、不插值）；那天本身的命中数是 null（走势上断开）。
//   要看的几天落在不同的「段」里时各算各的（每段只用这段的日线，回放某一天跟截到那天再算一样）。
// - 停牌（存了档、这只票那天没行情）的日子跳过，不算缺；这只票那天没有命中可言。
// - 范围 filtered 排除 ST（按存档里最晚的简称认，同 RPS 强度）与北交所（同近一年牛股的默认）。

export type CnFormulaStock = {
  ref: string
  name: string
  board: string | null
  /** 按日历的列：开高低收、交易所昨收、量（股）；那天没行情是 NaN。 */
  open: ArrayLike<number>
  high: ArrayLike<number>
  low: ArrayLike<number>
  close: ArrayLike<number>
  prev: ArrayLike<number>
  volume: ArrayLike<number>
  /** 这只票在日历第 at 天的涨跌停价；那天不设涨跌幅（新股上市初期）或认不出规则是 null。调用方按规则表算。 */
  limitsOf: (at: number) => { up: number; down: number } | null
}

export type CnFormulaArchive = {
  /** 交易日历（从早到晚），含没存到的日子。 */
  calendar: readonly string[]
  stored: readonly boolean[]
  stocks: readonly CnFormulaStock[]
}

export type CnFormulaScope = 'filtered' | 'all'

/** 本机改过的阈值（JSON 文本）→ 对象；空串、没给是 {}；不是 { 公式: { 阈值名: 数 } } 的形状回 null（调用方按请求不对处理）。 */
export function parseCnFormulaSettings(text: string | undefined): CnFormulaSettings | null {
  if (!text) return {}
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  for (const item of Object.values(value)) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null
    if (Object.values(item).some((number) => typeof number !== 'number' || !Number.isFinite(number))) return null
  }
  return value as CnFormulaSettings
}

const valid = (value: number) => Number.isFinite(value) && value > 0
const round2 = (value: number) => Math.round(value * 100) / 100

/** 第 at 天所在的段从哪天起：往回找最近一个没存档的日子，下一天。 */
function segmentStart(stored: readonly boolean[], at: number): number {
  for (let day = at - 1; day >= 0; day--) if (!stored[day]) return day + 1
  return 0
}

function barsOf(stock: CnFormulaStock, calendar: readonly string[], from: number, to: number): CnFormulaBar[] {
  const bars: CnFormulaBar[] = []
  for (let at = from; at <= to; at++) {
    if (!valid(stock.close[at])) continue
    const limits = stock.limitsOf(at)
    bars.push({
      date: calendar[at],
      open: stock.open[at],
      high: stock.high[at],
      low: stock.low[at],
      close: stock.close[at],
      prevClose: stock.prev[at],
      volume: stock.volume[at],
      limitUp: limits?.up ?? null,
      limitDown: limits?.down ?? null,
    })
  }
  return bars
}

export type CnFormulaTables = { hits: DatasetRow[]; counts: DatasetRow[]; endDate: string }

/** 日历第 end 天的两张表（end 那天要存了档，调用方先查）。 */
export function cnFormulaScreen(
  archive: CnFormulaArchive,
  options: { end: number; scope?: CnFormulaScope; settings?: CnFormulaSettings },
): CnFormulaTables {
  const { calendar, stored } = archive
  const { end } = options
  const scope = options.scope ?? 'filtered'
  const first = Math.max(0, end - CN_FORMULA_HISTORY_DAYS + 1)
  const days = Array.from({ length: end - first + 1 }, (_, offset) => first + offset)
  // 要看的几天按段分组：段的起点 → 这一段里要看的日子。
  const groups = new Map<number, number[]>()
  for (const day of days) {
    if (!stored[day]) continue
    const start = segmentStart(stored, day)
    groups.set(start, [...(groups.get(start) ?? []), day])
  }
  const formulaIds = CN_FORMULAS.map((formula) => formula.id)
  const counts = new Map(formulaIds.map((id) => [id, days.map((day) => (stored[day] ? 0 : null)) as (number | null)[]]))
  const judged = new Map(formulaIds.map((id) => [id, 0]))
  const hits: { row: DatasetRow; count: number; ref: string }[] = []
  const index = new Map(calendar.map((date, at) => [date, at]))

  for (const stock of archive.stocks) {
    if (scope === 'filtered' && (flagsOf(stock.name).length > 0 || stock.board === 'bse')) continue
    // 日历下标 → 那天每条公式的结果。
    const byDay = new Map<number, ReturnType<typeof cnFormulaScan>[number]['results']>()
    for (const [start, wanted] of groups) {
      const last = wanted[wanted.length - 1]
      const bars = barsOf(stock, calendar, start, last)
      if (bars.length === 0) continue
      for (const day of cnFormulaScan(bars, {
        dates: wanted.map((at) => calendar[at]),
        settings: options.settings,
      }))
        byDay.set(index.get(day.date)!, day.results)
    }
    for (const [at, results] of byDay)
      for (const result of results) {
        const series = counts.get(result.id)!
        if (result.hit === true) series[at - first] = (series[at - first] ?? 0) + 1
        if (at === end && result.hit !== null) judged.set(result.id, judged.get(result.id)! + 1)
      }
    const today = byDay.get(end)?.filter((result) => result.hit === true) ?? []
    if (today.length === 0) continue
    const before = new Map((byDay.get(end - 1) ?? []).map((result) => [result.id, result.hit]))
    const close = stock.close[end]
    const prev = stock.prev[end]
    hits.push({
      ref: stock.ref,
      count: today.length,
      row: {
        symbol: stock.ref,
        name: stock.name,
        board: stock.board,
        st: flagsOf(stock.name).length > 0,
        last: close,
        changePercent: valid(prev) ? round2((close / prev - 1) * 100) : null,
        hitCount: today.length,
        hits: today.map((result) => result.id).join(','),
        // 前一天判了、没命中的才算新命中；前一天判不了或没行情的不标。
        newHits: today
          .filter((result) => before.get(result.id) === false)
          .map((result) => result.id)
          .join(','),
        detail: JSON.stringify(
          Object.fromEntries(
            today.map((result) => [
              result.id,
              result.conditions.map((item) => [
                item.id,
                item.left,
                item.op,
                item.right,
                item.pass,
                ...(item.param ? [item.param] : []),
              ]),
            ]),
          ),
        ),
        endDate: calendar[end],
      },
    })
  }
  hits.sort((a, b) => b.count - a.count || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0))
  const dates = days.map((day) => calendar[day]).join(',')
  return {
    endDate: calendar[end],
    hits: hits.map((item) => item.row),
    counts: CN_FORMULAS.map((formula) => {
      const history = counts.get(formula.id)!
      return {
        formula: formula.id,
        group: formula.group,
        hits: history[history.length - 1] ?? null,
        prevHits: history.length > 1 ? (history[history.length - 2] ?? null) : null,
        judged: judged.get(formula.id)!,
        history: history.map((value) => (value === null ? '' : String(value))).join(','),
        historyDates: dates,
        endDate: calendar[end],
      }
    }),
  }
}
