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
      // 组名模板里的 {value} 由 GroupedList 换成档位（groups.ts）。写成命名占位、值就是字面的 {value}：直接写 t`{value}板` 时 Lingui
      // 把 {value} 当成没给值的占位，渲染成空，每组都叫「板」（#1801，2026-11-12 真上游下组名没有档位，React 报四次 key 重复）。
      groupLabel: t`${{ value: '{value}' }}板`,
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

/**
 * 异动类型的英文编号 → 显示的字。叫法照东方财富「盘口异动」页上的名字（stock-sdk 2.4.6 的 StockChangeType 注释，ISC，2026-10-26 读），
 * 编号的全集与顺序在市场包 wire/cn/changes.ts 的 CN_CHANGE_TYPES。
 */
const changeTypeLabels = (): Record<string, string> => ({
  rocket_launch: t`火箭发射`,
  quick_rebound: t`快速反弹`,
  large_buy: t`大笔买入`,
  limit_up_seal: t`封涨停板`,
  limit_down_open: t`打开跌停板`,
  big_buy_order: t`有大买盘`,
  auction_up: t`竞价上涨`,
  high_open_5d: t`高开 5 日线`,
  gap_up: t`向上缺口`,
  high_60d: t`60 日新高`,
  surge_60d: t`60 日大幅上涨`,
  accelerate_down: t`加速下跌`,
  high_dive: t`高台跳水`,
  large_sell: t`大笔卖出`,
  limit_down_seal: t`封跌停板`,
  limit_up_open: t`打开涨停板`,
  big_sell_order: t`有大卖盘`,
  auction_down: t`竞价下跌`,
  low_open_5d: t`低开 5 日线`,
  gap_down: t`向下缺口`,
  low_60d: t`60 日新低`,
  drop_60d: t`60 日大幅下跌`,
})

const changesFeed = (title: string, types?: string[]): AnalysisDefinition => ({
  title,
  components: [
    {
      id: 'root',
      component: 'Feed',
      rows: query('cn.changes', types ? { types } : undefined),
      timeField: 'time',
      nameField: 'name',
      typeField: 'type',
      map: changeTypeLabels(),
      valueField: 'changePercent',
      format: 'percent',
      link: 'symbol',
      limit: 80,
    },
  ],
})

/** 异动流：新的在上面，点一条联动到这只票。 */
export const cnChanges = (): AnalysisDefinition => changesFeed(t`盘中异动`)

/**
 * 短时异动（复盘吧看盘工作台「短时异动」的涨速 / 跌速，84x.cn/t/live-desk，2026-11-12 读）。它按 5 分钟涨跌幅排；我们没有逐只的分钟快照，
 * 先用东方财富盘口异动里口径最接近的两类：涨速 = 火箭发射 + 快速反弹，跌速 = 加速下跌 + 高台跳水。
 */
export const cnSpeedUp = (): AnalysisDefinition => changesFeed(t`涨速`, ['rocket_launch', 'quick_rebound'])
export const cnSpeedDown = (): AnalysisDefinition => changesFeed(t`跌速`, ['accelerate_down', 'high_dive'])

// ---- 盘中工作台（#1801）：照复盘吧看盘工作台补齐的几格。模块与字段照它（84x.cn/t/live-desk，2026-11-12 读），画法用已有组件。----

const limitUp = query('cn.limitUp', DATE)
const broken = query('cn.broken', DATE)

/** 最新涨停：涨停原因的时间流，新的在上面；一行时间、名字、几天几板、涨幅，第二行是涨停原因。 */
export const cnLimitUpFeed = (): AnalysisDefinition => ({
  title: t`最新涨停`,
  components: [
    {
      id: 'root',
      component: 'Feed',
      rows: query('cn.limitUpReasons', DATE),
      timeField: 'firstSealedAt',
      nameField: 'name',
      typeField: 'streakLabel',
      valueField: 'changePercent',
      detailField: 'reasons',
      format: 'percent',
      keyField: 'symbol',
      link: 'symbol',
      limit: 120,
    },
  ],
})

/** 龙虎榜：当天上榜的票，按净买额从大到小。 */
export const cnDragonTiger = (): AnalysisDefinition => ({
  title: t`龙虎榜`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: query('cn.dragonTiger', DATE),
      sortBy: 'netBuyAmount',
      descending: true,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        { key: 'netBuyAmount', label: t`净买额`, format: 'compact', item: 'centerBar' },
        { key: 'reason', label: t`上榜原因`, format: 'text' },
      ],
      empty: t`这天还没有龙虎榜（收盘后公布）`,
    },
  ],
})

/** 炸板：摸过涨停、此刻没封住的票，最近开板的在上面。 */
export const cnBrokenOpen = (): AnalysisDefinition => ({
  title: t`炸板`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: broken,
      sortBy: 'firstSealedAt',
      descending: true,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        { key: 'firstSealedAt', label: t`首封`, format: 'clock' },
        { key: 'breaks', label: t`开板`, format: 'number', digits: 0, signed: false },
        { key: 'industry', label: t`行业`, format: 'text' },
      ],
      empty: t`此刻没有炸板`,
    },
  ],
})

/** 回封：开过板、又封回涨停的票（涨停池里开板次数大于 0 的），最近封住的在上面。 */
export const cnResealed = (): AnalysisDefinition => ({
  title: t`回封`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: { call: 'transform', args: { input: limitUp, steps: [{ filter: 'datum.breaks > 0' }] } },
      sortBy: 'lastSealedAt',
      descending: true,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'streak', label: t`连板`, format: 'number', digits: 0, signed: false },
        { key: 'lastSealedAt', label: t`回封`, format: 'clock' },
        { key: 'breaks', label: t`开板`, format: 'number', digits: 0, signed: false },
        { key: 'sealAmount', label: t`封单额`, format: 'compact', signed: false },
      ],
      empty: t`此刻没有开板后回封的`,
    },
  ],
})

/** 跌停：跌停池，按连续跌停从多到少。 */
export const cnLimitDown = (): AnalysisDefinition => ({
  title: t`跌停`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: query('cn.limitDown', DATE),
      sortBy: 'streak',
      descending: true,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        { key: 'streak', label: t`连跌停`, format: 'number', digits: 0, signed: false },
        { key: 'sealAmount', label: t`封单额`, format: 'compact', signed: false },
        { key: 'industry', label: t`行业`, format: 'text' },
      ],
      empty: t`此刻没有跌停`,
    },
  ],
})

/** 炸板回落：炸板的票按此刻涨跌幅从低到高，回落最深的在上面（亏钱效应）。 */
export const cnBrokenDrop = (): AnalysisDefinition => ({
  title: t`炸板回落`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: broken,
      sortBy: 'changePercent',
      descending: false,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'amplitude', label: t`振幅`, format: 'percent', signed: false },
        { key: 'breaks', label: t`开板`, format: 'number', digits: 0, signed: false },
      ],
      empty: t`此刻没有炸板`,
    },
  ],
})

/** 题材热点：当天涨停按题材归并（同花顺涨停原因按「+」拆开），涨停多的在上面；点一行联动到龙头。 */
export const cnThemes = (): AnalysisDefinition => ({
  title: t`题材热点`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'leaderSymbol',
      rows: query('cn.themes', DATE),
      columns: [
        { key: 'theme', label: t`题材`, format: 'text' },
        { key: 'count', label: t`涨停`, format: 'number', digits: 0, signed: false },
        { key: 'maxStreak', label: t`最高板`, format: 'number', digits: 0, signed: false },
        { key: 'leader', label: t`龙头`, format: 'text' },
      ],
      empty: t`这天还没有涨停`,
    },
  ],
})

/** 板块排行：行业与概念切换，按涨跌幅排，带领涨股（复盘吧「板块排行」看龙头）。点一行，同组的面板换到这个板块。 */
export const cnBoardRank = (): AnalysisDefinition => ({
  title: t`板块排行`,
  dataModel: { params: { type: 'industry' } },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['type', 'list'] },
    {
      id: 'type',
      component: 'Select',
      label: t`板块`,
      value: { path: '/params/type' },
      options: [
        { value: 'industry', label: t`行业` },
        { value: 'concept', label: t`概念` },
      ],
    },
    {
      id: 'list',
      component: 'Table',
      link: 'name',
      linkAs: 'sector',
      rows: query('cn.boards', { type: { path: '/params/type' } }),
      limit: 80,
      columns: [
        { key: 'name', label: t`板块`, format: 'text' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        { key: 'leader', label: t`领涨股`, format: 'text' },
        { key: 'leaderChangePercent', label: t`领涨涨幅`, format: 'percent' },
      ],
    },
  ],
})

// ---- 复盘吧其余模板里、现有数据集能出的块（#1801）：模块照 84x.cn「更多」里的页面（2026-11-12 读），画法用已有组件。----

/** 涨停池：当天封住的涨停，按首封从早到晚（复盘吧「涨停时间榜」「涨停个股实时监控」）。 */
export const cnLimitUpPool = (): AnalysisDefinition => ({
  title: t`涨停池`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: limitUp,
      sortBy: 'firstSealedAt',
      descending: false,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'streak', label: t`连板`, format: 'number', digits: 0, signed: false },
        { key: 'firstSealedAt', label: t`首封`, format: 'clock' },
        { key: 'breaks', label: t`开板`, format: 'number', digits: 0, signed: false },
        { key: 'sealAmount', label: t`封单额`, format: 'compact', signed: false },
        { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
        { key: 'industry', label: t`行业`, format: 'text' },
      ],
      empty: t`这天还没有涨停`,
    },
  ],
})

/** 昨日涨停今日表现：昨天涨停的票今天涨跌，跌得最多的在上面（复盘吧「昨涨停今表现」）。 */
export const cnPrevLimitUp = (): AnalysisDefinition => ({
  title: t`昨日涨停今日`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: query('cn.prevLimitUp', DATE),
      sortBy: 'changePercent',
      descending: true,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'prevStreak', label: t`昨日连板`, format: 'number', digits: 0, signed: false },
        { key: 'changePercent', label: t`今日涨跌`, format: 'percent', item: 'centerBar' },
        { key: 'amplitude', label: t`振幅`, format: 'percent', signed: false },
      ],
      empty: t`昨天没有涨停`,
    },
  ],
})

/** 板块云图：行业或概念板块按市值铺开、按涨跌着色（复盘吧「大盘云图」「题材星图」）。 */
const boardMap = (title: string, type: 'industry' | 'concept'): AnalysisDefinition => ({
  title,
  components: [
    {
      id: 'root',
      component: 'Treemap',
      rows: query('cn.boards', { type }),
      nameField: 'name',
      sizes: [
        { label: t`市值`, field: 'marketCap' },
        { label: t`换手`, field: 'turnoverRate' },
      ],
      colors: [{ label: t`涨跌幅`, field: 'changePercent' }],
    },
  ],
})
export const cnSectorMap = (): AnalysisDefinition => boardMap(t`行业云图`, 'industry')
export const cnConceptMap = (): AnalysisDefinition => boardMap(t`概念云图`, 'concept')

/** 龙虎榜席位：联动品种当天的买入前五与卖出前五（复盘吧「游资席位透视」）；在龙虎榜里点一只票，这里换成它。 */
export const cnDragonTigerSeats = (): AnalysisDefinition => ({
  title: t`龙虎榜席位`,
  components: [
    {
      id: 'root',
      component: 'Table',
      rows: query('cn.dragonTigerSeats', { ...DATE, symbol: { path: '/symbol' } }),
      sortBy: 'netAmount',
      descending: true,
      columns: [
        { key: 'seat', label: t`席位`, format: 'text' },
        {
          key: 'side',
          label: t`方向`,
          item: 'badge',
          tones: { buy: 'up', sell: 'down' },
          map: { buy: t`买入`, sell: t`卖出` },
        },
        { key: 'buyAmount', label: t`买入`, format: 'compact', signed: false },
        { key: 'sellAmount', label: t`卖出`, format: 'compact', signed: false },
        { key: 'netAmount', label: t`净额`, format: 'compact', item: 'centerBar' },
      ],
      empty: t`这只票这天没上龙虎榜`,
    },
  ],
})

/** 大单异动：盘口异动里的成交量类（大笔买入卖出、有大买盘大卖盘），新的在上面。 */
export const cnBigOrders = (): AnalysisDefinition =>
  changesFeed(t`大单异动`, ['large_buy', 'big_buy_order', 'large_sell', 'big_sell_order'])

// ---- 接上数据源的复盘吧模块（#1801）：资金流向、个股资金、人气榜、飙升榜、分时、大盘直播。原先是 cn-pending.ts 里的占位，编号不变。----

/**
 * 资金流向：行业与概念切换，按净流入从多到少，净流入画以 0 为中线的正负条，净流入最多的在上、净流出最多的在下（复盘吧「资金流向」）。
 * 板块是新浪的分法，跟板块排行（东方财富）的名字对不上，所以点一行联动到领涨股，不联动板块。
 */
export const cnFundFlow = (): AnalysisDefinition => ({
  title: t`资金流向`,
  dataModel: { params: { type: 'industry' } },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['type', 'list'] },
    {
      id: 'type',
      component: 'Select',
      label: t`板块`,
      value: { path: '/params/type' },
      options: [
        { value: 'industry', label: t`行业` },
        { value: 'concept', label: t`概念` },
      ],
    },
    {
      id: 'list',
      component: 'Table',
      link: 'leaderSymbol',
      rows: query('cn.fundFlow', { type: { path: '/params/type' } }),
      sortBy: 'netInflow',
      descending: true,
      columns: [
        { key: 'name', label: t`板块`, format: 'text' },
        { key: 'netInflow', label: t`净流入`, format: 'compact', item: 'centerBar' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        { key: 'leader', label: t`领涨股`, format: 'text' },
      ],
    },
  ],
})

/** 个股资金：主力净流入或净流出最多的票（复盘吧「个股资金」；上游只有当天的，3 日、5 日排行没有）。点一行联动到这只票。 */
export const cnStockFlow = (): AnalysisDefinition => ({
  title: t`个股资金`,
  dataModel: { params: { side: 'inflow' } },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['side', 'list'] },
    {
      id: 'side',
      component: 'Select',
      label: t`方向`,
      value: { path: '/params/side' },
      options: [
        { value: 'inflow', label: t`主力净流入` },
        { value: 'outflow', label: t`主力净流出` },
      ],
    },
    {
      id: 'list',
      component: 'Table',
      link: 'symbol',
      rows: query('cn.stockFlow', { side: { path: '/params/side' } }),
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'mainNetInflow', label: t`主力净流入`, format: 'compact', item: 'centerBar' },
        { key: 'mainNetRatio', label: t`主力占比`, format: 'percent' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        { key: 'amount', label: t`成交额`, format: 'compact', signed: false },
      ],
    },
  ],
})

/** 人气榜与飙升榜：同花顺热榜的一小时榜，按名次；标签是几天几板，概念是上游给的标签。点一行联动到这只票。 */
const hotList = (title: string, list: 'popularity' | 'soaring'): AnalysisDefinition => ({
  title,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: query('cn.hotStocks', { list }),
      columns: [
        { key: 'rank', label: t`名次`, format: 'number', digits: 0, signed: false },
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        { key: 'tag', label: t`标签`, format: 'text' },
        { key: 'concepts', label: t`概念`, format: 'text' },
      ],
    },
  ],
})
export const cnPopularity = (): AnalysisDefinition => hotList(t`人气榜`, 'popularity')
export const cnSoaring = (): AnalysisDefinition => hotList(t`飙升榜`, 'soaring')

const intraday = query('cn.intraday')
/** 分时里的一个指数：品种编号里的点换成下划线当列名（pivot 出的列名，点在表达式里会被当成取属性）。 */
const INTRADAY_LINES = [
  { key: '000001_XSHG', label: () => t`上证` },
  { key: '399001_XSHE', label: () => t`深成` },
  { key: '399006_XSHE', label: () => t`创业板` },
  { key: '000688_XSHG', label: () => t`科创 50` },
]

/**
 * 分时（复盘吧看盘工作台「分时」）：四个指数的分时涨跌画在同一张图上（同一个单位，比四个小图更好比强弱），
 * 下面是两市累计成交额的今天对昨天同一时刻（沪市综指加深证综指，同涨跌家数的口径），看放量还是缩量。
 */
export const cnIntraday = (): AnalysisDefinition => ({
  title: t`分时`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['lines', 'amount'] },
    {
      id: 'lines',
      component: 'Series',
      label: t`分时涨跌`,
      rows: {
        call: 'transform',
        args: {
          input: intraday,
          steps: [
            { filter: "datum.symbol !== '399106.XSHE'" },
            { calculate: "replace(datum.symbol, '.', '_')", as: 'key' },
            { pivot: 'key', value: 'changePercent', groupby: ['time', 'clock'] },
          ],
        },
      },
      xField: 'clock',
      series: INTRADAY_LINES.map((line) => ({ field: line.key, label: line.label() })),
      format: 'percent',
    },
    {
      id: 'amount',
      component: 'Series',
      label: t`两市累计成交额：今天对昨天`,
      rows: {
        call: 'transform',
        args: {
          input: intraday,
          steps: [
            { filter: "datum.symbol === '000001.XSHG' || datum.symbol === '399106.XSHE'" },
            {
              aggregate: [
                { op: 'sum', field: 'cumAmount', as: 'today' },
                { op: 'sum', field: 'prevCumAmount', as: 'yesterday' },
              ],
              groupby: ['time', 'clock'],
            },
          ],
        },
      },
      xField: 'clock',
      series: [
        { field: 'today', label: t`今天` },
        { field: 'yesterday', label: t`昨天` },
      ],
      format: 'compact',
    },
  ],
})

/** 大盘直播：东方财富 7×24 快讯，新的在上面；第二行是正文，标红的重点写「重要」。 */
export const cnNews = (): AnalysisDefinition => ({
  title: t`大盘直播`,
  components: [
    {
      id: 'root',
      component: 'Feed',
      rows: query('cn.news'),
      timeField: 'time',
      nameField: 'title',
      typeField: 'important',
      map: { true: t`重要`, false: '' },
      detailField: 'summary',
      keyField: 'id',
      limit: 50,
    },
  ],
})
