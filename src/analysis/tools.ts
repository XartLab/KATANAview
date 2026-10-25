// SPDX-License-Identifier: AGPL-3.0-only
import { boundCalls, boundDatasets, boundKeys, parseDefinition, type AnalysisDefinition } from './definition'

// 内置的分析工具：分析组件面板里直接能选的几份定义。跟 Agent 给的一样只用目录里的组件与函数，数都由平台函数现算。
// 参数从数据模型里取，由面板写（AnalysisSurface 的 data）：
// - /symbol：面板所在联动组的品种
// - /watchlist：面板选的自选列表里的品种
// - /interval、/count：面板设置里的周期与根数
// - /params/<名字>：工具自己的输入控件的值（决策记录 0039）；默认值写在定义的 dataModel.params 里，改过的值跟着面板设置存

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

// 以下三个是 #1026 的示例工具，同时是测试夹具：用到 stats → Plot、closes → transform → Plot（Select 切周期）、输入控件 → transform → field → Readout。

const watchlistScatter: AnalysisDefinition = {
  title: '自选散点',
  components: [
    { id: 'root', component: 'Column', children: ['plot', 'note'] },
    {
      id: 'plot',
      component: 'Plot',
      label: '自选里每个品种的区间涨跌对每根波动的散点',
      spec: {
        data: { name: 'rows' },
        mark: 'point',
        encoding: {
          x: { field: 'change', type: 'quantitative', axis: { title: '区间涨跌', format: '%' } },
          y: { field: 'volatility', type: 'quantitative', axis: { title: '每根波动', format: '%' } },
          detail: { field: 'symbol', type: 'nominal' },
        },
      },
      data: {
        rows: {
          call: 'stats',
          args: { symbols: { path: '/watchlist' }, interval: { path: '/interval' }, count: { path: '/count' } },
        },
      },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: '自选列表里每个品种一个点：横轴区间涨跌，纵轴每根收益的波动，按设置里的周期与根数现算。',
    },
  ],
}

const returnHistogram: AnalysisDefinition = {
  title: '收益分布直方图',
  dataModel: { params: { interval: 'H1' } },
  components: [
    { id: 'root', component: 'Column', children: ['interval', 'plot', 'note'] },
    {
      id: 'interval',
      component: 'Select',
      label: '周期',
      value: { path: '/params/interval' },
      options: [
        { value: 'M5', label: '5 分钟' },
        { value: 'M15', label: '15 分钟' },
        { value: 'H1', label: '1 小时' },
        { value: 'H4', label: '4 小时' },
        { value: 'D', label: '日线' },
      ],
    },
    {
      id: 'plot',
      component: 'Plot',
      label: '联动品种每根收益的分布',
      spec: {
        data: { name: 'rets' },
        mark: 'bar',
        encoding: {
          x: { field: 'bin', type: 'quantitative', bin: { binned: true }, axis: { title: '每根收益', format: '%' } },
          x2: { field: 'bin_end' },
          y: { aggregate: 'count', type: 'quantitative', axis: { title: '根数' } },
        },
      },
      data: {
        rets: {
          call: 'transform',
          args: {
            input: {
              call: 'closes',
              args: { symbol: { path: '/symbol' }, interval: { path: '/params/interval' }, count: { path: '/count' } },
            },
            steps: [
              { window: [{ op: 'lag', field: 'value', as: 'prev' }] },
              { calculate: 'datum.prev > 0 ? datum.value / datum.prev - 1 : null', as: 'ret' },
              { filter: 'isValid(datum.ret)' },
              { bin: { maxbins: 30 }, field: 'ret', as: 'bin' },
            ],
          },
        },
      },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: '联动品种最近若干根 K 线的收盘价算出每根收益，分 30 格数个数；根数在面板设置里，周期在上面选。',
    },
  ],
}

/** 仓位计算器的变换：一行输入，按名字读 /params 里的四个数。入场价等于止损价时算不出，值是空的。 */
const sizing = (column: string) => ({
  call: 'field',
  args: {
    column,
    table: {
      call: 'transform',
      args: {
        input: [{ ok: 1 }],
        params: { path: '/params' },
        steps: [
          { calculate: 'abs(entry - stop)', as: 'distance' },
          { calculate: 'datum.distance > 0 ? equity * risk / 100 : null', as: 'riskAmount' },
          { calculate: 'datum.distance > 0 ? datum.riskAmount / datum.distance : null', as: 'size' },
          { calculate: 'datum.distance > 0 ? datum.size * entry : null', as: 'notional' },
        ],
      },
    },
  },
})

const positionCalculator: AnalysisDefinition = {
  title: '仓位计算器',
  dataModel: { params: { equity: 10000, risk: 1, entry: 100, stop: 95 } },
  components: [
    { id: 'root', component: 'Column', children: ['inputs', 'outputs', 'note'] },
    { id: 'inputs', component: 'Row', children: ['equity', 'risk', 'entry', 'stop'] },
    {
      id: 'equity',
      component: 'NumberInput',
      label: '账户权益',
      unit: 'USDT',
      min: 0,
      step: 100,
      value: { path: '/params/equity' },
    },
    {
      id: 'risk',
      component: 'NumberInput',
      label: '风险比例',
      unit: '%',
      min: 0,
      max: 100,
      step: 0.1,
      value: { path: '/params/risk' },
    },
    { id: 'entry', component: 'NumberInput', label: '入场价', min: 0, step: 0.5, value: { path: '/params/entry' } },
    { id: 'stop', component: 'NumberInput', label: '止损价', min: 0, step: 0.5, value: { path: '/params/stop' } },
    { id: 'outputs', component: 'Row', children: ['size', 'riskAmount', 'notional'] },
    {
      id: 'size',
      component: 'Readout',
      label: '仓位数量',
      size: 'lg',
      format: 'number',
      digits: 4,
      signed: false,
      value: sizing('size'),
    },
    {
      id: 'riskAmount',
      component: 'Readout',
      label: '风险金额（USDT）',
      format: 'number',
      digits: 2,
      signed: false,
      value: sizing('riskAmount'),
    },
    {
      id: 'notional',
      component: 'Readout',
      label: '名义价值（USDT）',
      format: 'number',
      digits: 2,
      signed: false,
      value: sizing('notional'),
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: '仓位数量 = 账户权益 × 风险比例 ÷ |入场价 − 止损价|。入场价等于止损价时算不出，读数显示「—」。',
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
  {
    id: 'watchlist-scatter',
    name: '自选散点',
    description: '自选列表里每个品种的区间涨跌对每根波动的散点',
    definition: watchlistScatter,
  },
  {
    id: 'return-histogram',
    name: '收益分布直方图',
    description: '联动品种每根收益的分布，周期可以在工具里切',
    definition: returnHistogram,
  },
  {
    id: 'position-calculator',
    name: '仓位计算器',
    description: '按账户权益、风险比例、入场价和止损价算仓位数量，不需要行情',
    definition: positionCalculator,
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
  /** 定义用了行情函数（quote、closes、stats）：要有行情连接才算。 */
  feed: boolean
  /** 定义里 query 取的数据集（#442）：面板按它看有没有连接提供。 */
  datasets: ReadonlySet<string>
}

const FEED_CALLS = ['quote', 'closes', 'stats']
const usesFeed = (definition: AnalysisDefinition) =>
  [...boundCalls(definition)].some((call) => FEED_CALLS.includes(call))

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
        feed: false,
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
      feed: usesFeed(parsed),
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
    feed: usesFeed(builtIn.definition),
    datasets: boundDatasets(builtIn.definition),
  }
}
