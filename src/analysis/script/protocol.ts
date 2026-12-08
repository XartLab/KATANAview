// SPDX-License-Identifier: AGPL-3.0-only
import type { ObjectKind, ScriptObject } from '@katanaview/script'
import type { WorkerErrorMessage } from '../../logging/worker-errors'

// 主线程与脚本 Worker（script-worker.ts）之间的消息（决策记录 0036）。运行时本身在 @katanaview/script（服务也用同一份）。
// bars 每根 BAR_FIELDS 格，随消息转移（transfer），不拷贝。
// 策略的意图不经这里：图上只画输出与对象，策略报告由服务跑同一份运行时算（决策记录 2026-11-15「脚本策略接口」）。
// 主线程只引这个文件与 @katanaview/script 的根出口，不引 @katanaview/script/engine：那边带着编译器（约 15 MB），只该在 Worker 里加载。

export { BAR_FIELDS, MAX_OBJECTS, type ObjectKind, type ScriptObject } from '@katanaview/script'

/** inputs：参数的值，按声明的先后（脚本里 `input(i)` 读）。 */
export type ToScript = {
  type: 'run'
  id: number
  source: string
  bars: Float64Array
  slots: number
  inputs: Float64Array
  /** 声明里 objects 的 kind，按声明的先后（`seg(kind, …)` 的 kind 是它的序号）。 */
  objectKinds: ObjectKind[]
}

/** 只编译、交回 WASM 字节（告警要交给本机服务去跑，#1991）。 */
export type CompileOnly = { type: 'compile'; id: number; source: string }

export type FromScript =
  | { type: 'compiled'; id: number; wasm: Uint8Array }
  /** 编译好了、开始跑：主线程从这时起计运行超时（第一次要先下载编译器，不算在里面）。 */
  | { type: 'started'; id: number }
  | { type: 'result'; id: number; outputs: Float64Array[]; objects: ScriptObject[][] }
  | { type: 'error'; id: number; error: string }
  /** Worker 里没人接住的异常（#748），主线程记进日志，见 logging/global.ts。 */
  | WorkerErrorMessage
