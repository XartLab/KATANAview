// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 市场环境（TSP 对齐表 E01–E08，照 tick-stock-panel 的「市场环境」页，算法在市场包 cn-regime.ts，数来自 cn.regimeHistory）。
// 拆成四个工具、由看板模板「市场环境」拼起来（board.ts）：一份定义有大小上限（definition.ts），四块各取各要的列，
// 也合产品盘点的信息架构（一个场景一个工作区，工具是格子）：环境总览、环境走势、梯队与阶段、阶段规律。
// 内容跟 TSP 同一套（综合分与 5 档、4 个子分、6 阶段情绪周期、梯队五项、状态分布、状态时间轴），表达按产品盘点 5.2 的深度标准改：
// - 一屏放下 TSP 分在两个页签的「市场环境」与「情绪周期」：环境分每天都在跳（TSP 自己写 76.6% 的天数在切换），读节奏看平滑过的阶段，
//   所以综合分走势下面的色带画阶段，梯队走势下面的色带画每日档位，两条对着看；
// - 每个数带「然后呢」：历史上处在今天这一档、这一阶段的日子，次日与 5 日后综合分平均怎么走、5 日后转好的比例，样本数照实写；
// - 子分带「较昨日」，梯队五项带在这段时间里的百分位（TSP 写的是分位，我们写成第几百分位）。
// 阈值都是 TSP 的出厂口径（它写的是按 A 股真实分位数标定），不是我们的结论，说明里写明。

const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string, params?: Record<string, unknown>) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})
const transform = (input: unknown, steps: unknown[], params?: unknown) => ({
  '@call': 'transform',
  args: { input, steps, ...(params ? { params } : {}) },
})
const field = (table: unknown, column: string) => ({ '@call': 'field', args: { table, column } })

/** 档位、阶段的显示名（数据集里是英文键）；表达式里用单引号包，译文里不能有单引号。 */
const STATES = () =>
  [
    ['strong', t`强势`],
    ['leanStrong', t`偏强`],
    ['range', t`震荡`],
    ['leanWeak', t`偏弱`],
    ['weak', t`弱势`],
  ] as const
const PHASES = () =>
  [
    ['ice', t`冰点`],
    ['ignite', t`启动`],
    ['rally', t`主升`],
    ['climax', t`高潮`],
    ['ebb', t`退潮`],
    ['repair', t`修复`],
  ] as const

/**
 * 色带的颜色（系列色 1 到 7）：按冷暖排，不按出现先后，免得冰点画成暖色。系列色的次序读自图上的图例（2026-12-04 在浏览器里看）：
 * 1 橙、2 蓝、3 绿、4 紫、5 琥珀、6 青。阶段：冰点蓝、修复紫、启动青、主升绿、退潮琥珀、高潮橙；档位：弱势蓝、偏弱青、震荡紫、偏强琥珀、强势橙。
 */
const PHASE_COLORS: Readonly<Record<string, number>> = { ice: 2, repair: 4, ignite: 6, rally: 3, ebb: 5, climax: 1 }
const STATE_COLORS: Readonly<Record<string, number>> = { weak: 2, leanWeak: 6, range: 4, leanStrong: 5, strong: 1 }

const quote = (text: string) => `'${text.replaceAll("'", '’')}'`
/** 键 → 名的三元表达式；认不得的是空串。 */
const labelOf = (column: string, pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([key, label]) => `datum.${column} === '${key}' ? ${quote(label)}`).join(' : ') + " : ''"

/** 子分较昨日的写法：「较昨日 +5」；昨天没有数是空串。 */
const delta = (column: string, prev: string) =>
  `isValid(datum.${prev}) && isValid(datum.${column}) ? ${quote(t`较昨日`)} + ' ' + (datum.${column} >= datum.${prev} ? '+' : '') + (datum.${column} - datum.${prev}) : ''`

const SUBSCORES = ['profit', 'speculation', 'resilience', 'trend'] as const
/** 组件编号要是标识符（不能带连字符）：sub + 首字母大写的列名。 */
const idOf = (prefix: string, column: string) => prefix + column[0]!.toUpperCase() + column.slice(1)
const LADDER = ['maxStreak', 'firstBoard', 'ge2', 'promoRate', 'completeness'] as const

const byDate = [{ field: 'date', order: 'ascending' }]
const subscoreLabels = (): Readonly<Record<(typeof SUBSCORES)[number], string>> => ({
  profit: t`赚钱`,
  speculation: t`投机`,
  resilience: t`抗跌`,
  trend: t`趋势`,
})
const regime = (days: unknown = { '@path': '/params/window' }) => query('cn.regimeHistory', { ...DATE, days })
const labels = () => [
  { calculate: labelOf('state', STATES()), as: 'stateLabel' },
  { calculate: labelOf('phase', PHASES()), as: 'phaseLabel' },
]
const windowSelect = () => ({
  id: 'window',
  component: 'Select',
  label: t`区间`,
  value: { '@path': '/params/window' },
  options: [
    { value: '60', label: t`近 60 个交易日` },
    { value: '120', label: t`近 120 个交易日` },
    { value: '250', label: t`近 250 个交易日` },
  ],
})
const readout = (id: string, label: string, table: unknown, column: string, extraProps: object) => ({
  id,
  component: 'Readout',
  label,
  value: field(table, column),
  ...extraProps,
})
const SOURCE_NOTE = () =>
  t`照 tick-stock-panel 的市场环境页逐位移植，阈值是它按 A 股历史分位数标定的出厂口径，不是我们的结论；数由本机存的全市场日线逐日算，缺存档的日子没有数、原因写在原数里。`

/** 环境总览：今天的综合分与档位、情绪周期阶段与天数、4 个子分（较昨日），与「然后呢」。 */
export const cnMarketRegime = (): AnalysisDefinition => {
  // 每一行带上：档位与阶段名、子分的昨天值、次日与 5 日后综合分、这段最后一天（今天）的档位与阶段。
  const base = transform(regime('250'), [
    ...labels(),
    {
      window: [
        ...SUBSCORES.map((column) => ({ op: 'lag', field: column, as: `${column}Prev` })),
        { op: 'lead', field: 'score', as: 'next1' },
        { op: 'lead', field: 'score', param: 5, as: 'next5' },
        { op: 'last_value', field: 'state', as: 'todayState' },
        { op: 'last_value', field: 'phase', as: 'todayPhase' },
        { op: 'last_value', field: 'date', as: 'today' },
      ],
      sort: byDate,
      frame: [null, null],
    },
  ])
  const today = transform(base, [
    { filter: 'isValid(datum.score)' },
    { window: [{ op: 'percent_rank', as: 'scoreRank' }], sort: [{ field: 'score', order: 'ascending' }] },
    { filter: 'datum.date === datum.today' },
    {
      calculate: `datum.stateLabel + ' · ' + ${quote(t`近 250 日第`)} + ' ' + round(datum.scoreRank * 100) + ' ' + ${quote(t`百分位`)}`,
      as: 'scoreNote',
    },
    ...SUBSCORES.map((column) => ({ calculate: delta(column, `${column}Prev`), as: `${column}Delta` })),
    {
      calculate: `datum.phaseLabel + ' · ' + ${quote(t`已连续`)} + ' ' + datum.phaseDays + ' ' + ${quote(t`天`)}`,
      as: 'phaseNote',
    },
  ])
  /** 「然后呢」：近 250 个交易日里跟今天同一档（或同一阶段）的日子，次日、5 日后综合分变化的均值与 5 日后转好的比例。 */
  const after = (column: 'state' | 'phase', todayColumn: string) =>
    transform(base, [
      { filter: `datum.date !== datum.today && datum.${column} === datum.${todayColumn} && isValid(datum.next1)` },
      { calculate: 'datum.next1 - datum.score', as: 'change1' },
      { calculate: 'isValid(datum.next5) ? datum.next5 - datum.score : null', as: 'change5' },
      { calculate: 'isValid(datum.change5) ? (datum.change5 > 0 ? 1 : 0) : null', as: 'better5' },
      {
        aggregate: [
          { op: 'count', as: 'days' },
          { op: 'mean', field: 'change1', as: 'next1' },
          { op: 'mean', field: 'change5', as: 'next5' },
          { op: 'mean', field: 'better5', as: 'better5' },
        ],
      },
    ])
  const sameState = after('state', 'todayState')
  const samePhase = after('phase', 'todayPhase')
  const names = subscoreLabels()
  return {
    title: t`环境总览`,
    components: [
      { id: 'root', component: 'Column', children: ['head', 'subs', 'after', 'note'] },
      { id: 'head', component: 'Row', children: ['score', 'phase'] },
      readout('score', t`环境综合分（0 到 100）`, today, 'score', {
        format: 'number',
        digits: 0,
        signed: false,
        display: 'lcd',
        size: 'lg',
        note: field(today, 'scoreNote'),
      }),
      readout('phase', t`情绪周期（天数）`, today, 'phaseDays', {
        format: 'number',
        digits: 0,
        signed: false,
        display: 'lcd',
        size: 'lg',
        note: field(today, 'phaseNote'),
      }),
      { id: 'subs', component: 'Row', children: SUBSCORES.map((column) => idOf('sub', column)) },
      ...SUBSCORES.map((column) => ({
        id: idOf('sub', column),
        component: 'Gauge',
        label: names[column],
        value: field(today, column),
        min: 0,
        max: 100,
        digits: 0,
        level: field(today, `${column}Delta`),
      })),
      {
        id: 'after',
        component: 'Row',
        children: ['stateDays', 'stateNext1', 'stateNext5', 'stateBetter', 'phaseDaysSeen', 'phaseNext5'],
      },
      readout('stateDays', t`近 250 日同档的日子`, sameState, 'days', { format: 'number', digits: 0, signed: false }),
      readout('stateNext1', t`同档次日综合分变化（均值）`, sameState, 'next1', {
        format: 'number',
        digits: 1,
        signed: true,
      }),
      readout('stateNext5', t`同档 5 日后综合分变化（均值）`, sameState, 'next5', {
        format: 'number',
        digits: 1,
        signed: true,
      }),
      readout('stateBetter', t`同档 5 日后转好的比例`, sameState, 'better5', { format: 'percent', signed: false }),
      readout('phaseDaysSeen', t`同阶段的日子`, samePhase, 'days', { format: 'number', digits: 0, signed: false }),
      readout('phaseNext5', t`同阶段 5 日后综合分变化（均值）`, samePhase, 'next5', {
        format: 'number',
        digits: 1,
        signed: true,
      }),
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: `${t`综合分 = 赚钱 35% + 投机 25% + 抗跌 20% + 趋势 20%；70 以上强势、55 偏强、45 震荡、30 偏弱，再低弱势。`}${SOURCE_NOTE()}${t`「然后呢」是近 250 个交易日里同档、同阶段日子的平均，样本少时参考意义有限。`}`,
      },
    ],
  }
}

/** 环境走势：综合分与一条对照子分，下方色带是情绪周期阶段（平滑过，读节奏看它）；加这段时间各档天数。 */
export const cnRegimeTrend = (): AnalysisDefinition => {
  const names = subscoreLabels()
  const rows = transform(
    regime(),
    [
      {
        calculate: SUBSCORES.map((column) => `line === '${column}' ? datum.${column}`).join(' : ') + ' : null',
        as: 'extra',
      },
    ],
    { '@path': '/params' },
  )
  const distribution = transform(regime(), [
    { filter: 'isValid(datum.state)' },
    ...STATES().map(([key]) => ({ calculate: `datum.state === '${key}' ? 1 : 0`, as: `is_${key}` })),
    { aggregate: STATES().map(([key]) => ({ op: 'sum', field: `is_${key}`, as: key })) },
  ])
  return {
    title: t`环境走势`,
    dataModel: { params: { window: '120', line: 'speculation' } },
    components: [
      { id: 'root', component: 'Column', children: ['controls', 'trend', 'distribution', 'note'] },
      { id: 'controls', component: 'Row', children: ['window', 'line'] },
      windowSelect(),
      {
        id: 'line',
        component: 'Select',
        label: t`对照子分`,
        value: { '@path': '/params/line' },
        options: SUBSCORES.map((column) => ({ value: column, label: names[column] })),
      },
      {
        id: 'trend',
        component: 'Series',
        label: t`综合分走势（下方色带是情绪周期阶段）`,
        rows,
        xField: 'date',
        series: [
          { field: 'score', label: t`综合分` },
          { field: 'extra', label: t`对照子分` },
        ],
        format: 'number',
        regimes: {
          field: 'phase',
          label: t`情绪周期阶段`,
          states: PHASES().map(([value, label]) => ({ value, label, color: PHASE_COLORS[value] })),
        },
      },
      {
        id: 'distribution',
        component: 'SegmentBar',
        label: t`这段时间各档天数`,
        rows: distribution,
        segments: STATES().map(([key, label]) => ({
          label,
          field: key,
          tone: key === 'strong' || key === 'leanStrong' ? 'up' : key === 'range' ? 'neutral' : 'down',
        })),
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`综合分每天都在跳（tick-stock-panel 统计约四分之三的交易日会换档），看节奏看下方平滑过的情绪周期阶段。`,
      },
    ],
  }
}

/** 梯队与阶段：梯队五项（今天的值与在这段时间里的百分位），梯队走势下方色带是每日环境档位。 */
export const cnRegimeLadder = (): AnalysisDefinition => {
  const ranked = transform(regime(), [
    { filter: 'isValid(datum.score)' },
    ...LADDER.map((column) => ({
      window: [{ op: 'percent_rank', as: `${column}Rank` }],
      sort: [{ field: column, order: 'ascending' }],
    })),
    { window: [{ op: 'last_value', field: 'date', as: 'today' }], sort: byDate, frame: [null, null] },
    { filter: 'datum.date === datum.today' },
    { calculate: 'isValid(datum.promoRate) ? datum.promoRate * 100 : null', as: 'promoRatePercent' },
    { calculate: 'isValid(datum.completeness) ? datum.completeness * 100 : null', as: 'completenessPercent' },
    ...LADDER.map((column) => ({
      calculate: `isValid(datum.${column}) ? ${quote(t`这段时间的第`)} + ' ' + round(datum.${column}Rank * 100) + ' ' + ${quote(t`百分位`)} : ''`,
      as: `${column}Level`,
    })),
  ])
  const gauges: readonly [(typeof LADDER)[number], string, number][] = [
    ['maxStreak', t`市场高度（最高连板）`, 15],
    ['firstBoard', t`首板家数`, 200],
    ['ge2', t`2 板及以上家数`, 60],
    ['promoRate', t`晋级率（%）`, 100],
    ['completeness', t`梯队完整度（%）`, 100],
  ]
  return {
    title: t`梯队与阶段`,
    dataModel: { params: { window: '120' } },
    components: [
      { id: 'root', component: 'Column', children: ['window', 'gauges', 'ladder'] },
      windowSelect(),
      { id: 'gauges', component: 'Row', children: gauges.map(([column]) => idOf('ladder', column)) },
      ...gauges.map(([column, label, max]) => ({
        id: idOf('ladder', column),
        component: 'Gauge',
        label,
        value: field(ranked, column === 'promoRate' || column === 'completeness' ? `${column}Percent` : column),
        min: 0,
        max,
        digits: 0,
        level: field(ranked, `${column}Level`),
      })),
      {
        id: 'ladder',
        component: 'Series',
        label: t`连板梯队走势（下方色带是每日环境档位）`,
        rows: regime(),
        xField: 'date',
        series: [
          { field: 'firstBoard', label: t`首板`, kind: 'bar' },
          { field: 'ge2', label: t`2 板及以上`, kind: 'bar' },
          { field: 'limitUp', label: t`涨停` },
        ],
        format: 'number',
        regimes: {
          field: 'state',
          label: t`环境档位`,
          states: STATES().map(([value, label]) => ({ value, label, color: STATE_COLORS[value] })),
        },
      },
    ],
  }
}

/** 阶段规律：每个阶段出现几段、平均与最长几天；阶段段落（新的在上，点一行交易日翻到那段的最后一天）。 */
export const cnRegimePhases = (): AnalysisDefinition => {
  const segments = transform(regime(), [
    { filter: 'isValid(datum.phase)' },
    { calculate: labelOf('phase', PHASES()), as: 'phaseLabel' },
    { window: [{ op: 'lag', field: 'phase', as: 'phaseBefore' }], sort: byDate },
    { calculate: 'datum.phaseBefore === datum.phase ? 0 : 1', as: 'starts' },
    { window: [{ op: 'sum', field: 'starts', as: 'segment' }], sort: byDate, frame: [null, 0] },
    {
      aggregate: [
        { op: 'min', field: 'date', as: 'from' },
        { op: 'max', field: 'date', as: 'to' },
        { op: 'count', as: 'days' },
      ],
      groupby: ['segment', 'phase', 'phaseLabel'],
    },
  ])
  const habits = transform(segments, [
    {
      aggregate: [
        { op: 'count', as: 'segments' },
        { op: 'mean', field: 'days', as: 'meanDays' },
        { op: 'max', field: 'days', as: 'maxDays' },
      ],
      groupby: ['phase', 'phaseLabel'],
    },
  ])
  return {
    title: t`阶段规律`,
    dataModel: { params: { window: '250' } },
    components: [
      { id: 'root', component: 'Column', children: ['window', 'habits', 'segments', 'note'] },
      windowSelect(),
      {
        id: 'habits',
        component: 'Table',
        rows: habits,
        sortBy: 'meanDays',
        descending: true,
        empty: t`这段时间还没有阶段`,
        columns: [
          { key: 'phaseLabel', label: t`阶段`, format: 'text' },
          { key: 'segments', label: t`出现几段`, format: 'number', digits: 0, signed: false },
          { key: 'meanDays', label: t`平均天数`, format: 'number', digits: 1, signed: false },
          { key: 'maxDays', label: t`最长天数`, format: 'number', digits: 0, signed: false },
        ],
      },
      {
        id: 'segments',
        component: 'Table',
        rows: segments,
        sortBy: 'segment',
        descending: true,
        link: 'to',
        linkAs: 'tradeDate',
        empty: t`这段时间还没有阶段`,
        columns: [
          { key: 'phaseLabel', label: t`阶段`, format: 'text' },
          { key: 'from', label: t`从`, format: 'text' },
          { key: 'to', label: t`到`, format: 'text' },
          { key: 'days', label: t`天数`, format: 'number', digits: 0, signed: false },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`阶段由连板高度、宽度、晋级率与封板率平滑后判定，切换要连续两天，偏弱、弱势时不判正向阶段。修复是兜底，A 股大部分日子落在这里（tick-stock-panel 统计约四分之三）。`,
      },
    ],
  }
}
