// SPDX-License-Identifier: AGPL-3.0-only
import type { HeatGrid } from '@katanaview/chart'
import { groundProjector, type GroundProjector, type HeatCamera } from '@katanaview/chart/gpu'
import type { PaintSize, PainterEnv } from '../kit/paint/paint-protocol'
import { priceAxisWidth } from './heatmap-draw'
import {
  HEATMAP_LEGEND_MS,
  TIME_AXIS_HEIGHT,
  type HeatmapLegend,
  type HeatmapStatus,
  type HeatmapView,
} from './heatmap-view'
import type { Viewport, VisibleWindow } from './heatmap-viewport'

// 两种数据源的画家共用的：状态回报、每帧开头、3D 刻度的投影、颜色上下限。

/** 成交量一柱至少几像素。 */
export const VOLUME_BIN_PX = 3

export type Plot = { width: number; height: number; axis: number }

export class HeatmapReporter {
  readonly status: HeatmapStatus
  private legendKey = ''
  private legendAt = -Infinity
  private legendTimer: ReturnType<typeof setTimeout> | null = null

  private readonly env: PainterEnv
  constructor(env: PainterEnv, viewport: Viewport) {
    this.env = env
    this.status = {
      ready: false,
      live: false,
      following: true,
      span: viewport.span,
      pxPerLevel: viewport.pxPerLevel,
      history: 'loading',
      notice: null,
      gpuError: null,
      legend: null,
      summary: null,
      step: null,
      clipped: 0,
    }
    // 一建好就报一次整份状态：切换数据源时主线程手上还是上一个画家的状态。
    env.report({ ...this.status })
  }

  report(patch: Partial<HeatmapStatus>): void {
    if (Object.entries(patch).every(([key, value]) => this.status[key as keyof HeatmapStatus] === value)) return
    Object.assign(this.status, patch)
    this.env.report({ ...this.status })
  }

  /**
   * 图例的读数：关着图例就清空；读数按 3 位有效数字取整后没变就不报，变了也至少隔 HEATMAP_LEGEND_MS 才报
   * （颜色上限在平滑中每帧微动，不限频会让主线程每帧重渲染图例）。限频挡下的那次到点再要一帧，停下来以后读数也是最后的。
   */
  legend(view: HeatmapView, time: number, next: HeatmapLegend): void {
    if (!view.legend) {
      this.legendKey = ''
      if (this.status.legend !== null) this.report({ legend: null })
      return
    }
    const key = JSON.stringify(next, (_key, value) =>
      typeof value === 'number' ? Number(value.toPrecision(3)) : value,
    )
    if (key === this.legendKey) return
    if (time - this.legendAt < HEATMAP_LEGEND_MS) {
      this.legendTimer ??= setTimeout(
        () => {
          this.legendTimer = null
          this.env.invalidate()
        },
        HEATMAP_LEGEND_MS - (time - this.legendAt),
      )
      return
    }
    this.legendKey = key
    this.legendAt = time
    this.report({ legend: next })
  }

  dispose(): void {
    if (this.legendTimer !== null) clearTimeout(this.legendTimer)
    this.legendTimer = null
  }
}

/** 离上一帧多少毫秒（第一帧是 0）。 */
export class FrameClock {
  private last = 0

  tick(time: number): number {
    const dt = this.last ? time - this.last : 0
    this.last = time
    return dt
  }
}

/**
 * 每帧开头：清画布、按像素比缩放，算画面那一块。2D 让出价格轴（按 middlePrice 的字宽量）与时间轴，3D 铺满（刻度另外投影着画）。
 * 画面按设备像素对齐：GPU 那层正好铺满整数个物理像素，坐标轴从下一个像素起画，中间不留半个像素的缝。
 */
export function beginFrame(env: PainterEnv, size: PaintSize, view: HeatmapView, middlePrice: number) {
  const g = env.canvas.getContext('2d')!
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.clearRect(0, 0, env.canvas.width, env.canvas.height)
  g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
  const deep = view.mode === '3d'
  const axis = deep ? 0 : priceAxisWidth(g, view.font, (Math.abs(middlePrice) * 10).toFixed(view.decimals))
  const plot: Plot = { width: snapTo(size, size.width - axis), height: plotHeight(size, view), axis }
  return { g, plot, deep }
}

const snapTo = (size: PaintSize, css: number) => Math.max(0, Math.floor(css * size.ratio) / size.ratio)

/** 画面那一块多高（beginFrame 算的同一个数，不画也能先算）。 */
export const plotHeight = (size: PaintSize, view: HeatmapView) =>
  snapTo(size, size.height - (view.mode === '3d' ? 0 : TIME_AXIS_HEIGHT))

/** 3D 刻度用的投影：镜头（整个换掉才算变）或画面大小变了才重做。 */
export class GroundCache {
  private cached: { camera: HeatCamera; width: number; height: number; value: GroundProjector } | null = null

  get(camera: HeatCamera, plot: { width: number; height: number }) {
    const { width, height } = plot
    if (this.cached?.camera !== camera || this.cached.width !== width || this.cached.height !== height)
      this.cached = { camera, width, height, value: groundProjector(camera, width, height) }
    const { project, eye } = this.cached.value
    return { project, eye, target: { x: camera.target.x * width, z: -camera.target.z * height } }
  }
}

/** 颜色上下限多久重算一次、平滑的时间常数（约 0.5 秒到位）。 */
const CUTOFF_EVERY_MS = 250
const CUTOFF_TAU = 170
/** 离目标不到千分之五就算到位（色条两端的读数取 3 位有效数字，看不出差别）。 */
const CUTOFF_SETTLED = 0.005

/**
 * 颜色上下限：可见区域里非空格子的百分位（Cut-off Lower / Upper %），每 250ms 重算一次、按时间平滑约 0.5 秒（免得画面闪）；
 * 平滑在要画的帧上推进。top 没有可见的量时看 below（挂单模式的粗格子）。update 返回到没到位：目标是按这一帧的可见区域、
 * 当前的数据算的，且已经平滑到它了。不是每 100ms 都画的画家（成交量场）没到位就再要一帧，免得停在半路。
 */
export class Cutoffs {
  lower = 0
  upper = 1
  seeded = false
  private targetLower = 0
  private targetUpper = 1
  private at = -Infinity
  /** 目标是按哪一块可见区域算的；数据变了就作废。 */
  private basis = ''

  reset(): void {
    this.seeded = false
    this.basis = ''
  }

  /** 数据变了：目标要重算才算到位。 */
  touch(): void {
    this.basis = ''
  }

  update(
    top: HeatGrid,
    below: HeatGrid | null,
    window: VisibleWindow,
    right: number,
    ranks: readonly [number, number],
    time: number,
    dt: number,
  ): boolean {
    const basis = `${window.left} ${window.right} ${window.bottom} ${window.top} ${right} ${ranks.join(' ')}`
    if (time - this.at >= CUTOFF_EVERY_MS) {
      this.at = time
      this.basis = basis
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
    const near = (value: number, target: number) => Math.abs(value - target) <= CUTOFF_SETTLED * Math.abs(target)
    if (this.basis !== basis || !near(this.lower, this.targetLower) || !near(this.upper, this.targetUpper)) return false
    this.lower = this.targetLower
    this.upper = this.targetUpper
    return true
  }
}
