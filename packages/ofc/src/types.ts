// @katana/ofc types —— 引擎自持的数据契约。
// 这些类型原先从宿主应用的 lib/orderflow-data.ts 借用（经 @/ alias 导入），
// 现在包自己拥有精确到字段的结构定义，宿主的富类型（如 TradePrint 多出 id/time）
// 只要字段形状兼容（structural typing）即可直接传入，无需转换。

/** 足迹图单个价位档的买卖量（对齐 lightweight-orderflow-charts 的 OrderFlowBar 契约） */
export type FootprintLevel = {
  price: number
  bidVolume: number // 主动卖（打在买一）成交量
  askVolume: number // 主动买（打在卖一）成交量
  /** 该档成交笔数（CERE-328；ATAS Trades 簇类型 / 统计行）。缺省 = 数据源未提供 */
  trades?: number
  /** 该档驻留时间：首笔到末笔成交的毫秒差（CERE-328；ATAS Time 簇类型）。单笔 = 0；缺省 = 未提供 */
  dwellMs?: number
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
  /** 全 bar 成交笔数（= Σ levels.trades），缺省 = 未提供 */
  trades?: number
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
  /** 足迹格专用色（PRD footprint-panel.md §3.1 / RENDERING-SPEC §2.1）。
   *  fpBuy/fpSell = 主动买/主动卖的文字与格底色；fpNeutral = delta=0 的中性灰；
   *  fpGrid = 格间分隔线；poc = POC 行底色/分隔线；nakedPoc = Naked POC 底色/粗边；
   *  zeroLine = DeltaProfile 模式的零线。宿主 setTheme() 未覆盖时沿用 PRD 默认值。 */
  fpBuy: string
  fpSell: string
  fpNeutral: string
  fpGrid: string
  poc: string
  nakedPoc: string
  zeroLine: string
  /** 高强度底色格子上的数字（近白），PRD 同色系文字叠深底会读不清 */
  fpText: string
  /** 子面板（RENDERING-SPEC §2.1 PANEL_BG / GRID / LABEL_TEXT）与 CVD 零线 */
  paneBg: string
  paneBorder: string
  labelText: string
  cvdZero: string
  /** POC chip 金色描边（PRD v2 §5） */
  pocMarker: string
  /** 6 种信号色（RENDERING-SPEC §2.1 / signal-markers.md §5） */
  sigAbs: string
  sigImbBuy: string
  sigImbSell: string
  sigDivBear: string
  sigDivBull: string
  sigExh: string
  sigUa: string
  sigHvn: string
  /** Chart Settings（CERE-341）：十字光标色（'' = 跟随 text 色 alpha 0.55，旧行为）；影线 / 实体外框分调色
   *  （'' = 跟随 up / down，与 imbalanceBuyColor '' = 跟随色板同一约定） */
  crosshair: string
  wickUp: string
  wickDown: string
  borderUp: string
  borderDown: string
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

/** Footprint 显示模式（CERE-329）：TapeDelta 三种 bidAsk / delta / volume + ATAS 四种 deltaCentered / table / trades / time */
export type ClusterKind = 'bidAsk' | 'delta' | 'deltaCentered' | 'volume' | 'table' | 'trades' | 'time'

/** Cluster 强度缩放策略 */
export type ClusterScaling = 'visibleRange' | 'datapoint' | { hybrid: number }

/** Naked POC 状态 */
export type NPocStatus = 'none' | 'naked' | 'filled'
