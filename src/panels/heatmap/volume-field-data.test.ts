// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { HEAT_TILE_COLUMNS, HeatGrid, type Bar } from '@katanaview/chart'
import { loadVolumeField, type VolumeFieldModule } from '@katanaview/volume-field'
import fc from 'fast-check'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { MIN_PX_PER_LEVEL, followPrice, initialViewport, visibleWindow } from './heatmap-viewport'
import {
  BAR_UNITS,
  COLUMN_LEVELS,
  FieldSeries,
  classifyBar,
  fitPrice,
  fits,
  levelSpan,
  pickStep,
  profileSteps,
  visibleBars,
  writeColumn,
  type FieldParams,
} from './volume-field-data'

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

/** 固定种子的线性同余（跟独立审查的复现脚本 .scratchpad/review/grid.mts 同一个）。 */
const lcg = (seed: number) => {
  let state = seed
  return () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296
}

/** 审查里的 BTC 实测口径：价 98000 起随机游走，每根振幅按周期取（M5 0.4%、H4 2%、D 4%），量 1–1000。 */
function btc(share: number, count = 1000, seed = 7): Bar[] {
  const random = lcg(seed)
  let close = 98_000
  return Array.from({ length: count }, (_, index) => {
    const open = close
    close = open * (1 + (random() - 0.5) * share)
    const high = Math.max(open, close) * (1 + (random() * share) / 4)
    const low = Math.min(open, close) * (1 - (random() * share) / 4)
    return { time: index * 60_000, open, high, low, close, volume: 1 + random() * 1000 }
  })
}

const LADDER_STEP = /^[125]0*$/

/**
 * 挑档的验收：挑出的档在 1-2-5 序列上；每根合法的 K 线经真的 wasm 分摊、写进格子以后逐档加回来等于它的量（不空列、不截断、守恒），
 * 跨的档数不超过一列；铺开以后每档不少于 2 像素、看得见的那些根整根在画面里、最新价在价格跟随不挪的带子里。
 */
function accept(bars: Bar[], tick: number, height: number, span: number) {
  const count = visibleBars(span * BAR_UNITS)
  const step = pickStep(bars, 0, tick, { count, height })
  expect(String(step)).toMatch(LADDER_STEP)
  const levelPrice = tick * step
  expect(fits(bars, 0, levelPrice)).toBe(true)
  const series = new FieldSeries(module, { ...PARAMS, levelPrice })
  series.reset(bars)
  const grid = new HeatGrid(BAR_UNITS, Math.ceil(bars.length / HEAT_TILE_COLUMNS) + 1)
  const unfinished = series.columns.filter((column, index) => !writeColumn(grid, index, column)).length
  let blank = 0
  series.columns.forEach((column, index) => {
    const { volume } = column.bar
    if (levelSpan(column.bar, levelPrice) === null) return expect(column.masses).toHaveLength(0)
    expect(column.masses.length).toBeLessThanOrEqual(COLUMN_LEVELS)
    let drawn = 0
    for (let offset = 0; offset < column.masses.length; offset += 1) drawn += grid.amount(index, column.first + offset)
    if (drawn === 0) blank += 1
    expect(Math.abs(drawn - volume) / volume).toBeLessThan(1e-5)
  })
  expect(blank).toBe(0)
  expect(unfinished).toBe(0)
  const viewport = fitPrice({ ...initialViewport(), span: span * BAR_UNITS }, series, levelPrice, height)
  const shown = bars.slice(-count).filter((bar) => levelSpan(bar, levelPrice) !== null)
  if (shown.length === 0) return step
  expect(viewport.pxPerLevel).toBeGreaterThanOrEqual(MIN_PX_PER_LEVEL)
  const window = visibleWindow(viewport, bars.length * BAR_UNITS, height)
  const slack = 1e-9 * Math.max(1, Math.abs(window.top))
  for (const bar of shown) {
    expect(Math.min(bar.low, bar.high) / levelPrice).toBeGreaterThanOrEqual(window.bottom - slack)
    expect(Math.max(bar.low, bar.high) / levelPrice).toBeLessThanOrEqual(window.top + slack)
  }
  const close = bars.at(-1)!.close / levelPrice
  if (Number.isFinite(close)) expect(followPrice(viewport, close, height, 16)).toBe(viewport)
  return step
}

describe('成交量场：按 K 线挑档（性质）', () => {
  it('审查的 BTC 用例：M5 / H4 / D，面板高 400 与 200，1000 根全画上、量守恒、铺得开', () => {
    const picked: Record<string, number[]> = {}
    for (const [name, share] of [
      ['M5', 0.004],
      ['H4', 0.02],
      ['D', 0.04],
    ] as const) {
      const bars = btc(share)
      picked[name] = [400, 200].map((height) => accept(bars, 0.1, height, 120) * 0.1)
    }
    // 档价（美元）随周期变粗：D 的一根跨 4% 左右，要比 M5 粗两个数量级以上才铺得开。
    expect(picked.M5[0]).toBeLessThan(picked.H4[0])
    expect(picked.H4[0]).toBeLessThan(picked.D[0])
    expect(picked.D[1]).toBeGreaterThanOrEqual(picked.D[0])
  })

  it('任意随机游走（价、最小价位、振幅、跳空、零量、平盘、面板高、可见根数都随机）：每根格数不超一列、不空列、守恒、铺得开', () => {
    fc.assert(
      fc.property(
        fc.record({
          price: fc.double({ min: 0.01, max: 1e6, noNaN: true }),
          digits: fc.integer({ min: 1, max: 6 }),
          share: fc.double({ min: 0, max: 0.3, noNaN: true }),
          count: fc.integer({ min: 1, max: 900 }),
          seed: fc.integer({ min: 0, max: 2 ** 31 }),
          height: fc.integer({ min: 40, max: 1400 }),
          span: fc.integer({ min: 5, max: 3600 }),
        }),
        ({ price, digits, share, count, seed, height, span }) => {
          const random = lcg(seed)
          const tick = 10 ** (Math.floor(Math.log10(price)) - digits)
          let close = price
          const bars: Bar[] = Array.from({ length: count }, (_, index) => {
            const jump = random() < 0.01 ? Math.exp((random() - 0.5) * 1.4) : 1
            const open = close * jump
            close = Math.max(tick, open * (1 + (random() - 0.5) * share))
            const flat = random() < 0.02
            const high = flat ? open : Math.max(open, close) * (1 + (random() * share) / 2)
            const low = flat ? open : Math.min(open, close) * (1 - (random() * share) / 2)
            const volume = random() < 0.05 ? 0 : 1 + random() * 1e6
            return { time: index, open, high, low, close: flat ? open : close, volume }
          })
          accept(bars, tick, height, span)
        },
      ),
      { numRuns: 60 },
    )
  })

  it('任意形状（每根的价位互不相干，一段里高低差能很大）：照样不超一列、不超瓦片、守恒、铺得开', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            low: fc.double({ min: 1, max: 1e5, noNaN: true }),
            width: fc.double({ min: 0, max: 5e4, noNaN: true }),
            body: fc.tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true })),
            // 0 是零量；正的从 1e-3 起：格子是 Float32，比它最小的正规数还小的量存不进去。
            volume: fc.oneof(fc.constant(0), fc.double({ min: 1e-3, max: 1e9, noNaN: true })),
          }),
          { minLength: 1, maxLength: 600 },
        ),
        fc.integer({ min: 40, max: 1400 }),
        fc.integer({ min: 5, max: 3600 }),
        (shapes, height, span) => {
          const bars = shapes.map(({ low, width, body, volume }, index) => ({
            time: index,
            low,
            high: low + width,
            open: low + width * body[0],
            close: low + width * body[1],
            volume,
          }))
          accept(bars, 0.01, height, span)
        },
      ),
      { numRuns: 40 },
    )
  })

  it('不低于给的下限（换档只往粗里换）；没有合法的根时是 1', () => {
    const bars = btc(0.004, 300)
    const free = pickStep(bars, 0, 0.1, null)
    expect(pickStep(bars, 0, 0.1, null, free * 5)).toBe(free * 5)
    expect(pickStep([], 0, 0.1, null)).toBe(1)
    expect(pickStep([{ ...bars[0], volume: 0 }], 0, 0.1, null)).toBe(1)
  })
})

/** 只用前两条下界（不带铺开）挑档、起点（根序号）随机，写进格子：每根的量都逐档加回来，writeColumn 都说画全了。 */
function placed(bars: Bar[], origin: number, tick: number) {
  const levelPrice = tick * pickStep(bars, origin, tick, null)
  const series = new FieldSeries(module, { ...PARAMS, levelPrice })
  series.reset(bars)
  const grid = new HeatGrid(BAR_UNITS, Math.ceil(bars.length / HEAT_TILE_COLUMNS) + 2)
  const results = series.columns.map((column, index) => writeColumn(grid, origin + index, column))
  series.columns.forEach((column, index) => {
    if (column.masses.length === 0) return
    let drawn = 0
    for (let offset = 0; offset < column.masses.length; offset += 1)
      drawn += grid.amount(origin + index, column.first + offset)
    expect(Math.abs(drawn - column.bar.volume) / column.bar.volume).toBeLessThan(1e-5)
  })
  expect(results.every(Boolean)).toBe(true)
  series.dispose()
}

describe('成交量场：挑档的前两条下界单独起作用（不带铺开）', () => {
  it('任意形状、根序号起点在 ±2000 里随机：量都画上', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            low: fc.double({ min: 1, max: 1e5, noNaN: true }),
            width: fc.double({ min: 0, max: 5e4, noNaN: true }),
            volume: fc.double({ min: 1e-3, max: 1e9, noNaN: true }),
          }),
          { minLength: 1, maxLength: 400 },
        ),
        fc.integer({ min: -2000, max: 2000 }),
        (shapes, origin) => {
          const bars = shapes.map(({ low, width, volume }, time) => ({
            time,
            low,
            high: low + width,
            open: low,
            close: low + width,
            volume,
          }))
          placed(bars, origin, 0.01)
        },
      ),
      { numRuns: 60 },
    )
  })

  it('单边走、每根都窄（第 2 条起决定作用），起点随机：量都画上', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 31 }),
        fc.integer({ min: -2000, max: 2000 }),
        fc.integer({ min: 129, max: 600 }),
        (seed, origin, count) => {
          const random = lcg(seed)
          let close = 1000
          const bars: Bar[] = Array.from({ length: count }, (_, time) => {
            const open = close
            close = open * (1 + 0.004 + (random() - 0.5) * 0.002)
            return {
              time,
              open,
              close,
              high: Math.max(open, close) * 1.0002,
              low: Math.min(open, close) * 0.9998,
              volume: 1 + random(),
            }
          })
          placed(bars, origin, 0.01)
        },
      ),
      { numRuns: 60 },
    )
  })

  it('一列正好 256 档（偶数、奇数的首格，正负）：一档不丢', () => {
    for (const first of [-3, -2, 0, 1, 2, 999, 1000]) {
      const grid = new HeatGrid(BAR_UNITS, 2)
      const column = {
        bar: btc(0.004, 1)[0],
        first,
        masses: new Float64Array(COLUMN_LEVELS).fill(1),
        levels: COLUMN_LEVELS,
      }
      expect(writeColumn(grid, 0, { ...column, poc: null, valueArea: null })).toBe(true)
      let drawn = 0
      for (let level = first; level < first + COLUMN_LEVELS; level += 1) drawn += grid.amount(0, level)
      expect(drawn).toBe(COLUMN_LEVELS)
    }
  })
})

describe('成交量场：writeColumn 说的「画全了」跟格子里实际的一致', () => {
  /** 独立核对：逐根把格子里的量加起来跟这一根的量比，不到九成九九的就是没画全。 */
  function audit(bars: Bar[], levelPrice: number) {
    const series = new FieldSeries(module, { ...PARAMS, levelPrice })
    series.reset(bars)
    const grid = new HeatGrid(BAR_UNITS, Math.ceil(bars.length / HEAT_TILE_COLUMNS) + 2)
    const said = series.columns.reduce((count, column, index) => count + (writeColumn(grid, index, column) ? 0 : 1), 0)
    let actual = 0
    series.columns.forEach((column, index) => {
      if (column.levels === 0) return
      const span = levelSpan(column.bar, levelPrice)!
      let drawn = 0
      for (let level = span[0]; level <= span[1]; level += 1) drawn += grid.amount(index, level)
      if (drawn < column.bar.volume * 0.999) actual += 1
    })
    series.dispose()
    return { said, actual }
  }

  it('手选 1 美元、M1 单边走：一段 128 根走过 1536 档，超出瓦片的根也数上', () => {
    const bars: Bar[] = Array.from({ length: 600 }, (_, k) => {
      const open = 98_000 + k * 15
      return { time: k, open, close: open + 15, high: open + 18, low: open - 3, volume: 100 }
    })
    const { said, actual } = audit(bars, 1)
    expect(fits(bars, 0, 1)).toBe(false)
    expect(actual).toBeGreaterThan(0)
    expect(said).toBe(actual)
  })

  it('手选 1 美元的 D：比一列宽的、上游整根拒收的、走太远的都数上', () => {
    const bars = btc(0.04, 1000)
    const { said, actual } = audit(bars, 1)
    expect(actual).toBeGreaterThan(500)
    expect(said).toBe(actual)
  })

  it('自动挑的档一根都不缺', () => {
    for (const share of [0.004, 0.04]) {
      const bars = btc(share, 600)
      const { said, actual } = audit(bars, 0.1 * pickStep(bars, 0, 0.1, null))
      expect([said, actual]).toEqual([0, 0])
    }
  })
})

describe('成交量场：空根、上限与出错', () => {
  it('零量的根不建瓦片、不占瓦片名额；实时那根换成零量时这一列清空', () => {
    const series = new FieldSeries(module, { ...PARAMS, levelPrice: 10 })
    series.reset(btc(0.004, 3))
    const grid = new HeatGrid(BAR_UNITS, 4)
    series.columns.forEach((column, index) => writeColumn(grid, index, column))
    const tiles = grid.allTiles().map((tile) => tile.base)
    const last = series.columns[2].bar
    series.update({ ...last, time: last.time + 60_000, volume: 0 })
    writeColumn(grid, 3, series.at(3)!)
    expect(grid.allTiles().map((tile) => tile.base)).toEqual(tiles)
    series.update({ ...last, volume: 0 })
    expect(series.update({ ...last, time: last.time + 60_000, volume: 0 })).toBe(3)
    const replaced = { ...series.columns[2], masses: new Float64Array(), levels: 0 }
    writeColumn(grid, 2, replaced)
    expect(grid.allTiles().map((tile) => tile.base)).toEqual(tiles)
    for (let level = series.columns[2].first; level < series.columns[2].first + 50; level += 1)
      expect(grid.amount(2, level)).toBe(0)
  })

  it('超过上限丢最老的，根序号接着往后数', () => {
    const bars = btc(0.004, 15)
    const series = new FieldSeries(module, { ...PARAMS, levelPrice: 10 }, 10)
    series.reset(bars.slice(0, 12))
    expect([series.firstIndex, series.lastIndex]).toEqual([0, 9])
    expect(series.at(0)!.bar).toBe(bars[2])
    for (const bar of bars.slice(12)) series.update(bar)
    expect(series.columns).toHaveLength(10)
    expect([series.firstIndex, series.lastIndex]).toEqual([3, 12])
    expect(series.at(12)!.bar).toBe(bars[14])
  })

  it('wasm 出错不往外抛：这一根当空根进窗口，之后跟推零量的根逐位一样', () => {
    const bars = btc(0.004, 60)
    const bad = bars[30]
    const faulty: VolumeFieldModule = {
      create(options) {
        const engine = module.create(options)!
        return {
          push(bar, replace) {
            if (bar.time === bad.time && bar.volume > 0) throw new WebAssembly.RuntimeError('unreachable')
            return engine.push(bar, replace)
          },
          dispose: () => engine.dispose(),
        }
      },
    }
    const params = { ...PARAMS, levelPrice: 10 }
    const streamed = new FieldSeries(faulty, params)
    const direct = new FieldSeries(module, params)
    streamed.reset([])
    direct.reset([])
    for (const bar of bars) {
      expect(() => streamed.update(bar)).not.toThrow()
      direct.update(bar === bad ? { ...bar, volume: 0 } : bar)
    }
    expect(streamed.at(30)!.bar).toBe(bad)
    expect(streamed.at(30)!.masses).toHaveLength(0)
    streamed.columns.forEach((column, index) => {
      const want = direct.columns[index]
      expect([column.first, [...column.masses], column.poc, column.valueArea]).toEqual([
        want.first,
        [...want.masses],
        want.poc,
        want.valueArea,
      ])
    })
  })
})
