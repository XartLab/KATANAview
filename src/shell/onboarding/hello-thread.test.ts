// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { between, flourish, helloLine, penTimes, priceLine, type Column } from './hello-thread'

const columns: Column[] = Array.from({ length: 300 }, (_, i) => ({
  x: 500 + i,
  width: 1,
  top: 300 + Math.sin(i / 20) * 60,
  bottom: 320 + Math.sin(i / 20) * 60,
  color: 'red',
}))

it('hello 摆在正中，宽度就是要的宽度', () => {
  const xs = helloLine(700, 800, 475).map((p) => p[0])
  expect(Math.min(...xs)).toBeCloseTo(450, 0)
  expect(Math.max(...xs)).toBeCloseTo(1150, 0)
})

it('写字的进度从 0 到 1，一直往前', () => {
  const times = penTimes(helloLine(700, 800, 475))
  expect(times[0]).toBe(0)
  expect(times.at(-1)).toBeCloseTo(1)
  expect(times.every((time, i) => i === 0 || time > times[i - 1]!)).toBe(true)
})

it('走势线穿过每根 K 线的中间，头尾落在第一根和最后一根上', () => {
  const line = priceLine(columns)
  expect(line[0]![0]).toBeCloseTo(500)
  expect(line.at(-1)![0]).toBeCloseTo(799)
  for (const [x, y] of line) expect(Math.abs(y - (310 + Math.sin((x - 500) / 20) * 60))).toBeLessThan(2)
})

it('那一甩两头顺着笔势：出去向右，进走势也向右', () => {
  const swing = flourish([1150, 500], [500, 310], 1600, 950)
  expect(swing[0]![0]).toBeGreaterThan(1150)
  const last = swing.at(-1)!
  expect(last).toEqual([500, 310])
  expect(last[0] - swing.at(-2)![0]).toBeGreaterThan(0)
  expect(Math.abs(last[1] - swing.at(-2)![1])).toBeLessThan(1)
})

it('按弧长取一段，两头准', () => {
  const route = {
    points: [
      [0, 0],
      [10, 0],
      [10, 10],
    ] as [number, number][],
    at: [0, 10, 20],
    total: 20,
  }
  expect(between(route, 5, 15)).toEqual([
    [5, 0],
    [10, 0],
    [10, 5],
  ])
  expect(between(route, 20, 20)).toEqual([])
})
