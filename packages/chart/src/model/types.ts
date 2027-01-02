// SPDX-License-Identifier: AGPL-3.0-only
// @katanaview/chart 的公开类型。语义照 TradingView：K 线按「逻辑序号」排在时间轴上（没有空档），
// 视图从右往左定位（右侧留白 + 每根间距），所以往左补历史时视图不跳。

import type { ChartLabels } from './labels'
import type { TimeZoneMode } from './zone'

// 指标（studies）只许依赖 model/types.ts，指标文字的类型从这里转出去。
export type { ChartLabels, StudyLabelId } from './labels'

/**
 * 一个价位（或价格桶）上的成交：价位明细的一行，照 ATAS 的 PriceVolumeInfo。price 是价位（桶的下沿）；
 * volume = buyVolume + sellVolume + 方向不明的量（方向不明的成交算进 volume 与 trades，不进两边）。
 */
export type PriceVolume = { price: number; volume: number; trades: number; buyVolume: number; sellVolume: number }

/**
 * 一根柱的价位明细：PriceVolume 一行五个数平铺在一个 Float64Array 里（每行的五个数在哪见 PRICE_VOLUME），价位升序，
 * 只有成交过的价位。一天的柱有几十万行：存成对象数组太占内存，从 Worker 传到主线程要拷几百毫秒；平铺的能整块转过去。
 */
export type PriceVolumes = Float64Array

/** 价位明细里第 i 行的五个数从 i × stride 起：价位、成交量、笔数、主动买量、主动卖量。 */
export const PRICE_VOLUME = { stride: 5, price: 0, volume: 1, trades: 2, buyVolume: 3, sellVolume: 4 } as const

/**
 * 一根柱里按成交前的买一卖一分的段（照 ATAS Spread Volumes 的 PreviousBid / PreviousAsk，2026-10-26 读）：每段四个数平铺，
 * 成交前的买一价、卖一价、这段里的主动卖量（打在买一上）、主动买量（打在卖一上）。按成交先后排，买一或卖一一变就开新段，
 * 每根柱从新段开始。没带成交前报价的成交、方向不明的、价格在买一卖一中间的不算。
 */
export type Spreads = Float64Array

/** 价差分段里第 i 段的四个数从 i × stride 起。 */
export const SPREAD = { stride: 4, bid: 0, ask: 1, sellVolume: 2, buyVolume: 3 } as const

/**
 * 一根柱里每一笔主动单多大（同一毫秒、同一方向连着的几笔成交算一笔单，见 data/order-tally.ts）。
 * OrderSizes 每行三个数：单的大小、这么大的买单几笔、卖单几笔，大小升序，一笔不漏；BigOrders 是最大的那些单，
 * 每行五个数：时间、成交均价（收到最小价位）、大小、方向（1 买 −1 卖）、由几笔成交组成，从大到小。
 */
export type OrderSizes = Float64Array
export type BigOrders = Float64Array
export const ORDER_SIZE = { stride: 3, size: 0, buys: 1, sells: 2 } as const
export const BIG_ORDER = { stride: 5, time: 0, price: 1, size: 2, side: 3, fills: 4 } as const

/** 价位明细展开成对象（读起来方便；画图、算指标直接按 PRICE_VOLUME 读数组）。 */
export function priceVolumeRows(rows: PriceVolumes): PriceVolume[] {
  const out: PriceVolume[] = []
  for (let at = 0; at < rows.length; at += PRICE_VOLUME.stride) {
    out.push({
      price: rows[at],
      volume: rows[at + 1],
      trades: rows[at + 2],
      buyVolume: rows[at + 3],
      sellVolume: rows[at + 4],
    })
  }
  return out
}

/**
 * 一根 K 线。time 是开盘时间（毫秒 epoch）；非时间柱是第一笔成交的时间，几根柱可以同一毫秒开（逐笔建柱时一张单扫出几根）。
 * buyVolume 是主动买入量（数据源给了才有），有它才能算 Delta / CVD。
 * 下面几项只有从逐笔建的柱才有（照 ATAS 的柱：价位明细、MaxDelta / MinDelta、LastTime）：priceVolumes 是这根柱每个价位的成交
 * （见 PriceVolumes）；maxDelta / minDelta 是柱内 Delta（主动买量减主动卖量）每一笔之后的最高与最低；lastTime 是最后一笔成交的时间。
 */
export type Bar = {
  /** 数据源的定稿标记。缺省时不能凭时钟把最后一次更新当作收盘。 */
  confirmed?: boolean
  /** 所属交易日的交易所昨收，除权除息时可能与前一日收盘不同。 */
  prevClose?: number
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  buyVolume?: number
  /**
   * 永续的衍生品维度（#1995 M5），由数据源之外的数据集按时间对到这一根上（market 包的 withDerivatives），没有的不写、不拿 0 冒充：
   * openInterest 是这一根结束时的持仓量（基础币数量）；fundingRate 是这一根结束前最近一次结算的资金费率（百分数，0.01 表示 0.01%）；
   * liqLong、liqShort 是这一根里多头被强平、空头被强平的数量（基础币，只有本机服务接入后收到的强平，更早的没有）。
   */
  openInterest?: number
  fundingRate?: number
  liqLong?: number
  liqShort?: number
  priceVolumes?: PriceVolumes
  /** 按成交前买一卖一分的段（见 Spreads）；只有逐笔建、成交带报价的柱才有。 */
  spreads?: Spreads
  /** 每一笔主动单的大小与最大的那些单（见 OrderSizes）；只有逐笔建的柱才有。 */
  orderSizes?: OrderSizes
  bigOrders?: BigOrders
  maxDelta?: number
  minDelta?: number
  lastTime?: number
  /** 这一根后面缺了一段成交（没存着，#1786）：它和下一根之间画断开，线不连过去，累计的从下一根重新算。 */
  gapAfter?: true
  /** Point & figure 的一列：一格的价格高度（high − low 是整数格）。画 X / O 要用；别的柱没有。 */
  box?: number
  /** Kagi 的一条线：线的末端是阳线（粗、涨色）为 true，阴线（细、跌色）为 false；别的柱没有。 */
  yang?: boolean
  /** Kagi 的一条线中途换粗细的价位（突破前肩 / 前腰的那个价）；没换就没有。起点那一段的粗细是 yang 取反。 */
  turn?: number
}

export type SeriesType =
  | 'candles'
  | 'hollow'
  | 'heikinAshi'
  | 'bars'
  | 'volumeBars'
  | 'columns'
  | 'histogram'
  | 'highLow'
  | 'line'
  | 'lineMarkers'
  | 'step'
  | 'hlcArea'
  | 'area'
  | 'baseline'
  | 'footprint'
  | 'tpo'
  | 'orderFlow'
  | 'lineBreak'
  | 'kagi'
  | 'pointFigure'
  | 'hidden'

export const SERIES_TYPES: readonly SeriesType[] = [
  'candles',
  'hollow',
  'heikinAshi',
  'bars',
  'volumeBars',
  'columns',
  'histogram',
  'highLow',
  'line',
  'lineMarkers',
  'step',
  'hlcArea',
  'area',
  'baseline',
  'footprint',
  'tpo',
  'orderFlow',
  'lineBreak',
  'kagi',
  'pointFigure',
  'hidden',
]

/**
 * 足迹每格写什么（照 ATAS 的 Content，十种）：Bid × Ask 以柱中线为界左写主动卖、右写主动买；Centered Bid × Ask 写成一串居中；
 * Bid/Ask 写成「卖/买」；Volume、Trades 是成交量、笔数；Volume and Trades、Volume and Delta 左右各一个；Delta 靠右对齐、
 * Centered Delta 居中；None 不写。
 */
export type FootprintContent =
  | 'bidAsk'
  | 'centeredBidAsk'
  | 'bidAskSlash'
  | 'volume'
  | 'trades'
  | 'volumeTrades'
  | 'volumeDelta'
  | 'delta'
  | 'centeredDelta'
  | 'none'
/**
 * 足迹的显示方式（照 ATAS 的 Mode，七种）：Full Row 整格铺满；Bid/Ask Profile 从中线往左画主动卖、往右画主动买；Volume / Trades /
 * Delta Profile 从左边画按成交量、笔数、|Delta| 的长条；Bid/Ask Ladder 左右两列各按自己那边的量上色；Positive/Negative Delta Profile
 * 从中线往右画正 Delta、往左画负 Delta。长度都按这根柱里的最大值归一。
 */
export type FootprintMode =
  | 'fullRow'
  | 'bidAskProfile'
  | 'volumeProfile'
  | 'tradesProfile'
  | 'deltaProfile'
  | 'bidAskLadder'
  | 'posNegDelta'
/**
 * 足迹的配色（照 ATAS 的 Color scheme，九种）：Delta 按符号分涨跌色、深浅按 |Delta|；Solid 一种中性色；Volume / Trades Proportion
 * 中性色、深浅按成交量、笔数；Bid/Ask Volume Proportion 按占优那一边上色、深浅按那一边的量；Heatmap by Volume / Trades / Delta
 * 按热力色板；None 不铺（长条类的显示方式仍用中性色画长条）。都按这根柱里的最大值归一。
 */
export type FootprintColors =
  | 'delta'
  | 'solid'
  | 'volumeProportion'
  | 'tradesProportion'
  | 'bidAskProportion'
  | 'heatVolume'
  | 'heatTrades'
  | 'heatDelta'
  | 'none'

/** 足迹（图型 footprint）的画法，照 ATAS 的 Footprint 设置。柱要带价位明细（priceVolumes），没有的那根画成蜡烛。 */
export type FootprintOptions = {
  content: FootprintContent
  mode: FootprintMode
  colors: FootprintColors
  /** 叠加第二足迹（照 ATAS 的 Additional Footprint）：同一根柱上再按另一种内容、显示方式、配色画一层，画在第一层上面；null = 不叠。 */
  additional: { content: FootprintContent; mode: FootprintMode; colors: FootprintColors } | null
  /** 几个最小价位并成一行；null = 自动（一行至少 rowHeight 像素，挑 1、2、5、10…）。 */
  rows: number | null
  /** 自动行高时一行至少多高（CSS 像素）。 */
  rowHeight: number
  /** 最小价位；null = 按价格精度（10 的负精度次方）。 */
  tickSize: number | null
  /** 失衡（斜对比，见 model/footprint.ts）；null = 不标。ratio 1.5 是 150%；bold：失衡的数字加粗。 */
  imbalance: { ratio: number; minVolume: number; minDiff: number; ignoreZero: boolean; bold: boolean } | null
  /** 高亮成交最多的那一行（并列都高亮）。 */
  poc: boolean
  /** 价值区占比（0.7 是 70%），在柱左边画一道；null = 不画。 */
  valueArea: number | null
  /** 每格描边。 */
  borders: boolean
  /** 柱间距（CSS 像素）到多少才写数字（ATAS 的 Width to Show Text）；不到只留色块。 */
  textWidth: number
  /** 柱间距小于它时画蜡烛（ATAS 的 Auto Transform Candles to Clusters）。 */
  candleWidth: number
}

export const DEFAULT_FOOTPRINT: FootprintOptions = {
  content: 'bidAsk',
  mode: 'fullRow',
  colors: 'delta',
  additional: null,
  rows: null,
  rowHeight: 16,
  tickSize: null,
  imbalance: { ratio: 1.5, minVolume: 0, minDiff: 0, ignoreZero: true, bold: false },
  poc: true,
  valueArea: 0.7,
  borders: false,
  textWidth: 56,
  candleWidth: 16,
}

/**
 * TPO（图型 tpo，照 TradingView 的 TPO 图型）：每个时段一个轮廓，一根柱一块、一块一个字母（A–Z 再 a–z），字母放在它那根柱的高低之间
 * 的每一行价格上。块长就是周期（经典 TPO 用 30 分钟，TradingView 的 Block size）。只用 K 线的高低，不要逐笔。
 */
export type TpoOptions = {
  /** 一个轮廓多长（TradingView 的 Period，默认 1 天）：日按 UTC、从 sessionStart 点开始；周从周一起；月从 1 号起。 */
  period: 'day' | 'week' | 'month'
  sessionStart: number
  /** 几个最小价位并成一行；null = 自动（一行至少 rowHeight 像素，挑 1、2、5、10…）。最小价位跟足迹一样（footprint.tickSize）。 */
  rows: number | null
  rowHeight: number
  /** 价值区占比（0.7 是 70%），按 TPO 数算（照 ATAS 的 TPO 价值区）。 */
  valueArea: number
  /** 初始平衡是开头几块（默认 2 块，30 分钟一块时是开盘一小时），在轮廓左边画一道竖线；0 不画。 */
  initialBalance: number
  /** 写字母还是画色块；字母放不下时画色块（照 TradingView）。 */
  display: 'letters' | 'blocks'
  /** 每块放在它自己的时间上（TradingView 的 Split by blocks）；默认合并成轮廓，从时段开始往右排。 */
  split: boolean
}

export const DEFAULT_TPO: TpoOptions = {
  period: 'day',
  sessionStart: 0,
  rows: null,
  rowHeight: 14,
  valueArea: 0.7,
  initialBalance: 2,
  display: 'letters',
  split: false,
}

/**
 * Order Flow（图型 orderFlow，照 ATAS 开源的 Order Flow Indicator）：一根柱是一笔（或同一毫秒同方向合成的一笔）成交，
 * 在它的第一个成交价上画一个点，量到 minVolume 的画成写着量的大圆（或方块），颜色按方向；一条线把各笔的价连起来。
 */
export type OrderFlowOptions = {
  /** 圆还是方块（ATAS 的 Visual mode）。 */
  shape: 'circles' | 'rectangles'
  /** 量到多少画成大圆、写上量（ATAS 的 Filter）；0 是自动：看得见的这些笔平均量的 5 倍（跟磁带的大单一样）。 */
  minVolume: number
  /** 大圆比量的字宽出多少（CSS 像素，ATAS 的 Size）。 */
  size: number
  /** 不到 minVolume 的画成小点（ATAS 的 Show small trades）；关了不画。 */
  small: boolean
  /** 把各笔的价连成一条线（ATAS 的 Line）。 */
  line: boolean
}

export const DEFAULT_ORDER_FLOW: OrderFlowOptions = {
  shape: 'circles',
  minVolume: 0,
  size: 10,
  small: true,
  line: true,
}

/** 买一、卖一的价格；某一侧没有（空盘口）是 null。 */
export type BidAsk = { bid: number | null; ask: number | null }

/**
 * 成交箭头（见 primitives/fill-markers.ts）：time 是成交时间（毫秒），画在开盘时间不晚于它的最后一根 K 线上；price 是成交价
 * （只用来找这笔成交落在哪根柱上，箭头本身画在那根柱的影线之外：买在最低价下方、卖在最高价上方）；side 买（向上的箭头）还是卖（向下）；
 * text 写在箭头外侧（如「开多 1」「平空 1」），空就只画箭头。
 */
export type FillMarker = {
  id: string
  time: number
  price: number
  side: 'buy' | 'sell'
  text: string
  tooltip?: string
  /** 同一委托已经合并的实际成交笔数。 */
  count?: number
  compact?: (count: number) => string
}

/**
 * 序列标记（见 primitives/series-markers.ts 与 setSeriesMarkers）：挂在 K 线时间上的小标记，接口照 TradingView Lightweight Charts 的
 * createSeriesMarkers / SeriesMarker（Apache-2.0，2026-11-15 读自其 API 文档，只参照接口与位置语义，实现自写）。
 * time 是毫秒，落在开盘时间不晚于它的最后一根上；position 是 aboveBar（高点之上）、belowBar（低点之下）、inBar（这一根的高低中点）、
 * atPriceTop / atPriceBottom / atPriceMiddle（在 price 上：形状在价位的上方 / 下方 / 正中，price 必填）；
 * shape 是 arrowUp、arrowDown、circle、square；size 是形状的倍数（默认 1）；text 写在形状外侧；
 * tooltip 是悬停时出的一句话（不给就用 text）；id 在这一份标记里唯一，单击与右键的命中给出 `mark:series:${id}`。
 */
export type SeriesMarkerPosition = 'aboveBar' | 'belowBar' | 'inBar' | 'atPriceTop' | 'atPriceBottom' | 'atPriceMiddle'
export type SeriesMarkerShape = 'arrowUp' | 'arrowDown' | 'circle' | 'square'
export type SeriesMarker = {
  id: string
  time: number
  position: SeriesMarkerPosition
  shape: SeriesMarkerShape
  color: string
  price?: number
  size?: number
  /** 密集的柱上、柱下标记按同侧间距合并显示，保留原始标记供查询。 */
  compact?: (count: number) => string
  /** 只描轮廓，区分回测成交和实心的账户成交。 */
  hollow?: boolean
  text?: string
  tooltip?: string
}

/**
 * 时间轴标记（见 primitives/timescale-marks.ts 与 setTimescaleMarks）：画在主图最下面、时间轴正上方一条 18px 的带里，不挂在 K 线上下
 * （位置照 TradingView 的财报图标与时间轴标记，2026-11-27 读自其帮助页与 Charting Library 文档）。
 * time 是毫秒，落在开盘时间不晚于它的最后一根上（宿主要按周期自己把日期换成那一根的时间，周线、月线合并也在宿主做）；
 * color 是填充色（CSS 颜色字符串，画布读不了 CSS 变量，设计 token 由宿主解析好再传）；shape 是 circle，square 留给公告；
 * size 是直径（CSS 像素，夹在 6 到 16 之间）；text 写在里面（一位到两位数，「99+」这类宿主自己写）；
 * ring 为真时外面再描一圈 1px 的环，颜色是 ringColor（不给就用 color）；hollow 画空心（描边是 color，不填），ring 对空心的不起作用；
 * tooltip 是悬停时出的说明（Tooltip：纯文本可换行，或一行一项、每行几段带颜色的字；空的不出牌）；id 在这一份标记里唯一，命中给 `mark:time:${id}`
 * （hitInfo 认它，value 是 null，tooltip 拼成纯文本）。
 * count 是这个标记代表几件事（新闻标记是当天的条数），挤不下并成一簇时簇里写它们的合计；不给算 1。
 */
export type TimescaleMark = {
  id: string
  time: number
  color: string
  shape: 'circle' | 'square'
  size: number
  text: string
  ring?: boolean
  ringColor?: string
  hollow?: boolean
  count?: number
  tooltip: Tooltip
}

/**
 * 时间轴标记挤不下时怎么并（setTimescaleMarks 的第二个参数；不给就不并，挨得近的照样叠着画）。
 * 相邻标记的中心离得比「最宽的簇 + air」近，就并成一簇（primitives/mark-clusters.ts），画成一个胶囊气泡：高 size、左右各留 pad，
 * 里面用 font 号字写合计（count 相加，100 及以上写「99+」），填 color、字用 textColor；背后错开 2px 描一道 edge 色的边，看得出是「一叠」。
 * 尺寸、字号都是 CSS 像素，颜色是 CSS 颜色字符串（画布读不了 CSS 变量，token 由宿主解析好再传）。
 * 悬停一簇时调 tooltip(成员) 取说明牌（成员按时间升序）；命中给 `mark:time-group:` 加成员 id（用 timescaleGroupIds 拆开）。
 */
export type TimescaleGroupStyle = {
  color: string
  textColor: string
  edge: string
  size: number
  font: number
  pad: number
  air: number
  tooltip(members: readonly TimescaleMark[]): Tooltip
}

/**
 * 悬停牌里的一段字：color 给了就用它（CSS 颜色字符串，画布读不了 CSS 变量，宿主解析好再传），不给用牌的字色；
 * tabular 为真时这一段里的数字每个占同样宽（取 0–9 里最宽的那个），换一个标记悬停、上下几行的数字不跟着字形宽窄跳。
 */
export type TipRun = { text: string; color?: string; tabular?: boolean }
/** 悬停牌的一行：纯文本，或几段字（TipRun）。 */
export type TipLine = string | readonly TipRun[]
/** 悬停说明：纯文本（`\n` 换行），或一行一项。 */
export type Tooltip = string | readonly TipLine[]

/** 命中的标记的说明（chart.hitInfo）：tooltip 是悬停的那句话，value 是标记代表的价（挂告警用），time 是所在那根的开盘时间。 */
export type MarkInfo = { tooltip: string | null; value: number | null; time: number | null }

/**
 * 一笔交易的连线（见 setTradeLinks）：从进场（fromTime、fromPrice）到出场（toTime、toPrice）的虚线；profit 赚了用涨色 colors.up、
 * 亏了用跌色 colors.down。
 * focus 给了就是被聚焦的一笔（如交易日志点「在图上看」的那笔）：进出场之间多画一个淡色矩形（横向进场到出场所在的 K 线，纵向进场价到出场价，
 * 赚了淡涨色、亏了淡跌色），出场处多画一块标签条，title 是名字块（如「平空 1.000」），exit 是出场那笔成交的方向（平空是买、平多是卖：成交箭头在出场柱的下方 / 上方，标签条放到另一侧，不压住箭头的字），body 是第二段字（如「+166.30 USDT（+0.17%）」，字色随赚亏）。
 * 不给就只画虚线。
 */
export type TradeLink = {
  id: string
  fromTime: number
  fromPrice: number
  toTime: number
  toPrice: number
  profit: boolean
  focus?: { title: string; body: string; exit: FillMarker['side'] }
}

/**
 * 价格轴的坐标：常规、对数、百分比（以可见的第一根收盘为 0%）、以 100 为基准（indexed，照 TradingView 的 Indexed to 100：
 * 可见的第一根收盘记为 100，之后每个值是 100 加上相对它的涨跌百分比）。
 */
export type PriceScaleMode = 'normal' | 'log' | 'percent' | 'indexed'
/** 价格轴在哪一边。 */
export type ScaleSide = 'left' | 'right'
/**
 * 光标的样子（照 TradingView 的 Cursors）：normal 十字线，指针也是十字；dot 一个圆点（指针换成点），不画十字线；
 * hidden 不画十字线，指针是系统箭头（TradingView 的 Arrow）；eraser 不画十字线，指针是橡皮擦（TradingView 的 Eraser，
 * 删绘图的事由绘图层的 setEraser 做，这里只管指针）。
 */
export type CrosshairMode = 'normal' | 'dot' | 'hidden' | 'eraser'
/**
 * 十字线吸附（照 TradingView 的 Magnet、ATAS 的 Snap Crosshair to Price），只对画着的十字线（normal）、指针在主图时有效：
 * off 横线跟着指针；weak 指针离这根柱的开高低收之一不到 10px 才吸过去；strong 一律吸到离指针最近的一个。
 * 线类图型只有收盘价可吸。
 */
export type CrosshairSnap = 'off' | 'weak' | 'strong'
export type GridMode = 'both' | 'horizontal' | 'vertical' | 'none'
export type AxisLabelMode = 'off' | 'label' | 'line' | 'both'
/** 线型：实线、虚线、点线。 */
export type LineStyle = 'solid' | 'dashed' | 'dotted'
/** 极值标注：off 不标；basic 标可见范围的最高最低价；advanced 标波段高低点。 */
export type MaximaMode = 'off' | 'basic' | 'advanced'
/** 图上按钮的显示方式（照 TradingView 的 Canvas › Buttons）：always 总是显示；hover 指针在图上（窗格按钮：在那一格上）才显示；hidden 不画。 */
/** 滚轮做什么，见 ChartOptions.wheelMode。 */
export type WheelMode = 'zoom' | 'scroll' | 'zoomXY'

export type ButtonsMode = 'always' | 'hover' | 'hidden'

export type ChartColors = {
  background: string
  /** 背景渐变的下端颜色（照 TradingView 的 Canvas › Background 的渐变）：给了就从上端 `background` 渐变到它；null 纯色。 */
  backgroundEnd: string | null
  /** 价格轴、时间轴的底色（照 ATAS 的 Visual settings → Axis 的 Background）；null 跟 `background`。 */
  axisBackground: string | null
  text: string
  textMuted: string
  grid: string
  /** 坐标轴的线（价格轴、时间轴）；窗格分隔线（colors.paneSeparator 没给时）、表格的格线、面积图的基线也用它。 */
  axisLine: string
  /** 十字线的线（透明度写在颜色里）。 */
  crosshair: string
  /** 十字线标签的底色与字色；极值标注的标签、动量箭头、表格里的字也用它们（图上标签共用的一对）。 */
  crosshairLabel: string
  crosshairLabelText: string
  up: string
  down: string
  upBorder: string
  downBorder: string
  upWick: string
  downWick: string
  line: string
  volumeUp: string
  volumeDown: string
  /** 买一、卖一的线与价格轴标签（订单流里买方、卖方的颜色，跟涨跌色脱钩）。 */
  bid: string
  ask: string
  /** 成交箭头（setFillMarkers）：买入、卖出的颜色（照 TradingView 的 Executions：买蓝、卖红），跟涨跌色脱钩。 */
  fillBuy: string
  fillSell: string
  /** 价格轴、时间轴刻度文字的颜色（照 TradingView 的 Scales text）；null 跟 `text`，只管坐标轴，足迹等图上的字不受它管。 */
  axisText: string | null
  /**
   * 十字线在价格轴与时间轴上的标签的底色与字色（照 ATAS 的 Visual settings → Crosshair 的 Background、Text）；null 跟
   * `crosshairLabel`、`crosshairLabelText`。只管这两种标签，极值标注、动量箭头、表格仍用那一对。
   * 字色没设时按最终底色现选（render/canvas.ts 的 crosshairAxisColors）。
   */
  crosshairAxisLabel: string | null
  crosshairAxisLabelText: string | null
  /**
   * 线类图（折线、带标记折线、阶梯线、面积图）的线、面积渐变与最新点脉冲的颜色（照 ATAS 的 Visual settings → Line Chart 的 Color）；
   * null 跟 `line`。`line` 另外还是足迹 / TPO 的 POC、表格拖行落点的颜色，不随它变。
   */
  lineSeries: string | null
  /** 基线图零线以上、以下的线与面积颜色（TradingView 基线图的上涨 / 下跌线色）；null 各跟 `up`、`down`。 */
  baselineUp: string | null
  baselineDown: string | null
  /** 美国线开收相等（十字星）的颜色（照 ATAS 的 Visual settings → Bars 的 Doji）；null 跟随涨色（以前的样子）。 */
  doji: string | null
  /** 现价线与价格轴上现价标签的颜色（照 TradingView 的 Scales and lines → Symbol 的颜色）；null 跟最新一根的涨跌色（涨用 `up`、跌用 `down`）。 */
  lastPrice: string | null
  /** 窗格分隔线的颜色（照 TradingView 的 Pane separators，透明度写在颜色里）；null 跟 `axisLine`。 */
  paneSeparator: string | null
  /** 品种水印的文字颜色（透明度写在颜色里）。 */
  watermark: string
  /** 时段分隔线（日内图上每个 UTC 日界的竖线）的颜色。 */
  sessionBreak: string
  /** 昨收的横线与价格轴标签的颜色。 */
  prevClose: string
  /** 可见范围最高 / 最低价的横线与价格轴标签的颜色（高低两条同一个色，照 TradingView 高点和低点的一个颜色）；null 最高用 `up`、最低用 `down`。 */
  highLow: string | null
}

/**
 * 日期的写法，顺序和名单照 TradingView 的 Date format 下拉（#294 的 2026-10-15 实测评论）。
 * 名字就是写法：q 季度、mon 月（9月）、d 日、yy 两位年、yyyy 四位年，数字格式用 mm / dd。例子都用 1997-09-29：
 * `q-yy` Q3 '97、`q-yyyy` Q3 1997、`d-mon-yy` 29 9月 '97、`mon-yy` 9月 '97、`mon-d-yyyy` 9月 29, 1997、`mon-yyyy` 9月 1997、
 * `mon-d` 9月 29、`d-mon` 29 9月、`yyyy-mm-dd` 1997-09-29、`yy-mm-dd` 97-09-29、`yy/mm/dd` 97/09/29、`yyyy/mm/dd` 1997/09/29、
 * `dd-mm-yyyy` 29-09-1997、`dd-mm-yy` 29-09-97、`dd/mm/yy` 29/09/97、`dd/mm/yyyy` 29/09/1997、`mm/dd/yy` 09/29/97、
 * `mm/dd/yyyy` 09/29/1997。星期不在里面，由 `TimeFormat.weekday` 管。
 */
export const DATE_FORMAT_IDS = [
  'q-yy',
  'q-yyyy',
  'd-mon-yy',
  'mon-yy',
  'mon-d-yyyy',
  'mon-yyyy',
  'mon-d',
  'd-mon',
  'yyyy-mm-dd',
  'yy-mm-dd',
  'yy/mm/dd',
  'yyyy/mm/dd',
  'dd-mm-yyyy',
  'dd-mm-yy',
  'dd/mm/yy',
  'dd/mm/yyyy',
  'mm/dd/yy',
  'mm/dd/yyyy',
] as const
export type DateFormat = (typeof DATE_FORMAT_IDS)[number]
/** 小时制：24 小时（14:30）或 12 小时（2:30 PM）。 */
export type HourFormat = '24' | '12'
export type TimeFormat = { dateFormat: DateFormat; weekday: boolean; hours: HourFormat }
/** 默认就是加这些选项之前图上的写法：周四 2026-10-15 14:30。 */
export const DEFAULT_TIME_FORMAT: TimeFormat = { dateFormat: 'yyyy-mm-dd', weekday: true, hours: '24' }

/**
 * 本地化（入口形状照 lightweight-charts 的 `localization: { locale, ... }`，2026-10-30 读自其 `LocalizationOptions` 公开文档，
 * 只参考接口形状，不抄代码；它的 `locale` 默认取浏览器语言，我们默认固定 'en-US'，免得同一份数据在不同机器上写法不同）。
 * 图表包不带翻译表，也不依赖任何国际化库：时间类文字（刻度、星期、月份、「多久之前」）交给 `Intl`，其余界面文字由宿主经 `labels` 给。
 */
export type Localization = {
  /** BCP-47 语言标签（'en-US'、'zh-CN'……），时间类文字按它写。 */
  locale: string
  /** 界面文字：宿主按 id 返回当前语言的文字；返回 undefined（或不给）用包内的英文默认。 */
  labels: ChartLabels | null
}

/**
 * 指标要的品种交易规则（决策记录 0019：规则跟着品种走）。引擎不知道品种，由宿主从市场包的规则算好给（图表包不依赖市场包）：
 * priceLimitPercent 是这一刻的涨跌幅百分数（10 = ±10%，null 不设涨跌幅，如新股前几天）；tradingSessions 是一天里算「已交易分钟」的几段
 * （交易所当地的 'HH:MM'，含起点不含终点：连续竞价与收盘集合竞价，不含开盘集合竞价与午休），timeZone 是交易所的 IANA 时区。
 */
export type StudyMarket = {
  priceLimitPercent: number | null
  timeZone: string
  tradingSessions: readonly { from: string; to: string }[]
  /** 最小变动价位：涨跌停价按它取整，判定容差是它的一半（涨跌停标记用）；不给按 0.01（A 股股票）。 */
  tickSize?: number
  /**
   * 涨跌幅按日期生效的沿革（涨跌停标记逐根取用）：按 from 升序，每段管到下一段的 from 之前；from 是 null 的那段管最早的日子。
   * 宿主照市场包的规则表逐段算好（板别、ST、创业板 2020-08-24 改制、新股上市初期不设涨跌幅的那几个交易日）。
   * 不给时每一根都按 priceLimitPercent。
   */
  priceLimits?: readonly PriceLimitSpan[]
}

/** 一段涨跌幅：from（交易所当地 'YYYY-MM-DD'，含）起的日子用 percent（百分数，null 是不设涨跌幅）。 */
export type PriceLimitSpan = { from: string | null; percent: number | null }

export type ChartOptions = {
  /** 帧率上限，0 是跟随屏幕。 */
  maxFps: number
  /** 坐标轴与标签的文字起点对到整像素。 */
  snapText: boolean
  seriesType: SeriesType
  localization: Localization
  /**
   * 基线图的基准价（涨色、跌色的分界线）：宿主给。null 是老样子，基准固定在窗格正中。给了就按价格轴画在这个价上，
   * 随价格轴平移缩放；通用选项，引擎不知道它是昨收还是别的什么。
   */
  baselinePrice: number | null
  colors: ChartColors
  /** 价格小数位；null = 从数据推断。 */
  precision: number | null
  /**
   * 价格轴上价格的写法（刻度、十字线的价格标签、现价标签、主价格轴上的最新值标签、可画层经 scope.format 写的价格都走它）；
   * null 按 precision 写，不带千分位。入口形状照 lightweight-charts 的 localization.priceFormatter（2026-10-22 读自其公开文档，
   * 只参考接口形状，不抄代码）：宿主给一个 (price) => string，币种位数、千分位、股票手数等都由宿主决定，引擎不知道品种。
   * 只管主图价格轴的常规与对数坐标（百分比、以 100 为基准是相对坐标）；副图指标的轴按指标精度写，副价格轴按序列精度写。
   */
  priceFormatter: ((price: number) => string) | null
  /**
   * 时间轴上时间的写法（时间刻度文字、十字线的时间标签都走它）；null 按时间写（日期、时刻）。给了它就是非时间的横轴（类目轴）：
   * 宿主把类目按次序编号当 `Bar.time`（0、1、2……，间隔是 1），再用它把编号写成类目名；十字线时间标签下面那行「多久之前」不画。
   * 入口形状照 lightweight-charts 的 localization.timeFormatter 与 timeScale.tickMarkFormatter（2026-10-22 读自其公开文档，
   * 只参考接口形状，不抄代码）；类目轴用等距编号配自定义刻度写法，是 lightweight-charts 文档里非时间横轴的做法
   * （其 v5 的 createChartEx 与自定义横轴行为这次没读到，待核对）。图型用 `histogram`（从零线起的柱）。
   */
  timeFormatter: ((time: number) => string) | null
  priceScale: {
    mode: PriceScaleMode
    inverted: boolean
    autoScale: boolean
    marginTop: number
    marginBottom: number
    /**
     * 主价格轴（主图与副图的价格轴）放哪一边（照 TradingView 的 Move scale to left / right）；默认右。另一边留给副价格轴
     * （加上的序列给了 priceScaleId 'left' / 'right' 中跟它相反的那个）。
     */
    side: ScaleSide
    /**
     * 锁定价格与 K 线的比例（照 TradingView 的 Lock price to bar ratio）：锁上那一刻每像素的价格范围与每根 K 线的像素宽之积被记下，
     * 之后缩放时间轴（K 线间距变了）价格范围跟着按比例伸缩，K 线与趋势线的夹角不变。锁着时自动缩放不起作用；拖价格轴拉伸改的是被锁的比例。
     */
    lockRatio: boolean
    /** 自动缩放只看主序列（照 TradingView 的 Scale price chart only）：叠加指标、比较品种、可画层要的价格范围都不再并进来。 */
    mainOnly: boolean
    /**
     * 自动缩放围绕这个价对称（上下离它一样远，它在价格轴正中）：null 是照可见范围的最高最低贴合。只在常规坐标下起作用
     * （对数、百分比、以 100 为基准不用），只管主图价格轴；手动缩放后不起作用，回到自动再对称。
     */
    centerOn: number | null
  }
  timeScale: { rightOffset: number; barSpacing: number; minBarSpacing: number; maxBarSpacing: number }
  /**
   * 十字线：mode 见 CrosshairMode；snap 吸附（见 CrosshairSnap）；width 线宽（CSS 像素，照 TradingView 1–4）；style 线型（实线、虚线、点线）。
   * 颜色在 colors.crosshair。
   */
  crosshair: { mode: CrosshairMode; snap: CrosshairSnap; width: number; style: LineStyle }
  grid: GridMode
  /** 线类图（折线、带标记折线、阶梯线、面积图的线）的线宽，CSS 像素，默认 2。颜色见 colors.lineSeries。 */
  lineWidth: number
  /** 线类图的线与面积的不透明度 0–1（照 TradingView 线类图的透明度），默认 1。 */
  lineOpacity: number
  /**
   * 涨跌怎么判（照 ATAS 的 Candle Direction Mode）：'openClose' 收盘不低于开盘算涨（默认）；'prevClose' 收盘不低于上一根收盘算涨
   * （第一根没有上一根，用开盘）。蜡烛、美国线、高低柱、成交量柱按它着色；空心蜡烛本来就按上一根收盘定颜色，不受影响。
   */
  candleDirection: 'openClose' | 'prevClose'
  /**
   * A 股一字板（开高低收同价）按本地规则判涨跌，不联网、不等数据：日线拿上一根收盘 P、分钟线拿上一个交易日最后一根收盘 P，
   * 收盘等于 P 的涨停价（5%、10%、20%、30% 任一档，四舍五入到分，容差 limitTolerance）涨色、等于跌停价跌色，其余（含没有 P）画中性色
   * （colors.prevClose）；周线月线不判涨跌停，直接按收盘跟上一根比。除权日的一字板因此多半是中性，不会画反。
   * 默认 false：别的市场照 candleDirection 原来的规则。
   */
  limitBoard: boolean
  /** limitBoard 判涨跌停价的容差（价格单位）：不复权 0.01，前后复权 0.02（复权价不是整分）。 */
  limitTolerance: number
  /**
   * 网格的线型（照 ATAS 的 Grid Style，默认实线）、主图横线的自定步长（价格单位，null 按刻度自动）、主图竖线的自定步长（K 线根数，
   * null 按时间刻度自动；照 ATAS 8.0.15「竖网格按 K 线数」）。步长画出来的横线超过 200 条就当没给（挤成一片）。
   */
  gridStyle: LineStyle
  gridStep: number | null
  gridBars: number | null
  /** 坐标轴的边框线（价格轴、时间轴的线，照 ATAS 的 Draw Borders，默认画）；关了只留轴底色与刻度字，窗格分隔线不受影响。 */
  axisBorders: boolean
  /** 美国线：线宽（CSS 像素，null 是默认的细线）与开盘、收盘短横各自的开关（照 ATAS 的 Bar Width、Show Open/Close，默认都画）。 */
  ohlcBars: { width: number | null; openTick: boolean; closeTick: boolean }
  volume: { visible: boolean; height: number }
  /** pulse：线类图最新一点的呼吸脉冲（实时行情时开）。momentum：最新价跳动时最新 K 线右侧的动量箭头（照 OpenMarket，默认开）。 */
  /**
   * note：现价标签的第二行由宿主给（例：非时间柱还差几笔收柱，照 ATAS 的 Bar Timer）；给了就写它、不写倒计时。
   * countdown 关着时两样都不写。lineStyle：现价线的线型（照 ATAS 的 Current Price 的 Dash Style），颜色见 colors.lastPrice。
   */
  lastPrice: {
    line: boolean
    lineStyle: LineStyle
    label: AxisLabelMode
    /**
     * 标签上的数字，名字照 TradingView 的「根据坐标值 / 价格和百分比值」（2026-10-15 实测）：'scale' 按价格轴（百分比、以 100 为基准的轴上写那个轴的值）；
     * 'priceAndPercent' 价格下面再写一行百分比（可见范围第一根收盘到现价的涨跌，意思见 2018-10-10 的 TradingView 博客
     * 「Percentage & Price Value is now displayed on the chart」，2026-10-16 读；价格、百分比、倒计时三样的先后待核对），价格轴是什么坐标都一样。
     */
    format: 'scale' | 'priceAndPercent'
    /** 现价标签前面的名字（品种代码，宿主给）；null 不写。现价标签关着（`label` 是 off / line）时，给了名字就在现价那一行画一块只写名字的标签（颜色、位置同现价标签，没有价格）。 */
    name: string | null
    countdown: boolean
    note: string | null
    pulse: boolean
    momentum: boolean
  }
  /** 极值标注（照 OpenMarket 的 maximaMode，默认 basic）：basic 标可见范围的最高最低价，advanced 标波段高低点与涨跌幅。 */
  maxima: MaximaMode
  /**
   * 宿主盖在图上的图例占的矩形（相对图表左上角，CSS 像素，含左价格轴的宽；null 没有，默认）：图上的标注（极值）不压在它上面，
   * 会挪到它的下面。图例是宿主的 DOM，引擎看不到，宿主量好告诉它（尺寸变了再告诉一次）。
   */
  legendBox: LegendBox | null
  /** 可见范围的最高 / 最低价在价格轴上的标签与横线（照 TradingView「高低价标签 / 线」，默认关）。 */
  highLow: AxisLabelMode
  /**
   * 指标在价格轴上的最新值标签（照 TradingView 坐标和线条里的「指标和财务数据」，名称与值各自能开）：value 是各条线最新一根的值，
   * name 是指标的短名（多条线的指标后面跟这条线的名字）：值也开着时写在值标签的左边、伸进图里，只开名称时是一块只写名字的标签，
   * 价格轴按名字放宽。都关就一块指标标签都没有。默认只开值（就是以前的样子）。
   */
  studyLabels: { name: boolean; value: boolean }
  /**
   * 买一、卖一的横线与价格轴标签（照 TradingView「Bid and Ask lines / labels」，线与标签各自能开，默认关）。价格由宿主经
   * chart.setBidAsk 给，没给（或那一侧没有）就不画，不拿现价顶。
   */
  bidAsk: AxisLabelMode
  /**
   * 品种水印（照 TradingView 的 Watermark）：写在主图正中、最底层的一行字，颜色在 colors.watermark。文字由宿主给（例：「BTCUSDT, 5m」），
   * 引擎不知道品种；null 或空字符串不画（默认）。
   */
  watermark: string | null
  /**
   * 图上的按钮（照 TradingView 的 Canvas › Buttons，默认都是指针在图上时显示）：navigation 是图下方居中的缩放、左右滚动、重置视图；
   * pane 是每个副图右上角的上移、下移、折叠、最大化。hidden 时按钮不在 DOM 里。
   */
  buttons: { navigation: ButtonsMode; pane: ButtonsMode }
  /**
   * 滚轮做什么（照 ATAS X 的 Mouse wheel：Zoom / Scroll / ZoomXY，2026-10-24 读自其 KB-crosshair 页）：zoom 缩放时间轴（默认，TradingView / OpenMarket 的做法）；
   * scroll 滚轮平移，按住 Ctrl 才缩放；zoomXY 缩放时间轴的同时把鼠标所在窗格的价格轴也按同样的倍数拉伸。
   * 触控板横滑平移与捏合缩放不受影响；指针在价格轴上时滚轮仍只拉伸价格。
   */
  wheelMode: WheelMode
  /**
   * 昨收（照 TradingView 的 Previous day close price，价格轴的标签与线各自能开，默认关）：最新一根所在 UTC 日的前一日最后一根的收盘价，
   * 日线以上的周期只有日线有（上一根的收盘），3 日、周、月没有。交易所日历（#193）做出来之前「一天」按 UTC 0 点切。
   */
  prevClose: AxisLabelMode
  /**
   * 时段分隔线（照 TradingView 的 Events › Session breaks）：日内周期（含没有固定周期的非时间柱）每个日界画一条竖线，主图和各副图都有。
   * 交易所日历（#193）做出来之前日界按 UTC 0 点切，不管时区选项。
   */
  sessionBreaks: boolean
  /** 周期毫秒，用来算倒计时；null = 不显示倒计时。 */
  intervalMs: number | null
  /**
   * 柱是日线以上的周期（日、周、月、年）。日、周这些定长周期给了 intervalMs 就知道；月线、年线没有定长，intervalMs 是 null，
   * 单靠它分不出是「日线以上」还是「非时间柱」，宿主在这里说明。true 时：时间轴与十字线只写日期、不跟显示时区（柱的时间戳是交易日的
   * UTC 0 点），不画时段分隔线，没有昨收。默认 false；intervalMs ≥ 一天时不用再给。
   */
  dayBars: boolean
  /** 时间轴与十字线按哪个时区写：'local'、'utc' 或 IANA 时区名（model/zone.ts）。日线及以上的柱按 UTC 写，不跟这个（见 crosshairTimeParts）。 */
  timeZone: TimeZoneMode
  /** 时间轴与十字线的时间怎么写：日期格式、要不要带星期、12 / 24 小时制（照 TradingView 的 Scales and lines › Time scale）。 */
  timeFormat: TimeFormat
  font: string
  footprint: FootprintOptions
  tpo: TpoOptions
  orderFlow: OrderFlowOptions
  /** 品种的交易规则（振幅的涨跌停参考线、量比的盘中折算用）；null 是没有这些规则（加密货币等），默认 null。 */
  market: StudyMarket | null
}

export const DEFAULT_COLORS: ChartColors = {
  background: '#141311',
  backgroundEnd: null,
  axisBackground: null,
  text: '#b8b0a0',
  textMuted: '#8f887a',
  grid: 'rgba(255,255,255,0.05)',
  axisLine: 'rgba(255,255,255,0.08)',
  crosshair: 'rgba(237,230,214,0.45)',
  crosshairLabel: '#2b2823',
  crosshairLabelText: '#ede6d6',
  up: '#5bd36b',
  down: '#ff5a5a',
  upBorder: '#5bd36b',
  downBorder: '#ff5a5a',
  upWick: '#5bd36b',
  downWick: '#ff5a5a',
  line: '#ff6a1f',
  volumeUp: 'rgba(91,211,107,0.35)',
  volumeDown: 'rgba(255,90,90,0.35)',
  bid: '#3c86d8',
  ask: '#e85a12',
  fillBuy: '#3c86d8',
  fillSell: '#ff5a5a',
  axisText: null,
  crosshairAxisLabel: null,
  crosshairAxisLabelText: null,
  lineSeries: null,
  baselineUp: null,
  baselineDown: null,
  doji: null,
  lastPrice: null,
  paneSeparator: null,
  watermark: 'rgba(237,230,214,0.1)',
  sessionBreak: 'rgba(79,163,255,0.5)',
  prevClose: '#8f887a',
  highLow: null,
}

export const DEFAULT_LOCALE = 'en-US'

export const DEFAULT_OPTIONS: ChartOptions = {
  maxFps: 0,
  snapText: true,
  seriesType: 'candles',
  localization: { locale: DEFAULT_LOCALE, labels: null },
  baselinePrice: null,
  colors: DEFAULT_COLORS,
  precision: null,
  priceFormatter: null,
  timeFormatter: null,
  priceScale: {
    mode: 'normal',
    inverted: false,
    autoScale: true,
    marginTop: 0.05,
    marginBottom: 0.05,
    side: 'right',
    lockRatio: false,
    mainOnly: false,
    centerOn: null,
  },
  timeScale: { rightOffset: 5, barSpacing: 8, minBarSpacing: 0.5, maxBarSpacing: 60 },
  crosshair: { mode: 'normal', snap: 'off', width: 1, style: 'dashed' },
  grid: 'none',
  lineWidth: 2,
  lineOpacity: 1,
  candleDirection: 'openClose',
  limitBoard: false,
  limitTolerance: 0.01,
  gridStyle: 'solid',
  gridStep: null,
  gridBars: null,
  axisBorders: true,
  ohlcBars: { width: null, openTick: true, closeTick: true },
  volume: { visible: true, height: 0.2 },
  lastPrice: {
    line: true,
    lineStyle: 'dashed',
    label: 'both',
    format: 'scale',
    name: null,
    countdown: true,
    note: null,
    pulse: true,
    momentum: true,
  },
  maxima: 'basic',
  legendBox: null,
  highLow: 'off',
  studyLabels: { name: false, value: true },
  bidAsk: 'off',
  watermark: null,
  buttons: { navigation: 'hover', pane: 'hover' },
  wheelMode: 'zoom',
  prevClose: 'off',
  sessionBreaks: false,
  intervalMs: null,
  dayBars: false,
  timeZone: 'local',
  timeFormat: DEFAULT_TIME_FORMAT,
  font: '11px "Inter Variable", Inter, "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif',
  footprint: DEFAULT_FOOTPRINT,
  tpo: DEFAULT_TPO,
  orderFlow: DEFAULT_ORDER_FLOW,
  market: null,
}

/** 图表里的一个矩形：左上角与宽高（CSS 像素）。 */
export type LegendBox = { left: number; top: number; width: number; height: number }

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? Partial<T[K]> : T[K] }

export function mergeOptions(base: ChartOptions, patch: DeepPartial<ChartOptions>): ChartOptions {
  return {
    ...base,
    ...patch,
    colors: { ...base.colors, ...patch.colors },
    localization: { ...base.localization, ...patch.localization },
    priceScale: { ...base.priceScale, ...patch.priceScale },
    timeScale: { ...base.timeScale, ...patch.timeScale },
    crosshair: { ...base.crosshair, ...patch.crosshair },
    volume: { ...base.volume, ...patch.volume },
    ohlcBars: { ...base.ohlcBars, ...patch.ohlcBars },
    lastPrice: { ...base.lastPrice, ...patch.lastPrice },
    studyLabels: { ...base.studyLabels, ...patch.studyLabels },
    timeFormat: { ...base.timeFormat, ...patch.timeFormat },
    buttons: { ...base.buttons, ...patch.buttons },
    footprint: { ...base.footprint, ...patch.footprint } as FootprintOptions,
    tpo: { ...base.tpo, ...patch.tpo },
    orderFlow: { ...base.orderFlow, ...patch.orderFlow },
  } as ChartOptions
}

/**
 * 单击 / 双击（照 lightweight-charts 的 MouseEventParams）。x、y：指针在图表里的位置（CSS 像素）；logical：那里的逻辑序号；
 * index / time / bar：那里那根 K 线（没有 K 线时为 null）；pane / price：那里的窗格与那格价格轴上的值；
 * hovered：那里命中的可画层给的 id（没有命中为 null）。成交箭头给的是 fill: 加标记 id。ctrl：按没按着 Ctrl（mac 上 Cmd 也算，
 * TradingView 的 Ctrl / Cmd + 中键删一档斐波那契用）。只在图表区域里发，坐标轴上不发。
 */
export type ChartMouseEvent = {
  x: number
  y: number
  logical: number
  index: number | null
  time: number | null
  bar: Bar | null
  pane: string | null
  price: number | null
  hovered: string | null
  ctrl: boolean
}

/**
 * 图表里某个点落在哪（宿主按它决定右键菜单等）：plot 绘图区；time 时间轴；separator 窗格之间的分隔条；
 * corner 两条轴交界的角；price 价格轴——side 是它在图表的哪一边，pane 是哪一格，secondary 为 true 表示是主图的第二条价格轴
 * （对比序列等不共用主价格轴的那条），不是跟主序列共用的那条。
 */
export type ChartRegion =
  | { kind: 'plot' | 'time' | 'separator' | 'corner' }
  | { kind: 'price'; side: ScaleSide; pane: string; secondary: boolean }

/**
 * 十字线事件：index / bar 为 null 表示光标不在图上（图例回到最新一根）。pane 是光标所在窗格，price 是那格价格轴上的值。
 * external：这条十字线是宿主用 setCrosshair 摆的，不是图上的光标（宿主据此不把它再发出去）。
 */
export type CrosshairEvent = {
  index: number | null
  bar: Bar | null
  pane: string | null
  price: number | null
  x: number | null
  y: number | null
  external: boolean
}

/**
 * 宿主摆的十字线（setCrosshair）：time 是某根 K 线的开盘时间（为 null 时只画主图价格横线与价格轴标签，不画竖线与时间标签）；
 * price 给了就连价格横线一起画（只在主图上），不给只画竖线与时间标签。
 */
export type ExternalCrosshair = { time: number | null; price: number | null }

/** 主图价格轴现在显示的价格范围（低、高）。 */
export type PriceRange = { low: number; high: number }

/** 可见范围变了：from / to 是可见的第一根、最后一根的序号，count 是总根数。 */
export type VisibleRangeEvent = { from: number; to: number; count: number }
