import { CalendarDays, Camera, ChartCandlestick, Eye, Grid3x3, LayoutGrid, Layers, Link2, ListTree, MousePointer2, PanelRight, Pencil, Scaling, Settings } from 'lucide-react'
import type { MarketScope } from '../catalog'
import { DropdownTool } from '../kit/MenuEntries'
import { templateEntries } from '../kit/TemplatesDialog'
import { ToolButton } from '../kit/PanelToolbar'
import type { FieldSpec, MenuEntry, PanelContext, PanelSpec, SyncFlag, ToolSpec } from '../kit/types'
import { Segmented } from '../../ui/Segmented'
import { Lcd } from '../../ui/Lcd'
import { LINK_GROUPS, Led } from '../../ui/Led'
import { ChartBody } from './ChartBody'
import { ALL_DRAWING_TOOLS } from './drawings'
import { IndicatorDialog } from './IndicatorDialog'
import { indicatorDef } from './indicators'
import { ObjectTreeDialog } from './ObjectTreeDialog'
import { AXIS_LABEL, BAR_TYPES, CHART_TYPE_GROUPS, CHART_TYPES, choice, chooseTimeframe, COLOR_HINT, CURSORS, hideEntries, labelOf, scaleEntries, SCALES, SESSIONS, set, timeframeEntries, timeframeLabel, TIMEFRAMES, toggle } from './shared'
import { saveScreenshot } from './LiveChart'
import { layerInputs } from './studies'
import { SymbolBlock } from './SymbolBlock'

// 图表：功能以 ATAS 为底账，工具条在 ATAS X 图表头的基础上并入 OpenMarket（图型、市场统计、隐藏、对象树…），
// 交互和右键照 TradingView / OpenMarket，外观照组件卡。逐项对照见对齐清单「第 1 项 · 图表」。
// 没有行情连接时只显示空态，不画任何样本 K 线。

const fields: FieldSpec[] = [
  { key: 'barType', label: '柱类型', tab: 'interval', type: 'enum', default: 'time', options: BAR_TYPES, sync: 'interval' },
  { key: 'timeframe', label: '时间框架', tab: 'interval', type: 'enum', default: 'M5', options: TIMEFRAMES, sync: 'interval' },
  { key: 'barSize', label: '非时间柱大小', tab: 'source', type: 'number', default: 100, min: 1, max: 1_000_000, sync: 'interval', tip: 'Tick / Volume / Range 等柱类型每根的大小' },
  { key: 'favoriteTimeframes', label: '收藏的时间框架', tab: 'interval', type: 'multi', default: ['M5', 'H1', 'D'], options: TIMEFRAMES.map(([id]) => [id, id] as const) },

  { key: 'scaleMode', label: '缩放', tab: 'pane', type: 'enum', default: 'auto', options: [['auto', '自动'], ['manual', '手动']] },
  { key: 'panePadding', label: '窗格内边距', tab: 'pane', type: 'number', default: 8, min: 0, max: 40, unit: 'px' },
  { key: 'rightMarginBars', label: '右侧留白', tab: 'pane', type: 'number', default: 5, min: 0, max: 200, unit: '根' },
  { key: 'marginTop', label: '上边距', tab: 'pane', type: 'number', default: 5, min: 0, max: 50, unit: '%' },
  { key: 'marginBottom', label: '下边距', tab: 'pane', type: 'number', default: 5, min: 0, max: 50, unit: '%' },
  { key: 'lockCursor', label: '锁定纵向光标', tab: 'pane', type: 'bool', default: false },

  { key: 'precision', label: '价格精度', tab: 'source', type: 'enum', default: 'auto', options: [['auto', '自动'], ['0', '1'], ['1', '0.1'], ['2', '0.01'], ['3', '0.001'], ['4', '0.0001'], ['5', '0.00001'], ['6', '0.000001']] },
  { key: 'countdown', label: 'K 线倒计时', tab: 'source', type: 'bool', default: true },
  { key: 'priceLine', label: '现价线', tab: 'source', type: 'bool', default: true },
  { key: 'weekendFilter', label: '过滤周末', tab: 'source', type: 'bool', default: false },
  { key: 'compactLegend', label: '紧凑图例', tab: 'source', type: 'bool', default: false },
  { key: 'lightCharts', label: '轻量图表', tab: 'source', type: 'bool', default: false, tip: '关闭热力层与装饰动画，给没有独显的机器' },

  { key: 'chartType', label: '图表类型', tab: 'style', type: 'enum', default: 'candles', options: CHART_TYPES },
  { key: 'upBody', label: '上涨实体', tab: 'style', type: 'color', default: '', tip: COLOR_HINT },
  { key: 'downBody', label: '下跌实体', tab: 'style', type: 'color', default: '', tip: COLOR_HINT },
  { key: 'upBorder', label: '上涨边框', tab: 'style', type: 'color', default: '' },
  { key: 'downBorder', label: '下跌边框', tab: 'style', type: 'color', default: '' },
  { key: 'upWick', label: '上涨影线', tab: 'style', type: 'color', default: '' },
  { key: 'downWick', label: '下跌影线', tab: 'style', type: 'color', default: '' },
  { key: 'grid', label: '网格', tab: 'style', type: 'enum', default: 'none', options: [['both', '纵横'], ['horizontal', '仅横线'], ['vertical', '仅竖线'], ['none', '无']] },
  { key: 'background', label: '背景', tab: 'style', type: 'color', default: '' },
  { key: 'maxima', label: '极值标注', tab: 'style', type: 'enum', default: 'basic', options: [['off', '关'], ['basic', '最高最低'], ['advanced', '波段高低点']], tip: '可见范围的最高最低价，或每个波段的高低点与涨跌幅' },
  { key: 'cursor', label: '鼠标', tab: 'style', type: 'enum', default: 'crosshair', options: CURSORS },
  { key: 'showVolume', label: '成交量', tab: 'style', type: 'bool', default: true },
  { key: 'volumeHeight', label: '成交量高度', tab: 'style', type: 'number', default: 20, min: 5, max: 50, unit: '%' },
  { key: 'volumeMa', label: '成交量均线', tab: 'style', type: 'bool', default: false },
  { key: 'heatmapLayer', label: '订单簿热力层', tab: 'style', type: 'bool', default: false },

  { key: 'priceScale', label: '价格轴', tab: 'priceAxis', type: 'enum', default: 'normal', options: SCALES },
  { key: 'invertScale', label: '反转', tab: 'priceAxis', type: 'bool', default: false },
  { key: 'autoScale', label: '自动缩放', tab: 'priceAxis', type: 'bool', default: true },
  { key: 'linkPriceAxis', label: '链接价格轴', tab: 'priceAxis', type: 'bool', default: false },
  { key: 'axisLastPrice', label: '最新价', tab: 'priceAxis', type: 'enum', default: 'both', options: AXIS_LABEL },
  { key: 'axisPrevClose', label: '昨收', tab: 'priceAxis', type: 'enum', default: 'off', options: AXIS_LABEL },
  { key: 'axisHighLow', label: '最高 / 最低', tab: 'priceAxis', type: 'enum', default: 'off', options: AXIS_LABEL },
  { key: 'axisBidAsk', label: '买一 / 卖一', tab: 'priceAxis', type: 'enum', default: 'off', options: AXIS_LABEL },
  { key: 'axisCountdown', label: '倒计时', tab: 'priceAxis', type: 'enum', default: 'label', options: AXIS_LABEL },

  { key: 'timezone', label: '时区', tab: 'timeAxis', type: 'enum', default: 'local', options: [['local', '本地'], ['utc', 'UTC'], ['exchange', '交易所']] },
  { key: 'sessionBreaks', label: '时段分隔线', tab: 'timeAxis', type: 'bool', default: true },
  { key: 'sessionBands', label: '时段色带', tab: 'timeAxis', type: 'bool', default: false },
  { key: 'extendedShading', label: '盘前盘后阴影', tab: 'timeAxis', type: 'bool', default: true },

  { key: 'session', label: '交易会话', tab: 'sessions', type: 'enum', default: '24/7', options: SESSIONS },
  { key: 'marketSessions', label: '显示市场时段', tab: 'sessions', type: 'multi', default: [], options: [['ny', '纽约'], ['london', '伦敦'], ['tokyo', '东京'], ['cme', 'CME Globex']] },

  { key: 'showEvents', label: '显示市场事件', tab: 'events', type: 'bool', default: true },
  { key: 'eventGlyphs', label: '时间轴事件标记', tab: 'events', type: 'bool', default: true },

  { key: 'footprintContent', group: '显示', label: '内容', tab: 'footprint', type: 'enum', default: 'bidAsk', options: [['volume', 'Volume'], ['trades', 'Trades'], ['volumeTrades', 'Volume and Trades'], ['volumeDelta', 'Volume and Delta'], ['delta', 'Delta'], ['centeredDelta', 'Centered Delta'], ['bidAsk', 'Bid × Ask'], ['centeredBidAsk', 'Centered Bid × Ask'], ['bidAskSlash', 'Bid/Ask'], ['none', 'None']] },
  { key: 'footprintMode', group: '显示', label: '显示方式', tab: 'footprint', type: 'enum', default: 'fullRow', options: [['fullRow', 'Full Row'], ['bidAskProfile', 'Bid/Ask Profile'], ['volumeProfile', 'Volume Profile'], ['tradesProfile', 'Trades Profile'], ['deltaProfile', 'Delta Profile'], ['bidAskLadder', 'Bid/Ask Ladder'], ['posNegDelta', 'Positive/Negative Delta Profile']] },
  { key: 'footprintColors', group: '显示', label: '配色', tab: 'footprint', type: 'enum', default: 'delta', options: [['delta', 'Delta'], ['solid', 'Solid'], ['volumeProportion', 'Volume Proportion'], ['tradesProportion', 'Trades Proportion'], ['bidAskProportion', 'Bid/Ask Volume Proportion'], ['heatVolume', 'Heatmap by Volume'], ['heatTrades', 'Heatmap by Trades'], ['heatDelta', 'Heatmap by Delta'], ['none', 'None']] },
  { key: 'footprintBorders', group: '显示', label: '簇边框', tab: 'footprint', type: 'bool', default: false },
  { key: 'pocHighlight', group: '显示', label: '高亮最大簇（POC）', tab: 'footprint', type: 'bool', default: true },
  { key: 'imbalance', group: '失衡', label: '失衡高亮', tab: 'footprint', type: 'bool', default: true },
  { key: 'imbalanceRate', group: '失衡', label: '失衡比例', tab: 'footprint', type: 'number', default: 150, min: 100, max: 1000, unit: '%' },
  { key: 'imbalanceVolumeFilter', group: '失衡', label: '失衡最小成交量', tab: 'footprint', type: 'number', default: 0, min: 0, max: 1_000_000 },
  { key: 'imbalanceMinDiff', group: '失衡', label: '失衡最小差值', tab: 'footprint', type: 'number', default: 0, min: 0, max: 1_000_000 },
  { key: 'imbalanceIgnoreZero', group: '失衡', label: '忽略零值价位', tab: 'footprint', type: 'bool', default: true },
  { key: 'imbalanceBold', group: '失衡', label: '失衡数值加粗', tab: 'footprint', type: 'bool', default: false },
  { key: 'additionalFootprint', group: '叠加', label: '叠加第二足迹', tab: 'footprint', type: 'bool', default: false },

  { key: 'orderQty', label: '数量', tab: 'trading', type: 'number', default: 0, min: 0, max: 1_000_000, tip: '图表头的数量框（ATAS PART_RealEditor）' },
  { key: 'showTradingPanel', label: '交易面板', tab: 'trading', type: 'bool', default: false },
  { key: 'domTrader', label: 'DOM Trader', tab: 'trading', type: 'bool', default: false },

  { key: 'showDrawingRail', label: '显示绘图栏', tab: 'drawing', type: 'bool', default: true },
  { key: 'railCollapsed', label: '收起绘图栏', tab: 'drawing', type: 'bool', default: false },
  { key: 'magnet', label: '磁吸', tab: 'drawing', type: 'enum', default: 'off', options: [['off', '关'], ['weak', '弱'], ['strong', '强']] },
  { key: 'keepDrawing', label: '保持绘图模式', tab: 'drawing', type: 'bool', default: false },
  { key: 'lockDrawings', label: '锁定全部绘图', tab: 'drawing', type: 'bool', default: false },
  { key: 'hideDrawings', label: '隐藏绘图', tab: 'drawing', type: 'bool', default: false },
  { key: 'hideIndicators', label: '隐藏指标', tab: 'drawing', type: 'bool', default: false },
  { key: 'showFavoritesStrip', label: '收藏条', tab: 'drawing', type: 'bool', default: true },
  { key: 'drawingFavorites', label: '收藏的绘图工具', tab: 'drawing', type: 'multi', default: [], options: ALL_DRAWING_TOOLS.map((tool) => [tool.id, tool.name] as const) },
]

const chartTypeEntries = (ctx: PanelContext): MenuEntry[] => CHART_TYPE_GROUPS.flatMap(([name, ids], index): MenuEntry[] => [
  ...(index ? [{ type: 'separator' } as const] : []),
  ...ids.map((id): MenuEntry => ({ type: 'item', label: labelOf(CHART_TYPES, id), hint: index === 0 && id === ids[0] ? name : undefined, checked: ctx.settings.chartType === id, onSelect: () => set(ctx, 'chartType', id) })),
])

const groupEntries = (ctx: PanelContext): MenuEntry[] => [
  { type: 'item', label: '不联动', checked: ctx.instance.group === null, onSelect: () => ctx.dispatch({ type: 'group', group: null }) },
  ...LINK_GROUPS.map((group): MenuEntry => ({ type: 'item', label: `联动组 ${group}`, checked: ctx.instance.group === group, onSelect: () => ctx.dispatch({ type: 'group', group }) })),
  { type: 'separator' },
  { type: 'item', label: '组内同步：品种', checked: true, disabled: true, onSelect: () => {} },
  ...SYNC_FLAGS.map(([flag, label]): MenuEntry => ({ type: 'item', label: `组内同步：${label}`, hint: flag === 'drawings' ? '有绘图后生效' : undefined, checked: ctx.sync[flag], onSelect: () => ctx.dispatch({ type: 'sync', flag, value: !ctx.sync[flag] }) })),
]
const SYNC_FLAGS: readonly (readonly [SyncFlag, string])[] = [['interval', '周期'], ['crosshair', '十字线'], ['time', '时间'], ['drawings', '绘图']]

const overlayEntries = (ctx: PanelContext): MenuEntry[] => [
  { type: 'item', label: '叠加品种…', keys: 'Shift+C', onSelect: () => ctx.openDialog({ type: 'instruments', mode: 'compare' }) },
  { type: 'item', label: '订单簿热力', keys: 'Alt+Shift+H', checked: ctx.settings.heatmapLayer === true, onSelect: () => toggle(ctx, 'heatmapLayer') },
]

/** 工具条上的市场统计（OpenMarket）：按市场显示，没数据一律「—」。 */
const STATS: readonly { id: string; label: string; markets: readonly MarketScope[] | 'all' }[] = [
  { id: 'volume24h', label: '24H 成交量', markets: 'all' },
  { id: 'openInterest', label: '持仓量', markets: ['all', 'crypto', 'us_futures', 'commodity'] },
  { id: 'funding', label: '资金费率', markets: ['all', 'crypto'] },
  { id: 'nextEvent', label: '下一事件', markets: 'all' },
]
const statsFor = (market: MarketScope) => STATS.filter((stat) => stat.markets === 'all' || stat.markets.includes(market))

const NO_DATA = '没有图表数据'


const tools: ToolSpec[] = [
  {
    id: 'group', label: 'Group', side: 'left', keep: true,
    render: (ctx) => <DropdownTool className="kc-tool-group" title={ctx.instance.group ? `联动组 ${ctx.instance.group}` : 'Group：不联动'}
      label={<Led group={ctx.instance.group} label={ctx.instance.group ? `联动组 ${ctx.instance.group}` : '不联动'} />} entries={groupEntries(ctx)} />,
    menu: (ctx) => ({ type: 'submenu', label: 'Group', entries: groupEntries(ctx) }),
  },
  {
    id: 'symbol', label: '品种', side: 'left', keep: true,
    render: (ctx) => <SymbolBlock ctx={ctx} />,
    menu: (ctx) => ({ type: 'item', label: `品种：${ctx.instance.symbol ?? '未选择'}`, onSelect: () => ctx.openDialog({ type: 'instruments' }) }),
  },
  {
    id: 'qty', label: '数量', side: 'left',
    render: (ctx) => <input className={`k-in sm kc-tool-qty${ctx.settings.orderQty === 0 ? ' err' : ''}`} aria-label="数量" title="数量" inputMode="decimal"
      value={String(ctx.settings.orderQty)} onChange={(event) => { if (event.target.value !== '') set(ctx, 'orderQty', event.target.value) }} />,
    menu: (ctx) => ({ type: 'item', label: `数量：${ctx.settings.orderQty}`, onSelect: () => ctx.openSettings('trading') }),
  },
  {
    id: 'quickTimeframes', label: '收藏的时间框架', side: 'left',
    render: (ctx) => <Segmented size="sm" label="收藏的时间框架" value={ctx.settings.barType === 'time' ? String(ctx.settings.timeframe) : null}
      options={(ctx.settings.favoriteTimeframes as string[]).map((id) => [id, id] as const)} onValue={(id) => chooseTimeframe(ctx, id)} />,
    menu: (ctx) => ({ type: 'submenu', label: '收藏的时间框架', entries: (ctx.settings.favoriteTimeframes as string[]).map((id): MenuEntry => ({ type: 'item', label: id, checked: ctx.settings.barType === 'time' && ctx.settings.timeframe === id, onSelect: () => chooseTimeframe(ctx, id) })) }),
  },
  {
    id: 'timeframe', label: '时间框架', side: 'left',
    render: (ctx) => <DropdownTool title="时间框架（数字键 1–0 切到收藏）" label={<>{timeframeLabel(ctx)}<span className="kc-caret" aria-hidden="true">▾</span></>} entries={timeframeEntries(ctx)} className="kc-tool-text" />,
    menu: (ctx) => ({ type: 'submenu', label: `时间框架：${timeframeLabel(ctx)}`, entries: timeframeEntries(ctx) }),
  },
  {
    id: 'chartType', label: '图表类型', side: 'left',
    render: (ctx) => <DropdownTool title={`图表类型：${labelOf(CHART_TYPES, ctx.settings.chartType)}`} label={<><ChartCandlestick /><span className="kc-caret" aria-hidden="true">▾</span></>} entries={chartTypeEntries(ctx)} />,
    menu: (ctx) => ({ type: 'submenu', label: `图表类型：${labelOf(CHART_TYPES, ctx.settings.chartType)}`, entries: chartTypeEntries(ctx) }),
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
    render: (ctx) => <button type="button" className="kc-tool kc-tool-text" title="指标（/）" onClick={() => ctx.openPanelDialog('indicators')}>
      指标{ctx.instance.config.layers.length > 0 && <span className="kc-tool-count">{ctx.instance.config.layers.length}</span>}
    </button>,
    menu: (ctx) => ({ type: 'item', label: '指标', keys: '/', onSelect: () => ctx.openPanelDialog('indicators') }),
  },
  {
    id: 'overlays', label: '覆盖层', side: 'left',
    render: (ctx) => <DropdownTool title="覆盖层" label={<><Layers /><span>覆盖层</span></>} entries={overlayEntries(ctx)} className="kc-tool-text" />,
    menu: (ctx) => ({ type: 'submenu', label: '覆盖层', entries: overlayEntries(ctx) }),
  },
  {
    id: 'mouse', label: '鼠标', side: 'left',
    render: (ctx) => <DropdownTool title="鼠标" label={<MousePointer2 />} entries={choice(ctx, 'cursor', CURSORS)} />,
    menu: (ctx) => ({ type: 'submenu', label: '鼠标', entries: choice(ctx, 'cursor', CURSORS) }),
  },
  {
    id: 'hide', label: '隐藏', side: 'left',
    render: (ctx) => <DropdownTool title="隐藏绘图 / 指标" label={<Eye />} entries={hideEntries(ctx)} />,
    menu: (ctx) => ({ type: 'submenu', label: '隐藏', entries: hideEntries(ctx) }),
  },
  {
    id: 'objects', label: '对象树', side: 'left',
    render: (ctx) => <ToolButton label="对象树" title="对象树（Alt+Shift+O）" onClick={() => ctx.openPanelDialog('objects')}><ListTree /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: '对象树', keys: 'Alt+Shift+O', onSelect: () => ctx.openPanelDialog('objects') }),
  },
  {
    id: 'templates', label: '模板', side: 'left',
    render: (ctx) => <DropdownTool label={<><LayoutGrid /><span className="kc-caret" aria-hidden="true">▾</span></>} title={`模板：${ctx.instance.config.template ?? '未命名'}`} entries={templateEntries(ctx)} />,
    menu: (ctx) => ({ type: 'submenu', label: '模板', entries: templateEntries(ctx) }),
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
    id: 'marketStats', label: '市场统计', side: 'left',
    render: (ctx) => <span className="kc-tool-stats" title="没有连接时显示「—」">{statsFor(ctx.market).map((stat) => <Lcd key={stat.id} inline label={stat.label} value={null} />)}</span>,
    menu: (ctx) => ({ type: 'submenu', label: '市场统计', entries: statsFor(ctx.market).map((stat): MenuEntry => ({ type: 'item', label: stat.label, hint: '—', disabled: true, onSelect: () => {} })) }),
  },
  {
    id: 'scale', label: '比例', side: 'right',
    render: (ctx) => <DropdownTool title="比例" label={<Scaling />} entries={scaleEntries(ctx)} />,
    menu: (ctx) => ({ type: 'submenu', label: '比例', entries: scaleEntries(ctx) }),
  },
  {
    id: 'linkPriceAxis', label: '链接价格轴', side: 'right',
    render: (ctx) => <ToolButton label="链接价格轴" pressed={ctx.settings.linkPriceAxis === true} onClick={() => toggle(ctx, 'linkPriceAxis')}><Link2 /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: '链接价格轴', checked: ctx.settings.linkPriceAxis === true, onSelect: () => toggle(ctx, 'linkPriceAxis') }),
  },
  {
    id: 'screenshot', label: '截图', side: 'right',
    render: (ctx) => <ToolButton label="截图" title={ctx.instance.symbol ? '截图 Ctrl+Shift+S' : `截图（${NO_DATA}）`} disabled={ctx.instance.symbol === null} onClick={() => saveScreenshot(ctx)}><Camera /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: '截图', keys: 'Ctrl+Shift+S', hint: ctx.instance.symbol ? undefined : NO_DATA, disabled: ctx.instance.symbol === null, onSelect: () => saveScreenshot(ctx) }),
  },
  {
    id: 'goToDate', label: '转到日期', side: 'right',
    render: () => <ToolButton label="转到日期" title={`转到日期 Alt+G（${NO_DATA}）`} disabled onClick={() => {}}><CalendarDays /></ToolButton>,
    menu: () => ({ type: 'item', label: '转到日期', hint: NO_DATA, disabled: true, onSelect: () => {} }),
  },
  {
    id: 'session', label: '交易会话', side: 'right',
    render: (ctx) => <DropdownTool title="交易会话" label={labelOf(SESSIONS, ctx.settings.session)} entries={choice(ctx, 'session', SESSIONS)} className="kc-tool-text" />,
    menu: (ctx) => ({ type: 'submenu', label: '交易会话', entries: choice(ctx, 'session', SESSIONS) }),
  },
  {
    id: 'settings', label: '设置', side: 'right',
    render: (ctx) => <ToolButton label="设置" title="设置（?）" onClick={() => ctx.openSettings()}><Settings /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: '设置', keys: '?', onSelect: () => ctx.openSettings() }),
  },
]

export const chartSpec: PanelSpec = {
  kind: 'chart',
  // 照 OpenMarket 高级设置的小节；周期（柱类型 / 时间框架 / 收藏周期）在工具条和周期菜单里改，不进设置；Footprint 单独一页。
  tabs: [
    ['pane', '面板'], ['source', '来源'], ['style', '样式'], ['priceAxis', '价格轴'], ['timeAxis', '时间轴'],
    ['sessions', '市场时段'], ['events', '事件'], ['footprint', 'Footprint'], ['trading', '交易'], ['drawing', '绘图'],
  ],
  fields,
  settingsTitle: '主图',
  objectTabs: ['footprint'],
  layerName: (ref) => indicatorDef(ref)?.name ?? ref,
  layerInputs,
  tools,
  Body: ChartBody,
  dialogs: { indicators: IndicatorDialog, objects: ObjectTreeDialog },
  status: (instance) => instance.symbol === null ? 'no-symbol' : 'disconnected',
}

