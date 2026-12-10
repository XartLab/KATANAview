// SPDX-License-Identifier: AGPL-3.0-only
import type { HeatGrid } from '@katanaview/chart'
import type { HeatPath, HeatRect } from '@katanaview/chart/gpu'
import { lineWidth, snapTo } from './heatmap-draw'
import type { VisibleWindow } from './heatmap-viewport'

// 两种数据源（挂单、成交量场）的画家共用的：交给 GPU 层的阶梯线（买一卖一；POC 与价值区上下沿）、时间网格，
// 与颜色上下限（可见格子的百分位，按时间平滑）。

/** 阶梯线一段：[from, to) 这段视图时间里每条线在哪一档（null 是这一段没有）。 */
export type LevelStep = { from: number; to: number; levels: readonly (number | null)[] }

/** 阶梯线多宽（CSS 像素，取整到物理像素）、延伸的虚线画几空几、虚线的不透明度（ATAS Web 量的买一卖一线：约 2 像素宽，画 7 空 4.5）。 */
const STEP_LINE = 2
const STEP_DASH: readonly [number, number] = [7, 4.5]
const STEP_DASH_ALPHA = 0.9
/**
 * 时间网格：一个物理像素宽的白线的不透明度。ATAS Web 量的是暗格子上 +4（sRGB）；GPU 在线性空间里混色，暗处一点白就亮得多
 * （0.04 量出来是 +41），sRGB 20 → 24 在线性空间里只差约 0.002。
 */
const GRID_ALPHA = 0.0025

type Plot = { width: number; height: number }

/** 时间网格：每个时间刻度（隔 every 个视图时间单位）一条一个物理像素宽的淡白竖线，画在热力上、线和气泡下。 */
export function gridRects(
  window: VisibleWindow,
  plot: Plot,
  every: number,
  xOf: (at: number) => number,
  ratio: number,
): HeatRect[] {
  const snap = snapTo(ratio)
  const hair = lineWidth(1, ratio)
  const rects: HeatRect[] = []
  for (let time = Math.ceil(window.left / every) * every; time <= window.right; time += every) {
    rects.push({ x: snap(xOf(time)), y: 0, width: hair, height: plot.height, color: '#ffffff', alpha: GRID_ALPHA })
  }
  return rects
}

/**
 * 阶梯线，给 GPU 层画（压在气泡下面，照 ATAS Web）：第 k 条线取每段的 levels[k]，颜色 colors[k]。横段与竖段都是 STEP_LINE 宽的矩形，
 * 按物理像素对齐；最后一段之后虚线延伸到画面右边。坐标原点在画面左下（跟 GPU 层一样）。
 */
export function stepRects(
  steps: readonly LevelStep[],
  colors: readonly string[],
  window: VisibleWindow,
  plot: Plot,
  ratio: number,
  xOf: (at: number) => number,
): HeatRect[] {
  const snap = snapTo(ratio)
  const line = lineWidth(STEP_LINE, ratio)
  const yOf = (level: number) => snap(((level - window.bottom) / (window.top - window.bottom)) * plot.height - line / 2)
  const rects: HeatRect[] = []
  colors.forEach((color, side) => {
    let previous: { x: number; y: number } | null = null
    for (const step of steps) {
      const level = step.levels[side]
      if (level === null) {
        previous = null
        continue
      }
      const y = yOf(level)
      const x0 = snap(xOf(step.from))
      const x1 = snap(xOf(step.to))
      if (previous && Math.abs(previous.x - x0) < 0.5 && previous.y !== y) {
        rects.push({
          x: snap(x0 - line / 2),
          y: Math.min(previous.y, y),
          width: line,
          height: Math.abs(y - previous.y) + line,
          color,
          alpha: 1,
        })
      }
      if (x1 > x0) rects.push({ x: x0, y, width: x1 - x0, height: line, color, alpha: 1 })
      previous = { x: x1, y }
    }
    const last = steps.at(-1)
    if (previous && last && last.levels[side] !== null && previous.x < plot.width) {
      rects.push({
        x: previous.x,
        y: previous.y,
        width: plot.width - previous.x,
        height: line,
        color,
        alpha: STEP_DASH_ALPHA,
        dash: STEP_DASH,
      })
    }
  })
  return rects
}

/**
 * 3D 的阶梯线：同一套阶梯，交时间与档（层把它贴到地形顶面上）；换档处在同一时刻上下，这一条没有值的地方断开另起一条。
 * 最后一段之后照 2D 用虚线延伸到画面右边。
 */
export function stepPaths(steps: readonly LevelStep[], colors: readonly string[], window: VisibleWindow): HeatPath[] {
  const paths: HeatPath[] = []
  colors.forEach((color, side) => {
    let points: { time: number; level: number }[] = []
    const flush = () => {
      if (points.length > 1) paths.push({ points, color, alpha: 1 })
      points = []
    }
    let previous: LevelStep | null = null
    for (const step of steps) {
      const level = step.levels[side]
      if (level === null) {
        flush()
        previous = null
        continue
      }
      if (!previous || previous.to !== step.from) flush()
      if (points.length === 0 || previous?.levels[side] !== level) points.push({ time: step.from, level })
      points.push({ time: step.to, level })
      previous = step
    }
    const end = previous ? points.at(-1) : undefined
    flush()
    if (end && end.time < window.right)
      paths.push({
        points: [end, { time: window.right, level: end.level }],
        color,
        alpha: STEP_DASH_ALPHA,
        dash: STEP_DASH,
      })
  })
  return paths
}

/** 颜色上下限多久重算一次、平滑的时间常数（约 0.5 秒到位）。 */
const CUTOFF_EVERY_MS = 250
const CUTOFF_TAU = 170

/**
 * 颜色上下限：可见区域里非空格子的百分位（Cut-off Lower / Upper %），每 250ms 重算一次、按时间平滑约 0.5 秒（免得画面闪）；
 * 平滑只在本来就要画的帧上推进，不为它另外要帧。top 没有可见的量时看 below（挂单模式的粗格子）。
 */
export class Cutoffs {
  lower = 0
  upper = 1
  seeded = false
  private targetLower = 0
  private targetUpper = 1
  private at = -Infinity

  reset(): void {
    this.seeded = false
  }

  update(
    top: HeatGrid,
    below: HeatGrid | null,
    window: VisibleWindow,
    right: number,
    ranks: readonly [number, number],
    time: number,
    dt: number,
  ): void {
    if (time - this.at >= CUTOFF_EVERY_MS) {
      this.at = time
      const levels: [number, number] = [Math.floor(window.bottom), Math.ceil(window.top)]
      const found =
        top.percentiles(top.columnOf(window.left), top.columnOf(right), ...levels, ranks) ??
        (below === null || below === top
          ? null
          : below.percentiles(below.columnOf(window.left), below.columnOf(right), ...levels, ranks))
      if (found) {
        this.targetLower = found[0]
        this.targetUpper = found[1]
        if (!this.seeded) {
          this.lower = found[0]
          this.upper = found[1]
          this.seeded = true
        }
      }
    }
    const k = 1 - Math.exp(-Math.max(0, dt) / CUTOFF_TAU)
    this.lower += (this.targetLower - this.lower) * k
    this.upper += (this.targetUpper - this.upper) * k
  }
}
