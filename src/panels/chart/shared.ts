// SPDX-License-Identifier: AGPL-3.0-only
import { currentInterval, intervalKey } from '../kit/chart-interval'
import { msg, t } from '@lingui/core/macro'
import {
  needsTrades,
  studyShortName,
  type ChartOptions,
  type DeepPartial,
  type FootprintColors,
  type FootprintContent,
  type FootprintMode,
  type FootprintOptions,
  type OrderFlowOptions,
  type TpoOptions,
  type TradeBarRule,
} from '@katanaview/chart'
import { chartZoneSettings } from '../../time/zone'
import { frameMs } from '@katanaview/market/frames'
import { pricePrecision, tickSizeOf, type PricedInstrument } from '@katanaview/market/rules'
import { frameTag } from './frame-tag'
import { HOTKEYS, type HotkeyId } from '../../hotkeys/hotkey-table'
import { hotkeyKeys } from '../../hotkeys/match'
import type { Layer, MenuEntry, PanelContext, Settings } from '../kit/types'
import { textOf, type Text } from '../../i18n/text'
import { chartLabel } from './chart-labels'
import { layerDef } from './indicators/studies'

// 图表的常量与菜单项：工具条（spec）和主体（ChartBody 的右键菜单、快捷键）共用。

/** 周期面板里时间柱的节：id（折叠状态按它存）、名字、哪些周期归这一节。 */
export const TIMEFRAME_GROUPS: readonly (readonly [string, Text, (id: string) => boolean])[] = [
  ['seconds', msg({ message: '秒', context: '周期节' }), (id) => id.startsWith('S')],
  ['minutes', msg({ message: '分钟', context: '周期节' }), (id) => id.startsWith('M') && !id.startsWith('MN')],
  ['hours', msg({ message: '小时', context: '周期节' }), (id) => id.startsWith('H')],
  ['days', msg({ message: '日以上', context: '周期节' }), (id) => /^(D|W|MN|Y)/.test(id)],
]
/**
 * 柱类型的显示名（设置下拉、周期面板、图例、周期按钮共用）。中文名照 TradingView 中文版「图表类型」帮助页
 * （https://cn.tradingview.com/support/solutions/43000703407/ ，2026-10-17 读）：范围图、砖形图、新价线图表、卡吉图、点数图。
 * Tick、Volume、Delta、Reversal 该页没有对应的中文名（待核对），留英文。只改显示名，id 与存档键不变。
 */
export const BAR_TYPES = [
  ['time', msg`时间`],
  ['tick', 'Tick'],
  ['volume', 'Volume'],
  ['range', msg`范围图`],
  ['renko', msg`砖形图`],
  ['delta', 'Delta'],
  ['reversal', 'Reversal'],
  ['linebreak', msg`新价线图表`],
  ['kagi', msg`卡吉图`],
  ['pnf', msg`点数图`],
] as const
/**
 * 非时间柱的默认大小（ATAS 的文档没写，Claude 定）：Tick 是笔数，Volume、Delta 是成交量（基础币），Range、Renko、Reversal 是最小价位数。
 * 按 SIM1、BTC 永续这类品种（最小价位 0.1、价格 6 万上下）调的，一天几百到几千根；别的品种在设置里改。
 * 价格型柱（#212）：Line break 是线数，默认 3（TradingView 常用的 Number of lines）；Kagi 是反转量、P&F 是格子大小，都是最小价位数，
 * 跟 Renko 一样取 1000（0.1 的最小价位上是 100 块）。
 */
export const BAR_SIZES: Record<string, number> = {
  tick: 500,
  volume: 1000,
  delta: 100,
  range: 1000,
  renko: 1000,
  reversal: 1000,
  linebreak: 3,
  kagi: 1000,
  pnf: 1000,
}
export const REVERSAL_VALUE = 500
/** P&F 的反转格数默认 3（经典的「3 格反转」；TradingView 的页面没写默认值，待核对）。 */
export const PNF_REVERSAL = 3
/**
 * Line break 每根时间柱几分钟：它没有格子大小，线有多大全看收盘价取自多细的数据（逐笔上一天超过两万根线），所以像 TradingView 那样取时间柱的
 * 收盘价。默认 5 分钟（TradingView 的 Line break 没有自己的默认周期，Claude 定）。
 */
export const LINE_BREAK_MINUTES = 5
export const MAX_LINE_BREAK_MINUTES = 1440
/** 非时间柱周期的第二个数怎么写：P&F 是格数，Line break 是分钟（写成 5m）。 */
export const valueText = (kind: unknown, value: unknown) => `/${String(value)}${kind === 'linebreak' ? 'm' : ''}`
/** 价格型柱（只看价格的 Line break、Kagi、P&F）：图型跟着柱类型走，不看「图表类型」那一项。 */
export const PRICE_BAR_SERIES = { linebreak: 'lineBreak', kagi: 'kagi', pnf: 'pointFigure' } as const
export const isPriceBar = (barType: unknown): barType is keyof typeof PRICE_BAR_SERIES =>
  typeof barType === 'string' && barType in PRICE_BAR_SERIES
/**
 * 这张图实际画的图型：选了价格型柱就画对应的那种（Line break 画方块、Kagi 画线、P&F 画 X / O），不然是设置里的「图表类型」。
 * 价格型柱在周期面板里选，跟 Renko、Range 一个入口（用户 2026-10-15 定）；图表类型菜单里选一个图型会把柱类型切回时间柱（见 chooseChartType）。
 */
export const effectiveChartType = (settings: Record<string, unknown>): unknown =>
  // Order Flow 一笔一根、不管柱类型（见 chartRule），所以它优先。
  isPriceBar(settings.barType) && settings.chartType !== 'orderFlow'
    ? PRICE_BAR_SERIES[settings.barType]
    : settings.chartType

const DAY = 86_400_000

/**
 * 要从逐笔建柱的是什么：足迹图型（价位明细），或图上有要逐笔的指标（集群统计：价位明细、最后一笔的时间）；都没有是 null。
 * 指标隐藏了也算：不然点一下眼睛就要重接数据、重建一遍柱。
 */
export function tradesFor(settings: Settings, layers: readonly Layer[]): string | null {
  if (settings.chartType === 'footprint') return t`足迹`
  if (settings.chartType === 'orderFlow') return 'Order Flow'
  const layer = layers.find((item) => {
    const def = layerDef(item)
    return def !== undefined && needsTrades(def, item.params)
  })
  return layer ? studyShortName(chartLabel, layerDef(layer)!) : null
}

/**
 * 这张图从逐笔建柱的规则：非时间柱照设置；要逐笔的（见 tradesFor）在时间柱上也从逐笔建，只到日线
 * （柱每个 UTC 日开头断开，3 日、周、月的柱跨天）。都不是时 null，接数据源的 K 线。
 */
export function chartRule(settings: Settings, layers: readonly Layer[]): TradeBarRule | null {
  // Order Flow 一笔一根（照 ATAS 的 Order Flow 周期），不管柱类型与周期。
  if (settings.chartType === 'orderFlow') return { type: 'trades', merge: settings.orderFlowTrades !== 'separated' }
  const rule = barRule(settings)
  if (rule || !tradesFor(settings, layers)) return rule
  const ms = frameMs(String(settings.timeframe))
  return ms && ms <= DAY ? { type: 'time', ms } : null
}

/**
 * 足迹的内容、显示方式、配色（选项与顺序照 ATAS 的 Footprint 设置；第二足迹用同一份）。名字：普通词用中文，
 * Delta、Bid、Ask 这类订单流术语保留（跟图例、指标里的叫法一致）；Profile 译成「分布」，跟 TradingView 中文版的「成交量分布」同一个词
 * （cn.tradingview.com/support/solutions/43000703407/，2026-10-17 读）。
 */
export const FOOTPRINT_CONTENT = [
  ['volume', msg`成交量`],
  ['trades', msg`成交笔数`],
  ['volumeTrades', msg`成交量与笔数`],
  ['volumeDelta', msg`成交量与 Delta`],
  ['delta', 'Delta'],
  ['centeredDelta', msg`居中 Delta`],
  ['bidAsk', 'Bid × Ask'],
  ['centeredBidAsk', msg`居中 Bid × Ask`],
  ['bidAskSlash', 'Bid/Ask'],
  ['none', msg`无`],
] as const satisfies readonly (readonly [FootprintContent, Text])[]
export const FOOTPRINT_MODE = [
  ['fullRow', msg`整行`],
  ['bidAskProfile', msg`Bid/Ask 分布`],
  ['volumeProfile', msg`成交量分布`],
  ['tradesProfile', msg`笔数分布`],
  ['deltaProfile', msg`Delta 分布`],
  ['bidAskLadder', msg`Bid/Ask 阶梯`],
  ['posNegDelta', msg`正负 Delta 分布`],
] as const satisfies readonly (readonly [FootprintMode, Text])[]
export const FOOTPRINT_COLORS = [
  ['delta', 'Delta'],
  ['solid', msg`纯色`],
  ['volumeProportion', msg`成交量占比`],
  ['tradesProportion', msg`笔数占比`],
  ['bidAskProportion', msg`Bid/Ask 量占比`],
  ['heatVolume', msg`成交量热力`],
  ['heatTrades', msg`笔数热力`],
  ['heatDelta', msg`Delta 热力`],
  ['none', msg`无`],
] as const satisfies readonly (readonly [FootprintColors, Text])[]
const oneOf = <T extends string>(options: readonly (readonly [T, unknown])[], value: unknown, fallback: T): T =>
  options.find(([id]) => id === value)?.[0] ?? fallback

/** 价位合并的选项：几个最小价位并成一档。 */
export const PRICE_MERGE = [
  ['1', msg`不合并`],
  ['2', msg`2 个`],
  ['5', msg`5 个`],
  ['10', msg`10 个`],
  ['25', msg`25 个`],
  ['50', msg`50 个`],
  ['100', msg`100 个`],
] as const

/** 图上要用的品种信息：价格精度与最小价位都按交易规则取（市场包 rules.ts 的 pricePrecision、tickSizeOf）。 */
export type PriceGrid = PricedInstrument

/**
 * 这张图的价格步长：品种的最小价位乘价位合并（照 ATAS 在加密币上放大最小价位）。逐笔建柱按它汇总价位明细、
 * 足迹按它分行、订单流指标按它找相邻的价位、Range / Renko / Reversal 按它数跳；品种信息还不知道时 null。
 */
export function priceStep(settings: Record<string, unknown>, grid: PriceGrid | null): number | null {
  if (grid === null) return null
  const merge = Math.max(1, Math.round(Number(settings.priceMerge) || 1))
  return Number((tickSizeOf(grid) * merge).toFixed(pricePrecision(grid)))
}

/** 价格轴与图上价格的小数位：设置里「精度」选了自动就按品种（pricePrecision），选了几位就几位；品种还不知道时 null（引擎按柱推）。 */
export function axisPrecision(settings: Record<string, unknown>, grid: PriceGrid | null): number | null {
  if (settings.precision !== 'auto' && settings.precision !== undefined) return Number(settings.precision)
  return grid ? pricePrecision(grid) : null
}

export const TPO_PERIODS = [
  ['day', msg({ message: '日', context: 'TPO 周期' })],
  ['week', msg({ message: '周', context: 'TPO 周期' })],
  ['month', msg({ message: '月', context: 'TPO 周期' })],
] as const satisfies readonly (readonly [TpoOptions['period'], Text])[]
export const TPO_DISPLAY = [
  ['letters', msg`字母`],
  ['blocks', msg`色块`],
] as const satisfies readonly (readonly [TpoOptions['display'], Text])[]

/** TPO 的设置换成引擎选项（默认照 TradingView：1 天一个轮廓、价值区 70%、初始平衡 2 块、写字母、合并；块长就是周期）。 */
export function tpoOptions(settings: Record<string, unknown>): DeepPartial<TpoOptions> {
  const int = (value: unknown, fallback: number, min: number, max: number) =>
    Math.min(max, Math.max(min, Math.round(Number(value ?? fallback)) || 0))
  return {
    period: oneOf(TPO_PERIODS, settings.tpoPeriod, 'day'),
    sessionStart: int(settings.tpoSessionStart, 0, 0, 23),
    rows: settings.tpoAutoRows === false ? int(settings.tpoRows, 1, 1, 100_000) : null,
    valueArea: int(settings.tpoValueArea, 70, 1, 100) / 100,
    initialBalance: int(settings.tpoInitialBalance, 2, 0, 50),
    display: oneOf(TPO_DISPLAY, settings.tpoDisplay, 'letters'),
    split: settings.tpoSplit === true,
  }
}

export const ORDER_FLOW_TRADES = [
  ['cumulative', msg`合并（同一毫秒同方向）`],
  ['separated', msg`分开（一笔一个）`],
] as const
export const ORDER_FLOW_SHAPES = [
  ['circles', msg`圆`],
  ['rectangles', msg`方块`],
] as const satisfies readonly (readonly [OrderFlowOptions['shape'], Text])[]
/** Order Flow 加载最近几分钟的逐笔（之后实时接着来）。 */
export const ORDER_FLOW_MINUTES = [
  ['5', msg`5 分钟`],
  ['15', msg`15 分钟`],
  ['30', msg`30 分钟`],
  ['60', msg`1 小时`],
] as const

/** Order Flow 的设置换成引擎选项（默认照 ATAS 的 Order Flow Indicator：圆、大小 10、小单画点、连线；大单门槛 0 是自动）。 */
export function orderFlowOptions(settings: Record<string, unknown>): DeepPartial<OrderFlowOptions> {
  return {
    shape: oneOf(ORDER_FLOW_SHAPES, settings.orderFlowShape, 'circles'),
    minVolume: Math.max(0, Number(settings.orderFlowMinVolume) || 0),
    size: Math.min(200, Math.max(1, Math.round(Number(settings.orderFlowSize ?? 10)) || 1)),
    small: settings.orderFlowSmall !== false,
    line: settings.orderFlowLine !== false,
  }
}

/** Order Flow 加载最近多久（毫秒）；别的图型是 null（从今天 0 点起）。 */
export function orderFlowWindow(settings: Settings): number | null {
  return settings.chartType === 'orderFlow'
    ? Number(oneOf(ORDER_FLOW_MINUTES, settings.orderFlowMinutes, '15')) * 60_000
    : null
}

/** 足迹的设置换成引擎选项。一行的价格是品种的最小价位乘价位合并（priceStep）。 */
export function footprintOptions(
  settings: Record<string, unknown>,
  grid: PriceGrid | null,
): DeepPartial<FootprintOptions> {
  return {
    content: oneOf(FOOTPRINT_CONTENT, settings.footprintContent, 'bidAsk'),
    mode: oneOf(FOOTPRINT_MODE, settings.footprintMode, 'fullRow'),
    colors: oneOf(FOOTPRINT_COLORS, settings.footprintColors, 'delta'),
    additional:
      settings.additionalFootprint === true
        ? {
            content: oneOf(FOOTPRINT_CONTENT, settings.additionalContent, 'none'),
            mode: oneOf(FOOTPRINT_MODE, settings.additionalMode, 'volumeProfile'),
            colors: oneOf(FOOTPRINT_COLORS, settings.additionalColors, 'solid'),
          }
        : null,
    rows: settings.footprintAutoScale === false ? Math.max(1, Math.round(Number(settings.footprintScale) || 1)) : null,
    tickSize: priceStep(settings, grid),
    imbalance:
      settings.imbalance === false
        ? null
        : {
            ratio: Number(settings.imbalanceRate ?? 150) / 100,
            minVolume: Number(settings.imbalanceVolumeFilter ?? 0),
            minDiff: Number(settings.imbalanceMinDiff ?? 0),
            ignoreZero: settings.imbalanceIgnoreZero !== false,
            bold: settings.imbalanceBold === true,
          },
    poc: settings.pocHighlight !== false,
    valueArea: settings.footprintValueArea === false ? null : 0.7,
    borders: settings.footprintBorders === true,
  }
}

/** 这张图的格子按价格百分比定时的百分比；不是 Renko、Kagi、P&F 或没填是 0。 */
export const boxPercentOf = (settings: Settings): number =>
  settings.barType === 'renko' || settings.barType === 'kagi' || settings.barType === 'pnf'
    ? Math.max(0, Number(settings.boxPercent) || 0)
    : 0

/** 周期列表、工具条上该勾哪一项：格子按百分比定时固定大小没在用，哪一项都不勾（null）。 */
export const checkedIntervalKey = (settings: Settings): string | null =>
  boxPercentOf(settings) > 0 ? null : intervalKey(currentInterval(settings))

/** 设置里的柱类型与大小换成建柱的规则；时间柱是 null。 */
export function barRule(settings: Settings): TradeBarRule | null {
  const size = Math.max(1, Number(settings.barSize) || 1)
  const ticks = Math.round(size)
  const percent = boxPercentOf(settings)
  const box = percent > 0 ? { percent } : {}
  switch (settings.barType) {
    case 'tick':
      return { type: 'tick', trades: ticks }
    case 'volume':
      return { type: 'volume', volume: size }
    case 'delta':
      return { type: 'delta', delta: size }
    case 'range':
      return { type: 'range', ticks }
    case 'renko':
      return { type: 'renko', ticks, ...box }
    case 'reversal':
      return { type: 'reversal', probe: ticks, value: Math.max(1, Math.round(Number(settings.reversalValue) || 1)) }
    case 'linebreak': {
      const minutes = Math.min(
        MAX_LINE_BREAK_MINUTES,
        Math.max(1, Math.round(Number(settings.lineBreakMinutes) || LINE_BREAK_MINUTES)),
      )
      return { type: 'lineBreak', lines: ticks, ms: minutes * 60_000 }
    }
    case 'kagi':
      return { type: 'kagi', ticks, ...box }
    case 'pnf':
      return {
        type: 'pointFigure',
        ...box,
        ticks,
        reversal: Math.max(1, Math.round(Number(settings.pnfReversal) || PNF_REVERSAL)),
      }
    default:
      return null
  }
}

// 图型的顺序与分组照 TradingView 的图型下拉（2026-10-10 在 tradingview.com 的图上读，记在 #221 的评论）：
// 美国线 · 蜡烛 · 空心蜡烛 · 成交量柱 ｜ 线 · 带标记的线 · 阶梯线 ｜ 面积 · HLC 面积 · 基线 ｜ 柱状 · 高低 ｜ 足迹 · TPO ｜ Heikin Ashi。
// TradingView 没有的 Order Flow（ATAS）放进最贴近的订单流一组，隐藏（ATAS 的 Hidden）单列一组放最后。
// 收藏的图型在工具条上也照这个顺序排（多选字段存的就是选项的顺序）。
/**
 * 图型的中文名（#352）：照 TradingView 中文版。Footprint 是「成交量轨迹」（TradingView 中文博客《新图表类型 — 成交量轨迹》，
 * 英文名 Volume footprint）、TPO 是「时间价格机会（TPO）」（《时间价格机会（TPO） — 现在是一种图表类型》），都读自
 * tradingview.com/blog/cn/，2026-10-17。Order Flow 没查到 TradingView 里的同名图型，按主会话定的规则保留英文专有名词。
 * 图型菜单与设置栏的页签用同一份写法。
 */
export const FOOTPRINT_NAME = msg`足迹图`
export const TPO_NAME = msg`时间价格机会（TPO）`
export const CHART_TYPES = [
  ['bars', msg`美国线`],
  ['candles', msg`蜡烛`],
  ['hollow', msg`空心蜡烛`],
  ['volumeBars', msg`成交量柱`],
  ['line', msg`线`],
  ['lineMarkers', msg`带标记的线`],
  ['step', msg`阶梯线`],
  ['area', msg`面积`],
  ['hlcArea', msg`HLC 面积`],
  ['baseline', msg`基线`],
  ['columns', msg`柱状`],
  ['highLow', msg`高低`],
  ['footprint', FOOTPRINT_NAME],
  ['tpo', TPO_NAME],
  ['orderFlow', 'Order Flow'],
  ['heikinAshi', 'Heikin Ashi'],
  ['hidden', msg`隐藏`],
] as const
/** 图型下拉里组间画分隔线的分组（顺序同 CHART_TYPES）。 */
export const CHART_TYPE_GROUPS: readonly (readonly string[])[] = [
  ['bars', 'candles', 'hollow', 'volumeBars'],
  ['line', 'lineMarkers', 'step'],
  ['area', 'hlcArea', 'baseline'],
  ['columns', 'highLow'],
  ['footprint', 'tpo', 'orderFlow'],
  ['heikinAshi'],
  ['hidden'],
]
/** 图型的快捷键在快捷键表里的动作 ID 前缀（`chart.type.<图型 id>`）。 */
export const CHART_TYPE_PREFIX = 'chart.type.'
/**
 * 图型的快捷键，照 ATAS X 图表右键菜单的 Mode 子菜单（2026-10-10 在 ATAS X 里读，记在 #221）：Shift + 字母，图表获得焦点时生效。
 * 键本身在快捷键表（src/hotkeys）里；这里按图型 id 对到动作 ID，菜单上标的键按它现读，按键处理走 chart-keys.ts。ATAS 的 Clusters 是我们的 Footprint，Transparent candles 对到空心蜡烛（对齐表 ATAS 3）。
 */
export const CHART_TYPE_HOTKEYS: Readonly<Record<string, HotkeyId>> = Object.fromEntries(
  HOTKEYS.filter((def) => def.id.startsWith(CHART_TYPE_PREFIX)).map((def) => [
    def.id.slice(CHART_TYPE_PREFIX.length),
    def.id,
  ]),
)
/**
 * 图型下拉里 Footprint ▸ 的几项（照 ATAS 图型下拉的 Footprint ▸，2026-10-10 在 ATAS X 里读，记在 #221）：选了切到 Footprint，
 * 再改内容（content）或显示方式（mode）；前四项有快捷键（Alt + 字母，跟浏览器冲突的 Ctrl 组合 ATAS 没用到）。
 * ATAS 的 BidAsk 是我们的 Bid × Ask，Delta Profile 是显示方式不是内容。
 */
export const FOOTPRINT_PRESETS: readonly {
  label: Text
  /** 快捷键表里的动作 ID；菜单上标的键按它现读（用户可以改，#239）。 */
  hotkey?: HotkeyId
  content?: FootprintContent
  mode?: FootprintMode
}[] = [
  { label: msg`成交量`, hotkey: 'chart.footprint.volume', content: 'volume' },
  {
    label: msg`成交笔数`,
    hotkey: 'chart.footprint.trades',
    content: 'trades',
  },
  {
    label: 'Bid × Ask',
    hotkey: 'chart.footprint.bidAsk',
    content: 'bidAsk',
  },
  {
    label: msg`Delta 分布`,
    hotkey: 'chart.footprint.deltaProfile',
    mode: 'deltaProfile',
  },
  { label: msg`成交量与 Delta`, content: 'volumeDelta' },
]

export const SCALES = [
  ['normal', msg`常规`],
  ['log', msg`对数`],
  ['percent', msg`百分比`],
  ['indexed', msg`以 100 为基准`],
] as const
/**
 * 时区清单（设置 › 时间轴的「时区」下拉与时间轴右键菜单的「时区」子菜单共用一份）：跟随全局（默认）、交易所、UTC、本地。
 * 全局的显示时区（含任意 IANA 时区）在菜单 › 设置 › 时区（决策记录 0023）；图上单独要某个具体城市的钟，先在那里选。
 * 放在 shared 不放 spec：菜单在 spec 的依赖链下面，从 spec 引入会成环。
 */
export const timeZoneOptions = () => chartZoneSettings()
export const CURSORS = [
  ['crosshair', msg({ message: '十字线', context: '光标' })],
  ['dot', msg`圆点`],
  ['arrow', msg`箭头`],
  ['eraser', msg`橡皮擦`],
] as const

/** 弱磁吸的范围（屏幕像素，设置 › 绘图的「磁吸范围」）：不是 10–100 之间的数就回到默认 50。 */
export function magnetRadius(settings: Record<string, unknown>): number {
  const value = settings.magnetRadius
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(10, value)) : 50
}
/**
 * 光标与磁吸设置 → 引擎的十字线选项（照 TradingView 的 Cursors 与 Magnets）：十字线画线；圆点、箭头、橡皮擦都不画线，指针各是点、系统箭头和橡皮擦。
 * 磁吸（绘图栏 / 设置 › 绘图的 magnet）关 / 弱 / 强同时管十字线吸附（引擎只在画着十字线时吸）。「磁吸范围」不管十字线（它的弱吸附固定 10px），只管画图的落点。
 */
export function crosshairOptions(settings: Record<string, unknown>): Pick<ChartOptions['crosshair'], 'mode' | 'snap'> {
  return {
    mode:
      settings.cursor === 'dot'
        ? 'dot'
        : settings.cursor === 'arrow'
          ? 'hidden'
          : settings.cursor === 'eraser'
            ? 'eraser'
            : 'normal',
    snap: settings.magnet === 'weak' || settings.magnet === 'strong' ? settings.magnet : 'off',
  }
}
export const AXIS_LABEL = [
  ['off', msg`关`],
  ['label', msg`标签`],
  ['line', msg`线`],
  ['both', msg`两者`],
] as const
export const COLOR_HINT = msg({ message: '留空用主题色（涨跌约定跟市场走）', context: 'tooltip' })
export const BID_ASK_COLOR_HINT = msg({
  message: '留空用主题的买方 / 卖方色（订单流里的 Bid / Ask，不跟涨跌约定走）',
  context: 'tooltip',
})

export const labelOf = (options: readonly (readonly [string, Text])[], value: unknown) => {
  const found = options.find(([id]) => id === value)
  return found ? textOf(found[1]) : String(value)
}
export const set = (ctx: PanelContext, key: string, value: string | number | boolean | string[]) =>
  ctx.dispatch({ type: 'set', key, value })
export const toggle = (ctx: PanelContext, key: string) => set(ctx, key, ctx.settings[key] !== true)
export const choice = (ctx: PanelContext, key: string, options: readonly (readonly [string, Text])[]): MenuEntry[] =>
  options.map(([id, label]) => ({
    type: 'item',
    label: textOf(label),
    checked: ctx.settings[key] === id,
    onSelect: () => set(ctx, key, id),
  }))

/**
 * 浮动数据窗的开关（设置 valuesTooltip，默认开）：照 TradingView 放在光标菜单里。出处：其帮助中心「How to enable/disable floating data tooltip?」
 * （support/solutions/43000759580，2026-10-24 读）写在左侧工具栏的光标类型菜单里开关；菜单项的英文原名那页正文没写（只在截图里），「待核对」。
 * 我们的光标菜单是工具条「鼠标」和绘图栏「光标」，两处用这一项（右键里的「鼠标 ▸」#1832 移走了）。
 */
export const valuesTooltipEntry = (ctx: PanelContext): MenuEntry => ({
  type: 'item',
  label: t`长按显示数值浮窗`,
  checked: ctx.settings.valuesTooltip !== false,
  onSelect: () => set(ctx, 'valuesTooltip', ctx.settings.valuesTooltip === false),
})

/** 光标菜单：四种指针（十字线、圆点、箭头、橡皮擦），一条分隔线，再是浮动数据窗的开关。 */
export const cursorEntries = (ctx: PanelContext): MenuEntry[] => [
  ...choice(ctx, 'cursor', CURSORS),
  { type: 'separator' },
  valuesTooltipEntry(ctx),
]

/**
 * 换图型。换成 TPO 时周期换成 30 分钟（TradingView TPO 的默认块长；一根柱一个字母），之后可以再改。
 */
export function chooseChartType(ctx: PanelContext, id: string) {
  // 价格型柱自己带图型，选图型就是不要它了：回到时间柱（时间框架还是原来的）。
  if (isPriceBar(ctx.settings.barType)) set(ctx, 'barType', 'time')
  set(ctx, 'chartType', id)
  if (id === 'tpo' && ctx.settings.chartType !== 'tpo' && (ctx.settings.barType ?? 'time') === 'time')
    set(ctx, 'timeframe', 'M30')
}

/** 切到 Footprint，再按 FOOTPRINT_PRESETS 的一项改内容或显示方式（Alt+V / T / B / D 与图型下拉的 Footprint ▸ 共用）。 */
export function chooseFootprint(ctx: PanelContext, preset: (typeof FOOTPRINT_PRESETS)[number]) {
  chooseChartType(ctx, 'footprint')
  if (preset.content) set(ctx, 'footprintContent', preset.content)
  if (preset.mode) set(ctx, 'footprintMode', preset.mode)
}

/** 周期按钮上的字：时间柱写周期，非时间柱写种类加大小（Range 柱绝不标成 1m，KATANAview 定的）。 */
export const timeframeLabel = (ctx: PanelContext) => {
  const { barType, barSize, reversalValue, pnfReversal, lineBreakMinutes, timeframe, chartType } = ctx.settings
  // Order Flow 一笔一根，不管周期（照 ATAS，它是一种周期）。
  if (chartType === 'orderFlow') return 'Order Flow'
  if (barType === 'time') return frameTag(String(timeframe))
  const value =
    barType === 'reversal'
      ? reversalValue
      : barType === 'pnf'
        ? pnfReversal
        : barType === 'linebreak'
          ? lineBreakMinutes
          : null
  const percent = boxPercentOf(ctx.settings)
  return `${labelOf(BAR_TYPES, barType)} ${percent > 0 ? `${percent}%` : barSize}${value === null ? '' : valueText(barType, value)}`
}
export const chooseTimeframe = (ctx: PanelContext, id: string) => {
  set(ctx, 'barType', 'time')
  set(ctx, 'timeframe', id)
}

export const hideEntries = (ctx: PanelContext): MenuEntry[] => {
  const drawings = ctx.settings.hideDrawings === true
  const indicators = ctx.settings.hideIndicators === true
  return [
    { type: 'item', label: t`隐藏绘图`, checked: drawings, onSelect: () => set(ctx, 'hideDrawings', !drawings) },
    { type: 'item', label: t`隐藏指标`, checked: indicators, onSelect: () => set(ctx, 'hideIndicators', !indicators) },
    {
      type: 'item',
      label: t`全部隐藏`,
      keys: hotkeyKeys('chart.hideAll'),
      checked: drawings && indicators,
      onSelect: () => {
        set(ctx, 'hideDrawings', !(drawings && indicators))
        set(ctx, 'hideIndicators', !(drawings && indicators))
      },
    },
  ]
}
