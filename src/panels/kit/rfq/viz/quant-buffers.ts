// SPDX-License-Identifier: AGPL-3.0-only
// Zero-copy Float32Array buffer readers, KatanaUI MatrixHeat adapters, and
// CSS-token canvas palette readers for @katanaview/options-wasm visualizations.

import {
  GREEKS_PROFILE_STRIDE,
  SCENARIO_CELL_STRIDE,
  SVI_CELL_STRIDE,
} from '@katanaview/options-wasm'

export interface SviCellView {
  readonly logMoneyness: number
  readonly timeToExpiryYears: number
  readonly impliedVol: number
  readonly durrlemanDensity: number
  readonly butterflyArbitrage: boolean
  readonly calendarArbitrage: boolean
}

export interface ScenarioCellView {
  readonly spotShiftPct: number
  readonly volShiftAbs: number
  readonly fullRevalPnlUsd: number
  readonly taylorApproxPnlUsd: number
  readonly nonlinearityGapUsd: number
  readonly shockedDelta: number
  readonly shockedGamma: number
}

export interface GreeksProfilePointView {
  readonly spot: number
  readonly priceUsd: number
  readonly delta: number
  readonly gamma: number
  readonly vega: number
  readonly thetaPerDay: number
  readonly vanna: number
  readonly volga: number
  readonly charmPerDay: number
  readonly hedgedDelta: number
}

export interface MatrixHeatColumnDef {
  readonly id: string
  readonly label: string
}

export interface MatrixHeatCellDef {
  readonly value: number
  readonly reason?: string
}

export interface MatrixHeatRowDef {
  readonly id: string
  readonly label: string
  readonly cells: readonly (MatrixHeatCellDef | null)[]
}

export interface QuantCanvasPalette {
  readonly bgSurface: string
  readonly bgPlate: string
  readonly lineHair: string
  readonly chartGrid: string
  readonly chartAxis: string
  readonly chartBench: string
  readonly inkPrimary: string
  readonly inkSecondary: string
  readonly inkMuted: string
  readonly signalOrange: string
  readonly signalAmber: string
  readonly signalRed: string
  readonly signalBlue: string
  readonly pnlUp: string
  readonly pnlDown: string
  readonly series1: string
  readonly series2: string
  readonly series3: string
  readonly series4: string
  readonly poc: string
  readonly seq: readonly [string, string, string, string, string, string]
}

export function readCssToken(style: CSSStyleDeclaration | null, token: string, fallback: string): string {
  if (!style) return fallback
  const value = style.getPropertyValue(token).trim()
  return value.length > 0 ? value : fallback
}

export function readQuantCanvasPalette(element: Element | null): QuantCanvasPalette {
  const target = element ?? (typeof document !== 'undefined' ? document.documentElement : null)
  const style = target && typeof getComputedStyle === 'function' ? getComputedStyle(target) : null
  const textFallback = 'CanvasText'
  const bgFallback = 'Canvas'
  const seq1 = readCssToken(style, '--seq-100', bgFallback)
  const seq2 = readCssToken(style, '--seq-200', bgFallback)
  const seq3 = readCssToken(style, '--seq-300', textFallback)
  const seq4 = readCssToken(style, '--seq-400', textFallback)
  const seq5 = readCssToken(style, '--seq-500', textFallback)
  const seq6 = readCssToken(style, '--seq-600', textFallback)
  return {
    bgSurface: readCssToken(style, '--bg-100', bgFallback),
    bgPlate: readCssToken(style, '--bg-200', bgFallback),
    lineHair: readCssToken(style, '--line-100', textFallback),
    chartGrid: readCssToken(style, '--chart-grid', textFallback),
    chartAxis: readCssToken(style, '--chart-axis', textFallback),
    chartBench: readCssToken(style, '--chart-bench', textFallback),
    inkPrimary: readCssToken(style, '--ink-100', textFallback),
    inkSecondary: readCssToken(style, '--ink-200', textFallback),
    inkMuted: readCssToken(style, '--ink-300', textFallback),
    signalOrange: readCssToken(style, '--signal-orange', textFallback),
    signalAmber: readCssToken(style, '--signal-amber', textFallback),
    signalRed: readCssToken(style, '--signal-red', textFallback),
    signalBlue: readCssToken(style, '--signal-blue', textFallback),
    pnlUp: readCssToken(style, '--pnl-up', textFallback),
    pnlDown: readCssToken(style, '--pnl-down', textFallback),
    series1: readCssToken(style, '--series-1', textFallback),
    series2: readCssToken(style, '--series-2', textFallback),
    series3: readCssToken(style, '--series-3', textFallback),
    series4: readCssToken(style, '--series-4', textFallback),
    poc: readCssToken(style, '--poc', textFallback),
    seq: [seq1, seq2, seq3, seq4, seq5, seq6],
  }
}

export function readSviCell(buffer: Float32Array, cellIndex: number): SviCellView | null {
  const b = cellIndex * SVI_CELL_STRIDE
  if (b + SVI_CELL_STRIDE > buffer.length) return null
  return {
    logMoneyness: buffer[b]!,
    timeToExpiryYears: buffer[b + 1]!,
    impliedVol: buffer[b + 2]!,
    durrlemanDensity: buffer[b + 3]!,
    butterflyArbitrage: buffer[b + 4]! > 0.5,
    calendarArbitrage: buffer[b + 5]! > 0.5,
  }
}

export function readScenarioCell(buffer: Float32Array, cellIndex: number): ScenarioCellView | null {
  const b = cellIndex * SCENARIO_CELL_STRIDE
  if (b + SCENARIO_CELL_STRIDE > buffer.length) return null
  return {
    spotShiftPct: buffer[b]!,
    volShiftAbs: buffer[b + 1]!,
    fullRevalPnlUsd: buffer[b + 2]!,
    taylorApproxPnlUsd: buffer[b + 3]!,
    nonlinearityGapUsd: buffer[b + 4]!,
    shockedDelta: buffer[b + 5]!,
    shockedGamma: buffer[b + 6]!,
  }
}

export function readGreeksProfilePoint(buffer: Float32Array, index: number): GreeksProfilePointView | null {
  const b = index * GREEKS_PROFILE_STRIDE
  if (b + GREEKS_PROFILE_STRIDE > buffer.length) return null
  return {
    spot: buffer[b]!,
    priceUsd: buffer[b + 1]!,
    delta: buffer[b + 2]!,
    gamma: buffer[b + 3]!,
    vega: buffer[b + 4]!,
    thetaPerDay: buffer[b + 5]!,
    vanna: buffer[b + 6]!,
    volga: buffer[b + 7]!,
    charmPerDay: buffer[b + 8]!,
    hedgedDelta: buffer[b + 9]!,
  }
}

export function buildSviMatrixData(
  surfaceBuffer: Float32Array,
  expiryLabels: readonly string[],
  kSteps: number,
): {
  readonly columns: readonly MatrixHeatColumnDef[]
  readonly rows: readonly MatrixHeatRowDef[]
  readonly minIv: number
  readonly maxIv: number
  readonly arbCount: number
} {
  const cols = Math.max(kSteps, 2)
  const columns: MatrixHeatColumnDef[] = []
  for (let c = 0; c < cols; c++) {
    const first = readSviCell(surfaceBuffer, c)
    const label = first ? `${first.logMoneyness >= 0 ? '+' : ''}${first.logMoneyness.toFixed(2)}` : `k${c}`
    columns.push({ id: String(c), label })
  }
  let minIv = Number.POSITIVE_INFINITY
  let maxIv = 0
  let arbCount = 0
  const rows: MatrixHeatRowDef[] = expiryLabels.map((expiry, r) => {
    const cells: (MatrixHeatCellDef | null)[] = []
    for (let c = 0; c < cols; c++) {
      const cell = readSviCell(surfaceBuffer, r * cols + c)
      if (!cell) {
        cells.push(null)
        continue
      }
      if (cell.impliedVol < minIv) minIv = cell.impliedVol
      if (cell.impliedVol > maxIv) maxIv = cell.impliedVol
      const arbTags: string[] = []
      if (cell.butterflyArbitrage) arbTags.push('BUTTERFLY ARB')
      if (cell.calendarArbitrage) arbTags.push('CALENDAR ARB')
      if (arbTags.length > 0) arbCount++
      const reason =
        arbTags.length > 0
          ? `${arbTags.join(' + ')} · g(k)=${cell.durrlemanDensity.toFixed(4)}`
          : `g(k)=${cell.durrlemanDensity.toFixed(4)}`
      cells.push({ value: cell.impliedVol * 100, reason })
    }
    return { id: String(r), label: expiry, cells }
  })
  return {
    columns,
    rows,
    minIv: Number.isFinite(minIv) ? minIv : 0,
    maxIv: maxIv > 0 ? maxIv : 1,
    arbCount,
  }
}

export function buildScenarioMatrixData(
  scenarioBuffer: Float32Array,
  spotShifts: readonly number[],
  volShifts: readonly number[],
  metricSelector: (cell: ScenarioCellView) => number,
): {
  readonly columns: readonly MatrixHeatColumnDef[]
  readonly rows: readonly MatrixHeatRowDef[]
  readonly worstPnlUsd: number
  readonly bestPnlUsd: number
} {
  const columns: MatrixHeatColumnDef[] = volShifts.map((dv, c) => ({
    id: String(c),
    label: `${dv >= 0 ? '+' : ''}${(dv * 100).toFixed(0)}pt`,
  }))
  let worstPnlUsd = Number.POSITIVE_INFINITY
  let bestPnlUsd = Number.NEGATIVE_INFINITY
  const rows: MatrixHeatRowDef[] = spotShifts.map((ds, r) => {
    const cells: (MatrixHeatCellDef | null)[] = volShifts.map((_, c) => {
      const cell = readScenarioCell(scenarioBuffer, r * volShifts.length + c)
      if (!cell) return null
      const val = metricSelector(cell)
      if (val < worstPnlUsd) worstPnlUsd = val
      if (val > bestPnlUsd) bestPnlUsd = val
      return {
        value: val,
        reason: `Full ${cell.fullRevalPnlUsd.toFixed(0)} · Taylor ${cell.taylorApproxPnlUsd.toFixed(0)} · Gap ${cell.nonlinearityGapUsd.toFixed(0)} USD`,
      }
    })
    return {
      id: String(r),
      label: `${ds >= 0 ? '+' : ''}${(ds * 100).toFixed(0)}%`,
      cells,
    }
  })
  return {
    columns,
    rows,
    worstPnlUsd: Number.isFinite(worstPnlUsd) ? worstPnlUsd : 0,
    bestPnlUsd: Number.isFinite(bestPnlUsd) ? bestPnlUsd : 0,
  }
}

/** Token-driven sequential palette bucket lookup (no hardcoded RGB literals). */
export function volSurfaceRgb(
  iv: number,
  minIv: number,
  maxIv: number,
  isArb: boolean,
  palette?: QuantCanvasPalette,
): string {
  if (isArb) return palette ? palette.signalRed : 'var(--signal-red)'
  const span = Math.max(maxIv - minIv, 1e-6)
  const u = Math.max(0, Math.min(1, (iv - minIv) / span))
  const bucket = Math.min(5, Math.floor(u * 6))
  if (palette) return palette.seq[bucket]!
  return `var(--seq-${(bucket + 1) * 100})`
}

/** Token-driven diverging P&L color lookup respecting data-updown (intl / cn). */
export function divergingPnlRgb(value: number, maxAbs: number, palette?: QuantCanvasPalette): string {
  const scale = maxAbs > 1e-9 ? Math.max(-1, Math.min(1, value / maxAbs)) : 0
  if (Math.abs(scale) < 0.04) return palette ? palette.bgPlate : 'var(--bg-300)'
  if (scale > 0) return palette ? palette.pnlUp : 'var(--pnl-up)'
  return palette ? palette.pnlDown : 'var(--pnl-down)'
}

export function hitTestGridCell(
  offsetX: number,
  offsetY: number,
  width: number,
  height: number,
  rows: number,
  cols: number,
): { readonly row: number; readonly col: number } | null {
  if (width <= 0 || height <= 0 || rows <= 0 || cols <= 0) return null
  const col = Math.floor((offsetX / width) * cols)
  const row = Math.floor((offsetY / height) * rows)
  if (row < 0 || row >= rows || col < 0 || col >= cols) return null
  return { row, col }
}
