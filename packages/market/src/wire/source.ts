// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart/datafeed'
import type { Instrument, Quote24h } from '../instruments.ts'
import type { AccountFeed } from './account.ts'

// 一个数据源在服务里（ServedSource）和在前端里（createRemoteSource 造出来的）是同一个形状：
// 一致性测试就是让同一组请求分别打在直连的和经线路的两个 ServedSource 上，要求逐项相等。

export type Directory = { instruments: Instrument[]; quotes: Map<string, Quote24h> }

export type ServedSource = {
  feed: Datafeed
  /** 品种目录与 24 小时行情（能力 directory）。 */
  directory?: () => Promise<Directory>
  /** 这些品种的实时 24 小时行情：订阅时先推一次，之后有变化就推；返回取消订阅函数（能力 quotes）。 */
  subscribeQuotes?: (refs: readonly string[], onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void) => () => void
  /** 交易所账户的只读数据（能力 account）：余额、持仓、委托、成交的快照与增量。 */
  account?: AccountFeed
}
