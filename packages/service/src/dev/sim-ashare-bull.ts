// SPDX-License-Identifier: AGPL-3.0-only
import { simAshareHistory, simAshareListing } from '@katanaview/data-engine'
import { bullLimitStreaks } from '@katanaview/market/cn-bull-history'
import { factorAt } from '@katanaview/market/adjust'
import { SIM_INSTRUMENTS, simBars, simFactors, simPoolRows } from '@katanaview/market/sim'
import { CN_LIMIT_UP_REASONS } from '@katanaview/market/wire/cn/pools'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { bullSeriesOf, bullSpecs, createBullHistory } from '../exchanges/ashare/bull-history.ts'
import { buildMatrix, endIndex, type Matrix, type Series } from '../exchanges/ashare/day-bars-calc.ts'
import { KEEP_DAYS, latestPackageDay, wantedDays, type DayFile, type DayRow } from '../exchanges/ashare/day-bars.ts'
import { datesUntil, type AshareUniverse } from './sim-ashare-universe.ts'

// 模拟行情的历史牛股（#2990）：跟真实源同一条路（exchanges/ashare/bull-history.ts），只是「日线存档」与「涨停原因存档」换成模拟的：
// - 有模拟全市场（data-engine 原生模块）时：每只票的日 K 取 Rust 的 simAshareHistory（从模拟市场起点跑到那天，跟看板上的 K 线是同一份），
//   留最近 KEEP_DAYS 个交易日；涨停原因是这只票的概念 + 行业（模拟涨停原因表的写法），那天收在涨停价才有。
// - 没有原生模块（单测与浏览器测试车道）：用市场包写死的几只模拟 A 股的日线（不复权；除权那天的昨收按后复权因子换成参考价），
//   涨停原因用模拟涨停原因表 simPoolRows。
// 涨停原因存档只给最近 REASON_DAYS 个交易日：真实上游只留约 30 天，服务开始存档之前的日子没有（界面上的「无涨停原因存档」由此看得到）。
// 存档截止日同真实源：17:30 以后才有当天（latestPackageDay）。模拟的数是确定的，同一个截止日只算一次。

/** 模拟的涨停原因存档留几个交易日：照真实上游的约 30 天（daily.ts 的 KEEP_DAYS 是 30 个自然日，这里取 30 个交易日，宽一点）。 */
const REASON_DAYS = 30
const BEIJING = 8 * 3_600_000

type Sim = { matrix: Matrix; reasons: Map<string, DatasetRow[]> }

const dayOf = (time: number) => new Date(time + BEIJING).toISOString().slice(0, 10)

/** 模拟全市场：每只票的日 K 摆成存档的样子。 */
function universeFiles(calendar: readonly string[]): { files: DayFile[]; themes: Map<string, string> } {
  const end = calendar.at(-1)!
  const all = datesUntil(end)
  const files: DayFile[] = calendar.map((date) => ({ date, rows: [] }))
  const themes = new Map<string, string>()
  for (const item of simAshareListing()) {
    themes.set(item.symbol, `${item.concept}+${item.industry}`)
    const bars = simAshareHistory(item.symbol, all)
    const offset = bars.length - calendar.length
    calendar.forEach((date, k) => {
      const bar = bars[offset + k]
      if (!bar || bar.date !== date) return
      files[k]!.rows.push([
        item.symbol,
        item.name,
        bar.open,
        bar.high,
        bar.low,
        bar.close,
        bar.prevClose,
        bar.volume,
        bar.amount,
      ] satisfies DayRow)
    })
  }
  return { files, themes }
}

/** 写死的几只模拟 A 股（不复权日线）；昨收：前一根收盘，除权那天按后复权因子换成参考价。 */
function fixtureFiles(calendar: readonly string[], now: number): DayFile[] {
  const index = new Map(calendar.map((date, k) => [date, k]))
  const files: DayFile[] = calendar.map((date) => ({ date, rows: [] }))
  const end = Date.parse(`${calendar.at(-1)}T23:59:59+08:00`)
  for (const instrument of SIM_INSTRUMENTS) {
    if (instrument.quote !== 'CNY' || !instrument.board || instrument.kind === 'fund') continue
    const factors = simFactors(instrument.ref)
    const bars = simBars(instrument, 'D', { end, limit: calendar.length + 1, now })
    for (let k = 1; k < bars.length; k++) {
      const bar = bars[k]!
      const at = index.get(dayOf(bar.time))
      if (at === undefined) continue
      const before = bars[k - 1]!
      const prev = (before.close * factorAt(factors, before.time)) / factorAt(factors, bar.time)
      files[at]!.rows.push([
        instrument.ref,
        instrument.name ?? instrument.code,
        bar.open,
        bar.high,
        bar.low,
        bar.close,
        Math.round(prev * 100) / 100,
        bar.volume,
        Math.round(bar.volume * bar.close),
      ])
    }
  }
  return files
}

/** 模拟全市场的涨停原因：最近 REASON_DAYS 天里收在涨停价的票，写它的概念 + 行业。 */
function universeReasons(matrix: Matrix, themes: ReadonlyMap<string, string>, noLimitDays: (s: Series) => number) {
  const end = matrix.calendar.length - 1
  const from = Math.max(0, end - REASON_DAYS + 1)
  const out = new Map<string, DatasetRow[]>()
  for (let k = from; k <= end; k++) out.set(matrix.calendar[k]!, [])
  for (const series of matrix.series) {
    const item = bullSeriesOf(matrix, series, end, noLimitDays)
    if (!item) continue
    const streaks = bullLimitStreaks(item.input)
    item.input.days.forEach((day, k) => {
      if (streaks[k]! > 0 && item.at[k]! >= from)
        out.get(day.date)?.push({ symbol: series.ref, reasons: themes.get(series.ref) ?? '' })
    })
  }
  return out
}

/** 上市头几天不设涨跌幅的天数：模拟里没有新股（全市场从起点就在），按沪深 5、北交所 1 给，同规则表。 */
const noLimitDaysOf = () => (series: Series) => (series.ref.endsWith('.BJSE') ? 1 : 5)

export const simBullSpecs = () =>
  bullSpecs({ provider: 'sim', official: false, note: 'Deterministic simulated data, not a real market' })

export function createSimBull(universe: AshareUniverse | undefined) {
  let cached: { key: string; sim: Sim } | null = null

  function simAt(now: number): Sim {
    const latest = latestPackageDay(now)
    if (cached?.key === latest) return cached.sim
    const calendar = wantedDays(latest, KEEP_DAYS).reverse()
    let sim: Sim
    if (universe) {
      const { files, themes } = universeFiles(calendar)
      const matrix = buildMatrix(calendar, files)
      sim = { matrix, reasons: universeReasons(matrix, themes, noLimitDaysOf()) }
    } else {
      const matrix = buildMatrix(calendar, fixtureFiles(calendar, now))
      const reasons = new Map<string, DatasetRow[]>()
      for (const date of calendar.slice(-REASON_DAYS)) reasons.set(date, simPoolRows(CN_LIMIT_UP_REASONS.id, date))
      sim = { matrix, reasons }
    }
    cached = { key: latest, sim }
    return sim
  }

  return {
    query(clock: { now(): number }, dataset: string, params: Record<string, unknown>): Promise<DatasetTable> {
      const service = createBullHistory({
        matrixAt: async (date) => {
          const { matrix } = simAt(clock.now())
          const end = endIndex(matrix, date)
          if (end === null)
            throw new WireError('source_error', `模拟日线存档里没有 ${date} 这一天`, {
              code: 'source_unsupported',
              text: `${date} 没有日线存档`,
            })
          return { matrix, end }
        },
        noLimitDays: noLimitDaysOf,
        readReasons: async (date) => simAt(clock.now()).reasons.get(date) ?? null,
        now: () => clock.now(),
        provider: 'sim',
      })
      return service.query(dataset, params)
    },
  }
}
