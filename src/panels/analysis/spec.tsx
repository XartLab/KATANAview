// SPDX-License-Identifier: AGPL-3.0-only
import { boundKeys } from '../../analysis/definition'
import { BUILT_IN_TOOLS, builtInTool } from '../../analysis/tools'
import { TIMEFRAMES } from '../kit/timeframe-presets'
import { groupTool, symbolTool } from '../kit/common-tools'
import type { PanelSpec } from '../kit/types'
import { AnalysisBody } from './AnalysisBody'
import { AnalysisListPicker } from './AnalysisListPicker'
import { AnalysisToolPicker, toolEntries } from './AnalysisToolPicker'

// 分析组件（#176、决策记录 0011）：KATANA 自有，参照对象里没有。一个面板放一份分析工具（A2UI 定义），
// 数都由平台函数按联动组的品种、自选列表、周期与根数现算；点表里一行，同一联动组的面板换到那个品种。
// 这一版只有内置工具；Agent 给的与「我的工具」在 #182。

/** 周期：分钟到月（秒线一根太短，算不出有意义的收益分布）。 */
const INTERVALS = TIMEFRAMES.filter(([id]) => !id.startsWith('S'))

export const analysisSpec: PanelSpec = {
  kind: 'analysis',
  tabs: [['analysis', '分析']],
  fields: [
    {
      key: 'tool',
      label: '工具',
      tab: 'analysis',
      type: 'enum',
      default: BUILT_IN_TOOLS[0].id,
      options: BUILT_IN_TOOLS.map((tool) => [tool.id, tool.name] as const),
    },
    {
      key: 'interval',
      label: '周期',
      tab: 'analysis',
      type: 'enum',
      default: 'H1',
      options: INTERVALS,
      tip: '取 K 线的周期',
    },
    {
      key: 'count',
      label: '根数',
      tab: 'analysis',
      type: 'number',
      default: 200,
      min: 20,
      max: 2000,
      step: 10,
      tip: '取最近多少根 K 线来算',
    },
    // 自选列表的选择在工具条上（工具按自选算时才出现），设置页里不列。
    { key: 'list', label: '自选列表', tab: 'view', type: 'text', default: '', maxLength: 64 },
  ],
  tools: [
    groupTool,
    symbolTool,
    {
      id: 'tool',
      label: '工具',
      side: 'left',
      keep: true,
      render: (ctx) => <AnalysisToolPicker ctx={ctx} />,
      menu: (ctx) => ({ type: 'submenu', label: '工具', entries: toolEntries(ctx) }),
    },
    // 列表清单在个人偏好里，⋮ 菜单拿不到，只说去哪儿选。
    {
      id: 'list',
      label: '自选列表',
      side: 'left',
      keep: true,
      render: (ctx) => <AnalysisListPicker ctx={ctx} />,
      menu: () => ({ type: 'item', label: '自选列表：放宽面板后在工具条上选', disabled: true, onSelect: () => {} }),
    },
  ],
  Body: AnalysisBody,
  status: (instance) =>
    boundKeys(builtInTool(instance.config.settings.tool).definition).has('symbol') && instance.symbol === null
      ? 'no-symbol'
      : 'disconnected',
}
