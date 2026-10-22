// SPDX-License-Identifier: AGPL-3.0-only
// 重连的退避：指数增长、有上限、带抖动。参数由调用方给（币安的取值与理由在 binance/index.ts）。
// 抖动用「一半固定、一半随机」（延迟落在 [一半, 全部]）：既不会同一瞬间一起重连，也不会随机到几乎为零把服务打爆。

export type BackoffOptions = {
  /** 第一次失败后等多久，毫秒。 */
  baseMs: number
  /** 再久也不超过这个，毫秒。 */
  maxMs: number
  /** 每失败一次乘几，默认 2。 */
  factor?: number
  /** 0–1 之间的随机数；测试里注入。 */
  random?: () => number
}

/** attempt 从 0 起：第 attempt 次失败之后该等多久。 */
export function backoffDelay(attempt: number, options: BackoffOptions): number {
  const factor = options.factor ?? 2
  const random = options.random ?? Math.random
  const full = Math.min(options.maxMs, options.baseMs * factor ** Math.max(0, attempt))
  return Math.round(full / 2 + (full / 2) * random())
}
