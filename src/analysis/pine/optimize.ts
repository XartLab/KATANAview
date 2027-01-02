// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { PineSeries } from '@katanaview/pine-wasm'
import type { OptimizeRow, OptimizeStart } from '../../connections/sources/research'
import { attachWorkerLogging } from '../../logging/global'
import { runPine } from './client'
import { localizePineError } from './diagnostics'
import type { PineInputs } from './knobs'
import type { FromPine, ToPine } from './protocol'
import { barCloseTime, runWithSeries, type PineMarket } from './security'
import { clipPineSeries, type PineSplitOptions } from './split-stats'
import { packBars } from './study'

// Pine 策略的参数优化批量运行器（#3987）：多个 Pine Worker 并行领组，每组在 Worker 内算完样本内和整段的三段读数再回传。
// 若脚本用到 request.security，先在主线程取齐一次外部品种 K 线，并按样本内切分点截断，确保样本内不看未来。

type PineOptimizeRequest = {
  source: string
  bars: readonly Bar[]
  intervalMs: number
  tick: number
  ticker?: string
  market?: PineMarket
  baseInputs?: Readonly<PineInputs>
}

type PineOptimizeCallbacks = {
  start?: (info: OptimizeStart) => void
  row: (row: OptimizeRow) => void
}

/** 最多 4 个 Worker，留核给图表与行情（同脚本策略服务端的线程池上限）。 */
const workerLimit = () => Math.max(1, Math.min(4, Math.floor((globalThis.navigator?.hardwareConcurrency ?? 4) / 2)))

export async function optimizePine(
  request: PineOptimizeRequest,
  inputsList: readonly PineInputs[],
  stats: PineSplitOptions,
  on: PineOptimizeCallbacks,
  signal?: AbortSignal,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (signal?.aborted) return { ok: false, message: 'aborted' }
  const ticker = request.ticker ?? ''
  const packed = packBars(request.bars)
  let series: PineSeries[] | undefined
  let inSampleSeries: PineSeries[] | undefined

  if (request.market && /\brequest\s*\./.test(request.source) && request.bars.length > 0) {
    let resolved: PineSeries[] = []
    const last = request.bars.at(-1)!
    const chart = {
      from: request.bars[0]!.time,
      until: barCloseTime(last.time, request.intervalMs / 1000),
      bars: request.bars.length,
      complete: true,
    }
    const { outcome } = await runWithSeries(
      (list) => {
        resolved = list
        return runPine({
          source: request.source,
          bars: packed.slice(),
          intervalMs: request.intervalMs,
          ticker,
          tick: request.tick,
          inputs: { ...(request.baseInputs ?? {}) },
          series: list,
          logs: false,
        })
      },
      request.market,
      chart,
    )
    if (signal?.aborted) return { ok: false, message: 'aborted' }
    if (!outcome.ok) return { ok: false, message: outcome.error }
    if (resolved.length > 0) {
      series = resolved
      const splitBar = request.bars[stats.split - 1]
      const cutoff = splitBar ? barCloseTime(splitBar.time, request.intervalMs / 1000) : 0
      inSampleSeries = clipPineSeries(resolved, cutoff)
    }
  }

  const limit = workerLimit()
  const total = inputsList.length
  const threads = total === 0 ? 0 : Math.min(limit, total)
  on.start?.({ total, threads, limit })
  if (total === 0) return { ok: true }

  return new Promise<{ ok: true } | { ok: false; message: string }>((resolve) => {
    const workers = new Set<Worker>()
    let next = 0
    let left = total
    let settled = false

    const stop = () => {
      for (const worker of workers) worker.terminate()
      workers.clear()
      signal?.removeEventListener('abort', onAbort)
    }
    const finish = (outcome: { ok: true } | { ok: false; message: string }) => {
      if (settled) return
      settled = true
      stop()
      resolve(outcome)
    }
    const onAbort = () => finish({ ok: false, message: 'aborted' })
    signal?.addEventListener('abort', onAbort, { once: true })

    const settle = (row: OptimizeRow) => {
      if (settled) return
      on.row(row)
      left--
      if (left <= 0) finish({ ok: true })
    }

    const hire = () => {
      if (settled) return
      const worker = new Worker(new URL('../../pine-worker.ts', import.meta.url), { type: 'module' })
      attachWorkerLogging(worker, 'pine')
      workers.add(worker)
      let current = -1
      const give = () => {
        if (settled) return
        const index = next++
        if (index >= total) {
          worker.terminate()
          workers.delete(worker)
          return
        }
        current = index
        worker.postMessage({
          type: 'optimize',
          id: index,
          source: request.source,
          inputs: inputsList[index]!,
        } satisfies ToPine)
      }
      worker.onmessage = ({ data }: MessageEvent<FromPine>) => {
        if (settled) return
        if (data.type === 'optimized') {
          settle({ index: data.id, ms: data.ms, ...data.stats })
          if (workers.has(worker)) give()
        } else if (data.type === 'error') {
          settle({ index: data.id, error: localizePineError(data.error) ?? data.error })
          if (workers.has(worker)) give()
        }
      }
      worker.onerror = () => {
        worker.terminate()
        workers.delete(worker)
        if (current >= 0) settle({ index: current, error: 'Pine worker error' })
        if (!settled && left > 0 && next < total) hire()
      }
      worker.postMessage({
        type: 'optimizeBars',
        bars: packed,
        intervalMs: request.intervalMs,
        tick: request.tick,
        ticker,
        ...(series ? { series, inSampleSeries } : {}),
        stats,
      } satisfies ToPine)
      give()
    }

    for (let count = threads; count > 0; count--) hire()
  })
}
