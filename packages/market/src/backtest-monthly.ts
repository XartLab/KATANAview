// SPDX-License-Identifier: AGPL-3.0-only

// 每月盈亏热力格（回测面板「每月」页）。照 pyfolio 的 plot_monthly_returns_heatmap：
// https://github.com/quantopian/pyfolio/blob/master/pyfolio/plotting.py（Apache-2.0，2026-12-27 读）。
//   P1 收益序列按月复利合成（ep.aggregate_returns(returns, 'monthly')）；
//   P2 收益取三位小数（numpy 的 round 是四舍六入五成双，6.25% 得 6.2），再乘 100，即百分数保留一位；
//   P3 行是年、列是 1 到 12 月；回测区间之外的月份 pyfolio 是空的，这里是 null，界面留空，不写 0.0。
// 我们的收益序列是逐根权益的相邻比（第一根相对本金）；上一根权益不是正数时这一根收益记 0。

/** 取整，恰好一半时取偶数（numpy rint）。 */
const halfEven = (x: number) => (Math.abs(x % 1) === 0.5 ? 2 * Math.round(x / 2) : Math.round(x))

export type MonthlyTable = {
  years: number[]
  rows: { year: number; /** 12 项，百分数；这个月没有数据是 null。 */ months: (number | null)[] }[]
}

export function monthlyReturns(
  times: readonly number[],
  equity: readonly number[],
  initialCapital: number,
  monthOf: (time: number) => { year: number; /** 1 到 12 */ month: number },
): MonthlyTable {
  const grown = new Map<number, number[]>()
  let previous = initialCapital
  equity.forEach((value, index) => {
    const time = times[index]
    if (time === undefined) return
    const ratio = previous > 0 ? value / previous : 1
    previous = value
    const { year, month } = monthOf(time)
    const months = grown.get(year) ?? Array<number>(12).fill(Number.NaN)
    const at = month - 1
    months[at] = (Number.isNaN(months[at]!) ? 1 : months[at]!) * ratio
    grown.set(year, months)
  })
  const years = [...grown.keys()].sort((a, b) => a - b)
  return {
    years,
    rows: years.map((year) => ({
      year,
      months: grown.get(year)!.map((factor) => (Number.isNaN(factor) ? null : halfEven((factor - 1) * 1000) / 10)),
    })),
  }
}
