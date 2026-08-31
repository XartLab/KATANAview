/**
 * VRVP — Visible Range Volume Profile  (lightweight-charts v5 ISeriesPrimitive)
 *
 * Renders horizontal volume bars on the right side of the main pane.
 * POC = accent color; value-area bins = primary; others = faint fill.
 * A dashed POC line spans the full width.
 *
 * Note: CanvasRenderingTarget2D comes from 'fancy-canvas' (a peer dep of lwc).
 * We avoid importing it directly and instead use a minimal duck-typed interface
 * so we don't need to add fancy-canvas as an explicit dependency.
 */
import type { Candle } from './market-data'

// Keep the primitive self-contained. The chart package is loaded dynamically by
// the chart adapter, so this module must not require its type package at build
// time (the primitive only relies on this small structural subset).
type Time = unknown

interface ISeriesApi<T> {
  priceToCoordinate(price: number): number | null | undefined
}

interface SeriesAttachedParameter<T> {
  series: ISeriesApi<T>
  requestUpdate: () => void
}

interface IPrimitivePaneRenderer {
  draw(target: unknown): void
}

interface IPrimitivePaneView {
  renderer(): IPrimitivePaneRenderer
  zOrder(): 'bottom' | 'normal' | 'top'
}

interface ISeriesPrimitive<T> {
  attached(param: SeriesAttachedParameter<T>): void
  detached(): void
  updateAllViews(): void
  paneViews(): IPrimitivePaneView[]
}

// ─── Theme ───────────────────────────────────────────────────────────────────

export type VrvpTheme = {
  bar: string
  va: string
  poc: string
  pocLine: string
}

export function readVrvpTheme(): VrvpTheme {
  if (typeof document === 'undefined') {
    return { bar: 'rgba(78,227,138,0.18)', va: 'rgba(78,227,138,0.32)', poc: 'rgba(255,180,67,0.80)', pocLine: 'rgba(255,180,67,0.45)' }
  }
  const s = getComputedStyle(document.documentElement)
  const get = (v: string) => s.getPropertyValue(v).trim()
  return {
    bar: get('--term-vp-bar') || 'rgba(78,227,138,0.18)',
    va: get('--term-vp-va') || 'rgba(78,227,138,0.32)',
    poc: get('--term-vp-poc') || 'rgba(255,180,67,0.80)',
    pocLine: get('--term-vp-poc-line') || 'rgba(255,180,67,0.45)',
  }
}

// ─── VRVP data ────────────────────────────────────────────────────────────────

type VrvpBin = { price: number; volume: number; isPoc: boolean; isVa: boolean }
type VrvpData = { bins: VrvpBin[]; pocPrice: number; maxVol: number }

function buildVrvp(candles: Candle[]): VrvpData {
  if (candles.length === 0) return { bins: [], pocPrice: 0, maxVol: 0 }

  const lo = Math.min(...candles.map((c) => c.low))
  const hi = Math.max(...candles.map((c) => c.high))
  const BIN_COUNT = 80
  const binSize = (hi - lo) / BIN_COUNT || 1

  const vols = new Float64Array(BIN_COUNT)
  for (const c of candles) {
    const loIdx = Math.max(0, Math.floor((c.low - lo) / binSize))
    const hiIdx = Math.min(BIN_COUNT - 1, Math.floor((c.high - lo) / binSize))
    const span = Math.max(1, hiIdx - loIdx + 1)
    const vol = c.volume / span
    for (let i = loIdx; i <= hiIdx; i++) vols[i] += vol
  }

  let pocIdx = 0, maxVol = 0
  for (let i = 0; i < BIN_COUNT; i++) {
    if (vols[i] > maxVol) { maxVol = vols[i]; pocIdx = i }
  }

  const totalVol = vols.reduce((s, v) => s + v, 0)
  let vaVol = vols[pocIdx], vaLo = pocIdx, vaHi = pocIdx
  while (vaVol / totalVol < 0.70 && (vaLo > 0 || vaHi < BIN_COUNT - 1)) {
    const up = vaHi < BIN_COUNT - 1 ? vols[vaHi + 1] : -1
    const dn = vaLo > 0 ? vols[vaLo - 1] : -1
    if (up >= dn) { vaHi++; vaVol += vols[vaHi] }
    else { vaLo--; vaVol += vols[vaLo] }
  }

  const bins: VrvpBin[] = []
  for (let i = 0; i < BIN_COUNT; i++) {
    if (vols[i] === 0) continue
    bins.push({ price: lo + (i + 0.5) * binSize, volume: vols[i], isPoc: i === pocIdx, isVa: i >= vaLo && i <= vaHi })
  }

  return { bins, pocPrice: lo + (pocIdx + 0.5) * binSize, maxVol }
}

// ─── Renderer ─────────────────────────────────────────────────────────────────

// Minimal duck-type for fancy-canvas CanvasRenderingTarget2D
interface FancyTarget {
  useBitmapCoordinateSpace(cb: (scope: { context: CanvasRenderingContext2D; bitmapSize: { width: number; height: number }; horizontalPixelRatio: number; verticalPixelRatio: number }) => void): void
}

class VrvpRenderer implements IPrimitivePaneRenderer {
  constructor(
    private _data: VrvpData,
    private _theme: VrvpTheme,
    private _barWidthPct: number,
    private _priceToY: ((p: number) => number | null) | null,
  ) {}

  draw(target: unknown) {
    (target as FancyTarget).useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio, verticalPixelRatio }) => {
      const { bins, pocPrice, maxVol } = this._data
      if (bins.length === 0 || !this._priceToY || maxVol === 0) return

      const pW = bitmapSize.width
      const maxBarW = Math.round(pW * this._barWidthPct)

      const toY = (price: number): number | null => {
        const c = this._priceToY!(price)
        return c === null ? null : Math.round(c * verticalPixelRatio)
      }

      // compute pixel height per bin from sorted adjacent bins
      const sorted = [...bins].sort((a, b) => a.price - b.price)
      let binPxH = 4 * verticalPixelRatio
      if (sorted.length >= 2) {
        const y0 = toY(sorted[0].price), y1 = toY(sorted[1].price)
        if (y0 !== null && y1 !== null) binPxH = Math.max(1, Math.abs(y1 - y0))
      }

      for (const bin of bins) {
        const cy = toY(bin.price)
        if (cy === null) continue
        const barW = Math.round((bin.volume / maxVol) * maxBarW)
        if (barW < 1) continue
        ctx.fillStyle = bin.isPoc ? this._theme.poc : bin.isVa ? this._theme.va : this._theme.bar
        ctx.fillRect(pW - barW, cy - binPxH / 2, barW, Math.max(1, binPxH - verticalPixelRatio))
      }

      // POC dashed line
      const pocY = toY(pocPrice)
      if (pocY !== null) {
        ctx.strokeStyle = this._theme.pocLine
        ctx.lineWidth = Math.max(1, verticalPixelRatio)
        ctx.setLineDash([4 * horizontalPixelRatio, 4 * horizontalPixelRatio])
        ctx.beginPath(); ctx.moveTo(0, pocY); ctx.lineTo(pW, pocY); ctx.stroke()
        ctx.setLineDash([])
      }
    })
  }
}

// ─── Pane view ────────────────────────────────────────────────────────────────

class VrvpPaneView implements IPrimitivePaneView {
  private _data: VrvpData
  private _theme: VrvpTheme
  private _barWidthPct: number
  private _priceToY: ((p: number) => number | null) | null

  constructor(data: VrvpData, theme: VrvpTheme, barWidthPct: number) {
    this._data = data
    this._theme = theme
    this._barWidthPct = barWidthPct
    this._priceToY = null
  }

  update(data: VrvpData, theme: VrvpTheme, priceToY: ((p: number) => number | null) | null) {
    this._data = data
    this._theme = theme
    this._priceToY = priceToY
  }

  renderer(): IPrimitivePaneRenderer {
    return new VrvpRenderer(this._data, this._theme, this._barWidthPct, this._priceToY)
  }

  zOrder(): 'bottom' | 'normal' | 'top' { return 'bottom' }
}

// ─── Public primitive ─────────────────────────────────────────────────────────

export class VrvpPrimitive implements ISeriesPrimitive<Time> {
  private _data: VrvpData
  private _theme: VrvpTheme
  private _barWidthPct: number
  private _view: VrvpPaneView
  private _series: ISeriesApi<Time> | null = null
  private _requestUpdate?: () => void

  constructor(candles: Candle[], theme: VrvpTheme, barWidthPct = 0.18) {
    this._theme = theme
    this._barWidthPct = barWidthPct
    this._data = buildVrvp(candles)
    this._view = new VrvpPaneView(this._data, this._theme, this._barWidthPct)
  }

  attached(param: SeriesAttachedParameter<Time>) {
    this._series = param.series as ISeriesApi<Time>
    this._requestUpdate = param.requestUpdate
    this._requestUpdate?.()
  }

  detached() {
    this._series = null
    this._requestUpdate = undefined
  }

  updateData(candles: Candle[]) {
    this._data = buildVrvp(candles)
    this._requestUpdate?.()
  }

  updateTheme(theme: VrvpTheme) {
    this._theme = theme
    this._requestUpdate?.()
  }

  updateAllViews() {
    const priceToY = this._series
      ? (p: number) => {
          const c = this._series!.priceToCoordinate(p)
          return c === undefined || c === null ? null : (c as number)
        }
      : null
    this._view.update(this._data, this._theme, priceToY)
  }

  paneViews() { return [this._view] }
}
