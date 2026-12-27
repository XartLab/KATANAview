// SPDX-License-Identifier: AGPL-3.0-only
// Native KatanaUI StressTest & GreeksBoard panel: @katana-ui/react/quant MatrixHeat (diverging),
// Segmented mode/Greek selectors, Lcd/Led readouts, and token-driven 8-Greek spot-sweep Canvas2D (#2450, #2042).

import '../../../styles/rfq-quant.css'
import { MatrixHeat } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { GREEKS_PROFILE_STRIDE } from '@katanaview/options-wasm'
import { useThemeRevision } from '../../../styles/appearance'
import { DotMatrix } from '../../../ui/DotMatrix'
import { Lcd } from '../../../ui/Lcd'
import { Led } from '../../../ui/Led'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip, type StatItem } from '../../../ui/StatStrip'
import {
  buildScenarioMatrixData,
  readGreeksProfilePoint,
  readQuantCanvasPalette,
  readScenarioCell,
  type GreeksProfilePointView,
  type ScenarioCellView,
} from './viz/quant-buffers.ts'

export type ScenarioDisplayMode = 'full_reval' | 'taylor' | 'nonlinearity_gap'
export type GreekCurveKind = 'delta' | 'gamma' | 'vega' | 'vanna' | 'volga' | 'charm'

export interface RfqScenarioHeatmapCanvasProps {
  readonly scenarioBuffer: Float32Array
  readonly spotShifts: readonly number[]
  readonly volShifts: readonly number[]
  readonly greeksProfileBuffer?: Float32Array | null
}

function cellMetric(cell: ScenarioCellView, mode: ScenarioDisplayMode): number {
  if (mode === 'taylor') return cell.taylorApproxPnlUsd
  if (mode === 'nonlinearity_gap') return cell.nonlinearityGapUsd
  return cell.fullRevalPnlUsd
}

function pickGreekValue(pt: GreeksProfilePointView, greek: GreekCurveKind): number {
  if (greek === 'gamma') return pt.gamma
  if (greek === 'vega') return pt.vega
  if (greek === 'vanna') return pt.vanna
  if (greek === 'volga') return pt.volga
  if (greek === 'charm') return pt.charmPerDay
  return pt.delta
}

function drawGreekProfile(
  canvas: HTMLCanvasElement | null,
  buffer: Float32Array,
  greek: GreekCurveKind,
  container: Element | null,
): void {
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const n = Math.floor(buffer.length / GREEKS_PROFILE_STRIDE)
  if (n < 2) return
  const palette = readQuantCanvasPalette(container)
  const w = canvas.width
  const h = canvas.height
  const pad = 16
  ctx.clearRect(0, 0, w, h)

  const primary: number[] = []
  const hedged: number[] = []
  for (let i = 0; i < n; i++) {
    const pt = readGreeksProfilePoint(buffer, i)
    if (!pt) continue
    primary.push(pickGreekValue(pt, greek))
    hedged.push(pt.hedgedDelta)
  }
  const all = greek === 'delta' ? [...primary, ...hedged] : primary
  const minY = Math.min(...all, 0)
  const maxY = Math.max(...all, 0)
  const span = Math.max(maxY - minY, 1e-9)

  // Grid + zero axis + current spot vertical reference (center)
  ctx.strokeStyle = palette.chartGrid
  ctx.lineWidth = 1
  for (let g = 0; g <= 3; g++) {
    const y = pad + ((h - 2 * pad) * g) / 3
    ctx.beginPath()
    ctx.moveTo(pad, y)
    ctx.lineTo(w - pad, y)
    ctx.stroke()
  }
  const zeroY = h - pad - ((0 - minY) / span) * (h - 2 * pad)
  ctx.strokeStyle = palette.chartAxis
  ctx.beginPath()
  ctx.moveTo(pad, zeroY)
  ctx.lineTo(w - pad, zeroY)
  ctx.stroke()

  const spotX = pad + 0.5 * (w - 2 * pad)
  ctx.strokeStyle = palette.poc
  ctx.setLineDash([3, 3])
  ctx.beginPath()
  ctx.moveTo(spotX, pad)
  ctx.lineTo(spotX, h - pad)
  ctx.stroke()
  ctx.setLineDash([])

  // Primary Greek curve (series-1 / ink-100 solid)
  ctx.strokeStyle = palette.series1
  ctx.lineWidth = 2
  ctx.beginPath()
  for (let i = 0; i < primary.length; i++) {
    const x = pad + (i / (primary.length - 1)) * (w - 2 * pad)
    const y = h - pad - ((primary[i]! - minY) / span) * (h - 2 * pad)
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.stroke()

  // Perp-hedged delta comparison (chart-bench dashed, matching GreeksBoard spec)
  if (greek === 'delta' && hedged.length === primary.length) {
    ctx.strokeStyle = palette.chartBench
    ctx.lineWidth = 1.5
    ctx.setLineDash([4, 4])
    ctx.beginPath()
    for (let i = 0; i < hedged.length; i++) {
      const x = pad + (i / (hedged.length - 1)) * (w - 2 * pad)
      const y = h - pad - ((hedged[i]! - minY) / span) * (h - 2 * pad)
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
    ctx.setLineDash([])
  }
}

export function RfqScenarioHeatmapCanvas({
  scenarioBuffer,
  spotShifts,
  volShifts,
  greeksProfileBuffer,
}: RfqScenarioHeatmapCanvasProps): ReactElement | null {
  const { t } = useLingui()
  const themeRevision = useThemeRevision()
  const panelRef = useRef<HTMLElement | null>(null)
  const curveRef = useRef<HTMLCanvasElement | null>(null)
  const [mode, setMode] = useState<ScenarioDisplayMode>('full_reval')
  const [greek, setGreek] = useState<GreekCurveKind>('delta')
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const [selected, setSelected] = useState<{ row: number; col: number } | null>({
    row: Math.floor(spotShifts.length / 2),
    col: Math.floor(volShifts.length / 2),
  })

  const rows = spotShifts.length
  const cols = volShifts.length

  const matrix = useMemo(
    () => buildScenarioMatrixData(scenarioBuffer, spotShifts, volShifts, (cell) => cellMetric(cell, mode)),
    [scenarioBuffer, spotShifts, volShifts, mode],
  )

  const selectedCell = useMemo(() => {
    if (!selected || rows === 0 || cols === 0) return null
    const r = Math.min(selected.row, rows - 1)
    const c = Math.min(selected.col, cols - 1)
    return readScenarioCell(scenarioBuffer, r * cols + c)
  }, [scenarioBuffer, rows, cols, selected])

  useEffect(() => {
    if (!greeksProfileBuffer || view !== 'chart') return
    drawGreekProfile(curveRef.current, greeksProfileBuffer, greek, panelRef.current)
  }, [greeksProfileBuffer, greek, view, themeRevision])

  if (rows === 0 || cols === 0) return null

  const statItems: StatItem[] = [
    {
      id: 'worst-pnl',
      label: t`Worst Stress P&L`,
      value: `${matrix.worstPnlUsd.toFixed(0)} USD`,
      tone: matrix.worstPnlUsd < 0 ? 'danger' : 'neutral',
      hint: t`2D Spot × Vol grid (${rows}×${cols})`,
    },
    {
      id: 'best-pnl',
      label: t`Best Stress P&L`,
      value: `${matrix.bestPnlUsd >= 0 ? '+' : ''}${matrix.bestPnlUsd.toFixed(0)} USD`,
      tone: 'neutral',
      hint: mode === 'nonlinearity_gap' ? t`Full Reval − Taylor` : t`Mode: ${mode}`,
    },
  ]

  return (
    <section ref={panelRef} className="kc-rfq-viz-panel" aria-label={t`2D Scenario Stress and Greeks Profile`}>
      <header className="kc-rfq-viz-head">
        <span className="kc-rfq-viz-title">
          <Led state={matrix.worstPnlUsd < 0 ? 'warn' : 'ok'} label={t`Scenario stress status`} />
          <strong>{t`2D Spot × Vol Stress & GreeksBoard`}</strong>
        </span>
        <div className="kc-rfq-viz-controls">
          <Segmented
            size="sm"
            label={t`Scenario valuation mode`}
            value={mode}
            onValue={(next) => setMode(next as ScenarioDisplayMode)}
            options={[
              ['full_reval', t`Full Reval`],
              ['taylor', t`Taylor`],
              ['nonlinearity_gap', t`Gap`],
            ]}
          />
          <Segmented
            size="sm"
            label={t`Scenario view`}
            value={view}
            onValue={(next) => setView(next === 'table' ? 'table' : 'chart')}
            options={[
              ['chart', t`Heatmap`],
              ['table', t`Table`],
            ]}
          />
        </div>
      </header>

      <StatStrip label={t`Scenario stress summary`} items={statItems} />

      {view === 'table' ? (
        <div className="kc-rfq-table-wrap">
          <table className="kc-rfq-data-table">
            <thead>
              <tr>
                <th>{t`Spot \ Vol`}</th>
                {matrix.columns.map((col) => (
                  <th key={col.id}>{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.label}</td>
                  {row.cells.map((cell, cIdx) => (
                    <td
                      key={`${row.id}-${cIdx}`}
                      className={cell ? (cell.value >= 0 ? 'kc-rfq-pnl-up' : 'kc-rfq-pnl-down') : undefined}
                    >
                      {cell ? `${cell.value >= 0 ? '+' : ''}${cell.value.toFixed(0)}` : '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="kc-rfq-viz-split">
          <div className="kc-rfq-viz-block">
            <div className="kc-rfq-viz-subhead">
              <span>{t`Spot Shift × Vol Shift (USD)`}</span>
              <span>{t`Diverging scale (intl / cn aware)`}</span>
            </div>
            <MatrixHeat
              className="kc-rfq-scenario-matrix"
              columns={[...matrix.columns]}
              rows={[...matrix.rows]}
              sortable={false}
              scale="diverging"
              formatValue={(value) => `${value >= 0 ? '+' : ''}${value.toFixed(0)}`}
              selected={selected}
              onSelect={(row, col) => setSelected({ row: Number(row), col: Number(col) })}
              labels={{
                grid: t`2D Stress Matrix`,
                corner: t`Spot`,
                value: t`P&L (USD)`,
                reason: t`Breakdown`,
                legend: { low: t`Loss`, high: t`Gain` },
                cell: (spotLabel, volLabel, val, reason) => `Spot ${spotLabel} · Vol ${volLabel} · ${val} USD · ${reason ?? ''}`,
              }}
            />
          </div>

          {greeksProfileBuffer && (
            <div className="kc-rfq-viz-block">
              <div className="kc-rfq-viz-subhead">
                <span>{t`Spot-Sweep Greek Profile`}</span>
                <Segmented
                  size="sm"
                  label={t`Greek curve`}
                  value={greek}
                  onValue={(next) => setGreek(next as GreekCurveKind)}
                  options={[
                    ['delta', t`Δ`],
                    ['gamma', t`Γ`],
                    ['vega', t`Vega`],
                    ['vanna', t`Vanna`],
                    ['volga', t`Volga`],
                    ['charm', t`Charm`],
                  ]}
                />
              </div>
              <div className="kc-rfq-canvas-frame">
                <div className="kc-rfq-canvas-bg" aria-hidden="true">
                  <DotMatrix />
                </div>
                <canvas
                  ref={curveRef}
                  className="kc-rfq-canvas"
                  width={320}
                  height={180}
                  role="img"
                  aria-label={t`Greeks profile curve`}
                />
              </div>
              <div className="kc-rfq-viz-foot">
                <span>{greek === 'delta' ? t`Solid: Raw Δ · Dashed: Perp-Hedged Δ` : t`Analytical 1st/2nd-order Black-76 profile`}</span>
                <span>{t`Zero-copy WASM buffer`}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {selectedCell && (
        <div className="kc-rfq-readout-row" aria-live="polite">
          <Lcd
            label={t`Shock`}
            value={`${(selectedCell.spotShiftPct * 100).toFixed(0)}% / ${(selectedCell.volShiftAbs * 100).toFixed(0)}pt`}
          />
          <Lcd
            label={t`Full Reval`}
            value={`${selectedCell.fullRevalPnlUsd >= 0 ? '+' : ''}${selectedCell.fullRevalPnlUsd.toFixed(0)}`}
            tone={selectedCell.fullRevalPnlUsd < 0 ? 'danger' : undefined}
          />
          <Lcd label={t`Taylor`} value={`${selectedCell.taylorApproxPnlUsd >= 0 ? '+' : ''}${selectedCell.taylorApproxPnlUsd.toFixed(0)}`} />
          <Lcd label={t`Gap`} value={`${selectedCell.nonlinearityGapUsd >= 0 ? '+' : ''}${selectedCell.nonlinearityGapUsd.toFixed(0)}`} />
          <Lcd label={t`Shocked Δ`} value={selectedCell.shockedDelta.toFixed(4)} />
        </div>
      )}
    </section>
  )
}
