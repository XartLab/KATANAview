// SPDX-License-Identifier: AGPL-3.0-only
import { HEAT_ROWS, HEAT_TILE_COLUMNS, type Bar, type HeatGrid } from '@katanaview/chart'
import type { VolumeFieldEngine, VolumeFieldModule } from '@katanaview/volume-field'
import type { LevelStep } from './heatmap-lines'
import { FOLLOW_BAND, MAX_PX_PER_LEVEL, MIN_PX_PER_LEVEL, NOW_AT, clamp, type Viewport } from './heatmap-viewport'

// 成交量场（#2819）的数据：逐根分摊成列、写进 HeatGrid、按 K 线挑档价与铺开价格。纯数据；原理与推导见 packages/volume-field/README.md。

/** 视图时间里一根占多少单位：借挂单视图按毫秒定的缩放范围，默认 120 根、最少 5 根、最多 3600 根。 */
export const BAR_UNITS = 1000

/** 一列能存几档（HeatGrid 每列存中心上下各 128 档，中心取整后连续 256 档都放得下）。 */
export const COLUMN_LEVELS = HEAT_ROWS
/** 一段 HEAT_TILE_COLUMNS 根里最高档减最低档最多多少：这样一段最多落在 8 块瓦片里。 */
export const SPAN_LEVELS = 1536
/** 格子序号超过 2^53 时上游当坏价。 */
const EXACT_INDEX = 2 ** 53
/** 铺开时看得见那些根的高低占画面高度的多少。 */
const FIT_SHARE = 0.85
/** 铺开时最新价离中间不超过半屏的这个比例：比价格跟随的带子窄一成，跟随就不会接着挪。 */
const FIT_BAND = FOLLOW_BAND * 0.9
const LADDER = [1, 2, 5]

export type FieldParams = {
  /** 一档多少钱（最小变动价位 × 合并档位）= 格宽。 */
  levelPrice: number
  wickWeight: number
  window: number
  valueArea: number
}

/** 一根算完的结果：它自己的分摊（从 first 档起依次是 masses）、它在这个档价下跨几档（空根是 0），与推到这一根时的剖面。 */
export type FieldColumn = {
  bar: Bar
  first: number
  masses: Float64Array
  levels: number
  poc: number | null
  valueArea: readonly [low: number, high: number] | null
}

/** 实时这一根怎么进来：新的一根、换掉最后一根、比最后一根还旧（丢掉）。 */
export type BarChange = 'push' | 'replace' | 'stale'

export function classifyBar(last: Bar | undefined, bar: Bar): BarChange {
  if (!last || bar.time > last.time) return 'push'
  return bar.time === last.time ? 'replace' : 'stale'
}

/** 按开盘时间升序、同一时间只留最后一根（数据源偶尔会给重复的）。 */
export function ascending(bars: readonly Bar[]): Bar[] {
  const sorted = [...bars].sort((a, b) => a.time - b.time)
  return sorted.filter((bar, index) => sorted[index + 1]?.time !== bar.time)
}

/**
 * 一根在档价 levelPrice 下从第几档到第几档，跟上游 spread 用同一套浮点运算（价格先加半档）。
 * 量或价不合法、格子序号超出 2^53 的是 null（上游给空根）；不管上游的 4096 格上限。
 */
export function levelSpan(bar: Bar, levelPrice: number): readonly [first: number, last: number] | null {
  if (!(Number.isFinite(bar.volume) && bar.volume > 0)) return null
  if (![bar.open, bar.high, bar.low, bar.close].every(Number.isFinite)) return null
  const half = levelPrice / 2
  const low = Math.min(bar.low + half, bar.high + half)
  const high = Math.max(bar.low + half, bar.high + half)
  if (Math.abs(low / levelPrice) >= EXACT_INDEX || Math.abs(high / levelPrice) >= EXACT_INDEX) return null
  if (high <= low) {
    const at = Math.floor(clamp(bar.close + half, low, high) / levelPrice)
    return [at, at]
  }
  const first = Math.floor(low / levelPrice)
  let last = Math.floor(high / levelPrice)
  if (last > first && last * levelPrice >= high) last -= 1
  return [first, last]
}

/** 每根都落在一列里（不超过 COLUMN_LEVELS 档），每段的高低差不超过 SPAN_LEVELS 档。bars[k] 的根序号是 origin + k。 */
export function fits(bars: readonly Bar[], origin: number, levelPrice: number): boolean {
  const spans = new Map<number, [number, number]>()
  for (let k = 0; k < bars.length; k += 1) {
    const span = levelSpan(bars[k], levelPrice)
    if (!span) continue
    if (span[1] - span[0] + 1 > COLUMN_LEVELS) return false
    const key = Math.floor((origin + k) / HEAT_TILE_COLUMNS)
    const range = spans.get(key)
    if (!range) spans.set(key, [span[0], span[1]])
    else {
      range[0] = Math.min(range[0], span[0])
      range[1] = Math.max(range[1], span[1])
      if (range[1] - range[0] > SPAN_LEVELS) return false
    }
  }
  return true
}

const validRange = (bar: Bar) =>
  Number.isFinite(bar.volume) && bar.volume > 0 && Number.isFinite(bar.low) && Number.isFinite(bar.high)

/**
 * 铺开时画面要容下的价格跨度：bars 的最低到最高，且最后一根的收盘价落在价格跟随不挪的带子里，再按 FIT_SHARE 留白。
 * 没有合法的根时是 null。
 */
export function fitSpan(bars: readonly Bar[]): { low: number; high: number; span: number } | null {
  let low = Infinity
  let high = -Infinity
  for (const bar of bars) {
    if (!validRange(bar)) continue
    low = Math.min(low, bar.low, bar.high)
    high = Math.max(high, bar.low, bar.high)
  }
  if (low > high) return null
  const close = bars.at(-1)?.close
  const reach = close !== undefined && Number.isFinite(close) ? Math.max(high - close, close - low, 0) : 0
  return { low, high, span: Math.max(high - low, reach / (0.5 + FIT_BAND / 2)) / FIT_SHARE }
}

/** 跟随实时时画面里有几根（span 是视图宽度，「现在」在 NOW_AT 处）。 */
export const visibleBars = (span: number) => Math.max(1, Math.round((span / BAR_UNITS) * NOW_AT))

/** 1-2-5 序列里不小于 value 的最小一档（至少 1）。 */
function ladderAtLeast(value: number): number {
  if (!(value > 1)) return 1
  let scale = 10 ** Math.floor(Math.log10(value))
  for (;;) {
    for (const step of LADDER) if (step * scale >= value) return step * scale
    scale *= 10
  }
}

const nextLadder = (step: number) => ladderAtLeast(step * 1.5)

/**
 * 按 K 线挑合并档位（最小价位 tick 的倍数，1-2-5 序列）：不小于 floor、满足下面三条下界的最小一档（推导见 README）。
 * 1. 每根落在一列里：档价 ≥ 最宽一根的高低差 ÷ (COLUMN_LEVELS − 2)；
 * 2. 每段的高低差落在 8 块瓦片里：档价 ≥ 最宽一段的高低差 ÷ (SPAN_LEVELS − 1)；
 * 3. 给了 fit 时，最后 fit.count 根铺开后每档不少于 MIN_PX_PER_LEVEL 像素：档价 ≥ MIN_PX_PER_LEVEL × fitSpan ÷ fit.height。
 * 选出来以后再用 fits 逐根核一遍（浮点误差万一越界就往上换一档）。
 */
export function pickStep(
  bars: readonly Bar[],
  origin: number,
  tick: number,
  fit: { count: number; height: number } | null,
  floor = 1,
): number {
  let widest = 0
  const spans = new Map<number, [number, number]>()
  bars.forEach((bar, k) => {
    if (!validRange(bar)) return
    const low = Math.min(bar.low, bar.high)
    const high = Math.max(bar.low, bar.high)
    widest = Math.max(widest, high - low)
    const key = Math.floor((origin + k) / HEAT_TILE_COLUMNS)
    const range = spans.get(key)
    if (!range) spans.set(key, [low, high])
    else spans.set(key, [Math.min(range[0], low), Math.max(range[1], high)])
  })
  let need = widest / (COLUMN_LEVELS - 2)
  for (const [low, high] of spans.values()) need = Math.max(need, (high - low) / (SPAN_LEVELS - 1))
  const shown = fit && fit.height > 0 ? fitSpan(bars.slice(-fit.count)) : null
  if (shown) need = Math.max(need, (MIN_PX_PER_LEVEL * shown.span) / fit!.height)
  let step = ladderAtLeast(Math.max(floor, need / tick))
  for (let tries = 0; tries < 6 && !fits(bars, origin, tick * step); tries += 1) step = nextLadder(step)
  return Number.isFinite(tick * step) ? step : floor
}

/**
 * 第一次有数据时的价格范围：跟随实时时画面里那些根铺满画面的 FIT_SHARE，最新价落在价格跟随不挪的带子里（fitSpan）。
 * 没有合法的根时原样交回。
 */
export function fitPrice(viewport: Viewport, series: FieldSeries, levelPrice: number, height: number): Viewport {
  if (series.columns.length === 0 || height <= 0) return viewport
  const bars = series.columns.slice(-visibleBars(viewport.span)).map((column) => column.bar)
  const shown = fitSpan(bars)
  if (!shown) return viewport
  const pxPerLevel = clamp(height / Math.max(1, shown.span / levelPrice), MIN_PX_PER_LEVEL, MAX_PX_PER_LEVEL)
  const levels = height / pxPerLevel
  const [low, high] = [shown.low / levelPrice, shown.high / levelPrice]
  const close = bars.at(-1)!.close / levelPrice
  const band = (levels * FIT_BAND) / 2
  const near = Number.isFinite(close) ? ([close - band, close + band] as const) : ([-Infinity, Infinity] as const)
  const from = Math.max(high - levels / 2, near[0])
  const to = Math.min(low + levels / 2, near[1])
  // 放不下（手选的档太细、每档已到最少像素）时只保最新价在带子里。
  const center = from <= to ? clamp((low + high) / 2, from, to) : clamp((low + high) / 2, ...near)
  return { ...viewport, center, pxPerLevel }
}

/** 一串 K 线与它们的成交量场。columns[i] 是根序号 origin + i 那一根；超过 limit 根时丢最老的。 */
export class FieldSeries {
  origin = 0
  columns: FieldColumn[] = []
  private engine: VolumeFieldEngine | null = null

  private readonly module: VolumeFieldModule
  private params: FieldParams
  private readonly limit: number
  constructor(module: VolumeFieldModule, params: FieldParams, limit = Infinity) {
    this.module = module
    this.params = params
    this.limit = limit
  }

  get levelPrice(): number {
    return this.params.levelPrice
  }

  /** 最后一根的根序号；没有根是 null。 */
  get lastIndex(): number | null {
    return this.columns.length === 0 ? null : this.origin + this.columns.length - 1
  }

  /** 第一根（最早）的根序号；没有根是 null。 */
  get firstIndex(): number | null {
    return this.columns.length === 0 ? null : this.origin
  }

  get bars(): Bar[] {
    return this.columns.map((column) => column.bar)
  }

  at(index: number): FieldColumn | undefined {
    return this.columns[index - this.origin]
  }

  /** 整串换掉（第一次取到、或数据源要求重取）：根序号从 0 起。 */
  reset(bars: readonly Bar[]): void {
    this.origin = 0
    this.rebuild(ascending(bars).slice(-this.limit))
  }

  /** 换参数（档价、影线权重、剖面根数、价值区比例）：同一串根按新参数整串重算，根序号不变。 */
  configure(params: FieldParams): void {
    this.params = params
    this.rebuild(this.bars)
  }

  /** 往前补历史：比现有第一根还早的才收；返回收了几根。已有的根序号不变。 */
  prepend(older: readonly Bar[]): number {
    const first = this.columns[0]?.bar.time ?? Infinity
    const fresh = ascending(older).filter((bar) => bar.time < first)
    if (fresh.length === 0) return 0
    this.origin -= fresh.length
    this.rebuild([...fresh, ...this.bars])
    return fresh.length
  }

  /**
   * 实时一根：比最后一根新的加在后面，同一根的换掉最后一列（库的 replace），更旧的不收。返回变了的根序号；没变是 null。
   * wasm 出错时不往外抛：按已收的根重建场，这一根当空根进窗口（窗口跟列仍然一一对上）。
   */
  update(bar: Bar): number | null {
    const change = classifyBar(this.columns.at(-1)?.bar, bar)
    if (change === 'stale') return null
    try {
      const column = this.compute(bar, change === 'replace')
      if (!column) return null
      if (change === 'replace') this.columns[this.columns.length - 1] = column
      else this.columns.push(column)
    } catch {
      const kept = this.bars
      if (change === 'replace') kept.pop()
      this.rebuild(kept)
      const column = this.compute({ ...bar, volume: 0 }, false)
      if (!column) return null
      this.columns.push({ ...column, bar })
    }
    while (this.columns.length > this.limit) {
      this.columns.shift()
      this.origin += 1
    }
    return this.lastIndex
  }

  dispose(): void {
    this.engine?.dispose()
    this.engine = null
  }

  private rebuild(bars: readonly Bar[]) {
    this.engine?.dispose()
    const { levelPrice, wickWeight, window, valueArea } = this.params
    this.engine = this.module.create({ step: levelPrice, wickWeight, window, valueArea })
    this.columns = []
    for (const bar of bars) {
      const column = this.compute(bar, false)
      if (column) this.columns.push(column)
    }
  }

  private compute(bar: Bar, replace: boolean): FieldColumn | null {
    if (!this.engine) return null
    const { levelPrice } = this.params
    const half = levelPrice / 2
    const { column, levels } = this.engine.push(
      {
        time: bar.time,
        open: bar.open + half,
        high: bar.high + half,
        low: bar.low + half,
        close: bar.close + half,
        volume: bar.volume,
      },
      replace,
    )
    const span = levelSpan(bar, levelPrice)
    return {
      bar,
      first: column.first,
      masses: column.masses,
      levels: span ? span[1] - span[0] + 1 : 0,
      poc: levels.poc,
      valueArea: levels.valueArea,
    }
  }
}

/**
 * 把一根的分摊写进格子的第 index 列（整列换）：先清掉这一列上一次写的（实时那根换了价位时不留残影），
 * 空根只清不写（不建瓦片、不占瓦片名额）。返回这一根有没有画全：比一列宽的两头画不出、上游整根拒收、
 * 一段走太远超出瓦片的，都是没画全（按写完以后格子里实际有没有量判断）；本来就没有量的根算画全。
 */
export function writeColumn(grid: HeatGrid, index: number, column: FieldColumn): boolean {
  if (column.masses.length === 0 || grid.has(index)) grid.blank(index)
  if (column.masses.length === 0) return column.levels === 0
  const levels: [number, number][] = []
  column.masses.forEach((mass, offset) => {
    if (mass > 0) levels.push([column.first + offset, mass])
  })
  grid.write(index, levels, null, null, column.first + (column.masses.length - 1) / 2)
  return levels.every(([level, mass]) => Math.fround(mass) === 0 || grid.amount(index, level) > 0)
}

/** 一串里能看见的那几根的剖面阶梯：每段的 levels 是 [POC, 价值区上沿, 下沿]（档），相邻相同的并成一段。 */
export function profileSteps(series: FieldSeries, left: number, right: number): LevelStep[] {
  const steps: LevelStep[] = []
  const first = series.firstIndex
  const last = series.lastIndex
  if (first === null || last === null) return steps
  const from = Math.max(first, Math.floor(left / BAR_UNITS))
  const to = Math.min(last, Math.ceil(right / BAR_UNITS))
  for (let index = from; index <= to; index += 1) {
    const column = series.at(index)!
    const levels = [column.poc, column.valueArea?.[1] ?? null, column.valueArea?.[0] ?? null]
    const previous = steps.at(-1)
    if (previous && previous.to === index * BAR_UNITS && previous.levels.every((level, k) => level === levels[k]))
      previous.to = (index + 1) * BAR_UNITS
    else steps.push({ from: index * BAR_UNITS, to: (index + 1) * BAR_UNITS, levels })
  }
  return steps
}
