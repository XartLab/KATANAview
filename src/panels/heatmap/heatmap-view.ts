// SPDX-License-Identifier: AGPL-3.0-only
// 热力图主线程与画图 Worker 两边共用的东西：画家的名字、命令、画法参数与回报的形状。不引画法与 three.js，主线程的包才轻。
import type { HeatStop } from '@katanaview/chart'
import type { OrderBookTexts } from '@katanaview/market/order-events'
import type { TradingDayClock } from '@katanaview/market/rules'

export const HEATMAP_PAINTER = 'heatmap'
/** 命令：回到实时（工具条按钮）。 */
export const canTradeHeatmap = (settings: Readonly<Record<string, unknown>>) =>
  settings.mode === '2d' && settings.source === 'book'
export const HEATMAP_LIVE = 'live'

/** 数据源：挂单（盘口热力，默认）或成交量场（由 K 线估算的价位 × 时间 × 成交量，#2819）。 */
export const HEATMAP_SOURCES = ['book', 'orders', 'volumeField'] as const
export type HeatmapSource = (typeof HEATMAP_SOURCES)[number]

/** 成交量场的参数（设置里的「K 线周期」「影线权重」「剖面根数」「价值区比例」）。 */
export type VolumeFieldParams = {
  /** K 线周期（数据源的周期写法，如 M5）。 */
  interval: string
  /** 手选的合并档位（最小变动价位的倍数）；自动是 null，由画家按 K 线挑。 */
  grouping: number | null
  /** 影线的密度（实体是 1），0–1。 */
  wickWeight: number
  /** 滚动剖面算最近几根。 */
  window: number
  /** 价值区占剖面总量的比例，0–1（设置里是百分数，主线程换好）。 */
  valueArea: number
}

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
  /** 成交量场的 POC 线与标签。 */
  poc: string
  /** 成交量场的价值区上下沿。 */
  valueArea: string
  crosshair: string
  /** 价格轴上彩色标签里的字。 */
  labelText: string
  /** 十字线标签想用的字色：面色压成不透明。 */
  axisInk: string
  /** 标签填色 → 叠在面色上压成不透明后的颜色；画标签用它铺底、按它选字色。 */
  opaque: Record<string, string>
  /**
   * 浅色主题（Paper，#2734）：热力的画面铺色板最冷的那一档当底，整块是深色的数据岛，跟 LCD 窗一样。
   * 色板两端多是深色（palettes.ts），铺在浅色的面板底上，没挂单的空格露出浅底，一格深一格浅，看着像没画完。深色主题照旧用面板底色。
   */
  light?: boolean
  /** 画在热力区里面（压在热力上）的线与字：最新价线、「现在」线、十字线、量柱、CVD、3D 刻度。外面的坐标轴用上面那几个。 */
  plot: PlotColors
}

/** 热力区里面用的颜色（plotColors 算出来）。 */
export type PlotColors = {
  text: string
  muted: string
  grid: string
  now: string
  crosshair: string
  background: string
}

/**
 * 热力区里面的颜色：深色主题跟坐标轴同一套（都在深底上）；浅色主题的热力区是深色岛，坐标轴在浅底上，
 * 岛里的线与字改用 LCD 窗那一对 token（--lcd-fg 字压在 --lcd-bg 底上，Paper 里也是深色岛）。
 * 弱一档的颜色按比例混进岛的底色，算成不透明的 #rrggbb（GPU 层的 three.js 不认 rgba / color-mix）；比例照深色主题里
 * ink-300 / ink-200 / 线色相对正文色的明暗（推导：Graphite 的 ink-300 约是正文色的 55%，ink-200 约 80%，分隔线约 15%）。
 */
export function plotColors(
  outer: Pick<HeatmapColors, 'text' | 'muted' | 'grid' | 'now' | 'crosshair' | 'background'>,
  island: { fg: string; bg: string } | null,
): PlotColors {
  if (!island) return { ...outer }
  const mix = (share: number) => mixHex(island.fg, island.bg, share)
  return {
    text: island.fg,
    muted: mix(0.6),
    grid: mix(0.15),
    now: mix(0.55),
    crosshair: mix(0.8),
    background: island.bg,
  }
}

/**
 * 热力区（GPU 那层）铺的底色。深色主题用面板底。浅色主题（Paper）整块要是深色岛，岛里的线与字（plotColors）按深底配色：
 * 取色板里感知明度（OKLab L）最低的那档，没挂单的空格跟最冷的格子连成一片；不取第 0 档，因为分叉色板的第 0 档是一端的亮色
 * （「橙 → 暗 → 蓝 → 绿」是亮橙 #f08c2e、「红 → 黑 → 绿」是红，岛里的字压在上面只有 2～3.5:1，#2991 Codex P2）。
 * 最暗的那档也托不住岛里的字（< 4.5:1，如「红 → 白 → 绿」整套都不深）时，退回岛自己的底色（LCD 窗的 --lcd-bg）。
 */
export function heatBackground(
  colors: Pick<HeatmapColors, 'light' | 'background' | 'plot'>,
  stops: readonly HeatStop[],
): string {
  if (!colors.light) return colors.plot.background
  const darkest = stops
    .map(([, color]) => color)
    .filter((color) => rgbOf(color) !== null)
    .sort((a, b) => oklabLightness(a) - oklabLightness(b))[0]
  return darkest !== undefined && contrastOf(colors.plot.text, darkest) >= 4.5 ? darkest : colors.plot.background
}

const rgbOf = (hex: string): number[] | null => {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim())
  return match ? match.slice(1).map((c) => parseInt(c, 16) / 255) : null
}
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
/** OKLab 的 L（Björn Ottosson，线性 sRGB → LMS → 立方根）。 */
function oklabLightness(hex: string): number {
  const [r, g, b] = rgbOf(hex)!.map(linear) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
}
/** WCAG 对比度；有一个不是 #rrggbb 就当作不够（算不出不能当通过）。 */
function contrastOf(a: string, b: string): number {
  const [x, y] = [rgbOf(a), rgbOf(b)]
  if (!x || !y) return 0
  const lum = (rgb: number[]) => 0.2126 * linear(rgb[0]!) + 0.7152 * linear(rgb[1]!) + 0.0722 * linear(rgb[2]!)
  const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** a 占 share、b 占其余，按 sRGB 通道混成 #rrggbb；有一个不是 #rrggbb 就原样给 a。 */
function mixHex(a: string, b: string, share: number): string {
  const parse = (hex: string) =>
    /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i
      .exec(hex.trim())
      ?.slice(1)
      .map((c) => parseInt(c, 16))
  const [x, y] = [parse(a), parse(b)]
  if (!x || !y) return a
  return `#${x
    .map((c, i) =>
      Math.round(c * share + y[i]! * (1 - share))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

/** 价格线的短名：最新成交价线、买一线、卖一线；画在价格轴标签旁。 */
export type LineNames = { last: string; bid: string; ask: string }
/** 成交量场的价格线短名：POC、价值区上沿、下沿。 */
export type FieldNames = { poc: string; valueHigh: string; valueLow: string }

/** 主线程算好的画法参数：档位已按品种解析，设置已解析成值，颜色与字体已从 CSS 变量读出。 */
export type HeatmapView = {
  trade?: import('./heatmap-orders').HeatTrade
  source: HeatmapSource
  /** 成交量场的参数；挂单模式不看。 */
  field: VolumeFieldParams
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
  /** 逐笔委托模式从哪一刻重建（品种的交易日起点，Worker 里没有品种）；不知道是 null，盘口报不可用（#2638）。 */
  tradingDay: TradingDayClock | null
  /** 逐笔委托盘口重建中、不可用时的说明（主线程翻译好交过来）。 */
  orderTexts: OrderBookTexts
  /** 显示图例：开着时画家才算图例要的读数并回报（status.legend）。 */
  legend: boolean
  /** 价格线标签上的短名（主线程翻译好交过来，Worker 里没有翻译）。 */
  names: LineNames
  /** 成交量场的价格线短名（同上，主线程翻译好）。 */
  fieldNames: FieldNames
  colors: HeatmapColors
  /** 坐标轴的字（等宽，照 ATAS Web）。 */
  font: string
}

/** 半径不到这么多像素的气泡不画：看不清是买是卖，只把画面撒满小点（Bookmap 的 Minimum accountable dot volume 同理）。图例也要写这个数，所以放在两边共用的这里。 */
export const MIN_BUBBLE_RADIUS = 3

/** 价格轴下面的时间轴高度（像素）。 */
export const TIME_AXIS_HEIGHT = 22

/** 成交量细条区最高多少像素、占画面高度的几成（画法与图例共用：图例要让开它）。 */
export const VOLUME_MAX = 48
export const VOLUME_SHARE = 0.12

/** 底部 CVD 条：最高多少像素、占画面高度的几成（叠在成交量条上面）。 */
export const CVD_MAX = 56
export const CVD_SHARE = 0.14

/** 读屏摘要：最近一次采样的盘口里，挂单量最大的那一档（按合并档位归并后）：价格、量、在买一之下（买单）还是卖一之上（卖单）。 */
export type HeatmapSummary = { price: number; amount: number; side: 'bid' | 'ask' }

/** 读屏摘要多久采一次（毫秒）：热力数据变得慢，最大挂单位置不必秒级。 */
export const HEATMAP_SUMMARY_MS = 2000

/**
 * 图例要的读数（画家从画法本身取，不另算一套）。
 * heat：热力色条两端，就是现在着色用的上下限（挂单量，可见格子的 Cut-off 百分位，按时间平滑）；还没有盘口数据是 null。
 * bubbles：画出来的气泡里最大的一个与中位的一个的量（跟随「大小按」：成交量或买卖差）、各自的半径（像素），
 * 以及半径刚好等于最小可画半径的量（比它小的不画）；可见区没有气泡是 null。
 */
export type HeatmapLegend = {
  heat: { lower: number; upper: number } | null
  bubbles: {
    large: { amount: number; radius: number }
    median: { amount: number; radius: number }
    minimum: number
  } | null
}

/** 图例读数最快多久回报一次（毫秒）：颜色上下限每 250ms 重算一次并平滑，图例是读数不是动画，半秒一次够了。 */
export const HEATMAP_LEGEND_MS = 500

/** 回报给主线程。 */
export type HeatmapStatus = {
  act?: import('../ledger-tables/click-orders').DomAction
  /** 盘口（成交量场：K 线）到了没有。 */
  ready: boolean
  /** 实时订阅连着没有。 */
  live: boolean
  /** 时间轴是不是跟着实时走。 */
  following: boolean
  /** 画面宽度对应多少毫秒、每档多少像素（主体把它们写在元素的 data 属性上，浏览器测试读得到）。 */
  span: number
  pxPerLevel: number
  /** 打开时补的 15 分钟盘口历史（成交量场：K 线历史；重取失败时是 error，画面留着之前的、实时照常）。 */
  history: 'loading' | 'ready' | 'none' | 'error'
  /** 实时没连上时数据源说的原因（逐笔委托模式：缺口重建中、历史没取到等，#2638）；连着是 null。 */
  notice: string | null
  /** GPU 画不了时的原因。 */
  gpuError: string | null
  /** 图例的读数（view.legend 关着时是 null；变化经限频，见 HEATMAP_LEGEND_MS）。 */
  legend: HeatmapLegend | null
  /** 最大挂单所在的价位（读屏摘要；没有盘口时是 null；每 HEATMAP_SUMMARY_MS 最多报一次，没变不报）。 */
  summary: HeatmapSummary | null
  /** 成交量场在用的合并档位（最小变动价位的倍数，自动时是按 K 线挑的）；挂单与还没数据时是 null。 */
  step: number | null
  /** 成交量场里没画全的 K 线有几根（手选的档太细：比一列宽、上游拒收、一段走太远超出瓦片）。 */
  clipped: number
}
