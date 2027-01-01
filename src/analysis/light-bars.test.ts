// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { expect, it } from 'vite-plus/test'
import { lightBars } from './light-bars'

const bar = (date: string, low: number, high: number, volume: number) =>
  ({ time: Date.parse(`${date}T00:00:00+08:00`), open: low, high, low, close: high, volume }) as Bar
const daily = [bar('2026-12-29', 10, 12, 100), bar('2026-12-30', 13.2, 13.2, 0), bar('2026-12-31', 14, 15, 25)]

it('照高低画在这段日子里的位置，连着的涨停单独亮', () => {
  const bars = lightBars(daily, '2026-12-31', 2)
  expect(bars[0]).toMatchObject({ low: 0, high: 0.4, light: 1, board: false })
  expect(bars[1]!.high - bars[1]!.low).toBeCloseTo(0.05)
  expect(bars[2]!.high).toBe(1)
  expect(bars.map((one) => one.board)).toEqual([false, true, true])
})

it('回看往日，不画那天以后的', () => {
  expect(lightBars(daily, '2026-12-30', 1)).toHaveLength(2)
  expect(lightBars([], '2026-12-30', 1)).toEqual([])
})
