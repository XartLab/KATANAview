// SPDX-License-Identifier: AGPL-3.0-only
import type {
  PineGridSweepReport,
  PineNativeEngine,
  PineWalkForwardReport,
} from '@katanaview/pine-engine'
import { describe, expect, it } from 'vitest'
import {
  runPineGridService,
  runPineWalkForwardService,
  type PineGridServiceRequest,
  type PineWalkForwardServiceRequest,
} from './pine-walk-forward.ts'

const sampleBars = () => Float64Array.from([1_700_000_000_000, 100, 102, 99, 101, 10])

const sampleGridReq = (): PineGridServiceRequest => ({
  bars: sampleBars(),
  intervalMs: 60_000,
  tick: 0.01,
  source: '//@version=6\nstrategy("S")',
  options: {
    axes: [
      { id: 'fast', values: [5, 10] },
      { id: 'slow', values: [20, 30] },
      { id: 'stop', values: [1.0, 2.0] },
    ],
    objective: 'net_profit',
    topK: 3,
  },
})

const sampleWfReq = (): PineWalkForwardServiceRequest => ({
  bars: sampleBars(),
  intervalMs: 60_000,
  tick: 0.01,
  source: '//@version=6\nstrategy("S")',
  options: {
    axes: [
      { id: 'fast', values: [5, 10] },
      { id: 'slow', values: [20, 30] },
      { id: 'stop', values: [1.0, 2.0] },
    ],
    mode: 'rolling',
    oosMode: 'standalone',
    trainBars: 100,
    testBars: 50,
  },
})

const dummyGridReport = (): PineGridSweepReport => ({
  axis_ids: ['fast', 'slow', 'stop'],
  axis_sizes: [2, 2, 2],
  total_combinations: 8,
  qualified_combinations: 8,
  backend: 'flat_ir_cpu',
  device_name: null,
  top: [],
  cells: null,
  elapsed_ms: 1.2,
  cancelled: false,
})

const dummyWfReport = (): PineWalkForwardReport => ({
  mode: 'rolling',
  oos_mode: 'standalone',
  objective: 'net_profit',
  axis_ids: ['fast', 'slow', 'stop'],
  axis_sizes: [2, 2, 2],
  total_combinations: 8,
  folds: [],
  stitched_oos_net_profit: 120,
  stitched_oos_return_percent: 1.2,
  stitched_oos_max_drawdown_percent: 0.5,
  stitched_oos_trades: 4,
  stitched_oos_win_trades: 3,
  stitched_oos_loss_trades: 1,
  profitable_folds: 2,
  total_folds: 2,
  mean_is_return_percent: 1.5,
  mean_oos_return_percent: 0.6,
  walk_forward_efficiency: 0.8,
  parameter_stability: [],
  backend: 'flat_ir_cpu',
  device_name: null,
  compile_ms: 0.4,
  total_is_ms: 2.0,
  total_oos_ms: 0.3,
  total_ms: 2.7,
  cancelled: false,
})

function makeFakeEngine(opts: {
  onCancel?: () => void
  gridError?: Error
  wfError?: Error
}): PineNativeEngine {
  let cancelled = false
  return {
    probeCuda: () => ({ compiledWithCuda: true, cudaAvailable: false }),
    createCancelToken: () => ({
      cancel: () => {
        cancelled = true
        opts.onCancel?.()
      },
      isCancelled: () => cancelled,
    }),
    createSweepSession: () => {
      throw new Error('unused')
    },
    runGridNd: async () => {
      if (opts.gridError) throw opts.gridError
      return dummyGridReport()
    },
    runWalkForward: async () => {
      if (opts.wfError) throw opts.wfError
      return dummyWfReport()
    },
    introspectScript: () => {
      throw new Error('unused')
    },
    runBacktest: async () => {
      throw new Error('unused')
    },
    runMultiSymbol: async () => {
      throw new Error('unused')
    },
    runCpcv: async () => {
      throw new Error('unused')
    },
    runRobustness: async () => {
      throw new Error('unused')
    },
    analyzeGridPlateau: () => {
      throw new Error('unused')
    },
    combinePortfolios: () => {
      throw new Error('unused')
    },
  }
}

describe('pine-walk-forward service bridge', () => {
  it('原生引擎缺失时返回 unavailable', async () => {
    const ac = new AbortController()
    const g = await runPineGridService(sampleGridReq(), ac.signal, () => null)
    const w = await runPineWalkForwardService(sampleWfReq(), ac.signal, () => null)
    expect(g).toEqual({ ok: false, reason: 'unavailable' })
    expect(w).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('3 参数网格与滚动验证透传报告并区分脚本编译错误', async () => {
    const ac = new AbortController()
    const okGrid = await runPineGridService(sampleGridReq(), ac.signal, () => makeFakeEngine({}))
    expect(okGrid.ok).toBe(true)
    if (okGrid.ok) expect(okGrid.report.total_combinations).toBe(8)

    const okWf = await runPineWalkForwardService(sampleWfReq(), ac.signal, () => makeFakeEngine({}))
    expect(okWf.ok).toBe(true)
    if (okWf.ok) expect(okWf.report.walk_forward_efficiency).toBe(0.8)

    const badScript = await runPineWalkForwardService(sampleWfReq(), ac.signal, () =>
      makeFakeEngine({ wfError: new Error('script_error: syntax error on line 2') }),
    )
    expect(badScript).toEqual({ ok: false, reason: 'script', message: 'syntax error on line 2' })
  })

  it('请求中止时直接返回 aborted', async () => {
    const ac = new AbortController()
    ac.abort()
    const out = await runPineWalkForwardService(sampleWfReq(), ac.signal, () => makeFakeEngine({}))
    expect(out).toEqual({ ok: false, reason: 'aborted' })
  })
})
