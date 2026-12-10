// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, HeatGrid } from '@katanaview/chart'
import type { VolumeFieldEngine, VolumeFieldModule } from '@katanaview/volume-field'
import type { LevelStep } from './heatmap-lines'

// 成交量场（#2819）的数据：K 线逐根交给 katana-volume-field（wasm）分摊，结果按根记成一列，写进热力的 HeatGrid。
// 纯数据，不碰画法与数据源。
// - 时间轴按根排、不留休市空档（照 TradingView）：第 i 根是视图时间 [i·BAR_UNITS, (i+1)·BAR_UNITS)，列号就是根序号。
//   根序号是绝对的：第一次取到的最早那根是 0，往前补的历史是负数，已算的列号不变。
// - 格子跟挂单热力的档一致：档 L 占价格 [(L − ½)·档价, (L + ½)·档价)。库的第 k 格是 [k·格宽, (k+1)·格宽)，
//   所以价格先加半格再交给库，库的第 k 格就是档 k。整体平移一个常数，分摊、守恒、绝对价位都不变。
// - 补历史时整串重算（库是逐根推的滚动窗口，往前加根只能从头推）：每根自己的分摊跟别的根无关，所以已算的列逐位不变；
//   剖面（POC、价值区）只在窗口原来不满的那几根上变成满窗口的值。

/**
 * 视图时间里一根占多少单位。借现有视图（heatmap-viewport.ts）的缩放范围：它按毫秒定的默认 120 秒、最少 5 秒、最多 60 分钟，
 * 换成根就是默认 120 根、最少 5 根、最多 3600 根，不另写一套缩放。
 */
export const BAR_UNITS = 1000

export type FieldParams = {
  /** 一档多少钱（最小变动价位 × 合并档位）= 格宽。 */
  levelPrice: number
  wickWeight: number
  window: number
  valueArea: number
}

/** 一根算完的结果：它自己的分摊（从 first 档起依次是 masses），与推到这一根时滚动剖面的 POC、价值区（档）。 */
export type FieldColumn = {
  bar: Bar
  first: number
  masses: Float64Array
  poc: number | null
  valueArea: readonly [low: number, high: number] | null
}

/** 实时这一根怎么进来：新的一根、换掉最后一根、比最后一根还旧（丢掉）。 */
export type BarChange = 'push' | 'replace' | 'stale'

export function classifyBar(last: Bar | undefined, bar: Bar): BarChange {
  if (!last || bar.time > last.time) return 'push'
  return bar.time === last.time ? 'replace' : 'stale'
}

/** 一串 K 线与它们的成交量场。columns[i] 是根序号 origin + i 那一根。 */
export class FieldSeries {
  origin = 0
  columns: FieldColumn[] = []
  private engine: VolumeFieldEngine | null = null

  constructor(
    private readonly module: VolumeFieldModule,
    private params: FieldParams,
  ) {}

  /** 最后一根的根序号；没有根是 null。 */
  get lastIndex(): number | null {
    return this.columns.length === 0 ? null : this.origin + this.columns.length - 1
  }

  /** 第一根（最早）的根序号；没有根是 null。 */
  get firstIndex(): number | null {
    return this.columns.length === 0 ? null : this.origin
  }

  at(index: number): FieldColumn | undefined {
    return this.columns[index - this.origin]
  }

  /** 整串换掉（第一次取到、或数据源要求重取）：根序号从 0 起。 */
  reset(bars: readonly Bar[]): void {
    this.origin = 0
    this.rebuild(ascending(bars))
  }

  /** 换算法参数（影线权重、剖面根数、价值区比例）：同一串根按新参数整串重算，根序号不变。 */
  configure(params: FieldParams): void {
    this.params = params
    this.rebuild(this.columns.map((column) => column.bar))
  }

  /** 往前补历史：比现有第一根还早的才收；返回收了几根。已有的根序号不变。 */
  prepend(older: readonly Bar[]): number {
    const first = this.columns[0]?.bar.time ?? Infinity
    const fresh = ascending(older).filter((bar) => bar.time < first)
    if (fresh.length === 0) return 0
    this.origin -= fresh.length
    this.rebuild([...fresh, ...this.columns.map((column) => column.bar)])
    return fresh.length
  }

  /** 实时一根：比最后一根新的加在后面，同一根的换掉最后一列（库的 replace），更旧的不收。返回变了的根序号；没变是 null。 */
  update(bar: Bar): number | null {
    const change = classifyBar(this.columns.at(-1)?.bar, bar)
    if (change === 'stale') return null
    const column = this.compute(bar, change === 'replace')
    if (!column) return null
    if (change === 'replace') this.columns[this.columns.length - 1] = column
    else this.columns.push(column)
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
    const half = this.params.levelPrice / 2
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
    return { bar, first: column.first, masses: column.masses, poc: levels.poc, valueArea: levels.valueArea }
  }
}

/** 按开盘时间升序、同一时间只留最后一根（数据源偶尔会给重复的）。 */
function ascending(bars: readonly Bar[]): Bar[] {
  const sorted = [...bars].sort((a, b) => a.time - b.time)
  return sorted.filter((bar, index) => sorted[index + 1]?.time !== bar.time)
}

/**
 * 把一根的分摊写进格子的第 index 列（整列换）。格子每列只记中间档上下各 128 档（HEAT_ROWS），一根跨得更宽时两头画不出来；
 * 默认的档位合并按价格选，一根 K 线跨几十档，碰不到。
 */
export function writeColumn(grid: HeatGrid, index: number, column: FieldColumn): void {
  const levels: [number, number][] = []
  column.masses.forEach((mass, offset) => {
    if (mass > 0) levels.push([column.first + offset, mass])
  })
  const center = column.masses.length > 0 ? column.first + (column.masses.length - 1) / 2 : 0
  grid.write(index, levels, null, null, center)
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
