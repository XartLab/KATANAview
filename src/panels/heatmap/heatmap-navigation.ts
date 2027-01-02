// SPDX-License-Identifier: AGPL-3.0-only
import type { HeatCamera } from '@katanaview/chart/gpu'
import type { PaintInput } from '../kit/paint/paint-protocol'
import { defaultCamera, dolly, groundDrag, orbit } from './heatmap-camera'
import {
  DRAG_THRESHOLD,
  goLive,
  initialViewport,
  panPrice,
  panTime,
  scrollTime,
  stretchPrice,
  zoomPrice,
  zoomTime,
  type Viewport,
} from './heatmap-viewport'

// 热力图的看法与操作（两种数据源共用）：视图（看哪段时间、哪段价位）、3D 镜头、拖动与十字线。
// 时间的单位由画家定：挂单是毫秒，成交量场是根序号 × 每根的单位；「现在」由画家给（now）。

type Drag = { x: number; y: number; startX: number; mode: 'plot' | 'axis'; timing: boolean }
/** 3D 的拖动：转镜头（orbit）或右键挪看的那一段（pan）；pending 是还没过门槛的时间位移（像素，跟 2D 的横向门槛同一个）。 */
type Drag3d = { x: number; y: number; mode: 'orbit' | 'pan'; pending: number; timing: boolean }

type Plot = { width: number; height: number }

export class HeatNavigator {
  viewport: Viewport = initialViewport()
  crosshair: { x: number; y: number } | null = null
  /** 3D 的镜头（不存进设置：每次打开都从默认的看起；切回 2D 再切回 3D 时接着上次的）。null 是默认镜头，按画面大小摆。 */
  camera: HeatCamera | null = null
  private drag: Drag | null = null
  private drag3d: Drag3d | null = null
  /** 默认镜头按哪个画面大小算的：大小不变就不重算。 */
  private home: { width: number; height: number; camera: HeatCamera } | null = null

  private readonly now: () => number
  constructor(now: () => number) {
    this.now = now
  }

  /** 正在横着拖时间（十字线这时不画）。 */
  get panning(): boolean {
    return this.drag?.timing === true
  }

  /** 换了 2D / 3D：手上没松开的拖动作废，不带到另一种模式里去。 */
  dropDrags(): void {
    this.drag = null
    this.drag3d = null
  }

  live(): void {
    this.viewport = goLive(this.viewport)
  }

  /** 这个画面大小下的默认镜头（整块地形都在画面里，见 defaultCamera）。 */
  homeCamera(plot: Plot): HeatCamera {
    if (this.home?.width !== plot.width || this.home.height !== plot.height)
      this.home = { width: plot.width, height: plot.height, camera: defaultCamera(plot.width, plot.height) }
    return this.home.camera
  }

  input(input: Exclude<PaintInput, { type: 'command' }>, mode: '2d' | '3d', plot: Plot): void {
    if (input.type === 'hoverPrice') return
    const now = this.now()
    if (input.type === 'wheel' && input.shift) {
      // Shift+滚轮平移时间，2D、3D 一样（3D 里不按 Shift 的滚轮推拉镜头）。
      this.viewport = scrollTime(this.viewport, input.deltaY, now, plot.width)
    } else if (mode === '3d') {
      this.input3d(input, plot, now)
    } else if (input.type === 'wheel') {
      if (input.x === undefined) return
      this.viewport =
        input.x > plot.width
          ? zoomPrice(this.viewport, input.deltaY)
          : zoomTime(this.viewport, input.deltaY, input.x, now, plot.width)
    } else if (input.type === 'dblclick') {
      // 双击热力区回到实时；双击价格轴没反应（照 ATAS Web）。
      if (input.x <= plot.width && input.y <= plot.height) this.live()
    } else {
      this.crosshair = input.phase === 'leave' ? null : { x: input.x, y: input.y }
      const drag = this.drag
      if (input.phase === 'down') {
        // 右键在 2D 里没有用处（画布只在 3D 时才转右键，这里再挡一次）。
        if (input.button === 'secondary') return
        this.drag = {
          x: input.x,
          y: input.y,
          startX: input.x,
          mode: input.x > plot.width ? 'axis' : 'plot',
          timing: false,
        }
      } else if (input.phase === 'up') {
        this.drag = null
      } else if (input.phase === 'move' && drag) {
        const dy = input.y - drag.y
        if (drag.mode === 'axis') {
          this.viewport = stretchPrice(this.viewport, dy)
        } else {
          // 横向位移过了门槛才拖时间（这时退出跟随），之前只改价格。
          if (drag.timing) this.viewport = panTime(this.viewport, input.x - drag.x, now, plot.width)
          else if (Math.abs(input.x - drag.startX) >= DRAG_THRESHOLD) {
            drag.timing = true
            this.viewport = panTime(this.viewport, input.x - drag.startX, now, plot.width)
          }
          if (dy !== 0) this.viewport = panPrice(this.viewport, dy)
        }
        drag.x = input.x
        drag.y = input.y
      }
    }
  }

  /**
   * 3D 的输入（#60）：拖动旋转、滚轮缩放、右键拖动照 2D 的拖动挪时间与价格、双击复位镜头并回到实时。
   * 右键拖动跟 2D 一个规矩：时间方向攒够 DRAG_THRESHOLD 像素才挪时间（这时离开跟随实时），价格方向随手走、不离开跟随。
   */
  private input3d(input: Exclude<PaintInput, { type: 'command' | 'hoverPrice' }>, plot: Plot, now: number) {
    if (input.type === 'wheel') {
      this.camera = dolly(this.camera ?? this.homeCamera(plot), input.deltaY)
    } else if (input.type === 'dblclick') {
      this.camera = null
      this.live()
    } else if (input.phase === 'down') {
      this.drag3d = {
        x: input.x,
        y: input.y,
        mode: input.button === 'secondary' ? 'pan' : 'orbit',
        pending: 0,
        timing: false,
      }
    } else if (input.phase === 'up') {
      this.drag3d = null
    } else if (input.phase === 'move' && this.drag3d) {
      const drag = this.drag3d
      const dx = input.x - drag.x
      const dy = input.y - drag.y
      if (drag.mode === 'orbit') {
        this.camera = orbit(this.camera ?? this.homeCamera(plot), dx, dy, plot.height)
      } else {
        const moved = groundDrag(this.camera ?? this.homeCamera(plot), dx, dy, plot.width, plot.height)
        if (drag.timing) this.viewport = panTime(this.viewport, moved.time, now, plot.width)
        else if (Math.abs((drag.pending += moved.time)) >= DRAG_THRESHOLD) {
          drag.timing = true
          this.viewport = panTime(this.viewport, drag.pending, now, plot.width)
        }
        this.viewport = panPrice(this.viewport, moved.price)
      }
      drag.x = input.x
      drag.y = input.y
    }
  }
}
