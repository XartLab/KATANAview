// SPDX-License-Identifier: AGPL-3.0-only
import {
  loadNativePineEngine,
  type PineNativeEngine,
  type PineSweepCell,
  type PineSweepItemResult,
} from '@katanaview/pine-engine'

// Pine Script v6 参数批量扫描执行桥（阶段 C，#3957）：
// 同一段 K 线与去重源码在 libuv 后台线程异步解析编译一次（不占 JS 主线程），按前端给定的 `order`
// （如参数地形由当前点向外螺旋）分块异步运行，每完成一块即经 NDJSON 推出；客户端断开（AbortSignal）立刻触发 Rust 取消令牌。

/** 一次扫描最多 K 线根数（对齐阶段 B 的 100k 根目标）。 */
export const MAX_PINE_SWEEP_BARS = 100_000
/** 一次扫描最多参数组合数（对齐 #3957 的万级至十万级参数扫面）。 */
export const MAX_PINE_SWEEP_JOBS = 100_000
/** 单次请求去重源码上限（兼容字面量改写网格）。 */
export const MAX_PINE_SWEEP_SOURCES = 4096
/** 单份 Pine 源码字符上限。 */
export const MAX_PINE_SWEEP_SOURCE_CHARS = 128_000
/** `POST /research/pine-sweep` 请求体上限（32 MiB，覆盖 10 万根 K 线与十万级参数作业表）。 */
export const MAX_PINE_SWEEP_REQUEST = 32 * 1024 * 1024

export type PineSweepJobIn = {
  readonly sourceIndex: number
  readonly inputs: Record<string, number | boolean | string>
}

export type PineSweepRequest = {
  readonly bars: Float64Array
  readonly intervalMs: number
  readonly tick: number
  readonly sources: readonly string[]
  readonly jobs: readonly PineSweepJobIn[]
  readonly order: readonly number[]
  readonly useCuda?: boolean
}

export type PineSweepStart = {
  readonly total: number
  readonly backend: string
  readonly device: string | null
}

export type PineSweepRunOutcome = { readonly ok: true } | { readonly ok: false; readonly reason: 'unavailable' }

/** 同一时间串行一次批量扫描，避免多窗口并发争抢资源或把整机 CPU 线程打满。 */
let tail: Promise<unknown> = Promise.resolve()

export async function runPineSweep(
  request: PineSweepRequest,
  signal: AbortSignal,
  on: {
    start: (info: PineSweepStart) => void
    cell?: (index: number, cell: PineSweepCell | null) => void
    cells?: (items: readonly PineSweepItemResult[]) => void
  },
  getEngine: () => PineNativeEngine | null = loadNativePineEngine,
): Promise<PineSweepRunOutcome> {
  const native = getEngine()
  if (!native) return { ok: false, reason: 'unavailable' }

  const before = tail
  let release = () => {}
  tail = new Promise<void>((resolve) => {
    release = resolve
  })
  await before
  try {
    if (signal.aborted) return { ok: true }
    const cancel = native.createCancelToken()
    const onAbort = () => cancel.cancel()
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      const session = await native.createSweepSession(
        request.bars,
        request.intervalMs,
        request.tick,
        [...request.sources],
        request.useCuda ?? true,
        cancel,
      )
      if (signal.aborted) return { ok: true }
      on.start({
        total: request.order.length,
        backend: session.backendHint(),
        device: session.deviceName() ?? null,
      })
      const chunkSize = Math.max(1, session.recommendedChunkSize())
      for (let offset = 0; offset < request.order.length && !signal.aborted; offset += chunkSize) {
        const end = Math.min(offset + chunkSize, request.order.length)
        const indices: number[] = []
        const sourceIndices: number[] = []
        const inputsJson: string[] = []
        for (let i = offset; i < end; i++) {
          const jobIndex = request.order[i]!
          const job = request.jobs[jobIndex]!
          indices.push(jobIndex)
          sourceIndices.push(job.sourceIndex)
          inputsJson.push(JSON.stringify(job.inputs))
        }
        const chunk = await session.runChunk(indices, sourceIndices, inputsJson, cancel)
        if (signal.aborted) break
        if (on.cells) {
          on.cells(chunk.items)
        } else if (on.cell) {
          for (const item of chunk.items) {
            on.cell(item.index, item.cell)
          }
        }
      }
      return { ok: true }
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  } finally {
    release()
  }
}
