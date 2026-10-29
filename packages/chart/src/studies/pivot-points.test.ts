// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { periodKey, pivotLevels, type PivotType } from './pivot-points'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

const HOUR = 3_600_000
const DAY = 86_400_000

// 上一段：开 95、高 110、低 90、收 100（收 > 开，DM 按阳线）；这一段开 102。区间 20，P = (110 + 90 + 100) / 3 = 100。
const BASE = { open: 95, high: 110, low: 90, close: 100, currentOpen: 102 }

const levels = (type: PivotType, base = BASE) => Object.fromEntries(pivotLevels(type, base))

const close = (actual: Record<string, number>, expected: Record<string, number>) => {
  expect(Object.keys(actual)).toEqual(Object.keys(expected))
  for (const [key, value] of Object.entries(expected)) expect(actual[key], key).toBeCloseTo(value, 6)
}

describe('标准枢轴点的价位（照 TradingView 帮助页的公式，手算）', () => {
  it('Traditional：R1 = 2P − L，R2 = P + 区间，R3 = 2P + (H − 2L)，R4、R5 依次；S 对称', () => {
    close(levels('traditional'), {
      P: 100,
      R1: 110,
      S1: 90,
      R2: 120,
      S2: 80,
      R3: 130,
      S3: 70,
      R4: 140,
      S4: 60,
      R5: 150,
      S5: 50,
    })
  })

  it('Fibonacci：P ± 0.382、0.618、1 倍区间', () => {
    close(levels('fibonacci'), { P: 100, R1: 107.64, S1: 92.36, R2: 112.36, S2: 87.64, R3: 120, S3: 80 })
  })

  it('Woodie：P = (H + L + 2 × 这一段的开) / 4 = 101；R3 = H + 2(P − L)，R4 = R3 + 区间', () => {
    close(levels('woodie'), { P: 101, R1: 112, S1: 92, R2: 121, S2: 81, R3: 132, S3: 72, R4: 152, S4: 52 })
  })

  it('Classic：R3、R4 是 P 加 2 倍、3 倍区间', () => {
    close(levels('classic'), { P: 100, R1: 110, S1: 90, R2: 120, S2: 80, R3: 140, S3: 60, R4: 160, S4: 40 })
  })

  it('DM：按上一段阴阳取 X，P = X / 4，R1 = X / 2 − L，S1 = X / 2 − H；只有这三条', () => {
    // 阳线：X = 2H + L + C = 410
    close(levels('dm'), { P: 102.5, R1: 115, S1: 95 })
    // 开 = 收：X = H + L + 2C = 400
    close(levels('dm', { ...BASE, open: 100 }), { P: 100, R1: 110, S1: 90 })
    // 阴线：X = 2L + H + C = 390
    close(levels('dm', { ...BASE, open: 105 }), { P: 97.5, R1: 105, S1: 85 })
  })

  it('Camarilla：C ± 1.1 × 区间 × 1/12、1/6、1/4、1/2；R5 = H / L × C，S5 = C − (R5 − C)', () => {
    close(levels('camarilla'), {
      P: 100,
      R1: 100 + 22 / 12,
      S1: 100 - 22 / 12,
      R2: 100 + 22 / 6,
      S2: 100 - 22 / 6,
      R3: 105.5,
      S3: 94.5,
      R4: 111,
      S4: 89,
      R5: (110 / 90) * 100,
      S5: 100 - ((110 / 90) * 100 - 100),
    })
  })
})

/** 一根 6 小时柱：UTC 第 day 天第 slot 根。 */
const bar = (day: number, slot: number, open: number, high: number, low: number, close: number): Bar => ({
  time: day * DAY + slot * 6 * HOUR,
  open,
  high,
  low,
  close,
  volume: 1,
})

const run = (id: string, bars: Bar[], inputs: StudyInputs = {}, tick = 0.01) => {
  const def = studyDef(id)!
  return def.compute(bars, resolveInputs(def, inputs), { tick, visible: null })
}

describe('标准枢轴点画在每一段上', () => {
  // 第 1 天四根：开 95、高 110、低 90、收 100；第 2 天开 102；第 3 天一根。
  const bars = [
    bar(1, 0, 95, 100, 92, 98),
    bar(1, 1, 98, 110, 97, 105),
    bar(1, 2, 105, 106, 90, 96),
    bar(1, 3, 96, 101, 94, 100),
    bar(2, 0, 102, 104, 101, 103),
    bar(2, 1, 103, 125, 102, 120),
    bar(3, 0, 120, 121, 119, 120),
  ]

  it('按日分段，用上一天的高低收算，线从这一天第一根画到下一天第一根，最新的一天画到右边；字写名字与价格', () => {
    const lines = run('pivots', bars).marks!.lines!
    const day2 = lines.filter((line) => line.from === 4)
    expect(day2.map((line) => [line.text, line.to, line.price])).toEqual([
      ['P (100.00)', 6, 100],
      ['R1 (110.00)', 6, 110],
      ['S1 (90.00)', 6, 90],
      ['R2 (120.00)', 6, 120],
      ['S2 (80.00)', 6, 80],
      ['R3 (130.00)', 6, 130],
      ['S3 (70.00)', 6, 70],
      ['R4 (140.00)', 6, 140],
      ['S4 (60.00)', 6, 60],
      ['R5 (150.00)', 6, 150],
      ['S5 (50.00)', 6, 50],
    ])
    // 第 3 天用第 2 天（高 125、低 101、收 120）：P = 115.33…，画到右边；第 1 天没有上一天，不画。
    const day3 = lines.filter((line) => line.from === 6)
    expect(day3[0].to).toBeNull()
    expect(day3[0].price).toBeCloseTo((125 + 101 + 120) / 3, 6)
    expect(lines.every((line) => line.from !== 0)).toBe(true)
    expect(lines.every((line) => line.color === '#fb8c00' && line.textSide === 'left')).toBe(true)
  })

  it('一段只有一根时（日线上的日枢轴）线也画满这一段，到下一段第一根', () => {
    const daily = [bar(1, 0, 95, 110, 90, 100), bar(2, 0, 102, 104, 101, 103), bar(3, 0, 103, 105, 100, 104)]
    const lines = run('pivots', daily, { timeframe: '1D' }).marks!.lines!
    expect(lines.filter((line) => line.from === 1).every((line) => line.to === 2)).toBe(true)
    expect(lines.filter((line) => line.from === 2).every((line) => line.to === null)).toBe(true)
  })

  it('换算法价位跟着变；关掉的级别不画；标签、价格可分别关；往回只画几段', () => {
    const camarilla = run('pivots', bars, { type: 'camarilla', showR5: false, showS5: false }).marks!.lines!
    expect(camarilla.filter((line) => line.from === 4).map((line) => line.text)).toEqual([
      'P (100.00)',
      'R1 (101.83)',
      'S1 (98.17)',
      'R2 (103.67)',
      'S2 (96.33)',
      'R3 (105.50)',
      'S3 (94.50)',
      'R4 (111.00)',
      'S4 (89.00)',
    ])
    const plain = run('pivots', bars, { showLabels: false, showPrices: false, back: 1 }).marks!.lines!
    expect(plain.every((line) => line.from === 6 && line.text === undefined)).toBe(true)
    const named = run('pivots', bars, { showPrices: false, labelsPosition: 'right' }).marks!.lines!
    expect([named[0].text, named[0].textSide]).toEqual(['P', 'right'])
  })

  it('周期：周从 UTC 周一起，月按 UTC 月；自动按 K 线周期选（15 分钟及以下按日，日以下按周，日及以上按月）', () => {
    // 1970-01-05 是周一
    expect(periodKey(4 * DAY - 1, '1W')).not.toBe(periodKey(4 * DAY, '1W'))
    expect(periodKey(4 * DAY, '1W')).toBe(periodKey(10 * DAY + 23 * HOUR, '1W'))
    expect(periodKey(Date.UTC(2026, 0, 31), '1M')).not.toBe(periodKey(Date.UTC(2026, 1, 1), '1M'))
    expect(periodKey(Date.UTC(2026, 0, 1), '3M')).toBe(periodKey(Date.UTC(2026, 2, 31), '3M'))
    // 6 小时柱按周：这几天（第 1–3 天，1970-01-02 周五到周日）在同一周，只有一段，不画。
    expect(run('pivots', bars, { timeframe: 'auto' }).marks!.lines).toEqual([])
  })
})

describe('高低点枢轴', () => {
  const series = (highs: number[], lows: number[]) =>
    highs.map((high, index) => bar(0, index, high, high, lows[index], high))

  it('两边各 N 根都更低的高点、都更高的低点标出价格；高点标签在上，低点在下', () => {
    const highs = [1, 3, 2, 5, 4, 3, 6, 2]
    const lows = [0.5, 2, 1, 4, 0.2, 2, 5, 1]
    const shapes = run('pivots-high-low', series(highs, lows), {
      highLeft: 1,
      highRight: 1,
      lowLeft: 1,
      lowRight: 1,
    }).marks!.shapes!
    expect(shapes.map((shape) => [shape.index, shape.position, shape.text])).toEqual([
      [1, 'above', '3.00'],
      [2, 'below', '1.00'],
      [3, 'above', '5.00'],
      [4, 'below', '0.20'],
      [6, 'above', '6.00'],
    ])
    expect(shapes[0]).toMatchObject({ shape: 'label', color: '#ffffff', textColor: '#000000' })
  })

  it('相等的高点：左边可以相等，右边必须严格更低（Pine 的 ta.pivothigh）；右边不够 N 根的还没确认，不标', () => {
    const shapes = run('pivots-high-low', series([1, 3, 3, 1, 4], [0, 0, 0, 0, 0]), {
      highLeft: 1,
      highRight: 1,
      lowLeft: 10,
      lowRight: 10,
    }).marks!.shapes!
    expect(shapes.map((shape) => shape.index)).toEqual([2])
  })

  it('价格的小数位按最小价位实际写出来的位数：0.25 写两位、0.125 写三位、0.01 写两位、1 不写小数', () => {
    const label = (high: number, tick: number) =>
      run(
        'pivots-high-low',
        series([high - 2, high - 1, high, high - 1, high - 2], [0, 0, 0, 0, 0]),
        { highLeft: 2, highRight: 2, lowLeft: 10, lowRight: 10 },
        tick,
      ).marks!.shapes![0].text
    expect(label(100.25, 0.25)).toBe('100.25')
    expect(label(100.125, 0.125)).toBe('100.125')
    expect(label(100.25, 0.01)).toBe('100.25')
    expect(label(101, 1)).toBe('101')
  })
})
