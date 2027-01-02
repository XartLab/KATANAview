// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { loadPineStudies } from './pine'
import { computeStudy, STUDIES, studyDef } from './registry'
import type { StudyEnv } from './types'
import { computeWatchSeries, watchBlock, watchKeys, watchSeries } from './watch-series'

/** 固定种子的随机行情：每次跑都一样。 */
function walk(count: number): Bar[] {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  let price = 100
  return Array.from({ length: count }, (_, index) => {
    const open = price
    price *= 1 + (random() - 0.5) * 0.02
    return {
      time: 1_700_000_100_000 + index * 900_000,
      open,
      high: Math.max(open, price) * (1 + random() * 0.004),
      low: Math.min(open, price) * (1 - random() * 0.004),
      close: price,
      volume: 10 + random() * 100,
    }
  })
}
const BARS = walk(1500)
const allowed = STUDIES.filter((def) => watchBlock(def) === null)
const near = (a: number | null, b: number | null, rate: number) =>
  a === b || (a !== null && b !== null && Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b), 1e-3) * rate)

beforeAll(loadPineStudies)

describe('能设提醒的指标', () => {
  it('常用的都在：均线、RSI、MACD、布林带', () => {
    for (const id of ['sma', 'ema', 'rsi', 'macd', 'bollinger', 'ma2-cross'])
      expect(watchBlock(studyDef(id)!)).toBeNull()
  })

  it('服务能算出同一个数：不读品种规则、现在、可见范围、最小价位', () => {
    const wrong = allowed.flatMap((def) => {
      const read = new Set<string>()
      const env = new Proxy({ tick: 0, visible: null } as StudyEnv, {
        get: (target, key) => (read.add(String(key)), Reflect.get(target, key)),
      })
      const output = computeStudy(def, BARS, {}, env)
      const keys = watchKeys(def, output)
      const some = keys.plots.length + keys.shapes.length > 0
      return some && ['visible', 'market', 'now', 'dayBars', 'tick'].some((key) => read.has(key)) ? [def.id] : []
    })
    expect(wrong.join(' ')).toBe('')
  })

  it('已经收盘的那几根，后面再来 K 线值也不变；会改的标记不给选', () => {
    const wrong = allowed.flatMap((def) => {
      const full = computeStudy(def, BARS, {})
      const keys = watchKeys(def, full)
      return [...keys.plots, ...keys.shapes].flatMap((key) =>
        [640, 901, 1333].some((count) => {
          const part = watchSeries(computeStudy(def, BARS.slice(0, count), {}), key, count)
          const whole = watchSeries(full, key, BARS.length)!
          return part?.some((value, index) => !near(value, whole[index]!, 1e-9))
        })
          ? [`${def.id}.${key}`]
          : [],
      )
    })
    expect(wrong.join(' ')).toBe('')
  })

  it('从哪一根开始载入不影响现在的数', () => {
    const wrong = allowed.flatMap((def) => {
      const skipped = 300
      const full = computeStudy(def, BARS, {})
      const part = computeStudy(def, BARS.slice(skipped), {})
      return full.plots.flatMap(({ key }) => {
        const whole = watchSeries(full, key, BARS.length)!.slice(-50)
        const cut = watchSeries(part, key, BARS.length - skipped)!.slice(-50)
        return whole.some((value, index) => !near(value, cut[index]!, 5e-3)) ? [`${def.id}.${key}`] : []
      })
    })
    expect(wrong.join(' ')).toBe('')
  })

  it('平移过的线按它显示的那根取；没有这条线、不能看的指标是 null', () => {
    const def = studyDef('sma')!
    const output = computeStudy(def, BARS, { length: 5 })
    const key = output.plots[0]!.key
    const shifted = { ...output, plots: [{ ...output.plots[0]!, offset: 2 }] }
    expect(watchSeries(shifted, key, BARS.length)![100]).toBe(output.plots[0]!.values[98])
    expect(watchSeries(output, 'nope', BARS.length)).toBeNull()
    expect(computeWatchSeries(studyDef('delta')!, BARS, {}, 'delta', null)).toBeNull()
  })
})
