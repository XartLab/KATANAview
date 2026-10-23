// SPDX-License-Identifier: AGPL-3.0-only
// 热力图主线程与画图 Worker 两边共用的东西：画家的名字、命令、画法参数与回报的形状。不引画法与 three.js，主线程的包才轻。

export const HEATMAP_PAINTER = 'heatmap'
/** 命令：回到实时（工具条按钮）。 */
export const HEATMAP_LIVE = 'live'

/** 底部量柱的模式：总量 / 买卖分开 / 只看主动买 / 只看主动卖 / 笔数。 */
export const VOLUME_MODES = ['total', 'split', 'buys', 'sells', 'ticks'] as const
export type VolumeMode = (typeof VOLUME_MODES)[number]

/** 从 CSS 变量读出的颜色（主线程读，Worker 读不到 CSS）。 */
export type HeatmapColors = {
  background: string
  /** 坐标轴的底色。 */
  axis: string
  text: string
  muted: string
  grid: string
  /** 卖一线、卖单条、卖一标签。 */
  ask: string
  /** 买一线、买单条、买一标签。 */
  bid: string
  /** 主动买、主动卖（气泡与成交量）。 */
  buy: string
  sell: string
  /** 「现在」线。 */
  now: string
  crosshair: string
  /** 价格轴上彩色标签里的字。 */
  labelText: string
}

/** 主线程算好的画法参数：档位已按品种解析，设置已解析成值，颜色与字体已从 CSS 变量读出。 */
export type HeatmapView = {
  tick: number
  /** 合并档位（最小变动价位的倍数）。 */
  step: number
  decimals: number
  palette: string
  /** Cut-off Lower / Upper %：可见格子里第几百分位以下不画、以上取最热端。 */
  lowerPercentile: number
  upperPercentile: number
  heatmap: boolean
  bubbles: boolean
  bestPrices: boolean
  depth: boolean
  volume: boolean
  volumeMode: VolumeMode
  /** 单根的量柱（总量、笔数）按买卖之差的正负着色。 */
  volumeByDelta: boolean
  /** 最新成交价线与价格轴标签。 */
  lastPrice: boolean
  /** 底部 CVD 条。 */
  cvd: boolean
  /** 气泡最大半径（像素）。 */
  bubbleSize: number
  /** 气泡聚合（Clustering）：一个聚合窗多少个 10 像素。 */
  clustering: number
  bubbleCalc: 'volume' | 'delta'
  bubbleFill: 'pie' | 'dominant'
  /** 视图模式：2D（时间 × 价格）或 3D（挂单量立成地形）。 */
  mode: '2d' | '3d'
  colors: HeatmapColors
  /** 坐标轴的字（等宽，照 ATAS Web）。 */
  font: string
}

/** 读屏摘要：最近一次采样的盘口里，挂单量最大的那一档（按合并档位归并后）：价格、量、在买一之下（买单）还是卖一之上（卖单）。 */
export type HeatmapSummary = { price: number; amount: number; side: 'bid' | 'ask' }

/** 读屏摘要多久采一次（毫秒）：热力数据变得慢，最大挂单位置不必秒级。 */
export const HEATMAP_SUMMARY_MS = 2000

/** 回报给主线程。 */
export type HeatmapStatus = {
  /** 盘口到了没有。 */
  ready: boolean
  /** 实时订阅连着没有。 */
  live: boolean
  /** 时间轴是不是跟着实时走。 */
  following: boolean
  /** 画面宽度对应多少毫秒、每档多少像素（主体把它们写在元素的 data 属性上，浏览器测试读得到）。 */
  span: number
  pxPerLevel: number
  /** 打开时补的 15 分钟盘口历史。 */
  history: 'loading' | 'ready' | 'none' | 'error'
  /** GPU 画不了时的原因。 */
  gpuError: string | null
  /** 最大挂单所在的价位（读屏摘要；没有盘口时是 null；每 HEATMAP_SUMMARY_MS 最多报一次，没变不报）。 */
  summary: HeatmapSummary | null
}
