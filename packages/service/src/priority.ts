// SPDX-License-Identifier: AGPL-3.0-only
import { AsyncLocalStorage } from 'node:async_hooks'

// 后台请求的优先级（#1623，决策记录 0045）：仓库的回补不能挤掉用户正在看的图和实时行情的请求。各数据源自己的限频请求口
// （币安与 OKX 的权重限频器 exchanges/limiter.ts、A 股每家上游的串行队列 exchanges/http.ts）在排队时认这个标记：
// 标了后台的请求排在所有前台请求后面。用 AsyncLocalStorage 传，回补的取数函数一路调到请求口，中间的连接器代码不用改。

const background = new AsyncLocalStorage<() => boolean>()

/** 在 run 里发出的请求都是后台请求（低优先级）。 */
export const runInBackground = <T>(run: () => T): T => background.run(() => true, run)

/**
 * 在 run 里发出的请求，从 passed() 为真起算后台：看表请求回了以后它还在接着取的那部分，不再和前台抢。
 * 外面本来就是后台的照旧是后台。
 */
export function runInBackgroundAfter<T>(passed: () => boolean, run: () => T): T {
  const outer = background.getStore()
  return background.run(() => outer?.() === true || passed(), run)
}

export const isBackground = (): boolean => background.getStore()?.() === true
