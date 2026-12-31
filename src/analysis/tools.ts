// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import { i18n } from '../i18n/i18n'
import { renderProblem, type Problem } from '../i18n/problem'
import {
  boundCalls,
  boundDatasets,
  boundKeys,
  checkDefinition,
  parseDefinition,
  type AnalysisDefinition,
} from './definition'
import { isPackToolKey, missingToolProblem, packToolByKey, parsePackToolKey } from './pack-tools'
import { pageIdOf, type UserPage } from './user-page'
import { ashareTools, ashareWaitingTools } from './ashare-tools'
import { BRIEF_TOOLS, type BriefModule } from './brief/doc'
import { MONITOR_TOOL } from './monitor-feed'
import { WEB_PAGE_TOOL } from './web-page'

// 内置的分析工具：分析组件面板里直接能选的几份定义。跟 Agent 给的一样只用目录里的组件与函数，数都由平台函数现算。
// 参数从数据模型里取，由面板写（AnalysisSurface 的 data）：
// - /symbol：面板所在联动组的品种
// - /watchlist：面板选的自选列表里的品种
// - /interval、/count：面板设置里的周期与根数
// - /params/<名字>：工具自己的输入控件的值（决策记录 0039）；默认值写在定义的 dataModel.params 里，改过的值跟着面板设置存
// - /sector、/tradeDate：联动组的板块与交易日（#444）；没选时板块是空串、交易日是 null

export type BuiltInTool = {
  id: string
  name: string
  description: string
  definition: AnalysisDefinition
  /** 还没接数据源的模块（cn-pending.ts）：内置看板里占位，组件库与工具下拉里不列。 */
  pending?: true
  /** A 股看板的稿件格（#1802）：看板里画专门的格子体，不进工具下拉。 */
  brief?: BriefModule
  /** 看板的「网页」格（#2746，决策记录 0040 的修订）：看板里画专门的格子体，不取数，不进工具下拉。 */
  web?: true
  /** 看板的「监控通知」格：画专门的格子体，读告警镜像与收件箱、不走数据集，不进工具下拉。 */
  monitor?: true
}

/**
 * 定义里的字随界面语言变：按语言各缓存一份。同一语言里拿到的是同一个对象（面板的 effect 按引用判断要不要重建 surface），
 * 切了语言才重造一份。
 */
const perLocale = <T>(build: () => T): (() => T) => {
  let cached: { locale: string; value: T } | null = null
  return () => {
    if (cached?.locale !== i18n.locale) cached = { locale: i18n.locale, value: build() }
    return cached.value
  }
}

const closes = {
  '@call': 'closes',
  args: { symbol: { '@path': '/symbol' }, interval: { '@path': '/interval' }, count: { '@path': '/count' } },
}
const returns = { '@call': 'returns', args: { values: closes } }

const returnsAndVolatility = perLocale((): AnalysisDefinition => ({
  title: t`收益与波动`,
  components: [
    { id: 'root', component: 'Column', children: ['readouts', 'spark', 'dist', 'note'] },
    { id: 'readouts', component: 'Row', children: ['last', 'day', 'range', 'vol', 'dd'] },
    {
      id: 'last',
      component: 'Readout',
      label: t`最新价`,
      size: 'lg',
      format: 'price',
      value: { '@call': 'quote', args: { symbol: { '@path': '/symbol' }, field: 'last' } },
    },
    {
      id: 'day',
      component: 'Readout',
      label: t`24 小时涨跌`,
      format: 'percent',
      value: { '@call': 'quote', args: { symbol: { '@path': '/symbol' }, field: 'change24h' } },
    },
    {
      id: 'range',
      component: 'Readout',
      label: t`区间涨跌`,
      format: 'percent',
      value: { '@call': 'change', args: { values: closes } },
    },
    {
      id: 'vol',
      component: 'Readout',
      label: t`每根收益的波动`,
      format: 'percent',
      signed: false,
      value: { '@call': 'volatility', args: { values: returns } },
    },
    {
      id: 'dd',
      component: 'Readout',
      label: t`最大回撤`,
      format: 'percent',
      value: { '@call': 'maxDrawdown', args: { values: closes } },
    },
    { id: 'spark', component: 'Sparkline', label: t`收盘价`, values: closes },
    {
      id: 'dist',
      component: 'Histogram',
      label: t`每根收益的分布`,
      values: returns,
      bins: 30,
      signed: true,
      format: 'percent',
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`按联动组的品种、设置里的周期与根数现算；波动是每根收益的样本标准差，没有年化。`,
    },
  ],
}))

const watchlistPeers = perLocale((): AnalysisDefinition => ({
  title: t`同业对比 · A2UI`,
  intent: 'ranking',
  components: [
    {
      id: 'root',
      component: 'KatanaCompsTable',
      rows: {
        '@call': 'stats',
        args: { symbols: { '@path': '/watchlist' }, interval: { '@path': '/interval' }, count: { '@path': '/count' } },
      },
      metrics: [
        { id: 'change', label: t`区间涨跌`, better: 'higher', format: { style: 'percent', digits: 2, signed: true } },
        { id: 'volatility', label: t`每根波动`, better: 'lower', format: { style: 'percent', digits: 2 } },
        { id: 'maxDrawdown', label: t`最大回撤`, better: 'higher', format: { style: 'percent', digits: 2 } },
      ],
      labels: {
        table: t`自选同业对比`,
        symbol: t`品种`,
        groups: t`指标分组`,
        median: t`同业中位数`,
        mean: t`同业均值`,
        subject: t`当前`,
        empty: t`自选中还没有可比较的行情`,
      },
      source: t`按当前周期和根数计算，均值和中位数包含自选中的当前品种。`,
    },
  ],
}))

const snapshotPeers = perLocale((): AnalysisDefinition => ({
  title: t`A 股横向对比 · A2UI`,
  intent: 'ranking',
  components: [
    {
      ...watchlistPeers().components[0],
      rows: { '@call': 'query', args: { dataset: 'cn.snapshot', params: { date: { '@path': '/tradeDate' } } } },
      metrics: [
        { id: 'changePercent', label: t`涨跌幅`, format: { style: 'percent', digits: 2, signed: true } },
        { id: 'turnoverRate', label: t`换手率`, format: { style: 'percent', digits: 2 } },
        { id: 'volumeRatio', label: t`量比`, format: { style: 'number', digits: 2 } },
      ],
      labels: {
        ...(watchlistPeers().components[0].labels as Record<string, string>),
        table: t`A 股横向对比`,
        empty: t`没有该日快照`,
        median: t`样本中位数`,
        mean: t`样本均值`,
      },
      source: t`按成交额取前 200 只。当前品种在样本外时替换末位，均值和中位数按表中样本计算。`,
    },
  ],
}))

const watchlistRisk = perLocale((): AnalysisDefinition => ({
  title: t`自选的波动与回撤`,
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      link: 'symbol',
      sortBy: 'volatility',
      descending: true,
      columns: [
        { key: 'symbol', label: t`品种`, format: 'text' },
        { key: 'last', label: t`最新价`, format: 'price' },
        { key: 'change', label: t`区间涨跌`, format: 'percent' },
        { key: 'volatility', label: t`每根波动`, format: 'percent', signed: false },
        { key: 'maxDrawdown', label: t`最大回撤`, format: 'percent' },
      ],
      rows: {
        '@call': 'stats',
        args: { symbols: { '@path': '/watchlist' }, interval: { '@path': '/interval' }, count: { '@path': '/count' } },
      },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`自选列表里的品种，按每根波动从大到小；点一行，同一联动组的面板换到那个品种。`,
    },
  ],
}))

// 以下三个是 #1026 的示例工具，#1029 照「解读层 + 样式层」重做，同时是测试夹具：用到 stats → transform → Plot、closes → transform → Plot（Select 切周期）、输入控件 → transform → field → Readout / Headline。
// 每个工具都按五条做：
// 1 结论行在最上面（Headline，句式写死，数只来自平台函数和 transform）；2 有参照物（零线、中位数、±1σ、最新一根的分位）；
// 3 直接在点和线旁边标注，不靠图例；4 强调与弱化（焦点用强调色，涨跌用语义色 tone）；5 悬停看这一行的全部字段（tooltip 编码）。

/** 语义色：Plot 主题里 config.range.tone 的顺序（plot-theme.ts），规格里的 domain 要按这个顺序写全。 */
const TONES = ['up', 'down', 'accent', 'muted']
/** 按字段的值（up / down / accent / muted）着色，不画图例。 */
const tone = (field: string) => ({ field, type: 'nominal', scale: { domain: TONES, range: 'tone' }, legend: null })
/** 低饱和版（config.range.soft）：大面积的柱与面用，涨跌取 200 档。 */
const softTone = (field: string) => ({ field, type: 'nominal', scale: { domain: TONES, range: 'soft' }, legend: null })
/** 把数据收成一行：只画一次的标注用。 */
const once = { aggregate: [{ op: 'count', as: 'n' }] }
/** x = 0 的竖线（一行数据就够，不然每行画一条叠在一起）。 */
const zeroLine = {
  transform: [once],
  mark: { type: 'rule', opacity: 0.6 },
  encoding: { x: { datum: 0, type: 'quantitative' } },
}
const fmt = (field: string, title: string, format: string) => ({ field, type: 'quantitative', title, format })

// 一、强弱象限：自选里每个品种一个点，涨跌是横轴、波动是纵轴；零线分强弱，波动中位数分高低。
/** 每行加上：简称、涨跌方向、是不是联动组当前的品种、涨幅排名（1 是领涨）、波动排名（1 是波动最大）。 */
const scored = () => ({
  '@call': 'transform',
  args: {
    input: {
      '@call': 'stats',
      args: { symbols: { '@path': '/watchlist' }, interval: { '@path': '/interval' }, count: { '@path': '/count' } },
    },
    params: { focus: { '@path': '/symbol' } },
    steps: [
      { filter: 'isValid(datum.change) && isValid(datum.volatility)' },
      {
        calculate:
          "lastindexof(datum.symbol, '.') > 0 ? replace(substring(datum.symbol, 0, lastindexof(datum.symbol, '.')), '-PERP', '.P') : datum.symbol",
        as: 'name',
      },
      { calculate: "datum.change >= 0 ? 'up' : 'down'", as: 'side' },
      { calculate: "datum.symbol === focus ? 'accent' : datum.side", as: 'ring' },
      { calculate: "datum.symbol === focus ? 'accent' : 'muted'", as: 'labelTone' },
      { calculate: 'datum.symbol === focus ? 1 : 0', as: 'focused' },
      { window: [{ op: 'rank', as: 'gainRank' }], sort: [{ field: 'change', order: 'descending' }] },
      { window: [{ op: 'rank', as: 'volRank' }], sort: [{ field: 'volatility', order: 'descending' }] },
      // 领涨的和波动最大的是同一个品种时，结论句不重复写名字：先把领涨那行的波动排名摊到每一行，再造出「波动最大」那一段的文字。
      { calculate: 'datum.gainRank === 1 ? datum.volRank : null', as: 'gainLeaderVol' },
      { window: [{ op: 'max', field: 'gainLeaderVol', as: 'leaderVolRank' }], frame: [null, null] },
      {
        calculate: `datum.leaderVolRank === 1 ? '${t`波动也最大`}' : datum.name + ' ${t`波动最大`}'`,
        as: 'volLead',
      },
    ],
  },
})
/** 排名第一的那一行里的一列（结论句用）。 */
const leader = (rank: 'gainRank' | 'volRank', column: string) => ({
  '@call': 'field',
  args: {
    column,
    table: { '@call': 'transform', args: { input: scored(), steps: [{ filter: `datum.${rank} === 1` }] } },
  },
})
/** 象限名：一边两个（上、下），用像素位置放在角上，不随数据动。 */
const corner = (side: 'left' | 'right', top: string, bottom: string) => ({
  transform: [
    once,
    { calculate: `'${top}'`, as: 'top' },
    { calculate: `'${bottom}'`, as: 'bottom' },
    { calculate: side === 'left' ? '6' : 'width - 6', as: 'px' },
    { fold: ['top', 'bottom'], as: ['where', 'quadrant'] },
    { calculate: "datum.where === 'top' ? 12 : height - 6", as: 'py' },
  ],
  mark: { type: 'text', align: side, fontSize: 10, opacity: 0.45 },
  encoding: {
    x: { field: 'px', type: 'quantitative', scale: null, axis: null },
    y: { field: 'py', type: 'quantitative', scale: null, axis: null },
    text: { field: 'quadrant', type: 'nominal' },
  },
})
const medianVolatility = { aggregate: [{ op: 'median', field: 'volatility', as: 'medVol' }] }

const watchlistScatter = perLocale((): AnalysisDefinition => ({
  title: t`强弱象限`,
  intent: 'correlation',
  dataModel: { symbol: '' },
  components: [
    { id: 'root', component: 'Column', children: ['headline', 'plot', 'note'] },
    {
      id: 'headline',
      component: 'Headline',
      parts: [
        { value: leader('gainRank', 'name'), format: 'text' },
        ` ${t`领涨`} `,
        { value: leader('gainRank', 'change'), format: 'percent', tone: 'auto' },
        t`，`,
        { value: leader('volRank', 'volLead'), format: 'text' },
        ' ',
        { value: leader('volRank', 'volatility'), format: 'percent', signed: false },
      ],
    },
    {
      id: 'plot',
      component: 'Plot',
      label: t`自选里每个品种的区间涨跌对每根波动：右边是涨、上边是波动大，横虚线是波动中位数`,
      spec: {
        data: { name: 'rows' },
        height: 280,
        layer: [
          // 零线分强弱；波动中位数的虚线分高低，右端直接写出数。
          zeroLine,
          {
            transform: [medianVolatility],
            mark: { type: 'rule', strokeDash: [4, 4], opacity: 0.6 },
            encoding: { y: { field: 'medVol', type: 'quantitative' } },
          },
          {
            transform: [
              medianVolatility,
              { calculate: `'${t`波动中位数`} ' + format(datum.medVol, '.2~%')`, as: 'label' },
              { calculate: 'width - 6', as: 'px' },
            ],
            mark: { type: 'text', align: 'right', baseline: 'bottom', dy: -4, opacity: 0.7 },
            encoding: {
              x: { field: 'px', type: 'quantitative', scale: null, axis: null },
              y: { field: 'medVol', type: 'quantitative' },
              text: { field: 'label', type: 'nominal' },
            },
          },
          // 四个角写象限名，浅色小字。
          corner('left', t`弱势高波动`, t`弱势低波动`),
          corner('right', t`强势高波动`, t`强势低波动`),
          // 联动组当前的品种：强调色光晕（Canvas 里没有 box-shadow，用大一圈的淡色点近似 --glow-orange）。
          {
            transform: [{ filter: 'datum.focused === 1' }, { calculate: "'accent'", as: 'hue' }],
            mark: { type: 'point', filled: true, size: 900, opacity: 0.2, strokeWidth: 0 },
            encoding: {
              x: { field: 'change', type: 'quantitative' },
              y: { field: 'volatility', type: 'quantitative' },
              color: tone('hue'),
            },
          },
          // 点：涨绿跌红，9px；联动组当前的品种画大一圈、描强调色边。
          {
            mark: { type: 'point', filled: true },
            encoding: {
              x: {
                field: 'change',
                type: 'quantitative',
                axis: { title: t`区间涨跌`, format: '.1~%', tickCount: 5 },
                scale: { padding: 28 },
              },
              y: {
                field: 'volatility',
                type: 'quantitative',
                axis: { title: t`每根波动`, format: '.2~%', tickCount: 5 },
                scale: { zero: false, nice: true, padding: 28 },
              },
              color: tone('side'),
              stroke: tone('ring'),
              strokeWidth: { condition: { test: 'datum.focused === 1', value: 2.5 }, value: 0 },
              size: { condition: { test: 'datum.focused === 1', value: 260 }, value: 81 },
              tooltip: [
                { field: 'symbol', type: 'nominal', title: t`品种` },
                fmt('last', t`最新价`, ',.6~g'),
                fmt('change', t`区间涨跌`, '+.2%'),
                fmt('volatility', t`每根波动`, '.2%'),
                fmt('maxDrawdown', t`最大回撤`, '.2%'),
              ],
            },
          },
          // 每个点旁边直接写名字：联动组当前的用强调色，其余退成浅灰。
          {
            mark: { type: 'text', align: 'left', baseline: 'middle', dx: 10, fontSize: 11 },
            encoding: {
              x: { field: 'change', type: 'quantitative' },
              y: { field: 'volatility', type: 'quantitative' },
              text: { field: 'name', type: 'nominal' },
              color: tone('labelTone'),
            },
          },
        ],
      },
      data: { rows: scored() },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`自选列表里每个品种一个点，按设置里的周期与根数现算；波动是每根收益的标准差，描橙边的是联动组当前的品种。`,
    },
  ],
}))

// 二、收益分布：最近收盘一根在近 N 根里排在哪。
/**
 * 每根收益一行，并带上整体的参照：均值 mean、标准差 sd、上涨占比 upShare、根数 n、最近收盘一根的标记 isLatest、
 * 最近收盘一根的百分位 pctile（0 到 100，比它小的占多少）、±1σ 的位置 lo / hi，以及收益分到哪一格（bin、bin_end、side）。
 * 窗口步骤不改行的顺序，所以最后一行就是最近收盘一根。
 */
const rets = {
  '@call': 'transform',
  args: {
    input: {
      '@call': 'closes',
      args: { symbol: { '@path': '/symbol' }, interval: { '@path': '/params/interval' }, count: { '@path': '/count' } },
    },
    steps: [
      // 最后一根还没收盘（刚开盘时收益几乎是 0，没有意义）：整个分布、分位、橙线都按已收盘的算，先把它去掉。
      { window: [{ op: 'max', field: 'i', as: 'lastRaw' }], frame: [null, null] },
      { filter: 'datum.i < datum.lastRaw' },
      { window: [{ op: 'lag', field: 'value', as: 'prev' }] },
      { calculate: 'datum.prev > 0 ? datum.value / datum.prev - 1 : null', as: 'ret' },
      { filter: 'isValid(datum.ret)' },
      { calculate: 'datum.ret > 0 ? 1 : 0', as: 'up' },
      {
        window: [
          { op: 'mean', field: 'ret', as: 'mean' },
          { op: 'stdev', field: 'ret', as: 'sd' },
          { op: 'mean', field: 'up', as: 'upShare' },
          { op: 'count', as: 'n' },
          { op: 'max', field: 'i', as: 'lastI' },
        ],
        frame: [null, null],
      },
      { window: [{ op: 'percent_rank', as: 'pr' }], sort: [{ field: 'ret', order: 'ascending' }] },
      { calculate: 'round(datum.pr * 100)', as: 'pctile' },
      { calculate: 'datum.i === datum.lastI ? 1 : 0', as: 'isLatest' },
      { calculate: 'datum.mean - datum.sd', as: 'lo' },
      { calculate: 'datum.mean + datum.sd', as: 'hi' },
      { bin: { maxbins: 30 }, field: 'ret', as: 'bin' },
      { calculate: "datum.bin >= 0 ? 'up' : 'down'", as: 'side' },
      // 最近收盘那一根所在的格：全饱和，只给这一格（极值）；其余格是点阵低饱和。
      { calculate: 'datum.isLatest === 1 ? datum.bin : null', as: 'latestBin' },
      { window: [{ op: 'max', field: 'latestBin', as: 'hotBin' }], frame: [null, null] },
      { calculate: 'datum.bin === datum.hotBin ? 1 : 0', as: 'hot' },
    ],
  },
}
/** 最近收盘一根那一行里的一列。 */
const latest = (column: string) => ({ '@call': 'field', args: { table: rets, column, row: -1 } })
const onlyLatest = { filter: 'datum.isLatest === 1' }
const sigmaEdges = { fold: ['lo', 'hi'], as: ['edge', 'at'] }

/** 分布的柱：binned 的 x、按格数个数；soft 的用规格给的点阵填充，否则按语义色全饱和。 */
const bar = (test: string, mark: Record<string, unknown>, soft: boolean) => ({
  transform: [{ filter: test }],
  mark: { type: 'bar', ...mark },
  encoding: {
    x: {
      field: 'bin',
      type: 'quantitative',
      bin: { binned: true },
      axis: { title: t`每根收益`, format: '.1~%', tickCount: 6 },
    },
    x2: { field: 'bin_end' },
    // stack: null：带颜色编码的柱默认进堆叠组，Vega-Lite 给组加了裁剪，二值化的柱 x 反着写会被整个裁掉
    y: { aggregate: 'count', type: 'quantitative', stack: null, axis: { title: t`根数`, tickMinStep: 1 } },
    ...(soft ? {} : { color: tone('side') }),
    tooltip: [
      fmt('bin', t`收益从`, '+.2%'),
      fmt('bin_end', t`到`, '+.2%'),
      { aggregate: 'count', type: 'quantitative', title: t`根数` },
    ],
  },
})

const returnHistogram = perLocale((): AnalysisDefinition => ({
  title: t`收益分布：当前在哪`,
  intent: 'distribution',
  dataModel: { params: { interval: 'H1' } },
  components: [
    { id: 'root', component: 'Column', children: ['headline', 'interval', 'plot', 'stats', 'note'] },
    {
      id: 'headline',
      component: 'Headline',
      parts: [
        {
          sentence: msg({ message: '最近收盘一根 {ret}，高于近 {n} 根里的 {pctile}%', context: 'headline' }),
          slots: {
            ret: { value: latest('ret'), format: 'percent', tone: 'auto' },
            n: { value: latest('n'), format: 'number', digits: 0 },
            pctile: { value: latest('pctile'), format: 'number', digits: 0 },
          },
        },
      ],
    },
    {
      id: 'interval',
      component: 'Select',
      label: t`周期`,
      value: { '@path': '/params/interval' },
      options: [
        { value: 'M5', label: t`5 分钟` },
        { value: 'M15', label: t`15 分钟` },
        { value: 'H1', label: t`1 小时` },
        { value: 'H4', label: t`4 小时` },
        { value: 'D', label: t`日线` },
      ],
    },
    {
      id: 'plot',
      component: 'Plot',
      label: t`联动品种每根收益的分布：涨跌分色，标出 0、最近收盘一根和正负一个标准差`,
      spec: {
        data: { name: 'rets' },
        height: 240,
        padding: { left: 8, right: 16, top: 34, bottom: 8 },
        layer: [
          // 柱：点阵低饱和（dotUp / dotDown，plot-dots.ts），涨跌分两层；最近收盘那一格是全饱和实色（语义色 tone）。
          bar("datum.hot === 0 && datum.side === 'up'", { fill: { expr: 'dotUp' } }, true),
          bar("datum.hot === 0 && datum.side === 'down'", { fill: { expr: 'dotDown' } }, true),
          bar('datum.hot === 1', {}, false),
          // 0 线；均值左右各一条 ±1σ 虚线，线上方写 ±1σ
          zeroLine,
          {
            transform: [onlyLatest, sigmaEdges],
            mark: { type: 'rule', opacity: 0.7 },
            encoding: { x: { field: 'at', type: 'quantitative' } },
          },
          {
            transform: [onlyLatest, sigmaEdges],
            mark: { type: 'text', baseline: 'bottom', y: -6, fontSize: 10, opacity: 0.8 },
            encoding: { x: { field: 'at', type: 'quantitative' }, text: { value: '±1σ' } },
          },
          // 最近收盘一根：强调色竖线（画在最上层，跟 0 线重合也看得见），上方写「最近收盘」和它的收益
          {
            transform: [onlyLatest, { calculate: "'accent'", as: 'hue' }],
            mark: { type: 'rule', strokeWidth: 2, strokeDash: [] },
            encoding: { x: { field: 'ret', type: 'quantitative' }, color: tone('hue') },
          },
          {
            transform: [
              onlyLatest,
              { calculate: "'accent'", as: 'hue' },
              { calculate: `'${t`最近收盘`} ' + format(datum.ret, '+.2%')`, as: 'label' },
            ],
            mark: { type: 'text', baseline: 'bottom', y: -20, fontSize: 11 },
            encoding: {
              x: { field: 'ret', type: 'quantitative' },
              text: { field: 'label', type: 'nominal' },
              color: tone('hue'),
            },
          },
        ],
      },
      data: { rets },
    },
    { id: 'stats', component: 'Row', children: ['mean', 'sd', 'upShare'] },
    { id: 'mean', component: 'Readout', label: t`均值`, format: 'percent', digits: 3, value: latest('mean') },
    {
      id: 'sd',
      component: 'Readout',
      label: t`σ（每根收益的标准差）`,
      format: 'percent',
      digits: 3,
      signed: false,
      value: latest('sd'),
    },
    {
      id: 'upShare',
      component: 'Readout',
      label: t`上涨占比`,
      format: 'percent',
      digits: 1,
      signed: false,
      value: latest('upShare'),
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`联动品种最近若干根 K 线的收盘价算出每根收益，分 30 格数个数；百分位是比最近收盘一根小的收益占其余的多少；还没收盘的那根不算。根数在面板设置里，周期在上面选。`,
    },
  ],
}))

// 三、仓位计算器：按止损算仓位，再把风险说清楚——止损多远、1R / 2R / 3R 目标价在哪、杠杆有多大。
/** 一行输入，按名字读 /params 里的四个数。入场价等于止损价时算不出，值是空的。入场价大于止损价是做多，反之做空；1R 是入场到止损的距离。 */
const sizingTable = () => ({
  '@call': 'transform',
  args: {
    input: [{ ok: 1 }],
    params: { '@path': '/params' },
    steps: [
      { calculate: 'entry', as: 'entry' },
      { calculate: 'stop', as: 'stop' },
      { calculate: 'abs(entry - stop)', as: 'distance' },
      { calculate: 'entry > stop ? 1 : -1', as: 'dir' },
      { calculate: 'datum.distance > 0 ? equity * risk / 100 : null', as: 'riskAmount' },
      { calculate: 'datum.distance > 0 ? datum.riskAmount / datum.distance : null', as: 'size' },
      { calculate: 'datum.distance > 0 ? datum.size * entry : null', as: 'notional' },
      { calculate: 'datum.distance > 0 && entry > 0 ? datum.distance / entry : null', as: 'stopPct' },
      { calculate: 'datum.distance > 0 && equity > 0 ? datum.notional / equity : null', as: 'leverage' },
      { calculate: 'datum.distance > 0 ? entry + datum.dir * datum.distance : null', as: 'r1' },
      { calculate: 'datum.distance > 0 ? entry + datum.dir * datum.distance * 2 : null', as: 'r2' },
      { calculate: 'datum.distance > 0 ? entry + datum.dir * datum.distance * 3 : null', as: 'r3' },
      {
        calculate: `datum.leverage > 1 ? '${t`杠杆`} ' + round(datum.leverage * 10) / 10 + '×' : ''`,
        as: 'warning',
      },
    ],
  },
})
const sizing = (column: string) => ({ '@call': 'field', args: { column, table: sizingTable() } })

/** 价位条上的五个价位（一行摊成五行）：名字、价格、颜色、离入场价多远。 */
const levels = () => [
  { fold: ['stop', 'entry', 'r1', 'r2', 'r3'], as: ['level', 'price'] },
  {
    calculate: `datum.level === 'stop' ? '${t`止损`}' : datum.level === 'entry' ? '${t`入场`}' : datum.level === 'r1' ? '1R' : datum.level === 'r2' ? '2R' : '3R'`,
    as: 'name',
  },
  { calculate: "datum.level === 'stop' ? 'down' : datum.level === 'entry' ? 'accent' : 'up'", as: 'hue' },
  { calculate: "format(datum.price, ',.6~g')", as: 'priceText' },
  { calculate: 'datum.entry > 0 ? (datum.price - datum.entry) / datum.entry : null', as: 'away' },
]
const BAR_Y = 48
const segment = (hue: 'down' | 'up', from: string, to: string, first: boolean) => ({
  transform: [{ calculate: `'${hue}'`, as: 'hue' }],
  // 一段价位条是「面」：10px 粗、4 实 2 空的点阵（同 Meter 的填充条），低饱和的涨跌色；全饱和只给下面的价位点。
  mark: { type: 'rule', strokeWidth: 10, strokeCap: 'butt', strokeDash: [4, 2] },
  encoding: {
    x: {
      field: from,
      type: 'quantitative',
      axis: null,
      ...(first ? { scale: { zero: false, padding: 36 } } : {}),
    },
    x2: { field: to },
    y: { value: BAR_Y },
    color: softTone('hue'),
  },
})
const atLevel = (mark: Record<string, unknown>, encoding: Record<string, unknown>) => ({
  transform: levels(),
  mark,
  encoding: { x: { field: 'price', type: 'quantitative', axis: null }, ...encoding },
})

const positionCalculator = perLocale((): AnalysisDefinition => ({
  title: t`仓位计算器`,
  dataModel: { params: { equity: 10000, risk: 1, entry: 100, stop: 95 } },
  components: [
    {
      id: 'root',
      component: 'Column',
      children: ['headline', 'warning', 'inputs', 'outputs', 'targets', 'plot', 'note'],
    },
    {
      id: 'headline',
      component: 'Headline',
      parts: [
        {
          sentence: msg({ message: '可开 {size}，名义 {notional}，占权益 {leverage}', context: 'headline' }),
          slots: {
            size: { value: sizing('size'), format: 'number', digits: 4 },
            notional: { value: sizing('notional'), format: 'number', digits: 2 },
            leverage: { value: sizing('leverage'), format: 'percent', digits: 1, signed: false },
          },
        },
      ],
    },
    { id: 'warning', component: 'Badge', tone: 'warn', text: sizing('warning') },
    { id: 'inputs', component: 'Row', children: ['equity', 'risk', 'entry', 'stop'] },
    {
      id: 'equity',
      component: 'NumberInput',
      label: t`账户权益`,
      unit: 'USDT',
      min: 0,
      step: 100,
      value: { '@path': '/params/equity' },
    },
    {
      id: 'risk',
      component: 'NumberInput',
      label: t`风险比例`,
      unit: '%',
      min: 0,
      max: 100,
      step: 0.1,
      value: { '@path': '/params/risk' },
    },
    {
      id: 'entry',
      component: 'NumberInput',
      label: t`入场价`,
      min: 0,
      step: 0.5,
      value: { '@path': '/params/entry' },
    },
    { id: 'stop', component: 'NumberInput', label: t`止损价`, min: 0, step: 0.5, value: { '@path': '/params/stop' } },
    { id: 'outputs', component: 'Row', children: ['size', 'riskAmount', 'notional', 'stopPct'] },
    {
      id: 'size',
      component: 'Readout',
      label: t`仓位数量`,
      size: 'lg',
      format: 'number',
      digits: 4,
      signed: false,
      value: sizing('size'),
    },
    {
      id: 'riskAmount',
      component: 'Readout',
      label: t`风险金额（USDT）`,
      format: 'number',
      digits: 2,
      signed: false,
      value: sizing('riskAmount'),
    },
    {
      id: 'notional',
      component: 'Readout',
      label: t`名义价值（USDT）`,
      format: 'number',
      digits: 2,
      signed: false,
      value: sizing('notional'),
    },
    {
      id: 'stopPct',
      component: 'Readout',
      label: t`止损距离`,
      format: 'percent',
      digits: 2,
      signed: false,
      value: sizing('stopPct'),
    },
    { id: 'targets', component: 'Row', children: ['r1', 'r2', 'r3'] },
    {
      id: 'r1',
      component: 'Readout',
      label: t`1R 目标价`,
      format: 'price',
      signed: false,
      value: sizing('r1'),
    },
    {
      id: 'r2',
      component: 'Readout',
      label: t`2R 目标价`,
      format: 'price',
      signed: false,
      value: sizing('r2'),
    },
    {
      id: 'r3',
      component: 'Readout',
      label: t`3R 目标价`,
      format: 'price',
      signed: false,
      value: sizing('r3'),
    },
    {
      id: 'plot',
      component: 'Plot',
      label: t`止损、入场、1R、2R、3R 五个价位在同一根价格轴上：止损到入场是亏的一段，入场到 3R 是赚的一段`,
      spec: {
        data: { name: 'levels' },
        height: 96,
        padding: { left: 24, right: 24, top: 4, bottom: 4 },
        // 条用低饱和色阶、点与字用全饱和：两个色阶各用各的
        resolve: { scale: { color: 'independent' } },
        layer: [
          segment('down', 'stop', 'entry', true),
          segment('up', 'entry', 'r3', false),
          // 入场价的光晕
          {
            transform: [...levels(), { filter: "datum.level === 'entry'" }],
            mark: { type: 'point', filled: true, size: 800, opacity: 0.2, strokeWidth: 0 },
            encoding: {
              x: { field: 'price', type: 'quantitative', axis: null },
              y: { value: BAR_Y },
              color: tone('hue'),
            },
          },
          atLevel(
            { type: 'point', filled: true, size: 110 },
            {
              y: { value: BAR_Y },
              color: tone('hue'),
              tooltip: [
                { field: 'name', type: 'nominal', title: t`价位` },
                { field: 'priceText', type: 'nominal', title: t`价格` },
                fmt('away', t`离入场价`, '+.2%'),
              ],
            },
          ),
          atLevel(
            { type: 'text', baseline: 'bottom', fontSize: 11 },
            { y: { value: BAR_Y - 14 }, text: { field: 'name', type: 'nominal' }, color: tone('hue') },
          ),
          atLevel(
            { type: 'text', baseline: 'top', fontSize: 11 },
            { y: { value: BAR_Y + 14 }, text: { field: 'priceText', type: 'nominal' } },
          ),
        ],
      },
      data: { levels: sizingTable() },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`仓位数量 = 账户权益 × 风险比例 ÷ |入场价 − 止损价|；入场价高于止损价按做多算，反之做空；1R 是入场价到止损价的距离。入场价等于止损价时算不出，读数显示「—」。`,
    },
  ],
}))

/** 时段统计（#2153）：联动品种最近一段 K 线覆盖的交易日里，六个问题各发生的频率，带样本数与 95% 区间。 */
const sessionStatsTool = perLocale((): AnalysisDefinition => ({
  title: t`时段统计`,
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      columns: [
        { key: 'question', label: t`问题`, format: 'text' },
        { key: 'n', label: t`样本天数`, format: 'number', digits: 0, signed: false },
        { key: 'hits', label: t`命中天数`, format: 'number', digits: 0, signed: false },
        { key: 'rate', label: t`命中率`, format: 'percent', signed: false },
        { key: 'low', label: t`区间下限`, format: 'percent', signed: false },
        { key: 'high', label: t`区间上限`, format: 'percent', signed: false },
        { key: 'older', label: t`较早一半`, format: 'percent', signed: false },
        { key: 'newer', label: t`较晚一半`, format: 'percent', signed: false },
        { key: 'note', label: t`说明`, format: 'text' },
      ],
      rows: {
        '@call': 'sessionStats',
        args: { symbol: { '@path': '/symbol' }, interval: { '@path': '/interval' }, count: { '@path': '/count' } },
      },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`这是这段 K 线里的历史频率，不是预测；区间是 95% 的 Wilson 区间，样本越少越宽；条件是看过数据才挑的话，会高估找到的东西。要小时线或日线，一天按 UTC 日历日分。较早与较晚一半各要至少 10 天才显示。`,
    },
  ],
}))

// A 股看板的三个稿件格（#1802）：Agent 写、逐句带来源、人接受才生效。看板里画专门的格子体；万一单独放进分析组件面板，
// 只画一句说明（定义是给这种情形的，不取数）。
const BRIEF_INFO: Record<BriefModule, { name: () => string; description: () => string }> = {
  morning: {
    name: () => t`早报`,
    description: () => t`盘前由 Agent 用前一交易日的数据写：盘面、题材与梯队、开盘看什么；每句带来源，人接受才生效`,
  },
  recap: {
    name: () => t`复盘总结`,
    description: () => t`收盘后由 Agent 用当天的数据写：一句话总结、情绪与接力、题材与梯队；每句带来源，人接受才生效`,
  },
  nextDay: {
    name: () => t`明日验证`,
    description: () => t`收盘后写下明天要验证的条件，第二天收盘后对着真实数据逐条判对错；开盘后才接受的不计战绩`,
  },
}
const briefDefinition = (module: BriefModule): AnalysisDefinition => ({
  title: BRIEF_INFO[module].name(),
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['what'] },
    {
      id: 'what',
      component: 'Text',
      variant: 'note',
      text: t`这个模块只在 A 股看板里用：在「新建 › 从模板新建」里开一块 A 股看板。`,
    },
  ],
})
const BRIEF_BUILT_INS: readonly BuiltInTool[] = Object.entries(BRIEF_TOOLS).map(([id, module]) => {
  const definition = perLocale(() => briefDefinition(module))
  return {
    id,
    get name() {
      return BRIEF_INFO[module].name()
    },
    get description() {
      return BRIEF_INFO[module].description()
    },
    get definition() {
      return definition()
    },
    brief: module,
  }
})

// 看板的「网页」格（#2746）：嵌一个 https 网页，只做参考（决策记录 0040）。没有数据集、不取数，告警、纪律规则与 Agent 的数据接口都读不到它；
// 看板里画专门的格子体（panels/analysis/WebPageTile），万一单独放进分析组件面板，只画一句说明。
const webPageDefinition = perLocale((): AnalysisDefinition => ({
  title: t`网页`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['what'] },
    {
      id: 'what',
      component: 'Text',
      variant: 'note',
      text: t`网页格只在看板里用：编辑布局，在组件库里添加「网页」。`,
    },
  ],
}))
const WEB_PAGE_BUILT_IN: BuiltInTool = {
  id: WEB_PAGE_TOOL,
  get name() {
    return t`网页`
  },
  get description() {
    return t`嵌一个 https 网页，只做参考：网址可带联动品种的代码，告警、纪律规则与 Agent 都不读它`
  },
  get definition() {
    return webPageDefinition()
  },
  web: true,
}

// 看板的「监控通知」格（TSP D12）：格子体在 panels/analysis/MonitorTile，单放进分析组件面板时只画一句说明。
const monitorDefinition = perLocale((): AnalysisDefinition => ({
  title: t`监控通知`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['what'] },
    {
      id: 'what',
      component: 'Text',
      variant: 'note',
      text: t`监控通知格只在看板里用：编辑布局，在组件库里添加「监控通知」。`,
    },
  ],
}))
const MONITOR_BUILT_IN: BuiltInTool = {
  id: MONITOR_TOOL,
  get name() {
    return t`监控通知`
  },
  get description() {
    return t`今天的价格告警触发与 A 股异动（涨停、炸板、回封、拉升、板块异动），同票同类合并计次，按类型筛，点一行联动品种`
  },
  get definition() {
    return monitorDefinition()
  },
  monitor: true,
}

/** 稿件格的名字（对话里的稿件卡写「放进了哪一格」）。 */
export const briefToolName = (module: BriefModule): string => BRIEF_INFO[module].name()

export const BUILT_IN_TOOLS: readonly BuiltInTool[] = [
  {
    id: 'returns-volatility',
    get name() {
      return t`收益与波动`
    },
    get description() {
      return t`联动品种的最新价、涨跌、波动、最大回撤，收盘价走势与收益分布`
    },
    get definition() {
      return returnsAndVolatility()
    },
  },
  {
    id: 'watchlist-risk',
    get name() {
      return t`自选的波动与回撤`
    },
    get description() {
      return t`自选列表里每个品种的涨跌、波动、最大回撤，点一行联动`
    },
    get definition() {
      return watchlistRisk()
    },
  },
  {
    id: 'watchlist-peers',
    get name() {
      return t`同业对比 · A2UI`
    },
    get description() {
      return t`当前品种与自选同业的涨跌、波动、回撤及中位数`
    },
    get definition() {
      return watchlistPeers()
    },
  },
  {
    id: 'watchlist-scatter',
    get name() {
      return t`强弱象限`
    },
    get description() {
      return t`自选列表里每个品种的区间涨跌对每根波动，分出强弱与高低四个象限，结论行写谁领涨、谁波动最大`
    },
    get definition() {
      return watchlistScatter()
    },
  },
  {
    id: 'return-histogram',
    get name() {
      return t`收益分布：当前在哪`
    },
    get description() {
      return t`联动品种每根收益的分布，标出最近收盘一根排在哪、正负一个标准差，周期可以在工具里切`
    },
    get definition() {
      return returnHistogram()
    },
  },
  {
    id: 'position-calculator',
    get name() {
      return t`仓位计算器`
    },
    get description() {
      return t`按账户权益、风险比例、入场价和止损价算仓位数量，并写出止损距离、1R / 2R / 3R 目标价与杠杆，不需要行情`
    },
    get definition() {
      return positionCalculator()
    },
  },
  {
    id: 'session-stats',
    get name() {
      return t`时段统计`
    },
    get description() {
      return t`联动品种的缺口回补、前日高低突破、当天收阳等，在这段 K 线覆盖的交易日里发生的频率，带样本数与 95% 区间`
    },
    get definition() {
      return sessionStatsTool()
    },
  },
  {
    id: 'cn-snapshot-peers',
    get name() {
      return t`A 股横向对比 · A2UI`
    },
    get description() {
      return t`A 股行情快照，比较涨跌幅、换手率和量比`
    },
    get definition() {
      return snapshotPeers()
    },
  },
  ...ashareTools,
  ...BRIEF_BUILT_INS,
  WEB_PAGE_BUILT_IN,
  MONITOR_BUILT_IN,
  // 还没接数据源的 A 股模块（cn-pending.ts）：只在内置看板里出现，不进组件库与工具下拉。
  ...ashareWaitingTools,
]

// ---- 我的工具（决策记录 0030 第 2 条，#445）----
// 从一份内置工具（或另一份我的工具）复制出来的定义，存在个人偏好里（跟账户走，不属于哪个工作区）。改参数就是改这份定义数据模型里的
// 默认值，加上面板的周期与根数的默认值；不做可视化的组件编辑器。面板的 tool 设置里存它的 id（my-…），面板按 id 从偏好里取。

export const MAX_MY_TOOLS = 50
export const MAX_MY_TOOL_NAME = 64
const MY_TOOL_ID = /^my-[a-z0-9]{4,24}$/
const INTERVAL = /^[A-Za-z0-9]{1,8}$/
export const MIN_COUNT = 20
export const MAX_COUNT = 2000
/** 数据模型里由宿主写的几项（见上）：不在「参数」里改。 */
export const HOST_KEYS: readonly string[] = ['symbol', 'watchlist', 'interval', 'count']

export type MyTool = {
  id: string
  /** 创建时那种语言的名字（读不出 copy 标记时的兜底）；显示用 myToolName。 */
  name: string
  /** 面板选上这份工具时带上的周期与根数。 */
  interval: string
  count: number
  definition: AnalysisDefinition
  /** 复制时起的名字（「X 的副本」）：自动起的，显示时按当前语言翻；改过名就没有这个标记（同 workspace 的 autoName）。 */
  copy?: CopyMark
}

/** 复制的来源：内置工具（存 id，名字随语言变）或我的工具（存当时的名字，那是用户写的话，不翻）；n 是第几份（从 2 起，第一份是 1）。 */
export type CopyMark = { of: { builtIn: string } | { text: string }; n: number }

/** 复制时存的兜底名字（创建时那种语言）：「X 的副本」「X 的副本 3」。 */
const storedCopyName = (base: string, n: number) => (n > 1 ? `${base} ${t`的副本`} ${n}` : `${base} ${t`的副本`}`)

/** 「X 的副本」「X 的副本 3」：newdata 标记，显示时按当前语言翻。 */
// 对象式 msg 的 values 编译时会丢，所以把值补在描述符上（renderProblem 按 values 填）。
const copyName = (base: string, n: number): Problem =>
  n > 1
    ? { ...msg({ message: '{base} 的副本 {n}', context: 'newdata' }), values: { base, n } }
    : { ...msg({ message: '{base} 的副本', context: 'newdata' }), values: { base } }

/** 我的工具显示的名字：有复制标记的按当前语言现翻，没有就是存的名字。 */
export function myToolName(tool: MyTool, i18nInstance: I18n = i18n): string {
  if (!tool.copy) return tool.name
  const of = tool.copy.of
  const base = 'builtIn' in of ? (BUILT_IN_TOOLS.find((item) => item.id === of.builtIn)?.name ?? tool.name) : of.text
  return renderProblem(copyName(base, tool.copy.n), i18nInstance)
}

export const isMyToolId = (value: unknown): value is string => typeof value === 'string' && MY_TOOL_ID.test(value)

/** 数据模型里可以改的参数：字符串或数字，不含宿主写的几项。 */
export const toolParams = (definition: AnalysisDefinition): [key: string, value: string | number][] =>
  Object.entries(definition.dataModel ?? {}).filter(
    (entry): entry is [string, string | number] =>
      !HOST_KEYS.includes(entry[0]) &&
      (typeof entry[1] === 'string' || (typeof entry[1] === 'number' && Number.isFinite(entry[1]))),
  )

const trimmed = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= MAX_MY_TOOL_NAME ? value.trim() : null
const validCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_COUNT && value <= MAX_COUNT

const decodeCopy = (value: unknown): CopyMark | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const { of, n } = value as { of?: unknown; n?: unknown }
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return undefined
  if (typeof of !== 'object' || of === null) return undefined
  const from = of as { builtIn?: unknown; text?: unknown }
  if (typeof from.builtIn === 'string') return { of: { builtIn: from.builtIn }, n }
  if (typeof from.text === 'string' && from.text) return { of: { text: from.text }, n }
  return undefined
}

export function decodeMyTools(value: unknown): MyTool[] {
  if (!Array.isArray(value)) return []
  const out: MyTool[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const raw = item as Record<string, unknown>
    const name = trimmed(raw.name)
    const check = checkDefinition(raw.definition)
    if (!isMyToolId(raw.id) || !name || !check.ok) continue
    if (typeof raw.interval !== 'string' || !INTERVAL.test(raw.interval) || !validCount(raw.count)) continue
    if (out.some((tool) => tool.id === raw.id)) continue
    const copy = decodeCopy(raw.copy)
    out.push({
      id: raw.id,
      name,
      interval: raw.interval,
      count: raw.count,
      definition: check.definition,
      ...(copy ? { copy } : {}),
    })
    if (out.length >= MAX_MY_TOOLS) break
  }
  return out
}

export type MyToolAction =
  /** 从内置工具或另一份我的工具复制；周期与根数不给就用面板默认的 H1 与 200。 */
  | { type: 'copy'; from: string; name?: string; interval?: string; count?: number }
  | { type: 'rename'; id: string; name: string }
  /** 改参数：周期、根数的默认值，数据模型里的参数（只能改已经有的键，类型不变）。 */
  | { type: 'params'; id: string; interval?: string; count?: number; model?: Record<string, string | number> }
  | { type: 'delete'; id: string }

export type MyToolResult = { ok: true; id?: string; message?: string } | { ok: false; message: string }

const nameTaken = (list: readonly MyTool[], name: string, except?: string) =>
  list.some((tool) => tool.id !== except && tool.name.toLowerCase() === name.toLowerCase())

/** 唯一修改入口：吃当前清单和动作，吐新清单（失败时原样返回同一个数组）和结果。 */
export function applyMyToolAction(
  list: readonly MyTool[],
  action: MyToolAction,
  newId: () => string,
): { list: MyTool[]; result: MyToolResult } {
  const fail = (message: string) => ({ list: list as MyTool[], result: { ok: false, message } as MyToolResult })
  if (typeof action !== 'object' || action === null) return fail(t`动作不合法`)
  if (action.type === 'copy') {
    const source =
      BUILT_IN_TOOLS.find((tool) => tool.id === action.from) ?? list.find((tool) => tool.id === action.from)
    if (!source) return fail(t`没有这份工具`)
    if (list.length >= MAX_MY_TOOLS) return fail(plural(MAX_MY_TOOLS, { other: '我的工具满了（最多 # 份），先删几份' }))
    const interval = action.interval ?? ('interval' in source ? source.interval : 'H1')
    const count = action.count ?? ('count' in source ? source.count : 200)
    if (!INTERVAL.test(interval) || !validCount(count))
      return fail(t`周期不合法，或根数不在 ${MIN_COUNT} 到 ${MAX_COUNT}`)
    // 自动起的名字存一份创建时的兜底（读不出标记时用），显示时由 copy 标记按当前语言重翻；用户自己起的名字不打标记。
    const auto = action.name === undefined
    let n = 1
    let name = auto ? storedCopyName(source.name, n) : trimmed(action.name)
    if (!name) return fail(plural(MAX_MY_TOOL_NAME, { other: '名字要 1 到 # 个字' }))
    if (auto)
      while (nameTaken(list, name)) {
        n += 1
        name = storedCopyName(source.name, n)
      }
    else if (nameTaken(list, name)) return fail(t`已经有叫「${name}」的工具`)
    const id = `my-${newId()}`
    if (!isMyToolId(id)) return fail(t`新工具的编号不合法`)
    const definition = { ...structuredClone(source.definition), title: name }
    // 复制的复制沿用原来的来源标记，名字才会随语言变；只有用户自己起名的我的工具才按名字存文字。
    const of: CopyMark['of'] =
      ('copy' in source && source.copy ? source.copy.of : undefined) ??
      (BUILT_IN_TOOLS.some((tool) => tool.id === action.from) ? { builtIn: action.from } : { text: source.name })
    return {
      list: [...list, { id, name, interval, count, definition, ...(auto ? { copy: { of, n } } : {}) }],
      result: { ok: true, id, message: t`已复制为「${name}」` },
    }
  }
  const found = list.find((tool) => tool.id === action.id)
  if (!found) return fail(t`没有这份我的工具`)
  if (action.type === 'delete')
    return { list: list.filter((tool) => tool !== found), result: { ok: true, message: t`已删「${found.name}」` } }
  if (action.type === 'rename') {
    const name = trimmed(action.name)
    if (!name) return fail(plural(MAX_MY_TOOL_NAME, { other: '名字要 1 到 # 个字' }))
    if (nameTaken(list, name, found.id)) return fail(t`已经有叫「${name}」的工具`)
    const next: MyTool = { ...found, name, definition: { ...found.definition, title: name } }
    delete next.copy
    return {
      list: list.map((tool) => (tool === found ? next : tool)),
      result: { ok: true, message: t`已改名为「${name}」` },
    }
  }
  if (action.type !== 'params') return fail(t`动作不合法`)
  const interval = action.interval ?? found.interval
  const count = action.count ?? found.count
  if (!INTERVAL.test(interval) || !validCount(count))
    return fail(t`周期不合法，或根数不在 ${MIN_COUNT} 到 ${MAX_COUNT}`)
  const model: Record<string, unknown> = { ...found.definition.dataModel }
  for (const [key, value] of Object.entries(action.model ?? {})) {
    const current = model[key]
    if (HOST_KEYS.includes(key) || (typeof current !== 'string' && typeof current !== 'number'))
      return fail(t`参数「${key}」不存在`)
    if (typeof value !== typeof current || (typeof value === 'number' && !Number.isFinite(value)))
      return fail(typeof current === 'number' ? t`参数「${key}」要是数字` : t`参数「${key}」要是文字`)
    model[key] = value
  }
  const definition = { ...found.definition, ...(Object.keys(model).length ? { dataModel: model } : {}) }
  const check = checkDefinition(definition)
  if (!check.ok)
    return fail(
      check.problems.map((problem) => renderProblem(problem, i18n)).join(t({ message: '；', context: 'separator' })),
    )
  const next = { ...found, interval, count, definition: check.definition }
  return { list: list.map((tool) => (tool === found ? next : tool)), result: { ok: true, message: t`已改参数` } }
}

export const builtInTool = (id: unknown): BuiltInTool =>
  BUILT_IN_TOOLS.find((tool) => tool.id === id) ?? BUILT_IN_TOOLS[0]

/**
 * 换成一份内置工具时写进面板的设置，按顺序套：先清掉存的定义与参数，再选工具。不清的话 activeTool 认存的定义，
 * 旧参数也盖过新工具的默认值（新面板会从默认模板带来它们）。工具条的选择器与目录里的工具入口共用这一份。
 */
export const builtInToolSettings = (id: string): Record<string, string> => ({
  // board 清掉：分析面板的默认模板可能存着一张看板，显式选了一份工具就不该还是那张看板（审查意见，#1773）。
  board: '',
  definition: '',
  params: '',
  // 换画法（analysis/view-switch.ts）按工具编号存，换了工具就清掉。
  views: '',
  tool: id,
})

/**
 * 面板现在用哪份工具：设置里存了定义（对话里 Agent 交、人点了「放到工作区」的，#182）就用它，否则用选的内置工具。
 * 存的定义坏了（手改过存档）不回退到内置工具，problems 写原因，面板照实说。
 */
export type ActiveTool = {
  /** 设置里存的定义（Agent 给的，不是内置工具）。 */
  custom: boolean
  /** 选的是「我的工具」（个人偏好里的）。 */
  mine: boolean
  name: string
  description: string
  definition: AnalysisDefinition | null
  problems: readonly Problem[]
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

export function activeTool(
  tool: unknown,
  definition: unknown,
  mine: readonly MyTool[] = [],
  pages: readonly UserPage[] = [],
): ActiveTool {
  if (typeof definition === 'string' && definition) {
    const check = parseDefinition(definition)
    if (!check.ok)
      return {
        custom: true,
        mine: false,
        name: t`工具定义不合规`,
        description: t`存下的工具定义不合规`,
        definition: null,
        problems: check.problems,
        keys: new Set(),
        feed: false,
        datasets: new Set(),
      }
    const { definition: parsed } = check
    return {
      custom: true,
      mine: false,
      name: parsed.title,
      description: t`Agent 给的工具`,
      definition: parsed,
      problems: [],
      keys: boundKeys(parsed),
      feed: usesFeed(parsed),
      datasets: boundDatasets(parsed),
    }
  }
  if (isMyToolId(tool)) {
    const own = mine.find((item) => item.id === tool)
    // 我的工具被删了：不悄悄换成内置的第一份，照实说
    if (!own)
      return {
        custom: false,
        mine: true,
        name: t`这份我的工具已经删了`,
        description: t`这份我的工具已经删了`,
        definition: null,
        problems: [msg`这份「我的工具」已经删了；在工具条上换一份`],
        keys: new Set(),
        feed: false,
        datasets: new Set(),
      }
    return {
      custom: false,
      mine: true,
      name: myToolName(own),
      description: t`我的工具`,
      definition: own.definition,
      problems: [],
      keys: boundKeys(own.definition),
      feed: usesFeed(own.definition),
      datasets: boundDatasets(own.definition),
    }
  }
  if (isPackToolKey(tool)) {
    // 扩展登记的工具（#2058）：找不到就照实说包卸载了、不再带它，或还没取到，不悄悄换成内置的第一份。
    const found = packToolByKey(tool)
    const empty = { custom: false, mine: false, keys: new Set<string>(), feed: false, datasets: new Set<string>() }
    if (!found)
      return {
        ...empty,
        name: parsePackToolKey(tool)?.id ?? String(tool),
        description: t`扩展工具`,
        definition: null,
        problems: [missingToolProblem(tool) ?? msg`正在取扩展登记的工具…`],
      }
    if (!found.definition)
      return { ...empty, name: found.name, description: found.description, definition: null, problems: found.problems }
    return {
      ...empty,
      name: found.name,
      description: found.description,
      definition: found.definition,
      problems: [],
      keys: boundKeys(found.definition),
      feed: usesFeed(found.definition),
      datasets: boundDatasets(found.definition),
    }
  }
  const pageId = typeof definition === 'string' && definition ? null : pageIdOf(tool)
  if (pageId) {
    // 自建分析页（#2783）：不是 A2UI 的定义，面板另走 PageBody 画（panels/analysis/PageBody.tsx）；这里只给工具条写名字。
    const page = pages.find((item) => item.id === pageId)
    return {
      custom: false,
      mine: false,
      name: page?.definition.name ?? t`这张自建页面已经删了`,
      description: t`自建页面`,
      definition: null,
      problems: page ? [] : [msg`这张自建页面已经删了；在工具条上换一份`],
      keys: new Set(),
      feed: false,
      datasets: new Set(page?.definition.dataset ? [page.definition.dataset] : []),
    }
  }
  // 存档里写了一个不在内置表里的工具名（例：经济日历搬进扩展包前存的 economic-calendar）：不悄悄落到第一份，照实说（不保留兼容层）。
  if (typeof tool === 'string' && tool !== '' && !BUILT_IN_TOOLS.some((item) => item.id === tool))
    return {
      custom: false,
      mine: false,
      name: tool,
      description: t`工具不存在`,
      definition: null,
      problems: [msg`工具不存在：${tool}；在工具条上换一份`],
      keys: new Set(),
      feed: false,
      datasets: new Set(),
    }
  const builtInOne = builtInTool(tool)
  return {
    custom: false,
    mine: false,
    name: builtInOne.name,
    description: builtInOne.description,
    definition: builtInOne.definition,
    problems: [],
    keys: boundKeys(builtInOne.definition),
    feed: usesFeed(builtInOne.definition),
    datasets: boundDatasets(builtInOne.definition),
  }
}
