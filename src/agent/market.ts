// SPDX-License-Identifier: AGPL-3.0-only
import {
  agentMarketBars,
  agentMarketSearch,
  type AgentMarketContext,
  type MarketBars,
  type MarketSearch,
} from '@katanaview/market/agent-market'
import { openSourceIds } from '../connections/connect/connection'
import { sourceShortName } from '../connections/connect/connection-view'
import { awaitDirectory } from '../connections/sources/data-sources'
import { sourceFor } from '../connections/sources/sources'
import type { ConsoleController } from '../workspace/store'

// Agent 的品种搜索与 K 线（#3105，TSP O06 / H02）：跟面板用的是同一份——品种目录是品种搜索窗那一份（开着的连接合起来），
// K 线走品种所在交易所的连接的 getBars（同图表，回放开着且「全部图表」跟着时是回放的那一份）。
// 结果怎么成形（代码归一、复权、涨跌停按不复权价判、停牌日、截断）在市场包的 agent-market.ts；这里只给页面这一边的上下文。

export type { MarketBars, MarketSearch }

/** 页面这一边的上下文：开着的连接、它们的品种目录与 K 线。 */
export function pageMarketContext(controller: ConsoleController): AgentMarketContext {
  const open = () => openSourceIds(controller.store.state.prefs.connections)
  return {
    // 没取到的数据源（failures）一并交出去：全部没取到时回读取错误，部分没取到时写明缺哪些（#3108 评审）。
    instruments: async () => {
      const directory = await awaitDirectory(open())
      return {
        instruments: directory.instruments,
        quotes: directory.quotes,
        failures: directory.failures.map(({ source, name, message }) => ({ source, name, message })),
      }
    },
    connection: (ref) => {
      const source = sourceFor(ref, open())
      if (!source) return null
      return {
        connection: { id: source.id, name: sourceShortName(source) },
        canAdjust: source.adjust === true,
        now: source.now,
        fetch: (interval, adjust, limit) =>
          source.feed().getBars({ symbol: ref, interval, adjust, limit, signal: new AbortController().signal }),
      }
    },
  }
}

/** 在品种目录里按代码、名称、拼音搜。 */
export const searchMarket = (controller: ConsoleController, text: unknown, options?: unknown): Promise<MarketSearch> =>
  agentMarketSearch(pageMarketContext(controller), text, options)

/** 一只的 K 线（个股、指数，分钟到月线）。 */
export const marketBars = (controller: ConsoleController, symbol: unknown, options?: unknown): Promise<MarketBars> =>
  agentMarketBars(pageMarketContext(controller), symbol, options)
