import {
  studyDef,
  type DeepPartial,
  type FootprintColors,
  type FootprintContent,
  type FootprintMode,
  type FootprintOptions,
  type OrderFlowOptions,
  type TpoOptions,
  type TradeBarRule,
} from '@katanaview/chart'
import type { Instrument } from '@katanaview/market'
import type { Layer, MenuEntry, PanelContext, Settings } from '../kit/types'

// 图表的常量与菜单项：工具条（spec）和主体（ChartBody 的右键菜单、快捷键）共用。

export const TIMEFRAMES = [
  ['S1', '1 秒'],
  ['M1', '1 分钟'],
  ['M2', '2 分钟'],
  ['M3', '3 分钟'],
  ['M5', '5 分钟'],
  ['M10', '10 分钟'],
  ['M15', '15 分钟'],
  ['M30', '30 分钟'],
  ['M45', '45 分钟'],
  ['H1', '1 小时'],
  ['H2', '2 小时'],
  ['H4', '4 小时'],
  ['H6', '6 小时'],
  ['H8', '8 小时'],
  ['H12', '12 小时'],
  ['D', '1 日'],
  ['D3', '3 日'],
  ['W', '1 周'],
  ['MN', '1 月'],
  ['MN3', '3 月'],
  ['Y', '1 年'],
] as const
export const TIMEFRAME_GROUPS: readonly (readonly [string, (id: string) => boolean])[] = [
  ['秒', (id) => id.startsWith('S')],
  ['分钟', (id) => id.startsWith('M') && !id.startsWith('MN')],
  ['小时', (id) => id.startsWith('H')],
  ['日以上', (id) => /^(D|W|MN|Y)/.test(id)],
]
export const BAR_TYPES = [
  ['time', '时间'],
  ['tick', 'Tick'],
  ['volume', 'Volume'],
  ['range', 'Range'],
  ['renko', 'Renko'],
  ['delta', 'Delta'],
  ['reversal', 'Reversal'],
] as const
/**
 * 非时间柱的默认大小（ATAS 的文档没写，Claude 定）：Tick 是笔数，Volume、Delta 是成交量（基础币），Range、Renko、Reversal 是最小价位数。
 * 按 SIM1、BTC 永续这类品种（最小价位 0.1、价格 6 万上下）调的，一天几百到几千根；别的品种在设置里改。
 */
export const BAR_SIZES: Record<string, number> = {
  tick: 500,
  volume: 1000,
  delta: 100,
  range: 1000,
  renko: 1000,
  reversal: 1000,
}
export const REVERSAL_VALUE = 500

const MINUTE = 60_000
const DAY = 1440 * MINUTE
/** 时间框架的毫秒数（倒计时、从逐笔建时间柱用）。月、年不是定长，没有。 */
export const TIMEFRAME_MS: Record<string, number> = {
  S1: 1000,
  M1: MINUTE,
  M2: 2 * MINUTE,
  M3: 3 * MINUTE,
  M5: 5 * MINUTE,
  M10: 10 * MINUTE,
  M15: 15 * MINUTE,
  M30: 30 * MINUTE,
  M45: 45 * MINUTE,
  H1: 60 * MINUTE,
  H2: 120 * MINUTE,
  H4: 240 * MINUTE,
  H6: 360 * MINUTE,
  H8: 480 * MINUTE,
  H12: 720 * MINUTE,
  D: DAY,
  D3: 3 * DAY,
  W: 7 * DAY,
}

/**
 * 要从逐笔建柱的是什么：足迹图型（价位明细），或图上有要逐笔的指标（集群统计：价位明细、最后一笔的时间）；都没有是 null。
 * 指标隐藏了也算：不然点一下眼睛就要重接数据、重建一遍柱。
 */
export function tradesFor(settings: Settings, layers: readonly Layer[]): string | null {
  if (settings.chartType === 'footprint') return '足迹'
  if (settings.chartType === 'orderFlow') return 'Order Flow'
  const layer = layers.find((item) => studyDef(item.ref)?.needs === 'trades')
  return layer ? studyDef(layer.ref)!.short : null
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
  const ms = TIMEFRAME_MS[String(settings.timeframe)]
  return ms && ms <= DAY ? { type: 'time', ms } : null
}

/** 足迹的内容、显示方式、配色（照 ATAS 的 Footprint 设置，名字照它的英文；第二足迹用同一份）。 */
export const FOOTPRINT_CONTENT = [
  ['volume', 'Volume'],
  ['trades', 'Trades'],
  ['volumeTrades', 'Volume and Trades'],
  ['volumeDelta', 'Volume and Delta'],
  ['delta', 'Delta'],
  ['centeredDelta', 'Centered Delta'],
  ['bidAsk', 'Bid × Ask'],
  ['centeredBidAsk', 'Centered Bid × Ask'],
  ['bidAskSlash', 'Bid/Ask'],
  ['none', 'None'],
] as const satisfies readonly (readonly [FootprintContent, string])[]
export const FOOTPRINT_MODE = [
  ['fullRow', 'Full Row'],
  ['bidAskProfile', 'Bid/Ask Profile'],
  ['volumeProfile', 'Volume Profile'],
  ['tradesProfile', 'Trades Profile'],
  ['deltaProfile', 'Delta Profile'],
  ['bidAskLadder', 'Bid/Ask Ladder'],
  ['posNegDelta', 'Positive/Negative Delta Profile'],
] as const satisfies readonly (readonly [FootprintMode, string])[]
export const FOOTPRINT_COLORS = [
  ['delta', 'Delta'],
  ['solid', 'Solid'],
  ['volumeProportion', 'Volume Proportion'],
  ['tradesProportion', 'Trades Proportion'],
  ['bidAskProportion', 'Bid/Ask Volume Proportion'],
  ['heatVolume', 'Heatmap by Volume'],
  ['heatTrades', 'Heatmap by Trades'],
  ['heatDelta', 'Heatmap by Delta'],
  ['none', 'None'],
] as const satisfies readonly (readonly [FootprintColors, string])[]
const oneOf = <T extends string>(options: readonly (readonly [T, string])[], value: unknown, fallback: T): T =>
  options.find(([id]) => id === value)?.[0] ?? fallback

/** 价位合并的选项：几个最小价位并成一档。 */
export const PRICE_MERGE = [
  ['1', '不合并'],
  ['2', '2 个'],
  ['5', '5 个'],
  ['10', '10 个'],
  ['25', '25 个'],
  ['50', '50 个'],
  ['100', '100 个'],
] as const

/** 图上要用的品种信息：价格精度（显示几位）与最小价位（品种目录的 tickSize）。 */
export type PriceGrid = Pick<Instrument, 'precision' | 'tickSize'>

/**
 * 这张图的价格步长：品种的最小价位乘价位合并（照 ATAS 在加密币上放大最小价位）。逐笔建柱按它汇总价位明细、
 * 足迹按它分行、订单流指标按它找相邻的价位、Range / Renko / Reversal 按它数跳；品种信息还不知道时 null。
 */
export function priceStep(settings: Record<string, unknown>, grid: PriceGrid | null): number | null {
  if (grid === null) return null
  const merge = Math.max(1, Math.round(Number(settings.priceMerge) || 1))
  return Number((grid.tickSize * merge).toFixed(grid.precision))
}

export const TPO_PERIODS = [
  ['day', '日'],
  ['week', '周'],
  ['month', '月'],
] as const satisfies readonly (readonly [TpoOptions['period'], string])[]
export const TPO_DISPLAY = [
  ['letters', '字母'],
  ['blocks', '色块'],
] as const satisfies readonly (readonly [TpoOptions['display'], string])[]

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
  ['cumulative', '合并（同一毫秒同方向）'],
  ['separated', '分开（一笔一个）'],
] as const
export const ORDER_FLOW_SHAPES = [
  ['circles', '圆'],
  ['rectangles', '方块'],
] as const satisfies readonly (readonly [OrderFlowOptions['shape'], string])[]
/** Order Flow 加载最近几分钟的逐笔（之后实时接着来）。 */
export const ORDER_FLOW_MINUTES = [
  ['5', '5 分钟'],
  ['15', '15 分钟'],
  ['30', '30 分钟'],
  ['60', '1 小时'],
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

/** 设置里的柱类型与大小换成建柱的规则；时间柱是 null。 */
export function barRule(settings: Settings): TradeBarRule | null {
  const size = Math.max(1, Number(settings.barSize) || 1)
  const ticks = Math.round(size)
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
      return { type: 'renko', ticks }
    case 'reversal':
      return { type: 'reversal', probe: ticks, value: Math.max(1, Math.round(Number(settings.reversalValue) || 1)) }
    default:
      return null
  }
}

/** 选一种非时间柱：换了种类就用它的默认大小，同一种保持现在的大小。 */
export function chooseBarType(ctx: PanelContext, id: string) {
  if (ctx.settings.barType === id) return
  set(ctx, 'barType', id)
  set(ctx, 'barSize', BAR_SIZES[id])
  if (id === 'reversal') set(ctx, 'reversalValue', REVERSAL_VALUE)
}

// 图型的顺序与分组照 TradingView 的图型下拉（2026-10-10 在 tradingview.com 的图上读，记在 #221 的评论）：
// 美国线 · 蜡烛 · 空心蜡烛 · 成交量柱 ｜ 线 · 带标记的线 · 阶梯线 ｜ 面积 · HLC 面积 · 基线 ｜ 柱状 · 高低 ｜ 足迹 · TPO ｜ Heikin Ashi。
// TradingView 没有的 Order Flow（ATAS）放进最贴近的订单流一组，隐藏（ATAS 的 Hidden）单列一组放最后。
// 收藏的图型在工具条上也照这个顺序排（多选字段存的就是选项的顺序）。
export const CHART_TYPES = [
  ['bars', '美国线'],
  ['candles', '蜡烛'],
  ['hollow', '空心蜡烛'],
  ['volumeBars', '成交量柱'],
  ['line', '线'],
  ['lineMarkers', '带标记的线'],
  ['step', '阶梯线'],
  ['area', '面积'],
  ['hlcArea', 'HLC 面积'],
  ['baseline', '基线'],
  ['columns', '柱状'],
  ['highLow', '高低'],
  ['footprint', 'Footprint'],
  ['tpo', 'TPO'],
  ['orderFlow', 'Order Flow'],
  ['heikinAshi', 'Heikin Ashi'],
  ['hidden', '隐藏'],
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
/**
 * 图型的快捷键，照 ATAS X 图表右键菜单的 Mode 子菜单（2026-10-10 在 ATAS X 里读，记在 #221）：Shift + 字母，图表获得焦点时生效。
 * 菜单上标的键与按键处理（chart-keys.ts）都读这一张表。ATAS 的 Clusters 是我们的 Footprint，Transparent candles 对到空心蜡烛（对齐表 ATAS 3）。
 */
export const CHART_TYPE_KEYS: Readonly<Record<string, string>> = {
  candles: 'Shift+C',
  footprint: 'Shift+K',
  hollow: 'Shift+T',
  line: 'Shift+L',
  bars: 'Shift+B',
  hidden: 'Shift+H',
  area: 'Shift+M',
}
/**
 * 图型下拉里 Footprint ▸ 的几项（照 ATAS 图型下拉的 Footprint ▸，2026-10-10 在 ATAS X 里读，记在 #221）：选了切到 Footprint，
 * 再改内容（content）或显示方式（mode）；前四项有快捷键（Alt + 字母，跟浏览器冲突的 Ctrl 组合 ATAS 没用到）。
 * ATAS 的 BidAsk 是我们的 Bid × Ask，Delta Profile 是显示方式不是内容。
 */
export const FOOTPRINT_PRESETS: readonly {
  label: string
  keys?: string
  content?: FootprintContent
  mode?: FootprintMode
}[] = [
  { label: 'Volume', keys: 'Alt+V', content: 'volume' },
  { label: 'Trades', keys: 'Alt+T', content: 'trades' },
  { label: 'Bid × Ask', keys: 'Alt+B', content: 'bidAsk' },
  { label: 'Delta Profile', keys: 'Alt+D', mode: 'deltaProfile' },
  { label: 'Volume and Delta', content: 'volumeDelta' },
]

export const SESSIONS = [
  ['24/7', '24/7'],
  ['rth', '常规时段'],
  ['eth', '延长时段'],
] as const
export const SCALES = [
  ['normal', '常规'],
  ['log', '对数'],
  ['percent', '百分比'],
] as const
export const CURSORS = [
  ['crosshair', '十字线'],
  ['dot', '圆点'],
  ['arrow', '箭头'],
] as const
export const AXIS_LABEL = [
  ['off', '关'],
  ['label', '标签'],
  ['line', '线'],
  ['both', '两者'],
] as const
export const COLOR_HINT = '留空用主题色（涨跌约定跟市场走）'
export const BID_ASK_COLOR_HINT = '留空用主题的买方 / 卖方色（订单流里的 Bid / Ask，不跟涨跌约定走）'

export const labelOf = (options: readonly (readonly [string, string])[], value: unknown) =>
  options.find(([id]) => id === value)?.[1] ?? String(value)
export const set = (ctx: PanelContext, key: string, value: string | number | boolean | string[]) =>
  ctx.dispatch({ type: 'set', key, value })
export const toggle = (ctx: PanelContext, key: string) => set(ctx, key, ctx.settings[key] !== true)
export const choice = (ctx: PanelContext, key: string, options: readonly (readonly [string, string])[]): MenuEntry[] =>
  options.map(([id, label]) => ({
    type: 'item',
    label,
    checked: ctx.settings[key] === id,
    onSelect: () => set(ctx, key, id),
  }))

/**
 * 换图型。换成 TPO 时周期换成 30 分钟（TradingView TPO 的默认块长；一根柱一个字母），之后可以再改。
 */
export function chooseChartType(ctx: PanelContext, id: string) {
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
  const { barType, barSize, reversalValue, timeframe, chartType } = ctx.settings
  // Order Flow 一笔一根，不管周期（照 ATAS，它是一种周期）。
  if (chartType === 'orderFlow') return 'Order Flow'
  if (barType === 'time') return String(timeframe)
  return `${labelOf(BAR_TYPES, barType)} ${barSize}${barType === 'reversal' ? `/${reversalValue}` : ''}`
}
export const chooseTimeframe = (ctx: PanelContext, id: string) => {
  set(ctx, 'barType', 'time')
  set(ctx, 'timeframe', id)
}

/** 时间框架菜单照 OpenMarket：按秒 / 分 / 时 / 日分组，点星收藏（收藏的出现在工具条上）；再加 ATAS 的非时间柱。 */
export const timeframeEntries = (ctx: PanelContext): MenuEntry[] => {
  const favorites = ctx.settings.favoriteTimeframes as string[]
  const groups = TIMEFRAME_GROUPS.map(([name, test]): MenuEntry => ({
    type: 'submenu',
    label: name,
    entries: TIMEFRAMES.filter(([id]) => test(id)).map(([id, label]): MenuEntry => ({
      type: 'item',
      label: id,
      hint: `${label}${favorites.includes(id) ? ' ★' : ''}`,
      checked: ctx.settings.barType === 'time' && ctx.settings.timeframe === id,
      onSelect: () => chooseTimeframe(ctx, id),
    })),
  }))
  const star: MenuEntry = {
    type: 'submenu',
    label: '收藏',
    entries: TIMEFRAMES.map(([id, label]): MenuEntry => ({
      type: 'item',
      label: id,
      hint: label,
      checked: favorites.includes(id),
      onSelect: () =>
        set(
          ctx,
          'favoriteTimeframes',
          favorites.includes(id) ? favorites.filter((item) => item !== id) : [...favorites, id],
        ),
    })),
  }
  return [
    ...groups,
    { type: 'separator' },
    {
      type: 'submenu',
      label: '非时间柱',
      entries: BAR_TYPES.filter(([id]) => id !== 'time').map(([id, label]): MenuEntry => ({
        type: 'item',
        label,
        hint: ctx.settings.barType === id ? timeframeLabel(ctx).slice(label.length + 1) : String(BAR_SIZES[id]),
        checked: ctx.settings.barType === id,
        onSelect: () => chooseBarType(ctx, id),
      })),
    },
    star,
  ]
}

export const hideEntries = (ctx: PanelContext): MenuEntry[] => {
  const drawings = ctx.settings.hideDrawings === true
  const indicators = ctx.settings.hideIndicators === true
  return [
    { type: 'item', label: '隐藏绘图', checked: drawings, onSelect: () => set(ctx, 'hideDrawings', !drawings) },
    { type: 'item', label: '隐藏指标', checked: indicators, onSelect: () => set(ctx, 'hideIndicators', !indicators) },
    {
      type: 'item',
      label: '全部隐藏',
      keys: 'Ctrl+Alt+H',
      checked: drawings && indicators,
      onSelect: () => {
        set(ctx, 'hideDrawings', !(drawings && indicators))
        set(ctx, 'hideIndicators', !(drawings && indicators))
      },
    },
  ]
}

export const scaleEntries = (ctx: PanelContext): MenuEntry[] => [
  {
    type: 'item',
    label: '常规',
    checked: ctx.settings.priceScale === 'normal',
    onSelect: () => set(ctx, 'priceScale', 'normal'),
  },
  {
    type: 'item',
    label: '对数',
    keys: 'Alt+L',
    checked: ctx.settings.priceScale === 'log',
    onSelect: () => set(ctx, 'priceScale', ctx.settings.priceScale === 'log' ? 'normal' : 'log'),
  },
  {
    type: 'item',
    label: '百分比',
    keys: 'Alt+P',
    checked: ctx.settings.priceScale === 'percent',
    onSelect: () => set(ctx, 'priceScale', ctx.settings.priceScale === 'percent' ? 'normal' : 'percent'),
  },
  { type: 'separator' },
  {
    type: 'item',
    label: '反转',
    keys: 'Alt+I',
    checked: ctx.settings.invertScale === true,
    onSelect: () => toggle(ctx, 'invertScale'),
  },
  {
    type: 'item',
    label: '自动缩放',
    checked: ctx.settings.autoScale === true,
    onSelect: () => toggle(ctx, 'autoScale'),
  },
]
