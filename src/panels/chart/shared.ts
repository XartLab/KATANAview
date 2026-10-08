import type { TradeBarRule } from '@katanaview/chart'
import type { MenuEntry, PanelContext, Settings } from '../kit/types'

// 图表的常量与菜单项：工具条（spec）和主体（ChartBody 的右键菜单、快捷键）共用。

export const TIMEFRAMES = [
  ['S1', '1 秒'],
  ['M1', '1 分钟'], ['M2', '2 分钟'], ['M3', '3 分钟'], ['M5', '5 分钟'], ['M10', '10 分钟'], ['M15', '15 分钟'], ['M30', '30 分钟'], ['M45', '45 分钟'],
  ['H1', '1 小时'], ['H2', '2 小时'], ['H4', '4 小时'], ['H6', '6 小时'], ['H8', '8 小时'], ['H12', '12 小时'],
  ['D', '1 日'], ['D3', '3 日'], ['W', '1 周'], ['MN', '1 月'], ['MN3', '3 月'], ['Y', '1 年'],
] as const
export const TIMEFRAME_GROUPS: readonly (readonly [string, (id: string) => boolean])[] = [
  ['秒', (id) => id.startsWith('S')], ['分钟', (id) => id.startsWith('M') && !id.startsWith('MN')], ['小时', (id) => id.startsWith('H')], ['日以上', (id) => /^(D|W|MN|Y)/.test(id)],
]
export const BAR_TYPES = [['time', '时间'], ['tick', 'Tick'], ['volume', 'Volume'], ['range', 'Range'], ['renko', 'Renko'], ['delta', 'Delta'], ['reversal', 'Reversal']] as const
/**
 * 非时间柱的默认大小（ATAS 的文档没写，Claude 定）：Tick 是笔数，Volume、Delta 是成交量（基础币），Range、Renko、Reversal 是最小价位数。
 * 按 SIM1、BTC 永续这类品种（最小价位 0.1、价格 6 万上下）调的，一天几百到几千根；别的品种在设置里改。
 */
export const BAR_SIZES: Record<string, number> = { tick: 500, volume: 1000, delta: 100, range: 1000, renko: 1000, reversal: 1000 }
export const REVERSAL_VALUE = 500

/** 设置里的柱类型与大小换成建柱的规则；时间柱是 null。 */
export function barRule(settings: Settings): TradeBarRule | null {
  const size = Math.max(1, Number(settings.barSize) || 1)
  const ticks = Math.round(size)
  switch (settings.barType) {
    case 'tick': return { type: 'tick', trades: ticks }
    case 'volume': return { type: 'volume', volume: size }
    case 'delta': return { type: 'delta', delta: size }
    case 'range': return { type: 'range', ticks }
    case 'renko': return { type: 'renko', ticks }
    case 'reversal': return { type: 'reversal', probe: ticks, value: Math.max(1, Math.round(Number(settings.reversalValue) || 1)) }
    default: return null
  }
}

/** 选一种非时间柱：换了种类就用它的默认大小，同一种保持现在的大小。 */
export function chooseBarType(ctx: PanelContext, id: string) {
  if (ctx.settings.barType === id) return
  set(ctx, 'barType', id)
  set(ctx, 'barSize', BAR_SIZES[id])
  if (id === 'reversal') set(ctx, 'reversalValue', REVERSAL_VALUE)
}

export const CHART_TYPES = [
  ['candles', '蜡烛'], ['hollow', '空心蜡烛'], ['heikinAshi', 'Heikin Ashi'],
  ['bars', '美国线'], ['volumeBars', '成交量柱'], ['columns', '柱状'], ['highLow', '高低'],
  ['line', '线'], ['lineMarkers', '带标记的线'], ['step', '阶梯线'],
  ['hlcArea', 'HLC 面积'], ['area', '面积'], ['baseline', '基线'],
  ['footprint', 'Footprint'], ['tpo', 'TPO'], ['orderFlow', 'Order Flow'],
] as const
export const CHART_TYPE_GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ['蜡烛', ['candles', 'hollow', 'heikinAshi']], ['柱', ['bars', 'volumeBars', 'columns', 'highLow']], ['线', ['line', 'lineMarkers', 'step']],
  ['面积', ['hlcArea', 'area', 'baseline']], ['订单流', ['footprint', 'tpo', 'orderFlow']],
]

export const SESSIONS = [['24/7', '24/7'], ['rth', '常规时段'], ['eth', '延长时段']] as const
export const SCALES = [['normal', '常规'], ['log', '对数'], ['percent', '百分比']] as const
export const CURSORS = [['crosshair', '十字线'], ['dot', '圆点'], ['arrow', '箭头']] as const
export const AXIS_LABEL = [['off', '关'], ['label', '标签'], ['line', '线'], ['both', '两者']] as const
export const COLOR_HINT = '留空用主题色（涨跌约定跟市场走）'

export const labelOf = (options: readonly (readonly [string, string])[], value: unknown) => options.find(([id]) => id === value)?.[1] ?? String(value)
export const set = (ctx: PanelContext, key: string, value: string | number | boolean | string[]) => ctx.dispatch({ type: 'set', key, value })
export const toggle = (ctx: PanelContext, key: string) => set(ctx, key, ctx.settings[key] !== true)
export const choice = (ctx: PanelContext, key: string, options: readonly (readonly [string, string])[]): MenuEntry[] =>
  options.map(([id, label]) => ({ type: 'item', label, checked: ctx.settings[key] === id, onSelect: () => set(ctx, key, id) }))

/** 周期按钮上的字：时间柱写周期，非时间柱写种类加大小（Range 柱绝不标成 1m，KATANAview 定的）。 */
export const timeframeLabel = (ctx: PanelContext) => {
  const { barType, barSize, reversalValue, timeframe } = ctx.settings
  if (barType === 'time') return String(timeframe)
  return `${labelOf(BAR_TYPES, barType)} ${barSize}${barType === 'reversal' ? `/${reversalValue}` : ''}`
}
export const chooseTimeframe = (ctx: PanelContext, id: string) => { set(ctx, 'barType', 'time'); set(ctx, 'timeframe', id) }

/** 时间框架菜单照 OpenMarket：按秒 / 分 / 时 / 日分组，点星收藏（收藏的出现在工具条上）；再加 ATAS 的非时间柱。 */
export const timeframeEntries = (ctx: PanelContext): MenuEntry[] => {
  const favorites = ctx.settings.favoriteTimeframes as string[]
  const groups = TIMEFRAME_GROUPS.map(([name, test]): MenuEntry => ({
    type: 'submenu', label: name,
    entries: TIMEFRAMES.filter(([id]) => test(id)).map(([id, label]): MenuEntry => ({
      type: 'item', label: id, hint: `${label}${favorites.includes(id) ? ' ★' : ''}`,
      checked: ctx.settings.barType === 'time' && ctx.settings.timeframe === id, onSelect: () => chooseTimeframe(ctx, id),
    })),
  }))
  const star: MenuEntry = { type: 'submenu', label: '收藏', entries: TIMEFRAMES.map(([id, label]): MenuEntry => ({
    type: 'item', label: id, hint: label, checked: favorites.includes(id),
    onSelect: () => set(ctx, 'favoriteTimeframes', favorites.includes(id) ? favorites.filter((item) => item !== id) : [...favorites, id]),
  })) }
  return [
    ...groups,
    { type: 'separator' },
    { type: 'submenu', label: '非时间柱', entries: BAR_TYPES.filter(([id]) => id !== 'time').map(([id, label]): MenuEntry => ({
      type: 'item', label, hint: ctx.settings.barType === id ? timeframeLabel(ctx).slice(label.length + 1) : String(BAR_SIZES[id]),
      checked: ctx.settings.barType === id, onSelect: () => chooseBarType(ctx, id),
    })) },
    star,
  ]
}

export const hideEntries = (ctx: PanelContext): MenuEntry[] => {
  const drawings = ctx.settings.hideDrawings === true
  const indicators = ctx.settings.hideIndicators === true
  return [
    { type: 'item', label: '隐藏绘图', checked: drawings, onSelect: () => set(ctx, 'hideDrawings', !drawings) },
    { type: 'item', label: '隐藏指标', checked: indicators, onSelect: () => set(ctx, 'hideIndicators', !indicators) },
    { type: 'item', label: '全部隐藏', keys: 'Ctrl+Alt+H', checked: drawings && indicators, onSelect: () => { set(ctx, 'hideDrawings', !(drawings && indicators)); set(ctx, 'hideIndicators', !(drawings && indicators)) } },
  ]
}

export const scaleEntries = (ctx: PanelContext): MenuEntry[] => [
  { type: 'item', label: '常规', checked: ctx.settings.priceScale === 'normal', onSelect: () => set(ctx, 'priceScale', 'normal') },
  { type: 'item', label: '对数', keys: 'Alt+L', checked: ctx.settings.priceScale === 'log', onSelect: () => set(ctx, 'priceScale', ctx.settings.priceScale === 'log' ? 'normal' : 'log') },
  { type: 'item', label: '百分比', keys: 'Alt+P', checked: ctx.settings.priceScale === 'percent', onSelect: () => set(ctx, 'priceScale', ctx.settings.priceScale === 'percent' ? 'normal' : 'percent') },
  { type: 'separator' },
  { type: 'item', label: '反转', keys: 'Alt+I', checked: ctx.settings.invertScale === true, onSelect: () => toggle(ctx, 'invertScale') },
  { type: 'item', label: '自动缩放', checked: ctx.settings.autoScale === true, onSelect: () => toggle(ctx, 'autoScale') },
]

