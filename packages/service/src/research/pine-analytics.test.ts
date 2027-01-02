// SPDX-License-Identifier: AGPL-3.0-only
import type {
  PineCombinedPortfolioReport,
  PineCpcvReport,
  PineFullBacktestReport,
  PineMultiSymbolScanReport,
  PineNativeEngine,
  PinePlateauScoreEntry,
  PineRobustnessReport,
  PineScriptIntrospection,
} from '@katanaview/pine-engine'
import { describe, expect, it } from 'vitest'
import {
  analyzePineGridPlateauService,
  combinePinePortfoliosService,
  introspectPineScriptService,
  runPineBacktestService,
  runPineCpcvService,
  runPineMultiSymbolService,
  runPineRobustnessService,
} from './pine-analytics.ts'

const sampleBars = () => Float64Array.from([1_700_000_000_000, 100, 102, 99, 101, 10])

const dummyIntrospection = (): PineScriptIntrospection => ({
  valid: true,
  diagnostics: [],
  declaration: {
    script_type: 'strategy',
    title: 'S',
    short_title: null,
    overlay: true,
    pine_version: 6,
    strategy_settings: null,
  },
  inputs: [],
  acceleration: {
    flat_ir_supported: true,
    cuda_supported: true,
    execution_tier: 'cuda_or_flat_cpu',
    fallback_reason: null,
    fallback_message: null,
    optimization_hint: null,
    num_instrs: 12,
    num_regs: 6,
    num_vars: 2,
    num_ta_ops: 2,
    ta_ops_used: ['ema'],
    stripped_visuals: 0,
    param_count: 2,
  },
})

const dummySideStats = () => ({
  total_trades: 0,
  winning_trades: 0,
  losing_trades: 0,
  even_trades: 0,
  win_rate: null,
  net_profit: 0,
  net_profit_percent: 0,
  gross_profit: 0,
  gross_loss: 0,
  profit_factor: null,
  avg_trade: null,
  avg_trade_percent: null,
  avg_win: null,
  avg_loss: null,
  win_loss_ratio: null,
  expectancy: null,
  largest_win: 0,
  largest_win_percent: 0,
  largest_loss: 0,
  largest_loss_percent: 0,
  avg_bars_in_trades: null,
  avg_bars_in_wins: null,
  avg_bars_in_losses: null,
  max_consecutive_wins: 0,
  max_consecutive_losses: 0,
  total_commission: 0,
  avg_runup: null,
  avg_drawdown: null,
  max_trade_runup: 0,
  max_trade_drawdown: 0,
})

const dummyBacktest = (): PineFullBacktestReport => ({
  execution_path: 'FlatIrCpu',
  effective_settings: {
    initial_capital: 10_000,
    quantity_type: 'fixed',
    quantity_value: 1,
    commission_type: 'percent',
    commission_value: 0,
    slippage: 0,
    pyramiding: 0,
    currency: null,
    process_orders_on_close: false,
    calc_on_every_tick: false,
    margin_long: 100,
    margin_short: 100,
    backtest_fill_limits_assumption: 0,
  },
  exit_overlay: {},
  window: { total_bars: 1, active_start: 0, active_end: 1, warmup_bars: 0, active_bars: 1 },
  all: dummySideStats(),
  long: dummySideStats(),
  short: dummySideStats(),
  risk: {
    initial_capital: 10_000,
    final_equity: 10_500,
    open_profit: 0,
    net_profit: 500,
    total_return: 0.05,
    max_drawdown: 100,
    max_drawdown_percent: 1.0,
    max_runup: 500,
    max_runup_percent: 5.0,
    closed_trade_drawdown: -100,
    periods: 1,
    per_year: 252,
    risk_free_percent: 2.0,
    annual_return: null,
    sharpe: 1.2,
    sortino: 1.8,
    calmar: 2.1,
    sqn: 1.5,
    recovery_factor: 5.0,
    held_days: 1,
    low_sample_warning: true,
  },
  buy_and_hold: {
    first_open: 100,
    last_close: 101,
    net_profit: 100,
    total_return: 0.01,
    max_drawdown: 0,
    max_drawdown_percent: 0,
    annual_return: null,
    sharpe: null,
    sortino: null,
    equity_curve: [10_100],
  },
  monthly_returns: { years: [], rows: [] },
  ruin: null,
  trades: [],
  open_trades: [],
  rejected_entries: [],
  equity_curve: [10_500],
  drawdown_curve: [0],
  timestamps: [1_700_000_000_000],
})

const dummyMultiSymbol = (): PineMultiSymbolScanReport => ({
  total_symbols: 1,
  completed_symbols: 1,
  profitable_symbols: 1,
  profitable_ratio: 1,
  return_quantiles: { mean: 5, p5: 5, p25: 5, p50: 5, p75: 5, p95: 5 },
  mean_sharpe: 1.2,
  median_sharpe: 1.2,
  best_symbol: 'AAA',
  worst_symbol: 'AAA',
  entries: [],
  elapsed_ms: 1.0,
  cancelled: false,
})

const dummyCpcv = (): PineCpcvReport => ({
  n_groups: 6,
  k_test: 2,
  total_splits: 15,
  purge_bars: 5,
  embargo_bars: 3,
  objective: 'net_profit',
  axis_ids: ['in_0'],
  axis_sizes: [2],
  total_combinations: 2,
  pbo: 0.2,
  median_logit: 0.5,
  mean_is_return_percent: 4.0,
  mean_oos_return_percent: 2.5,
  oos_profitable_ratio: 0.8,
  splits: [],
  elapsed_ms: 2.0,
  cancelled: false,
})

const dummyRobustness = (): PineRobustnessReport => ({
  monte_carlo: {
    trade_count: 10,
    initial_capital: 10_000,
    n_simulations: 500,
    seed: 42,
    observed_final_equity: 11_000,
    observed_return_percent: 10,
    observed_max_drawdown_percent: 3,
    permutation_max_drawdown_percent: { mean: 3, p5: 2, p25: 2.5, p50: 3, p75: 3.5, p95: 4 },
    bootstrap_final_equity: { mean: 11_000, p5: 9_800, p25: 10_400, p50: 11_000, p75: 11_600, p95: 12_200 },
    bootstrap_return_percent: { mean: 10, p5: -2, p25: 4, p50: 10, p75: 16, p95: 22 },
    bootstrap_max_drawdown_percent: { mean: 3.5, p5: 2, p25: 2.5, p50: 3.2, p75: 4.2, p95: 5.5 },
    prob_profit: 0.88,
    prob_dd_exceeds_observed: 0.45,
    prob_ruin: 0,
  },
  cost_stress: {
    base_commission_value: 0.1,
    base_slippage: 1,
    points: [],
    survives_2x_cost: true,
    elapsed_ms: 1.5,
  },
})

const dummyPlateau = (): readonly PinePlateauScoreEntry[] => [
  {
    combo_index: 0,
    center_score: 100,
    neighbor_count: 4,
    profitable_neighbor_ratio: 1,
    within_tolerance_ratio: 1,
    neighbor_mean_score: 95,
    plateau_score: 0.96,
  },
]

const dummyPortfolio = (): PineCombinedPortfolioReport => ({
  weighting: 'equal_weight',
  initial_capital: 100_000,
  final_equity: 112_000,
  net_profit: 12_000,
  total_return_percent: 12,
  max_drawdown: 2_000,
  max_drawdown_percent: 2,
  annual_return: 0.15,
  sharpe: 1.6,
  sortino: 2.2,
  calmar: 7.5,
  diversification_ratio: 1.35,
  components: [],
  correlation_matrix: [[1]],
  timestamps: [1_700_000_000_000],
  equity_curve: [112_000],
  drawdown_curve: [0],
})

function makeFakeEngine(opts: { backtestError?: Error } = {}): PineNativeEngine {
  let cancelled = false
  return {
    probeCuda: () => ({ compiledWithCuda: true, cudaAvailable: false }),
    createCancelToken: () => ({
      cancel: () => {
        cancelled = true
      },
      isCancelled: () => cancelled,
    }),
    createSweepSession: () => {
      throw new Error('unused')
    },
    runGridNd: async () => {
      throw new Error('unused')
    },
    runWalkForward: async () => {
      throw new Error('unused')
    },
    introspectScript: () => dummyIntrospection(),
    runBacktest: async () => {
      if (opts.backtestError) throw opts.backtestError
      return dummyBacktest()
    },
    runMultiSymbol: async () => dummyMultiSymbol(),
    runCpcv: async () => dummyCpcv(),
    runRobustness: async () => dummyRobustness(),
    analyzeGridPlateau: () => dummyPlateau(),
    combinePortfolios: () => dummyPortfolio(),
  }
}

describe('pine-analytics V1 service bridge', () => {
  it('原生引擎缺失时全部接口返回 unavailable', async () => {
    const ac = new AbortController()
    expect(introspectPineScriptService('//@version=6
strategy("S")', () => null)).toEqual({
      ok: false,
      reason: 'unavailable',
    })
    expect(
      await runPineBacktestService(
        { bars: sampleBars(), intervalMs: 60_000, tick: 0.01, source: '//@version=6
strategy("S")' },
        ac.signal,
        () => null,
      ),
    ).toEqual({ ok: false, reason: 'unavailable' })
    expect(
      analyzePineGridPlateauService({ axisSizes: [2], cells: [] }, () => null),
    ).toEqual({ ok: false, reason: 'unavailable' })
    expect(combinePinePortfoliosService({ components: [] }, () => null)).toEqual({
      ok: false,
      reason: 'unavailable',
    })
  })

  it('全量 V1 能力透传报告并区分脚本编译错误与中止信号', async () => {
    const ac = new AbortController()
    const engine = makeFakeEngine()

    const intro = introspectPineScriptService('//@version=6
strategy("S")', () => engine)
    expect(intro.ok).toBe(true)
    if (intro.ok) expect(intro.report.acceleration.cuda_supported).toBe(true)

    const bt = await runPineBacktestService(
      { bars: sampleBars(), intervalMs: 60_000, tick: 0.01, source: '//@version=6
strategy("S")' },
      ac.signal,
      () => engine,
    )
    expect(bt.ok).toBe(true)
    if (bt.ok) expect(bt.report.risk.net_profit).toBe(500)

    const ms = await runPineMultiSymbolService(
      {
        source: '//@version=6
strategy("S")',
        options: { symbols: [{ symbol: 'AAA', intervalMs: 60_000 }] },
        barsList: [sampleBars()],
      },
      ac.signal,
      () => engine,
    )
    expect(ms.ok).toBe(true)
    if (ms.ok) expect(ms.report.best_symbol).toBe('AAA')

    const cpcv = await runPineCpcvService(
      {
        bars: sampleBars(),
        intervalMs: 60_000,
        tick: 0.01,
        source: '//@version=6
strategy("S")',
        options: { axes: [{ id: 'in_0', values: [5, 10] }] },
      },
      ac.signal,
      () => engine,
    )
    expect(cpcv.ok).toBe(true)
    if (cpcv.ok) expect(cpcv.report.pbo).toBe(0.2)

    const rob = await runPineRobustnessService(
      { bars: sampleBars(), intervalMs: 60_000, tick: 0.01, source: '//@version=6
strategy("S")' },
      ac.signal,
      () => engine,
    )
    expect(rob.ok).toBe(true)
    if (rob.ok) expect(rob.report.cost_stress.survives_2x_cost).toBe(true)

    const plateau = analyzePineGridPlateauService({ axisSizes: [1], cells: [] }, () => engine)
    expect(plateau.ok).toBe(true)
    if (plateau.ok) expect(plateau.report[0]?.plateau_score).toBe(0.96)

    const port = combinePinePortfoliosService({ components: [] }, () => engine)
    expect(port.ok).toBe(true)
    if (port.ok) expect(port.report.diversification_ratio).toBe(1.35)

    const scriptErr = await runPineBacktestService(
      { bars: sampleBars(), intervalMs: 60_000, tick: 0.01, source: 'bad' },
      ac.signal,
      () => makeFakeEngine({ backtestError: new Error('script_error: unexpected token') }),
    )
    expect(scriptErr).toEqual({ ok: false, reason: 'script', message: 'unexpected token' })

    const aborted = new AbortController()
    aborted.abort()
    const ab = await runPineBacktestService(
      { bars: sampleBars(), intervalMs: 60_000, tick: 0.01, source: '//@version=6
strategy("S")' },
      aborted.signal,
      () => engine,
    )
    expect(ab).toEqual({ ok: false, reason: 'aborted' })
  })
})
