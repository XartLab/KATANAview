// SPDX-License-Identifier: AGPL-3.0-only
import { loadPine, type PineEngine } from '@katanaview/pine-wasm'
import wasmUrl from '@katanaview/pine-wasm/pine.wasm?url'
import type { FromPine, ToPine, ToPineOptimizeBars, ToPineSweepBars } from './analysis/pine/protocol'
import { pineSplitStats } from './analysis/pine/split-stats'
import { sweepCell } from './analysis/pine/sweep-cell'
import { reportWorkerErrors } from './logging/worker-errors'

// Pine Worker 的入口（#2151）：第一条消息到时才取 .wasm（约 1.5 MB）并实例化，之后每条消息跑一遍脚本。
// 主线程在 analysis/pine/client.ts 里第一次用到 Pine 时建它；跑超时就整个结束重建。

type Scope = {
  postMessage(message: FromPine): void
  onmessage: ((event: MessageEvent<ToPine>) => void) | null
}
const scope = self as unknown as Scope
reportWorkerErrors('pine')

let engine: Promise<PineEngine> | null = null
const load = () =>
  (engine ??= fetch(wasmUrl)
    .then((response) => response.arrayBuffer())
    .then((bytes) => loadPine(bytes))
    .catch((error: unknown) => {
      // 取失败了下次再试，不把失败缓存住。
      engine = null
      throw error
    }))

let market: ToPineSweepBars | null = null
let optimizeMarket: (ToPineOptimizeBars & { times: number[]; inSampleBars: Float64Array }) | null = null

scope.onmessage = async ({ data }) => {
  if (data.type === 'sweepBars') {
    market = data
    return
  }
  if (data.type === 'optimizeBars') {
    const count = data.bars.length / 6
    const times = Array.from({ length: count }, (_, index) => data.bars[index * 6]!)
    optimizeMarket = { ...data, times, inSampleBars: data.bars.subarray(0, data.stats.split * 6) }
    return
  }
  try {
    const pine = await load()
    if (data.type === 'sweep') {
      const { source, inputs } = data
      const result = market && pine.run({ ...market, ticker: '', source, inputs, logs: false })
      scope.postMessage({ type: 'swept', id: data.id, cell: result?.ok ? sweepCell(result.strategy) : null })
      return
    }
    if (data.type === 'optimize') {
      if (!optimizeMarket) {
        scope.postMessage({ type: 'error', id: data.id, error: 'optimizeBars not initialized' })
        return
      }
      const started = performance.now()
      const whole = pine.run({
        source: data.source,
        bars: optimizeMarket.bars,
        intervalMs: optimizeMarket.intervalMs,
        ticker: optimizeMarket.ticker,
        tick: optimizeMarket.tick,
        inputs: data.inputs,
        series: optimizeMarket.series,
        logs: false,
      })
      if (!whole.ok) {
        scope.postMessage({
          type: 'error',
          id: data.id,
          error: whole.diagnostics?.[0]?.message ?? whole.error ?? 'Pine error',
        })
        return
      }
      if (!whole.strategy) {
        scope.postMessage({ type: 'error', id: data.id, error: 'No strategy result' })
        return
      }
      const inSample = pine.run({
        source: data.source,
        bars: optimizeMarket.inSampleBars,
        intervalMs: optimizeMarket.intervalMs,
        ticker: optimizeMarket.ticker,
        tick: optimizeMarket.tick,
        inputs: data.inputs,
        series: optimizeMarket.inSampleSeries,
        logs: false,
      })
      if (!inSample.ok) {
        scope.postMessage({
          type: 'error',
          id: data.id,
          error: inSample.diagnostics?.[0]?.message ?? inSample.error ?? 'Pine error',
        })
        return
      }
      if (!inSample.strategy) {
        scope.postMessage({ type: 'error', id: data.id, error: 'No strategy result' })
        return
      }
      const stats = pineSplitStats(whole.strategy, inSample.strategy, optimizeMarket.times, optimizeMarket.stats)
      scope.postMessage({ type: 'optimized', id: data.id, ms: performance.now() - started, stats })
      return
    }
    if (data.type === 'stats') {
      scope.postMessage({ type: 'stats', id: data.id, stats: pine.sessionStats(data.request) })
      return
    }
    if (data.type === 'symbol') {
      scope.postMessage({ type: 'symbol', id: data.id, symbol: pine.symbol(data.source, data.offset, data.newName) })
      return
    }
    scope.postMessage({ type: 'started', id: data.id })
    if (data.type === 'inspect') {
      scope.postMessage({ type: 'inspect', id: data.id, inspected: pine.inspect(data, data.breakpoint) })
      return
    }
    const result = pine.run({
      source: data.source,
      bars: data.bars,
      intervalMs: data.intervalMs,
      ticker: data.ticker,
      tick: data.tick,
      inputs: data.inputs,
      series: data.series,
      profile: data.profile,
      logs: data.logs,
    })
    scope.postMessage({ type: 'result', id: data.id, result })
  } catch (error) {
    scope.postMessage({ type: 'error', id: data.id, error: error instanceof Error ? error.message : String(error) })
  }
}
