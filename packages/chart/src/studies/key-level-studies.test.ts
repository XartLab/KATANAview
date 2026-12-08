// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import fixture from './fixtures/key-levels-tsp.json'
import { KEY_LEVELS, keyLevelMarks, LABEL_GAP } from './key-level-studies'
import { computeKeyLevels } from './key-levels'
import { computeStudy, studyDef } from './registry'

// 价位组指标怎么画：用 key-levels.test.ts 的金样例日 K（320 根，TSP 的 Python 在它上面给出的价位见那个测试）。
// 价位的数对不对在那边查；这里查：哪些组默认开、开关让线数随之变、通道画成曲线、同价合并、字的稀疏。

const rows = (fixture as unknown as Record<string, { bars: (number | null)[][] }>).long_turnover.bars
const bars: Bar[] = rows.map(([open, high, low, close, volume], index) => ({
  time: Date.UTC(2026, 0, 1) + index * 86_400_000,
  open: open!,
  high: high!,
  low: low!,
  close: close!,
  volume: volume!,
}))
const env = { tick: 0.01, visible: null }
const lines = (given: Record<string, boolean | number> = {}) =>
  computeStudy(KEY_LEVELS, bars, given, env).marks?.lines ?? []

describe('关键价位组指标', () => {
  it('在注册表里，默认只开成交密集区、枢轴点、前高前低三组', () => {
    expect(studyDef('key-levels')).toBe(KEY_LEVELS)
    const defaults = KEY_LEVELS.inputs
      .filter((input) => input.type === 'bool' && input.default)
      .map((input) => input.key)
    expect(defaults).toEqual(['showSr', 'showPivot', 'showExtreme'])
  })

  // 手算（金样例 long_turnover，TSP 输出）：成交密集区 3 个价（21.86、21.59、19.19）；枢轴点档位 1 只画 P、R1、S1 三个（22.96、23.53、22.58）；
  // 前高前低 60 日新高 23.33 与 250 日新高 23.33 同价合成一条，另 60 日新低 16.87、250 日新低 14.66、前低 20.82、18.17 四个。共 3 + 3 + 5 = 11 条。
  it('默认画 11 条水平线，枢轴点档位加到 3 之后多 4 条', () => {
    expect(lines()).toHaveLength(11)
    expect(lines({ pivotRank: 3 })).toHaveLength(15)
  })

  it('开关一组，线数随之变；关掉的组一条线也不画', () => {
    const base = lines().length
    // 手算：斐波那契 5 个价（21.45 … 17.07），整数关口 1 个（25）、缺口 2 个（21.29、19.45），跟默认三组的价都不同。
    expect(lines({ showFib: true })).toHaveLength(base + 5)
    expect(lines({ showRound: true })).toHaveLength(base + 1)
    expect(lines({ showGap: true })).toHaveLength(base + 2)
    expect(lines({ showSr: false, showPivot: false, showExtreme: false })).toHaveLength(0)
  })

  it('通道组画成曲线，不画横线；最新值在价格轴上标出', () => {
    const out = computeStudy(
      KEY_LEVELS,
      bars,
      { showSr: false, showPivot: false, showExtreme: false, showBoll: true, showKeltnerS: true, showAtr: true },
      env,
    )
    expect(out.marks?.lines ?? []).toHaveLength(0)
    expect(out.plots.map((plot) => plot.key)).toEqual([
      'boll-upper',
      'boll-basis',
      'boll-lower',
      'keltner-s-upper',
      'keltner-s-lower',
      'atr-upper',
      'atr-lower',
    ])
    // 曲线的最新值就是价位表里的价（TSP 的 levels 与 series 同源）：布林上轨 23.18、下轨 20.18、中轨 21.68。
    const last = (key: string) => out.plots.find((plot) => plot.key === key)!.values.at(-1)!
    expect(last('boll-upper')).toBeCloseTo(23.18, 2)
    expect(last('boll-lower')).toBeCloseTo(20.18, 2)
    expect(last('boll-basis')).toBeCloseTo(21.68, 2)
    // 布林要 20 根才有值：前 19 根是 null。
    expect(out.plots[0].values.slice(0, 19).every((value) => value === null)).toBe(true)
    expect(out.marks?.edges?.length).toBe(3 + 2 + 4)
  })

  it('同一个价上的几条合成一条，字用「 · 」连起来', () => {
    const merged = lines().filter((line) => line.text?.includes('·'))
    expect(merged.length).toBeGreaterThan(0)
    // 60 日新高与 250 日新高都是 23.33：只画一条，两个名字都在字里。
    const high = lines().find((line) => Math.abs(line.price - 23.33) < 1e-9)!
    expect(high.text ?? '').toMatch(/60D high/)
    expect(high.text ?? '').toMatch(/250D high/)
    expect(lines().filter((line) => Math.abs(line.price - 23.33) < 1e-9)).toHaveLength(1)
  })

  it('字稀疏：两条写了字的线至少隔 LABEL_GAP，被让掉字的线照画', () => {
    const all = lines({ showFib: true, showRound: true, showGap: true, pivotRank: 3 })
    const texted = all.filter((line) => line.text).map((line) => line.price)
    const close = bars.at(-1)!.close
    for (const a of texted)
      for (const b of texted) if (a !== b) expect(Math.abs(a - b) / close).toBeGreaterThanOrEqual(LABEL_GAP)
    expect(texted.length).toBeLessThan(all.length)
  })

  it('线型随强度：强实线、中虚线、弱点线', () => {
    const all = lines({ showRound: true, showFib: true })
    const levels = Object.values(computeKeyLevels(bars)).flat()
    const strong = levels.find((level) => level.id === 'poc')!
    const poc = all.find((line) => Math.abs(line.price - strong.value) < 1e-9)!
    expect(poc.dash).toBeUndefined()
    const round = all.find((line) => Math.abs(line.price - 25) < 1e-9)!
    expect(round.dash).toBe('dotted')
    expect(all.some((line) => line.dash === 'dashed')).toBe(true)
  })

  it('每条线有自己的 id（价格取到最小价位），指针能命中它、右键用它的价挂告警', () => {
    const all = lines({ showFib: true, pivotRank: 3 })
    const ids = all.map((line) => line.id)
    expect(ids.every((id) => id !== undefined)).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
    for (const line of all) expect(line.id).toBe(`level:${line.price.toFixed(2)}`)
  })

  it('没有日 K 时什么也不画', () => {
    const out = keyLevelMarks([], {}, { tick: 0.01 })
    expect(out.plots).toEqual([])
    expect(out.marks).toBeUndefined()
  })
})
