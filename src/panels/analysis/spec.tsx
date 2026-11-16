// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { MAX_DEFINITION_CHARS } from '../../analysis/definition'
import { isPackToolKey } from '../../analysis/pack-tools'
import { activeTool, BUILT_IN_TOOLS, isMyToolId } from '../../analysis/tools'
import { groupTool, symbolTool } from '../kit/common-tools'
import type { PanelContext, PanelSpec } from '../kit/types'
import { AnalysisBody } from './AnalysisBody'
import { SectorTool } from './SectorTool'
import { TradeDateTool } from './TradeDateTool'
import { AnalysisListPicker } from './AnalysisListPicker'
import { AnalysisToolPicker, toolEntries } from './AnalysisToolPicker'
import { intervals } from './intervals'
import { MyToolDialog } from './MyToolDialog'

// 分析组件（#176、决策记录 0011）：KATANA 自有，参照对象里没有。一个面板放一份分析工具（A2UI 定义），
// 数都由平台函数按联动组的品种、自选列表、周期与根数现算；点表里一行，同一联动组的面板换到那个品种。
// 工具是内置的一份，或对话里 Agent 交、人点了「放到工作区」的那份（定义存在 definition 设置里，跟着工作区存），
// 或「我的工具」（#445：从内置工具复制出来改了参数的，存在个人偏好里，设置里只记它的 id）。

/** 工具的定义里有没有用到数据模型的这一项（/sector、/tradeDate）：用到了工具条上才有它的选择。 */
const binds = (key: string) => (ctx: PanelContext) =>
  activeTool(ctx.settings.tool, ctx.settings.definition).keys.has(key)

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
      accepts: (value) => isMyToolId(value) || isPackToolKey(value),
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
    // 自选列表的选择在工具条上（工具按自选算时才出现），设置页里不列。
    { key: 'list', label: msg`自选列表`, tab: 'view', type: 'text', default: '', maxLength: 64 },
    // 联动组的两个通道（#444、决策记录 0030 第 5 条）：同组的分析组件一起换，受工作区的「组内同步：板块 / 交易日」管。
    // 宿主写进数据模型的 /sector、/tradeDate；空串是没选（板块不筛，交易日按数据集默认的最近一个交易日）。工具条上改，设置页里不列。
    { key: 'sector', label: msg`板块`, tab: 'view', type: 'text', default: '', maxLength: 64, sync: 'sector' },
    { key: 'tradeDate', label: msg`交易日`, tab: 'view', type: 'text', default: '', maxLength: 10, sync: 'tradeDate' },
  ],
  tools: [
    groupTool,
    symbolTool,
    {
      id: 'tool',
      label: msg`工具`,
      side: 'left',
      keep: true,
      render: (ctx) => <AnalysisToolPicker ctx={ctx} />,
      menu: (ctx) => ({ type: 'submenu', label: t`工具`, entries: toolEntries(ctx) }),
    },
    // 列表清单在个人偏好里，⋮ 菜单拿不到，只说去哪儿选。
    {
      id: 'list',
      label: msg`自选列表`,
      side: 'left',
      keep: true,
      render: (ctx) => <AnalysisListPicker ctx={ctx} />,
      menu: () => ({ type: 'item', label: t`自选列表：放宽面板后在工具条上选`, disabled: true, onSelect: () => {} }),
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
      available: binds('sector'),
      render: (ctx) => <SectorTool ctx={ctx} />,
      menu: (ctx) => ({
        type: 'item',
        label: t`清除板块`,
        disabled: !ctx.settings.sector,
        onSelect: () => ctx.dispatch({ type: 'set', key: 'sector', value: '' }),
      }),
    },
  ],
  Body: AnalysisBody,
  dialogs: { myTool: MyToolDialog },
  status: (instance) =>
    activeTool(instance.config.settings.tool, instance.config.settings.definition).keys.has('symbol') &&
    instance.symbol === null
      ? 'no-symbol'
      : 'disconnected',
}
