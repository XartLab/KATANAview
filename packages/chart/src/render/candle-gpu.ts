// SPDX-License-Identifier: AGPL-3.0-only
import type { CandleGpu, CandleView } from '../gpu/candle-layer'
import type { Bar } from '../model/types'
import { candleRadius, wickWidth } from './candle-geometry'
import { candleDetail } from './candles-lod'
import { parse } from './footprint-instances'
import { barUp, barWidth, type Frame } from './frame'

// K 线的 GPU 画法的宿主（图表包决策记录 0017，#1966），照足迹的 footprint-gpu.ts（0016）：按需加载 GPU 层（three.js 动态引入，首屏不带），
// 实例窗口 = 看得见的柱前后各留一些；平移与缩放只改 uniform，走出窗口才重装；实时那根变了只重写那一个实例。
// 不可用（还没加载好、没有 WebGL2、上下文丢了、对数轴等）时 draw 返回 false，调用方照旧用 Canvas2D。

const FLOATS = 8

type Window = { from: number; to: number; first: Bar; mid: Bar; end: Bar; base: number; key: string }

export type CandleGpuStats = { backend: string; frames: number; builds: number; lastBuildMs: number }

declare global {
  // 调试与测试用：当前有没有走 GPU、建了几次实例窗口。
  var katanaCandleGpu: CandleGpuStats | undefined
  // 置 true 关掉 K 线的 GPU 画法（开发时对比，测试里证明「GPU 不在就会失败」）。
  var katanaCandleGpuOff: boolean | undefined
}

export class CandleGpuHost {
  private state: 'idle' | 'loading' | 'ready' | 'failed' = 'idle'
  private gpu: CandleGpu | null = null
  private window: Window | null = null
  private readonly stats: CandleGpuStats = { backend: '', frames: 0, builds: 0, lastBuildMs: 0 }

  /** wake：GPU 层准备好了（或失败了），宿主该重画一帧。 */
  constructor(private readonly wake: () => void) {}

  reset() {
    this.window = null
  }

  /** 图表拆掉时：释放 WebGL 上下文。还没回来的 import() 不再建渲染器。 */
  dispose() {
    this.state = 'failed'
    this.gpu?.dispose()
    this.gpu = null
    this.window = null
  }

  private load() {
    this.state = 'loading'
    import('../gpu/candle-layer').then(
      ({ CandleGpu }) => {
        if (this.state === 'failed') return
        const fail = () => {
          this.state = 'failed'
          this.wake()
        }
        try {
          this.gpu = new CandleGpu(() => {
            if (this.state === 'failed') return
            this.state = 'ready'
            this.stats.backend = this.gpu?.backend ?? ''
            globalThis.katanaCandleGpu = this.stats
            this.wake()
          }, fail)
        } catch {
          fail()
        }
      },
      () => {
        this.state = 'failed'
      },
    )
  }

  /** 画实心蜡烛（含密集简化）；画上了返回 true，没画（还没好、不可用、关了、这一帧有 GPU 不支持的样式）返回 false。 */
  draw(ctx: CanvasRenderingContext2D, frame: Frame, extent: { from: number; to: number }): boolean {
    if (globalThis.katanaCandleGpuOff || this.state === 'failed') return false
    if (!this.supported(frame)) return false
    if (this.state === 'idle') this.load()
    if (this.state !== 'ready' || !this.gpu || this.gpu.lost) {
      if (this.gpu?.lost) this.state = 'failed'
      return false
    }
    if (typeof ctx.getTransform !== 'function') return false
    const { dpr } = frame.layout
    const { colors } = frame.options
    const key = JSON.stringify([frame.options.candleDirection, frame.bars.length === 0])
    let win = this.window
    const bars = frame.bars
    const last = bars.length - 1
    const started = performance.now()
    let built = false
    if (win && (win.key !== key || extent.from < win.from || extent.to > win.to)) win = null
    if (win && !this.same(win, bars)) {
      if (win.to === last && this.sameExceptLast(win, bars)) {
        this.rewrite(frame, win, last)
        built = true
      } else win = null
    }
    if (!win) {
      win = this.assemble(frame, extent, key)
      built = true
    }
    if (built) {
      this.stats.builds++
      this.stats.lastBuildMs = performance.now() - started
    }
    const transform = ctx.getTransform()
    const wick = wickWidth(dpr)
    const view: CandleView = {
      width: Math.round(frame.layout.paneWidth * dpr),
      height: Math.round(frame.layout.paneHeight * dpr),
      dpr,
      x0: frame.time.xOf(win.from),
      spacing: frame.time.barSpacing,
      y0: frame.price.yOf(win.base),
      dy: frame.price.yOf(win.base + 1) - frame.price.yOf(win.base),
      bodyWidth: barWidth(frame),
      wick,
      mode: { full: 0, wicks: 1, columns: 2 }[candleDetail(frame.time.barSpacing)] as 0 | 1 | 2,
      overlap: dpr,
      up: [...parse(colors.up)],
      down: [...parse(colors.down)],
      upWick: [...parse(colors.upWick)],
      downWick: [...parse(colors.downWick)],
    }
    if (view.width <= 0 || view.height <= 0) return true
    if (!this.gpu.draw(ctx, view, { x: transform.e, y: transform.f })) return false
    this.stats.frames++
    return true
  }

  /** GPU 画法管得了的样式：线性价格轴、实体没有圆角（宽的柱走 Canvas2D）、边框同色、没有指标涂色。 */
  private supported(frame: Frame) {
    const { colors } = frame.options
    return (
      frame.price.mode === 'normal' &&
      candleRadius(frame.time.barSpacing, frame.layout.dpr) === 0 &&
      colors.upBorder === colors.up &&
      colors.downBorder === colors.down
    )
  }

  private same(win: Window, bars: readonly Bar[]) {
    return this.sameExceptLast(win, bars) && bars[win.to] === win.end
  }

  /** 柱对象不可变（实时那根每次更新是新对象）：抽头、中、尾三根认窗口有没有变，平移与缩放不碰柱就不重装。 */
  private sameExceptLast(win: Window, bars: readonly Bar[]) {
    return bars[win.from] === win.first && bars[(win.from + win.to) >> 1] === win.mid
  }

  private write(buffer: Float32Array, at: number, frame: Frame, index: number, win: { from: number; base: number }) {
    const bar = frame.bars[index]
    const o = at * FLOATS
    buffer[o] = index - win.from
    buffer[o + 1] = bar.open - win.base
    buffer[o + 2] = bar.high - win.base
    buffer[o + 3] = bar.low - win.base
    buffer[o + 4] = bar.close - win.base
    buffer[o + 5] = barUp(frame, index) ? 1 : 0
  }

  private assemble(frame: Frame, extent: { from: number; to: number }, key: string): Window {
    const span = Math.max(extent.to - extent.from + 1, 256)
    const from = Math.max(0, extent.from - span)
    const to = Math.min(frame.bars.length - 1, extent.to + span)
    const base = frame.bars[extent.from]?.close ?? 0
    const count = Math.max(0, to - from + 1)
    const { layer } = this.gpu!
    const buffer = layer.reserve(count)
    const win = { from, base }
    for (let index = from; index <= to; index++) this.write(buffer, index - from, frame, index, win)
    layer.commit(count, 0)
    this.window = {
      from,
      to,
      first: frame.bars[from],
      mid: frame.bars[(from + to) >> 1],
      end: frame.bars[to],
      base,
      key,
    }
    return this.window
  }

  /** 实时那根（窗口最后一根）换了：只重写这一个实例并上传。 */
  private rewrite(frame: Frame, win: Window, index: number) {
    const { layer } = this.gpu!
    const buffer = layer.reserve(index - win.from + 1)
    this.write(buffer, index - win.from, frame, index, win)
    layer.commit(index - win.from + 1, index - win.from)
    win.end = frame.bars[index]
    win.mid = frame.bars[(win.from + win.to) >> 1]
  }
}
