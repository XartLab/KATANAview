import { describe, expect, it, vi } from 'vitest'
import { runResearchWorkflow } from './research-workflow'
import type { VbtBacktestResponse, VbtFactor, VbtStrategy } from './vbt-client'

const strategy: VbtStrategy = {
  id: 'ma_cross', version: 3, name: '双均线', factor_ids: ['sma_fast'], params: [],
  entry_expression: 'score > 0', exit_expression: 'score < 0', status: 'active', provenance: 'builtin',
}
const factor: VbtFactor = {
  id: 'sma_fast', version: 2, name: '短期均线', category: 'trend', expression: 'sma(close, window)',
  inputs: ['close'], params: [], output: { kind: 'series', dtype: 'float64', semantic: 'factor_value' },
  direction: 'higher_is_better', normalization: 'none', status: 'active', provenance: 'builtin',
}
const backtest = { source: 'vbt', evidence: { status: 'persisted', evidence_id: 'run-123' } } as VbtBacktestResponse

function evaluation() {
  return {
    factor_id: 'sma_fast', factor_version: 2, sample_count: 365, valid_count: 365,
    coverage: 1, mean: 100, std: 2, min: 90, max: 110, forward_ic: 0.12,
    source: 'vbt' as const,
  }
}

describe('research workflow agent', () => {
  it('runs registry, backtest, and factor evaluation in order with provenance', async () => {
    const calls: string[] = []
    const result = await runResearchWorkflow(
      { symbol: 'AAPL', strategyId: 'ma_cross', bars: 365 },
      {
        listFactors: vi.fn(async () => { calls.push('factors'); return [factor] }),
        listStrategies: vi.fn(async () => { calls.push('strategies'); return [strategy] }),
        backtest: vi.fn(async () => { calls.push('backtest'); return backtest }),
        evaluateFactor: vi.fn(async () => { calls.push('evaluate'); return evaluation() }),
      },
    )
    expect(calls).toEqual(['factors', 'strategies', 'backtest', 'evaluate'])
    expect(result.status).toBe('SUCCEEDED')
    expect(result.provenance).toMatchObject({ strategyId: 'ma_cross', strategyVersion: 3, evidenceId: 'run-123' })
    expect(result.provenance.factorVersions).toEqual({ sma_fast: 2 })
    expect(result.stages.map((stage) => stage.id)).toEqual(['registry', 'backtest', 'factor-evaluation'])
  })

  it('recovers a transient backtest provider failure before failing the workflow', async () => {
    const backtestFn = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('timeout'), { cause_kind: 'timeout' }))
      .mockResolvedValue(backtest)
    const result = await runResearchWorkflow(
      { symbol: 'AAPL', strategyId: 'ma_cross' },
      {
        listFactors: vi.fn(async () => [factor]),
        listStrategies: vi.fn(async () => [strategy]),
        backtest: backtestFn,
        evaluateFactor: vi.fn(async () => evaluation()),
      },
    )
    expect(result.status).toBe('SUCCEEDED')
    expect(backtestFn).toHaveBeenCalledTimes(2)
  })

  it('returns a failed result without running backtest for unknown strategy', async () => {
    const backtest = vi.fn()
    const result = await runResearchWorkflow(
      { symbol: 'AAPL', strategyId: 'missing' },
      {
        listFactors: vi.fn(async () => [factor]),
        listStrategies: vi.fn(async () => [strategy]),
        backtest,
        evaluateFactor: vi.fn(async () => evaluation()),
      },
    )
    expect(result.status).toBe('FAILED')
    expect(result.error).toContain('unknown strategy')
    expect(backtest).not.toHaveBeenCalled()
  })
})
