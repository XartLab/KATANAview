// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 市场环境（TSP 对齐表 E01–E08，照 tick-stock-panel 的「市场环境」页，算法在市场包 cn-regime.ts，数来自 cn.regimeHistory）。
// 拆成四个工具、由看板模板「市场环境」拼起来（board.ts）：一份定义有大小上限（definition.ts），四块各取各要的列，
// 也合产品盘点的信息架构（一个场景一个工作区，工具是格子）：环境总览、环境走势、梯队五项、阶段规律。
// 内容跟 TSP 同一套（综合分与 5 档、4 个子分、6 阶段情绪周期、梯队五项、状态分布、状态时间轴），表达按产品盘点 5.2 的深度标准改：
// - 一屏放下 TSP 分在两个页签的「市场环境」与「情绪周期」：环境分每天都在跳（TSP 自己写 76.6% 的天数在切换），读节奏看平滑过的阶段，
//   所以综合分走势下面的色带画阶段，每日档位由走势上的四条档位界线读（主图是 KatanaUI 的 SentimentCycle，组件 ScoreCycle）；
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

const quote = (text: string) => `'${text.replaceAll("'", '’')}'`
/** 键 → 名的三元表达式；认不得的是空串。 */
const labelOf = (column: string, pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([key, label]) => `datum.${column} === '${key}' ? ${quote(label)}`).join(' : ') + " : ''"

/**
 * 子分较前一个有数的交易日：「较昨日 +5」；昨天缺存档时跟再往前最近有数的那天比，写出那天（「较 12-02 +5」），不留空也不冒充昨天（#2644 走查：
 * 模拟源与真实存档都会缺某一天，原来缺了就整条不写）。前面一天有数的都没有是空串。
 */
// 负号写真负号（U+2212），跟「然后呢」里 d3 格式写的一样，同一格里不混用连字符。
const delta = (column: string, prev: string) =>
  `isValid(datum.${prev}) && isValid(datum.${column}) ? (datum.prevDate === datum.dayBefore ? ${quote(t`较昨日`)} : ${quote(t`较`)} + ' ' + substring(datum.prevDate, 5)) + ' ' + (datum.${column} >= datum.${prev} ? '+' : '−') + abs(datum.${column} - datum.${prev}) : ''`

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
const SOURCE_NOTE = () =>
  t`阈值为按 A 股历史分位标定的出厂口径；按本机全市场日线逐日算，缺存档的日子没有数，原因见原数。`

/** 环境总览：今天的综合分与档位、情绪周期阶段与天数、4 个子分（较昨日），与「然后呢」。 */
export const cnMarketRegime = (): AnalysisDefinition => {
  // 每一行带上：档位与阶段名、前一个交易日、次日与 5 日后综合分、这段最后一天（今天）的档位与阶段。
  const base = transform(regime('250'), [
    ...labels(),
    {
      window: [
        { op: 'lag', field: 'date', as: 'dayBefore' },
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
    // 子分的「前一天」取前一个有分的交易日（缺存档的日子上面已筛掉）；dayBefore 是不管有没有数的前一个交易日，两者相同才写「较昨日」。
    {
      window: [
        ...SUBSCORES.map((column) => ({ op: 'lag', field: column, as: `${column}Prev` })),
        { op: 'lag', field: 'date', as: 'prevDate' },
      ],
      sort: byDate,
    },
    { window: [{ op: 'percent_rank', as: 'scoreRank' }], sort: [{ field: 'score', order: 'ascending' }] },
    { filter: 'datum.date === datum.today' },
    ...SUBSCORES.map((column) => ({ calculate: delta(column, `${column}Prev`), as: `${column}Delta` })),
    {
      calculate: `datum.stateLabel + (isFinite(datum.scoreRank) ? ' · ' + ${quote(t`近 250 日第`)} + ' ' + round(datum.scoreRank * 100) + ' ' + ${quote(t`百分位`)} : '') + ' · ' + datum.phaseLabel + ' ' + ${quote(t`第`)} + ' ' + datum.phaseDays + ' ' + ${quote(t`天`)}`,
      as: 'headline',
    },
  ])
  /**
   * 「然后呢」：近 250 个交易日里跟今天同一档（或同一阶段）、当天有综合分的日子，次日、5 日后综合分变化的均值与 5 日后转好的比例。
   * 次日与 5 日后各按自己有没有数取样本（days1、days5），不互相连坐：次日缺存档、第 5 个交易日有数的日子照样算进 5 日后的统计（#2644 评审）。
   */
  const after = (column: 'state' | 'phase', todayColumn: string) =>
    transform(base, [
      { filter: `datum.date !== datum.today && datum.${column} === datum.${todayColumn} && isValid(datum.score)` },
      { calculate: 'isValid(datum.next1) ? datum.next1 - datum.score : null', as: 'change1' },
      { calculate: 'isValid(datum.next5) ? datum.next5 - datum.score : null', as: 'change5' },
      { calculate: 'isValid(datum.change5) ? (datum.change5 > 0 ? 1 : 0) : null', as: 'better5' },
      {
        aggregate: [
          { op: 'count', as: 'days' },
          { op: 'valid', field: 'change1', as: 'days1' },
          { op: 'mean', field: 'change1', as: 'next1' },
          { op: 'valid', field: 'change5', as: 'days5' },
          { op: 'mean', field: 'change5', as: 'next5' },
          { op: 'mean', field: 'better5', as: 'better5' },
        ],
      },
    ])
  const sameState = after('state', 'todayState')
  const samePhase = after('phase', 'todayPhase')
  const signed = (column: string) => `(datum.${column} > 0 ? '+' : '') + format(datum.${column}, '.1f')`
  /** 一段的样本数：「（5 天有数）」。 */
  const sample = (count: string) => `${quote(t`（`)} + datum.${count} + ' ' + ${quote(t`天有数）`)}`
  /** 次日、5 日后两段各自写；那一段没有样本写「没有数」，不拿另一段的样本顶。 */
  const parts = [
    {
      calculate: `datum.days1 > 0 ? ${quote(t`次日平均`)} + ' ' + ${signed('next1')} + ${sample('days1')} : ${quote(t`次日没有数`)}`,
      as: 'part1',
    },
    {
      calculate: `datum.days5 > 0 ? ${quote(t`5 日后平均`)} + ' ' + ${signed('next5')} + ${sample('days5')} + ${quote(t`，`)} + format(datum.better5, '.0%') + ' ' + ${quote(t`转好`)} : ${quote(t`5 日后没有数`)}`,
      as: 'part5',
    },
  ]
  /** 「然后呢」写成一句话：样本几天、次日与 5 日后平均怎么走（各带自己的样本数）、5 日后转好的比例；样本为 0 写没有。 */
  const stateSentence = transform(sameState, [
    ...parts,
    {
      calculate: `datum.days > 0 ? ${quote(t`近 250 日同档`)} + ' ' + datum.days + ' ' + ${quote(t`天：`)} + datum.part1 + ${quote(t`，`)} + datum.part5 : ${quote(t`近 250 日没有同档的日子`)}`,
      as: 'text',
    },
  ])
  const phaseSentence = transform(samePhase, [
    ...parts,
    {
      calculate: `datum.days > 0 ? ${quote(t`同阶段`)} + ' ' + datum.days + ' ' + ${quote(t`天：`)} + datum.part1 + ${quote(t`，`)} + datum.part5 : ${quote(t`近 250 日没有同阶段的日子`)}`,
      as: 'text',
    },
  ])
  const distribution = transform(regime('250'), [
    { filter: 'isValid(datum.state)' },
    ...STATES().map(([key]) => ({ calculate: `datum.state === '${key}' ? 1 : 0`, as: `is_${key}` })),
    { aggregate: STATES().map(([key]) => ({ op: 'sum', field: `is_${key}`, as: key })) },
  ])
  const names = subscoreLabels()
  return {
    title: t`环境总览`,
    components: [
      { id: 'root', component: 'Column', children: ['headline', 'subs', 'distribution', 'after', 'note'] },
      { id: 'headline', component: 'Text', variant: 'title', text: field(today, 'headline') },
      { id: 'subs', component: 'Column', children: SUBSCORES.map((column) => idOf('sub', column)) },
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
        id: 'distribution',
        component: 'SegmentBar',
        label: t`近 250 日各档天数`,
        rows: distribution,
        segments: STATES().map(([key, label]) => ({
          label,
          field: key,
          tone: key === 'strong' || key === 'leanStrong' ? 'up' : key === 'range' ? 'neutral' : 'down',
        })),
      },
      { id: 'after', component: 'Column', children: ['stateAfter', 'phaseAfter'] },
      { id: 'stateAfter', component: 'Text', variant: 'body', text: field(stateSentence, 'text') },
      { id: 'phaseAfter', component: 'Text', variant: 'body', text: field(phaseSentence, 'text') },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: `${t`综合分 = 赚钱 35% + 投机 25% + 抗跌 20% + 趋势 20%；70 以上强势、55 偏强、45 震荡、30 偏弱，再低弱势。`}${SOURCE_NOTE()}${t`同档、同阶段为近 250 个交易日均值，样本少时参考有限。`}`,
      },
    ],
  }
}

/**
 * 阶段的语气色（ScoreCycle 的阶段带用状态色，不用类别色、不用涨跌色）：6 个阶段配 4 种语气，冷的灰、回暖与退潮黄、启动主升绿、高潮红。
 * 启动与主升同色、相邻时带上连成一段，名字在悬停与图例里分开写。
 */
const PHASE_TONES: Readonly<Record<string, 'neutral' | 'ok' | 'warn' | 'danger'>> = {
  ice: 'neutral',
  repair: 'warn',
  ignite: 'ok',
  rally: 'ok',
  climax: 'danger',
  ebb: 'warn',
}

/** 环境走势（主图）：综合分走势带 5 档的界线，下方色带是情绪周期阶段（平滑过，读节奏看它），底下一排梯队分项，跟走势共用十字线。 */
export const cnRegimeTrend = (): AnalysisDefinition => ({
  title: t`环境走势`,
  dataModel: { params: { window: '120' } },
  components: [
    { id: 'root', component: 'Column', children: ['window', 'cycle'] },
    windowSelect(),
    {
      id: 'cycle',
      component: 'ScoreCycle',
      rows: regime(),
      dateField: 'date',
      scoreField: 'score',
      stageField: 'phase',
      scoreName: t`环境综合分`,
      stages: PHASES().map(([id, name]) => ({ id, name, tone: PHASE_TONES[id]! })),
      thresholds: [
        { value: 70, label: t`70 强势`, band: t`强势` },
        { value: 55, label: t`55 偏强`, band: t`偏强` },
        { value: 45, label: t`45 震荡`, band: t`震荡` },
        { value: 30, label: t`30 偏弱`, band: t`偏弱` },
      ],
      floorBand: t`弱势`,
      metrics: [
        { field: 'limitUp', label: t`涨停`, unit: t`家` },
        { field: 'limitDown', label: t`跌停`, unit: t`家` },
        { field: 'maxStreak', label: t`最高连板`, unit: t`板` },
        { field: 'ge2', label: t`2 板及以上`, unit: t`家` },
        { field: 'promoRate', label: t`晋级率`, format: 'percent' },
        { field: 'sealRate', label: t`封板率`, format: 'percent' },
      ],
    },
  ],
})

/** 梯队：梯队五项今天的值与在所选区间里的百分位（逐日走势在环境走势的分项小线图里）。 */
export const cnRegimeLadder = (): AnalysisDefinition => {
  const ranked = transform(regime(), [
    { filter: 'isValid(datum.score)' },
    ...LADDER.map((column) => ({
      window: [{ op: 'percent_rank', as: `${column}Rank` }],
      sort: [{ field: column, order: 'ascending' }],
    })),
    { window: [{ op: 'last_value', field: 'date', as: 'today' }], sort: byDate, frame: [null, null] },
    { filter: 'datum.date === datum.today' },
    // 档位词短写（「87 分位」）：窄格子里「这段时间的第 87 百分位」折成两行、把名字也挤折（#2644 走查，820×640）；口径写在说明里。
    ...LADDER.map((column) => ({
      calculate: `isValid(datum.${column}) && isFinite(datum.${column}Rank) ? round(datum.${column}Rank * 100) + ' ' + ${quote(t`分位`)} : ''`,
      as: `${column}Level`,
    })),
  ])
  // 比率两项按百分比写（值是小数，满格 1），不在名字里挂「（%）」。
  const gauges: readonly [(typeof LADDER)[number], string, number, 'percent' | undefined][] = [
    ['maxStreak', t`最高连板`, 15, undefined],
    ['firstBoard', t`首板`, 200, undefined],
    ['ge2', t`2 板及以上`, 60, undefined],
    ['promoRate', t`晋级率`, 1, 'percent'],
    ['completeness', t`梯队完整度`, 1, 'percent'],
  ]
  return {
    title: t`梯队五项`,
    dataModel: { params: { window: '120' } },
    components: [
      { id: 'root', component: 'Column', children: ['window', 'gauges', 'note'] },
      windowSelect(),
      { id: 'gauges', component: 'Column', children: gauges.map(([column]) => idOf('ladder', column)) },
      ...gauges.map(([column, label, max, format]) => ({
        id: idOf('ladder', column),
        component: 'Gauge',
        label,
        value: field(ranked, column),
        min: 0,
        max,
        ...(format ? { format } : {}),
        digits: 0,
        level: field(ranked, `${column}Level`),
      })),
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`分位 = 今天值在所选区间的位置（0 最低，100 最高）；最高连板即市场高度。最高连板、2 板及以上、晋级率的逐日走势看「环境走势」分项小图。`,
      },
    ],
  }
}

/** 阶段规律：每个阶段出现几段、平均与最长几天；阶段段落（新的在上，点一行交易日翻到那段的最后一天）。 */
export const cnRegimePhases = (): AnalysisDefinition => {
  // 窄格子里阶段统计排在段落表上面，它必须先到：后到的话会把画好的段落表整个顶下去（实测 122px）。
  // 所以阶段统计从查询出发只隔一层变换，段落表隔两层。
  const segmentSteps = [
    { filter: 'isValid(datum.phase)' },
    { calculate: labelOf('phase', PHASES()), as: 'phaseLabel' },
    { window: [{ op: 'lag', field: 'phase', as: 'phaseBefore' }], sort: byDate },
    { calculate: 'datum.phaseBefore === datum.phase ? 0 : 1', as: 'starts' },
    { window: [{ op: 'sum', field: 'starts', as: 'segment' }], sort: byDate, frame: [null, 0] },
    {
      aggregate: [
        { op: 'min', field: 'date', as: 'from' },
        { op: 'max', field: 'date', as: 'to' },
        // 到这一段末尾连续了几天、这段在区间里的头一天是第几天：头一段可能在区间之前就开始了（#2644 审查）。
        { op: 'max', field: 'phaseDays', as: 'days' },
        { op: 'min', field: 'phaseDays', as: 'firstDay' },
      ],
      groupby: ['segment', 'phase', 'phaseLabel'],
    },
  ]
  const segments = transform(transform(regime(), segmentSteps), [
    { calculate: `datum.firstDay > 1 ? ${quote(t`早于`)} + ' ' + datum.from : datum.from`, as: 'from' },
  ])
  const habits = transform(regime(), [
    ...segmentSteps,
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
      { id: 'root', component: 'Column', children: ['window', 'tables', 'note'] },
      windowSelect(),
      // 两张表左右排（宽格子里上下叠时四列拉满 1000 多像素、数离名字很远，逐段表被挤到格子底下只露几行；#2644 走查），窄了照旧上下叠。
      // 320px 放得下阶段统计的四列（阶段 + 三个短数）。
      { id: 'tables', component: 'Sidebar', children: ['habits', 'segments'], sideWidth: 320 },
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
        text: t`阶段由连板高度、宽度、晋级率、封板率平滑后判定，连续两天才切换；偏弱、弱势时不判正向阶段。修复为兜底，多数日子落在这里。`,
      },
    ],
  }
}
