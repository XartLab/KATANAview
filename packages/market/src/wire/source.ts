// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Bar,
  BarsSubscription,
  Datafeed,
  DepthUpdate,
  FeedStatusListener,
  Liquidation,
  Trade,
} from '@katanaview/chart/datafeed'
import type { Instrument, Quote24h } from '../instruments.ts'
import type { AccountFeed } from './account.ts'
import type { Text } from './message.ts'
import type { DatasetTable } from './dataset.ts'

// 一个数据源在服务里（ServedSource）和在前端里（createRemoteSource 造出来的）是同一个形状：
// 一致性测试就是让同一组请求分别打在直连的和经线路的两个 ServedSource 上，要求逐项相等。

/** 服务这一侧的连接状态回调：说明文字是消息描述符（发到界面再翻），或数据源给的原话（字符串，不翻）；图表包的 FeedStatusListener 给界面一侧用，文字已经是翻好的字符串。 */
export type ServedStatusListener = (live: boolean, message?: Text) => void

/**
 * 撮合用的订阅（回放，history-replay.ts）：一根、一笔都不许跳，回放走得多快都从订阅那一刻起补齐（界面用的订阅跳远了只推最近一段）。
 * 状态回调随之多一种：live 为真又带说明，是连着、但这一刻有话要说——逐笔是还在取、落后于回放时刻，K 线是回放时刻这里没有 K 线。
 */
export type Every = { every?: boolean }

/** 服务里的 Datafeed：形状同图表包的 Datafeed，只是订阅的状态回调带消息描述符。 */
export type ServedFeed = Pick<
  Datafeed,
  | 'getBars'
  | 'getTrades'
  | 'getLiquidations'
  | 'getDepthHistory'
  | 'getVolumeAtPrice'
  | 'getTradeCoverage'
  | 'getTradeBars'
> & {
  subscribeBars(
    request: BarsSubscription & Every,
    onBar: (bar: Bar) => void,
    onStatus?: ServedStatusListener,
    onResetCacheNeeded?: () => void,
  ): () => void
  subscribeTrades?(
    request: { symbol: string } & Every,
    onTrades: (trades: Trade[]) => void,
    onStatus?: ServedStatusListener,
  ): () => void
  subscribeLiquidations?(
    request: { symbol: string },
    onLiquidations: (liquidations: Liquidation[]) => void,
    onStatus?: ServedStatusListener,
  ): () => void
  subscribeDepth?(
    request: { symbol: string },
    onDepth: (update: DepthUpdate) => void,
    onStatus?: ServedStatusListener,
  ): () => void
}

export type Directory = { instruments: Instrument[]; quotes: Map<string, Quote24h> }

/**
 * 一个数据源的各项取数方法。Feed 与 Status 决定状态文字的形状：服务里是消息描述符（ServedSource），
 * 前端的 createRemoteSource 造出来的是翻好的字符串（RemoteSource，图表包的 Datafeed 约定）。
 */
export type SourceOf<Feed, Status> = {
  /** K 线、逐笔、盘口（能力 bars 等）；只提供表格的数据源没有（protocol.ts 的 servesBars）。 */
  feed?: Feed
  /** 品种目录与 24 小时行情（能力 directory）。 */
  directory?: () => Promise<Directory>
  /** 这些品种的实时 24 小时行情：订阅时先推一次，之后有变化就推；返回取消订阅函数（能力 quotes）。 */
  subscribeQuotes?: (
    refs: readonly string[],
    onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void,
    /** 行情中断（false，带原因）与恢复（true）：中断时订阅者不能再把上一次的价当当前价。可选，大多数数据源不报。 */
    onStatus?: Status,
  ) => () => void
  /** 交易所账户的只读数据（能力 account）：余额、持仓、委托、成交的快照与增量。 */
  account?: AccountFeed<Status>
  /** 按数据集取一张表（能力 query）：dataset 是能力声明里写了的数据集编号，params 由数据源按数据集的定义校验。取不到抛带原因的 WireError。 */
  query?: (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<DatasetTable>
}

export type ServedSource = SourceOf<ServedFeed, ServedStatusListener>
/** 前端一侧：状态文字已经翻成界面语言。 */
export type RemoteSource = SourceOf<Datafeed, FeedStatusListener>
