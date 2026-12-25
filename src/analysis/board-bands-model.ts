// SPDX-License-Identifier: AGPL-3.0-only
import { clockOf } from '@katanaview/market/cn-board-intraday'
import { boardTurns, type BoardTurns } from '@katanaview/market/cn-board-turns'
import { pointAt, valueOf, type Line, type Metric } from './board-rotation-model'

// 板块盘中轮动「地平带」画法（#3117）的纯计算：一条线铺成一分钟一格的一行、算转折、排序、挑图下的三组答案。

/** 一天的格数：交易分钟 0 到 240。 */
export const DAY_CELLS = 241
/** 午休断点落在哪一格（11:30 与 13:00 是同一个交易分钟）。 */
export const NOON = 120

export type BandSort = 'now' | 'peak' | 'turn'

export type BandRow = { line: Line; values: readonly (number | null)[]; turns: BoardTurns }

/** 铺成行：每一格取那一分钟（容许错位内）的读数，没有就空着；until 之后的不画（重放时像当时看到的那样）。一个读数都没有的板块不出行。 */
export function bandRows(lines: readonly Line[], metric: Metric, until: number): BandRow[] {
  return lines.flatMap((line) => {
    const last = Math.min(until, line.points.at(-1)?.m ?? -1)
    const values = Array.from({ length: DAY_CELLS }, (_, m) => {
      const point = m <= last ? pointAt(line, m) : null
      return point ? valueOf(point, metric) : null
    })
    const turns = boardTurns(
      line.points.flatMap((point) => {
        const value = point.m <= until ? valueOf(point, metric) : null
        return value === null ? [] : [{ time: point.time, value }]
      }),
    )
    return turns ? [{ line, values, turns }] : []
  })
}

/** 排序：now 按最新的读数从强到弱；peak 按离 0 最远到过多少；turn 按转强的先后（现在不为正的排最后，彼此按读数）。同值按名次的原次序。 */
export function sortBands(rows: readonly BandRow[], sort: BandSort): BandRow[] {
  const reach = (row: BandRow) => Math.max(Math.abs(row.turns.high), Math.abs(row.turns.low))
  return [...rows].sort((a, b) => {
    if (sort === 'peak') return reach(b) - reach(a)
    if (sort === 'turn') {
      const x = a.turns.redSince ?? Infinity
      const y = b.turns.redSince ?? Infinity
      if (x !== y) return x - y
    }
    return b.turns.now - a.turns.now
  })
}

/** 每组答案列几个。依据：图下一行放得下（三组、每组三个，700px 宽时一组约 230px），推导。 */
const PICKS = 3

/** 这一刻是不是午后（北京时间 13:00 起）。 */
export const isAfternoon = (time: number): boolean => clockOf(time) >= '13:00'

export type BandAnswers = { turned: BandRow[]; faded: BandRow[]; rebounded: BandRow[] }

/** 图下的答案：午后才翻红并保持的（按现在的读数）、从高点回落最多的、从低点回升最多的；没有就是空的，不凑数。 */
export function bandAnswers(rows: readonly BandRow[]): BandAnswers {
  const top = (list: readonly BandRow[], by: (row: BandRow) => number) =>
    list
      .filter((row) => by(row) > 0)
      .sort((a, b) => by(b) - by(a))
      .slice(0, PICKS)
  return {
    turned: top(
      rows.filter((row) => row.turns.redSince !== null && isAfternoon(row.turns.redSince)),
      (row) => row.turns.now,
    ),
    faded: top(rows, (row) => row.turns.fade ?? 0),
    rebounded: top(rows, (row) => row.turns.rebound ?? 0),
  }
}
