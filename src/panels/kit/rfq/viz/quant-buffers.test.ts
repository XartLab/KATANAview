// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  GREEKS_PROFILE_STRIDE,
  SCENARIO_CELL_STRIDE,
  SVI_CELL_STRIDE,
} from '@katanaview/options-wasm'
import {
  buildScenarioMatrixData,
  buildSviMatrixData,
  divergingPnlRgb,
  hitTestGridCell,
  readCssToken,
  readGreeksProfilePoint,
  readQuantCanvasPalette,
  readScenarioCell,
  readSviCell,
  volSurfaceRgb,
} from './quant-buffers.ts'

describe('quant-buffers zero-copy readers & KatanaUI matrix adapters', () => {
  it('reads SVI cells and flags butterfly/calendar arbitrage in buildSviMatrixData', () => {
    const rows = 2
    const cols = 2
    const buf = new Float32Array(rows * cols * SVI_CELL_STRIDE)
    // Cell (0,0): k=-0.1, T=0.25, iv=0.55, g=0.42, no arb
    buf.set([-0.1, 0.25, 0.55, 0.42, 0, 0], 0 * SVI_CELL_STRIDE)
    // Cell (0,1): k=+0.1, T=0.25, iv=0.60, g=-0.05, butterfly arb
    buf.set([0.1, 0.25, 0.6, -0.05, 1, 0], 1 * SVI_CELL_STRIDE)
    // Cell (1,0): k=-0.1, T=0.5, iv=0.52, g=0.31, calendar arb
    buf.set([-0.1, 0.5, 0.52, 0.31, 0, 1], 2 * SVI_CELL_STRIDE)
    // Cell (1,1): k=+0.1, T=0.5, iv=0.58, g=0.28, clean
    buf.set([0.1, 0.5, 0.58, 0.28, 0, 0], 3 * SVI_CELL_STRIDE)

    expect(readSviCell(buf, 1)?.butterflyArbitrage).toBe(true)
    expect(readSviCell(buf, 99)).toBeNull()

    const matrix = buildSviMatrixData(buf, ['30D', '90D'], cols)
    expect(matrix.columns.map((c) => c.label)).toEqual(['-0.10', '+0.10'])
    expect(matrix.rows.map((r) => r.label)).toEqual(['30D', '90D'])
    expect(matrix.minIv).toBeCloseTo(0.52, 5)
    expect(matrix.maxIv).toBeCloseTo(0.6, 5)
    expect(matrix.arbCount).toBe(2)
    expect(matrix.rows[0]?.cells[1]?.reason).toContain('BUTTERFLY ARB')
    expect(matrix.rows[1]?.cells[0]?.reason).toContain('CALENDAR ARB')
  })

  it('reads 2D scenario cells and switches metrics cleanly in buildScenarioMatrixData', () => {
    const spotShifts = [-0.1, 0.1]
    const volShifts = [-0.05, 0.05]
    const buf = new Float32Array(4 * SCENARIO_CELL_STRIDE)
    buf.set([-0.1, -0.05, -1200, -1000, -200, 0.35, 0.002], 0 * SCENARIO_CELL_STRIDE)
    buf.set([-0.1, 0.05, -800, -700, -100, 0.4, 0.002], 1 * SCENARIO_CELL_STRIDE)
    buf.set([0.1, -0.05, 950, 900, 50, 0.65, 0.001], 2 * SCENARIO_CELL_STRIDE)
    buf.set([0.1, 0.05, 1450, 1300, 150, 0.7, 0.001], 3 * SCENARIO_CELL_STRIDE)

    expect(readScenarioCell(buf, 0)?.nonlinearityGapUsd).toBeCloseTo(-200, 5)
    expect(readScenarioCell(buf, 10)).toBeNull()

    const fullMat = buildScenarioMatrixData(buf, spotShifts, volShifts, (c) => c.fullRevalPnlUsd)
    expect(fullMat.columns.map((c) => c.label)).toEqual(['-5pt', '+5pt'])
    expect(fullMat.rows.map((r) => r.label)).toEqual(['-10%', '+10%'])
    expect(fullMat.worstPnlUsd).toBeCloseTo(-1200, 5)
    expect(fullMat.bestPnlUsd).toBeCloseTo(1450, 5)

    const gapMat = buildScenarioMatrixData(buf, spotShifts, volShifts, (c) => c.nonlinearityGapUsd)
    expect(gapMat.worstPnlUsd).toBeCloseTo(-200, 5)
    expect(gapMat.bestPnlUsd).toBeCloseTo(150, 5)
  })

  it('reads 8-Greek spot-sweep profile points and rejects out-of-range indices', () => {
    const buf = new Float32Array(2 * GREEKS_PROFILE_STRIDE)
    buf.set([95_000, 4200, 0.45, 0.00012, 180, -35, 0.012, 0.05, -0.002, 0.0], 0)
    const pt = readGreeksProfilePoint(buf, 0)
    expect(pt?.spot).toBe(95_000)
    expect(pt?.vanna).toBeCloseTo(0.012, 5)
    expect(pt?.hedgedDelta).toBe(0)
    expect(readGreeksProfilePoint(buf, 2)).toBeNull()
  })

  it('resolves CSS token fallbacks, sequential vol buckets, diverging P&L colors, and grid hit tests', () => {
    expect(readCssToken(null, '--bg-100', 'Canvas')).toBe('Canvas')
    const palette = readQuantCanvasPalette(null)
    expect(palette.seq).toHaveLength(6)

    expect(volSurfaceRgb(0.5, 0.2, 0.8, true)).toBe('var(--signal-red)')
    expect(volSurfaceRgb(0.2, 0.2, 0.8, false)).toBe('var(--seq-100)')
    expect(volSurfaceRgb(0.8, 0.2, 0.8, false)).toBe('var(--seq-600)')

    expect(divergingPnlRgb(0, 1000)).toBe('var(--bg-300)')
    expect(divergingPnlRgb(500, 1000)).toBe('var(--pnl-up)')
    expect(divergingPnlRgb(-500, 1000)).toBe('var(--pnl-down)')
    expect(divergingPnlRgb(500, 0)).toBe('var(--bg-300)')

    expect(hitTestGridCell(0, 0, 100, 100, 4, 5)).toEqual({ row: 0, col: 0 })
    expect(hitTestGridCell(99, 99, 100, 100, 4, 5)).toEqual({ row: 3, col: 4 })
    expect(hitTestGridCell(-1, 50, 100, 100, 4, 5)).toBeNull()
    expect(hitTestGridCell(50, 50, 0, 100, 4, 5)).toBeNull()
  })
})
