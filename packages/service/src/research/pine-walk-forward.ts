// SPDX-License-Identifier: AGPL-3.0-only
import {
  loadNativePineEngine,
  type PineGridNdOptions,
  type PineGridSweepReport,
  type PineNativeEngine,
  type PineWalkForwardOptions,
  type PineWalkForwardReport,
} from '@katanaview/pine-engine'

// 阶段 D（#3957）：3+ 参数高维网格批量扫描与单遍滚动/锚定 Walk-Forward 样本外验证服务桥。
// 同一份 Pine 源码在 Rust/CUDA 原生层只解析/降级/编译一次，全折样本内网格共用 PTX 缓存，
// 每折最优参数与样本外窗口一律经上游规范引擎复核（Praxis 仲裁原则）。

/** 高维参数网格最大轴数（对齐 Rust `MAX_GRID_AXES`）。 */
export const MAX_PINE_WF_AXES = 16
/** 单轴最多候选值数量（防止超大 JSON 请求）。 */
export const MAX_PINE_WF_AXIS_VALUES = 2048

export type PineGridServiceRequest = {
  readonly bars: Float64Array
  readonly intervalMs: number
  readonly tick: number
  readonly source: string
  readonly options: PineGridNdOptions
}

export type PineWalkForwardServiceRequest = {
  readonly bars: Float64Array
  readonly intervalMs: number
  readonly tick: number
  readonly source: string
  readonly options: PineWalkForwardOptions
}

export type PineNativeCallOutcome<T> =
  | { readonly ok: true; readonly report: T }
  | { readonly ok: false; readonly reason: 'unavailable' }
  | { readonly ok: false; readonly reason: 'aborted' }
  | { readonly ok: false; readonly reason: 'script'; readonly message: string }
  | { readonly ok: false; readonly reason: 'invalid'; readonly message: string }

/** 串行化单机重算任务，避免并发争抢 GPU 显存与全部 CPU 核心。 */
let tail: Promise<unknown> = Promise.resolve()

async function runSerialized<T>(
  signal: AbortSignal,
  getEngine: () => PineNativeEngine | null,
  execute: (native: PineNativeEngine, cancel: ReturnType<PineNativeEngine['createCancelToken']>) => Promise<T>,
): Promise<PineNativeCallOutcome<T>> {
  const native = getEngine()
  if (!native) return { ok: false, reason: 'unavailable' }

  const before = tail
  let release = () => {}
  tail = new Promise<void>((resolve) => {
    release = resolve
  })
  await before
  try {
    if (signal.aborted) return { ok: false, reason: 'aborted' }
    const cancel = native.createCancelToken()
    const onAbort = () => cancel.cancel()
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      const report = await execute(native, cancel)
      if (signal.aborted) return { ok: false, reason: 'aborted' }
      return { ok: true, report }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('script_error:')) {
        return { ok: false, reason: 'script', message: message.replace(/^.*script_error:\s*/, '') }
      }
      return { ok: false, reason: 'invalid', message }
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  } finally {
    release()
  }
}

export function runPineGridService(
  request: PineGridServiceRequest,
  signal: AbortSignal,
  getEngine: () => PineNativeEngine | null = loadNativePineEngine,
): Promise<PineNativeCallOutcome<PineGridSweepReport>> {
  return runSerialized(signal, getEngine, (native, cancel) =>
    native.runGridNd(request.bars, request.intervalMs, request.tick, request.source, request.options, cancel),
  )
}

export function runPineWalkForwardService(
  request: PineWalkForwardServiceRequest,
  signal: AbortSignal,
  getEngine: () => PineNativeEngine | null = loadNativePineEngine,
): Promise<PineNativeCallOutcome<PineWalkForwardReport>> {
  return runSerialized(signal, getEngine, (native, cancel) =>
    native.runWalkForward(request.bars, request.intervalMs, request.tick, request.source, request.options, cancel),
  )
}
