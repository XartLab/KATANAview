// kd-feed —— 统一行情订阅协议（面板唯一数据入口）
//
// 设计目标：
//  - 单一数据源 PlaybackSource，面板通过 subscribe() 接数据，禁止面板内 setInterval。
//  - 每条消息带 seq（全局单调递增）与 ts（模拟交易所时钟），便于回放/对齐/审计。
//  - 协议与未来真实 kd-core 对齐：只要实现相同 Channel + 消息形态即可无缝替换。

import type { Candle, NewsItem, Timeframe } from '@/lib/market-data'

export type { Candle, Timeframe } from '@/lib/market-data'

/** 订阅频道 */
export type Channel =
  | 'quote' // 最新价 / 买卖盘口一档
  | 'trades' // 逐笔成交（Tape）
  | 'orderbook.l2' // 二档深度（L2）
  | 'candle' // K 线序列 + 最新一根滚动更新
  | 'news' // 资讯流
  | 'source.status' // 数据源状态（模式/seq/速度/质量/时延）

/** 订阅键：channel + 可选 symbol + 可选 timeframe */
export interface SubscriptionKey {
  channel: Channel
  symbol?: string
  timeframe?: Timeframe
}

/** 行情报价 */
export interface QuoteMsg {
  symbol: string
  last: number
  prevClose: number
  open: number
  high: number
  low: number
  bid: number
  ask: number
  bidSize: number
  askSize: number
  volume: number
  change: number
  changePct: number
  ts: number
  seq: number
}

/** 单笔成交 */
export interface TradePrint {
  id: string
  ts: number
  price: number
  size: number
  side: 'buy' | 'sell'
  aggressive: boolean // 是否主动成交（吃单）
}

/** 逐笔成交批次（prints 为本次新增，最新在前） */
export interface TradesMsg {
  symbol: string
  prints: TradePrint[]
  seq: number
}

/** 盘口档位 */
export interface BookLevel {
  price: number
  size: number
  cumulative: number
}

/** L2 深度快照 */
export interface OrderbookMsg {
  symbol: string
  bids: BookLevel[] // 由高到低
  asks: BookLevel[] // 由低到高
  spread: number
  midpoint: number
  imbalance: number // -1..1，正=买盘占优
  seq: number
}

/** K 线消息（candles 为完整序列，last 为最新一根，用于增量渲染） */
export interface CandleMsg {
  symbol: string
  timeframe: Timeframe
  candles: Candle[]
  last: Candle
  appended: boolean // last 是否为新增的一根（true）还是更新当前根（false）
  seq: number
}

/** 资讯消息（items 为完整列表，latest 为本次新增） */
export interface NewsMsg {
  items: NewsItem[]
  latest?: NewsItem
  seq: number
}

export type SourceMode = 'fixture-playback' | 'live' | 'paused'
export type SourceQuality = 'realtime' | 'delayed' | 'degraded'

/** 数据源状态 */
export interface SourceStatusMsg {
  mode: SourceMode
  seq: number
  speed: number // 回放速度倍率
  quality: SourceQuality
  latencyMs: number
  clock: number // 模拟交易所时钟（ms epoch）
  symbols: string[] // 当前活跃订阅标的
  msgRate: number // 每秒消息数
  uptimeSec: number
}

/** 频道 → 消息类型 映射 */
export interface ChannelMsgMap {
  quote: QuoteMsg
  trades: TradesMsg
  'orderbook.l2': OrderbookMsg
  candle: CandleMsg
  news: NewsMsg
  'source.status': SourceStatusMsg
}

export type MessageFor<C extends Channel> = ChannelMsgMap[C]

export type Handler<C extends Channel> = (msg: MessageFor<C>) => void
export type Unsubscribe = () => void
