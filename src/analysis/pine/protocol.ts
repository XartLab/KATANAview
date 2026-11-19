// SPDX-License-Identifier: AGPL-3.0-only
import type { PineResult } from '@katanaview/pine-wasm'

// 主线程与 Pine Worker（pine-worker.ts）之间的消息。引擎（wasm，GPL-3.0-only）在 @katanaview/pine-wasm，只在 Worker 里加载：
// 主线程这边只引类型，.wasm 用到 Pine 才取（#2151）。

export type ToPine = {
  type: 'run'
  id: number
  source: string
  /** 每根六个数：time、open、high、low、close、volume；随消息转移。 */
  bars: Float64Array
  intervalMs: number
  ticker: string
  tick: number
  inputs: Record<string, number | boolean | string>
}

export type FromPine =
  /** 引擎加载好、开始算：主线程从这一刻起计超时（取 .wasm 与编译不算在里面）。 */
  | { type: 'started'; id: number }
  | { type: 'result'; id: number; result: PineResult }
  | { type: 'error'; id: number; error: string }
