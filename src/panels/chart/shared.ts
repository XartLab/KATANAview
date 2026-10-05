import type { LinkGroup, MenuEntry, PanelContext } from '../kit/types'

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
export const GROUPS: readonly LinkGroup[] = ['A', 'B', 'C', 'D']

export const labelOf = (options: readonly (readonly [string, string])[], value: unknown) => options.find(([id]) => id === value)?.[1] ?? String(value)
export const set = (ctx: PanelContext, key: string, value: string | number | boolean | string[]) => ctx.dispatch({ type: 'set', key, value })
export const toggle = (ctx: PanelContext, key: string) => set(ctx, key, ctx.settings[key] !== true)
export const choice = (ctx: PanelContext, key: string, options: readonly (readonly [string, string])[]): MenuEntry[] =>
  options.map(([id, label]) => ({ type: 'item', label, checked: ctx.settings[key] === id, onSelect: () => set(ctx, key, id) }))

export const timeframeLabel = (ctx: PanelContext) => ctx.settings.barType === 'time' ? String(ctx.settings.timeframe) : `${labelOf(BAR_TYPES, ctx.settings.barType)} ${ctx.settings.barSize}`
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
    { type: 'submenu', label: '非时间柱', entries: BAR_TYPES.filter(([id]) => id !== 'time').map(([id, label]): MenuEntry => ({ type: 'item', label, checked: ctx.settings.barType === id, onSelect: () => set(ctx, 'barType', id) })) },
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

