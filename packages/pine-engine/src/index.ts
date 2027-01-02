// SPDX-License-Identifier: AGPL-3.0-only
/**
 * `@katanaview/pine-engine` Node 原生模块加载入口（NAPI-RS）。
 * 二进制产物未构建时返回 `null`，由上层本机服务返回不可用并由前端透明回退到浏览器 WASM Worker。
 */
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface PineCudaProbe {
  readonly compiledWithCuda: boolean
  readonly cudaAvailable: boolean
  readonly deviceName?: string
  readonly totalVramBytes?: number
  readonly freeVramBytes?: number
  readonly computeCapability?: string
  readonly reason?: string
}

export interface PineSweepCell {
  readonly net: number
  readonly trades: number
  readonly drawdown: number
}

export interface PineSweepItemResult {
  readonly index: number
  readonly cell: PineSweepCell | null
}

export interface PineSweepChunkOutput {
  readonly backend: string
  readonly deviceName?: string
  readonly items: readonly PineSweepItemResult[]
  readonly cancelled: boolean
}

export interface PineCancelToken {
  cancel(): void
  isCancelled(): boolean
}

export interface PineSweepSession {
  backendHint(): string
  deviceName(): string | null
  recommendedChunkSize(): number
  runChunk(
    indices: number[],
    sourceIndices: number[],
    inputsJson: string[],
    cancel?: PineCancelToken | null,
  ): Promise<PineSweepChunkOutput>
}

export interface PineNativeEngine {
  probeCuda(): PineCudaProbe
  createCancelToken(): PineCancelToken
  createSweepSession(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    sources: string[],
    useCuda?: boolean,
  ): PineSweepSession
}

interface RawNativeBinding {
  probeCuda(): PineCudaProbe
  NativeCancelToken: new () => PineCancelToken
  NativePineSweepSession: new (
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    sources: string[],
    useCuda?: boolean,
  ) => PineSweepSession
}

let cached: PineNativeEngine | null | undefined

function tryLoadRaw(): RawNativeBinding | null {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidate = resolve(here, '..', 'native', `pine-engine.${process.platform}-${process.arch}.node`)
  if (!existsSync(candidate)) return null
  try {
    const req = createRequire(import.meta.url)
    return req(candidate) as RawNativeBinding
  } catch {
    return null
  }
}

/** 加载已编译的 Rust/CUDA NAPI-RS 模块；未构建或当前平台不可用时返回 `null`。 */
export function loadNativePineEngine(): PineNativeEngine | null {
  if (cached !== undefined) return cached
  const raw = tryLoadRaw()
  if (!raw) {
    cached = null
    return null
  }
  cached = {
    probeCuda: () => raw.probeCuda(),
    createCancelToken: () => new raw.NativeCancelToken(),
    createSweepSession: (bars, intervalMs, tick, sources, useCuda) =>
      new raw.NativePineSweepSession(bars, intervalMs, tick, sources, useCuda),
  }
  return cached
}
