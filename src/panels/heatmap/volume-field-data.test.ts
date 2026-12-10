// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { HeatGrid, type Bar } from '@katanaview/chart'
import { loadVolumeField, type VolumeFieldModule } from '@katanaview/volume-field'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { BAR_UNITS, FieldSeries, classifyBar, profileSteps, writeColumn, type FieldParams } from './volume-field-data'

// 成交量场（#2819）的数学 / 性质验收：用仓库里提交的那份 wasm（跟画图 Worker 加载的是同一个文件）。

let module: VolumeFieldModule
beforeAll(async () => {
  module = await loadVolumeField(
    readFileSync(new URL('../../../packages/volume-field/wasm/volume_field.wasm', import.meta.url)),
  )
})

const PARAMS: FieldParams = { levelPrice: 0.5, wickWeight: 0.5, window: 40, valueArea: 0.7 }

/** 固定种子的随机游走 K 线：哪台机器上都是同一份；每 17 根有一根零量。 */
function walk(count: number, seed = 7, start = 1.8e12): Bar[] {
  let state = seed
  const random = () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296
  let close = 100
  return Array.from({ length: count }, (_, index) => {
    const open = close
    close = Math.max(1, open * (1 + (random() - 0.5) * 0.04))
    const high = Math.max(open, close) * (1 + random() * 0.01)
    const low = Math.min(open, close) * (1 - random() * 0.01)
    const volume = index % 17 === 0 ? 0 : Math.round(random() * 1e6)
    return { time: start + index * 60_000, open, high, low, close, volume }
  })
}

const sum = (values: ArrayLike<number>) => Array.from(values).reduce((total, value) => total + value, 0)
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))

/** 照规则直接算（不经 wasm）：窗口里各根的分摊逐档相加，POC 取量最大、并列取价低；价值区从 POC 起每次并入相邻量大的一格、并列取上面。 */
function direct(columns: FieldSeries['columns'], end: number, window: number, fraction: number) {
  const total = new Map<number, number>()
  for (const column of columns.slice(Math.max(0, end - window + 1), end + 1))
    column.masses.forEach((mass, offset) => {
      const level = column.first + offset
      total.set(level, (total.get(level) ?? 0) + mass)
    })
  const levels = [...total.keys()].sort((a, b) => a - b)
  if (levels.length === 0) return { poc: null, valueArea: null }
  const at = (level: number) => total.get(level) ?? 0
  let poc: number | null = null
  for (const level of levels) if (at(level) > 0 && (poc === null || at(level) > at(poc))) poc = level
  if (poc === null) return { poc: null, valueArea: null }
  const [lowest, highest] = [levels[0], levels.at(-1)!]
  const target = sum([...total.values()]) * fraction
  let [low, high, covered] = [poc, poc, at(poc)]
  while (covered < target && (low > lowest || high < highest)) {
    const below = low > lowest ? at(low - 1) : null
    const above = high < highest ? at(high + 1) : null
    if (below !== null && (above === null || below > above)) covered += at(--low)
    else covered += at(++high)
  }
  return { poc, valueArea: [low, high] as const }
}

describe('成交量场：数学与性质', () => {
  it('每列分摊后的总量等于这根的成交量（写进格子后逐档加回来也相等）；零量的根是空列', () => {
    const bars = walk(600)
    for (const params of [PARAMS, { ...PARAMS, levelPrice: 0.05, wickWeight: 0 }, { ...PARAMS, wickWeight: 1 }]) {
      const series = new FieldSeries(module, params)
      series.reset(bars)
      const grid = new HeatGrid(BAR_UNITS, 8)
      expect(series.columns).toHaveLength(bars.length)
      series.columns.forEach((column, index) => {
        if (bars[index].volume === 0) return expect(column.masses).toHaveLength(0)
        expect(near(sum(column.masses), bars[index].volume)).toBe(true)
        expect(column.masses.every((mass) => mass >= 0)).toBe(true)
        if (index >= series.columns.length - 8 * 128) {
          writeColumn(grid, index, column)
          let drawn = 0
          for (let level = column.first; level < column.first + column.masses.length; level += 1)
            drawn += grid.amount(index, level)
          // 格子是 Float32：逐档存进去再加回来，相对误差在单精度量级。
          expect(Math.abs(drawn - bars[index].volume) / bars[index].volume).toBeLessThan(1e-6)
        }
      })
    }
  })

  it('格子按绝对价位划，以档价为中心：一根平盘落在 round(价 ÷ 档价) 那一档', () => {
    const series = new FieldSeries(module, PARAMS)
    series.reset([{ time: 0, open: 100.4, high: 100.4, low: 100.4, close: 100.4, volume: 5 }])
    expect(series.columns[0].first).toBe(Math.round(100.4 / 0.5))
    expect([...series.columns[0].masses]).toEqual([5])
  })

  it('往前补历史：已算的列（分摊与根序号）逐位不变；窗口原来就满的根，剖面也不变', () => {
    const bars = walk(500, 3)
    const cut = 200
    const series = new FieldSeries(module, PARAMS)
    series.reset(bars.slice(cut))
    const before = series.columns.map((column) => ({ ...column }))
    expect(series.prepend(bars.slice(0, cut))).toBe(cut)
    expect(series.firstIndex).toBe(-cut)
    before.forEach((column, index) => {
      const after = series.at(index)!
      expect(after.bar).toBe(column.bar)
      expect(after.first).toBe(column.first)
      expect([...after.masses]).toEqual([...column.masses])
      if (index >= PARAMS.window - 1) {
        expect(after.poc).toBe(column.poc)
        expect(after.valueArea).toEqual(column.valueArea)
      }
    })
    // 补进来的那一段跟一次取全的一样。
    const whole = new FieldSeries(module, PARAMS)
    whole.reset(bars)
    series.columns.forEach((column, offset) => expect([...column.masses]).toEqual([...whole.columns[offset].masses]))
    // 不比现有第一根早的不收。
    expect(series.prepend(bars.slice(cut, cut + 5))).toBe(0)
  })

  it('实时替换最后一根 = 直接推最终那根；只动最后一列，前面的列还是原来那个对象', () => {
    const bars = walk(300, 9)
    const streamed = new FieldSeries(module, PARAMS)
    const direct = new FieldSeries(module, PARAMS)
    streamed.reset([])
    direct.reset([])
    for (const bar of bars) {
      const previous = streamed.columns.slice()
      const early = {
        ...bar,
        high: Math.max(bar.open, bar.close),
        low: Math.min(bar.open, bar.close),
        volume: bar.volume * 0.3,
      }
      expect(streamed.update(early)).toBe(streamed.lastIndex)
      expect(streamed.update({ ...early, close: (early.close + bar.close) / 2 })).toBe(streamed.lastIndex)
      streamed.update(bar)
      direct.update(bar)
      const [a, b] = [streamed.columns.at(-1)!, direct.columns.at(-1)!]
      expect([a.first, [...a.masses], a.poc, a.valueArea]).toEqual([b.first, [...b.masses], b.poc, b.valueArea])
      previous.forEach((column, index) => expect(streamed.columns[index]).toBe(column))
    }
    expect(streamed.columns).toHaveLength(bars.length)
    // 比最后一根旧的不收。
    expect(streamed.update(bars[10])).toBeNull()
    expect(classifyBar(bars[5], bars[4])).toBe('stale')
  })

  it('POC 与价值区跟直接算的一致（每一根的滚动剖面）', () => {
    const bars = walk(400, 5)
    for (const params of [PARAMS, { ...PARAMS, window: 7, valueArea: 0.5 }, { ...PARAMS, window: 1, valueArea: 1 }]) {
      const series = new FieldSeries(module, params)
      series.reset(bars)
      let compared = 0
      series.columns.forEach((column, index) => {
        const want = direct(series.columns, index, params.window, params.valueArea)
        expect({ poc: column.poc, valueArea: column.valueArea }).toEqual(want)
        if (want.poc !== null) compared += 1
      })
      expect(compared).toBeGreaterThan(300)
    }
  })

  it('坏数据（NaN、无穷、负量、开收越界、高低颠倒）不崩：量不合法的是空列，价越界的照样守恒', () => {
    const bad: Bar[] = [
      { time: 1, open: Number.NaN, high: 10, low: 9, close: 9.5, volume: 10 },
      { time: 2, open: 9, high: 10, low: 9, close: 9.5, volume: Number.POSITIVE_INFINITY },
      { time: 3, open: 9, high: 10, low: 9, close: 9.5, volume: -5 },
      { time: 4, open: 9, high: 10, low: 9, close: 9.5, volume: Number.NaN },
      { time: 5, open: 12, high: 10, low: 9, close: 7, volume: 30 },
      { time: 6, open: 9.5, high: 9, low: 10, close: 9.5, volume: 8 },
    ]
    const series = new FieldSeries(module, PARAMS)
    expect(() => series.reset(bad)).not.toThrow()
    const totals = series.columns.map((column) => sum(column.masses))
    expect(totals.slice(0, 4)).toEqual([0, 0, 0, 0])
    expect(near(totals[4], 30)).toBe(true)
    expect(near(totals[5], 8)).toBe(true)
    const grid = new HeatGrid(BAR_UNITS, 4)
    series.columns.forEach((column, index) => writeColumn(grid, index, column))
    expect(profileSteps(series, 0, 6 * BAR_UNITS).length).toBeGreaterThan(0)
    // 第一根就坏：剖面没有量，POC 是 null。
    expect(series.columns[0].poc).toBeNull()
  })

  it('剖面阶梯：每根一段，相邻相同的并成一段，只取看得见的那几根', () => {
    const series = new FieldSeries(module, { ...PARAMS, window: 1000 })
    series.reset(walk(50, 11))
    const steps = profileSteps(series, 10 * BAR_UNITS, 20.5 * BAR_UNITS)
    expect(steps[0].from).toBe(10 * BAR_UNITS)
    expect(steps.at(-1)!.to).toBe(22 * BAR_UNITS)
    for (const step of steps) {
      const index = step.from / BAR_UNITS
      const column = series.at(index)!
      expect(step.levels).toEqual([column.poc, column.valueArea?.[1] ?? null, column.valueArea?.[0] ?? null])
    }
  })
})
