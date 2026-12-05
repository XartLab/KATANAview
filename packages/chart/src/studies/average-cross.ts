// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { source } from './moving-averages'
import { DOWN, line, out, src, UP, VIOLET } from './study-kit'
import type { MarkShape, Series, Source, StudyDef } from './types'

// 分时价上穿 / 下穿均价（#2719，TSP 对齐表 G05；TSP 操作说明书.md 第 719–728 行的「分时价上穿 / 下穿均价」，MIT，读自 51f0929，2026-12-06）。
// 均价跟分时图的均价线（vwap-twap，intraday-preset.ts）同口径：每个 UTC 日清零的 Σ(典型价 × 量) ÷ Σ量。issue 写的是成交额加权均价，
// Bar 没有成交额，所以跟已经画在分时图上的那条线对齐，标记才落在看得见的交点上；数据源给了成交额再一起换。
// 判定：收盘价 ≥ 均价算在上方，否则在下方；同一天里由下方变上方的那一根是上穿，由上方变下方的那一根是下穿，上下穿一定交替出现。
// 每天第一根只定在哪一边，不算穿越（隔夜的跳空不是盘中穿越）。告警那边（@katanaview/alerts 的 avgAbove / avgBelow）按逐笔用同一个判定。
// 金样例：tsp-indicators.vectors.json 的 averageCross。

const DAY = 86_400_000

export type AverageCross = { index: number; up: boolean }

/** 每个 UTC 日的第一根的序号（第 0 根不算）：按日清零的线在这些根另起一段，日界不画竖着的连线。 */
export function dayStarts(bars: readonly Bar[]): number[] {
  const starts: number[] = []
  for (let index = 1; index < bars.length; index++)
    if (Math.floor(bars[index - 1].time / DAY) !== Math.floor(bars[index].time / DAY)) starts.push(index)
  return starts
}

/** 每个 UTC 日清零的成交量加权均价（price 是每根取的价，默认典型价）；当天还没有量的为 null。 */
export function intradayAverage(bars: readonly Bar[], price: readonly number[]): Series {
  const values: Series = []
  let day = Number.NaN
  let pv = 0
  let volume = 0
  bars.forEach((bar, index) => {
    if (Math.floor(bar.time / DAY) !== day) {
      day = Math.floor(bar.time / DAY)
      pv = 0
      volume = 0
    }
    pv += price[index] * bar.volume
    volume += bar.volume
    values.push(volume > 0 ? pv / volume : null)
  })
  return values
}

/** 收盘价穿过均价的那几根。 */
export function averageCrosses(bars: readonly Bar[], average: Series): AverageCross[] {
  const crosses: AverageCross[] = []
  let day = Number.NaN
  let side: boolean | null = null
  bars.forEach((bar, index) => {
    if (Math.floor(bar.time / DAY) !== day) {
      day = Math.floor(bar.time / DAY)
      side = null
    }
    const value = average[index]
    if (value === null) return
    const above = bar.close >= value
    if (side !== null && above !== side) crosses.push({ index, up: above })
    side = above
  })
  return crosses
}

export const AVERAGE_CROSS: StudyDef = {
  id: 'average-cross',
  title: 'Intraday Average Cross',
  short: 'Avg Cross',
  overlay: true,
  precision: null,
  inputs: [src('hlc3'), { key: 'line', label: 'Show average line', type: 'bool', default: true, legend: false }],
  compute: (bars, inputs, env) => {
    // 日 K 及更长的周期一天只有一根，均价就是那一根自己，没有分时可言：不画线也不画箭头。
    const intraday = bars.some(
      (bar, index) => index > 0 && Math.floor(bars[index - 1].time / DAY) === Math.floor(bar.time / DAY),
    )
    if (!intraday) return out([])
    const average = intradayAverage(bars, source(bars, inputs.source as Source))
    const shapes: MarkShape[] = averageCrosses(bars, average).map((cross) => ({
      index: cross.index,
      position: cross.up ? 'below' : 'above',
      shape: cross.up ? 'arrow-up' : 'arrow-down',
      // 涨跌色跟图表走（A 股红涨绿跌时上穿是红箭头）。
      color: cross.up ? (env.colors?.up ?? UP) : (env.colors?.down ?? DOWN),
      id: `cross-${cross.index}`,
      value: bars[cross.index].close,
    }))
    // 每天从头算：日界断线，下一天的第一根另起一段（跟 vwap-twap 按周期断线一样）。
    const breaks = dayStarts(bars)
    return out(inputs.line === false ? [] : [line('average', 'Average', average, VIOLET, { width: 2, breaks })], {
      marks: { shapes },
    })
  },
}
