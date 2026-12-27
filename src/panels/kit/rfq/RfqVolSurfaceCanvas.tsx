// SPDX-License-Identifier: AGPL-3.0-only
// Native KatanaUI VolSurface panel: @katana-ui/react/quant MatrixHeat (sequential orange scale),
// token-driven Canvas2D smile curve & separate Durrleman g(k) no-arbitrage strip (#2442, #2449).

import '../../../styles/rfq-quant.css'
import { MatrixHeat } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { SmileSkewMetrics } from '@katanaview/options'
import { useThemeRevision } from '../../../styles/appearance'
import { DotMatrix } from '../../../ui/DotMatrix'
import { Lcd } from '../../../ui/Lcd'
import { Led } from '../../../ui/Led'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip, type StatItem } from '../../../ui/StatStrip'
import {
  buildSviMatrixData,
  readQuantCanvasPalette,
  readSviCell,
  type SviCellView,
} from './viz/quant-buffers.ts'

export interface RfqVolSurfaceCanvasProps {
  readonly surfaceBuffer: Float32Array
  readonly expiryLabels: readonly string[]
  readonly kSteps: number
  readonly skew25Delta?: SmileSkewMetrics | null
}

function drawSmileAndDurrleman(
  smileCanvas: HTMLCanvasElement | null,
  durrCanvas: HTMLCanvasElement | null,
  surfaceBuffer: Float32Array,
  rowIndex: number,
  compareRowIndex: number | null,
  cols: number,
  container: Element | null,
): void {
  const palette = readQuantCanvasPalette(container)
  const rowCells: SviCellView[] = []
  const cmpCells: SviCellView[] = []
  for (let c = 0; c < cols; c++) {
    const cell = readSviCell(surfaceBuffer, rowIndex * cols + c)
    if (cell) rowCells.push(cell)
    if (compareRowIndex !== null && compareRowIndex !== rowIndex) {
      const cmp = readSviCell(surfaceBuffer, compareRowIndex * cols + c)
      if (cmp) cmpCells.push(cmp)
    }
  }
  if (rowCells.length < 2) return

  if (smileCanvas) {
    const ctx = smileCanvas.getContext('2d')
    if (ctx) {
      const w = smileCanvas.width
      const h = smileCanvas.height
      const pad = 16
      ctx.clearRect(0, 0, w, h)
      let minY = Number.POSITIVE_INFINITY
      let maxY = Number.NEGATIVE_INFINITY
      for (const c of [...rowCells, ...cmpCells]) {
        if (c.impliedVol < minY) minY = c.impliedVol
        if (c.impliedVol > maxY) maxY = c.impliedVol
      }
      const span = Math.max(maxY - minY, 0.02)
      // Grid & ATM k=0 vertical reference
      ctx.strokeStyle = palette.chartGrid
      ctx.lineWidth = 1
      for (let g = 0; g <= 3; g++) {
        const y = pad + ((h - 2 * pad) * g) / 3
        ctx.beginPath()
        ctx.moveTo(pad, y)
        ctx.lineTo(w - pad, y)
        ctx.stroke()
      }
      const atmIdx = rowCells.reduce(
        (best, cell, i) => (Math.abs(cell.logMoneyness) < Math.abs(rowCells[best]!.logMoneyness) ? i : best),
        0,
      )
      const atmX = pad + (atmIdx / (rowCells.length - 1)) * (w - 2 * pad)
      ctx.strokeStyle = palette.poc
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(atmX, pad)
      ctx.lineTo(atmX, h - pad)
      ctx.stroke()
      ctx.setLineDash([])

      if (cmpCells.length >= 2) {
        ctx.strokeStyle = palette.chartBench
        ctx.lineWidth = 1.5
        ctx.setLineDash([4, 4])
        ctx.beginPath()
        for (let i = 0; i < cmpCells.length; i++) {
          const x = pad + (i / (cmpCells.length - 1)) * (w - 2 * pad)
          const y = h - pad - ((cmpCells[i]!.impliedVol - minY) / span) * (h - 2 * pad)
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.stroke()
        ctx.setLineDash([])
      }

      ctx.strokeStyle = palette.signalOrange
      ctx.lineWidth = 2
      ctx.beginPath()
      for (let i = 0; i < rowCells.length; i++) {
        const x = pad + (i / (rowCells.length - 1)) * (w - 2 * pad)
        const y = h - pad - ((rowCells[i]!.impliedVol - minY) / span) * (h - 2 * pad)
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
  }

  // Separate Durrleman g(k) no-arbitrage density panel (dataviz.md: never use dual Y-axes)
  if (durrCanvas) {
    const ctx = durrCanvas.getContext('2d')
    if (ctx) {
      const w = durrCanvas.width
      const h = durrCanvas.height
      const pad = 12
      ctx.clearRect(0, 0, w, h)
      let minG = 0
      let maxG = 0.5
      for (const c of rowCells) {
        if (c.durrlemanDensity < minG) minG = c.durrlemanDensity
        if (c.durrlemanDensity > maxG) maxG = c.durrlemanDensity
      }
      const span = Math.max(maxG - minG, 0.1)
      const zeroY = h - pad - ((0 - minG) / span) * (h - 2 * pad)
      ctx.strokeStyle = palette.signalRed
      ctx.lineWidth = 1
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(pad, zeroY)
      ctx.lineTo(w - pad, zeroY)
      ctx.stroke()
      ctx.setLineDash([])

      const minCellG = rowCells.reduce((m, c) => Math.min(m, c.durrlemanDensity), Number.POSITIVE_INFINITY)
      ctx.strokeStyle = minCellG < 0 ? palette.signalRed : palette.pnlUp
      ctx.lineWidth = 1.75
      ctx.beginPath()
      for (let i = 0; i < rowCells.length; i++) {
        const x = pad + (i / (rowCells.length - 1)) * (w - 2 * pad)
        const y = h - pad - ((rowCells[i]!.durrlemanDensity - minG) / span) * (h - 2 * pad)
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
  }
}

export function RfqVolSurfaceCanvas({
  surfaceBuffer,
  expiryLabels,
  kSteps,
  skew25Delta,
}: RfqVolSurfaceCanvasProps): ReactElement | null {
  const { t } = useLingui()
  const themeRevision = useThemeRevision()
  const panelRef = useRef<HTMLElement | null>(null)
  const smileRef = useRef<HTMLCanvasElement | null>(null)
  const durrRef = useRef<HTMLCanvasElement | null>(null)
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const [selected, setSelected] = useState<{ row: number; col: number } | null>({ row: 0, col: Math.floor(kSteps / 2) })

  const rows = expiryLabels.length
  const cols = Math.max(kSteps, 2)

  const matrix = useMemo(() => buildSviMatrixData(surfaceBuffer, expiryLabels, cols), [surfaceBuffer, expiryLabels, cols])

  const activeRow = selected ? Math.min(selected.row, Math.max(rows - 1, 0)) : 0
  const compareRow = rows > 1 ? (activeRow === 0 ? rows - 1 : 0) : null
  const activeCell = useMemo(() => {
    if (rows === 0 || !selected) return null
    return readSviCell(surfaceBuffer, activeRow * cols + Math.min(selected.col, cols - 1))
  }, [surfaceBuffer, rows, cols, selected, activeRow])

  useEffect(() => {
    if (rows === 0 || view !== 'chart') return
    drawSmileAndDurrleman(smileRef.current, durrRef.current, surfaceBuffer, activeRow, compareRow, cols, panelRef.current)
  }, [surfaceBuffer, rows, cols, activeRow, compareRow, view, themeRevision])

  if (rows === 0) return null

  const statItems: StatItem[] = [
    {
      id: 'iv-range',
      label: t`IV Range`,
      value: `${(matrix.minIv * 100).toFixed(1)}%–${(matrix.maxIv * 100).toFixed(1)}%`,
      hint: t`${rows} tenors × ${cols} k-nodes`,
    },
    {
      id: 'arb-guard',
      label: t`Durrleman Guard`,
      value: matrix.arbCount === 0 ? t`PASS` : t`${matrix.arbCount} ARB`,
      tone: matrix.arbCount === 0 ? 'neutral' : 'danger',
      hint: t`g(k) >= 0 & dw/dT >= 0`,
    },
    ...(skew25Delta
      ? [
          {
            id: 'atm-iv',
            label: t`ATM IV`,
            value: `${(skew25Delta.atmIv * 100).toFixed(2)}%`,
            hint: t`25D RR ${(skew25Delta.riskReversal25d * 100).toFixed(2)}% · BF ${(skew25Delta.butterfly25d * 100).toFixed(2)}%`,
          },
        ]
      : []),
  ]

  return (
    <section ref={panelRef} className="kc-rfq-viz-panel" aria-label={t`SVI Volatility Surface`}>
      <header className="kc-rfq-viz-head">
        <span className="kc-rfq-viz-title">
          <Led state={matrix.arbCount === 0 ? 'ok' : 'danger'} label={matrix.arbCount === 0 ? t`Arbitrage free` : t`Arbitrage detected`} />
          <strong>{t`SVI Volatility Surface`}</strong>
        </span>
        <div className="kc-rfq-viz-controls">
          <Segmented
            size="sm"
            label={t`Vol surface view`}
            value={view}
            onValue={(next) => setView(next === 'table' ? 'table' : 'chart')}
            options={[
              ['chart', t`Surface`],
              ['table', t`Table`],
            ]}
          />
        </div>
      </header>

      <StatStrip label={t`SVI surface metrics`} items={statItems} />

      {matrix.arbCount > 0 && (
        <p className="kc-rfq-viz-alert" role="alert">
          {t`Static arbitrage detected on ${matrix.arbCount} SVI grid nodes (g(k) < 0 or calendar variance inversion).`}
        </p>
      )}

      {view === 'table' ? (
        <div className="kc-rfq-table-wrap">
          <table className="kc-rfq-data-table">
            <thead>
              <tr>
                <th>{t`Expiry`}</th>
                {matrix.columns.map((col) => (
                  <th key={col.id}>{t`k=${col.label}`}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.rows.map((row, rIdx) => (
                <tr key={row.id}>
                  <td>{row.label}</td>
                  {row.cells.map((cell, cIdx) => {
                    const raw = readSviCell(surfaceBuffer, rIdx * cols + cIdx)
                    const isArb = Boolean(raw && (raw.butterflyArbitrage || raw.calendarArbitrage))
                    return (
                      <td key={`${row.id}-${cIdx}`} data-flag={isArb ? 'arb' : undefined}>
                        {cell ? `${cell.value.toFixed(2)}%` : '—'}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="kc-rfq-viz-split">
          <div className="kc-rfq-viz-block">
            <div className="kc-rfq-viz-subhead">
              <span>{t`Tenor × Log-Moneyness IV (%)`}</span>
              <span>{t`Sequential monochrome scale`}</span>
            </div>
            <MatrixHeat
              className="kc-rfq-vol-matrix"
              columns={[...matrix.columns]}
              rows={[...matrix.rows]}
              sortable={false}
              scale="sequential"
              formatValue={(value) => `${value.toFixed(1)}%`}
              selected={selected}
              onSelect={(row, col) => setSelected({ row: Number(row), col: Number(col) })}
              labels={{
                grid: t`SVI Implied Volatility Surface`,
                corner: t`Tenor`,
                value: t`IV`,
                reason: t`Durrleman g(k)`,
                legend: { low: `${(matrix.minIv * 100).toFixed(0)}%`, high: `${(matrix.maxIv * 100).toFixed(0)}%` },
                cell: (exp, kLabel, val, reason) => `${exp} · k=${kLabel} · IV ${val} · ${reason ?? ''}`,
              }}
            />
          </div>

          <div className="kc-rfq-viz-block">
            <div className="kc-rfq-viz-subhead">
              <span>{t`Smile Slice · ${expiryLabels[activeRow] ?? ''}`}</span>
              {compareRow !== null && <span>{t`Dashed: ${expiryLabels[compareRow] ?? ''}`}</span>}
            </div>
            <div className="kc-rfq-canvas-frame">
              <div className="kc-rfq-canvas-bg" aria-hidden="true">
                <DotMatrix />
              </div>
              <canvas
                ref={smileRef}
                className="kc-rfq-canvas"
                width={320}
                height={150}
                role="img"
                aria-label={t`SVI volatility smile curve`}
              />
            </div>
            <div className="kc-rfq-viz-subhead">
              <span>{t`Durrleman Density g(k) (arb-free >= 0)`}</span>
              <span>{t`Zero line dashed`}</span>
            </div>
            <div className="kc-rfq-canvas-frame">
              <canvas
                ref={durrRef}
                className="kc-rfq-canvas"
                width={320}
                height={78}
                role="img"
                aria-label={t`Durrleman density check`}
              />
            </div>
          </div>
        </div>
      )}

      {activeCell && (
        <div className="kc-rfq-readout-row" aria-live="polite">
          <Lcd label={t`Tenor`} value={expiryLabels[activeRow] ?? '—'} />
          <Lcd label={t`Log-k`} value={activeCell.logMoneyness.toFixed(3)} />
          <Lcd label={t`IV`} value={`${(activeCell.impliedVol * 100).toFixed(2)}%`} />
          <Lcd
            label={t`g(k)`}
            value={activeCell.durrlemanDensity.toFixed(4)}
            tone={activeCell.butterflyArbitrage ? 'danger' : undefined}
          />
        </div>
      )}
    </section>
  )
}
