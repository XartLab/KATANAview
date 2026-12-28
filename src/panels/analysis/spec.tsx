// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { boardTools, isBoardPanel, MAX_BOARD_CHARS, parseBoard } from '../../analysis/board'
import { MAX_DEFINITION_CHARS } from '../../analysis/definition'
import { isPackToolKey } from '../../analysis/pack-tools'
import { activeTool, BUILT_IN_TOOLS, isMyToolId } from '../../analysis/tools'
import { isPageKey } from '../../analysis/user-page'
import { groupTool, symbolTool } from '../kit/toolbar/common-tools'
import type { PanelContext, PanelSpec } from '../kit/types'
import { BoardTools } from './BoardTools'
import { setBoardUi } from './board-ui'
import { IndexTool, pagedBoard, PagesTool } from './PagesTool'
import { SectorTool } from './SectorTool'
import { TradeDateTool } from './TradeDateTool'
import { AnalysisListPicker } from './AnalysisListPicker'
import { AnalysisToolPicker, toolMenu } from './AnalysisToolPicker'
import { intervals } from './intervals'
import { MyToolDialog } from './MyToolDialog'
import { AnalysisSymbolBlock } from './AnalysisSymbolBlock'
import { FreshnessTool } from './FreshnessTool'
import { freshnessEntries } from './panel-fetch'
import { RawToggle } from './RawToggle'
import { ViewTool, viewToolEntry } from './ViewTool'
import { lazyBody } from '../kit/lazy-body'

const AnalysisPanelBody = lazyBody(() => import('./AnalysisPanelBody'), 'AnalysisPanelBody')

// 分析组件（#176、决策记录 0011）：KATANA 自有，参照对象里没有。一个面板放一份分析工具（A2UI 定义），
// 数都由平台函数按联动组的品种、自选列表、周期与根数现算；点表里一行，同一联动组的面板换到那个品种。
// 工具是内置的一份，或对话里 Agent 交、人点了「放到工作区」的那份（定义存在 definition 设置里，跟着工作区存），
// 或「我的工具」（#445：从内置工具复制出来改了参数的，存在个人偏好里，设置里只记它的 id）。

/** 工具的定义里有没有用到数据模型的这一项（/sector、/tradeDate）：用到了工具条上才有它的选择。 */
const binds = (key: string) => (ctx: PanelContext) => {
  // 看板：哪一格的工具用到了就算（板块、交易日是整块看板一起换的）。
  const board = isBoardPanel(ctx.settings) ? parseBoard(ctx.settings.board) : null
  if (board) return boardTools(board).some((tool) => activeTool(tool, '').keys.has(key))
  return activeTool(ctx.settings.tool, ctx.settings.definition).keys.has(key)
}
/** 这个面板是不是看板（设置里有布局）：看板的工具条上没有「工具」「自选列表」「原数」「品种」，换成「添加组件」「编辑布局」。 */
const isBoard = (ctx: PanelContext) => isBoardPanel(ctx.settings)
const notBoard = (ctx: PanelContext) => !isBoard(ctx)

export const analysisSpec: PanelSpec = {
  kind: 'analysis',
  tabs: [['analysis', msg`分析`]],
  fields: [
    {
      key: 'tool',
      label: msg`工具`,
      tab: 'analysis',
      type: 'enum',
      default: BUILT_IN_TOOLS[0].id,
      options: BUILT_IN_TOOLS.map((tool) => [tool.id, tool.name] as const),
      // 「我的工具」的 id（my-…）：清单在个人偏好里，设置校验这一层拿不到，只认写法；对不上清单的 id 面板照实说「已经删了」。
      // 自建分析页（page:…，#2783）同理：清单在个人偏好里，对不上的面板照实说「已经删了」。
      accepts: (value) => isMyToolId(value) || isPackToolKey(value) || isPageKey(value),
    },
    {
      key: 'interval',
      label: msg`周期`,
      tab: 'analysis',
      type: 'enum',
      default: 'H1',
      get options() {
        return intervals()
      },
      tip: msg({ message: '取 K 线的周期', context: 'tooltip' }),
    },
    {
      key: 'count',
      label: msg`根数`,
      tab: 'analysis',
      type: 'number',
      default: 200,
      min: 20,
      max: 2000,
      step: 10,
      tip: msg({ message: '取最近多少根 K 线来算', context: 'tooltip' }),
    },
    // Agent 给的工具的定义（JSON，见 analysis/definition.ts）；有它就不用 tool 选的内置工具。设置页里不列，工具条上换成内置工具时清掉。
    // authored：Agent 经 window.katana 写了它，这个面板带「Agent · 未核对」（#712）。
    {
      key: 'definition',
      label: msg`工具定义`,
      tab: 'view',
      type: 'text',
      default: '',
      maxLength: MAX_DEFINITION_CHARS,
      authored: true,
    },
    // 工具里输入控件的值（JSON：{ "名字": 值 }，决策记录 0039）：用户改了就存，换工具时清掉；设置页里不列。
    { key: 'params', label: msg`工具参数`, tab: 'view', type: 'text', default: '', maxLength: 4000 },
    // 换画法（issue #2225，analysis/view-switch.ts）：{ 工具编号: 组件名 } 的 JSON，没写的工具用原来的画法；工具条上的「画法」改它，设置页里不列。
    { key: 'views', label: msg`画法`, tab: 'view', type: 'text', default: '', maxLength: 1000 },
    // 自选列表的选择在工具条上（工具按自选算时才出现），设置页里不列。
    { key: 'list', label: msg`自选列表`, tab: 'view', type: 'text', default: '', maxLength: 64 },
    // 联动组的两个通道（#444、决策记录 0030 第 5 条）：同组的分析组件一起换，受工作区的「组内同步：板块 / 交易日」管。
    // 宿主写进数据模型的 /sector、/tradeDate；空串是没选（板块不筛，交易日按数据集默认的最近一个交易日）。工具条上改，设置页里不列。
    // 看视图还是看原数（决策记录 0037，#660）：空串是视图，raw 是原数；工具条右边的开关改它，设置页里不列。
    { key: 'show', label: msg`显示`, tab: 'view', type: 'text', default: '', maxLength: 8 },
    // 看板的布局（JSON，见 analysis/board.ts，#782）：有它这个面板就是一张网格、每格一份工具，tool / definition 不用。设置页里不列，
    // 在面板里直接改（编辑布局、组件库）。
    { key: 'board', label: msg`看板布局`, tab: 'view', type: 'text', default: '', maxLength: MAX_BOARD_CHARS },
    // 换成新版面之前的布局（BoardUpdate.tsx）：存着刷新后也能撤销，点「知道了」才清。设置页里不列。
    {
      key: 'boardBefore',
      label: msg`换新版面前的布局`,
      tab: 'view',
      type: 'text',
      default: '',
      maxLength: MAX_BOARD_CHARS,
    },
    { key: 'sector', label: msg`板块`, tab: 'view', type: 'text', default: '', maxLength: 64, sync: 'sector' },
    { key: 'tradeDate', label: msg`交易日`, tab: 'view', type: 'text', default: '', maxLength: 10, sync: 'tradeDate' },
  ],
  tools: [
    groupTool,
    // 分页看板的页（#3124）：放在工具条里，不另占一行。
    {
      id: 'pages',
      label: msg`看板的页`,
      side: 'left',
      keep: true,
      available: (ctx) => pagedBoard(ctx) !== null,
      render: (ctx) => <PagesTool ctx={ctx} />,
    },
    // 品种框只在工具真的按联动品种算时出现（跟自选列表的选择一样）：盘面类的工具（指数、广度、榜单）看的是全市场，
    // 放一个「选择品种」既用不上又占掉头上三分之一的宽度（#782：密度）。
    { ...symbolTool, available: notBoard, render: (ctx) => <AnalysisSymbolBlock ctx={ctx} /> },
    {
      id: 'tool',
      label: msg`工具`,
      side: 'left',
      keep: true,
      available: notBoard,
      render: (ctx) => <AnalysisToolPicker ctx={ctx} />,
      menu: (ctx) => ({ type: 'submenu', label: t`工具`, entries: [], content: toolMenu(ctx) }),
    },
    // 列表清单在个人偏好里，⋮ 菜单拿不到，只说去哪儿选。
    {
      id: 'list',
      label: msg`自选列表`,
      side: 'left',
      keep: true,
      available: notBoard,
      render: (ctx) => <AnalysisListPicker ctx={ctx} />,
      menu: () => ({ type: 'item', label: t`自选列表：放宽面板后在工具条上选`, disabled: true, onSelect: () => {} }),
    },
    {
      id: 'view',
      label: msg`画法`,
      side: 'right',
      available: notBoard,
      render: (ctx) => <ViewTool ctx={ctx} />,
      menu: viewToolEntry,
    },
    // 新鲜度徽标（#2720）：点一下重新取数；放不下就收起来，⋮ 里留一项「重新取数」。
    {
      id: 'freshness',
      label: msg`新鲜度`,
      side: 'right',
      available: notBoard,
      render: (ctx) => <FreshnessTool ctx={ctx} />,
      menuItems: freshnessEntries,
    },
    {
      id: 'raw',
      label: msg`原数`,
      side: 'right',
      available: notBoard,
      render: (ctx) => <RawToggle ctx={ctx} />,
      menu: (ctx) => ({
        type: 'item',
        label: ctx.settings.show === 'raw' ? t`回到视图` : t`看原数`,
        onSelect: () => ctx.dispatch({ type: 'set', key: 'show', value: ctx.settings.show === 'raw' ? '' : 'raw' }),
      }),
    },
    {
      id: 'tradeDate',
      label: msg`交易日`,
      side: 'left',
      keep: true,
      available: binds('tradeDate'),
      render: (ctx) => <TradeDateTool ctx={ctx} />,
      menu: (ctx) => ({
        type: 'item',
        label: t`交易日回到最近一个`,
        disabled: !ctx.settings.tradeDate,
        onSelect: () => ctx.dispatch({ type: 'set', key: 'tradeDate', value: '' }),
      }),
    },
    {
      id: 'sector',
      label: msg`板块`,
      side: 'left',
      keep: true,
      // 「盘前盘中盘后」的题材在题材条里选，不再放第二个入口。
      available: (ctx) => binds('sector')(ctx) && pagedBoard(ctx) === null,
      render: (ctx) => <SectorTool ctx={ctx} />,
      menu: (ctx) => ({
        type: 'item',
        label: t`清除板块`,
        disabled: !ctx.settings.sector,
        onSelect: () => ctx.dispatch({ type: 'set', key: 'sector', value: '' }),
      }),
    },
    // 三个指数：窄了收起来，数在报头和「指数」那一格里也有。
    {
      id: 'indices',
      label: msg`指数`,
      side: 'left',
      available: (ctx) => pagedBoard(ctx) !== null,
      render: (ctx) => <IndexTool ctx={ctx} />,
    },
    {
      id: 'board',
      label: msg`看板`,
      side: 'right',
      keep: true,
      available: isBoard,
      render: (ctx) => <BoardTools ctx={ctx} />,
      menu: (ctx) => ({
        type: 'item',
        label: t`添加组件`,
        onSelect: () => setBoardUi(ctx.instance.id, { library: {} }),
      }),
    },
  ],
  showsOwnTitle: true,
  Body: AnalysisPanelBody,
  dialogs: { myTool: MyToolDialog },
  status: (instance) =>
    !isBoardPanel(instance.config.settings) &&
    activeTool(instance.config.settings.tool, instance.config.settings.definition).keys.has('symbol') &&
    instance.symbol === null
      ? 'no-symbol'
      : 'disconnected',
}
