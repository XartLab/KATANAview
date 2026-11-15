// SPDX-License-Identifier: AGPL-3.0-only
import type { WorkerErrorMessage } from '../../logging/worker-errors'

// 主线程与指标脚本 Worker（script-worker.ts）之间的消息（决策记录 0036）。
// bars 每根 BAR_FIELDS 格，随消息转移（transfer），不拷贝。
// 主线程只引这个文件，不引 engine.ts：那边带着编译器（约 15 MB），只该在 Worker 里加载。

/** 一根 K 线在传进来的数组里占几格：time、open、high、low、close、volume。 */
export const BAR_FIELDS = 6

/** 声明里 `objects` 的两种对象：线段、区间框（决策记录 0036 的修订，#1315）。 */
export type ObjectKind = 'segment' | 'rect'

/** 对象的最大数量：每个 kind 同时活着最多这么多个，超了删最早建的那个（照 Pine 的 max_lines_count / max_boxes_count）。 */
export const MAX_OBJECTS = 500

/**
 * 脚本建的一个对象（宿主已把「往回几根」换成 K 线序号）。segment：from、to 是两端的序号，fromPrice、toPrice 是两端的价格；
 * rect：from 是左沿的序号，fromPrice 是上沿、toPrice 是下沿，to 等于 from（右端看 stop）。
 * stop 是 `stop()` 定下的序号（segment 是停止向右延伸，rect 是右端），没调过是 null。
 */
export type ScriptObject = {
  id: number
  from: number
  fromPrice: number
  to: number
  toPrice: number
  stop: number | null
}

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
