// @katana/ofc types —— 引擎自持的数据契约。
// 这些类型原先从宿主应用的 lib/orderflow-data.ts 借用（经 @/ alias 导入），
// 现在包自己拥有精确到字段的结构定义，宿主的富类型（如 TradePrint 多出 id/time）
// 只要字段形状兼容（structural typing）即可直接传入，无需转换。

/** 足迹图单个价位档的买卖量（对齐 lightweight-orderflow-charts 的 OrderFlowBar 契约） */
export type FootprintLevel = {
  price: number
  bidVolume: number // 主动卖（打在买一）成交量
  askVolume: number // 主动买（打在卖一）成交量
}

export type FootprintBar = {
  time: number // UTCTimestamp（秒）
  open: number
  high: number
  low: number
  close: number
  levels: FootprintLevel[]
  totalVolume: number
  delta: number
  bidVolume: number
  askVolume: number
  pocPrice: number
  pocVolume: number
}

export type OrderBook = {
  bids: [number, number][] // [price, qty] sorted best-bid first
  asks: [number, number][] // [price, qty] sorted best-ask first
}

export type EngineTheme = {
  up: string
  down: string
  text: string
  grid: string
  bg: string
  accent: string
}

export type BigPrint = {
  barTime: number
  price: number
  size: number
  side: 'buy' | 'sell'
}

/** pushPrints() 结构性最小需求——宿主更丰富的成交类型（多出 id/time 等字段）天然可赋值 */
export type PrintInput = {
  price: number
  size: number
  side: 'buy' | 'sell'
}

/** pushDepth() 深度增量更新：[price, size, isAsk]。size=0 表示该价位撤单移除。 */
export type DepthUpdate = readonly [price: number, size: number, isAsk: boolean]

/** pushWalls() 挂单墙：[ts, price, size]。渲染时按 size 取前 wallsMax 个突出显示。 */
export type Wall = readonly [ts: number, price: number, size: number]
