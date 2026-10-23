// SPDX-License-Identifier: AGPL-3.0-only
import { boundDatasets, boundKeys, parseDefinition, type AnalysisDefinition } from './definition'

// 内置的分析工具：分析组件面板里直接能选的几份定义。跟 Agent 给的一样只用目录里的组件与函数，数都由平台函数现算。
// 参数从数据模型里取，由面板写（AnalysisSurface 的 data）：
// - /symbol：面板所在联动组的品种
// - /watchlist：面板选的自选列表里的品种
// - /interval、/count：面板设置里的周期与根数

export type BuiltInTool = { id: string; name: string; description: string; definition: AnalysisDefinition }

const closes = {
  call: 'closes',
  args: { symbol: { path: '/symbol' }, interval: { path: '/interval' }, count: { path: '/count' } },
}
const returns = { call: 'returns', args: { values: closes } }

const returnsAndVolatility: AnalysisDefinition = {
  title: '收益与波动',
  components: [
    { id: 'root', component: 'Column', children: ['readouts', 'spark', 'dist', 'note'] },
    { id: 'readouts', component: 'Row', children: ['last', 'day', 'range', 'vol', 'dd'] },
    {
      id: 'last',
      component: 'Readout',
      label: '最新价',
      size: 'lg',
      format: 'price',
      value: { call: 'quote', args: { symbol: { path: '/symbol' }, field: 'last' } },
    },
    {
      id: 'day',
      component: 'Readout',
      label: '24 小时涨跌',
      format: 'percent',
      value: { call: 'quote', args: { symbol: { path: '/symbol' }, field: 'change24h' } },
    },
    {
      id: 'range',
      component: 'Readout',
      label: '区间涨跌',
      format: 'percent',
      value: { call: 'change', args: { values: closes } },
    },
    {
      id: 'vol',
      component: 'Readout',
      label: '每根收益的波动',
      format: 'percent',
      signed: false,
      value: { call: 'volatility', args: { values: returns } },
    },
    {
      id: 'dd',
      component: 'Readout',
      label: '最大回撤',
      format: 'percent',
      value: { call: 'maxDrawdown', args: { values: closes } },
    },
    { id: 'spark', component: 'Sparkline', label: '收盘价', values: closes },
    {
      id: 'dist',
      component: 'Histogram',
      label: '每根收益的分布',
      values: returns,
      bins: 30,
      signed: true,
      format: 'percent',
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: '按联动组的品种、设置里的周期与根数现算；波动是每根收益的样本标准差，没有年化。',
    },
  ],
}

const watchlistRisk: AnalysisDefinition = {
  title: '自选的波动与回撤',
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      link: 'symbol',
      sortBy: 'volatility',
      descending: true,
      columns: [
        { key: 'symbol', label: '品种', format: 'text' },
        { key: 'last', label: '最新价', format: 'price' },
        { key: 'change', label: '区间涨跌', format: 'percent' },
        { key: 'volatility', label: '每根波动', format: 'percent', signed: false },
        { key: 'maxDrawdown', label: '最大回撤', format: 'percent' },
      ],
      rows: {
        call: 'stats',
        args: { symbols: { path: '/watchlist' }, interval: { path: '/interval' }, count: { path: '/count' } },
      },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: '自选列表里的品种，按每根波动从大到小；点一行，同一联动组的面板换到那个品种。',
    },
  ],
}

export const BUILT_IN_TOOLS: readonly BuiltInTool[] = [
  {
    id: 'returns-volatility',
    name: '收益与波动',
    description: '联动品种的最新价、涨跌、波动、最大回撤，收盘价走势与收益分布',
    definition: returnsAndVolatility,
  },
  {
    id: 'watchlist-risk',
    name: '自选的波动与回撤',
    description: '自选列表里每个品种的涨跌、波动、最大回撤，点一行联动',
    definition: watchlistRisk,
  },
]

export const builtInTool = (id: unknown): BuiltInTool =>
  BUILT_IN_TOOLS.find((tool) => tool.id === id) ?? BUILT_IN_TOOLS[0]

/**
 * 面板现在用哪份工具：设置里存了定义（对话里 Agent 交、人点了「放到工作区」的，#182）就用它，否则用选的内置工具。
 * 存的定义坏了（手改过存档）不回退到内置工具，problems 写原因，面板照实说。
 */
export type ActiveTool = {
  /** 设置里存的定义（不是内置工具）。 */
  custom: boolean
  name: string
  description: string
  definition: AnalysisDefinition | null
  problems: readonly string[]
  /** 定义绑到哪些顶层数据（要不要品种、自选列表）。 */
  keys: ReadonlySet<string>
  /** 定义里 query 取的数据集（#442）：面板按它看有没有连接提供。 */
  datasets: ReadonlySet<string>
}

export function activeTool(tool: unknown, definition: unknown): ActiveTool {
  if (typeof definition === 'string' && definition) {
    const check = parseDefinition(definition)
    if (!check.ok)
      return {
        custom: true,
        name: '工具定义不合规',
        description: '存下的工具定义不合规',
        definition: null,
        problems: check.problems,
        keys: new Set(),
        datasets: new Set(),
      }
    const { definition: parsed } = check
    return {
      custom: true,
      name: parsed.title,
      description: 'Agent 给的工具',
      definition: parsed,
      problems: [],
      keys: boundKeys(parsed),
      datasets: boundDatasets(parsed),
    }
  }
  const builtIn = builtInTool(tool)
  return {
    custom: false,
    name: builtIn.name,
    description: builtIn.description,
    definition: builtIn.definition,
    problems: [],
    keys: boundKeys(builtIn.definition),
    datasets: boundDatasets(builtIn.definition),
  }
}
