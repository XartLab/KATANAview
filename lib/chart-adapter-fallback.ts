// ChartAdapterFallback：vendor（lightweight-charts）初始化抛错时的最小兜底渲染器。
// 只画基本K线（bars+wicks）+ 价格轴刻度，无交互（无十字光标/缩放/平移）。
// 目的仅是"vendor 挂了也不黑屏"——不追求视觉对齐主引擎，越小越好。

import type {
  CandleStyle,
  ChartCandle,
  ChartEngineAdapter,
  ChartTheme,
  CrosshairHandler,
  IndicatorLinePoint,
  IndicatorSeriesStyle,
} from './chart-engine'

const AXIS_WIDTH = 56
const PADDING_TOP = 8
const PADDING_BOTTOM = 8

export class ChartAdapterFallback implements ChartEngineAdapter {
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private theme: ChartTheme = { up: '#26a69a', down: '#ef5350', text: '#9598a1', grid: '#2a2e39' }
  private candles: ChartCandle[] = []
  private resizeObserver: ResizeObserver | null = null
  // 蜡烛渲染样式（issue #8）：出厂默认 'solid'（迁移前既有外观：实心填充）
  private candleStyle: CandleStyle = 'solid'

  create(container: HTMLElement, theme: ChartTheme): void {
    this.theme = theme
    const canvas = document.createElement('canvas')
    canvas.className = 'chart-adapter-fallback-canvas'
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.display = 'block'
    container.appendChild(canvas)
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')

    this.fitToContainer(container)
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.fitToContainer(container))
      this.resizeObserver.observe(container)
    }
    this.draw()
  }

  resize(width: number, height: number): void {
    if (!this.canvas) return
    this.applySize(width, height)
    this.draw()
  }

  destroy(): void {
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    this.canvas?.remove()
    this.canvas = null
    this.ctx = null
    this.candles = []
  }

  setCandles(candles: ChartCandle[]): void {
    this.candles = candles
    this.draw()
  }

  updateLastCandle(candle: ChartCandle): void {
    if (this.candles.length === 0) return
    this.candles = [...this.candles.slice(0, -1), candle]
    this.draw()
  }

  appendCandle(candle: ChartCandle): void {
    this.candles = [...this.candles, candle]
    this.draw()
  }

  // 极简兜底渲染器不画成交量——保持"tiny"，只承诺基本K线不黑屏
  setVolume(candles: ChartCandle[] | null): void {
    void candles
    return
  }

  applyTheme(theme: ChartTheme): void {
    this.theme = theme
    this.draw()
  }

  // 无交互：十字光标订阅永远拿不到回调，返回空操作取消函数
  onCrosshairMove(handler: CrosshairHandler): () => void {
    void handler
    return () => {}
  }

  // 极简兜底渲染器不画指标叠加线——保持"tiny"，同 setVolume 的取舍（只承诺基本K线不黑屏）。
  // caller（price-chart.tsx）仍可安全调用这两个方法，只是视觉上没有效果。
  upsertIndicatorSeries(
    seriesId: string,
    points: IndicatorLinePoint[],
    style: IndicatorSeriesStyle,
    pane: 'price' | 'separate',
  ): void {
    void seriesId
    void points
    void style
    void pane
    return
  }

  removeIndicatorSeries(seriesId: string): void {
    void seriesId
    return
  }

  /** issue #8：兜底渲染器也遵循样式选择——'hollow' 时 body 只描边不填充，与主引擎视觉语义一致 */
  applyCandleStyle(style: CandleStyle): void {
    this.candleStyle = style
    this.draw()
  }

  private fitToContainer(container: HTMLElement): void {
    const rect = container.getBoundingClientRect()
    this.applySize(rect.width || container.clientWidth, rect.height || container.clientHeight)
  }

  private applySize(width: number, height: number): void {
    if (!this.canvas) return
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    this.canvas.width = Math.max(1, Math.round(width * dpr))
    this.canvas.height = Math.max(1, Math.round(height * dpr))
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  private draw(): void {
    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas) return
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    const width = canvas.width / dpr
    const height = canvas.height / dpr
    ctx.clearRect(0, 0, width, height)
    if (this.candles.length === 0) return

    const plotWidth = Math.max(1, width - AXIS_WIDTH)
    const plotTop = PADDING_TOP
    const plotBottom = height - PADDING_BOTTOM
    const plotHeight = Math.max(1, plotBottom - plotTop)

    const highs = this.candles.map((c) => c.high)
    const lows = this.candles.map((c) => c.low)
    const maxPrice = Math.max(...highs)
    const minPrice = Math.min(...lows)
    const priceRange = Math.max(maxPrice - minPrice, 1e-9)

    const priceToY = (price: number) => plotBottom - ((price - minPrice) / priceRange) * plotHeight

    const n = this.candles.length
    const slot = plotWidth / n
    const bodyWidth = Math.max(1, Math.min(slot * 0.6, 12))

    this.candles.forEach((c, i) => {
      const cx = slot * i + slot / 2
      const up = c.close >= c.open
      ctx.strokeStyle = up ? this.theme.up : this.theme.down
      ctx.fillStyle = up ? this.theme.up : this.theme.down

      // wick
      ctx.beginPath()
      ctx.moveTo(cx, priceToY(c.high))
      ctx.lineTo(cx, priceToY(c.low))
      ctx.lineWidth = 1
      ctx.stroke()

      // body：'solid' 实心填充（迁移前既有外观）；'hollow' 只描边，body 内部保持透空
      const yOpen = priceToY(c.open)
      const yClose = priceToY(c.close)
      const top = Math.min(yOpen, yClose)
      const h = Math.max(1, Math.abs(yClose - yOpen))
      if (this.candleStyle === 'hollow') {
        ctx.lineWidth = 1
        ctx.strokeRect(cx - bodyWidth / 2, top, bodyWidth, h)
      } else {
        ctx.fillRect(cx - bodyWidth / 2, top, bodyWidth, h)
      }
    })

    // price axis：4 条参考刻度线 + 文本
    ctx.strokeStyle = this.theme.grid
    ctx.fillStyle = this.theme.text
    ctx.font = '10px monospace'
    ctx.textBaseline = 'middle'
    const ticks = 4
    for (let i = 0; i <= ticks; i++) {
      const price = minPrice + (priceRange * i) / ticks
      const y = priceToY(price)
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(plotWidth, y)
      ctx.lineWidth = 0.5
      ctx.stroke()
      ctx.fillText(price.toFixed(2), plotWidth + 4, y)
    }
  }
}
