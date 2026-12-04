// SPDX-License-Identifier: AGPL-3.0-only
import { classifyPhases, classifyRegime, ladderRates, type LadderCounts, type RegimeMetrics } from './cn-regime'
import type { DatasetRow } from './wire/dataset'

// 市场环境走势 cn.regimeHistory 的行（定义在 wire/cn/history.ts）：数据源把每天聚合好的读数交进来，这里算综合分、档位、阶段，
// 服务（由全市场日线算）与模拟源共用，两边不会各算各的。
// - 阶段只在有读数的日子上判：缺日线的日子不进序列（原实现的序列里也没有那天），那天的阶段与各列是 null，missing 写原因，行照样在。
// - 阶段要整段平滑，所以数据源交的是它能算的全部日子，这里判完再截最后 keep 天。

/** 一个交易日的读数；metrics 是 null 表示这天没有日线（算不了）。 */
export type RegimeDay = {
  date: string
  metrics: RegimeMetrics | null
  ladder: LadderCounts | null
  broken: number | null
  limitDown: number | null
  /** 这天缺什么、哪些数是补的（写给人看）。 */
  missing: readonly string[]
}

const percent = (ratio: number | null) => (ratio === null ? null : Math.round(ratio * 10_000) / 100)
const twoDigits = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100)

/** 从早到晚的读数 → 最后 keep 天的行。 */
export function regimeRows(days: readonly RegimeDay[], keep: number): DatasetRow[] {
  const scored = days.map((day) => (day.metrics ? classifyRegime(day.metrics) : null))
  const usable = days.flatMap((day, index) => (day.metrics && day.ladder ? [index] : []))
  const phases = classifyPhases(
    usable.map((index) => {
      const day = days[index]!
      return {
        maxStreak: day.ladder!.maxStreak,
        firstBoard: day.ladder!.firstBoard,
        ge2: day.ladder!.ge2,
        promoRate: ladderRates(day.ladder!).promoRate,
        sealRate: day.metrics!.sealRate,
        state: scored[index]!.state,
      }
    }),
  )
  const phaseAt = new Map(usable.map((index, at) => [index, phases[at]!]))
  let run = 0
  let previous: string | null = null
  const rows = days.map((day, index): DatasetRow => {
    const regime = scored[index]
    const phase = phaseAt.get(index) ?? null
    // 缺读数的日子不进阶段序列（同原实现），天数也跳过它接着数，不在那天清零。
    if (phase !== null) {
      run = phase === previous ? run + 1 : 1
      previous = phase
    }
    const metrics = day.metrics
    const ladder = day.ladder
    const rates = ladder ? ladderRates(ladder) : null
    return {
      date: day.date,
      score: regime?.score ?? null,
      state: regime?.state ?? null,
      profit: regime?.profit ?? null,
      speculation: regime?.speculation ?? null,
      resilience: regime?.resilience ?? null,
      trend: regime?.trend ?? null,
      phase,
      phaseDays: phase === null ? null : run,
      limitUp: metrics?.limitUp ?? null,
      broken: day.broken,
      limitDown: day.limitDown,
      sealRate: percent(metrics?.sealRate ?? null),
      maxStreak: metrics?.maxStreak ?? null,
      firstBoard: ladder?.firstBoard ?? null,
      ge2: ladder?.ge2 ?? null,
      ge3: ladder?.ge3 ?? null,
      ge5: ladder?.ge5 ?? null,
      promoRate: percent(rates?.promoRate ?? null),
      completeness: percent(rates?.completeness ?? null),
      upShare: twoDigits(metrics?.upShare ?? null),
      avgChange: twoDigits(metrics?.avgChange ?? null),
      medianChange: twoDigits(metrics?.medianChange ?? null),
      strongUpShare: twoDigits(metrics?.strongUpShare ?? null),
      strongDownShare: twoDigits(metrics?.strongDownShare ?? null),
      aboveMa20: percent(metrics?.aboveMa20 ?? null),
      indexChange: twoDigits(metrics?.indexChange ?? null),
      missing: day.missing.length > 0 ? day.missing.join('; ') : null,
    }
  })
  return rows.slice(Math.max(0, rows.length - keep))
}
