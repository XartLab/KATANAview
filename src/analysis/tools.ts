// SPDX-License-Identifier: AGPL-3.0-only
import { boundCalls, boundDatasets, boundKeys, parseDefinition, type AnalysisDefinition } from './definition'
import { economicCalendarTool } from './economic-calendar'

// 内置的分析工具：分析组件面板里直接能选的几份定义。跟 Agent 给的一样只用目录里的组件与函数，数都由平台函数现算。
// 参数从数据模型里取，由面板写（AnalysisSurface 的 data）：
// - /symbol：面板所在联动组的品种
// - /watchlist：面板选的自选列表里的品种
// - /interval、/count：面板设置里的周期与根数
// - /params/<名字>：工具自己的输入控件的值（决策记录 0039）；默认值写在定义的 dataModel.params 里，改过的值跟着面板设置存
// - /sector、/tradeDate：联动组的板块与交易日（#444）；没选时板块是空串、交易日是 null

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
const scored = {
  call: 'transform',
  args: {
    input: {
      call: 'stats',
      args: { symbols: { path: '/watchlist' }, interval: { path: '/interval' }, count: { path: '/count' } },
    },
    params: { focus: { path: '/symbol' } },
    steps: [
      { filter: 'isValid(datum.change) && isValid(datum.volatility)' },
      {
        calculate:
          "indexof(datum.symbol, '@') > 0 ? substring(datum.symbol, 0, indexof(datum.symbol, '@')) : datum.symbol",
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
      { calculate: "datum.leaderVolRank === 1 ? '波动也最大' : datum.name + ' 波动最大'", as: 'volLead' },
    ],
  },
}
/** 排名第一的那一行里的一列（结论句用）。 */
const leader = (rank: 'gainRank' | 'volRank', column: string) => ({
  call: 'field',
  args: {
    column,
    table: { call: 'transform', args: { input: scored, steps: [{ filter: `datum.${rank} === 1` }] } },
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

const watchlistScatter: AnalysisDefinition = {
  title: '强弱象限',
  dataModel: { symbol: '' },
  components: [
    { id: 'root', component: 'Column', children: ['headline', 'plot', 'note'] },
    {
      id: 'headline',
      component: 'Headline',
      parts: [
        { value: leader('gainRank', 'name'), format: 'text' },
        ' 领涨 ',
        { value: leader('gainRank', 'change'), format: 'percent', tone: 'auto' },
        '，',
        { value: leader('volRank', 'volLead'), format: 'text' },
        ' ',
        { value: leader('volRank', 'volatility'), format: 'percent', signed: false },
      ],
    },
    {
      id: 'plot',
      component: 'Plot',
      label: '自选里每个品种的区间涨跌对每根波动：右边是涨、上边是波动大，横虚线是波动中位数',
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
              { calculate: "'波动中位数 ' + format(datum.medVol, '.2~%')", as: 'label' },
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
          corner('left', '弱势高波动', '弱势低波动'),
          corner('right', '强势高波动', '强势低波动'),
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
                axis: { title: '区间涨跌', format: '.1~%', tickCount: 5 },
                scale: { padding: 28 },
              },
              y: {
                field: 'volatility',
                type: 'quantitative',
                axis: { title: '每根波动', format: '.2~%', tickCount: 5 },
                scale: { zero: false, nice: true, padding: 28 },
              },
              color: tone('side'),
              stroke: tone('ring'),
              strokeWidth: { condition: { test: 'datum.focused === 1', value: 2.5 }, value: 0 },
              size: { condition: { test: 'datum.focused === 1', value: 260 }, value: 81 },
              tooltip: [
                { field: 'symbol', type: 'nominal', title: '品种' },
                fmt('last', '最新价', ',.6~g'),
                fmt('change', '区间涨跌', '+.2%'),
                fmt('volatility', '每根波动', '.2%'),
                fmt('maxDrawdown', '最大回撤', '.2%'),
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
      data: { rows: scored },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: '自选列表里每个品种一个点，按设置里的周期与根数现算；波动是每根收益的标准差，描橙边的是联动组当前的品种。',
    },
  ],
}

// 二、收益分布：最近收盘一根在近 N 根里排在哪。
/**
 * 每根收益一行，并带上整体的参照：均值 mean、标准差 sd、上涨占比 upShare、根数 n、最近收盘一根的标记 isLatest、
 * 最近收盘一根的百分位 pctile（0 到 100，比它小的占多少）、±1σ 的位置 lo / hi，以及收益分到哪一格（bin、bin_end、side）。
 * 窗口步骤不改行的顺序，所以最后一行就是最近收盘一根。
 */
const rets = {
  call: 'transform',
  args: {
    input: {
      call: 'closes',
      args: { symbol: { path: '/symbol' }, interval: { path: '/params/interval' }, count: { path: '/count' } },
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
const latest = (column: string) => ({ call: 'field', args: { table: rets, column, row: -1 } })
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
      axis: { title: '每根收益', format: '.1~%', tickCount: 6 },
    },
    x2: { field: 'bin_end' },
    // stack: null：带颜色编码的柱默认进堆叠组，Vega-Lite 给组加了裁剪，二值化的柱 x 反着写会被整个裁掉
    y: { aggregate: 'count', type: 'quantitative', stack: null, axis: { title: '根数', tickMinStep: 1 } },
    ...(soft ? {} : { color: tone('side') }),
    tooltip: [
      fmt('bin', '收益从', '+.2%'),
      fmt('bin_end', '到', '+.2%'),
      { aggregate: 'count', type: 'quantitative', title: '根数' },
    ],
  },
})

const returnHistogram: AnalysisDefinition = {
  title: '收益分布：当前在哪',
  dataModel: { params: { interval: 'H1' } },
  components: [
    { id: 'root', component: 'Column', children: ['headline', 'interval', 'plot', 'stats', 'note'] },
    {
      id: 'headline',
      component: 'Headline',
      parts: [
        '最近收盘一根 ',
        { value: latest('ret'), format: 'percent', tone: 'auto' },
        '，高于近 ',
        { value: latest('n'), format: 'number', digits: 0 },
        ' 根里的 ',
        { value: latest('pctile'), format: 'number', digits: 0 },
        '%',
      ],
    },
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
      label: '联动品种每根收益的分布：涨跌分色，标出 0、最近收盘一根和正负一个标准差',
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
              { calculate: "'最近收盘 ' + format(datum.ret, '+.2%')", as: 'label' },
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
    { id: 'mean', component: 'Readout', label: '均值', format: 'percent', digits: 3, value: latest('mean') },
    {
      id: 'sd',
      component: 'Readout',
      label: 'σ（每根收益的标准差）',
      format: 'percent',
      digits: 3,
      signed: false,
      value: latest('sd'),
    },
    {
      id: 'upShare',
      component: 'Readout',
      label: '上涨占比',
      format: 'percent',
      digits: 1,
      signed: false,
      value: latest('upShare'),
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: '联动品种最近若干根 K 线的收盘价算出每根收益，分 30 格数个数；百分位是比最近收盘一根小的收益占其余的多少；还没收盘的那根不算。根数在面板设置里，周期在上面选。',
    },
  ],
}

// 三、仓位计算器：按止损算仓位，再把风险说清楚——止损多远、1R / 2R / 3R 目标价在哪、杠杆有多大。
/** 一行输入，按名字读 /params 里的四个数。入场价等于止损价时算不出，值是空的。入场价大于止损价是做多，反之做空；1R 是入场到止损的距离。 */
const sizingTable = {
  call: 'transform',
  args: {
    input: [{ ok: 1 }],
    params: { path: '/params' },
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
      { calculate: "datum.leverage > 1 ? '杠杆 ' + round(datum.leverage * 10) / 10 + '×' : ''", as: 'warning' },
    ],
  },
}
const sizing = (column: string) => ({ call: 'field', args: { column, table: sizingTable } })

/** 价位条上的五个价位（一行摊成五行）：名字、价格、颜色、离入场价多远。 */
const levels = [
  { fold: ['stop', 'entry', 'r1', 'r2', 'r3'], as: ['level', 'price'] },
  {
    calculate:
      "datum.level === 'stop' ? '止损' : datum.level === 'entry' ? '入场' : datum.level === 'r1' ? '1R' : datum.level === 'r2' ? '2R' : '3R'",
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
  transform: levels,
  mark,
  encoding: { x: { field: 'price', type: 'quantitative', axis: null }, ...encoding },
})

const positionCalculator: AnalysisDefinition = {
  title: '仓位计算器',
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
        '可开 ',
        { value: sizing('size'), format: 'number', digits: 4 },
        '，名义 ',
        { value: sizing('notional'), format: 'number', digits: 2 },
        '，占权益 ',
        { value: sizing('leverage'), format: 'percent', digits: 1, signed: false },
      ],
    },
    { id: 'warning', component: 'Badge', tone: 'warn', text: sizing('warning') },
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
    { id: 'outputs', component: 'Row', children: ['size', 'riskAmount', 'notional', 'stopPct'] },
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
      id: 'stopPct',
      component: 'Readout',
      label: '止损距离',
      format: 'percent',
      digits: 2,
      signed: false,
      value: sizing('stopPct'),
    },
    { id: 'targets', component: 'Row', children: ['r1', 'r2', 'r3'] },
    { id: 'r1', component: 'Readout', label: '1R 目标价', format: 'price', signed: false, value: sizing('r1') },
    { id: 'r2', component: 'Readout', label: '2R 目标价', format: 'price', signed: false, value: sizing('r2') },
    { id: 'r3', component: 'Readout', label: '3R 目标价', format: 'price', signed: false, value: sizing('r3') },
    {
      id: 'plot',
      component: 'Plot',
      label: '止损、入场、1R、2R、3R 五个价位在同一根价格轴上：止损到入场是亏的一段，入场到 3R 是赚的一段',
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
            transform: [...levels, { filter: "datum.level === 'entry'" }],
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
                { field: 'name', type: 'nominal', title: '价位' },
                { field: 'priceText', type: 'nominal', title: '价格' },
                fmt('away', '离入场价', '+.2%'),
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
      data: { levels: sizingTable },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: '仓位数量 = 账户权益 × 风险比例 ÷ |入场价 − 止损价|；入场价高于止损价按做多算，反之做空；1R 是入场价到止损价的距离。入场价等于止损价时算不出，读数显示「—」。',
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
    name: '强弱象限',
    description: '自选列表里每个品种的区间涨跌对每根波动，分出强弱与高低四个象限，结论行写谁领涨、谁波动最大',
    definition: watchlistScatter,
  },
  {
    id: 'return-histogram',
    name: '收益分布：当前在哪',
    description: '联动品种每根收益的分布，标出最近收盘一根排在哪、正负一个标准差，周期可以在工具里切',
    definition: returnHistogram,
  },
  {
    id: 'position-calculator',
    name: '仓位计算器',
    description:
      '按账户权益、风险比例、入场价和止损价算仓位数量，并写出止损距离、1R / 2R / 3R 目标价与杠杆，不需要行情',
    definition: positionCalculator,
  },
  economicCalendarTool,
]

export const builtInTool = (id: unknown): BuiltInTool =>
  BUILT_IN_TOOLS.find((tool) => tool.id === id) ?? BUILT_IN_TOOLS[0]

/**
 * 换成一份内置工具时写进面板的设置，按顺序套：先清掉存的定义与参数，再选工具。不清的话 activeTool 认存的定义，
 * 旧参数也盖过新工具的默认值（新面板会从默认模板带来它们）。工具条的选择器与目录里的工具入口共用这一份。
 */
export const builtInToolSettings = (id: string): Record<string, string> => ({ definition: '', params: '', tool: id })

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
