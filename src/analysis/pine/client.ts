// SPDX-License-Identifier: AGPL-3.0-only
import type { PineInspectResult, PineResult, PineSymbol, SessionStatsResult } from '@katanaview/pine-wasm'
import { attachWorkerLogging } from '../../logging/global'
import type { FromPine, ToPineInspect, ToPineRun, ToPineStats, ToPineSymbol } from './protocol'

// 主线程这一头的 Pine Worker（#2151）：第一次用到时建；引擎开始算以后超过 RUN_TIMEOUT 没交回，就整个结束这个 Worker，
// 在等的请求都按超时失败，下次用到时重建。引擎自己也有一道超时（上游的 Limits.deadline_seconds），这是兜底。

/** 毫秒。引擎自己的 deadline 是 10 秒（上游 Limits::default 的 deadline_seconds，2026-11-19 读自 upstream/src/pine/syntax/token.rs），这里留 2 秒余量。 */
export const PINE_RUN_TIMEOUT = 12_000

export type PineRunResult = { ok: true; result: PineResult } | { ok: false; error: string }
export type PineStatsResult = { ok: true; stats: SessionStatsResult } | { ok: false; error: string }
export type PineSymbolResult = { ok: true; symbol: PineSymbol } | { ok: false; error: string }

export type PineInspected = { ok: true; inspected: PineInspectResult } | { ok: false; error: string }

type Pending = {
  resolve: (result: PineRunResult | PineSymbolResult | PineStatsResult | PineInspected) => void
  timer: ReturnType<typeof setTimeout> | null
}

let worker: Worker | null = null
let next = 1
const pending = new Map<number, Pending>()

function settle(id: number, result: PineRunResult | PineSymbolResult | PineStatsResult | PineInspected) {
  const item = pending.get(id)
  if (!item) return
  if (item.timer) clearTimeout(item.timer)
  pending.delete(id)
  item.resolve(result)
}

function kill(error: string) {
  worker?.terminate()
  worker = null
  for (const id of pending.keys()) settle(id, { ok: false, error })
}

function ensureWorker(): Worker {
  if (worker) return worker
  const created = new Worker(new URL('../../pine-worker.ts', import.meta.url), { type: 'module' })
  created.onmessage = ({ data }: MessageEvent<FromPine>) => {
    if (data.type === 'started') {
      const item = pending.get(data.id)
      if (item) item.timer = setTimeout(() => kill(`timeout: ran over ${PINE_RUN_TIMEOUT} ms`), PINE_RUN_TIMEOUT)
    } else if (data.type === 'result') settle(data.id, { ok: true, result: data.result })
    else if (data.type === 'symbol') settle(data.id, { ok: true, symbol: data.symbol })
    else if (data.type === 'inspect') settle(data.id, { ok: true, inspected: data.inspected })
    else if (data.type === 'stats') settle(data.id, { ok: true, stats: data.stats })
    else if (data.type === 'error') settle(data.id, { ok: false, error: data.error })
  }
  created.onerror = (event) => kill(event.message || 'pine worker failed')
  attachWorkerLogging(created, 'pine')
  worker = created
  return created
}

/** 在 Worker 里跑一遍；bars 随消息转移，调用方之后不能再用它。 */
export function runPine(request: Omit<ToPineRun, 'type' | 'id'>): Promise<PineRunResult> {
  const id = next++
  const message: ToPineRun = { type: 'run', id, ...request }
  return new Promise((resolve) => {
    pending.set(id, { resolve: resolve as Pending['resolve'], timer: null })
    ensureWorker().postMessage(message, [message.bars.buffer])
  })
}

/** 编辑器问光标处的名字（跳转定义、改名）；很快，不设超时计时（引擎卡住时由跑脚本那一路的超时一起重建 Worker）。 */
export function pineSymbol(request: Omit<ToPineSymbol, 'type' | 'id'>): Promise<PineSymbolResult> {
  const id = next++
  const message: ToPineSymbol = { type: 'symbol', id, ...request }
  return new Promise((resolve) => {
    pending.set(id, { resolve: resolve as Pending['resolve'], timer: null })
    ensureWorker().postMessage(message)
  })
}

/** 时段统计（在 Worker 里算）；bars 随消息转移，调用方之后不能再用它。 */
export function pineSessionStats(request: ToPineStats['request']): Promise<PineStatsResult> {
  const id = next++
  const message: ToPineStats = { type: 'stats', id, request }
  return new Promise((resolve) => {
    pending.set(id, { resolve: resolve as Pending['resolve'], timer: null })
    ensureWorker().postMessage(message, [request.bars.buffer])
  })
}

/** 停在某一根的某一行看变量；bars 随消息转移。 */
export function inspectPine(request: Omit<ToPineInspect, 'type' | 'id'>): Promise<PineInspected> {
  const id = next++
  const message: ToPineInspect = { type: 'inspect', id, ...request }
  return new Promise((resolve) => {
    pending.set(id, { resolve: resolve as Pending['resolve'], timer: null })
    ensureWorker().postMessage(message, [message.bars.buffer])
  })
}
