// SPDX-License-Identifier: AGPL-3.0-only
/**
 * `@katanaview/pine-engine` Node 原生模块加载入口（NAPI-RS）。
 * 二进制产物未构建或经 `KATANA_PINE_SWEEP_NATIVE=off` 关闭时返回 `null`，
 * 由上层本机服务返回不可用并由前端透明回退到浏览器 WASM Worker。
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
    cancel?: PineCancelToken | null,
  ): Promise<PineSweepSession>
}

interface RawNativeBinding {
  probeCuda(): PineCudaProbe
  NativeCancelToken: new () => PineCancelToken
  createSweepSession(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    sources: string[],
    useCuda?: boolean,
    cancel?: PineCancelToken | null,
  ): Promise<PineSweepSession>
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

/** 加载已编译的 Rust NAPI-RS 原生模块；未构建、当前平台不可用或被环境变量关闭时返回 `null`。 */
export function loadNativePineEngine(): PineNativeEngine | null {
  if (process.env.KATANA_PINE_SWEEP_NATIVE === 'off') return null
  if (cached !== undefined) return cached
  const raw = tryLoadRaw()
  if (!raw) {
    cached = null
    return null
  }
  cached = {
    probeCuda: () => raw.probeCuda(),
    createCancelToken: () => new raw.NativeCancelToken(),
    createSweepSession: (bars, intervalMs, tick, sources, useCuda, cancel) =>
      raw.createSweepSession(bars, intervalMs, tick, sources, useCuda, cancel),
  }
  return cached
}
