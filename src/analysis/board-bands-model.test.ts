// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { bandAnswers, bandRows, DAY_CELLS, sortBands } from './board-bands-model'
import type { Line } from './board-rotation-model'

/** 交易分钟 → 那一刻；120 默认是 11:30，要 13:00 另给。 */
const OPEN = Date.parse('2026-10-22T09:30:00+08:00')
const timeOf = (m: number) => OPEN + (m <= 120 ? m : m + 90) * 60_000
const PM_OPEN = OPEN + 210 * 60_000

const line = (code: string, points: readonly (readonly [number, number])[]): Line => ({
  code,
  name: code,
  group: 'top',
  pinned: false,
  points: points.map(([m, flow]) => ({ m, time: timeOf(m), clock: '', change: flow / 100, flow, rank: null })),
})

const LINES = [
  line('早强', [
    [0, 1],
    [1, 9],
    [2, 8],
    [130, 2],
    [131, 2],
  ]),
  line('午后', [
    [0, -1],
    [1, -2],
    [2, -3],
    [130, 4],
    [131, 6],
  ]),
  line('走弱', [
    [0, -1],
    [1, 3],
    [2, 2],
    [130, -4],
    [131, -5],
  ]),
]
const codes = (rows: ReturnType<typeof bandRows>) => rows.map((row) => row.line.code)

describe('地平带的行（#3117）', () => {
  it('一分钟一格；缺快照的分钟空着，不插值', () => {
    const [row] = bandRows(LINES, 'flow', 240)
    expect(row!.values).toHaveLength(DAY_CELLS)
    expect(row!.values.slice(0, 3)).toEqual([1, 9, 8])
    expect(row!.values[60]).toBeNull()
    expect(row!.values[131]).toBe(2)
    expect(row!.values[200]).toBeNull()
  })

  it('重放到某一分钟：后面的不画，转折也只按到那时候算', () => {
    const early = bandRows(LINES, 'flow', 2)
    expect(early[0]!.values[131]).toBeNull()
    expect(early[0]!.turns.now).toBe(8)
    expect(bandAnswers(early).turned).toEqual([])
  })

  it('没有读数的板块不出行', () => {
    expect(bandRows([line('空', [])], 'flow', 240)).toEqual([])
  })

  it('三种排序：最新从强到弱、峰值按离 0 最远、转强先后把现在不为正的放最后', () => {
    const rows = bandRows(LINES, 'flow', 240)
    expect(codes(sortBands(rows, 'now'))).toEqual(['午后', '早强', '走弱'])
    expect(codes(sortBands(rows, 'peak'))).toEqual(['早强', '午后', '走弱'])
    expect(codes(sortBands(rows, 'turn'))).toEqual(['早强', '午后', '走弱'])
  })

  it('图下的答案：午后翻红、回落、回升各按量排，量为 0 的不列', () => {
    const answers = bandAnswers(bandRows(LINES, 'flow', 240))
    expect(codes(answers.turned)).toEqual(['午后'])
    expect(codes(answers.faded)).toEqual(['走弱', '早强'])
    expect(codes(answers.rebounded)).toEqual(['午后'])
  })

  it('11:30 与 13:00 是同一个交易分钟：13:00 才翻红的算午后，11:30 就翻红的不算（#3122 Codex P2）', () => {
    const at = (code: string, time: number): Line => ({
      ...line(code, []),
      points: [
        { m: 60, time: timeOf(60), clock: '', change: null, flow: -2, rank: null },
        { m: 120, time, clock: '', change: null, flow: 3, rank: null },
        { m: 150, time: timeOf(150), clock: '', change: null, flow: 4, rank: null },
      ],
    })
    const rows = bandRows([at('午后开盘', PM_OPEN), at('上午收盘', timeOf(120))], 'flow', 240)
    expect(codes(bandAnswers(rows).turned)).toEqual(['午后开盘'])
    expect(rows[0]!.turns.redSince).toBe(PM_OPEN)
  })
})
