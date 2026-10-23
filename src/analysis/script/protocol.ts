// SPDX-License-Identifier: AGPL-3.0-only

// 主线程与指标脚本 Worker（script-worker.ts）之间的消息（决策记录 0036）。
// bars 每根 BAR_FIELDS 格（见 engine.ts），随消息转移（transfer），不拷贝。

export type ToScript = { type: 'run'; id: number; source: string; bars: Float64Array; slots: number }

export type FromScript =
  /** 编译好了、开始跑：主线程从这时起计运行超时（第一次要先下载编译器，不算在里面）。 */
  | { type: 'started'; id: number }
  | { type: 'result'; id: number; outputs: Float64Array[] }
  | { type: 'error'; id: number; error: string }
