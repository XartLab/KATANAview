// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart/datafeed'
import type { Instrument, Quote24h } from '../instruments.ts'
import type { AccountFeed } from './account.ts'
import type { DatasetTable } from './dataset.ts'

// 一个数据源在服务里（ServedSource）和在前端里（createRemoteSource 造出来的）是同一个形状：
// 一致性测试就是让同一组请求分别打在直连的和经线路的两个 ServedSource 上，要求逐项相等。

export type Directory = { instruments: Instrument[]; quotes: Map<string, Quote24h> }

export type ServedSource = {
  /** K 线、逐笔、盘口（能力 bars 等）；只提供表格的数据源没有（protocol.ts 的 servesBars）。 */
  feed?: Datafeed
  /** 品种目录与 24 小时行情（能力 directory）。 */
  directory?: () => Promise<Directory>
  /** 这些品种的实时 24 小时行情：订阅时先推一次，之后有变化就推；返回取消订阅函数（能力 quotes）。 */
  subscribeQuotes?: (refs: readonly string[], onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void) => () => void
  /** 交易所账户的只读数据（能力 account）：余额、持仓、委托、成交的快照与增量。 */
  account?: AccountFeed
  /** 按数据集取一张表（能力 query）：dataset 是能力声明里写了的数据集编号，params 由数据源按数据集的定义校验。取不到抛带原因的 WireError。 */
  query?: (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<DatasetTable>
}
