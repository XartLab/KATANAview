/**
 * DrawingsPrimitive —— Phase 4.1 绘图工具的 lightweight-charts ISeriesPrimitive 渲染器。
 *
 * 镜像 lib/vrvp-primitive.ts 的挂载方式：经 price-chart 的
 * `adapter.getSeriesForVendorExtensions()` 逃生舱 `series.attachPrimitive(prim)` 挂到
 * candlestick series 上。纯渲染，不含交互——放置/编辑由 price-chart 组件经
 * LightweightChartsAdapter.subscribeChartClick 逃生舱处理，交互结果以 Drawing[] 状态
 * 喂回本 primitive 的 updateDrawings()。
 *
 * 坐标契约：模型存归一化 time + price；本 primitive 在 updateAllViews() 里用
 * chart.timeScale().timeToCoordinate(time) 与 series.priceToCoordinate(price) 映射到
 * CSS 像素，渲染器再乘 pixelRatio 落到 bitmap 坐标系。
 */
import type {
  IChartApiBase,
  ISeriesApi,
  ISeriesPrimitive,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  SeriesAttachedParameter,
  SeriesOptionsMap,
  Time,
} from 'lightweight-charts'
import type { Drawing, DrawingType } from './drawing-model'

// ─── Theme ───────────────────────────────────────────────────────────────────

export type DrawingsTheme = {
  accent: string
  text: string
  bg: string
}

export function readDrawingsTheme(): DrawingsTheme {
  if (typeof document === 'undefined') {
    return { accent: 'rgba(224,184,76,0.9)', text: '#9598a1', bg: 'rgba(11,14,19,0.85)' }
  }
  const s = getComputedStyle(document.documentElement)
  const get = (v: string) => s.getPropertyValue(v).trim()
  return {
    accent: get('--term-series-accent') || 'rgba(224,184,76,0.9)',
    text: get('--term-chart-text') || '#9598a1',
    bg: get('--term-chart-bg') || 'rgba(11,14,19,0.85)',
  }
}

// ─── Renderer ─────────────────────────────────────────────────────────────────

// Minimal duck-type for fancy-canvas CanvasRenderingTarget2D (same as vrvp-primitive)
interface FancyTarget {
  useBitmapCoordinateSpace(cb: (scope: {
    context: CanvasRenderingContext2D
    bitmapSize: { width: number; height: number }
    horizontalPixelRatio: number
    verticalPixelRatio: number
  }) => void): void
}

/** 引擎提供的 time/price → CSS 像素映射（null = 当前不可见/不可映射）。 */
export type DrawingsPriceToY = ((p: number) => number | null) | null
export type DrawingsTimeToX = ((t: number) => number | null) | null

/** Liang-Barsky 线段裁剪到矩形（bitmap 坐标系）。 */
function clipLineToRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: { x: number; y: number; w: number; h: number },
): [number, number, number, number] | null {
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  const p = [-dx, dx, -dy, dy]
  const q = [x1 - rect.x, rect.x + rect.w - x1, y1 - rect.y, rect.y + rect.h - y1]
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null
      continue
    }
    const r = q[i] / p[i]
    if (p[i] < 0) {
      if (r > t1) return null
      if (r > t0) t0 = r
    } else {
      if (r < t0) return null
      if (r < t1) t1 = r
    }
  }
  return [x1 + t0 * dx, y1 + t0 * dy, x1 + t1 * dx, y1 + t1 * dy]
}

function extendLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  margin: number,
): [number, number, number, number] {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len === 0) return [x1, y1, x2, y2]
  const ux = dx / len
  const uy = dy / len
  return [x1 - ux * margin, y1 - uy * margin, x2 + ux * margin, y2 + uy * margin]
}

class DrawingsRenderer implements IPrimitivePaneRenderer {
  constructor(
    private _data: Drawing[],
    private _theme: DrawingsTheme,
    private _timeToX: DrawingsTimeToX,
    private _priceToY: DrawingsPriceToY,
  ) {}

  draw(target: unknown) {
    (target as FancyTarget).useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio, verticalPixelRatio }) => {
      if (this._data.length === 0) return
      const pW = bitmapSize.width
      const pH = bitmapSize.height
      const clip = { x: 0, y: 0, w: pW, h: pH }
      const toX = (cssX: number) => cssX * horizontalPixelRatio
      const toY = (cssY: number) => cssY * verticalPixelRatio

      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, pW, pH)
      ctx.clip()
      ctx.strokeStyle = this._theme.accent
      ctx.fillStyle = this._theme.accent
      ctx.lineWidth = Math.max(1, 1.5 * verticalPixelRatio)
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'

      for (const d of this._data) {
        this.drawOne(ctx, d, toX, toY, clip, horizontalPixelRatio, verticalPixelRatio)
      }

      ctx.restore()
    })
  }

  private drawOne(
    ctx: CanvasRenderingContext2D,
    d: Drawing,
    toX: (cssX: number) => number,
    toY: (cssY: number) => number,
    clip: { x: number; y: number; w: number; h: number },
    hpr: number,
    vpr: number,
  ) {
    switch (d.type as DrawingType) {
      case 'trendline': {
        // 1 锚点 = 进行中的 draft（首点已落，等第二击）：只画起点圆点提示
        if (d.anchors.length === 1) {
          const a = d.anchors[0]
          const ax = this._timeToX?.(a.time)
          const ay = this._priceToY?.(a.price)
          if (ax === null || ax === undefined || ay === null || ay === undefined) return
          ctx.beginPath()
          ctx.arc(toX(ax), toY(ay), Math.max(3 * vpr, ctx.lineWidth), 0, Math.PI * 2)
          ctx.fill()
          return
        }
        if (d.anchors.length < 2) return
        const a = d.anchors[0]
        const b = d.anchors[1]
        const ax = this._timeToX?.(a.time)
        const ay = this._priceToY?.(a.price)
        const bx = this._timeToX?.(b.time)
        const by = this._priceToY?.(b.price)
        if (ax === null || ax === undefined || ay === null || ay === undefined || bx === null || bx === undefined || by === null || by === undefined) return
        const margin = clip.w + clip.h
        const [ex1, ey1, ex2, ey2] = extendLine(toX(ax), toY(ay), toX(bx), toY(by), margin)
        const clipped = clipLineToRect(ex1, ey1, ex2, ey2, clip)
        if (!clipped) return
        ctx.beginPath()
        ctx.moveTo(clipped[0], clipped[1])
        ctx.lineTo(clipped[2], clipped[3])
        ctx.stroke()
        const r = Math.max(2 * vpr, ctx.lineWidth + vpr)
        for (const [px, py] of [[toX(ax), toY(ay)], [toX(bx), toY(by)]] as const) {
          ctx.beginPath()
          ctx.arc(px, py, r, 0, Math.PI * 2)
          ctx.fill()
        }
        break
      }
      case 'horizontal': {
        const anchor = d.anchors[0]
        const y = this._priceToY?.(anchor.price)
        if (y === null || y === undefined) return
        const yy = toY(y)
        ctx.beginPath()
        ctx.moveTo(0, yy)
        ctx.lineTo(clip.w, yy)
        ctx.stroke()
        ctx.font = `${9 * vpr}px ui-monospace, monospace`
        ctx.textBaseline = 'bottom'
        ctx.fillStyle = this._theme.accent
        ctx.textAlign = 'right'
        ctx.fillText(String(anchor.price), clip.w - 3 * hpr, yy - 3 * vpr)
        break
      }
      case 'marker': {
        const anchor = d.anchors[0]
        const x = this._timeToX?.(anchor.time)
        const y = this._priceToY?.(anchor.price)
        if (x === null || x === undefined || y === null || y === undefined) return
        const r = 6 * vpr
        ctx.beginPath()
        ctx.arc(toX(x), toY(y), r, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
        if (d.label) {
          ctx.font = `${10 * vpr}px ui-monospace, monospace`
          ctx.textAlign = 'left'
          ctx.textBaseline = 'bottom'
          ctx.fillStyle = this._theme.accent
          ctx.fillText(d.label, toX(x) + r + 3 * hpr, toY(y) - r + 2 * vpr)
        }
        break
      }
      case 'executionArrow': {
        const anchor = d.anchors[0]
        const x = this._timeToX?.(anchor.time)
        const y = this._priceToY?.(anchor.price)
        if (x === null || x === undefined || y === null || y === undefined) return
        const cx = toX(x)
        const cy = toY(y)
        const s = 6 * vpr
        ctx.beginPath()
        ctx.moveTo(cx, cy + s)
        ctx.lineTo(cx, cy - s * 0.4)
        ctx.stroke()
        ctx.beginPath()
        ctx.moveTo(cx - s * 0.65, cy - s * 0.4)
        ctx.lineTo(cx + s * 0.65, cy - s * 0.4)
        ctx.lineTo(cx, cy - s * 1.5)
        ctx.closePath()
        ctx.fill()
        if (d.label) {
          ctx.font = `${10 * vpr}px ui-monospace, monospace`
          ctx.textAlign = 'left'
          ctx.textBaseline = 'bottom'
          ctx.fillStyle = this._theme.accent
          ctx.fillText(d.label, cx + s + 3 * hpr, cy + s - 2 * vpr)
        }
        break
      }
    }
  }
}

// ─── Pane view ────────────────────────────────────────────────────────────────

class DrawingsPaneView implements IPrimitivePaneView {
  private _data: Drawing[]
  private _theme: DrawingsTheme
  private _timeToX: DrawingsTimeToX
  private _priceToY: DrawingsPriceToY

  constructor(data: Drawing[], theme: DrawingsTheme) {
    this._data = data
    this._theme = theme
    this._timeToX = null
    this._priceToY = null
  }

  update(data: Drawing[], theme: DrawingsTheme, timeToX: DrawingsTimeToX, priceToY: DrawingsPriceToY) {
    this._data = data
    this._theme = theme
    this._timeToX = timeToX
    this._priceToY = priceToY
  }

  renderer(): IPrimitivePaneRenderer {
    return new DrawingsRenderer(this._data, this._theme, this._timeToX, this._priceToY)
  }

  zOrder(): 'bottom' | 'normal' | 'top' {
    return 'top'
  }
}

// ─── Public primitive ─────────────────────────────────────────────────────────

export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  private _data: Drawing[]
  private _theme: DrawingsTheme
  private _view: DrawingsPaneView
  private _series: ISeriesApi<keyof SeriesOptionsMap, Time> | null = null
  private _chart: IChartApiBase<Time> | null = null
  private _requestUpdate?: () => void

  constructor(drawings: Drawing[], theme: DrawingsTheme) {
    this._theme = theme
    this._data = drawings
    this._view = new DrawingsPaneView(this._data, this._theme)
  }

  attached(param: SeriesAttachedParameter<Time>) {
    this._series = param.series as ISeriesApi<keyof SeriesOptionsMap, Time>
    this._chart = param.chart as IChartApiBase<Time>
    this._requestUpdate = param.requestUpdate
    this._requestUpdate?.()
  }

  detached() {
    this._series = null
    this._chart = null
    this._requestUpdate = undefined
  }

  updateDrawings(drawings: Drawing[]) {
    this._data = drawings
    this._requestUpdate?.()
  }

  updateTheme(theme: DrawingsTheme) {
    this._theme = theme
    this._requestUpdate?.()
  }

  updateAllViews() {
    const chart = this._chart
    const series = this._series
    const timeToX = chart ? (t: number) => {
      const c = chart.timeScale().timeToCoordinate(t as Time)
      return c === null || c === undefined ? null : (c as number)
    } : null
    const priceToY = series ? (p: number) => {
      const c = series.priceToCoordinate(p)
      return c === null || c === undefined ? null : (c as number)
    } : null
    this._view.update(this._data, this._theme, timeToX, priceToY)
  }

  paneViews() {
    return [this._view]
  }
}
