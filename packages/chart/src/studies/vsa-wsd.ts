// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { ema } from './moving-averages'
import { emptyOutput, type Series, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// VSA WSD 柱（VSA – WSD Histogram；照 ATAS 开源的 Technical/VsaWsd.cs，2026-10-26 读；只照算法、默认参数与选项，没有搬代码）：
// 副图里每根柱画三组柱状（单位都是最小价位数）：整根高低差 (高 − 低) ÷ tick（蓝）、上影 (高 − max(开, 收)) ÷ tick（绿）、
// 下影 (低 − min(开, 收)) ÷ tick（红，≤ 0，往下画）；一条均线是高低差的 EMA（period，默认 100，以第一根起算，金色）。
// 点画在高低差柱顶：这一根的高低差比上一根小时，收盘高于上一根的开盘画绿点（买）、低于上一根的开盘画红点（卖）；
// 其余画灰点（中性）。点比的是上一根的「开盘」，不是收盘，这是 ATAS 源码的取法，照做。第一根不画点。
// 自己定的：ATAS 的均线是虚线，这里图表的线没有虚线样式，画实线；tick 取图表的最小价位（env.tick，没有时按 1）。

const COLORS = {
  range: '#2196f3',
  upper: '#00e676',
  lower: '#ff5a5a',
  average: '#daa520',
  buy: '#00e676',
  sell: '#ff5a5a',
  neutral: '#808080',
}

/**
 * 价差是几格：十进制价格的二进制减法有误差（1.1 − 1 按 0.1 算成 1.0000000000000009 格），等宽的两根会被判成变窄；
 * 按百万分之一格取整，舍掉这层误差（ATAS 用 decimal，没有这个问题）。
 */
const ticks = (span: number, tick: number) => Math.round((span / tick) * 1e6) / 1e6

export function vsaWsd(bars: readonly Bar[], inputs: StudyInputs, tickSize = 0): StudyOutput {
  const period = Math.max(1, Number(inputs.period) || 1)
  const tick = tickSize > 0 ? tickSize : 1
  const range: number[] = bars.map((bar) => ticks(bar.high - bar.low, tick))
  const upper: Series = bars.map((bar) => ticks(bar.high - Math.max(bar.open, bar.close), tick))
  const lower: Series = bars.map((bar) => ticks(bar.low - Math.min(bar.open, bar.close), tick))
  const buy: Series = []
  const sell: Series = []
  const neutral: Series = []
  bars.forEach((bar, index) => {
    buy.push(null)
    sell.push(null)
    neutral.push(null)
    if (index === 0) return
    const open = bars[index - 1].open
    const narrower = range[index] < range[index - 1]
    if (bar.close > open && narrower) buy[index] = range[index]
    else if (bar.close < open && narrower) sell[index] = range[index]
    else neutral[index] = range[index]
  })
  return {
    ...emptyOutput(),
    plots: [
      { key: 'range', title: 'Range', kind: 'histogram', values: range, color: COLORS.range },
      { key: 'upper', title: 'Upper wick', kind: 'histogram', values: upper, color: COLORS.upper },
      { key: 'lower', title: 'Lower wick', kind: 'histogram', values: lower, color: COLORS.lower },
      { key: 'average', title: 'Average', kind: 'line', values: ema(range, period), color: COLORS.average, width: 1 },
      { key: 'buy', title: 'Buy dots', kind: 'circles', values: buy, color: COLORS.buy },
      { key: 'sell', title: 'Sell dots', kind: 'circles', values: sell, color: COLORS.sell },
      { key: 'neutral', title: 'Neutral dots', kind: 'circles', values: neutral, color: COLORS.neutral },
    ],
  }
}

export const VSA_WSD: StudyDef = {
  id: 'vsa-wsd',
  title: 'VSA – WSD Histogram',
  short: 'VSA WSD',
  overlay: false,
  precision: 1,
  inputs: [{ key: 'period', label: 'Average period', type: 'int', default: 100, min: 1, max: 10_000 }],
  compute: (bars, inputs, env) => vsaWsd(bars, inputs, env.tick),
}
