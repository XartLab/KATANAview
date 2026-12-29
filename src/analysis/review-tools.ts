// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { CAP_EDGES, PREV_EDGES } from '@katanaview/market/cn-earnings'
import type { AnalysisDefinition } from './definition'
import { emotionLabels } from './emotion-levels'

// 每日复盘的内置工具（#2423）：热点概览（分时加板块异动旗）、赚钱效应、强弱对比、短线情绪、市场环境、前三概念。
// 说明里写「待定」的数另开了票：板块异动的阈值 #2426，赚钱效应与短线情绪的分档、强弱分的映射 #2427；「市场真实热度」的口径 #2423。界面文案不写票号。
// 数来自本机服务的标准数据集（市场包 wire/cn/ 的 board-changes、earnings、short-term、regime，都读每日存档，往日能复盘）。
// 口径出处：通达信金融终端在线说明书 6-15「盘面分析」、7-2「板块攻击图」、7-3「情绪」（2026-11-27 读）；说明书没写清的地方用 TSP（MIT）补，
// 补了什么、改了什么在市场包 cn-earnings.ts、cn-mood.ts、cn-regime.ts 的文件头逐条写明；界面上的说明句只写口径，不写来历。
// 交易日绑联动组的 /tradeDate（没选是最近一个有数据的交易日）：逐日序列的窗口截到那一天；点一面旗联动板块。
// query 取的表里，单位是 % 的列已经换成小数（functions.ts），所以百分比一律按小数写。

const DATE = { date: { '@path': '/tradeDate' } }
/** 逐日序列的窗口长度：赚钱效应 30 日（#2423 的验收）；其余逐日序列同样取 30 个交易日。 */
const WINDOW = { days: 30, ...DATE }
const query = (dataset: string, params?: Record<string, unknown>) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})
const transform = (input: unknown, steps: unknown[], params?: unknown) => ({
  '@call': 'transform',
  args: { input, steps, ...(params ? { params } : {}) },
})
const field = (table: unknown, column: string, row?: number) => ({
  '@call': 'field',
  args: { table, column, ...(row === undefined ? {} : { row }) },
})
/** 译文拼进表达式的字符串字面量：双引号加转义（同 ashare-tools.ts）。 */
const literal = (text: string) => JSON.stringify(text)
const note = (id: string, text: string) => ({ id, component: 'Text', variant: 'note', text })

/** 一格读数：窗口里最后一天（也就是选的那天）的某一列。 */
const lastOf = (id: string, label: string, table: unknown, column: string, extra: Record<string, unknown> = {}) => ({
  id,
  component: 'Readout',
  label,
  value: field(table, column, -1),
  ...extra,
})

/** 档的名字：n 个界分出 n + 1 档，写成「< 界」「界 ~ 界」「≥ 界」。 */
const bandNames = (edges: readonly number[], unit: string): string[] => [
  `< ${edges[0]}${unit}`,
  ...edges.slice(1).map((edge, i) => `${edges[i]} ~ ${edge}${unit}`),
  `≥ ${edges.at(-1)}${unit}`,
]

// 一、热点概览（通达信 7-2 板块攻击图）：上证分时一条线、下面是每分钟成交额，异动的板块在它发生的那一分钟立旗，
// 旗上写板块、板块平均涨跌幅，第二行是龙头股；同一分钟多个板块叠成一面（悬停展开），点一面旗把联动组的板块换成它。
// 下面的表是同一份异动，旗叠起来或没挤下时仍能看全。板块名是新浪那一套（异动按新浪板块成分聚合），同组的「板块成分」认它。
export const cnHotOverview = (): AnalysisDefinition => {
  const flags = transform(query('cn.boardChanges', DATE), [
    {
      calculate: `datum.board + ' ' + format(datum.changePercent, '+.1%')`,
      as: 'flag',
    },
    {
      calculate: `datum.changePercent > 0 ? 'up' : datum.changePercent < 0 ? 'down' : 'mixed'`,
      as: 'flagTone',
    },
    {
      calculate: `isValid(datum.leaderName) ? ${literal(t`龙头`)} + ' ' + datum.leaderName : null`,
      as: 'leaderText',
    },
  ])
  return {
    title: t`热点概览`,
    components: [
      { id: 'root', component: 'Column', gap: 'tight', children: ['price', 'volume', 'list', 'note'] },
      {
        id: 'price',
        component: 'Series',
        label: t`上证分时与板块异动`,
        rows: transform(query('cn.intraday', DATE), [{ filter: "datum.symbol === '000001.XSHG'" }]),
        xField: 'clock',
        series: [{ field: 'changePercent', label: t`上证指数涨跌幅` }],
        format: 'percent',
        events: flags,
        eventFields: {
          xField: 'clock',
          labelField: 'flag',
          detailField: 'leaderText',
          toneField: 'flagTone',
          link: 'board',
          linkAs: 'sector',
        },
      },
      {
        id: 'volume',
        component: 'Series',
        label: t`每分钟成交额（沪深两市）`,
        rows: transform(query('cn.intraday', DATE), [
          { filter: "datum.symbol === '000001.XSHG' || datum.symbol === '399106.XSHE'" },
          {
            aggregate: [
              { op: 'sum', field: 'cumAmount', as: 'total' },
              { op: 'valid', field: 'cumAmount', as: 'markets' },
            ],
            groupby: ['time', 'clock'],
          },
          // 两市都有累计额才算数：缺一市的和只是一市的，全缺时和是 0，都不能当累计额。
          { calculate: 'datum.markets === 2 ? datum.total : null', as: 'cum' },
          { window: [{ op: 'lag', field: 'cum', as: 'prev' }], sort: [{ field: 'time', order: 'ascending' }] },
          { calculate: 'isValid(datum.cum) && isValid(datum.prev) ? datum.cum - datum.prev : null', as: 'amount' },
        ]),
        xField: 'clock',
        series: [{ field: 'amount', label: t`成交额`, kind: 'bar' }],
        format: 'compact',
      },
      {
        id: 'list',
        component: 'Table',
        link: 'board',
        linkAs: 'sector',
        rows: query('cn.boardChanges', DATE),
        showMissing: true,
        sortBy: 'time',
        descending: true,
        empty: t`这一天没有板块异动（还没存下，或盘中还没出现）`,
        columns: [
          { key: 'clock', label: t`时刻`, format: 'text' },
          { key: 'board', label: t`板块`, format: 'text' },
          { key: 'changePercent', label: t`板块涨跌幅`, format: 'percent' },
          { key: 'stocks', label: t`异动只数`, format: 'number', digits: 0, signed: false },
          { key: 'leaderName', label: t`龙头股`, format: 'text' },
        ],
      },
      note(
        'note',
        t`板块异动：同一分钟里板块成分股出现的盘口异动不少于 3 只就记一次，板块涨跌幅取这些异动当时涨跌幅的平均，龙头股是其中涨跌幅绝对值最大的一只；参与的是这一天任一分钟进过涨幅前 10 或跌幅前 10 的概念板块（每分钟记一次榜、取并集，早盘进过榜、后来回落的也在）。旗上的虚线连到那一分钟的上证分时。阈值是待定的。`,
      ),
    ],
  }
}

// 二、赚钱效应（通达信 6-15）：三块——涨停对比、昨日涨停股的平均涨幅与分段、市值分档涨幅；加近 30 个交易日「昨日涨停股平均涨幅」的曲线。
// 它不是一个 0–100 的总分（说明书的口径）。
export const cnEarningEffect = (): AnalysisDefinition => {
  const earnings = query('cn.earnings', WINDOW)
  const prevBands = bandNames(PREV_EDGES, '%')
  const capBands = bandNames(CAP_EDGES, t`亿`)
  return {
    title: t`赚钱效应`,
    components: [
      {
        id: 'root',
        component: 'Column',
        gap: 'tight',
        children: ['limitsTitle', 'limits', 'prevTitle', 'prev', 'bands', 'capTitle', 'caps', 'curve', 'note'],
      },
      { id: 'limitsTitle', component: 'Text', variant: 'body', text: t`涨停对比` },
      { id: 'limits', component: 'Grid', min: 120, children: ['lu', 'luGrowth', 'ld', 'broken', 'seal'] },
      lastOf('lu', t`涨停`, earnings, 'limitUp', { format: 'number', digits: 0, signed: false }),
      lastOf('luGrowth', t`涨停数增幅`, earnings, 'limitUpGrowth', { format: 'percent', digits: 0 }),
      lastOf('ld', t`跌停`, earnings, 'limitDown', { format: 'number', digits: 0, signed: false }),
      lastOf('broken', t`炸板`, earnings, 'broken', { format: 'number', digits: 0, signed: false }),
      lastOf('seal', t`封板成功率`, earnings, 'sealRate', { format: 'percent', digits: 1, signed: false }),
      { id: 'prevTitle', component: 'Text', variant: 'body', text: t`昨日涨停股今天的表现` },
      { id: 'prev', component: 'Grid', min: 120, children: ['prevN', 'prevAvg'] },
      lastOf('prevN', t`昨日涨停只数`, earnings, 'prevLimitUpCount', { format: 'number', digits: 0, signed: false }),
      lastOf('prevAvg', t`昨日涨停股平均涨幅`, earnings, 'prevLimitUpChange', {
        format: 'percent',
        digits: 2,
        size: 'lg',
      }),
      {
        id: 'bands',
        component: 'Grid',
        min: 120,
        children: prevBands.map((_, i) => `prevBand${i + 1}`),
      },
      ...prevBands.map((name, i) =>
        lastOf(`prevBand${i + 1}`, t`今日涨跌幅 ${name}（只）`, earnings, `prevBand${i + 1}`, {
          format: 'number',
          digits: 0,
          signed: false,
        }),
      ),
      { id: 'capTitle', component: 'Text', variant: 'body', text: t`市值分档涨幅（总市值）` },
      { id: 'caps', component: 'Grid', min: 120, children: capBands.map((_, i) => `cap${i + 1}`) },
      ...capBands.map((name, i) =>
        lastOf(`cap${i + 1}`, t`总市值 ${name}`, earnings, `capBand${i + 1}`, { format: 'percent', digits: 2 }),
      ),
      {
        id: 'curve',
        component: 'Series',
        label: t`近 30 个交易日：昨日涨停股平均涨幅`,
        rows: earnings,
        xField: 'date',
        series: [{ field: 'prevLimitUpChange', label: t`昨日涨停股平均涨幅`, kind: 'area' }],
        format: 'percent',
      },
      note(
        'note',
        t`口径：赚钱效应分三块看，涨停对比、昨日涨停股平均涨幅与分段、市值分档涨幅，不合成一个总分。涨停与昨日涨停没能剔除还没开板的新股（没有上市日期的来源）；分段与市值分档的界是自拟的。缺存档的日子写「—」，曲线在那一天断开，不插值。`,
      ),
    ],
  }
}

// 三、强弱对比（通达信 6-15「强弱分析」）：技术面（上涨家数占比）与资金面（指数涨跌幅）各 1–10 分、各占一半、大于 5 走强；
// 加强势、弱势家数（TSP D04，涨跌幅不低于 +3%、不高于 −3% 的只数）。
export const cnStrength = (): AnalysisDefinition => {
  const earnings = query('cn.earnings', WINDOW)
  const regime = query('cn.regime', WINDOW)
  return {
    title: t`强弱对比`,
    components: [
      { id: 'root', component: 'Column', gap: 'tight', children: ['scores', 'curve', 'note'] },
      { id: 'scores', component: 'Grid', min: 120, children: ['tech', 'money', 'strength', 'up', 'down'] },
      lastOf('tech', t`技术面（上涨家数占比）`, earnings, 'techScore', { format: 'number', digits: 1, signed: false }),
      lastOf('money', t`资金面（指数涨跌幅）`, earnings, 'moneyScore', { format: 'number', digits: 1, signed: false }),
      lastOf('strength', t`强弱分（大于 5 走强）`, earnings, 'strengthScore', {
        format: 'number',
        digits: 1,
        signed: false,
        size: 'lg',
      }),
      lastOf('up', t`强势家数（涨幅 ≥ 3%）`, regime, 'strongUp', { format: 'number', digits: 0, signed: false }),
      lastOf('down', t`弱势家数（跌幅 ≥ 3%）`, regime, 'strongDown', { format: 'number', digits: 0, signed: false }),
      {
        id: 'curve',
        component: 'Series',
        label: t`近 30 个交易日：技术面与资金面（1 到 10 分）`,
        rows: earnings,
        xField: 'date',
        series: [
          { field: 'techScore', label: t`技术面` },
          { field: 'moneyScore', label: t`资金面` },
        ],
        format: 'number',
      },
      note(
        'note',
        t`口径：技术面 = 1 + 9 × 全市场上涨家数占比；资金面 = 1 + 9 × (上证指数涨跌幅 + 3%) ÷ 6%，超出 ±3% 取端点；两个分的平均是强弱分。说明书写的是「对应指数」的上涨家数，这里用全市场；映射先用线性（待定）。强弱势家数取全市场涨跌幅 ±3% 的线。`,
      ),
    ],
  }
}

// 四、短线情绪（通达信 7-3）：昨天大涨的票今天的平均涨跌幅与档，大肉、大面、压力高度。
export const cnShortTerm = (): AnalysisDefinition => {
  const mood = query('cn.shortTerm', WINDOW)
  return {
    title: t`短线情绪`,
    components: [
      { id: 'root', component: 'Column', gap: 'tight', children: ['readouts', 'curve', 'table', 'note'] },
      { id: 'readouts', component: 'Grid', min: 120, children: ['avg', 'n', 'meat', 'face', 'height'] },
      lastOf('avg', t`昨日大涨股今日平均`, mood, 'bigRiseAvg', { format: 'percent', digits: 2, size: 'lg' }),
      lastOf('n', t`昨日大涨只数`, mood, 'bigRiseCount', { format: 'number', digits: 0, signed: false }),
      lastOf('meat', t`大肉`, mood, 'bigMeat', { format: 'number', digits: 0, signed: false }),
      lastOf('face', t`大面`, mood, 'bigFace', { format: 'number', digits: 0, signed: false }),
      lastOf('height', t`压力高度（板）`, mood, 'pressureHeight', { format: 'number', digits: 0, signed: false }),
      {
        id: 'curve',
        component: 'Series',
        label: t`近 30 个交易日：昨日大涨股今日平均涨跌幅`,
        rows: mood,
        xField: 'date',
        series: [{ field: 'bigRiseAvg', label: t`昨日大涨股今日平均`, kind: 'area' }],
        format: 'percent',
        regimes: {
          field: 'mood',
          label: t`短线情绪`,
          states: [
            { value: 'active', label: t`活跃`, color: 1 },
            { value: 'swing', label: t`震荡`, color: 3 },
            { value: 'low', label: t`低迷`, color: 4 },
            { value: 'crash', label: t`冰点`, color: 5 },
          ],
        },
      },
      {
        id: 'table',
        component: 'Table',
        rows: mood,
        sortBy: 'date',
        descending: true,
        limit: 10,
        empty: t`还没有可算的交易日`,
        columns: [
          { key: 'date', label: t`日期`, format: 'text' },
          { key: 'bigRiseAvg', label: t`昨日大涨股今日平均`, format: 'percent' },
          {
            key: 'mood',
            label: t`短线情绪`,
            item: 'badge',
            map: { active: t`活跃`, swing: t`震荡`, low: t`低迷`, crash: t`冰点` },
            tones: { active: 'up', swing: 'neutral', low: 'warn', crash: 'down' },
          },
          { key: 'pressureHeight', label: t`压力高度`, format: 'number', digits: 0, signed: false },
          { key: 'missing', label: t`缺什么`, format: 'text' },
        ],
      },
      note(
        'note',
        t`口径：昨天涨幅不低于 7% 的票，今天的平均涨跌幅；大于 1% 活跃，不低于 −2% 震荡，不低于 −4% 低迷，再低冰点。大肉、大面是最近 21 个交易日里今天涨、跌得最狠的只数；压力高度是最近一次断板的高度。「大涨 7%」「21 日」是自拟的。今天的日线要等盘后数据包，当天未到时写「—」。`,
      ),
    ],
  }
}

/** 情绪总分与六个维度分的下拉：值 → 列。 */
const SCORES = [
  { value: 'emotionScore', label: () => t`综合分` },
  { value: 'indexScore', label: () => t`指数分` },
  { value: 'profitScore', label: () => t`赚钱分` },
  { value: 'moneyScore', label: () => t`资金分` },
  { value: 'speculationScore', label: () => t`投机分` },
  { value: 'resilienceScore', label: () => t`韧性分` },
  { value: 'mainlineScore', label: () => t`主线分` },
] as const

// 五、市场环境（TSP E01/E02/E04/E06/E08）：综合分与六个维度分可切换的折线，加情绪档位的状态带；涨停数柱；六阶段与梯队五项指标和历史分位。
// 情绪分只有存下过的日子有（存档开始以前是空，不补）。
export const cnReviewRegime = (): AnalysisDefinition => {
  const levels = emotionLabels()
  const regime = query('cn.regime', WINDOW)
  return {
    title: t`市场环境`,
    dataModel: { params: { metric: 'emotionScore' } },
    components: [
      {
        id: 'root',
        component: 'Column',
        gap: 'tight',
        children: ['now', 'metric', 'curve', 'limits', 'table', 'note'],
      },
      { id: 'now', component: 'Grid', min: 120, children: ['score', 'height', 'ge2', 'promo'] },
      lastOf('score', t`情绪综合分`, regime, 'emotionScore', {
        format: 'number',
        digits: 0,
        signed: false,
        size: 'lg',
      }),
      lastOf('height', t`最高板`, regime, 'height', { format: 'number', digits: 0, signed: false }),
      lastOf('ge2', t`二板及以上`, regime, 'ge2', { format: 'number', digits: 0, signed: false }),
      lastOf('promo', t`晋级率`, regime, 'promoRate', { format: 'percent', digits: 1, signed: false }),
      {
        id: 'metric',
        component: 'Select',
        label: t`曲线`,
        value: { '@path': '/params/metric' },
        options: SCORES.map((score) => ({ value: score.value, label: score.label() })),
      },
      {
        id: 'curve',
        component: 'Series',
        label: t`近 30 个交易日：情绪分（0 到 100）`,
        rows: transform(
          regime,
          [
            {
              calculate: `${SCORES.slice(1)
                .map((score) => `metric === '${score.value}' ? datum.${score.value} : `)
                .join('')}datum.${SCORES[0].value}`,
              as: 'value',
            },
          ],
          { '@path': '/params' },
        ),
        xField: 'date',
        series: [{ field: 'value', label: t`情绪分` }],
        format: 'number',
        regimes: {
          field: 'emotionLabel',
          label: t`情绪档位`,
          states: [
            { value: 'strong', label: levels.strong, color: 1 },
            { value: 'warm', label: levels.warm, color: 2 },
            { value: 'neutral', label: levels.neutral, color: 3 },
            { value: 'cold', label: levels.cold, color: 4 },
            { value: 'frozen', label: levels.frozen, color: 5 },
          ],
        },
      },
      {
        id: 'limits',
        component: 'Series',
        label: t`涨停数`,
        rows: regime,
        xField: 'date',
        series: [{ field: 'limitUp', label: t`涨停`, kind: 'bar' }],
        format: 'number',
      },
      {
        id: 'table',
        component: 'Table',
        rows: regime,
        sortBy: 'date',
        descending: true,
        limit: 30,
        empty: t`还没有存下来的交易日`,
        columns: [
          { key: 'date', label: t`日期`, format: 'text' },
          {
            key: 'phase',
            label: t`周期阶段`,
            item: 'badge',
            map: { ice: t`冰点`, ignite: t`启动`, rally: t`主升`, climax: t`高潮`, ebb: t`退潮`, repair: t`修复` },
            tones: { ice: 'down', ignite: 'neutral', rally: 'up', climax: 'warn', ebb: 'warn', repair: 'neutral' },
          },
          { key: 'height', label: t`最高板`, format: 'number', digits: 0, signed: false },
          { key: 'heightPercentile', label: t`分位`, format: 'percent', digits: 0, signed: false },
          { key: 'firstBoard', label: t`首板数`, format: 'number', digits: 0, signed: false },
          { key: 'firstBoardPercentile', label: t`分位`, format: 'percent', digits: 0, signed: false },
          { key: 'ge2', label: t`二板及以上`, format: 'number', digits: 0, signed: false },
          { key: 'ge2Percentile', label: t`分位`, format: 'percent', digits: 0, signed: false },
          { key: 'promoRate', label: t`晋级率`, format: 'percent', digits: 1, signed: false },
          { key: 'promoPercentile', label: t`分位`, format: 'percent', digits: 0, signed: false },
          { key: 'completeness', label: t`梯队完整度`, format: 'percent', digits: 0, signed: false },
          { key: 'completenessPercentile', label: t`分位`, format: 'percent', digits: 0, signed: false },
          { key: 'missing', label: t`缺什么`, format: 'text' },
        ],
      },
      note(
        'note',
        t`情绪分是服务每天收盘后存下的（六个维度的平均与档位，口径同「市场宽度」），存档开始以前的日子没有，曲线在那里断开。六个周期阶段（冰点、启动、主升、高潮、退潮、修复）与梯队五项指标的历史分位只在本机有涨停四池存档的日子里算：分位是在这些日子里的名次，序列开头几天样本少，阶段不可靠。`,
      ),
    ],
  }
}

// 六、前三概念：联动组选的那个交易日（/tradeDate，没选是最近一个有数据的）涨幅最高的三个概念板块（东方财富的板块名；往日读每日存档里那天的排名）。不联动板块：联动组的板块是新浪那一套的名字（热点概览的旗、新浪板块、板块成分用它），
// 与东方财富的对不上，写进去「板块成分」会取不到。
export const cnTopConcepts = (): AnalysisDefinition => ({
  title: t`前三概念`,
  components: [
    {
      id: 'root',
      component: 'Table',
      rows: query('cn.boards', { type: 'concept', ...DATE }),
      sortBy: 'changePercent',
      descending: true,
      limit: 3,
      columns: [
        { key: 'name', label: t`概念`, format: 'text' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
        { key: 'leader', label: t`领涨股`, format: 'text' },
        { key: 'leaderChangePercent', label: t`领涨涨幅`, format: 'percent' },
      ],
    },
  ],
})

// 七、市场真实热度：未实装。通达信 7-2/7-3 与我们读到的口径里没有它的算法，不拿别的数顶、不放样本（产品底线：不画假数据）。
export const cnRealHeat = (): AnalysisDefinition => ({
  title: t`市场真实热度`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['what', 'why'] },
    { id: 'what', component: 'Text', variant: 'body', text: t`未实装` },
    {
      id: 'why',
      component: 'Text',
      variant: 'note',
      text: t`「市场真实热度」的口径（用什么衡量热度、跟人气榜与题材热点有什么不同）还没有出处，也没有可读的来源，所以先不做。人气榜与题材热点已经有。`,
    },
  ],
})
