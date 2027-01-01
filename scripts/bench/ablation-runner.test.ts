// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { runBacktestAblation } from './ablation-backtest.ts'
import { runStabilityAblation } from './ablation-stability.ts'
import { runUiAblation } from './ablation-ui.ts'

describe('2027-01 ablation suite', () => {
  it('runs Track 2 backtest & matching credibility ablation', () => {
    const report = runBacktestAblation()
    console.log('__ABLATION_JSON_BEGIN:backtest__')
    console.log(JSON.stringify(report))
    console.log('__ABLATION_JSON_END:backtest__')
    expect(report.dataset.barCount).toBe(2417)
    expect(report.arms).toHaveLength(7)
    expect(report.robustness.parameterPerturbation.totalCells).toBe(25)
    expect(report.robustness.rollingWalkForward.foldCount).toBeGreaterThanOrEqual(4)
    expect(report.robustness.monteCarloShuffle.trials).toBe(10_000)
  }, 120_000)

  it('runs Track 3 stability fault-injection suite', async () => {
    const report = await runStabilityAblation()
    console.log('__ABLATION_JSON_BEGIN:stability__')
    console.log(JSON.stringify(report))
    console.log('__ABLATION_JSON_END:stability__')
    expect(report.scenarios).toHaveLength(6)
  }, 240_000)

  it('runs Track 1 UI smoothness ablation in Chromium', async () => {
    const report = await runUiAblation()
    console.log('__ABLATION_JSON_BEGIN:ui__')
    console.log(JSON.stringify(report))
    console.log('__ABLATION_JSON_END:ui__')
    expect(report.arms).toHaveLength(7)
  }, 600_000)
})
