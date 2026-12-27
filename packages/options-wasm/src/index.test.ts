// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import vectors from './quant.vectors.json' with { type: 'json' }
import {
  createReferenceOptionsQuantEngine,
  loadOptionsWasm,
  SCENARIO_CELL_STRIDE,
  type OptionsQuantEngine,
} from './index'

const wasmPath = resolve(import.meta.dirname, '../wasm/options.wasm')

function verifyEngine(engine: OptionsQuantEngine): void {
  const g = engine.priceBlack76(
    vectors.goldenCall.forward,
    vectors.goldenCall.strike,
    vectors.goldenCall.days / 365,
    vectors.goldenCall.riskFreeRate,
    vectors.goldenCall.volatility,
    true,
  )
  expect(g.priceUsd.toFixed(2)).toBe(vectors.goldenCall.expectedPriceRounded)
  expect(g.delta.toFixed(6)).toBe(vectors.goldenCall.expectedDeltaRounded)

  const grid = engine.fillScenarioGrid(
    [
      {
        isOption: true,
        signedQty: 1,
        multiplier: 1,
        forward: 100000,
        strike: 100000,
        timeToExpiryYears: 30 / 365,
        riskFreeRate: 0,
        volatility: 0.5,
        isCall: true,
      },
    ],
    [vectors.stressShock.spotShiftPct],
    [vectors.stressShock.volShiftAbs],
    0,
  )
  expect(grid.length).toBe(SCENARIO_CELL_STRIDE)
  expect(Math.abs(grid[2]! - vectors.stressShock.expectedFullRevalPnlUsd)).toBeLessThan(0.1)
  expect(Math.abs(grid[4]! - vectors.stressShock.expectedNonlinearityGapUsd)).toBeLessThan(0.1)

  expect(
    engine.evalSpreadToFixScaled(BigInt(vectors.spreadToFix.fixScaled), BigInt(vectors.spreadToFix.spreadBpsScaled)),
  ).toBe(BigInt(vectors.spreadToFix.expectedSettledScaled))
  expect(
    engine.evalLoanAct365Scaled(
      BigInt(vectors.loanAct365.principalScaled),
      BigInt(vectors.loanAct365.annualRateBps),
      BigInt(vectors.loanAct365.days),
    ),
  ).toBe(BigInt(vectors.loanAct365.expectedAccruedScaled))
}

describe('@katanaview/options-wasm golden vectors', () => {
  it('matches pure-TS reference fallback', () => {
    verifyEngine(createReferenceOptionsQuantEngine())
  })

  it.skipIf(!existsSync(wasmPath))('matches compiled Rust WASM binary', async () => {
    const engine = await loadOptionsWasm(readFileSync(wasmPath))
    verifyEngine(engine)
  })
})
