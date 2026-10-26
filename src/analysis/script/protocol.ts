// SPDX-License-Identifier: AGPL-3.0-only
import type { WorkerErrorMessage } from '../../logging/worker-errors'

// 主线程与指标脚本 Worker（script-worker.ts）之间的消息（决策记录 0036）。
// bars 每根 BAR_FIELDS 格，随消息转移（transfer），不拷贝。
// 主线程只引这个文件，不引 engine.ts：那边带着编译器（约 15 MB），只该在 Worker 里加载。

/** 一根 K 线在传进来的数组里占几格：time、open、high、low、close、volume。 */
export const BAR_FIELDS = 6

/** inputs：参数的值，按声明的先后（脚本里 `input(i)` 读）。 */
export type ToScript = {
  type: 'run'
  id: number
  source: string
  bars: Float64Array
  slots: number
  inputs: Float64Array
}

export type FromScript =
  /** 编译好了、开始跑：主线程从这时起计运行超时（第一次要先下载编译器，不算在里面）。 */
  | { type: 'started'; id: number }
  | { type: 'result'; id: number; outputs: Float64Array[] }
  | { type: 'error'; id: number; error: string }
  /** Worker 里没人接住的异常（#748），主线程记进日志，见 logging/global.ts。 */
  | WorkerErrorMessage
