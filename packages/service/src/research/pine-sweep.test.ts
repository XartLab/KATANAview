// SPDX-License-Identifier: AGPL-3.0-only
import type { PineNativeEngine, PineSweepCell } from '@katanaview/pine-engine'
import { describe, expect, it } from 'vitest'
import { runPineSweep, type PineSweepRequest } from './pine-sweep.ts'

const sampleRequest = (): PineSweepRequest => ({
  bars: Float64Array.from([1_700_000_000_000, 100, 102, 99, 101, 10]),
  intervalMs: 60_000,
  tick: 0.01,
  sources: ['//@version=6\nstrategy("S")'],
  jobs: [
    { sourceIndex: 0, inputs: { in_0: 5 } },
    { sourceIndex: 0, inputs: { in_0: 10 } },
    { sourceIndex: 0, inputs: { in_0: 15 } },
  ],
  order: [2, 0, 1],
})

describe('runPineSweep', () => {
  it('原生模块未就绪时返回 unavailable', async () => {
    const controller = new AbortController()
    const outcome = await runPineSweep(
      sampleRequest(),
      controller.signal,
      { start: () => {}, cell: () => {} },
      () => null,
    )
    expect(outcome).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('按 order 分块流式输出并在中止时触发取消令牌', async () => {
    let cancelled = false
    const fakeEngine: PineNativeEngine = {
      probeCuda: () => ({ compiledWithCuda: true, cudaAvailable: false }),
      createCancelToken: () => ({
        cancel: () => {
          cancelled = true
        },
        isCancelled: () => cancelled,
      }),
      createSweepSession: () => ({
        backendHint: () => 'flat_ir_cpu',
        deviceName: () => null,
        recommendedChunkSize: () => 2,
        runChunk: async (indices) => ({
          backend: 'flat_ir_cpu',
          items: indices.map((index) => ({
            index,
            cell: { net: index * 10, trades: index + 1, drawdown: -index },
          })),
          cancelled,
        }),
      }),
      runGridNd: async () => {
        throw new Error('unused in sweep test')
      },
      runWalkForward: async () => {
        throw new Error('unused in sweep test')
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

    const controller = new AbortController()
    const seen: { index: number; cell: PineSweepCell | null }[] = []
    let backend = ''
    const outcome = await runPineSweep(
      sampleRequest(),
      controller.signal,
      {
        start: (info) => {
          backend = info.backend
        },
        cell: (index, cell) => {
          seen.push({ index, cell })
          if (seen.length === 2) controller.abort()
        },
      },
      () => fakeEngine,
    )
    expect(outcome).toEqual({ ok: true })
    expect(backend).toBe('flat_ir_cpu')
    expect(cancelled).toBe(true)
    expect(seen.map((item) => item.index)).toEqual([2, 0])
  })
})
