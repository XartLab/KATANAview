import { CalendarDays, Camera, Grid3x3, LayoutGrid, Link2, MousePointer2, PanelRight, Pencil, Scaling, Settings } from 'lucide-react'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/Toolbar'
import type { FieldSpec, LinkGroup, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { ChartBody } from './ChartBody'

// 图表：工具条逐项照 ATAS X 图表头（2026-10-05 真机无障碍树 + 截图）。
// 左组：联动组 · 品种 · 数量 · 收藏周期 · 时间框架 · Footprint 设置 · 绘制对象 · 指标 · 覆盖层 · 鼠标 · 模板 · 交易面板 · DOM Trader · ⋮
// 右组：比例 · 链接价格轴 · 截图 · 转到日期 · 交易会话 · 设置 · ⋮
// 没有行情连接时只显示空态，不画任何样本 K 线。

export const TIMEFRAMES = [
  ['M1', '1 分钟'], ['M2', '2 分钟'], ['M3', '3 分钟'], ['M5', '5 分钟'], ['M10', '10 分钟'], ['M15', '15 分钟'], ['M30', '30 分钟'],
  ['H1', '1 小时'], ['H2', '2 小时'], ['H4', '4 小时'], ['D', '日'], ['W', '周'], ['MN', '月'],
] as const

const BAR_TYPES = [
  ['time', '时间'], ['seconds', '秒'], ['tick', 'Tick'], ['volume', 'Volume'], ['range', 'Range'], ['renko', 'Renko'], ['delta', 'Delta'], ['reversal', 'Reversal'],
] as const

const SESSIONS = [['24/7', '24/7'], ['rth', '常规时段'], ['eth', '延长时段']] as const
const SCALES = [['normal', '常规'], ['log', '对数'], ['percent', '百分比']] as const
const CURSORS = [['crosshair', '十字线'], ['dot', '圆点'], ['arrow', '箭头']] as const
const GROUPS: readonly LinkGroup[] = ['A', 'B', 'C', 'D']

const fields: FieldSpec[] = [
  { key: 'chartType', label: '图表类型', tab: 'general', type: 'enum', default: 'candles', options: [['candles', '蜡烛'], ['bars', '美国线'], ['line', '线'], ['area', '面积'], ['heikinAshi', 'Heikin Ashi'], ['footprint', 'Footprint']] },
  { key: 'barType', label: '柱类型', tab: 'general', type: 'enum', default: 'time', options: BAR_TYPES },
  { key: 'timeframe', label: '时间框架', tab: 'general', type: 'enum', default: 'M5', options: TIMEFRAMES },
  { key: 'barSize', label: '非时间柱大小', tab: 'general', type: 'number', default: 100, min: 1, max: 1_000_000, tip: 'Tick / Volume / Range 等柱类型的每根大小' },
  { key: 'favoriteTimeframes', label: '收藏的时间框架', tab: 'general', type: 'multi', default: ['M5', 'H1', 'D'], options: TIMEFRAMES.map(([id]) => [id, id] as const) },
  { key: 'session', label: '交易会话', tab: 'general', type: 'enum', default: '24/7', options: SESSIONS },
  { key: 'timezone', label: '时区', tab: 'general', type: 'enum', default: 'local', options: [['local', '本地'], ['utc', 'UTC'], ['exchange', '交易所']] },
  { key: 'priceScale', label: '价格轴', tab: 'general', type: 'enum', default: 'normal', options: SCALES },
  { key: 'autoScale', label: '自动缩放', tab: 'general', type: 'bool', default: true },
  { key: 'linkPriceAxis', label: '链接价格轴', tab: 'general', type: 'bool', default: false },
  { key: 'cursor', label: '鼠标', tab: 'general', type: 'enum', default: 'crosshair', options: CURSORS },
  { key: 'showGrid', label: '网格', tab: 'appearance', type: 'bool', default: true },
  { key: 'upColor', label: '上涨颜色', tab: 'appearance', type: 'color', default: '' },
  { key: 'downColor', label: '下跌颜色', tab: 'appearance', type: 'color', default: '' },
  { key: 'background', label: '背景', tab: 'appearance', type: 'color', default: '' },
  { key: 'gridColor', label: '网格颜色', tab: 'appearance', type: 'color', default: '' },
  { key: 'footprintContent', label: '内容', tab: 'footprint', type: 'enum', default: 'bidAsk', options: [['volume', 'Volume'], ['trades', 'Trades'], ['volumeTrades', 'Volume and Trades'], ['volumeDelta', 'Volume and Delta'], ['delta', 'Delta'], ['centeredDelta', 'Centered Delta'], ['bidAsk', 'Bid × Ask'], ['centeredBidAsk', 'Centered Bid × Ask'], ['bidAskSlash', 'Bid/Ask'], ['none', 'None']] },
  { key: 'footprintMode', label: '显示方式', tab: 'footprint', type: 'enum', default: 'fullRow', options: [['fullRow', 'Full Row'], ['bidAskProfile', 'Bid/Ask Profile'], ['volumeProfile', 'Volume Profile'], ['tradesProfile', 'Trades Profile'], ['deltaProfile', 'Delta Profile'], ['bidAskLadder', 'Bid/Ask Ladder'], ['posNegDelta', 'Positive/Negative Delta Profile']] },
  { key: 'footprintColors', label: '配色', tab: 'footprint', type: 'enum', default: 'delta', options: [['delta', 'Delta'], ['solid', 'Solid'], ['volumeProportion', 'Volume Proportion'], ['tradesProportion', 'Trades Proportion'], ['bidAskProportion', 'Bid/Ask Volume Proportion'], ['heatVolume', 'Heatmap by Volume'], ['heatTrades', 'Heatmap by Trades'], ['heatDelta', 'Heatmap by Delta'], ['none', 'None']] },
  { key: 'footprintBorders', label: '簇边框', tab: 'footprint', type: 'bool', default: false },
  { key: 'pocHighlight', label: '高亮最大簇（POC）', tab: 'footprint', type: 'bool', default: true },
  { key: 'imbalance', label: '失衡高亮', tab: 'footprint', type: 'bool', default: true },
  { key: 'imbalanceRate', label: '失衡比例', tab: 'footprint', type: 'number', default: 150, min: 100, max: 1000, unit: '%' },
  { key: 'imbalanceVolumeFilter', label: '失衡最小成交量', tab: 'footprint', type: 'number', default: 0, min: 0, max: 1_000_000 },
  { key: 'imbalanceMinDiff', label: '失衡最小差值', tab: 'footprint', type: 'number', default: 0, min: 0, max: 1_000_000 },
  { key: 'imbalanceIgnoreZero', label: '忽略零值价位', tab: 'footprint', type: 'bool', default: true },
  { key: 'imbalanceBold', label: '失衡数值加粗', tab: 'footprint', type: 'bool', default: false },
  { key: 'additionalFootprint', label: '叠加第二足迹', tab: 'footprint', type: 'bool', default: false },
  { key: 'orderQty', label: '数量', tab: 'trading', type: 'number', default: 0, min: 0, max: 1_000_000, step: 1, tip: '图表头的数量框（ATAS PART_RealEditor）' },
  { key: 'showTradingPanel', label: '交易面板', tab: 'trading', type: 'bool', default: false },
  { key: 'domTrader', label: 'DOM Trader', tab: 'trading', type: 'bool', default: false },
  { key: 'showDrawingRail', label: '绘制对象工具栏', tab: 'trading', type: 'bool', default: true },
]

const labelOf = (options: readonly (readonly [string, string])[], value: unknown) => options.find(([id]) => id === value)?.[1] ?? String(value)
const set = (ctx: PanelContext, key: string, value: string | number | boolean) => ctx.dispatch({ type: 'set', key, value })
const toggle = (ctx: PanelContext, key: string) => set(ctx, key, ctx.settings[key] !== true)
const choice = (ctx: PanelContext, key: string, options: readonly (readonly [string, string])[]): MenuEntry[] =>
  options.map(([id, label]) => ({ type: 'item', label, checked: ctx.settings[key] === id, onSelect: () => set(ctx, key, id) }))
const unbuilt = (ctx: PanelContext, name: string, reference: string) => ctx.openDialog({ type: 'unbuilt', name, reference })

const timeframeLabel = (ctx: PanelContext) => ctx.settings.barType === 'time' ? String(ctx.settings.timeframe) : `${labelOf(BAR_TYPES, ctx.settings.barType)} ${ctx.settings.barSize}`
const timeframeEntries = (ctx: PanelContext): MenuEntry[] => [
  ...TIMEFRAMES.map(([id, label]): MenuEntry => ({ type: 'item', label: id, hint: label, checked: ctx.settings.barType === 'time' && ctx.settings.timeframe === id, onSelect: () => { set(ctx, 'barType', 'time'); set(ctx, 'timeframe', id) } })),
  { type: 'separator' },
  { type: 'submenu', label: '非时间柱', entries: BAR_TYPES.filter(([id]) => id !== 'time').map(([id, label]): MenuEntry => ({ type: 'item', label, checked: ctx.settings.barType === id, onSelect: () => set(ctx, 'barType', id) })) },
  { type: 'item', label: '编辑收藏…', onSelect: () => ctx.openSettings('general') },
]

const groupEntries = (ctx: PanelContext): MenuEntry[] => [
  { type: 'item', label: '不联动', checked: ctx.instance.group === null, onSelect: () => ctx.dispatch({ type: 'group', group: null }) },
  ...GROUPS.map((group): MenuEntry => ({ type: 'item', label: `联动组 ${group}`, checked: ctx.instance.group === group, onSelect: () => ctx.dispatch({ type: 'group', group }) })),
]

const NO_DATA = '没有图表数据'

const tools: ToolSpec[] = [
  {
    id: 'group', label: 'Group', side: 'left', keep: true,
    render: (ctx) => <DropdownTool className="kc-tool-group" title={ctx.instance.group ? `联动组 ${ctx.instance.group}` : 'Group：不联动'}
      label={<span className={`kc-group-swatch${ctx.instance.group ? ` is-${ctx.instance.group.toLowerCase()}` : ''}`} />} entries={groupEntries(ctx)} />,
    menu: (ctx) => ({ type: 'submenu', label: 'Group', entries: groupEntries(ctx) }),
  },
  {
    id: 'symbol', label: '品种', side: 'left', keep: true,
    render: (ctx) => <button type="button" className="kc-tool kc-tool-text kc-tool-symbol" title="品种" onClick={() => ctx.openDialog({ type: 'instruments' })}>{ctx.instance.symbol ?? '选择品种'}</button>,
    menu: (ctx) => ({ type: 'item', label: `品种：${ctx.instance.symbol ?? '未选择'}`, onSelect: () => ctx.openDialog({ type: 'instruments' }) }),
  },
  {
    id: 'qty', label: '数量', side: 'left',
    render: (ctx) => <input className={`kc-tool-input${ctx.settings.orderQty === 0 ? ' is-zero' : ''}`} aria-label="数量" title="数量" inputMode="decimal"
      value={String(ctx.settings.orderQty)} onChange={(event) => { if (event.target.value !== '') set(ctx, 'orderQty', event.target.value) }} />,
    menu: (ctx) => ({ type: 'item', label: `数量：${ctx.settings.orderQty}`, onSelect: () => ctx.openSettings('trading') }),
  },
  {
    id: 'quickTimeframes', label: '收藏的时间框架', side: 'left',
    render: (ctx) => <span className="kc-tool-segment" role="group" aria-label="收藏的时间框架">
      {(ctx.settings.favoriteTimeframes as string[]).map((id) => <button type="button" key={id} className={`kc-tool kc-tool-text${ctx.settings.barType === 'time' && ctx.settings.timeframe === id ? ' is-on' : ''}`}
        aria-pressed={ctx.settings.barType === 'time' && ctx.settings.timeframe === id} onClick={() => { set(ctx, 'barType', 'time'); set(ctx, 'timeframe', id) }}>{id}</button>)}
    </span>,
    menu: (ctx) => ({ type: 'submenu', label: '收藏的时间框架', entries: (ctx.settings.favoriteTimeframes as string[]).map((id): MenuEntry => ({ type: 'item', label: id, checked: ctx.settings.barType === 'time' && ctx.settings.timeframe === id, onSelect: () => { set(ctx, 'barType', 'time'); set(ctx, 'timeframe', id) } })) }),
  },
  {
    id: 'timeframe', label: '时间框架', side: 'left',
    render: (ctx) => <DropdownTool title="时间框架" label={<>{timeframeLabel(ctx)}<span className="kc-caret" aria-hidden="true">▾</span></>} entries={timeframeEntries(ctx)} className="kc-tool-text" />,
    menu: (ctx) => ({ type: 'submenu', label: `时间框架：${timeframeLabel(ctx)}`, entries: timeframeEntries(ctx) }),
  },
  {
    id: 'footprintSettings', label: 'Footprint 设置', side: 'left',
    render: (ctx) => <ToolButton label="Footprint 设置" onClick={() => ctx.openSettings('footprint')}><Grid3x3 /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: 'Footprint 设置', onSelect: () => ctx.openSettings('footprint') }),
  },
  {
    id: 'drawings', label: '绘制对象', side: 'left',
    render: (ctx) => <ToolButton label="绘制对象" pressed={ctx.settings.showDrawingRail === true} onClick={() => toggle(ctx, 'showDrawingRail')}><Pencil /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: '绘制对象', checked: ctx.settings.showDrawingRail === true, onSelect: () => toggle(ctx, 'showDrawingRail') }),
  },
  {
    id: 'indicators', label: '指标', side: 'left',
    render: (ctx) => <button type="button" className="kc-tool kc-tool-text" onClick={() => unbuilt(ctx, '指标', 'ATAS Indicator Manager · OpenMarket Indicators')}>指标</button>,
    menu: (ctx) => ({ type: 'item', label: '指标', onSelect: () => unbuilt(ctx, '指标', 'ATAS Indicator Manager · OpenMarket Indicators') }),
  },
  {
    id: 'overlays', label: '覆盖层', side: 'left',
    render: (ctx) => <button type="button" className="kc-tool kc-tool-text" onClick={() => unbuilt(ctx, '覆盖层', 'ATAS X 图表 › 覆盖层')}>覆盖层</button>,
    menu: (ctx) => ({ type: 'item', label: '覆盖层', onSelect: () => unbuilt(ctx, '覆盖层', 'ATAS X 图表 › 覆盖层') }),
  },
  {
    id: 'mouse', label: '鼠标', side: 'left',
    render: (ctx) => <DropdownTool title="鼠标" label={<MousePointer2 />} entries={choice(ctx, 'cursor', CURSORS)} />,
    menu: (ctx) => ({ type: 'submenu', label: '鼠标', entries: choice(ctx, 'cursor', CURSORS) }),
  },
  {
    id: 'templates', label: '模板', side: 'left',
    render: (ctx) => <ToolButton label="模板" onClick={() => ctx.openSettings('templates')}><LayoutGrid /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: '模板', onSelect: () => ctx.openSettings('templates') }),
  },
  {
    id: 'tradingPanel', label: '交易面板', side: 'left',
    render: (ctx) => <ToolButton label="交易面板" pressed={ctx.settings.showTradingPanel === true} onClick={() => toggle(ctx, 'showTradingPanel')}><PanelRight /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: '交易面板', checked: ctx.settings.showTradingPanel === true, onSelect: () => toggle(ctx, 'showTradingPanel') }),
  },
  {
    id: 'domTrader', label: 'DOM Trader', side: 'left',
    render: (ctx) => <button type="button" className={`kc-tool kc-tool-text${ctx.settings.domTrader === true ? ' is-on' : ''}`} aria-pressed={ctx.settings.domTrader === true} onClick={() => toggle(ctx, 'domTrader')}>DOM Trader</button>,
    menu: (ctx) => ({ type: 'item', label: 'DOM Trader', checked: ctx.settings.domTrader === true, onSelect: () => toggle(ctx, 'domTrader') }),
  },
  {
    id: 'scale', label: '比例', side: 'right',
    render: (ctx) => <DropdownTool title="比例" label={<Scaling />} entries={[...choice(ctx, 'priceScale', SCALES), { type: 'separator' }, { type: 'item', label: '自动缩放', checked: ctx.settings.autoScale === true, onSelect: () => toggle(ctx, 'autoScale') }]} />,
    menu: (ctx) => ({ type: 'submenu', label: '比例', entries: [...choice(ctx, 'priceScale', SCALES), { type: 'separator' }, { type: 'item', label: '自动缩放', checked: ctx.settings.autoScale === true, onSelect: () => toggle(ctx, 'autoScale') }] }),
  },
  {
    id: 'linkPriceAxis', label: '链接价格轴', side: 'right',
    render: (ctx) => <ToolButton label="链接价格轴" pressed={ctx.settings.linkPriceAxis === true} onClick={() => toggle(ctx, 'linkPriceAxis')}><Link2 /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: '链接价格轴', checked: ctx.settings.linkPriceAxis === true, onSelect: () => toggle(ctx, 'linkPriceAxis') }),
  },
  {
    id: 'screenshot', label: '截图', side: 'right',
    render: () => <ToolButton label="截图" title={`截图（${NO_DATA}）`} disabled onClick={() => {}}><Camera /></ToolButton>,
    menu: () => ({ type: 'item', label: '截图', hint: NO_DATA, disabled: true, onSelect: () => {} }),
  },
  {
    id: 'goToDate', label: '转到日期', side: 'right',
    render: () => <ToolButton label="转到日期" title={`转到日期（${NO_DATA}）`} disabled onClick={() => {}}><CalendarDays /></ToolButton>,
    menu: () => ({ type: 'item', label: '转到日期', hint: NO_DATA, disabled: true, onSelect: () => {} }),
  },
  {
    id: 'session', label: '交易会话', side: 'right',
    render: (ctx) => <DropdownTool title="交易会话" label={labelOf(SESSIONS, ctx.settings.session)} entries={choice(ctx, 'session', SESSIONS)} className="kc-tool-text" />,
    menu: (ctx) => ({ type: 'submenu', label: '交易会话', entries: choice(ctx, 'session', SESSIONS) }),
  },
  {
    id: 'settings', label: '设置', side: 'right',
    render: (ctx) => <ToolButton label="设置" onClick={() => ctx.openSettings()}><Settings /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: '设置', onSelect: () => ctx.openSettings() }),
  },
]

export const chartSpec: PanelSpec = {
  kind: 'chart',
  tabs: [['general', '常规'], ['appearance', '外观'], ['footprint', 'Footprint'], ['trading', '交易']],
  fields,
  tools,
  Body: ChartBody,
  status: (instance) => instance.symbol === null ? 'no-symbol' : 'disconnected',
}
