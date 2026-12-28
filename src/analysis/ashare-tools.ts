// SPDX-License-Identifier: AGPL-3.0-only
import { FEAR_GREED_FETCH_DAYS } from '@katanaview/market/cn-fear-greed'
import { t } from '@lingui/core/macro'
import { i18n } from '../i18n/i18n'
import type { AnalysisDefinition, Intent } from './definition'
import { CN_PENDING, pendingDefinition } from './cn-pending'
import {
  cnBoardMembers,
  cnNewHigh,
  cnPeriodRank,
  cnRps,
  cnSentimentHistory,
  cnSimilarDays,
  cnSinaBoards,
} from './history-tools'
import {
  cnEarningEffect,
  cnHotOverview,
  cnRealHeat,
  cnReviewRegime,
  cnShortTerm,
  cnStrength,
  cnTopConcepts,
} from './review-tools'
import { cnMarketRegime, cnRegimeLadder, cnRegimePhases, cnRegimeTrend } from './regime-tools'
import { cnAnnouncements, cnAuction, cnFutures, cnFuturesOI, cnGlobalIndices, cnOverseas } from './premarket-tools'
import { cnTechnicalRating } from './rating-tool'
import { cnCloseCompare, cnDailyDigest } from './digest-tools'
import type { BuiltInTool } from './tools'
import { cnBoardRotation } from './board-rotation-tool'
import { cnAuctionHold } from './auction-hold-tool'
import { cnNearLimit } from './near-limit-tool'
import { cnLimitUpList, cnMarketStrip, cnSealOutcome, cnThemeLanes } from './board-density-tools'
import { cnBoardQuadrant } from './board-quadrant-tool'
import { cnLadderReplay } from './ladder-replay-tool'
import { cnMoneyShift } from './money-shift-tool'
import { cnNextSeal } from './next-seal-tool'
import { cnBoardStrength } from './board-strength-tool'
import { cnFormulaScreen } from './formula-tool'
import { cnFinancials } from './financials-tool'
import { cnAbnormalEdge } from './abnormal-edge-tool'
import { cnBoardRankRotation, cnDayLadder, cnMainline, cnMarketPhase, cnThemeMembers } from './cycle-tools'
import { cnLimitDesk, cnTurnoverForecast } from './limit-desk-tool'
import { cnFocusToday, cnPrevToday, cnRecapHead } from './desk-tools'
import { cnSealBook } from './seal-book-tool'
import { cnMarketStatsTool, cnMarketTrendTool } from './market-trend-tools'
import { cnMinuteSignals } from './minute-signals-tool'
import { cnEvents } from './cn-events-tool'
import { cnKeyNews } from './key-news-tool'
import { cnBullHistory } from './bull-history-tool'
import { cnReminders } from './reminder-tool'
import { cnAuctionScore } from './auction-score-tool'

// A 股的内置工具（#448，决策记录 0030）：市场宽度、涨停梯队、涨停池、热门板块、盘中异动、龙虎榜与龙虎榜席位。
// 数都来自本机服务登记的标准数据集（市场包 wire/cn/），连上「A 股公开数据」或任何提供同名数据集的源就能用，不写死哪一家；
// 功能清单照 tick-stock-panel（看板、连板梯队、异动监控、复盘里的龙虎榜），交互与版式照我们自己的分析组件（表、分组列表、分布柱、时间流）。
// 交易日绑联动组的 /tradeDate（没选是最近一个有数据的交易日）；点一行换联动组的品种，板块那一行换联动组的板块。
// query 取的表里，单位是 % 的列已经换成小数（functions.ts），所以这里的百分比列一律按小数写。
// 文案走 Lingui（决策记录 0034）：定义在读的时候才造，名字和说明用当时的语言。

/**
 * 待定（测量票 #1969）：看板里各表显示几行没有实测，是按 1600×900 一屏放得下的行数估的；定了以后只改这里。
 * 没有照复盘吧的条数：它的页面读不到逐表的条数（待核对）。
 */
const BOARD_ROWS = { rank: 50, boards: 80, feed: 80, intraday: 120, themes: 40, live: 50, themeCards: 12 } as const

/**
 * 封单额「大」的线：1 亿元。#2194 的规格定的（OpenBB 补充里「涨停池封单额 > 1 亿」，用户 2026-11-21 说部分学 OpenBB），
 * 没有按历史分位数实测；定了以后只改这里（测量票另开前这是待定的数）。
 */
const SEAL_HEAVY = 1e8

const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string | { '@path': string }, params?: Record<string, unknown>) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})
/** 译文拼进表达式的字符串字面量：双引号加转义，译文里带引号或反斜杠也不会把表达式写坏（2026-11-14 #1761 独立审）。 */
const literal = (text: string) => JSON.stringify(text)
const field = (table: unknown, column: string) => ({ '@call': 'field', args: { table, column } })

/**
 * 指数名按界面语言写：模拟源给的是英文名（真实源给中文名，对不上的原样显示），译文在 .po 里，中文界面是中文名。
 * 键是模拟源的名字（packages/market/src/sim/cn-snapshot.ts 的 SIM_INDICES）。
 */
const indexNames = (): Record<string, string> => ({
  'SSE Composite': t`上证指数`,
  'SZSE Component': t`深证成指`,
  ChiNext: t`创业板指`,
  'STAR 50': t`科创 50`,
  'CSI 300': t`沪深 300`,
  'CSI 500': t`中证 500`,
  'CSI 1000': t`中证 1000`,
  'SSE 50': t`上证 50`,
  'BSE 50': t`北证 50`,
})

const sentimentOf = (params?: Record<string, unknown>) => query('cn.sentiment', params)

/** 涨停 · 炸板 · 跌停三段的比例条（梯队和市场宽度都用）。 */
const limitBar = (id: string, rows: unknown) => ({
  id,
  component: 'SegmentBar',
  label: t`涨停 · 炸板 · 跌停`,
  rows,
  segments: [
    { label: t`涨停`, field: 'limitUp', tone: 'up' },
    { label: t`炸板`, field: 'broken', tone: 'warn' },
    { label: t`跌停`, field: 'limitDown', tone: 'down' },
  ],
})

// 「连板梯队」同时是数据集 cn.ladder 的名字（英文写 Limit-up ladder），这里用自己的 id，英文写 Board ladder，目录里才分得开两个梯队。
const LADDER_GROUPS_NAME = () => t({ id: 'analysis.tool.cn-ladder-groups.name', message: '连板梯队' })

// 一、涨停梯队：按连板数分组，组头写晋级 k/n；没接上的（炸板、跌停、没涨停）放组尾。
// forMasthead 为真是「连板梯队」：不画最高板与封板率，给报头（市场状态条）已有这两个数的看板用（决策记录 0059「同屏不重复」，
// 照 #2229 把涨跌分布从市场宽度里拆出来的做法另开一个工具）；晋级率几项报头没有，留着。
function ladder(forMasthead = false): AnalysisDefinition {
  const sentiment = sentimentOf(DATE)
  // 龙头与最多题材（#2463，照复盘吧复盘页的报头，2026-11-29 读）：都只算今天封住的票。
  // 龙头 = 连板数最高的那只，同高取首封最早的；最多题材 = 封板票里出现次数最多的题材。来源没给题材时这一项是「—」。
  const sealed = { filter: "datum.status === 'sealed'" }
  const first = (steps: unknown[], sort: unknown[]) => ({
    '@call': 'transform',
    args: {
      input: query('cn.ladder', DATE),
      steps: [...steps, { window: [{ op: 'row_number', as: 'rank' }], sort }, { filter: 'datum.rank === 1' }],
    },
  })
  const leader = first(
    [sealed],
    [
      { field: 'tier', order: 'descending' },
      { field: 'firstSealedAt', order: 'ascending' },
    ],
  )
  const topTheme = first(
    [sealed, { filter: 'datum.theme !== null' }, { aggregate: [{ op: 'count', as: 'count' }], groupby: ['theme'] }],
    [
      { field: 'count', order: 'descending' },
      { field: 'theme', order: 'ascending' },
    ],
  )
  return {
    title: forMasthead ? LADDER_GROUPS_NAME() : t`涨停梯队`,
    dataModel: { status: [] },
    components: [
      { id: 'root', component: 'Column', children: ['breadth', 'readouts', 'pills', 'list', 'note'] },
      limitBar('breadth', sentiment),
      {
        id: 'readouts',
        component: 'Row',
        children: forMasthead
          ? ['leader', 'topTheme', 'tier2', 'p12', 'p23']
          : ['height', 'leader', 'topTheme', 'seal', 'tier2', 'p12', 'p23'],
      },
      ...metric('leader', t`龙头`, [
        { value: field(leader, 'name'), format: 'text' },
        ' ',
        { value: field(leader, 'tier'), format: 'number', digits: 0, signed: false },
        ` ${t`板`}`,
      ]),
      ...metric('topTheme', t`最多题材`, [
        { value: field(topTheme, 'theme'), format: 'text' },
        ' ',
        { value: field(topTheme, 'count'), format: 'number', digits: 0, signed: false },
        ` ${t`只`}`,
      ]),
      {
        id: 'height',
        component: 'Readout',
        label: t`最高板`,
        value: field(sentiment, 'maxStreak'),
        format: 'number',
        digits: 0,
        size: 'lg',
      },
      {
        id: 'seal',
        component: 'Readout',
        label: t`封板率`,
        value: field(sentiment, 'sealRate'),
        format: 'percent',
        digits: 1,
        signed: false,
      },
      {
        id: 'tier2',
        component: 'Readout',
        label: t`2 板及以上`,
        value: field(sentiment, 'tier2Plus'),
        format: 'number',
        digits: 0,
      },
      {
        id: 'p12',
        component: 'Readout',
        label: t`1 进 2 晋级率`,
        value: field(sentiment, 'promote1to2'),
        format: 'percent',
        digits: 1,
        signed: false,
      },
      {
        id: 'p23',
        component: 'Readout',
        label: t`2 进 3 晋级率`,
        value: field(sentiment, 'promote2to3'),
        format: 'percent',
        digits: 1,
        signed: false,
      },
      {
        id: 'pills',
        component: 'FilterPills',
        label: t`状态`,
        value: { '@path': '/status' },
        multiple: true,
        options: [
          { label: t`封板`, value: 'sealed' },
          { label: t`炸板`, value: 'broken' },
          { label: t`跌停`, value: 'limitDown' },
          { label: t`没涨停`, value: 'missed' },
        ],
      },
      {
        id: 'list',
        component: 'GroupedList',
        rows: query('cn.ladder', DATE),
        groupBy: 'tier',
        // {value} 是组件自己换的占位符，不能进 Lingui 的消息（花括号会被当成它的变量）。
        groupLabel: `{value} ${t`板`}`,
        progress: { label: t`晋级`, done: 'tierPromoted', total: 'tierCandidates' },
        mutedField: 'status',
        mutedValues: ['broken', 'missed', 'limitDown'],
        mutedLabel: t`未晋级`,
        filterField: 'status',
        filterValues: { '@path': '/status' },
        matchField: 'industry',
        matchValue: { '@path': '/sector' },
        matchEmpty: t`这个板块筛不到涨停的票：梯队只能按行业筛，概念板块筛不了`,
        link: 'symbol',
        empty: t`这一天没有涨停`,
        // 状态列、板块标用 KatanaUI 的 A 股列（#2194）：封板 / 炸板 / 跌停画成涨停状态胶囊，昨天在这一档今天没涨停的写「没涨停」淡字；
        // 连板数是组头（「3 板」），行里不再画一列连板徽标（同一个数不写两遍）。
        columns: [
          { key: 'name', label: t`名称`, item: 'symbol' },
          { key: 'symbol', label: t`板块`, item: 'board', nameKey: 'name' },
          { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
          // 分时小图与题材（#2463，照复盘吧连板天梯的卡片）：没有的那一格写「—」。
          { key: 'spark', label: t`分时`, item: 'spark' },
          { key: 'theme', label: t`题材`, format: 'text' },
          { key: 'firstSealedAt', label: t`首封`, format: 'clock' },
          { key: 'sealAmount', label: t`封单额`, format: 'cnAmount' },
          { key: 'breaks', label: t`开板`, format: 'number', digits: 0 },
          { key: 'industry', label: t`行业`, format: 'text' },
          // 状态是梯队要读的那一列（#2878）：格子窄要收列时先收题材、行业这些，它排在名称与涨跌幅之后。
          { key: 'status', label: t`状态`, item: 'limitStatus', map: { missed: t`没涨停` }, pin: true },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        // 连板梯队不画封板率，说明里也不写它的算法（说的是屏上没有的数）。
        text: forMasthead
          ? t`晋级率 = 昨天 n 板的票里今天封到 n + 1 板的占比。组头的「晋级 k/n」是这一档从低一档晋级上来的只数。数据来自东方财富的公开网页接口，不是官方 API，上游只留约 30 个交易日。`
          : t`封板率 = 涨停 ÷（涨停 + 炸板）。晋级率 = 昨天 n 板的票里今天封到 n + 1 板的占比。组头的「晋级 k/n」是这一档从低一档晋级上来的只数。数据来自东方财富的公开网页接口，不是官方 API，上游只留约 30 个交易日。`,
      },
    ].filter((item) => !(forMasthead && (item.id === 'height' || item.id === 'seal'))),
  }
}

// 二、涨停池：涨停、炸板、跌停、昨日涨停四张表，一个下拉切。四张表的列不全一样，这一张没有的列写「—」。
// 涨停状态（回封、封板、炸板、跌停）由池子与开板次数算：涨停池里开过板又封回的是回封，炸板池都是炸板，跌停池都是跌停，昨日涨停没有状态。
// 连板只给涨停一族（跌停池的 streak 是连续跌停的天数，不是连板，单列「连跌停」）。
function pools(): AnalysisDefinition {
  return {
    title: t`涨停池`,
    dataModel: { params: { pool: 'cn.limitUp' } },
    components: [
      { id: 'root', component: 'Column', children: ['pool', 'table', 'note'] },
      {
        id: 'pool',
        component: 'Select',
        label: t`池子`,
        value: { '@path': '/params/pool' },
        options: [
          { value: 'cn.limitUp', label: t`涨停` },
          { value: 'cn.broken', label: t`炸板` },
          { value: 'cn.limitDown', label: t`跌停` },
          { value: 'cn.prevLimitUp', label: t`昨日涨停` },
        ],
      },
      {
        id: 'table',
        component: 'Table',
        rows: {
          '@call': 'transform',
          args: {
            input: query({ '@path': '/params/pool' }, DATE),
            params: { '@path': '/params' },
            steps: [
              {
                calculate:
                  "pool === 'cn.broken' ? 'broken' : pool === 'cn.limitDown' ? 'limitDown' : pool === 'cn.prevLimitUp' ? null : (datum.breaks > 0 ? 'resealed' : 'sealed')",
                as: 'limitStatus',
              },
              { calculate: "pool === 'cn.limitDown' ? null : datum.streak", as: 'boards' },
              { calculate: "pool === 'cn.limitDown' ? datum.streak : null", as: 'downStreak' },
            ],
          },
        },
        link: 'symbol',
        empty: t`这一天这个池子是空的`,
        columns: [
          { key: 'name', label: t`名称`, item: 'symbol' },
          { key: 'symbol', label: t`板块`, item: 'board', nameKey: 'name' },
          { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
          { key: 'price', label: t`现价`, format: 'price', signed: false },
          { key: 'boards', label: t`连板`, item: 'streak' },
          { key: 'downStreak', label: t`连跌停`, format: 'number', digits: 0, signed: false },
          { key: 'limitStatus', label: t`状态`, item: 'limitStatus' },
          { key: 'firstSealedAt', label: t`首封`, format: 'clock' },
          // 封单额大于 1 亿的标涨色：1 亿是 #2194 规格定的线（OpenBB 补充里「涨停池封单额 > 1 亿」），不是实测分位数。
          {
            key: 'sealAmount',
            label: t`封单额`,
            format: 'cnAmount',
            rules: [{ gt: SEAL_HEAVY, tone: 'up' }],
          },
          { key: 'breaks', label: t`开板`, format: 'number', digits: 0 },
          { key: 'amount', label: t`成交额`, format: 'cnAmount' },
          { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
          { key: 'floatMarketCap', label: t`流通市值`, format: 'cnAmount' },
          { key: 'industry', label: t`行业`, format: 'text' },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`四个池子的列不全一样：炸板池没有连板和封单额，跌停池的首封是空的、连板那一列换成连跌停，昨日涨停没有封单与状态；没有的格子写「—」。回封是开过板又封回的涨停。封单额大于 1 亿的标涨色。昨日涨停的涨跌幅是今天的表现。数据来自东方财富的公开网页接口，不是官方 API。`,
      },
    ],
  }
}

// 三、龙虎榜（#2463 做深）：报头五个数、筛选、一只票一行后面挂一排席位；点一行换联动组的品种。
// 结构照复盘吧「复盘总览 › 龙虎榜」的个股视图（84x.cn/t/white?view=lhb，2026-11-29 读）：上榜、封板上榜、营业部席位、机构净买、北向；筛选六档；
// 行里是名称、连板、涨跌幅、净买入、题材、席位一排。它的游资外号（营业部 → 外号的对应表）我们没有，席位写营业部简称。
// 逐条上榜原因的那张旧表没有丢：同一只票几条原因在这里合成一行（取日榜里排最前的那条），原因写在最后一列。
function dragonTiger(): AnalysisDefinition {
  const stocks = query('cn.dragonTigerStocks', DATE)
  const seats = query('cn.dragonTigerDay', DATE)
  const one = (input: unknown, steps: unknown[]) => ({ '@call': 'transform', args: { input, steps } })
  const count = (input: unknown, filter?: string) =>
    field(one(input, [...(filter ? [{ filter }] : []), { aggregate: [{ op: 'count', as: 'n' }] }]), 'n')
  const netOf = (kind: string) =>
    field(
      one(seats, [
        { filter: `datum.kind === '${kind}'` },
        { aggregate: [{ op: 'sum', field: 'netAmount', as: 'net' }] },
      ]),
      'net',
    )
  const branches = field(
    one(seats, [{ filter: "datum.kind === 'branch'" }, { aggregate: [{ op: 'distinct', field: 'seat', as: 'n' }] }]),
    'n',
  )
  // 筛选的六档：封板看涨停池；游资净买 / 净卖看营业部席位的净额合计；合力是净买入的营业部不少于两个（复盘吧没写它的口径，待核对）；机构是有机构专用席位。
  const FILTERS: Record<string, string> = {
    sealed: 'datum.sealed === true',
    branchBuy: 'datum.branchNet > 0',
    branchSell: 'datum.branchNet < 0',
    joint: 'datum.branchBuyers >= 2',
    institution: 'datum.institutionSeats > 0',
  }
  // 药丸是单选的清单（空的是全部）：选了哪一档就按那一档的条件筛。
  const picked = Object.entries(FILTERS)
    .map(([value, expr]) => `indexof(show, '${value}') >= 0 ? ${expr} : `)
    .join('')
  // 每一档的只数写在药丸上：每一行按条件记 0 / 1 再求和（同复盘吧筛选上的数）。
  const hits = one(stocks, [
    ...Object.entries(FILTERS).map(([value, expr]) => ({ calculate: `${expr} ? 1 : 0`, as: value })),
    { aggregate: Object.keys(FILTERS).map((value) => ({ op: 'sum', field: value, as: value })) },
  ])
  return {
    title: t`龙虎榜`,
    dataModel: { show: [] },
    components: [
      { id: 'root', component: 'Column', children: ['head', 'show', 'board', 'note'] },
      { id: 'head', component: 'Row', children: ['listed', 'sealed', 'branches', 'institution', 'northbound'] },
      {
        id: 'listed',
        component: 'Readout',
        label: t`上榜`,
        value: count(stocks),
        format: 'number',
        digits: 0,
        size: 'lg',
      },
      {
        id: 'sealed',
        component: 'Readout',
        label: t`封板上榜`,
        value: count(stocks, 'datum.sealed === true'),
        format: 'number',
        digits: 0,
      },
      { id: 'branches', component: 'Readout', label: t`营业部席位`, value: branches, format: 'number', digits: 0 },
      {
        id: 'institution',
        component: 'Readout',
        label: t`机构净买`,
        value: netOf('institution'),
        format: 'cnAmount',
        signed: true,
      },
      {
        id: 'northbound',
        component: 'Readout',
        label: t`北向净买`,
        value: netOf('northbound'),
        format: 'cnAmount',
        signed: true,
      },
      {
        id: 'show',
        component: 'FilterPills',
        label: t`筛选`,
        value: { '@path': '/show' },
        counts: hits,
        options: [
          { value: 'sealed', label: t`封板` },
          { value: 'branchBuy', label: t`营业部净买` },
          { value: 'branchSell', label: t`营业部净卖` },
          { value: 'joint', label: t`合力` },
          { value: 'institution', label: t`机构` },
        ],
      },
      {
        id: 'board',
        component: 'Table',
        rows: {
          '@call': 'transform',
          args: { input: stocks, steps: [{ filter: `${picked}true` }], params: { show: { '@path': '/show' } } },
        },
        link: 'symbol',
        sortBy: 'netBuyAmount',
        descending: true,
        empty: t`这一天这一档没有票上榜`,
        // 净买入放第二列（#2663）：它是这张表的主数，窄格收列时跟名称一起留着（DataTable 的列优先级认第一个数值列）；原来涨跌幅在前，
        // 640px 的格子里只剩名称与涨跌幅，净买入与席位都收进「+N 列」。席位仍是 pin，紧跟主数留着。
        columns: [
          { key: 'name', label: t`名称`, item: 'symbol' },
          { key: 'netBuyAmount', label: t`净买入`, format: 'cnAmount', item: 'centerBar', pin: true },
          { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
          { key: 'streak', label: t`连板`, item: 'streak', pin: true },
          // 点开是买入前五、卖出前五（#2663）。
          {
            key: 'seats',
            label: t`席位`,
            item: 'seats',
            pin: true,
            map: { institution: t`机构`, northbound: t`北向` },
          },
          { key: 'theme', label: t`题材`, format: 'text' },
          { key: 'reason', label: t`上榜原因`, format: 'text' },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`一只票一行：同一天有几条上榜原因的，取日榜里排最前的那条（席位也只取那一条的，免得同一个席位算两遍）。席位一排按净额的绝对值从大到小，最多列四个（只写名字，金额在悬停里），多的写「+N」；点这一排看这只票的买入前五、卖出前五，营业部后面写近三月买入上榜次数与上榜后 3 天上涨概率（东方财富给的）。净买是涨色、净卖是跌色；机构专用席位上游不给具体机构，北向是沪股通与深股通专用席位，其余写营业部简称：游资外号没有可靠的公开来源，不编。封板、连板来自当天的涨停池，题材来自涨停原因，取不到时写「—」。「合力」是净买入的营业部席位不少于两个，是我们自定的口径。当天的榜北京时间 18:00 之后才有。数据来自东方财富的公开网页接口，不是官方 API。`,
      },
    ],
  }
}

// 三之一、龙虎榜席位榜（#2463）：一个席位一行，看它这一天碰了几只票、买了多少卖了多少。照复盘吧龙虎榜的「游资」视图（2026-11-29 读）。
function dragonTigerTraders(): AnalysisDefinition {
  const seats = query('cn.dragonTigerDay', DATE)
  // 每一类有几个席位，写在药丸上：先按席位合成一行，再按类别各记 0 / 1 求和。
  const KINDS = ['branch', 'institution', 'northbound']
  const kinds = {
    '@call': 'transform',
    args: {
      input: seats,
      steps: [
        { aggregate: [{ op: 'count', as: 'n' }], groupby: ['seat', 'kind'] },
        ...KINDS.map((kind) => ({ calculate: `datum.kind === '${kind}' ? 1 : 0`, as: kind })),
        { aggregate: KINDS.map((kind) => ({ op: 'sum', field: kind, as: kind })) },
      ],
    },
  }
  return {
    title: t`龙虎榜席位榜`,
    dataModel: { kind: [] },
    components: [
      { id: 'root', component: 'Column', children: ['kind', 'board', 'note'] },
      {
        id: 'kind',
        component: 'FilterPills',
        label: t`席位类别`,
        value: { '@path': '/kind' },
        counts: kinds,
        options: [
          { value: 'branch', label: t`营业部` },
          { value: 'institution', label: t`机构` },
          { value: 'northbound', label: t`北向` },
        ],
      },
      {
        id: 'board',
        component: 'Table',
        rows: {
          '@call': 'transform',
          args: {
            input: seats,
            steps: [
              { filter: 'length(kind) === 0 || indexof(kind, datum.kind) >= 0' },
              {
                aggregate: [
                  { op: 'distinct', field: 'symbol', as: 'stocks' },
                  { op: 'sum', field: 'buyAmount', as: 'buyAmount' },
                  { op: 'sum', field: 'sellAmount', as: 'sellAmount' },
                  { op: 'sum', field: 'netAmount', as: 'netAmount' },
                ],
                groupby: ['seat', 'kind'],
              },
            ],
            params: { kind: { '@path': '/kind' } },
          },
        },
        sortBy: 'netAmount',
        descending: true,
        absolute: true,
        empty: t`这一天这一类没有席位上榜`,
        columns: [
          { key: 'seat', label: t`席位`, format: 'text' },
          {
            key: 'kind',
            label: t`类别`,
            item: 'badge',
            map: { institution: t`机构`, northbound: t`北向`, branch: t`营业部` },
          },
          { key: 'stocks', label: t`涉及股票`, format: 'number', digits: 0, signed: false },
          { key: 'buyAmount', label: t`买入额`, format: 'cnAmount' },
          { key: 'sellAmount', label: t`卖出额`, format: 'cnAmount' },
          { key: 'netAmount', label: t`净额`, format: 'cnAmount', item: 'centerBar' },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`一个席位一行，把它这一天在各只上榜票上的买卖加起来，按净额的绝对值从大到小。机构专用席位上游不分具体机构，所有机构合成一行；北向按沪股通、深股通专用席位各一行。同一只票几条上榜原因只算一条。口径与取数同「龙虎榜」。`,
      },
    ],
  }
}

/** Vega 表达式：金额写成万 / 亿（同 cnAmountText 的口径，≥ 1 亿写亿、两位小数，其余写万、取整）。单位字走翻译，拼成字面量。 */
const cnAmountExpr = (x: string) =>
  `(abs(${x}) >= 1e8 ? format(${x} / 1e8, ',.2f') + ${literal(t`亿`)} : format(${x} / 1e4, ',.0f') + ${literal(t`万`)})`

// 三之二、龙虎榜席位：联动组当前品种那一天的买入前五与卖出前五。要先有品种（面板的空态会说）。
// 一只票同一天几条上榜原因（日涨幅偏离 7%、连续三日累计偏离 20%……）各有一份买卖前五：按上榜原因分组（#2663 设计评审：
// 原来一张平表里同一批席位从第 1 名到第 5 名重复出现两三遍，像 bug），组头写原因与那份榜买入前五合计、卖出前五合计；
// 组里买入榜在前、卖出榜在后，各按名次。
function dragonTigerSeats(): AnalysisDefinition {
  const buyTotal = 'groupBuy'
  const sellTotal = 'groupSell'
  return {
    title: t`龙虎榜席位`,
    components: [
      { id: 'root', component: 'Column', children: ['seats', 'note'] },
      {
        id: 'seats',
        component: 'GroupedList',
        rows: {
          '@call': 'transform',
          args: {
            input: query('cn.dragonTigerSeats', { ...DATE, symbol: { '@path': '/symbol' } }),
            steps: [
              { calculate: "datum.side === 'buy' ? datum.buyAmount : 0", as: 'buyPart' },
              { calculate: "datum.side === 'sell' ? datum.sellAmount : 0", as: 'sellPart' },
              {
                window: [
                  { op: 'sum', field: 'buyPart', as: buyTotal },
                  { op: 'sum', field: 'sellPart', as: sellTotal },
                ],
                groupby: ['reason'],
                frame: [null, null],
              },
              {
                calculate: `(datum.reason || ${literal(t`上榜原因没写`)}) + ${literal(t` · 买入前五 `)} + ${cnAmountExpr(`datum.${buyTotal}`)} + ${literal(t` · 卖出前五 `)} + ${cnAmountExpr(`datum.${sellTotal}`)}`,
                as: 'group',
              },
              { calculate: "(datum.side === 'buy' ? 0 : 100) + datum.rank", as: 'order' },
            ],
          },
        },
        groupBy: 'group',
        sortBy: 'order',
        empty: t`这只票这一天没有上榜`,
        // 列的次序（#2663）：席位（简称，悬停与复制是全名）与净额在前，窄格收列时留着，方向紧跟（pin）。
        columns: [
          { key: 'seatShort', label: t`席位`, item: 'seatName' },
          { key: 'netAmount', label: t`净额`, format: 'cnAmount', item: 'centerBar' },
          {
            key: 'side',
            label: t`方向`,
            item: 'badge',
            tones: { buy: 'up', sell: 'down' },
            map: { buy: t`买入榜`, sell: t`卖出榜` },
            pin: true,
          },
          // 买入额、卖出额在类别与名次前面（浏览器走查：480px 宽的格子里买卖额被收进「+N 列」，留着的却是名次，
          // 而行已经按名次排好、席位名里也看得出机构与北向）。
          { key: 'buyAmount', label: t`买入额`, format: 'cnAmount' },
          { key: 'sellAmount', label: t`卖出额`, format: 'cnAmount' },
          {
            key: 'kind',
            label: t`类别`,
            item: 'badge',
            map: { institution: t`机构`, northbound: t`北向`, branch: t`营业部` },
          },
          { key: 'rank', label: t`名次`, format: 'number', digits: 0, signed: false },
          { key: 'buyTimes3m', label: t`近三月上榜`, format: 'number', digits: 0, signed: false },
          { key: 'riseRate3d', label: t`3 日上涨率`, format: 'percent', signed: false },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`看的是联动组当前的品种：在「龙虎榜」里点一行，或在工具条上选品种。同一天几条上榜原因（如日涨幅偏离、连续三日累计偏离）各有一份买入前五、卖出前五，按原因分组，组头写那份榜买入前五与卖出前五的合计；按「累计偏离」上榜的是多日合计。机构专用席位上游不给具体机构。「近三月上榜」是近三月内这个营业部买入个股的上榜次数，「3 日上涨率」是所买个股上榜后 3 天的上涨概率，都是东方财富给的；机构与北向的这两个数是所有机构（所有北向）合起来的，看营业部的才有意义。数据来自东方财富的公开网页接口，不是官方 API。`,
      },
    ],
  }
}

/**
 * 龙虎榜 Top5 的「5」（#2663）。依据：TSP 复盘上下文的「机构净买居前」「活跃游资」都取前 5（shy3130/tick-stock-panel 28c6fcb，
 * backend/app/services/dragon_tiger.py:275 的 build_recap_context，`[:5]`，2026-12-20 读）；全部在「龙虎榜」与「龙虎榜席位榜」里。
 */
const DRAGON_TIGER_TOP = 5

/**
 * 按排序档取前 DRAGON_TIGER_TOP 行。order 是药丸写的清单（空的当「净买最多」）。
 * 净买最多只取净额为正的、净卖最多只取净额为负的（#2663 设计评审：净卖最多里混着净买为正的票）；不足五个就少几行，不拿反方向的补；
 * 涉及最多不看方向。再按排序键 key 从大到小编号 place，同键按净额的绝对值。net 是净额的字段。
 */
const ORDER_SELL = "indexof(order, 'sell') >= 0"
const ORDER_COUNT = "indexof(order, 'count') >= 0"
const topRows = (input: unknown, steps: unknown[], net: string, count: string) => ({
  '@call': 'transform',
  args: {
    input,
    steps: [
      ...steps,
      { filter: `${ORDER_COUNT} ? true : ${ORDER_SELL} ? datum.${net} < 0 : datum.${net} > 0` },
      { calculate: `${ORDER_SELL} ? -datum.${net} : ${ORDER_COUNT} ? datum.${count} : datum.${net}`, as: 'key' },
      { calculate: `abs(datum.${net})`, as: 'size' },
      {
        window: [{ op: 'row_number', as: 'place' }],
        sort: [
          { field: 'key', order: 'descending' },
          { field: 'size', order: 'descending' },
        ],
      },
      { filter: `datum.place <= ${DRAGON_TIGER_TOP}` },
    ],
    params: { order: { '@path': '/order' } },
  },
})

// 三之三、龙虎榜 Top5（#2663）：机构 Top5（按票）与营业部 Top5（按席位），排序可切净买最多、净卖最多、涉及最多。
// 照 TSP 复盘页的 DragonTigerCard（shy3130/tick-stock-panel 28c6fcb，frontend/src/custom/review/Page.tsx:1286 起，MIT，2026-12-20 读，只学功能与口径）：
// 它的三榜是全部 / 机构 / 游资，机构按票、游资按席位，席位下挂关联股票。我们不同的：没有游资外号（没有可靠的公开来源），游资榜写成营业部榜；
// 营业部那一行直接列它碰的票，点票联动图表，「N 只」点开看每只的买卖；排序换的是取哪五个，不只是这五个怎么排；跟联动组的交易日走。
function dragonTigerTop(): AnalysisDefinition {
  const stocks = query('cn.dragonTigerStocks', DATE)
  const seats = query('cn.dragonTigerDay', DATE)
  return {
    title: t`龙虎榜 Top5`,
    dataModel: { order: ['net'] },
    components: [
      {
        id: 'root',
        component: 'Column',
        children: ['institutionHead', 'institution', 'branchTitle', 'branch', 'note'],
      },
      // 排序跟机构那一节的标题同一行（设计评审：原来下拉单独占一行加标签），是一排单选药丸，两张表一起换。
      { id: 'institutionHead', component: 'Row', children: ['institutionTitle', 'order'] },
      { id: 'institutionTitle', component: 'Text', variant: 'title', text: t`机构 · 前 5 只票` },
      {
        id: 'order',
        component: 'FilterPills',
        label: t`排序`,
        value: { '@path': '/order' },
        options: [
          { value: 'net', label: t`净买最多` },
          { value: 'sell', label: t`净卖最多` },
          { value: 'count', label: t`涉及最多` },
        ],
      },
      {
        id: 'institution',
        component: 'Table',
        rows: topRows(stocks, [{ filter: 'datum.institutionSeats > 0' }], 'institutionNet', 'institutionSeats'),
        link: 'symbol',
        sortBy: 'place',
        empty: t`这一天这一档没有机构上榜的票`,
        columns: [
          { key: 'name', label: t`名称`, item: 'symbol' },
          { key: 'institutionNet', label: t`机构净买`, format: 'cnAmount', item: 'centerBar' },
          { key: 'institutionBuy', label: t`机构买入`, format: 'cnAmount' },
          { key: 'institutionSell', label: t`机构卖出`, format: 'cnAmount' },
          { key: 'institutionSeats', label: t`机构席位`, format: 'number', digits: 0, signed: false },
          { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        ],
      },
      { id: 'branchTitle', component: 'Text', variant: 'title', text: t`营业部 · 前 5 个` },
      {
        id: 'branch',
        component: 'Table',
        rows: topRows(
          seats,
          [
            { filter: "datum.kind === 'branch'" },
            {
              aggregate: [
                { op: 'sum', field: 'buyAmount', as: 'buyAmount' },
                { op: 'sum', field: 'sellAmount', as: 'sellAmount' },
                { op: 'sum', field: 'netAmount', as: 'netAmount' },
                { op: 'distinct', field: 'symbol', as: 'count' },
                { op: 'values', field: 'symbol', as: 'stocks' },
              ],
              groupby: ['seat', 'seatShort'],
            },
          ],
          'netAmount',
          'count',
        ),
        sortBy: 'place',
        empty: t`这一天这一档没有营业部`,
        columns: [
          { key: 'seatShort', label: t`营业部`, item: 'seatName' },
          { key: 'netAmount', label: t`净买`, format: 'cnAmount', item: 'centerBar' },
          { key: 'stocks', label: t`涉及`, item: 'stocks', nameKey: 'seatShort', pin: true },
          { key: 'buyAmount', label: t`买入`, format: 'cnAmount' },
          { key: 'sellAmount', label: t`卖出`, format: 'cnAmount' },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`跟联动组的交易日走。机构按票排：一只票上几家机构专用席位的买卖加起来（上游不分具体机构）；点一行联动图表。营业部按席位排：一个营业部这一天在各只上榜票上的买卖加起来，「N 只」点开看每只的买卖，点票名联动图表。排序换的是取哪五个：净买最多只列净额为正的、净卖最多只列净额为负的（不足五个就少几行，不拿反方向的补），涉及最多按碰的票数、不看方向。全部席位在「龙虎榜席位榜」里。营业部不分游资与普通营业部：游资外号没有可靠的公开来源，不编；要看活跃不活跃，在「龙虎榜席位透视」里看它近三月的上榜次数与近 30 天的记录。同一只票几条上榜原因只算一条。数据来自东方财富的公开网页接口，不是官方 API。`,
      },
    ],
  }
}

/**
 * 席位透视的药丸最多几个（#2663 设计评审：真实一天两百多个营业部，2026-12-04 东方财富活跃营业部 237 个，全列会铺满格子）：12 个，
 * 按当天净额的绝对值取前 12。依据：1600×900 下那一格约 600px，药丸名字封顶 10 个字宽后一行放四五个，12 个约占三行。
 * 别的营业部从「龙虎榜席位榜」与上榜个股的席位弹层看；可搜索的下拉要在目录里加件（改枢纽文件 definition.ts），见 PR 遗留。
 */
const SEAT_PILLS = 12

// 三之四、龙虎榜席位透视（#2663，对齐复盘吧 Z101「游资席位透视」）：当天净额绝对值最大的营业部一排药丸可选，没选时看排第一的那个
// （设计评审：不让读数空着写「—」）；看它当天碰的票、近三月战绩，以及近 30 天的上榜记录。点记录里的日期把联动组的交易日翻到那天
// （所有龙虎榜工具一起换），点一行联动图表。药丸上写名字（简称，重名时括上券商名），选中存的是营业部代码（#2958：名字随当天的榜变），当天的票、读数、近 30 天都按代码取。
function dragonTigerSeatView(): AnalysisDefinition {
  const day = query('cn.dragonTigerDay', DATE)
  const seatParams = { seat: { '@path': '/seat' } }
  /** 当天每个营业部一行（简称、代码、全名，净额、碰了几只、战绩），按净额绝对值编号 place。 */
  const bySeat = [
    { filter: "datum.kind === 'branch'" },
    {
      aggregate: [
        { op: 'sum', field: 'netAmount', as: 'net' },
        { op: 'distinct', field: 'symbol', as: 'count' },
        { op: 'max', field: 'buyTimes3m', as: 'times' },
        { op: 'max', field: 'riseRate3d', as: 'rise' },
      ],
      groupby: ['seatCode', 'seatShort', 'seat'],
    },
    // 药丸上的名字 pick：简称；两家券商简称重名（如都叫「北京分公司」）时后面括上券商名的前四个字，药丸分得开、选中只对上一家
    // （#2663 Codex P2：原来按简称筛，重名的两家合成一个药丸，读数与近 30 天只取到其中一家）。数据都按营业部代码取。
    { window: [{ op: 'count', as: 'twins' }], groupby: ['seatShort'], frame: [null, null] },
    {
      calculate: `datum.twins > 1 ? datum.seatShort + ${literal(t`（`)} + substring(datum.seat, 0, 4) + ${literal(t`）`)} : datum.seatShort`,
      as: 'pick',
    },
    { calculate: 'abs(datum.net)', as: 'size' },
    { window: [{ op: 'row_number', as: 'place' }], sort: [{ field: 'size', order: 'descending' }] },
  ]
  /**
   * 正在看的那个营业部：选了就是选的，没选是净额绝对值最大的那个。heading 是标题上的名字：没选时后面写「（默认：当天净额最大）」。
   * 写成一个字段，不拆成两段：标题的一段值是空串时画成「—」（浏览器里看到「上海溧阳路—」）。
   */
  const current = {
    '@call': 'transform',
    args: {
      input: day,
      steps: [
        ...bySeat,
        // 选择存的是营业部代码（#2958 Codex P2）：显示名 pick 随当天的榜变（重名时括上券商名），按名字存的话翻到它不重名的那天就对不上、全空。
        { filter: 'length(seat) > 0 ? indexof(seat, datum.seatCode) >= 0 : datum.place === 1' },
        {
          calculate: `length(seat) > 0 ? datum.pick : datum.pick + ${literal(t`（默认：当天净额最大）`)}`,
          as: 'heading',
        },
      ],
      params: seatParams,
    },
  }
  const code = field(current, 'seatCode')
  return {
    title: t`龙虎榜席位透视`,
    dataModel: { seat: [] },
    components: [
      {
        id: 'root',
        component: 'Column',
        children: ['seat', 'todayTitle', 'picked', 'record', 'today', 'historyTitle', 'history', 'note'],
      },
      {
        id: 'seat',
        component: 'FilterPills',
        label: t`营业部`,
        value: { '@path': '/seat' },
        rows: {
          '@call': 'transform',
          args: { input: day, steps: [...bySeat, { filter: `datum.place <= ${SEAT_PILLS}` }] },
        },
        field: 'seatCode',
        labelField: 'pick',
      },
      { id: 'todayTitle', component: 'Text', variant: 'title', text: t`当天` },
      {
        id: 'picked',
        component: 'Headline',
        parts: [
          { value: field(current, 'heading'), format: 'text' },
          ` · ${t`净额`} `,
          { value: field(current, 'net'), format: 'cnAmount', tone: 'auto' },
          ` · ${t`碰了`} `,
          { value: field(current, 'count'), format: 'number', digits: 0 },
          ` ${t`只票`}`,
        ],
      },
      // 正在看的营业部的战绩：每一行都一样，不进表（同屏一个数只出现一次），写成两个读数。
      { id: 'record', component: 'Row', children: ['times', 'rise'] },
      {
        id: 'times',
        component: 'Readout',
        label: t`近三月买入上榜（次）`,
        value: field(current, 'times'),
        format: 'number',
        digits: 0,
        signed: false,
      },
      {
        id: 'rise',
        component: 'Readout',
        label: t`所买个股上榜后 3 天上涨概率`,
        value: field(current, 'rise'),
        format: 'percent',
        signed: false,
      },
      {
        id: 'today',
        component: 'Table',
        rows: {
          '@call': 'transform',
          args: { input: day, steps: [{ filter: 'datum.seatCode === pick' }], params: { pick: code } },
        },
        link: 'symbol',
        sortBy: 'netAmount',
        descending: true,
        absolute: true,
        empty: t`这一天没有营业部席位上榜`,
        // 不写营业部一列（设计评审：每行都是同一个名字），它写在上面那一句里。
        columns: [
          { key: 'name', label: t`名称`, item: 'symbol' },
          { key: 'netAmount', label: t`净额`, format: 'cnAmount', item: 'centerBar' },
          { key: 'buyAmount', label: t`买入`, format: 'cnAmount' },
          { key: 'sellAmount', label: t`卖出`, format: 'cnAmount' },
        ],
      },
      { id: 'historyTitle', component: 'Text', variant: 'title', text: t`近 30 天` },
      {
        id: 'history',
        component: 'Table',
        rows: query('cn.dragonTigerSeatTrades', { ...DATE, seat: code }),
        link: 'symbol',
        empty: t`这个营业部近 30 天没有上榜记录`,
        columns: [
          { key: 'date', label: t`日期`, format: 'text', channel: 'tradeDate' },
          { key: 'name', label: t`名称`, item: 'symbol' },
          { key: 'netAmount', label: t`净额`, format: 'cnAmount', item: 'centerBar' },
          { key: 'changePercent', label: t`当天涨跌`, format: 'percent' },
          { key: 'buyAmount', label: t`买入`, format: 'cnAmount' },
          { key: 'sellAmount', label: t`卖出`, format: 'cnAmount' },
          { key: 'reason', label: t`上榜原因`, format: 'text' },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`药丸是当天净额绝对值最大的 12 个营业部（写简称）；没选时看排第一的那个，再点一下选中的药丸也回到它。别的营业部在「龙虎榜席位榜」与上榜个股的席位弹层里。两个读数是近三月内它买入个股的上榜次数、所买个股上榜后 3 天的上涨概率，都是东方财富给的。近 30 天是截至联动组交易日往前 30 个自然日（东方财富营业部统计最短的一档「近一月」），新的在前；点日期把交易日翻到那天，所有龙虎榜工具一起换。不编游资外号：没有可靠的公开来源。机构与北向不在这里：上游把它们各合成一个席位。数据来自东方财富的公开网页接口，不是官方 API。`,
      },
    ],
  }
}

// 四、热门板块：概念或行业，按涨跌幅从高到低；点一行把板块名写进联动组的板块。
function boards(): AnalysisDefinition {
  return {
    title: t`热门板块`,
    dataModel: { params: { type: 'concept' } },
    components: [
      { id: 'root', component: 'Column', children: ['type', 'table', 'note'] },
      {
        id: 'type',
        component: 'Select',
        label: t`板块类型`,
        value: { '@path': '/params/type' },
        options: [
          { value: 'concept', label: t`概念` },
          { value: 'industry', label: t`行业` },
        ],
      },
      {
        id: 'table',
        component: 'Table',
        rows: query('cn.boards', { type: { '@path': '/params/type' } }),
        link: 'name',
        linkAs: 'sector',
        sortBy: 'changePercent',
        descending: true,
        limit: 200,
        columns: [
          { key: 'name', label: t`板块`, format: 'text' },
          { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
          { key: 'rising', label: t`上涨家数`, format: 'number', digits: 0 },
          { key: 'members', label: t`成分股`, format: 'number', digits: 0, signed: false },
          { key: 'leader', label: t`领涨股`, format: 'text' },
          { key: 'leaderChangePercent', label: t`领涨股涨跌幅`, format: 'percent' },
          { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
          { key: 'marketCap', label: t`总市值`, format: 'cnAmount' },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`只列涨幅最高的 200 个板块，涨跌幅是板块指数的：概念不含昨日涨停这类不是题材的，行业是申万二级。上游只给上涨家数和成分股只数，没有下跌家数。点一行换的是联动组的板块。只有当天的行情。数据来自腾讯的公开网页接口，不是官方 API。`,
      },
    ],
  }
}

/** 情绪档位的英文键 → 界面上的字（transform 的表达式里现拼）。 */
const levelText = () =>
  `datum.emotionLabel === 'strong' ? ${literal(t`强势`)} : datum.emotionLabel === 'warm' ? ${literal(t`偏强`)} : datum.emotionLabel === 'neutral' ? ${literal(t`震荡`)} : datum.emotionLabel === 'cold' ? ${literal(t`偏弱`)} : datum.emotionLabel === 'frozen' ? ${literal(t`弱势`)} : ''`

/** 涨跌幅十一档分布（市场宽度与按日涨跌分布共用）。 */
const breadthHistogram = (id: string, rows: unknown) => ({
  id,
  component: 'Histogram',
  label: t`涨跌幅分布（家数）`,
  rows,
  buckets: [
    { label: t`跌停`, field: 'limitDown', tone: 'down' },
    { label: '<-7%', field: 'downOver7', tone: 'down' },
    { label: '-7~-5%', field: 'down5To7', tone: 'down' },
    { label: '-5~-3%', field: 'down3To5', tone: 'down' },
    { label: '-3~0%', field: 'down0To3', tone: 'down' },
    { label: t`平`, field: 'flat', tone: 'neutral' },
    { label: '0~3%', field: 'up0To3', tone: 'up' },
    { label: '3~5%', field: 'up3To5', tone: 'up' },
    { label: '5~7%', field: 'up5To7', tone: 'up' },
    { label: '>7%', field: 'upOver7', tone: 'up' },
    { label: t`涨停`, field: 'limitUp', tone: 'up' },
  ],
})

/**
 * 市场全景条的整份属性（市场宽度、市场全景、题材涨停首屏共用）。数都是今天的：上涨下跌平盘与分布取 cn.breadth，涨停跌停炸板最高板取 cn.sentiment（涨停四池，不含 ST），
 * 涨停成交额与封单估算是 cn.limitUp 全池的合计，昨日涨停是 cn.prevLimitUp 的只数，昨日跌停与昨日炸板取本机逐日存档（cn.sentimentHistory）里前一个交易日的那一行。上游没有的几项不写 0：unavailable 带原因，件写「—」。
 * 读数的取法与件的读数键照复盘吧看盘工作台首屏那一排（84x.cn/t/live-desk，2026-11-20 读），没有抄它的代码与文字。
 */
const pulseComponent = (id: string, dated = false) => {
  const market = query('cn.breadth', DATE)
  const sentiment = sentimentOf(DATE)
  const pool = query('cn.limitUp', DATE)
  const sum = (column: string) => ({
    '@call': 'transform',
    args: { input: pool, steps: [{ aggregate: [{ op: 'sum', field: column, as: 'total' }] }] },
  })
  const nonSt = {
    '@call': 'transform',
    args: {
      input: pool,
      steps: [
        { filter: "indexof(upper(datum.name), 'ST') !== 0 && indexof(upper(datum.name), '*ST') !== 0" },
        { aggregate: [{ op: 'count', as: 'n' }] },
      ],
    },
  }
  const yesterday = {
    '@call': 'transform',
    args: { input: query('cn.prevLimitUp', DATE), steps: [{ aggregate: [{ op: 'count', as: 'n' }] }] },
  }
  // 前一个交易日的那一行（#2461）：逐日存档到这一天为止取两天，按日期倒排的第二行。存档里只有今天时没有这一行，读数写「—」；
  // 那天的涨停四池没存到时这两列是 null，同样写「—」，不写 0。
  const dayBefore = {
    '@call': 'transform',
    args: {
      input: query('cn.sentimentHistory', { ...DATE, days: 2 }),
      steps: [
        { window: [{ op: 'row_number', as: 'back' }], sort: [{ field: 'date', order: 'descending' }] },
        { filter: 'datum.back === 2' },
      ],
    },
  }
  return {
    id,
    component: 'MarketPulse',
    counts: {
      rising: field(market, 'rising'),
      falling: field(market, 'falling'),
      // 涨停、跌停取池子里的只数，跟报头、梯队、情绪走势同一个数。cn.breadth 按涨跌幅分档，价低的跌停票（跌幅不到 9%）会落到旁边一档。
      limitUp: field(sentiment, 'limitUp'),
      limitDown: field(sentiment, 'limitDown'),
      flat: field(market, 'unchanged'),
    },
    readings: {
      nonStLimitUp: field(nonSt, 'n'),
      broken: field(sentiment, 'broken'),
      highestBoard: field(sentiment, 'maxStreak'),
      limitUpAmount: field(sum('amount'), 'total'),
      sealEstimate: field(sum('sealAmount'), 'total'),
      yesterdayLimitUp: field(yesterday, 'n'),
      yesterdayLimitDown: field(dayBefore, 'limitDown'),
      yesterdayBroken: field(dayBefore, 'broken'),
      // 整屏看板的两市成交额取分时累计：涨跌家数那一家取不到时也有。
      turnover: dated
        ? { '@call': 'field', args: { table: query('cn.turnoverProjection', DATE), column: 'cumAmount', row: -1 } }
        : field(market, 'amount'),
      // 预测成交（#2739）：cn.turnoverProjection 最后一行（此刻那一分钟）；开盘太早、节奏不足时是空，件写「—」。口径与「估算」字样在「预测成交」工具里。
      // 整屏看板另有一格「预测成交」，报头不再写一遍，也不为它多占一行。
      ...(dated
        ? {}
        : {
            turnoverForecast: {
              '@call': 'field',
              args: { table: query('cn.turnoverProjection', DATE), column: 'projected', row: -1 },
            },
          }),
    },
    ...(dated
      ? { sealRate: field(sentiment, 'sealRate') }
      : { unavailable: { mainNetInflow: t`没有主力净流入的来源，不补` } }),
    distribution: {
      rows: market,
      pool: sentiment,
      buckets: [
        { label: t`跌停`, field: 'limitDown', tone: 'down' },
        { label: '<-7%', field: 'downOver7', tone: 'down' },
        { label: '-7~-5%', field: 'down5To7', tone: 'down' },
        { label: '-5~-3%', field: 'down3To5', tone: 'down' },
        { label: '-3~0%', field: 'down0To3', tone: 'down' },
        { label: t`平`, field: 'flat', tone: 'neutral' },
        { label: '0~3%', field: 'up0To3', tone: 'up' },
        { label: '3~5%', field: 'up3To5', tone: 'up' },
        { label: '5~7%', field: 'up5To7', tone: 'up' },
        { label: '>7%', field: 'upOver7', tone: 'up' },
        { label: t`涨停`, field: 'limitUp', tone: 'up' },
      ],
    },
  }
}

/** 情绪温度：总分加口径一句话。口径写实话：规则评分，没有用历史校准过（#2194 规格）。今昨对比只有今天的，不画（昨日没有存档）。 */
const sentimentComponent = (id: string) => ({
  id,
  component: 'Sentiment',
  score: field(sentimentOf(DATE), 'emotionScore'),
  rows: sentimentOf(DATE),
  basis: t`规则评分 · 未历史校准`,
})

// 五、市场宽度：主要指数、涨跌家数、涨跌幅分布、成交额，加照 TSP 口径的情绪分（六个维度与总分）。全是当天的。
function breadth(): AnalysisDefinition {
  const sentiment = {
    '@call': 'transform',
    args: { input: sentimentOf(DATE), steps: [{ calculate: levelText(), as: 'levelText' }] },
  }
  const dimension = (id: string, label: string, column: string) => ({
    id,
    component: 'Gauge',
    label,
    value: field(sentiment, column),
    max: 100,
    format: 'number',
    digits: 0,
  })
  return {
    title: t`市场宽度`,
    components: [
      // 全景条（涨跌家数的大数）在最前、指数表在它下面（#2870）：看板「A 股复盘」里这一格只有约 250px 高，原来九行的指数表（约 200px）在前，
      // 大数正好落在格底被切掉一半；指数在报头与这一格的第二个页签「A 股指数」都有，这里往后放。
      { id: 'root', component: 'Column', children: ['pulse', 'indices', 'emotion', 'dimensions', 'note'] },
      {
        id: 'indices',
        component: 'Table',
        rows: query('cn.indices', DATE),
        link: 'symbol',
        columns: [
          { key: 'name', label: t`指数`, format: 'text', map: indexNames() },
          { key: 'last', label: t`点位`, format: 'price', signed: false },
          { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
          { key: 'amount', label: t`成交额`, format: 'cnAmount' },
        ],
      },
      // 涨平跌家数、涨停跌停与十一档涨跌分布合成一个市场全景条（#2194）：同屏不重复，涨停炸板跌停的比例条与读数并进它。
      pulseComponent('pulse'),
      sentimentComponent('emotion'),
      {
        id: 'dimensions',
        component: 'Row',
        children: ['dIndex', 'dProfit', 'dMoney', 'dSpeculation', 'dResilience', 'dMainline'],
      },
      dimension('dIndex', t`指数`, 'indexScore'),
      dimension('dProfit', t`赚钱`, 'profitScore'),
      dimension('dMoney', t`资金`, 'moneyScore'),
      dimension('dSpeculation', t`投机`, 'speculationScore'),
      dimension('dResilience', t`抗跌`, 'resilienceScore'),
      dimension('dMainline', t`主线`, 'mainlineScore'),
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`往日的涨跌家数与分布只有本机那天存过才有。上涨、平盘、下跌家数是涨跌幅分布各档加起来的，跟分布柱的合计是一个数，不含北交所；盘中、盘后、往日都是这一个口径。情绪分要全市场五千多只票的快照，刚连上的头两三分钟只有「投机」一维，总分是空的，取到后自己补上。六个维度的区间与档位是出厂口径，不是我们的结论。指数、分布来自腾讯与东方财富的公开网页接口，不是官方 API。`,
      },
    ],
  }
}

/** 盘口异动的 22 类：名字照东方财富网页上的叫法；kind 是下拉里的四组。 */
const changeTypes = (): readonly { id: string; name: string; kind: 'limit' | 'up' | 'down' | 'volume' }[] => [
  { id: 'rocket_launch', name: t`火箭发射`, kind: 'up' },
  { id: 'quick_rebound', name: t`快速反弹`, kind: 'up' },
  { id: 'large_buy', name: t`大笔买入`, kind: 'volume' },
  { id: 'limit_up_seal', name: t`封涨停板`, kind: 'limit' },
  { id: 'limit_down_open', name: t`打开跌停板`, kind: 'limit' },
  { id: 'big_buy_order', name: t`有大买盘`, kind: 'volume' },
  { id: 'auction_up', name: t`竞价上涨`, kind: 'up' },
  { id: 'high_open_5d', name: t`高开 5 日线`, kind: 'up' },
  { id: 'gap_up', name: t`向上缺口`, kind: 'up' },
  { id: 'high_60d', name: t`60 日新高`, kind: 'up' },
  { id: 'surge_60d', name: t`60 日大幅上涨`, kind: 'up' },
  { id: 'accelerate_down', name: t`加速下跌`, kind: 'down' },
  { id: 'high_dive', name: t`高台跳水`, kind: 'down' },
  { id: 'large_sell', name: t`大笔卖出`, kind: 'volume' },
  { id: 'limit_down_seal', name: t`封跌停板`, kind: 'limit' },
  { id: 'limit_up_open', name: t`打开涨停板`, kind: 'limit' },
  { id: 'big_sell_order', name: t`有大卖盘`, kind: 'volume' },
  { id: 'auction_down', name: t`竞价下跌`, kind: 'down' },
  { id: 'low_open_5d', name: t`低开 5 日线`, kind: 'down' },
  { id: 'gap_down', name: t`向下缺口`, kind: 'down' },
  { id: 'low_60d', name: t`60 日新低`, kind: 'down' },
  { id: 'drop_60d', name: t`60 日大幅下跌`, kind: 'down' },
]

/** 表达式有 500 个字符的上限（transform-steps.ts），22 类的名字一串三目写不下：分几步各查一段，查不到是空串，最后一步取第一个非空的。 */
const NAME_CHUNK = 8

/** 类型编号 → 名字的几步变换：n0、n1…各管一段，typeName 取查到的那个，都没查到（上游加了新类型）原样写编号。 */
function typeNameSteps(): { calculate: string; as: string }[] {
  const types = changeTypes()
  const chunks = Array.from({ length: Math.ceil(types.length / NAME_CHUNK) }, (_, index) =>
    types.slice(index * NAME_CHUNK, (index + 1) * NAME_CHUNK),
  )
  return [
    ...chunks.map((chunk, index) => ({
      calculate: chunk.reduceRight(
        (rest, type) => `datum.type === '${type.id}' ? ${literal(type.name)} : ${rest}`,
        "''",
      ),
      as: `n${index}`,
    })),
    { calculate: `${chunks.map((_, index) => `datum.n${index}`).join(' || ')} || datum.type`, as: 'typeName' },
  ]
}

/** 类型编号 → 四组里的哪一组：在哪一组的编号清单里就是哪一组，都不在的是「跳水与新低」。 */
function kindExpression(): string {
  const ids = (kind: string) =>
    ` ${changeTypes()
      .filter((type) => type.kind === kind)
      .map((type) => type.id)
      .join(' ')} `
  const within = (kind: string) => `indexof('${ids(kind)}', ' ' + datum.type + ' ') >= 0 ? '${kind}'`
  return `${within('limit')} : ${within('volume')} : ${within('up')} : 'down'`
}

// 六、盘中异动（TSP A03）：默认是信号聚合（cn.intradaySignals），可切到盘口异动的时间流（cn.changes）。件与画法见 intraday-catalog.tsx。
function changes(): AnalysisDefinition {
  return {
    title: t`盘中异动`,
    dataModel: { params: { view: 'signals', picks: '', kinds: '' } },
    components: [
      {
        id: 'root',
        component: 'IntradaySignals',
        rows: query('cn.intradaySignals'),
        feed: {
          '@call': 'transform',
          args: {
            input: query('cn.changes'),
            steps: [{ calculate: kindExpression(), as: 'kind' }, ...typeNameSteps()],
          },
        },
        view: { '@path': '/params/view' },
        picks: { '@path': '/params/picks' },
        kinds: { '@path': '/params/kinds' },
      },
    ],
  }
}

// 看板用的指数表与四个全市场榜单（#782）：同一张全市场快照，各按一列排，取前 BOARD_ROWS.rank 行（待定，见 BOARD_ROWS）。
/** 主要指数：一行一个，点一行联动到这个指数。 */
const cnIndices = (): AnalysisDefinition => ({
  title: t`A 股指数`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      // 联动组当前的指数那一行标一道强调色（#2661）：跟点过、键盘停着的行分开。
      current: { '@path': '/symbol' },
      rows: query('cn.indices', DATE),
      columns: [
        { key: 'name', label: t`指数`, format: 'text', map: indexNames() },
        { key: 'last', label: t`最新`, format: 'price' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
      ],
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
      limit: BOARD_ROWS.rank,
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        { key: 'last', label: t`最新`, format: 'price' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
        { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
        { key: 'volumeRatio', label: t`量比`, format: 'number', signed: false },
      ],
    },
  ],
})

/** 四个榜单：同一张全市场快照，各按一列排，取前 BOARD_ROWS.rank 行（待定，见 BOARD_ROWS）。 */
const cnGainers = (): AnalysisDefinition => board(t`涨幅榜`, 'changePercent', true)
const cnLosers = (): AnalysisDefinition => board(t`跌幅榜`, 'changePercent', false)
const cnByAmount = (): AnalysisDefinition => board(t`成交额榜`, 'amount', true)
const cnByTurnover = (): AnalysisDefinition => board(t`换手榜`, 'turnoverRate', true)

/**
 * 行情明细（复盘吧 Z37）：全市场快照全部列出，点表头排序；排序与交易所记在参数里。
 */
function cnQuotes(): AnalysisDefinition {
  return {
    title: t`行情明细`,
    dataModel: { params: { sort: 'changePercent', order: 'desc', venue: 'all' } },
    components: [
      {
        id: 'root',
        component: 'QuotesGrid',
        rows: snapshot,
        venue: { '@path': '/params/venue' },
        sort: { '@path': '/params/sort' },
        order: { '@path': '/params/order' },
      },
    ],
  }
}

/**
 * 恐贪指数（#2679，对齐表 Z23 / Z65，原 #2483 拿情绪总分当读数）：七个成分各对自身近 250 个交易日取分位、等权合成 0–100，
 * 带五档、昨日 / 一周前 / 一月前对照、逐日走势与成分拆解。算在市场包（cn-fear-greed.ts），画在 FearGreedBoard 件里；
 * 输入只有逐日的情绪走势 cn.sentimentHistory（按交易日取，往日只用那天及以前的）。
 */
function cnFearGreed(): AnalysisDefinition {
  return {
    title: t`恐贪指数`,
    components: [
      { id: 'root', component: 'Column', children: ['board'] },
      {
        id: 'board',
        component: 'FearGreedBoard',
        rows: query('cn.sentimentHistory', { ...DATE, days: FEAR_GREED_FETCH_DAYS }),
        date: { '@path': '/tradeDate' },
      },
    ],
  }
}

/** 状态条上的一项：上面一行小字的名字，下面一行大号的数。 */
const metric = (id: string, label: string, parts: unknown[]) => [
  { id, component: 'Column', gap: 'tight', children: [`${id}Label`, `${id}Value`] },
  { id: `${id}Label`, component: 'Text', variant: 'note', text: label },
  { id: `${id}Value`, component: 'Headline', parts },
]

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
      limit: BOARD_ROWS.feed,
    },
  ],
})

/**
 * 涨速 / 跌速（复盘吧 Z09）：cn.speed 的 5 分钟差分。「拉升异动」「跳水异动」是东方财富盘口异动里的两组，名字跟真涨速分开。
 */
const cnSpeedUp = (): AnalysisDefinition => ({
  title: t`涨速`,
  components: [{ id: 'root', component: 'SpeedBoard', rows: query('cn.speed'), direction: 'up' }],
})
const cnSpeedDown = (): AnalysisDefinition => ({
  title: t`跌速`,
  components: [{ id: 'root', component: 'SpeedBoard', rows: query('cn.speed'), direction: 'down' }],
})
const cnRocketChanges = (): AnalysisDefinition => changesFeed(t`拉升异动`, ['rocket_launch', 'quick_rebound'])
const cnDiveChanges = (): AnalysisDefinition => changesFeed(t`跳水异动`, ['accelerate_down', 'high_dive'])

// ---- 盘中工作台（#1801）：照复盘吧看盘工作台补齐的几格。模块与字段照它（84x.cn/t/live-desk，2026-11-12 读），画法用已有组件。----

const limitUp = query('cn.limitUp', DATE)
const broken = query('cn.broken', DATE)

/**
 * 最新涨停：涨停时间线（蛇形时刻轴，按封板的分钟聚合，站点下挂个股小卡：名称、几天几板、题材、成交额）。信息结构取自复盘吧看盘工作台的
 * 「涨停路线图」（fupanba.md Z90，2026-11-20 读），样子是 Graphite 的。涨停原因全文在悬停小卡里；成交额从涨停池按代码补。
 */
const cnLimitUpFeed = (): AnalysisDefinition => ({
  title: t`最新涨停`,
  components: [
    {
      id: 'root',
      component: 'LimitTimeline',
      rows: query('cn.limitUpReasons', DATE),
      codeField: 'symbol',
      nameField: 'name',
      timeField: 'firstSealedAt',
      streakField: 'streakLabel',
      themesField: 'reasons',
      amounts: { rows: limitUp, codeField: 'symbol', amountField: 'amount' },
      hover: limitUpHover(),
    },
  ],
})

/** 回封：开过板、又封回涨停的票（涨停池里开板次数大于 0 的），最近封住的在上面。 */
const cnResealed = (): AnalysisDefinition => ({
  title: t`回封`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: { '@call': 'transform', args: { input: limitUp, steps: [{ filter: 'datum.breaks > 0' }] } },
      sortBy: 'lastSealedAt',
      descending: true,
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        { key: 'streak', label: t`连板`, format: 'number', digits: 0, signed: false },
        { key: 'lastSealedAt', label: t`回封`, format: 'clock' },
        { key: 'breaks', label: t`开板`, format: 'number', digits: 0, signed: false },
        { key: 'sealAmount', label: t`封单额`, format: 'cnAmount', signed: false },
      ],
      empty: t`此刻没有开板后回封的`,
    },
  ],
})

/** 炸板回落：炸板的票按此刻涨跌幅从低到高，回落最深的在上面（亏钱效应）。 */
const cnBrokenDrop = (): AnalysisDefinition => ({
  title: t`炸板回落`,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      // 比板价：现价离涨停价还差多少，跌得最深的在上面。
      rows: {
        '@call': 'transform',
        args: { input: broken, steps: [{ calculate: 'datum.price / datum.limitPrice - 1', as: 'fromLimit' }] },
      },
      sortBy: 'fromLimit',
      descending: false,
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        { key: 'fromLimit', label: t`比板价`, format: 'percent', item: 'centerBar' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        { key: 'firstSealedAt', label: t`首封`, format: 'clock', signed: false },
        { key: 'amplitude', label: t`振幅`, format: 'percent', signed: false },
        { key: 'breaks', label: t`开板`, format: 'number', digits: 0, signed: false },
      ],
      empty: t`此刻没有炸板`,
    },
  ],
})

/**
 * 悬停个股小卡要写的字段（题材卡成员、涨停时间线个股卡共用）：涨停原因全文、板型、首封与最后封板、开板次数、封单额、换手。
 * 字段是 cn.limitUpReasons 的（同花顺涨停揭秘）；悬停小卡学 OpenBB Workspace 的 hoverCard（#2194 补充评论），没有抄代码。
 */
const limitUpHover = () => [
  { field: 'reasons', label: t`涨停原因` },
  { field: 'boardType', label: t`板型` },
  { field: 'firstSealedAt', label: t`首封`, format: 'time' },
  { field: 'lastSealedAt', label: t`最后封板`, format: 'time' },
  { field: 'opens', label: t`开板`, format: 'number' },
  { field: 'sealAmount', label: t`封单额`, format: 'cnAmount' },
  { field: 'turnoverRate', label: t`换手`, format: 'percent' },
]

/**
 * 题材热点：当天涨停按题材归并（同花顺涨停原因按「+」拆开），一个题材一张卡，涨停多的在前；卡里是涨停成员（首封早到晚、几天几板）与催化一句
 * （催化取成员里龙头的涨停原因，带来源）；点成员联动到这只票。信息结构取自复盘吧看盘工作台首屏的题材卡（fupanba.md Z90），样子是 Graphite 的。
 */
const cnThemes = (): AnalysisDefinition => ({
  title: t`题材热点`,
  components: [
    {
      id: 'root',
      component: 'ThemeCards',
      rows: query('cn.themes', DATE),
      themeField: 'theme',
      countField: 'count',
      highestField: 'maxStreak',
      members: {
        rows: query('cn.limitUpReasons', DATE),
        codeField: 'symbol',
        nameField: 'name',
        timeField: 'firstSealedAt',
        streakField: 'streakLabel',
        reasonsField: 'reasons',
      },
      // 成交额条与成员的小走势取自梯队那张表，同「最强题材」。
      stocks: { rows: query('cn.ladder', DATE), codeField: 'symbol', amountField: 'amount', sparkField: 'spark' },
      hover: limitUpHover(),
      limit: BOARD_ROWS.themeCards,
    },
  ],
})

/**
 * 最强题材（#2465，寻龙看盘第 1 步；#3004 加深）：上面题材卡，下面池子明细；点卡脚或题材药丸，明细只剩这个题材。
 * 明细默认按题材分组（ThemePool：组头写家数、最高板、成交额合计，跨题材的票在别的组里淡显），点「按题材分组」药丸切成平铺；
 * 表头能点着排（几天几板与连板并列，各组在组里排）。题材卡的成员徽标与卡头补几天几板（取自 cn.ladder 的 statDays、statCount）。
 * 信息结构取自复盘吧「寻龙看盘 · 最强题材」（84x.cn/t/xlong/ticai，2026-11-30 读）：最强题材排行 + 池子明细（涨停、炸板、跌停、昨涨停断板）。
 * 明细就是 cn.ladder 的行（封住的与昨天涨停今天没接上的），不另开数据集；一只票的涨停原因里有几个题材（「A+B」），选哪个都筛得到它。
 * 题材过滤是这个工具自己的状态（/params/theme），不走全局联动通道。
 */
/** 几天几板格子的占位符（cn-columns.ts 的 windowText 换成天数与板数）。 */
const WINDOW_DAYS = '{d}'
const WINDOW_BOARDS = '{b}'

function themePool(): AnalysisDefinition {
  const one = (steps: unknown[]) => ({
    '@call': 'transform',
    args: { input: query('cn.ladder', DATE), params: { themes: { '@path': '/params/theme' } }, steps },
  })
  // 原因两头各补一个「+」再找「+题材+」：整个题材名对上才算，「AI」不会筛出「AI 大模型」（表达式白名单里没有 split）。
  const inTheme = {
    filter: "length(themes) === 0 || indexof('+' + (datum.reason || '') + '+', '+' + themes[0] + '+') >= 0",
  }
  const STATUSES = ['sealed', 'broken', 'limitDown', 'missed'] as const
  return {
    title: t`最强题材`,
    // 两个筛选放在 /params 下（决策记录 0039）：点一行换了联动品种、面板重建 surface 时选中的题材与状态还在（放在别处会被清掉，2026-11-30 在浏览器里看到）。
    dataModel: { params: { theme: [], status: [], group: ['theme'], sort: '' } },
    components: [
      {
        id: 'root',
        component: 'Column',
        children: ['cards', 'themePills', 'statusPills', 'groupPill', 'table', 'note'],
      },
      {
        id: 'cards',
        component: 'ThemeCards',
        rows: query('cn.themes', DATE),
        themeField: 'theme',
        countField: 'count',
        highestField: 'maxStreak',
        members: {
          rows: query('cn.limitUpReasons', DATE),
          codeField: 'symbol',
          nameField: 'name',
          timeField: 'firstSealedAt',
          streakField: 'streakLabel',
          reasonsField: 'reasons',
        },
        // 成交额条与成员分时取自梯队那张表（成交额是卡里涨停成员的和，不是题材全部成分股的）。
        stocks: { rows: query('cn.ladder', DATE), codeField: 'symbol', amountField: 'amount', sparkField: 'spark' },
        hover: limitUpHover(),
        value: { '@path': '/params/theme' },
        limit: BOARD_ROWS.themeCards,
      },
      {
        id: 'themePills',
        component: 'FilterPills',
        label: t`题材`,
        value: { '@path': '/params/theme' },
        // 药丸与卡是同一批题材（cn.themes 已按涨停家数排好，取前几个）。
        rows: {
          '@call': 'transform',
          args: {
            input: query('cn.themes', DATE),
            steps: [
              { window: [{ op: 'row_number', as: 'rank' }] },
              { filter: `datum.rank <= ${BOARD_ROWS.themeCards}` },
            ],
          },
        },
        field: 'theme',
      },
      {
        id: 'statusPills',
        component: 'FilterPills',
        label: t`状态`,
        value: { '@path': '/params/status' },
        multiple: true,
        options: [
          { label: t`封板`, value: 'sealed' },
          { label: t`炸板`, value: 'broken' },
          { label: t`跌停`, value: 'limitDown' },
          { label: t`没涨停`, value: 'missed' },
        ],
        // 药丸上的家数跟着选中的题材变。
        counts: one([
          inTheme,
          ...STATUSES.map((status) => ({ calculate: `datum.status === '${status}' ? 1 : 0`, as: status })),
          { aggregate: STATUSES.map((status) => ({ op: 'sum', field: status, as: status })) },
        ]),
      },
      {
        id: 'groupPill',
        component: 'FilterPills',
        label: t`明细`,
        value: { '@path': '/params/group' },
        options: [{ label: t`按题材分组`, value: 'theme' }],
      },
      {
        id: 'table',
        component: 'ThemePool',
        rows: one([
          inTheme,
          // 连板只给封住的（没接上的那一档是「本来该到的」档，不是它的连板数）。
          { calculate: "datum.status === 'sealed' ? datum.tier : null", as: 'boards' },
          // 封成比 = 封单额 ÷ 成交额（复盘吧同名列的口径，2026-11-30 读页面：0.02、0.24 这样的比值）；缺一个就是空。
          {
            calculate:
              'datum.sealAmount !== null && datum.amount !== null && datum.amount > 0 ? datum.sealAmount / datum.amount : null',
            as: 'sealRatio',
          },
          // 几天几板（#3004）：写成「天数/板数」给 window 格子；这一轮断了或来源没给是空。
          {
            calculate:
              "datum.statDays !== null && datum.statCount !== null ? datum.statDays + '/' + datum.statCount : null",
            as: 'window',
          },
        ]),
        filterField: 'status',
        filterValues: { '@path': '/params/status' },
        link: 'symbol',
        reasonsField: 'reason',
        boardsField: 'boards',
        amountField: 'amount',
        group: { '@path': '/params/group' },
        theme: { '@path': '/params/theme' },
        sort: { '@path': '/params/sort' },
        empty: t`这一天这个题材没有涨停，也没有昨天涨停的票`,
        columns: [
          { key: 'name', label: t`名称`, item: 'symbol' },
          { key: 'symbol', label: t`板块`, item: 'board', nameKey: 'name' },
          { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
          { key: 'spark', label: t`分时`, item: 'spark' },
          { key: 'boards', label: t`连板`, item: 'streak' },
          // {d}、{b} 是件自己换的占位符：当 Lingui 的变量传进去（WINDOW_DAYS、WINDOW_BOARDS），译文里照样留着，件拿到再换成数。
          {
            key: 'window',
            label: t`几天几板`,
            item: 'window',
            // 跟连板列一样的（连板的票）留空，只画断过板的与昨天涨停今天没接上的。
            sameAs: 'boards',
            map: {
              first: t`首板`,
              run: t`${WINDOW_BOARDS}连板`,
              window: t`${WINDOW_DAYS}天${WINDOW_BOARDS}板`,
            },
          },
          { key: 'status', label: t`状态`, item: 'limitStatus', map: { missed: t`没涨停` } },
          { key: 'firstSealedAt', label: t`首封`, format: 'clock' },
          { key: 'lastSealedAt', label: t`末封`, format: 'clock' },
          { key: 'sealAmount', label: t`封单额`, format: 'cnAmount', rules: [{ gt: SEAL_HEAVY, tone: 'up' }] },
          { key: 'sealRatio', label: t`封成比`, format: 'number', digits: 2, signed: false },
          { key: 'amount', label: t`成交额`, format: 'cnAmount' },
          { key: 'floatMarketCap', label: t`流通市值`, format: 'cnAmount' },
          { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
          { key: 'breaks', label: t`开板`, format: 'number', digits: 0, signed: false },
          // 涨停原因就是「A+B」的题材串：一排药丸，第一个是主题材（按它归组），其余淡一档。
          { key: 'reason', label: t`题材`, item: 'themes' },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`明细包括今天封住的个股，以及昨天涨停、今天未晋级的（炸板、跌停、没涨停）。点题材卡底部或题材标签只看这个题材，再点一次标签回到全部。按题材分组时，个股归在它的第一个题材，在其他题材组里淡显；组头的家数、成交额按组内全部个股计算。几天几板：本轮从第一个涨停起的交易日数和其中的涨停次数，中间断一天仍算同一轮，停牌日不计。封成比 = 封单额 ÷ 成交额。`,
      },
    ],
  }
}

/**
 * 封板时点分布（#2465）：今天封住的票按首封时刻分到半小时一档，一档一根柱。照复盘吧寻龙看盘左下那一块（2026-11-30 读：09:30 到 14:30 八档）。
 * 时刻按北京时间算（首封是毫秒时间戳，加 8 小时取当天的分钟数）；09:30 以前封的（集合竞价一字板，09:25）并进 09:30 那一档，两个收盘整点并进前一档。
 */
function sealTimes(): AnalysisDefinition {
  return {
    title: t`封板时点分布`,
    components: [
      { id: 'root', component: 'Column', gap: 'tight', children: ['plot', 'note'] },
      {
        id: 'plot',
        component: 'Plot',
        label: t`封板时点分布：半小时一档，柱高是这一档首次封板的家数`,
        spec: {
          data: { name: 'rows' },
          height: 120,
          // 柱：实心的暗强调色（主题的 soft 档，不用点阵纹理：纹理在 60px 宽的柱上看着像条纹占位），柱宽封顶 22px（档再宽柱也不变粗），
          // 顶端 3px 圆角，柱顶写家数（那一档没有票就没有柱也没有数）。顶上留 16px 给柱顶的数，最高那根不被裁。
          padding: { top: 16, left: 8, right: 8, bottom: 8 },
          encoding: {
            // 八档写死（上午 09:30–11:00、下午 13:00–14:30）：没有票的那一档也留着位置，一眼看得出是哪个时段空。
            x: {
              field: 'slot',
              type: 'ordinal',
              scale: { domain: ['09:30', '10:00', '10:30', '11:00', '13:00', '13:30', '14:00', '14:30'] },
              axis: { title: null, labelAngle: 0 },
            },
            y: { field: 'count', type: 'quantitative', axis: { title: null, tickCount: 3, tickMinStep: 1 } },
          },
          layer: [
            {
              mark: { type: 'bar', size: 22, cornerRadiusTopLeft: 3, cornerRadiusTopRight: 3 },
              encoding: {
                color: {
                  field: 'side',
                  type: 'nominal',
                  scale: { domain: ['up', 'down', 'accent', 'muted'], range: 'soft' },
                  legend: null,
                },
              },
            },
            {
              mark: { type: 'text', dy: -7, fontSize: 11, fontWeight: 600 },
              encoding: { text: { field: 'count', type: 'quantitative' } },
            },
          ],
        },
        data: {
          rows: {
            '@call': 'transform',
            args: {
              input: query('cn.ladder', DATE),
              steps: [
                { filter: "datum.status === 'sealed' && datum.firstSealedAt !== null" },
                { calculate: 'floor(((datum.firstSealedAt / 60000 + 480) % 1440) / 30) * 30', as: 'raw' },
                // 收到八档里：09:30 以前并进 09:30，11:30 整（上午收盘那一刻）并进 11:00，15:00 整并进 14:30。
                {
                  calculate: 'datum.raw < 570 ? 570 : datum.raw === 690 ? 660 : datum.raw >= 900 ? 870 : datum.raw',
                  as: 'minute',
                },
                {
                  calculate:
                    "pad(floor(datum.minute / 60), 2, '0', 'left') + ':' + pad(datum.minute % 60, 2, '0', 'left')",
                  as: 'slot',
                },
                { aggregate: [{ op: 'count', as: 'count' }], groupby: ['slot'] },
                // 柱色按 soft 档的「强调」那一格取（见上面 layer 里的 color）；全部一个色，不按涨跌分。
                { calculate: "'accent'", as: 'side' },
              ],
            },
          },
        },
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`只数今天封住的票，按首次封板的时刻；09:30 以前封的算进 09:30。`,
      },
    ],
  }
}

/** 题材轮动（#448 第 3 条）：题材 × 最近 5 个交易日，格子里是那天带这个题材的涨停只数；那天没取到数据的格子空着（—），不写 0。 */
const cnThemeRotation = (): AnalysisDefinition => ({
  title: t`题材轮动`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.themeMatrix', DATE),
      limit: BOARD_ROWS.themes,
      columns: [
        { key: 'theme', label: t`题材`, format: 'text' },
        { key: 'day1', label: t`前 4 日`, format: 'number', digits: 0, signed: false },
        { key: 'day2', label: t`前 3 日`, format: 'number', digits: 0, signed: false },
        { key: 'day3', label: t`前 2 日`, format: 'number', digits: 0, signed: false },
        { key: 'day4', label: t`前 1 日`, format: 'number', digits: 0, signed: false },
        { key: 'day5', label: t`当日`, format: 'number', digits: 0, signed: false },
        { key: 'total', label: t`合计`, format: 'number', digits: 0, signed: false },
      ],
      empty: t`这 5 个交易日都没有涨停题材`,
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`格子是那天带这个题材的涨停只数，列从旧到新，最右一天是所选交易日；某天没取到数据的格子写「—」，合计只算取到的天。`,
    },
  ],
})

/** 板块排行：行业与概念切换，按涨跌幅排，带领涨股（复盘吧「板块排行」看龙头）。点一行，同组的面板换到这个板块。 */
const cnBoardRank = (): AnalysisDefinition => ({
  title: t`板块排行`,
  dataModel: { params: { type: 'industry' } },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['type', 'members', 'list'] },
    {
      id: 'type',
      component: 'Select',
      label: t`板块`,
      value: { '@path': '/params/type' },
      options: [
        { value: 'industry', label: t`行业` },
        { value: 'concept', label: t`概念` },
      ],
    },
    {
      id: 'members',
      component: 'BoardMembers',
      board: { '@path': '/sector' },
      rows: query('cn.themeMembers', { ...DATE, board: { '@path': '/sector' } }),
    },
    {
      id: 'list',
      component: 'Table',
      link: 'name',
      linkAs: 'sector',
      rows: query('cn.boards', { ...DATE, type: { '@path': '/params/type' } }),
      limit: BOARD_ROWS.boards,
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

/** 板块云图：行业或概念板块按市值铺开、按涨跌着色（复盘吧「大盘云图」「题材星图」）。 */
const boardMap = (title: string, type: 'industry' | 'concept'): AnalysisDefinition => ({
  title,
  components: [
    {
      id: 'root',
      component: 'Treemap',
      rows: query('cn.boards', { ...DATE, type }),
      nameField: 'name',
      sizes: [
        { label: t`市值`, field: 'marketCap' },
        { label: t`换手`, field: 'turnoverRate' },
      ],
      colors: [{ label: t`涨跌幅`, field: 'changePercent' }],
    },
  ],
})
const cnSectorMap = (): AnalysisDefinition => boardMap(t`行业云图`, 'industry')
const cnConceptMap = (): AnalysisDefinition => boardMap(t`概念云图`, 'concept')

/** 大单异动：盘口异动里的成交量类（大笔买入卖出、有大买盘大卖盘），新的在上面。 */
const cnBigOrders = (): AnalysisDefinition =>
  changesFeed(t`大单异动`, ['large_buy', 'big_buy_order', 'large_sell', 'big_sell_order'])

// 接上数据源的复盘吧模块（#1801）：资金流向、个股资金、人气榜、飙升榜、分时、大盘直播。

/**
 * 资金流向：行业与概念切换，按净流入从多到少，净流入画以 0 为中线的正负条，净流入最多的在上、净流出最多的在下（复盘吧「资金流向」）。
 * 板块是新浪的分法，跟板块排行（腾讯）的名字对不上，所以点一行联动到领涨股，不联动板块。
 */
const cnFundFlow = (): AnalysisDefinition => ({
  title: t`资金流向`,
  dataModel: { params: { type: 'industry' } },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['type', 'list'] },
    {
      id: 'type',
      component: 'Select',
      label: t`板块`,
      value: { '@path': '/params/type' },
      options: [
        { value: 'industry', label: t`行业` },
        { value: 'concept', label: t`概念` },
      ],
    },
    {
      id: 'list',
      component: 'Table',
      link: 'leaderSymbol',
      rows: query('cn.fundFlow', { ...DATE, type: { '@path': '/params/type' } }),
      sortBy: 'netInflow',
      descending: true,
      columns: [
        { key: 'name', label: t`板块`, format: 'text' },
        { key: 'netInflow', label: t`净流入`, format: 'cnAmount', item: 'centerBar' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        { key: 'leader', label: t`领涨股`, format: 'text' },
      ],
    },
  ],
})

/** 个股资金：主力净流入或净流出最多的票（复盘吧「个股资金」；上游只有当天的，3 日、5 日排行没有）。点一行联动到这只票。 */
const cnStockFlow = (): AnalysisDefinition => ({
  title: t`个股资金`,
  dataModel: { params: { side: 'inflow' } },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['side', 'list'] },
    {
      id: 'side',
      component: 'Select',
      label: t`方向`,
      value: { '@path': '/params/side' },
      options: [
        { value: 'inflow', label: t`主力净流入` },
        { value: 'outflow', label: t`主力净流出` },
      ],
    },
    {
      id: 'list',
      component: 'Table',
      link: 'symbol',
      rows: query('cn.stockFlow', { side: { '@path': '/params/side' } }),
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        { key: 'mainNetInflow', label: t`主力净流入`, format: 'cnAmount', item: 'centerBar' },
        { key: 'mainNetRatio', label: t`主力占比`, format: 'percent' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
      ],
    },
  ],
})

/** 人气榜与飙升榜：同花顺热榜的一小时榜，按名次；标签是几天几板，概念是上游给的标签，名次升降用规则上色。点一行联动到这只票。 */
const hotList = (title: string, list: 'popularity' | 'soaring'): AnalysisDefinition => ({
  title,
  components: [
    {
      id: 'root',
      component: 'Table',
      link: 'symbol',
      rows: query('cn.hotStocks', { list, ...DATE }),
      columns: [
        { key: 'rank', label: t`名次`, format: 'number', digits: 0, signed: false },
        { key: 'name', label: t`名称`, item: 'symbol' },
        { key: 'symbol', label: t`板块`, item: 'board', nameKey: 'name' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        // 名次比上一期升了几名（降是负数）：升的标涨色、降的标跌色（规则上色，#2194）。
        {
          key: 'rankChange',
          label: t`名次升降`,
          format: 'number',
          digits: 0,
          signed: false,
          rules: [
            { gt: 0, tone: 'up' },
            { lt: 0, tone: 'down' },
          ],
        },
        // 标签里是「3天2板」的画成连板徽标，别的（「持续上榜」）照原文写。
        { key: 'tag', label: t`标签`, item: 'streak' },
        { key: 'concepts', label: t`概念`, format: 'text' },
      ],
    },
  ],
})
export const cnPopularity = (): AnalysisDefinition => hotList(t`人气榜`, 'popularity')
const cnSoaring = (): AnalysisDefinition => hotList(t`飙升榜`, 'soaring')

// 跟联动组的交易日走（#2661）：没选是最近一个交易日（跟原来一样），选了是那一天（上游给最近 5 个交易日，更早的读本机存档）。
const intraday = query('cn.intraday', DATE)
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
const cnIntraday = (): AnalysisDefinition => ({
  title: t`分时`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['lines', 'amount'] },
    {
      id: 'lines',
      component: 'Series',
      label: t`分时涨跌`,
      rows: {
        '@call': 'transform',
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
        '@call': 'transform',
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
      format: 'cnAmount',
    },
  ],
})

/** 大盘直播：金十、财联社、东方财富的快讯，新的在上面，同一件事一行并写是哪几家报的；第二行是正文，来源标了重点的写「重要」。 */
const cnNews = (): AnalysisDefinition => ({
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
      sourceField: 'sources',
      keyField: 'id',
      limit: BOARD_ROWS.live,
    },
  ],
})

/** 定义里的字随界面语言变：按语言各缓存一份，同一语言里拿到的是同一个对象（同 tools.ts 的 perLocale）。 */
function tool(
  id: string,
  name: () => string,
  description: () => string,
  build: () => AnalysisDefinition,
  extra: { pending?: true; intent?: Intent } = {},
): BuiltInTool {
  const { intent, ...rest } = extra
  let cached: { locale: string; value: AnalysisDefinition } | null = null
  return {
    id,
    get name() {
      return name()
    },
    get description() {
      return description()
    },
    get definition() {
      // 意图（决策记录 0059）写在定义上，不写在 BuiltInTool 上：Agent 交的工具与存下来的工具也是同一个写法。
      if (cached?.locale !== i18n.locale) {
        const definition = build()
        cached = { locale: i18n.locale, value: intent ? { ...definition, intent } : definition }
      }
      return cached.value
    },
    ...rest,
  }
}

// 只画涨跌分布柱（#2229）：从市场宽度里拆出来，给报头已有涨平跌家数、成交额、涨停跌停家数的看板用（决策记录 0059「同屏不重复」）；
// 不带指数表、家数条、读数与情绪分。分布柱两端的「跌停」「涨停」是分布的一部分，不算重复读数；
// 柱下默认那一行「下跌 · 平 · 上涨」汇总（家数）就是报头的涨平跌，用 summary: [] 关掉（2026-11-22 浏览器里看到它还在）。
function breadthDistribution(): AnalysisDefinition {
  return {
    title: t`涨跌分布`,
    components: [
      { id: 'root', component: 'Column', gap: 'tight', children: ['dist', 'lines'] },
      { ...breadthHistogram('dist', query('cn.breadth', DATE)), summary: [] },
      ...cnIntraday().components.filter((item) => item.id === 'lines'),
    ],
  }
}

// 按日的涨跌分布：只取涨跌分布一张表，往日的读本机服务的日序列存档（上游只给当天，没存过的日子写「这一天没有存档」，不拿别的日子顶替）。
// 指数与情绪分没有往日的数，所以不放进来，免得一个交易日下面混着今天的指数。
function breadthByDay(): AnalysisDefinition {
  const market = query('cn.breadth', DATE)
  return {
    title: t`涨跌分布（按日）`,
    components: [
      { id: 'root', component: 'Column', children: ['counts', 'readouts', 'dist', 'note'] },
      {
        id: 'counts',
        component: 'SegmentBar',
        label: t`上涨 · 平盘 · 下跌`,
        rows: market,
        segments: [
          { label: t`上涨`, field: 'rising', tone: 'up' },
          { label: t`平盘`, field: 'unchanged', tone: 'neutral' },
          { label: t`下跌`, field: 'falling', tone: 'down' },
        ],
      },
      { id: 'readouts', component: 'Row', children: ['amount', 'up', 'down'] },
      {
        id: 'amount',
        component: 'Readout',
        label: t`两市成交额`,
        value: field(market, 'amount'),
        format: 'cnAmount',
        signed: false,
        size: 'lg',
      },
      {
        id: 'up',
        component: 'Readout',
        label: t`涨停家数`,
        value: field(market, 'limitUp'),
        format: 'number',
        digits: 0,
        signed: false,
      },
      {
        id: 'down',
        component: 'Readout',
        label: t`跌停家数`,
        value: field(market, 'limitDown'),
        format: 'number',
        digits: 0,
        signed: false,
      },
      breadthHistogram('dist', market),
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`选一个交易日看那天收盘后存下的涨跌分布。上游只给当天的，本机服务从开始存档那天起每个交易日 15:05 之后存一份；没存过的日子（服务没开着、取数失败、开始存档之前）显示「没有存档」，不补、不插值。`,
      },
    ],
  }
}

// ---- 指数页（#2661）：对齐 tick-stock-panel 的指数页（D17）与复盘吧的分时（Z12）----
// 三个工具与「A 股指数」（cn-indices）放进看板模板「指数」（board.ts）：指数表点一行换品种，日 K 点一根换交易日，分时与对比跟着换到那只、那天。

const SYMBOL = { '@path': '/symbol' }

/** 日 K：联动品种在起止日期里的日 K（不选是最近 120 根），点一根把那天写进交易日。 */
const cnIndexDaily = (): AnalysisDefinition => ({
  title: t`日 K`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['chart', 'note'] },
    {
      id: 'chart',
      component: 'Candles',
      // 起止日期画在件里（#2661 第二轮）：没选时框里写实际画的范围，不空着显示「年-月-日」。
      value: { '@path': '/params/range' },
      rows: query('cn.dailyBars', {
        symbol: SYMBOL,
        start: { '@path': '/params/range/start' },
        end: { '@path': '/params/range/end' },
      }),
      selected: { '@path': '/tradeDate' },
      symbol: SYMBOL,
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`不选起止日期是最近 120 个交易日，一次最多 500 根；不复权。点一根 K 线（或 ← → 逐日移）把那一天写进联动组的交易日，同组的分时、对比与当日读数一起换。日 K 来自腾讯的公开网页接口（失败用东方财富补），不是官方 API。`,
    },
  ],
})

/** 分时（按日）：联动品种在交易日那天的分时，昨收为基准，带均价线与每分钟成交额。 */
const cnIndexIntraday = (): AnalysisDefinition => ({
  title: t`分时`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['chart', 'note'] },
    {
      id: 'chart',
      component: 'Intraday',
      rows: query('cn.intraday', { symbol: SYMBOL, ...DATE }),
      symbol: SYMBOL,
      date: { '@path': '/tradeDate' },
      names: indexNames(),
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`跟联动组的品种与交易日走，没选交易日是最近一个。上游只给最近 5 个交易日的分钟线；更早的读本机存档（九只主要指数每个交易日收盘后存），没存过的日子写原因，不补、不插值。均价按成交额加权，单位是点位，不是行情软件指数分时里的那条黄线。`,
    },
  ],
})

/** 分时对比（按日）：四只指数那一天的涨跌幅叠在一张图，右边按强弱排。 */
const cnIndexCompare = (): AnalysisDefinition => ({
  title: t`分时对比`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['chart', 'note'] },
    {
      id: 'chart',
      component: 'Intraday',
      compare: true,
      rows: {
        '@call': 'transform',
        args: { input: query('cn.intraday', DATE), steps: [{ filter: "datum.symbol !== '399106.XSHE'" }] },
      },
      symbol: SYMBOL,
      date: { '@path': '/tradeDate' },
      names: indexNames(),
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`上证、深成、创业板、科创 50 在交易日那天的涨跌幅（各自以昨收为 0）叠在一张图，右边按指针下那一分钟（移开是收盘）从强到弱排，联动组选中的那只加粗。`,
    },
  ],
})

/**
 * 当日盘面（#2661 第二轮）：选中的那一天（不选是最近一个已收盘的交易日）的涨跌家数、成交额、涨停跌停炸板、封板率、最高板，
 * 下面是到那天为止 20 个交易日的涨停跌停柱。数来自情绪走势（cn.sentimentHistory）：涨停四池按日存档，没有四池存档的日子由全市场日线
 * 按涨跌停规则推算，往日也算得出来；上涨下跌家数与成交额只有存过涨跌分布的日子有，没有的写「—」并在下面写缺什么。
 * 原来这一格放「涨跌分布（按日）」，它只有当天和存过的日子，往日一选就整格报错（用户 2026-12-05 看截图指出）。20 天：一格 10 列宽放得下 20 根柱，
 * 是看得出这一天在最近一个月里高还是低的最短窗（待定，没有实测）。
 */
const DAY_TREND = 20
function cnIndexDay(): AnalysisDefinition {
  const days = query('cn.sentimentHistory', { ...DATE, days: DAY_TREND })
  // 那一天：表里最后一行（终点就是选中的那天）。
  const day = {
    '@call': 'transform',
    args: {
      input: days,
      steps: [
        { window: [{ op: 'row_number', as: 'rank' }], sort: [{ field: 'date', order: 'descending' }] },
        { filter: 'datum.rank === 1' },
      ],
    },
  }
  const readout = (id: string, label: string, column: string, extra: Record<string, unknown> = {}) => ({
    id,
    component: 'Readout',
    label,
    value: field(day, column),
    format: 'number',
    digits: 0,
    signed: false,
    ...extra,
  })
  return {
    title: t`当日盘面`,
    components: [
      {
        id: 'root',
        component: 'Column',
        gap: 'tight',
        children: ['when', 'breadth', 'grid', 'trend', 'missing', 'note'],
      },
      // 是哪一天：用正文写，不用 Headline（「紧凑一列 + 结论句」在看板里会把说明当副标题露出来，analysis.css 的 headline 规则）。
      { id: 'when', component: 'Text', variant: 'body', text: field(day, 'date') },
      {
        id: 'breadth',
        component: 'SegmentBar',
        label: t`上涨 · 平盘 · 下跌`,
        rows: day,
        segments: [
          { label: t`上涨`, field: 'rising', tone: 'up' },
          { label: t`平盘`, field: 'unchanged', tone: 'neutral' },
          { label: t`下跌`, field: 'falling', tone: 'down' },
        ],
      },
      {
        id: 'grid',
        component: 'Grid',
        min: 120,
        gap: 'space-2',
        children: ['amount', 'up', 'down', 'broken', 'seal', 'streak'],
      },
      readout('amount', t`两市成交额`, 'amount', { format: 'cnAmount' }),
      readout('up', t`涨停`, 'limitUp'),
      readout('down', t`跌停`, 'limitDown'),
      readout('broken', t`炸板`, 'broken'),
      readout('seal', t`封板率`, 'sealRate', { format: 'percent', digits: 1 }),
      readout('streak', t`最高板`, 'maxStreak'),
      {
        id: 'trend',
        component: 'Series',
        label: t`到这天为止 ${DAY_TREND} 个交易日的涨停 · 跌停`,
        rows: days,
        xField: 'date',
        series: [
          { field: 'limitUp', label: t`涨停`, kind: 'bar' },
          { field: 'limitDown', label: t`跌停`, kind: 'bar' },
        ],
        // 家数是整数：auto 在一百万以下按价的写法，整数不带小数（number、compact 会写成 58.00）。
        format: 'auto',
      },
      // 那天缺哪一块（存档里没有），写在正文里，不收进信息按钮。
      { id: 'missing', component: 'Text', variant: 'body', text: field(day, 'missing') },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`跟联动组的交易日走，不选是最近一个已收盘的交易日。涨停、跌停、炸板、封板率、最高板来自本机按日存的涨停池；没有涨停池存档的日子由全市场日线按涨跌停规则推算。上涨下跌家数与成交额只有本机存过涨跌分布的日子有，没有的写「—」，不补、不插值。`,
      },
    ],
  }
}

/** 指数页的三个工具（#2661），按看板里的次序。指数表就是「A 股指数」（cn-indices），不另做一份。 */
const indexPageTools = (): BuiltInTool[] => [
  tool(
    'cn-index-day',
    () => t`当日盘面`,
    () =>
      t`选中那天的涨跌家数、成交额、涨停跌停炸板、封板率与最高板，加到那天为止 20 个交易日的涨停跌停；往日按存档回算`,
    cnIndexDay,
  ),
  tool(
    'cn-index-daily',
    () => t`日 K`,
    () => t`联动品种在起止日期里的日 K，点一根（或 ← →）把那天写进交易日`,
    cnIndexDaily,
  ),
  tool(
    'cn-index-intraday',
    () => t`分时（按日）`,
    () => t`联动品种在交易日那天的分时：昨收为基准，均价线，每分钟成交额；拿不到的日子写原因`,
    cnIndexIntraday,
  ),
  tool(
    'cn-index-compare',
    () => t`分时对比`,
    () => t`四只指数在交易日那天的涨跌幅叠在一张图，右边按强弱排`,
    cnIndexCompare,
  ),
]

/** A 股的内置工具，按目录里「A 股」一组的次序。 */
export const ashareTools: readonly BuiltInTool[] = [
  tool(
    'cn-indices',
    () => t`A 股指数`,
    () => t`沪深京主要指数的最新点位、涨跌幅与成交额，点一行联动`,
    cnIndices,
  ),
  tool(
    'cn-market-breadth',
    () => t`市场宽度`,
    () => t`主要指数加市场全景条（涨跌家数、涨停炸板跌停、分布、成交额），再加情绪分与它的六个维度`,
    breadth,
  ),
  tool(
    'cn-market-stats',
    () => t`大盘指标`,
    () => t`某个交易日的读数：涨平跌与强弱势（±3%）比例条、涨跌超 5% 家数、平均与中位涨跌、换手与量比；往日读存档`,
    cnMarketStatsTool,
  ),
  tool(
    'cn-market-trend',
    () => t`趋势强度`,
    () => t`站上 MA5 / MA20 / MA60 的占比、60 日新高新低与高低比，带逐日走势与逐日表，由本机全市场日线算`,
    cnMarketTrendTool,
    { intent: 'change' },
  ),
  tool(
    'cn-market-pulse',
    () => t`市场全景`,
    () => t`涨平跌家数、涨停炸板跌停、最高板、成交额与十一档涨跌分布合成一条；没有来源的读数写「—」并带原因`,
    () => ({ title: t`市场全景`, components: [{ ...pulseComponent('root') }] }),
  ),
  tool(
    'cn-focus-today',
    () => t`今天看什么`,
    () =>
      t`涨停最多的题材一块一个：涨停几只、为什么、成交多少，下面是连板最高的两只票的日 K；点题材整屏联动，点票联动品种`,
    cnFocusToday,
  ),
  tool(
    'cn-prev-today',
    () => t`昨天涨停的`,
    () => t`前一个交易日涨停的票按几板分档，一只一块，底色按今天涨跌深浅，点一只联动品种`,
    cnPrevToday,
  ),
  tool(
    'cn-recap-head',
    () => t`收盘一览`,
    () => t`涨停、跌停、最高板、封板率、昨天涨停的今天等一排数，带昨天的数和近 20 天小柱；右边是一天五段各封住几只`,
    cnRecapHead,
  ),
  tool(
    'cn-desk-pulse',
    () => t`全景与情绪`,
    () => t`市场全景条加情绪分：涨跌家数、涨停跌停、昨天的对比、成交额、涨跌分布，右边是情绪在哪一档，一条看全`,
    () => ({
      title: t`全景与情绪`,
      components: [
        { id: 'root', component: 'Row', children: ['pulse', 'emotion'] },
        // 整屏看板换了交易日，家数也取那天存下的；单独的「市场宽度」「市场全景」照旧写当天的数和它的数据时间。
        pulseComponent('pulse', true),
        sentimentComponent('emotion'),
      ],
    }),
  ),
  tool(
    'cn-breadth-distribution',
    () => t`涨跌分布`,
    () => t`上面是涨跌幅分布柱：十一档家数，从跌停到涨停；下面是上证、深成、创业板、科创 50 的分时涨跌`,
    breadthDistribution,
    { intent: 'distribution' },
  ),
  tool(
    'cn-breadth-day',
    () => t`涨跌分布（按日）`,
    () => t`选一个交易日看那天收盘后存下的涨跌家数、涨跌幅分布与成交额；没存过的日子写没有存档`,
    breadthByDay,
    { intent: 'distribution' },
  ),
  tool(
    'cn-limit-ladder',
    () => t`涨停梯队`,
    () => t`按连板数分组的涨停股：封单额、首封时刻、开板次数，组头写晋级 k/n，未晋级的放组尾；带封板率与晋级率`,
    () => ladder(),
  ),
  tool(
    'cn-ladder-groups',
    LADDER_GROUPS_NAME,
    () => t`同涨停梯队，不画最高板与封板率（报头已有这两个数的看板用）；晋级率几项留着`,
    () => ladder(true),
  ),
  tool(
    'cn-theme-pool',
    () => t`最强题材`,
    () =>
      t`涨停按题材归并成卡，下面是池子明细（封板、炸板、跌停、昨天涨停今天未晋级）；点题材只看这个题材，带分时、封成比与涨停原因`,
    themePool,
  ),
  tool(
    'cn-seal-times',
    () => t`封板时点分布`,
    () => t`今天封住的票按首次封板时刻分到半小时一档，看资金在哪个时段上板`,
    sealTimes,
  ),
  tool(
    'cn-fear-greed',
    () => t`恐贪指数`,
    () => t`七项情绪成分各按近一年分位合成的恐贪读数，带档位、往日对照、逐日走势与成分拆解`,
    cnFearGreed,
  ),
  tool(
    'cn-quotes',
    () => t`行情明细`,
    () => t`全市场行情，点表头按任一列排，可只看一个交易所`,
    cnQuotes,
  ),
  tool(
    'cn-limit-pools',
    () => t`涨停池`,
    () => t`涨停、炸板、跌停、昨日涨停四个池子，一个下拉切，点一行联动`,
    pools,
  ),
  tool(
    'cn-seal-book',
    () => t`封板盘口`,
    () =>
      t`涨停池、跌停池用五档修正：真封、假封、待定计数，封单额或量、骤减与炸板翘板的时刻、当天封单走势；点一行联动品种`,
    cnSealBook,
  ),
  tool(
    'cn-hot-boards',
    () => t`热门板块`,
    () => t`概念或行业板块按涨跌幅排：涨跌家数、领涨股、换手，点一行联动板块`,
    boards,
    { intent: 'ranking' },
  ),
  tool(
    'cn-market-changes',
    () => t`盘中异动`,
    () => t`此刻的涨停、炸板、翘板、跌停、60 日新高新低与放量，一只票一行，可按信号筛；也能看盘口异动的时间流`,
    changes,
  ),
  tool(
    'cn-dragon-tiger',
    () => t`龙虎榜`,
    () =>
      t`某个交易日上榜的股票：上榜数、机构与北向净买，一只票一行带连板、题材与一排席位，可按封板、营业部净买净卖、合力、机构筛，点一行联动`,
    dragonTiger,
    { intent: 'ranking' },
  ),
  tool(
    'cn-dragon-tiger-traders',
    () => t`龙虎榜席位榜`,
    () => t`当天上榜的每个席位碰了几只票、买卖与净额，可只看营业部、机构或北向`,
    dragonTigerTraders,
    { intent: 'ranking' },
  ),
  tool(
    'cn-dragon-tiger-seats',
    () => t`龙虎榜席位`,
    () => t`联动品种某个交易日的买入前五与卖出前五席位`,
    dragonTigerSeats,
  ),
  tool(
    'cn-dragon-tiger-top',
    () => t`龙虎榜 Top5`,
    () => t`机构净买前五的票与营业部净买前五的席位，可切净卖最多、涉及最多；营业部一行列出它碰的票，点票联动`,
    dragonTigerTop,
    { intent: 'ranking' },
  ),
  tool(
    'cn-dragon-tiger-seat-view',
    () => t`龙虎榜席位透视`,
    () => t`选一个当天上榜的营业部：它当天的票、近三月上榜次数与 3 日上涨率、近 30 天的上榜记录，点日期翻到那天`,
    dragonTigerSeatView,
  ),
  tool(
    'cn-fund-flow',
    () => t`资金流向`,
    () => t`行业与概念板块的资金净流入排行，净流入最多的在上、净流出最多的在下，带领涨股，点一行联动到领涨股`,
    cnFundFlow,
    { intent: 'ranking' },
  ),
  tool(
    'cn-stock-flow',
    () => t`个股资金`,
    () => t`主力资金净流入或净流出最多的票，带主力占比、涨跌幅与成交额，点一行联动`,
    cnStockFlow,
    { intent: 'ranking' },
  ),
  tool(
    'cn-popularity',
    () => t`人气榜`,
    () => t`一小时热度前 100 的票，带几天几板标签、概念与涨跌幅，点一行联动`,
    cnPopularity,
    { intent: 'ranking' },
  ),
  tool(
    'cn-soaring',
    () => t`飙升榜`,
    () => t`一小时里热度升得最快的票，带标签、概念与涨跌幅，点一行联动`,
    cnSoaring,
    { intent: 'ranking' },
  ),
  tool(
    'cn-intraday',
    () => t`分时`,
    () => t`上证、深成、创业板、科创 50 的分时涨跌画在一张图上，下面是两市累计成交额对前一天同一时刻；跟交易日走`,
    cnIntraday,
    { intent: 'change' },
  ),
  tool(
    'cn-news',
    () => t`大盘直播`,
    () => t`7×24 财经快讯，新的在上面，第二行是正文，重点标「重要」`,
    cnNews,
  ),
  tool(
    'cn-gainers',
    () => t`涨幅榜`,
    () => t`全市场按涨跌幅从高到低的前 ${BOARD_ROWS.rank} 只，点一行联动`,
    cnGainers,
    { intent: 'ranking' },
  ),
  tool(
    'cn-losers',
    () => t`跌幅榜`,
    () => t`全市场按涨跌幅从低到高的前 ${BOARD_ROWS.rank} 只，点一行联动`,
    cnLosers,
    { intent: 'ranking' },
  ),
  tool(
    'cn-amount',
    () => t`成交额榜`,
    () => t`全市场按成交额从高到低的前 ${BOARD_ROWS.rank} 只，点一行联动`,
    cnByAmount,
    { intent: 'ranking' },
  ),
  tool(
    'cn-turnover',
    () => t`换手榜`,
    () => t`全市场按换手率从高到低的前 ${BOARD_ROWS.rank} 只，点一行联动`,
    cnByTurnover,
    { intent: 'ranking' },
  ),
  tool(
    'cn-market-strip',
    () => t`市场状态`,
    () => t`一排大号的数看今天的盘面：三大指数、涨平跌家数、涨停炸板跌停、封板率、最高连板、成交额、情绪`,
    cnMarketStrip,
  ),
  tool(
    'cn-themes',
    () => t`题材热点`,
    () =>
      t`当天涨停按题材归并成卡：涨停多的在前，卡里是成员（首封早到晚、几天几板）与催化一句，悬停成员看涨停原因，点成员联动`,
    cnThemes,
  ),
  tool(
    'cn-theme-rotation',
    () => t`题材轮动`,
    () => t`题材 × 最近 5 个交易日，格子里是当天的涨停只数，看资金在题材之间怎么换手`,
    cnThemeRotation,
  ),
  tool(
    'cn-board-rank',
    () => t`板块排行`,
    () => t`行业与概念板块按涨跌幅排，带领涨股与它的涨幅，点一行联动到这个板块`,
    cnBoardRank,
    { intent: 'ranking' },
  ),
  tool(
    'cn-limit-up-feed',
    () => t`最新涨停`,
    () => t`涨停按封板的分钟排成一条时间线，每个时刻下挂个股小卡：几天几板、题材、成交额，悬停看涨停原因`,
    cnLimitUpFeed,
  ),
  tool(
    'cn-resealed',
    () => t`回封`,
    () => t`开过板又封回涨停的票，最近封住的在上面`,
    cnResealed,
  ),
  tool(
    'cn-broken-drop',
    () => t`炸板回落`,
    () => t`炸板的票按此刻涨跌幅从低到高，看亏钱效应`,
    cnBrokenDrop,
  ),
  tool(
    'cn-speed-up',
    () => t`涨速`,
    () => t`全市场 5 分钟涨幅从高到低`,
    cnSpeedUp,
  ),
  tool(
    'cn-speed-down',
    () => t`跌速`,
    () => t`全市场 5 分钟跌幅从大到小`,
    cnSpeedDown,
  ),
  tool(
    'cn-rocket-changes',
    () => t`拉升异动`,
    () => t`盘口异动里的火箭发射与快速反弹，新的在上面`,
    cnRocketChanges,
  ),
  tool(
    'cn-dive-changes',
    () => t`跳水异动`,
    () => t`盘口异动里的加速下跌与高台跳水，新的在上面`,
    cnDiveChanges,
  ),
  tool(
    'cn-sector-map',
    () => t`行业云图`,
    () => t`行业板块按市值铺开、按涨跌着色，一眼看哪片红哪片绿`,
    cnSectorMap,
    { intent: 'partToWhole' },
  ),
  tool(
    'cn-concept-map',
    () => t`概念云图`,
    () => t`概念板块按市值铺开、按涨跌着色`,
    cnConceptMap,
    { intent: 'partToWhole' },
  ),
  tool(
    'cn-big-orders',
    () => t`大单异动`,
    () => t`盘口异动里的大笔买入卖出与大买盘大卖盘，新的在上面`,
    cnBigOrders,
  ),
  tool(
    'cn-overseas',
    () => t`隔夜外盘`,
    () => t`美股三大指数、纳指期货、恒生与恒生科技、日经、韩国综指、VIX、原油、黄金，每项写自己的报价时刻`,
    cnOverseas,
  ),
  tool(
    'cn-global-indices',
    () => t`全球指数`,
    () => t`中国、亚洲、美洲、欧非的主要指数，涨跌幅与报价时刻`,
    cnGlobalIndices,
  ),
  tool(
    'cn-futures',
    () => t`期货涨幅`,
    () => t`国内期货主连按今日、3 日、7 日涨幅排，带持仓与报价时刻`,
    cnFutures,
    { intent: 'ranking' },
  ),
  tool(
    'cn-futures-oi',
    () => t`期指持仓`,
    () => t`中金所股指期货会员持仓排名：每个合约多空前 20 名的持仓与增减，加逐名次明细`,
    cnFuturesOI,
    { intent: 'ranking' },
  ),
  tool(
    'cn-announcements',
    () => t`公告与增减持`,
    () => t`上市公司公告，新的在上面，可只看增减持；没选交易日是最近一次收盘以来的`,
    cnAnnouncements,
  ),
  tool(
    'cn-reminders',
    () => t`今日重要提醒`,
    () =>
      t`上次收盘以来的公告按类别归好：退市、监管、异常波动、停复牌、增减持，自选与持仓置顶，写明取没取全；点一行联动`,
    cnReminders,
  ),
  tool(
    'cn-events',
    () => t`A 股事件日历`,
    () => t`限售解禁、新股申购与上市、分红送转、业绩预约、停复牌，按交易日排的两周；周视图与列表，自选置顶，点一行联动`,
    cnEvents,
  ),
  tool(
    'cn-auction',
    () => t`竞价`,
    () =>
      t`竞价榜带题材、层级、09:15–09:25 走势与当日 / 次日收益，按层级、盘面、板块筛，自选置顶；上面是竞价强的票后来怎样；点一行联动`,
    cnAuction,
  ),
  tool(
    'cn-auction-score',
    () => t`竞价评分`,
    () =>
      t`按可改的规则给每只票的竞价打分、分四档（规则评分 · 未历史校准）：最低分、高开波动与放量高开徽记、点一行看分项；可回看往日、导出 CSV`,
    cnAuctionScore,
  ),
  tool(
    'cn-sentiment-history',
    () => t`情绪走势`,
    () =>
      t`逐日曲线：最新高度与压力高度、大面与大肉，可加涨停、封板率等，可叠指数日 K；逐日表里点数看是哪几只票，缺存档的日子写原因`,
    cnSentimentHistory,
  ),
  tool(
    'cn-market-phase',
    () => t`情绪周期`,
    () =>
      t`冰点、启动、主升、高潮、退潮、修复：由连板高度、首板与二板以上家数、晋级率、封板率判的周期阶段，加逐日驱动量`,
    cnMarketPhase,
  ),
  tool(
    'cn-mainline',
    () => t`市场主线`,
    () => t`按概念或行业聚合当天的涨停梯队，涨停家数、最高板、档位、二板以上加权成主线分，前 30；点一行联动龙头`,
    cnMainline,
    { intent: 'ranking' },
  ),
  tool(
    'cn-day-ladder',
    () => t`日线梯队`,
    () => t`由日线推的连板与连跌梯队：涨停、炸板、断板，或跌停、翘板、止跌，按档分组，标一字板；点一行联动`,
    cnDayLadder,
  ),
  tool(
    'cn-board-rank-rotation',
    () => t`板块涨幅轮动`,
    () => t`概念或行业每天按成分股平均涨幅排名，看名次变化与主线、新晋、退潮信号；点一行联动板块`,
    cnBoardRankRotation,
    { intent: 'ranking' },
  ),
  tool(
    'cn-theme-members',
    () => t`题材成分`,
    () => t`联动组当前概念或行业里的票，按当天涨跌幅排，带连板；点一行联动`,
    cnThemeMembers,
  ),
  tool(
    'cn-abnormal-edge',
    () => t`异动边缘`,
    () => t`3、10、30 日偏离值离交易所异常波动阈值多近：已触发、边缘、观察；点一行联动`,
    cnAbnormalEdge,
    { intent: 'ranking' },
  ),
  tool(
    'cn-daily-digest',
    () => t`每日数据汇总`,
    () =>
      t`一个交易日一行：涨跌家数、涨停跌停、炸板率、连板、赚钱效应、成交额与较前日、百日新高新低、三大指数、温度、前三题材；点题材看个股，可导出通达信板块`,
    cnDailyDigest,
  ),
  tool(
    'cn-close-compare',
    () => t`今昨对比`,
    () => t`今天与上一交易日并排：指数、成交额、涨跌家数、涨停跌停、炸板率、连板、赚钱效应、温度，每项差值、箭头与好坏`,
    cnCloseCompare,
  ),
  tool(
    'cn-market-regime',
    () => t`环境总览`,
    () => t`今天的环境综合分与五档、情绪周期阶段与天数、四个子分，以及同档、同阶段的日子之后怎么走`,
    cnMarketRegime,
  ),
  tool(
    'cn-regime-trend',
    () => t`环境走势`,
    () =>
      t`综合分走势与五档界线，下方色带是情绪周期阶段，底下是涨停、跌停、最高连板、2 板及以上、晋级率与封板率的分项走势`,
    cnRegimeTrend,
  ),
  tool(
    'cn-regime-ladder',
    () => t`梯队五项`,
    () => t`市场高度、首板与 2 板以上家数、晋级率、梯队完整度今天的值，与它们在所选区间里的百分位`,
    cnRegimeLadder,
  ),
  tool(
    'cn-regime-phases',
    () => t`阶段规律`,
    () => t`每个情绪周期阶段出现几段、平均几天、最长几天，与逐段的起止；点一段交易日翻到那段的最后一天`,
    cnRegimePhases,
  ),
  tool(
    'cn-similar-days',
    () => t`历史上类似的日子`,
    () => t`拿当天的封板率、涨停家数等一个指标，找存档里接近的交易日，看它们的下一个交易日怎么走；点日期翻到那一天`,
    cnSimilarDays,
  ),
  tool(
    'cn-period-rank',
    () => t`区间涨跌`,
    () => t`5、10、20、30、60 日的涨幅榜与跌幅榜，由本机存的全市场日线算`,
    cnPeriodRank,
  ),
  tool(
    'cn-rps',
    () => t`RPS 强度`,
    () => t`50、120、250 日相对强度，三线红、双线红、一线红，今日新入池与出池，价格位置`,
    cnRps,
  ),
  tool(
    'cn-new-high',
    () => t`百日新高`,
    () => t`当天收盘创 100 个交易日新高的票，由本机存的全市场日线算`,
    cnNewHigh,
  ),
  tool(
    'cn-bull-history',
    () => t`历史牛股`,
    () =>
      t`日线存档里 10、20、60 日最大涨幅的票：启动与见顶、涨停与最高连板、题材、见顶后 5 日回撤，按年月题材板块筛，点一行看走势与同期对照`,
    cnBullHistory,
  ),
  tool(
    'cn-sina-boards',
    () => t`新浪板块`,
    () => t`新浪的行业与概念板块涨跌与资金净流入；点一行联动，板块成分跟着换`,
    cnSinaBoards,
  ),
  tool(
    'cn-board-members',
    () => t`板块成分`,
    () => t`联动组当前（新浪）板块里的票与最新涨停标记`,
    cnBoardMembers,
  ),
  // 指数页（#2661）
  ...indexPageTools(),
  tool(
    'cn-hot-overview',
    () => t`热点概览`,
    () => t`上证分时加每分钟成交额，板块异动在那一分钟立旗：板块、涨跌幅、龙头股；同一分钟的叠起来，点一面旗联动板块`,
    cnHotOverview,
    { intent: 'change' },
  ),
  tool(
    'cn-earning-effect',
    () => t`赚钱效应`,
    () => t`涨停对比、昨日涨停股平均涨幅与分段、市值分档涨幅，加近 30 个交易日昨日涨停股平均涨幅的面积图`,
    cnEarningEffect,
  ),
  tool(
    'cn-strength',
    () => t`强弱对比`,
    () => t`技术面（上涨家数占比）与资金面（指数涨跌幅）各 1 到 10 分，大于 5 走强；加强势、弱势家数与近 30 日曲线`,
    cnStrength,
  ),
  tool(
    'cn-short-term',
    () => t`短线情绪`,
    () => t`昨天大涨的票今天的平均涨跌幅与档位、大肉、大面、压力高度，加近 30 日曲线与情绪状态带`,
    cnShortTerm,
  ),
  tool(
    'cn-review-regime',
    () => t`市场环境`,
    () => t`情绪综合分与六个维度分可切换的曲线加档位状态带、涨停数柱、六个周期阶段与梯队五项指标的历史分位`,
    cnReviewRegime,
    { intent: 'change' },
  ),
  tool(
    'cn-top-concepts',
    () => t`前三概念`,
    () => t`当天涨幅最高的三个概念板块，带领涨股`,
    cnTopConcepts,
    { intent: 'ranking' },
  ),
  tool(
    'cn-real-heat',
    () => t`市场真实热度`,
    () => t`未实装：口径还没有出处与来源，只写原因，不放样本`,
    cnRealHeat,
  ),
  tool(
    'cn-board-rotation',
    () => t`板块盘中轮动`,
    () =>
      t`板块盘中累计净流入或涨跌幅曲线（流入、流出各前 10）叠指数，切换走势与盘中板块榜，可重放当天；点线或一行联动板块`,
    cnBoardRotation,
  ),
  tool(
    'cn-money-shift',
    () => t`资金轮动`,
    () =>
      t`框选一段时间，看哪些板块资金流出、哪些流入、各有多少；时间和长短都可拖动，也可重放当天。附名次升降，以及资金流入但没有上涨的板块；点板块看资金流入了哪些个股`,
    cnMoneyShift,
  ),
  tool(
    'cn-ladder-replay',
    () => t`连板回放`,
    () =>
      t`拖动时间，回看一天里连板梯队的变化：谁先封住、谁炸板、谁回封，每一档晋级几只，此刻封住的最后还剩几只；可按题材或行业筛选，12 秒重放全天`,
    cnLadderReplay,
  ),
  tool(
    'cn-board-quadrant',
    () => t`板块强弱图`,
    () =>
      t`往右是比大盘强，往上是还在变强：看板块在领涨、走弱、落后、转强哪一角，拖日期看怎么转，12 秒重放；点一个看它走过的路和里面的票`,
    cnBoardQuadrant,
  ),
  tool(
    'cn-next-seal',
    () => t`明日连板概率`,
    () =>
      t`今天涨停的个股按封板时刻和封单占流通盘的比例排开，拖动框选，看过去一年同类涨停次日再涨停的比例；每只给出一个预估，并可验证上一天的预估准不准`,
    cnNextSeal,
  ),
  tool(
    'cn-auction-hold',
    () => t`涨停留存`,
    () =>
      t`9:15 到 9:25 每分钟一根柱：拖动查看还有几只留在涨停价、哪些掉下来、哪些新进来，按昨天的连板数分组，每只标出未撮合买单占流通盘的比例；开盘后标出有没有封住`,
    cnAuctionHold,
  ),
  tool(
    'cn-near-limit',
    () => t`临近涨停`,
    () =>
      t`接近涨停价但还没封住的个股，每只一条跑道：拖动门槛看这个范围内有几只，拖动时间回看它们后来有没有封住；并统计今天进过这个范围的有几只触板、几只仍封住`,
    cnNearLimit,
  ),
  tool(
    'cn-theme-lanes',
    () => t`题材龙头`,
    () =>
      t`每个题材一条跑道，涨停个股按封板时刻排列：拖动时间回看当时哪个题材涨停最多、龙头是谁、之后有没有新增涨停；每条附最近 5 天的涨停只数`,
    cnThemeLanes,
  ),
  tool(
    'cn-seal-outcome',
    () => t`打板盈亏`,
    () =>
      t`把昨天涨停和今天炸板的个股按封板时刻和盈亏画在一张图上：框选一段时间，看这段时间打板的平均盈亏、胜率和炸板只数`,
    cnSealOutcome,
  ),
  tool(
    'cn-limit-up-list',
    () => t`涨停明细`,
    () => t`今天涨停的一只一行，带分时小图、题材、封单额，最近封上的在上面；下面是炸板的`,
    cnLimitUpList,
  ),
  tool(
    'cn-board-strength',
    () => t`概念强度`,
    () =>
      t`概念或行业板块的强度：领涨主线与领跌方向两榜、按强度 / 涨幅 / 龙头 / 成交 / 跌幅排的板块矩阵、成分按龙头分排并拆成 6 项；点板块或股票联动`,
    cnBoardStrength,
  ),
  tool(
    'cn-formula-screen',
    () => t`选股公式`,
    () =>
      t`18 条选股公式（趋势、波段、区间）的今日命中与近 20 日走势，合并成一票一行、看为什么命中；可回放、可改阈值，点一行联动品种`,
    cnFormulaScreen,
  ),
  tool(
    'cn-financials',
    () => t`财务分析`,
    () => t`联动品种的核心指标、三表（累计 / 单季、同比）与报告期对比，按公告日对齐`,
    cnFinancials,
  ),
  tool(
    'cn-technical-rating',
    () => t`技术评级`,
    () => t`联动品种 26 项技术指标的机械读数合成一个分数（TradingView 口径），可展开到每一项；不是买卖建议`,
    cnTechnicalRating,
  ),
  tool(
    'cn-limit-desk',
    () => t`题材涨停`,
    () =>
      t`涨停按题材归卡（家数、最高板、首板、炸板、一句催化），下面涨停瀑布图（午休折叠、开板断续、同题材同色），可搜股票、代码、题材、原因`,
    cnLimitDesk,
  ),
  tool(
    'cn-turnover-forecast',
    () => t`预测成交`,
    () => t`两市成交额按近几日分时节奏估全天，可悬停看任一分钟；附昨日涨停今日表现`,
    cnTurnoverForecast,
  ),
  tool(
    'cn-key-news',
    () => t`重点资讯`,
    () =>
      t`快讯与公告去重归并后分出重点（来源标红、监管政策关键字、涉及自选持仓），首屏 6 张卡加更多，可按来源、重点、自选与关键字筛；点品种联动`,
    cnKeyNews,
  ),
  tool(
    'cn-minute-signals',
    () => t`分钟信号`,
    () =>
      t`一分钟 K 逐分钟的分时均价、涨跌幅、1 / 3 / 5 分钟放量比、距高低与距涨停；条件回放写触发时刻、读数与依据，按标的 × 日写覆盖`,
    cnMinuteSignals,
  ),
]

/**
 * 还没接数据源的 A 股模块（cn-pending.ts）：只在内置看板里占位、照实写缺什么，不进组件库与工具下拉（pending）。
 * 名字与说明按当前语言取，定义按语言各造一份。
 */
export const ashareWaitingTools: readonly BuiltInTool[] = CN_PENDING.map((module) =>
  tool(
    module.id,
    () => i18n._(module.name),
    () => i18n._(module.need),
    () => pendingDefinition(module),
    { pending: true },
  ),
)
