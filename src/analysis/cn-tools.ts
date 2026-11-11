// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// A 股盘面的内置工具（#448、#782）：指数、市场广度、情绪、连板梯队、板块热度、四个榜单、异动流。
// 每个都只是一份分析组件的定义：数取自本机服务登记的 A 股数据集（cn.*，字段见 packages/market/src/wire/cn/），
// 画法用已有的盘面组件（分段条、分布柱、进度条、分组列表、居中条列表、时间流、表格，#650），不新造组件。
// 信息取什么、怎么排照 tick-stock-panel 的看板（MIT；#782 里记了它那一屏的 15 块）；组件的样子照 TradingView 与长桥的同类件
// （各组件的出处见 docs/user/analysis-components.md）。没连 A 股数据源时每一块照实写「取不到」的原因，不放假数据。
// 交易日绑联动组的 /tradeDate：工具条上选了哪天就看哪天，没选按数据集默认的最近一个交易日。

const DATE = { date: { path: '/tradeDate' } }
const query = (dataset: string, params?: Record<string, unknown>) => ({
  call: 'query',
  args: params ? { dataset, params } : { dataset },
})
const field = (table: unknown, column: string) => ({ call: 'field', args: { table, column } })

const breadth = query('cn.breadth', DATE)
const sentiment = query('cn.sentiment', DATE)

/** 一行里取一只指数：按品种编号筛（不靠行号，数据源给的顺序变了也不会张冠李戴）。 */
const indexRow = (symbol: string) => ({
  call: 'transform',
  args: { input: query('cn.indices'), steps: [{ filter: `datum.symbol === '${symbol}'` }] },
})
/** 状态条上的一项：上面一行小字的名字，下面一行大号的数。 */
const metric = (id: string, label: string, parts: unknown[]) => [
  { id, component: 'Column', gap: 'tight', children: [`${id}Label`, `${id}Value`] },
  { id: `${id}Label`, component: 'Text', variant: 'note', text: label },
  { id: `${id}Value`, component: 'Headline', parts },
]
const indexMetric = (id: string, label: string, symbol: string) =>
  metric(id, label, [
    { value: field(indexRow(symbol), 'last'), format: 'price' },
    ' ',
    { value: field(indexRow(symbol), 'changePercent'), format: 'percent', tone: 'auto' },
  ])
const count = (table: unknown, column: string, tone?: 'up' | 'down' | 'accent') => ({
  value: field(table, column),
  format: 'number',
  digits: 0,
  signed: false,
  ...(tone ? { tone } : {}),
})

/**
 * 市场状态条（#782，用户 2026-11-11「先重做总览层级」）：一排大号的数，一眼看出今天的盘面：三大指数、涨平跌家数、
 * 涨停炸板跌停、封板率、最高连板、两市成交额、情绪。放在看板最上面一整行；别的格子是它的展开。
 * 取什么照复盘吧看盘工作台顶上那一排概况（84x.cn，2026-11-11 读自页面）；它那里数据没到时也显示 0 与「结构均衡」，
 * 我们取不到就写取不到的原因，不写 0、不下结论。
 */
export const cnMarketStrip = (): AnalysisDefinition => ({
  title: t`市场状态`,
  components: [
    {
      id: 'root',
      component: 'Row',
      gap: 'normal',
      children: ['sh', 'sz', 'cyb', 'breadth', 'pools', 'seal', 'streak', 'amount', 'mood'],
    },
    ...indexMetric('sh', t`上证指数`, '000001.XSHG'),
    ...indexMetric('sz', t`深证成指`, '399001.XSHE'),
    ...indexMetric('cyb', t`创业板指`, '399006.XSHE'),
    ...metric('breadth', t`涨 · 平 · 跌`, [
      count(breadth, 'rising', 'up'),
      ' / ',
      count(breadth, 'unchanged'),
      ' / ',
      count(breadth, 'falling', 'down'),
    ]),
    ...metric('pools', t`涨停 · 炸板 · 跌停`, [
      count(sentiment, 'limitUp', 'up'),
      ' / ',
      count(sentiment, 'broken', 'accent'),
      ' / ',
      count(sentiment, 'limitDown', 'down'),
    ]),
    ...metric('seal', t`封板率`, [{ value: field(sentiment, 'sealRate'), format: 'percent', signed: false }]),
    ...metric('streak', t`最高连板`, [count(sentiment, 'maxStreak')]),
    ...metric('amount', t`两市成交额`, [{ value: field(breadth, 'amount'), format: 'compact', signed: false }]),
    ...metric('mood', t`情绪`, [
      count(sentiment, 'emotionScore', 'accent'),
      ' ',
      { value: field(sentiment, 'emotionLabel'), format: 'text' },
    ]),
  ],
})

/** 主要指数：一行一个，点一行联动到这个指数。 */
export const cnIndices = (): AnalysisDefinition => ({
  title: t`A 股指数`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: query('cn.indices'),
      columns: [
        { key: 'name', label: t`指数`, format: 'text' },
        { key: 'last', label: t`最新`, format: 'price' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'amount', label: t`成交额`, format: 'compact', signed: false },
      ],
    },
  ],
})

/** 市场广度：涨平跌家数的比例条，下面是十一档的涨跌分布。 */
export const cnBreadth = (): AnalysisDefinition => ({
  title: t`市场广度`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['seg', 'dist', 'amount'] },
    {
      id: 'seg',
      component: 'SegmentBar',
      label: t`上涨 · 平 · 下跌`,
      rows: breadth,
      segments: [
        { label: t`上涨`, field: 'rising', tone: 'up' },
        { label: t`平`, field: 'unchanged', tone: 'neutral' },
        { label: t`下跌`, field: 'falling', tone: 'down' },
      ],
    },
    {
      id: 'dist',
      component: 'Histogram',
      label: t`涨跌分布`,
      rows: breadth,
      buckets: [
        { label: t`跌停`, field: 'limitDown', tone: 'down' },
        { label: '<-7%', field: 'downOver7', tone: 'down' },
        { label: '-7~-5', field: 'down5To7', tone: 'down' },
        { label: '-5~-3', field: 'down3To5', tone: 'down' },
        { label: '-3~0', field: 'down0To3', tone: 'down' },
        { label: t`平`, field: 'flat', tone: 'neutral' },
        { label: '0~3', field: 'up0To3', tone: 'up' },
        { label: '3~5', field: 'up3To5', tone: 'up' },
        { label: '5~7', field: 'up5To7', tone: 'up' },
        { label: '>7%', field: 'upOver7', tone: 'up' },
        { label: t`涨停`, field: 'limitUp', tone: 'up' },
      ],
    },
    {
      id: 'amount',
      component: 'Readout',
      label: t`两市成交额`,
      value: field(breadth, 'amount'),
      format: 'compact',
      signed: false,
      size: 'sm',
    },
  ],
})

/** 情绪：一个分、一个档位词，下面是涨停、炸板、跌停与晋级这几个数。 */
export const cnSentiment = (): AnalysisDefinition => ({
  title: t`市场情绪`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['gauge', 'pools', 'nums'] },
    {
      id: 'gauge',
      component: 'Gauge',
      label: t`情绪分`,
      value: field(sentiment, 'emotionScore'),
      max: 100,
      digits: 0,
      level: field(sentiment, 'emotionLabel'),
      note: t`照 tick-stock-panel 的情绪分：由涨停、炸板、连板晋级与昨日涨停今天的表现算出来，0 到 100。`,
    },
    {
      id: 'pools',
      component: 'SegmentBar',
      label: t`涨停 · 炸板 · 跌停`,
      rows: sentiment,
      segments: [
        { label: t`涨停`, field: 'limitUp', tone: 'up' },
        { label: t`炸板`, field: 'broken', tone: 'warn' },
        { label: t`跌停`, field: 'limitDown', tone: 'down' },
      ],
    },
    { id: 'nums', component: 'Row', gap: 'normal', children: ['seal', 'streak', 'prev', 'red'] },
    {
      id: 'seal',
      component: 'Readout',
      label: t`封板率`,
      value: field(sentiment, 'sealRate'),
      format: 'percent',
      signed: false,
      size: 'sm',
    },
    {
      id: 'streak',
      component: 'Readout',
      label: t`最高连板`,
      value: field(sentiment, 'maxStreak'),
      format: 'number',
      digits: 0,
      signed: false,
      size: 'sm',
    },
    {
      id: 'prev',
      component: 'Readout',
      label: t`昨日涨停今日`,
      value: field(sentiment, 'prevLimitUpChange'),
      format: 'percent',
      size: 'sm',
    },
    {
      id: 'red',
      component: 'Readout',
      label: t`昨日涨停红盘率`,
      value: field(sentiment, 'prevLimitUpRedRate'),
      format: 'percent',
      signed: false,
      size: 'sm',
    },
  ],
})

/** 连板梯队：按几连板分组，标题行写晋级几比几；没接上的放到组尾。点一行联动到这只票。 */
export const cnLadder = (): AnalysisDefinition => ({
  title: t`连板梯队`,
  dataModel: { status: [] },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['pills', 'list'] },
    {
      id: 'pills',
      component: 'FilterPills',
      label: t`状态`,
      value: { path: '/status' },
      options: [
        { label: t`封住`, value: 'sealed' },
        { label: t`炸板`, value: 'broken' },
        { label: t`没接上`, value: 'missed' },
      ],
    },
    {
      id: 'list',
      component: 'GroupedList',
      rows: query('cn.ladder', DATE),
      groupBy: 'tier',
      groupLabel: t`{value}板`,
      progress: { label: t`晋级`, done: 'tierPromoted', total: 'tierCandidates' },
      mutedField: 'status',
      mutedValues: ['broken', 'missed', 'limitDown'],
      mutedLabel: t`没接上`,
      filterField: 'status',
      filterValues: { path: '/status' },
      link: 'symbol',
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'industry', label: t`行业`, format: 'text' },
        { key: 'changePercent', label: t`涨跌`, format: 'percent', item: 'centerBar' },
        { key: 'sealAmount', label: t`封单额`, format: 'compact', signed: false },
        { key: 'firstSealedAt', label: t`首封`, format: 'clock' },
        {
          key: 'status',
          label: t`状态`,
          item: 'badge',
          tones: { sealed: 'up', broken: 'warn', missed: 'neutral', limitDown: 'down' },
        },
      ],
    },
  ],
})

/** 板块热度：概念与行业切换，按涨跌幅排；每行带涨跌家数的比例条。点一行，同组的面板换到这个板块。 */
export const cnBoards = (): AnalysisDefinition => ({
  title: t`板块热度`,
  dataModel: { params: { type: 'concept' } },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['type', 'list'] },
    {
      id: 'type',
      component: 'Select',
      label: t`板块`,
      value: { path: '/params/type' },
      options: [
        { value: 'concept', label: t`概念` },
        { value: 'industry', label: t`行业` },
      ],
    },
    {
      id: 'list',
      component: 'BarList',
      rows: query('cn.boards', { type: { path: '/params/type' } }),
      nameField: 'name',
      valueField: 'changePercent',
      detailed: true,
      upField: 'rising',
      downField: 'falling',
      link: 'name',
      linkAs: 'sector',
      limit: 40,
    },
  ],
})

const snapshot = query('cn.snapshot')
const board = (title: string, sortBy: string, descending: boolean): AnalysisDefinition => ({
  title,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: snapshot,
      sortBy,
      descending,
      limit: 50,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'last', label: t`最新`, format: 'price' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'amount', label: t`成交额`, format: 'compact', signed: false },
        { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
        { key: 'volumeRatio', label: t`量比`, format: 'number', signed: false },
      ],
    },
  ],
})

/** 四个榜单：同一张全市场快照，各按一列排，取前 50。 */
export const cnGainers = (): AnalysisDefinition => board(t`涨幅榜`, 'changePercent', true)
export const cnLosers = (): AnalysisDefinition => board(t`跌幅榜`, 'changePercent', false)
export const cnByAmount = (): AnalysisDefinition => board(t`成交额榜`, 'amount', true)
export const cnByTurnover = (): AnalysisDefinition => board(t`换手榜`, 'turnoverRate', true)

/** 异动流：新的在上面，点一条联动到这只票。 */
export const cnChanges = (): AnalysisDefinition => ({
  title: t`盘中异动`,
  components: [
    {
      id: 'root',
      component: 'Feed',
      rows: query('cn.changes'),
      timeField: 'time',
      nameField: 'name',
      typeField: 'type',
      valueField: 'changePercent',
      format: 'percent',
      link: 'symbol',
      limit: 80,
    },
  ],
})
