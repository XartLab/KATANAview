// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { computeStudy, studyDef } from './registry'
import { AMBER } from './study-kit'

const HOUR = 3_600_000
const bar = (time: number, close: number, volume = 10): Bar => ({
  time,
  open: close,
  high: close + 1,
  low: close - 1,
  close,
  volume,
})
const run = (id: string, bars: Bar[], inputs = {}, intervalMs = HOUR, now?: number) =>
  computeStudy(studyDef(id)!, bars, inputs, {
    intervalMs,
    visible: null,
    tick: 0.1,
    now,
    colors: { up: 'green', down: 'red' },
  })

it('趋势跟随两线外侧的收盘价，进入中间重新计数，翻转点在影线外', () => {
  const bars = [10, 20, 20, 17, 12, 11].map((close, i) => bar(i * HOUR, close))
  const result = run('trend-candles', bars, { fast: 2, slow: 5 })
  expect(result.marks?.barColors).toEqual([AMBER, 'green', 'green', AMBER, 'red', 'red'])
  expect(result.marks?.dots?.map(({ index, price }) => [index, price])).toEqual([
    [1, 19],
    [4, 13],
  ])
  expect(result.hud?.at(-1)?.title).toContain('2')
})

describe('时段框', () => {
  it.each([
    ['2025-01-06', 8, 14.5],
    ['2025-03-17', 8, 13.5],
    ['2025-07-07', 7, 13.5],
  ] as const)('按当地夏令时独立移动 %s', (day, london, ny) => {
    const bars = Array.from({ length: 48 }, (_, i) => bar(Date.parse(day) + (i * HOUR) / 2, i))
    const boxes = run('session-color', bars, {}, HOUR / 2).marks?.rects
    expect(boxes).toMatchObject([
      { from: 0, to: 11, top: 12, bottom: -1 },
      { from: london * 2, to: london * 2 + 16 },
      { from: ny * 2, to: ny * 2 + 12 },
    ])
  })
  it('跨午夜在原框上更新，新时段不改上一段', () => {
    const bars = [23, 24, 25, 47].map((t) => bar(t * HOUR, t))
    const boxes = run('session-color', bars, { asiaStart: 23, asiaEnd: 2 }).marks?.rects
    expect(boxes).toMatchObject([
      { from: 0, to: 2, top: 26, bottom: 22 },
      { from: 3, to: 3 },
    ])
  })
})

describe('供需区', () => {
  const bars = [10, 15, 12, 11, 10, 17, 14].map((close, i) => bar(i * HOUR, close))
  bars[4].high = 18
  const zones = (length: number, now?: number) =>
    run('supply-demand-zones', bars.slice(0, length), { left: 1, right: 2 }, HOUR, now).marks
  it('等右边两根都收完，从确认根开始，影线穿过或盘中越界不算突破', () => {
    expect(zones(3)?.rects).toEqual([])
    expect(zones(4, 3.5 * HOUR)?.rects).toEqual([])
    const initial = zones(4, 4 * HOUR)?.rects?.[0]
    expect(initial).toMatchObject({ from: 3, top: 16, bottom: 15, to: null })
    expect(zones(5)?.rects?.[0]).toEqual(initial)
    expect(zones(6, 5.5 * HOUR)?.rects?.[0]).toEqual(initial)
    const broken = zones(6)?.rects?.[0]
    expect(broken?.to).toBe(5)
    expect(broken?.border).not.toBe(initial?.border)
    expect(zones(7)?.rects?.[0]).toEqual(broken)
  })
  it('同一根在盘中改写，先越界再收回不会留下突破', () => {
    const input = bars.slice(0, 6)
    const read = (now: number) => run('supply-demand-zones', input, { left: 1, right: 2 }, HOUR, now).marks?.rects
    expect(read(6 * HOUR - 1)?.[0]?.to).toBeNull()
    input[5] = { ...input[5], close: 16 }
    expect(read(6 * HOUR)?.[0]?.to).toBeNull()
  })
  it('只标当前上下最近的有效边界', () => {
    const data = [10, 20, 5, 16, 8, 12].map((price, i) => bar(i * HOUR, price))
    expect(run('supply-demand-zones', data, { left: 1, right: 1 }).marks?.edges?.map((edge) => edge.price)).toEqual([
      17, 7,
    ])
  })
})

it.each([
  ['session-color', 24 * HOUR],
  ['volume-heat-hours', HOUR],
] as const)('%s 到周期上限不画，图例解释原因', (id, interval) => {
  const result = run(id, [bar(0, 1)], {}, interval)
  expect(result.marks?.rects ?? []).toEqual([])
  expect(result.notes?.[0]?.key).toBeTruthy()
})

describe('整点量热', () => {
  const history = Array.from({ length: 48 }, (_, i) => bar((i * HOUR) / 2, 10))
  const heat = (bars: Bar[]) => run('volume-heat-hours', bars, { threshold: 2 }, HOUR / 2)
  it('只用已结束的 24 小时作分母，当前小时累加，换小时保留原框', () => {
    const data = [...history, bar(24 * HOUR, 9, 20), bar(24.5 * HOUR, 14, 26)]
    const partial = heat(data.slice(0, -1)).marks?.rects?.at(-1)
    expect(partial).toMatchObject({ from: 48, to: 48, bottom: 8, top: 10 })
    const full = heat(data).marks?.rects?.at(-1)
    expect(full).toMatchObject({ from: 48, to: 49, bottom: 8, top: 15, text: '2.3×' })
    expect(full?.fill).not.toBe(partial?.fill)
    expect(heat([...data, bar(25 * HOUR, 12)]).marks?.rects?.at(-2)).toEqual(full)
  })
  it('滚到下一天时移出最早一小时，当前柱的同时间更新只记新量', () => {
    const data = [...history, bar(24 * HOUR, 12, 240), bar(24.5 * HOUR, 15, 20), bar(25 * HOUR, 16, 60)]
    expect(heat(data).marks?.rects?.at(-1)?.text).toBe('2.0×')
    data[50] = { ...data[50], volume: 69 }
    expect(heat(data).marks?.rects?.at(-1)?.text).toBe('2.3×')
  })
  it('缺根、缺成交量或均量是零，都不报倍数', () => {
    for (const data of [
      history.filter((_, i) => i !== 9),
      history.map((b) => ({ ...b, volume: 0 })),
      history.map((b) => ({ ...b, volume: NaN })),
    ]) {
      const result = heat([...data, bar(24 * HOUR, 10, 50)])
      expect(result.notes?.at(-1)?.key).toBeTruthy()
      expect(result.marks?.rects?.at(-1)?.text).toBeUndefined()
    }
  })
})
