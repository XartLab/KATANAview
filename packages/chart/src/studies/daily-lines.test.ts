// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

const DAY = 86_400_000
const HOUR = 3_600_000
// 1970-01-05 是周一（UTC）。
const MONDAY = 4

/** 某天（从 epoch 起第 day 天）第 hour 点的一根柱。 */
const bar = (day: number, hour: number, open: number, high: number, low: number, close: number): Bar => ({
  time: day * DAY + hour * HOUR,
  open,
  high,
  low,
  close,
  volume: 1,
})

const run = (bars: Bar[], inputs: StudyInputs = {}) => {
  const def = studyDef('daily-lines')!
  return def.compute(bars, resolveInputs(def, inputs), { tick: 1, visible: null })
}

const ALL = { pdcOn: true, pwhOn: true, pwlOn: true }

// 上周（周一到周五）、本周周一、周二。上周最高 150 / 最低 80；周一（本周第一天）：开 100 高 120 低 90 收 110（两根）；周二 开 112。
const bars = [
  bar(MONDAY - 7, 0, 100, 150, 100, 120), // 上周一
  bar(MONDAY - 3, 0, 120, 130, 80, 95), // 上周五
  bar(MONDAY - 3, 1, 95, 100, 90, 96),
  bar(MONDAY, 0, 100, 120, 95, 105), // 本周一
  bar(MONDAY, 1, 105, 110, 90, 110),
  bar(MONDAY + 1, 0, 112, 115, 108, 113), // 本周二
  bar(MONDAY + 1, 1, 113, 140, 111, 139),
]

const byLabel = (output: ReturnType<typeof run>) => {
  const lines = output.marks!.lines!
  return lines
}

describe('日线价位', () => {
  it('默认开 PDH、PDL、DO；每条线 from 是那一日第一根，最新的一日画到右边', () => {
    const lines = byLabel(run(bars))
    // 周二：前一日（周一）高 120 低 90，开盘 112
    const last = lines.filter((line) => line.from === 5)
    expect(last.map((line) => [line.price, line.to]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([
      [90, null],
      [112, null],
      [120, null],
    ])
  })

  it('PDH / PDL / PDC / PWH / PWL / DO 的价格对（周二）', () => {
    const lines = byLabel(run(bars, ALL)).filter((line) => line.from === 5)
    const prices = lines.map((line) => line.price).sort((a, b) => a - b)
    // PDL 90、PWL 80、PWH 150、PDH 120、PDC 110、DO 112
    expect(prices).toEqual([80, 90, 110, 112, 120, 150])
  })

  it('前一日（周）在 K 线里没有时不画；周一的 PWH、PWL 是上周的', () => {
    const first = byLabel(run(bars, ALL)).filter((line) => line.from === 0)
    expect(first.map((line) => line.price)).toEqual([100]) // 只有 DO
    const monday = byLabel(run(bars, ALL)).filter((line) => line.from === 3)
    // 本周周一：PDH/PDL/PDC 是上周五（130/80/96）；PWH 150、PWL 80；DO 100
    expect(monday.map((line) => line.price).sort((a, b) => a - b)).toEqual([80, 80, 96, 100, 130, 150])
    expect(monday.map((line) => line.price)).toContain(150)
    expect(monday.map((line) => line.price)).toContain(80)
  })

  it('过去的日画到那一日最后一根；价格轴上只有最新一日的线标价，名字写在线上', () => {
    const output = run(bars)
    const monday = output.marks!.lines!.filter((line) => line.from === 3)
    expect(monday.every((line) => line.to === 4)).toBe(true)
    const edges = output.marks!.edges!
    expect(edges.map((edge) => edge.text).sort((a, b) => String(a).localeCompare(String(b)))).toEqual([
      'DO',
      'PDH',
      'PDL',
    ])
    expect(edges.every((edge) => edge.axis === true)).toBe(true)
  })

  it('碰到为止：to 是价格第一次碰到的那一根，碰不到画到右边', () => {
    // 周二 PDH 120：周二第二根（序号 6）高 140 碰到；PDL 90：之后没有碰到；DO 112：起点之后第一根（序号 6 低 111 高 140）碰到
    const lines = byLabel(run(bars, { tillTouch: true })).filter((line) => line.from === 5)
    const at = (price: number) => lines.find((line) => line.price === price)!.to
    expect(at(120)).toBe(6)
    expect(at(112)).toBe(6)
    expect(at(90)).toBeNull()
  })

  it('线型与颜色按输入', () => {
    const [line] = byLabel(run(bars, { pdhColor: '#112233', pdhStyle: 'dashed', pdlOn: false, doOn: false })).filter(
      (item) => item.from === 5,
    )
    expect(line.color).toBe('#112233')
    expect(line.dash).toBe('dashed')
  })

  it('没有 K 线时没有输出', () => {
    expect(run([]).marks).toBeUndefined()
  })
})
