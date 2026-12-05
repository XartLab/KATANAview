// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// A 股盘面补齐的内置工具（#2167，跟踪票 #2164）：区间涨跌、RPS 强度、百日新高、新浪板块与板块成分、情绪走势。
// 数来自本机服务的标准数据集（市场包 wire/cn/history.ts）。前三个由本机存的「全市场日线」算（通达信盘后包，每个交易日一份，服务在后台回补最近 260 个交易日），
// 存档不够天数时各列是空、工具写原因，不拿别的日子顶、不插值。表达照 TradingView 的 Screener 表（名称、数值列、涨跌上色）；取不到的一格写「—」。
// query 取的表里，单位是 % 的列已经换成小数（functions.ts），所以百分比列一律按小数写；RPS 没有单位，仍是 0 到 100。

/** 看板里各表显示几行：待定（测量票 #1969），同 ashare-tools.ts 的 BOARD_ROWS 按一屏放得下的行数估；定了以后跟着改。 */
const ROWS = { rank: 100, newHigh: 100, members: 120, history: 200 } as const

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
const note = (id: string, text: string) => ({ id, component: 'Text', variant: 'note', text })

/** 板块（交易所分板）的徽标：同 cn.snapshot 的 board 列。 */
const boardBadge = () => ({
  key: 'board',
  label: t`板块`,
  item: 'badge',
  map: { main: t`主板`, chinext: t`创业板`, star: t`科创板`, bse: t`北交所` },
})

/** 区间涨跌：5、10、20、30、60 日，涨幅榜或跌幅榜；点一行联动品种。 */
export const cnPeriodRank = (): AnalysisDefinition => ({
  title: t`区间涨跌`,
  dataModel: { params: { days: '5', side: 'up' } },
  components: [
    { id: 'root', component: 'Column', children: ['controls', 'table', 'note'] },
    { id: 'controls', component: 'Row', children: ['days', 'side'] },
    {
      id: 'days',
      component: 'Select',
      label: t`区间`,
      value: { '@path': '/params/days' },
      options: [
        { value: '5', label: t`5 日` },
        { value: '10', label: t`10 日` },
        { value: '20', label: t`20 日` },
        { value: '30', label: t`30 日` },
        { value: '60', label: t`60 日` },
      ],
    },
    {
      id: 'side',
      component: 'Select',
      label: t`榜单`,
      value: { '@path': '/params/side' },
      options: [
        { value: 'up', label: t`涨幅榜` },
        { value: 'down', label: t`跌幅榜` },
      ],
    },
    {
      id: 'table',
      component: 'Table',
      rows: transform(
        query('cn.periodRank', { ...DATE, days: { '@path': '/params/days' } }),
        [{ calculate: "side === 'down' ? -datum.changePercent : datum.changePercent", as: 'rankValue' }],
        { '@path': '/params' },
      ),
      link: 'symbol',
      sortBy: 'rankValue',
      descending: true,
      limit: ROWS.rank,
      empty: t`这个区间里没有票`,
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        boardBadge(),
        { key: 'last', label: t`最新`, format: 'price', signed: false },
        { key: 'changePercent', label: t`区间涨跌`, format: 'percent', item: 'centerBar' },
        { key: 'amount', label: t`区间成交额`, format: 'cnAmount', signed: false },
        { key: 'endDate', label: t`截至`, format: 'text' },
      ],
    },
    note(
      'note',
      t`区间涨跌 = 最近 N 个交易日每天（收盘 ÷ 昨收）的连乘，昨收是交易所口径，除权除息那天不会被算成大跌，不含现金分红。窗口里有一天没存到日线的票不进榜（不跳过那天、不插值）。日线存在本机，服务在后台从通达信官网的盘后包回补最近 260 个交易日，回补完之前天数不够的区间没有数。数据来自通达信官网的公开文件，不是官方 API。`,
    ),
  ],
})

/**
 * RPS 强度排行（#2167，加深 #2674）：三线红、双线红、一线红；今日新入池、出池；池回溯（近 10 / 20 / 30 个交易日每天在不在池）；
 * 价格位置、排除 ST 与北交所、上市满 365 日；停住一行看日 K 与分时；切到「情绪」看逐日的红线家数。算与画都在 RpsBoard 件里（rps-model.ts）。
 * 三套阈值的数在市场包（CN_RPS_PRESETS，出处与「待核对」写在那里），这里的选项名照写。
 */
export const cnRps = (): AnalysisDefinition => ({
  title: t`RPS 强度`,
  dataModel: {
    params: {
      preset: 'refined',
      need: '3',
      show: 'pool',
      position: '0',
      scope: 'filtered',
      listed: 'any',
      days: '30',
      view: 'stocks',
    },
  },
  components: [
    { id: 'root', component: 'Column', children: ['controls', 'board', 'note'] },
    // 「显示」「价格位置」只管个股视图，放在 RpsBoard 件里，情绪视图里不出（#2678 评审）。
    { id: 'controls', component: 'Row', children: ['view', 'preset', 'need', 'days', 'scope', 'listed'] },
    {
      id: 'view',
      component: 'Select',
      label: t`视图`,
      value: { '@path': '/params/view' },
      options: [
        { value: 'stocks', label: t`个股` },
        { value: 'mood', label: t`情绪` },
      ],
    },
    {
      id: 'preset',
      component: 'Select',
      label: t`阈值`,
      value: { '@path': '/params/preset' },
      options: [
        { value: 'refined', label: t`精选 90/93/95` },
        { value: 'modern', label: t`现代 90/90/90` },
        { value: 'classic', label: t`经典 87/87/87` },
      ],
    },
    {
      id: 'need',
      component: 'Select',
      label: t`红线`,
      value: { '@path': '/params/need' },
      options: [
        { value: '3', label: t`三线红` },
        { value: '2', label: t`双线红` },
        { value: '1', label: t`一线红` },
      ],
    },
    {
      id: 'days',
      component: 'Select',
      label: t`池回溯`,
      value: { '@path': '/params/days' },
      options: [
        { value: '10', label: t`近 10 日` },
        { value: '20', label: t`近 20 日` },
        { value: '30', label: t`近 30 日` },
      ],
    },
    {
      id: 'scope',
      component: 'Select',
      label: t`范围`,
      value: { '@path': '/params/scope' },
      options: [
        { value: 'filtered', label: t`排除 ST 与北交所` },
        { value: 'all', label: t`全部` },
      ],
    },
    {
      id: 'listed',
      component: 'Select',
      label: t`上市满 365 日`,
      value: { '@path': '/params/listed' },
      options: [
        { value: 'any', label: t`不筛` },
        { value: 'yes', label: t`满一年` },
        { value: 'no', label: t`不满一年` },
        { value: 'unknown', label: t`不可判定` },
      ],
    },
    {
      id: 'board',
      component: 'RpsBoard',
      rows: query('cn.rps', { ...DATE, preset: { '@path': '/params/preset' } }),
      ...Object.fromEntries(
        ['need', 'show', 'days', 'position', 'scope', 'listed', 'view'].map((name) => [
          name,
          { '@path': `/params/${name}` },
        ]),
      ),
    },
    note(
      'note',
      t`RPS = 这只票 N 日涨幅在全市场里的百分位（比它涨得少的票占的比例，0 到 100），N 取 50、120、250 个交易日；三套阈值按 50 / 120 / 250 顺序对应（待核对）。「红线」是达到阈值的线数，在池 = 红线数 ≥ 档位（双线红的池含三线红的票，情绪表的家数也这样数）。池回溯：每天按当时的 RPS 判在不在池，实格在池、淡格不在、虚格是那天判不了（存档缺、没行情），不当成不在池；连续在池数到判不了的那天停下，写「5+」。新入池 / 出池和前一个交易日比，前一天判不了的不算。价格位置 = 收盘 ÷ 近 150 个交易日最高价。上市满 365 日：上市日取日线存档里头一次有行情那天，长期停牌后复牌的票会被认晚；存档头一天就在、而存档还不满一年时判「不可判定」，单列，不默认放进或剔除。ST 按今天的简称认。停住一行（或用方向键）看近 60 根日 K 与当日分时。复制是当前视图筛完的全部行，导出 CSV 是全量。`,
    ),
  ],
})

/** 百日新高：当天收盘价不低于前 99 个交易日最高收盘价的票。 */
export const cnNewHigh = (): AnalysisDefinition => ({
  title: t`百日新高`,
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.newHigh', DATE),
      link: 'symbol',
      sortBy: 'changePercent',
      descending: true,
      limit: ROWS.newHigh,
      empty: t`这一天没有创百日新高的票`,
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        boardBadge(),
        { key: 'last', label: t`最新`, format: 'price', signed: false },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
      ],
    },
    note(
      'note',
      t`口径是我们自定的（复盘吧没写用收盘还是最高价，待核对）：当天收盘价不低于前 99 个交易日的最高收盘价，价格按交易所昨收连乘调到同一口径，拆股、除权不会让旧高虚高。100 个交易日里缺了日线的票不判，日线存档不够 100 天时整张表写原因。数据来自通达信官网的公开文件，不是官方 API。`,
    ),
  ],
})

/** 新浪板块（行业与概念）：按涨跌幅排，带资金净流入；点一行把板块写进联动组，「板块成分」跟着换。 */
export const cnSinaBoards = (): AnalysisDefinition => ({
  title: t`新浪板块`,
  dataModel: { params: { type: 'industry' } },
  components: [
    { id: 'root', component: 'Column', children: ['type', 'table', 'note'] },
    {
      id: 'type',
      component: 'Select',
      label: t`板块类型`,
      value: { '@path': '/params/type' },
      options: [
        { value: 'industry', label: t`行业` },
        { value: 'concept', label: t`概念` },
      ],
    },
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.fundFlow', { type: { '@path': '/params/type' } }),
      link: 'name',
      linkAs: 'sector',
      sortBy: 'changePercent',
      descending: true,
      limit: 200,
      columns: [
        { key: 'name', label: t`板块`, format: 'text' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'netInflow', label: t`净流入`, format: 'cnAmount' },
        { key: 'leader', label: t`领涨股`, format: 'text' },
        { key: 'leaderChangePercent', label: t`领涨股涨跌幅`, format: 'percent' },
      ],
    },
    note(
      'note',
      t`新浪的板块一套：板块清单、涨跌幅、资金流向和成分行情都是新浪的，板块名与东方财富的对不上（所以不跟「热门板块」混用）。点一行把板块写进联动组，同组的「板块成分」列出它的票。只有当天的行情。数据来自新浪财经的公开网页接口，不是官方 API。`,
    ),
  ],
})

/** 板块成分：联动组当前板块（新浪）里的票与最新涨停标记。 */
export const cnBoardMembers = (): AnalysisDefinition => ({
  title: t`板块成分`,
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.boardMembers', { board: { '@path': '/sector' } }),
      link: 'symbol',
      sortBy: 'changePercent',
      descending: true,
      limit: ROWS.members,
      empty: t`先在「新浪板块」里点一个板块`,
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        { key: 'last', label: t`最新`, format: 'price', signed: false },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
        { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
        { key: 'floatMarketCap', label: t`流通市值`, format: 'cnAmount', signed: false },
        { key: 'limitUp', label: t`涨停`, item: 'badge', map: { true: t`涨停`, false: '' } },
      ],
    },
    note(
      'note',
      t`看的是联动组当前的板块，名字或代码要是新浪的板块（东方财富的板块名对不上时会写原因，不拿别的板块顶）。「涨停」标的是这只票今天在不在东方财富涨停池里；涨停池取不到时这一列是「—」。大板块翻页取，约每 100 只一页、每页隔 5 秒（新浪限频），第一次打开大板块要等一会儿。数据来自新浪财经的公开网页接口，不是官方 API。`,
    ),
  ],
})

/**
 * 历史上类似的日子（#2491）：读数的「然后呢」。拿今天（联动的交易日）的一个指标，到按日存档里找这个指标跟今天接近的交易日，
 * 列出它们各自的下一个交易日怎么样（涨停、炸板、封板率、昨日涨停的溢价），上面是这些「次日」的均值。
 * 「接近」是指标落在今天的值 ± 容差以内，容差由下拉选（今天的值的 10% / 20% / 30%），不是模型；样本数照实写在第一个读数上。
 * 次日的溢价 = 下一个交易日的「昨日涨停今日涨幅」，就是今天打板的票第二天的平均涨幅。
 */
const SIMILAR_METRICS = ['sealRate', 'limitUp', 'broken', 'maxStreak', 'risingShare', 'prevLimitUpChange'] as const
export const cnSimilarDays = (): AnalysisDefinition => {
  const pick = SIMILAR_METRICS.map((metric) => `metric === '${metric}' ? datum.${metric}`).join(' : ')
  const lead = (column: string, as: string) => ({ op: 'lead', field: column, as })
  const byDate = [{ field: 'date', order: 'ascending' }]
  // 每一行带上：这一天选的指标（m）、今天的这个指标（ref，最后一行的）、下一个交易日的几列。
  const base = transform(
    query('cn.sentimentHistory', { ...DATE, days: 400 }),
    [
      { calculate: `${pick} : null`, as: 'm' },
      {
        window: [
          lead('date', 'nextDate'),
          lead('limitUp', 'nextLimitUp'),
          lead('broken', 'nextBroken'),
          lead('sealRate', 'nextSealRate'),
          lead('prevLimitUpChange', 'nextPremium'),
          { op: 'last_value', field: 'm', as: 'ref' },
          { op: 'last_value', field: 'date', as: 'today' },
        ],
        sort: byDate,
        frame: [null, null],
      },
    ],
    { '@path': '/params' },
  )
  const similar = transform(
    base,
    [
      { filter: 'datum.date !== datum.today && isValid(datum.m) && isValid(datum.ref) && isValid(datum.nextDate)' },
      { calculate: 'abs(datum.m - datum.ref)', as: 'gap' },
      { filter: 'datum.gap <= abs(datum.ref) * toNumber(band) / 100' },
    ],
    { '@path': '/params' },
  )
  const today = transform(base, [{ filter: 'datum.date === datum.today' }])
  const summary = transform(similar, [
    {
      aggregate: [
        { op: 'count', as: 'days' },
        { op: 'mean', field: 'nextLimitUp', as: 'limitUp' },
        { op: 'mean', field: 'nextBroken', as: 'broken' },
        { op: 'mean', field: 'nextSealRate', as: 'sealRate' },
        { op: 'mean', field: 'nextPremium', as: 'premium' },
      ],
    },
  ])
  const readout = (id: string, label: string, column: string, format: string, extra: object = {}) => ({
    id,
    component: 'Readout',
    label,
    value: field(summary, column),
    format,
    ...extra,
  })
  return {
    title: t`历史上类似的日子`,
    dataModel: { params: { metric: 'sealRate', band: '20' } },
    components: [
      { id: 'root', component: 'Column', children: ['controls', 'now', 'summary', 'table', 'note'] },
      { id: 'controls', component: 'Row', children: ['metric', 'band'] },
      {
        id: 'metric',
        component: 'Select',
        label: t`按什么找`,
        value: { '@path': '/params/metric' },
        options: [
          { value: 'sealRate', label: t`封板率` },
          { value: 'limitUp', label: t`涨停家数` },
          { value: 'broken', label: t`炸板家数` },
          { value: 'maxStreak', label: t`最高板` },
          { value: 'risingShare', label: t`上涨比例` },
          { value: 'prevLimitUpChange', label: t`昨日涨停今日涨幅` },
        ],
      },
      {
        id: 'band',
        component: 'Select',
        label: t`多接近算类似`,
        value: { '@path': '/params/band' },
        options: [
          { value: '10', label: t`今天的值 ±10%` },
          { value: '20', label: t`今天的值 ±20%` },
          { value: '30', label: t`今天的值 ±30%` },
        ],
      },
      {
        id: 'now',
        component: 'Row',
        children: ['nowDate', 'nowSealRate', 'nowLimitUp', 'nowBroken'],
      },
      { id: 'nowDate', component: 'Headline', parts: [{ value: field(today, 'date'), format: 'text' }] },
      {
        id: 'nowSealRate',
        component: 'Readout',
        label: t`当天封板率`,
        value: field(today, 'sealRate'),
        format: 'percent',
        signed: false,
      },
      {
        id: 'nowLimitUp',
        component: 'Readout',
        label: t`当天涨停`,
        value: field(today, 'limitUp'),
        format: 'number',
        digits: 0,
        signed: false,
      },
      {
        id: 'nowBroken',
        component: 'Readout',
        label: t`当天炸板`,
        value: field(today, 'broken'),
        format: 'number',
        digits: 0,
        signed: false,
      },
      { id: 'summary', component: 'Row', children: ['days', 'avgPremium', 'avgLimitUp', 'avgBroken', 'avgSealRate'] },
      readout('days', t`类似的日子`, 'days', 'number', { digits: 0, signed: false }),
      readout('avgPremium', t`次日打板溢价（均值）`, 'premium', 'percent'),
      readout('avgLimitUp', t`次日涨停（均值）`, 'limitUp', 'number', { digits: 0, signed: false }),
      readout('avgBroken', t`次日炸板（均值）`, 'broken', 'number', { digits: 0, signed: false }),
      readout('avgSealRate', t`次日封板率（均值）`, 'sealRate', 'percent', { signed: false }),
      {
        id: 'table',
        component: 'Table',
        rows: similar,
        sortBy: 'gap',
        descending: false,
        limit: ROWS.history,
        empty: t`存档里没有跟这一天接近的交易日：把容差放宽，或换一个指标`,
        columns: [
          { key: 'date', label: t`日期`, format: 'text', channel: 'tradeDate' },
          { key: 'limitUp', label: t`涨停`, format: 'number', digits: 0, signed: false },
          { key: 'broken', label: t`炸板`, format: 'number', digits: 0, signed: false },
          { key: 'sealRate', label: t`封板率`, format: 'percent', signed: false },
          { key: 'nextPremium', label: t`次日打板溢价`, format: 'percent', item: 'centerBar', pin: true },
          { key: 'nextLimitUp', label: t`次日涨停`, format: 'number', digits: 0, signed: false },
          { key: 'nextBroken', label: t`次日炸板`, format: 'number', digits: 0, signed: false },
          { key: 'nextSealRate', label: t`次日封板率`, format: 'percent', signed: false },
        ],
      },
      note(
        'note',
        t`拿联动的交易日（没选是最近一个已收盘的）的一个指标，到本机按日存的情绪数据里找这个指标落在它 ± 容差以内的交易日，按接近程度排；点日期把同组的工具翻到那一天。次日打板溢价是下一个交易日「昨日涨停今日涨幅」的平均。样本是存档里有的日子：涨停、炸板、封板率近 30 个交易日读涨停池，更早的由全市场日线按涨跌停规则推算，最多回到 260 个交易日；样本少时均值没有统计意义，照实看第一个读数。这是统计，不是预测。`,
      ),
    ],
  }
}

/**
 * 情绪走势（#2167、#2703，复盘吧 Z49 / Z99「情绪数据」）：一个 EmotionCurves 件——按单位分栏的曲线（默认最新高度对压力高度、大面对大肉）、
 * 最多 3 个指数的日 K 对照、30 / 90 / 180 日与全部的区间、逐日明细（大面、大肉、压力高度能点开看是哪几只票），加一句口径。
 * 交易日绑联动组的 /tradeDate：复盘往日时从那天往回数（服务端与件各截一道，不画之后的日子）。
 */
export const cnSentimentHistory = (): AnalysisDefinition => ({
  title: t`情绪走势`,
  dataModel: { params: { window: '30', curves: 'maxStreak,pressureHeight,bigLoss,bigGain', indexes: '' } },
  components: [
    { id: 'root', component: 'Column', children: ['curves', 'note'] },
    {
      id: 'curves',
      component: 'EmotionCurves',
      rows: query('cn.sentimentHistory', { ...DATE, days: { '@path': '/params/window' } }),
      members: query('cn.emotionStocks', { date: { '@path': '/params/day' } }),
      params: { '@path': '/params' },
      tradeDate: { '@path': '/tradeDate' },
    },
    note(
      'note',
      t`口径（复盘吧没有公开公式，阈值待定，测量票 #2705）：大面 =（最高 − 收盘）÷ 昨收 ≥ 该板涨跌幅（主板 10%、创业板与科创板 20%、北交所 30%，ST 按规则表）；大肉 =（收盘 − 最低）÷ 昨收 ≥ 同一阈值；压力高度 = 大面或收跌停的票里昨日连板最高的，没有这样的票是 0；最新高度 = 当天涨停的最高连板（同市场高度）。新股不设涨跌幅的几天、停牌缺值的不计。四项由本机全市场日线存档逐日回算（最近 260 个交易日），只用那天及以前的数；涨停、炸板近 30 个交易日读涨停四池，更早的由日线推算。缺存档的日子断线、表里写「—」与原因，不补不插值。`,
    ),
  ],
})
