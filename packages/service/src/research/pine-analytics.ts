// SPDX-License-Identifier: AGPL-3.0-only
import {
  loadNativePineEngine,
  type PineBacktestOptions,
  type PineCombinedPortfolioReport,
  type PineCpcvOptions,
  type PineCpcvReport,
  type PineFullBacktestReport,
  type PineMultiSymbolOptions,
  type PineMultiSymbolScanReport,
  type PineNativeEngine,
  type PinePlateauOptions,
  type PinePlateauScoreEntry,
  type PinePortfolioCombineOptions,
  type PineRobustnessOptions,
  type PineRobustnessReport,
  type PineScriptIntrospection,
} from '@katanaview/pine-engine'
import type { PineNativeCallOutcome } from './pine-walk-forward.ts'

// V1 本地原生服务桥：
// - Module A（TradingView 交互闭环）：脚本静态内省、免改源码属性覆盖、预热与测试区间分离、三列绩效报告与月度表
// - Module B（VBT Pro 高频量化核心）：1 策略 × N 标的并行扫描、CPCV/PBO、蒙特卡洛与成本压测、参数高原、多曲线组合合成

/** 单次多标的并行扫描最大标的数（防超大请求体）。 */
export const MAX_PINE_MULTI_SYMBOLS = 200
/** 单次组合净值合成最大策略曲线数。 */
export const MAX_PINE_PORTFOLIO_COMPONENTS = 64

export type PineBacktestServiceRequest = {
  readonly bars: Float64Array
  readonly intervalMs: number
  readonly tick: number
  readonly source: string
  readonly options?: PineBacktestOptions
}

export type PineMultiSymbolServiceRequest = {
  readonly source: string
  readonly options: PineMultiSymbolOptions
  readonly barsList: Float64Array[]
}

export type PineCpcvServiceRequest = {
  readonly bars: Float64Array
  readonly intervalMs: number
  readonly tick: number
  readonly source: string
  readonly options: PineCpcvOptions
}

export type PineRobustnessServiceRequest = {
  readonly bars: Float64Array
  readonly intervalMs: number
  readonly tick: number
  readonly source: string
  readonly options?: PineRobustnessOptions
}

let tail: Promise<unknown> = Promise.resolve()

function classifyError(error: unknown): PineNativeCallOutcome<never> {
  const message = error instanceof Error ? error.message : String(error)
  if (message.includes('script_error:')) {
    return { ok: false, reason: 'script', message: message.replace(/^.*script_error:\s*/, '') }
  }
  return { ok: false, reason: 'invalid', message }
}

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
      return classifyError(error)
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  } finally {
    release()
  }
}

export function introspectPineScriptService(
  source: string,
  getEngine: () => PineNativeEngine | null = loadNativePineEngine,
): PineNativeCallOutcome<PineScriptIntrospection> {
  const native = getEngine()
  if (!native) return { ok: false, reason: 'unavailable' }
  try {
    return { ok: true, report: native.introspectScript(source) }
  } catch (error) {
    return classifyError(error)
  }
}

export function runPineBacktestService(
  request: PineBacktestServiceRequest,
  signal: AbortSignal,
  getEngine: () => PineNativeEngine | null = loadNativePineEngine,
): Promise<PineNativeCallOutcome<PineFullBacktestReport>> {
  return runSerialized(signal, getEngine, (native, cancel) =>
    native.runBacktest(request.bars, request.intervalMs, request.tick, request.source, request.options, cancel),
  )
}

export function runPineMultiSymbolService(
  request: PineMultiSymbolServiceRequest,
  signal: AbortSignal,
  getEngine: () => PineNativeEngine | null = loadNativePineEngine,
): Promise<PineNativeCallOutcome<PineMultiSymbolScanReport>> {
  return runSerialized(signal, getEngine, (native, cancel) =>
    native.runMultiSymbol(request.source, request.options, request.barsList, cancel),
  )
}

export function runPineCpcvService(
  request: PineCpcvServiceRequest,
  signal: AbortSignal,
  getEngine: () => PineNativeEngine | null = loadNativePineEngine,
): Promise<PineNativeCallOutcome<PineCpcvReport>> {
  return runSerialized(signal, getEngine, (native, cancel) =>
    native.runCpcv(request.bars, request.intervalMs, request.tick, request.source, request.options, cancel),
  )
}

export function runPineRobustnessService(
  request: PineRobustnessServiceRequest,
  signal: AbortSignal,
  getEngine: () => PineNativeEngine | null = loadNativePineEngine,
): Promise<PineNativeCallOutcome<PineRobustnessReport>> {
  return runSerialized(signal, getEngine, (native, cancel) =>
    native.runRobustness(request.bars, request.intervalMs, request.tick, request.source, request.options, cancel),
  )
}

export function analyzePineGridPlateauService(
  options: PinePlateauOptions,
  getEngine: () => PineNativeEngine | null = loadNativePineEngine,
): PineNativeCallOutcome<readonly PinePlateauScoreEntry[]> {
  const native = getEngine()
  if (!native) return { ok: false, reason: 'unavailable' }
  try {
    return { ok: true, report: native.analyzeGridPlateau(options) }
  } catch (error) {
    return classifyError(error)
  }
}

export function combinePinePortfoliosService(
  options: PinePortfolioCombineOptions,
  getEngine: () => PineNativeEngine | null = loadNativePineEngine,
): PineNativeCallOutcome<PineCombinedPortfolioReport> {
  const native = getEngine()
  if (!native) return { ok: false, reason: 'unavailable' }
  try {
    return { ok: true, report: native.combinePortfolios(options) }
  } catch (error) {
    return classifyError(error)
  }
}
