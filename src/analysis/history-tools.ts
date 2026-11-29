// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// A 股盘面补齐的内置工具（#2167，跟踪票 #2164）：区间涨跌、RPS 强度、百日新高、新浪板块与板块成分、情绪走势。
// 数来自本机服务的标准数据集（市场包 wire/cn/history.ts）。前三个由本机存的「全市场日线」算（通达信盘后包，每个交易日一份，服务在后台回补最近 260 个交易日），
// 存档不够天数时各列是空、工具写原因，不拿别的日子顶、不插值。表达照 TradingView 的 Screener 表（名称、数值列、涨跌上色）；取不到的一格写「—」。
// query 取的表里，单位是 % 的列已经换成小数（functions.ts），所以百分比列一律按小数写；RPS 没有单位，仍是 0 到 100。

/** 看板里各表显示几行：待定（测量票 #1969），同 ashare-tools.ts 的 BOARD_ROWS 按一屏放得下的行数估；定了以后跟着改。 */
const ROWS = { rank: 100, rps: 100, newHigh: 100, signalLog: 100, signalDays: 180, members: 120, history: 200 } as const

const DATE = { date: { path: '/tradeDate' } }
const query = (dataset: string, params?: Record<string, unknown>) => ({
  call: 'query',
  args: { dataset, ...(params ? { params } : {}) },
})
const transform = (input: unknown, steps: unknown[], params?: unknown) => ({
  call: 'transform',
  args: { input, steps, ...(params ? { params } : {}) },
})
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
      value: { path: '/params/days' },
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
      value: { path: '/params/side' },
      options: [
        { value: 'up', label: t`涨幅榜` },
        { value: 'down', label: t`跌幅榜` },
      ],
    },
    {
      id: 'table',
      component: 'Table',
      rows: transform(
        query('cn.periodRank', { ...DATE, days: { path: '/params/days' } }),
        [{ calculate: "side === 'down' ? -datum.changePercent : datum.changePercent", as: 'rankValue' }],
        { path: '/params' },
      ),
      link: 'symbol',
      sortBy: 'rankValue',
      descending: true,
      limit: ROWS.rank,
      empty: t`这个区间里没有票`,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        boardBadge(),
        { key: 'last', label: t`最新`, format: 'price', signed: false },
        { key: 'changePercent', label: t`区间涨跌`, format: 'percent', item: 'centerBar' },
        { key: 'amount', label: t`区间成交额`, format: 'compact', signed: false },
        { key: 'endDate', label: t`截至`, format: 'text' },
      ],
    },
    note(
      'note',
      t`区间涨跌 = 最近 N 个交易日每天（收盘 ÷ 昨收）的连乘，昨收是交易所口径，除权除息那天不会被算成大跌，不含现金分红。窗口里有一天没存到日线的票不进榜（不跳过那天、不插值）。日线存在本机，服务在后台从通达信官网的盘后包回补最近 260 个交易日，回补完之前天数不够的区间没有数。数据来自通达信官网的公开文件，不是官方 API。`,
    ),
  ],
})

/** 三套阈值（复盘吧 /t/rps 的选项，2026-11-20 读）：50 / 120 / 250 日各一条线，按顺序对应（待核对）。 */
const THRESHOLDS: Record<string, [number, number, number]> = {
  refined: [90, 93, 95],
  modern: [90, 90, 90],
  classic: [87, 87, 87],
}
const line = (window: 50 | 120 | 250, prefix: '' | 'prev') => {
  const field = prefix === '' ? `rps${window}` : `prevRps${window}`
  const at = window === 50 ? 0 : window === 120 ? 1 : 2
  const limit = `(preset === 'refined' ? ${THRESHOLDS.refined[at]} : preset === 'modern' ? ${THRESHOLDS.modern[at]} : ${THRESHOLDS.classic[at]})`
  return `(isValid(datum.${field}) && datum.${field} >= ${limit} ? 1 : 0)`
}
const lines = (prefix: '' | 'prev') =>
  [50, 120, 250].map((window) => line(window as 50 | 120 | 250, prefix)).join(' + ')

/** RPS 强度排行：三线红、双线红、一线红；今日新入池、出池；价格位置、排除 ST 与北交所。 */
export const cnRps = (): AnalysisDefinition => ({
  title: t`RPS 强度`,
  dataModel: { params: { preset: 'refined', need: '3', show: 'pool', position: '0', scope: 'filtered' } },
  components: [
    { id: 'root', component: 'Column', children: ['controls', 'table', 'note'] },
    { id: 'controls', component: 'Row', children: ['preset', 'need', 'show', 'position', 'scope'] },
    {
      id: 'preset',
      component: 'Select',
      label: t`阈值`,
      value: { path: '/params/preset' },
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
      value: { path: '/params/need' },
      options: [
        { value: '3', label: t`三线红` },
        { value: '2', label: t`双线红` },
        { value: '1', label: t`一线红` },
      ],
    },
    {
      id: 'show',
      component: 'Select',
      label: t`显示`,
      value: { path: '/params/show' },
      options: [
        { value: 'pool', label: t`在池` },
        { value: 'new', label: t`今日新入池` },
        { value: 'out', label: t`今日出池` },
      ],
    },
    {
      id: 'position',
      component: 'Select',
      label: t`价格位置`,
      value: { path: '/params/position' },
      options: [
        { value: '0', label: t`不筛` },
        { value: '85', label: t`≥ 85%` },
      ],
    },
    {
      id: 'scope',
      component: 'Select',
      label: t`范围`,
      value: { path: '/params/scope' },
      options: [
        { value: 'filtered', label: t`排除 ST 与北交所` },
        { value: 'all', label: t`全部` },
      ],
    },
    {
      id: 'table',
      component: 'Table',
      rows: transform(
        query('cn.rps', DATE),
        [
          { calculate: lines(''), as: 'redNow' },
          { calculate: lines('prev'), as: 'redPrev' },
          {
            calculate: 'isValid(datum.prevRps50) && isValid(datum.prevRps120) && isValid(datum.prevRps250) ? 1 : 0',
            as: 'prevKnown',
          },
          { calculate: 'datum.redNow >= toNumber(need) ? 1 : 0', as: 'inPool' },
          { calculate: 'datum.prevKnown === 1 && datum.redPrev >= toNumber(need) ? 1 : 0', as: 'wasIn' },
          {
            filter:
              "(show === 'pool' ? datum.inPool === 1 : show === 'new' ? datum.inPool === 1 && datum.prevKnown === 1 && datum.wasIn === 0 : datum.wasIn === 1 && datum.inPool === 0)",
          },
          { filter: "(scope === 'all' || (!datum.st && datum.board !== 'bse'))" },
          {
            filter:
              '(toNumber(position) === 0 || (isValid(datum.pricePosition) && datum.pricePosition >= toNumber(position) / 100))',
          },
          {
            calculate:
              '(isValid(datum.rps50) ? datum.rps50 : 0) + (isValid(datum.rps120) ? datum.rps120 : 0) + (isValid(datum.rps250) ? datum.rps250 : 0)',
            as: 'score',
          },
        ],
        { path: '/params' },
      ),
      link: 'symbol',
      sortBy: 'score',
      descending: true,
      limit: ROWS.rps,
      empty: t`没有满足条件的票（日线存档不够 50、120、250 个交易日时，对应的 RPS 是空的，不会入池）`,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        boardBadge(),
        { key: 'rps50', label: t`RPS 50`, format: 'number', digits: 1, signed: false },
        { key: 'rps120', label: t`RPS 120`, format: 'number', digits: 1, signed: false },
        { key: 'rps250', label: t`RPS 250`, format: 'number', digits: 1, signed: false },
        { key: 'redNow', label: t`红线数`, format: 'number', digits: 0, signed: false },
        { key: 'pricePosition', label: t`价格位置`, format: 'percent', signed: false },
        { key: 'last', label: t`最新`, format: 'price', signed: false },
      ],
    },
    note(
      'note',
      t`RPS = 这只票 N 日涨幅在全市场里的百分位（比它涨得少的票占的比例，0 到 100），N 取 50、120、250 个交易日；三套阈值按 50 / 120 / 250 顺序对应（待核对）。「红线」是达到阈值的线数。新入池 / 出池是和前一个交易日比（复盘吧写的池回溯 30 个交易日的口径待定，这里没做）。价格位置 = 收盘 ÷ 近 150 个交易日最高价，复权口径同区间涨跌。上市满 365 日的筛选没有上市日期的来源，这一版没做；ST 按今天的简称认。日线存档不够天数时对应的 RPS 是空的，写「—」。`,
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
        { key: 'name', label: t`名称`, format: 'text' },
        boardBadge(),
        { key: 'last', label: t`最新`, format: 'price', signed: false },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'amount', label: t`成交额`, format: 'compact', signed: false },
      ],
    },
    note(
      'note',
      t`口径是我们自定的（复盘吧没写用收盘还是最高价，待核对）：当天收盘价不低于前 99 个交易日的最高收盘价，价格按交易所昨收连乘调到同一口径，拆股、除权不会让旧高虚高。100 个交易日里缺了日线的票不判，日线存档不够 100 天时整张表写原因。数据来自通达信官网的公开文件，不是官方 API。`,
    ),
  ],
})

/** 信号的名字（键同 market wire/cn/history.ts 的 CN_SIGNALS）。 */
const signalNames = () => ({
  firstBoard: t`首板`,
  streak: t`连板`,
  broken: t`炸板`,
  limitDown: t`跌停`,
  newHigh: t`百日新高`,
})
const signalBadge = () => ({ key: 'signal', label: t`信号`, item: 'badge', map: signalNames() })
/** 译文拼进表达式的字符串字面量：双引号加转义，同 ashare-tools.ts 的 literal。 */
const literal = (text: string) => JSON.stringify(text)

/**
 * 信号对账（#2461）：全市场每类信号今天触发几只、历史上触发以后实际怎么走。功能照 Borearis 短线信号页的「各类别成绩」
 * （https://borearis.com/market/short/ ，2026-11-29 读）；表达是我们的表，同百日新高。
 */
export const cnSignalAudit = (): AnalysisDefinition => ({
  title: t`信号对账`,
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      rows: transform(query('cn.signalAudit', DATE), [
        { calculate: `datum.enough ? '' : ${literal(t`样本不足`)}`, as: 'sampleNote' },
      ]),
      empty: t`这一天没有信号对账`,
      columns: [
        signalBadge(),
        { key: 'count', label: t`今日触发`, format: 'number', digits: 0, signed: false },
        { key: 'samples', label: t`样本数`, format: 'number', digits: 0, signed: false },
        { key: 'sampleNote', label: t`样本`, format: 'text' },
        { key: 'winRate', label: t`赚钱比例`, format: 'percent', signed: false },
        { key: 'avgReturn1', label: t`持有 1 日`, format: 'percent', item: 'centerBar' },
        { key: 'avgReturn5', label: t`持有 5 日`, format: 'percent', item: 'centerBar' },
        { key: 'payoff', label: t`平均盈亏比`, format: 'number', digits: 2, signed: false },
        { key: 'unfilled', label: t`买不进`, format: 'number', digits: 0, signed: false },
      ],
    },
    note(
      'note',
      t`口径是我们自定的：首板 = 收盘封涨停、前一个交易日没封；连板 = 连续两天及以上收盘封涨停；炸板 = 最高触及涨停价、收盘没封住；跌停 = 收盘在跌停价；百日新高同「百日新高」工具。买入价是信号次一交易日的开盘价，那天一字涨停的记「买不进」、不进样本。A 股 T+1：赚钱比例与「持有 1 日」按买入后第一个能卖的交易日收盘算，「持有 5 日」是买入后第 5 个交易日收盘；价格按交易所昨收连乘，除权不失真。窗口里缺一天日线的那一则不进样本。收益没有扣佣金与印花税。样本来自本机存的最近 260 个交易日的全市场日线，不到 30 则的标「样本不足」。风险警示按今天的简称认，新股不设涨跌幅的头几天认不出。过去的表现不代表以后。`,
    ),
  ],
})

/**
 * 昨日信号今日结果（#2461）：前一个交易日触发的信号一则一行，今天开盘买入、收盘的浮盈；可按信号筛（药丸）。点一行联动品种。
 * 全市场与自选是两份工具：读 /watchlist 的工具在自选列表是空的时候整格显示「还没有品种」，全市场那份不能跟着空。
 */
const signalLog = (watchlist: boolean): AnalysisDefinition => ({
  title: watchlist ? t`自选信号结果` : t`昨日信号今日结果`,
  // 信号的筛选用组件库的药丸（FilterPills，KatanaUI 的 ChipGroup）：单选，再点一下回到全部；选中的是清单，空的是全部。
  dataModel: { signals: [] },
  components: [
    { id: 'root', component: 'Column', children: ['signal', 'table', 'note'] },
    {
      id: 'signal',
      component: 'FilterPills',
      label: t`信号`,
      value: { path: '/signals' },
      options: Object.entries(signalNames()).map(([value, label]) => ({ value, label })),
    },
    {
      id: 'table',
      component: 'Table',
      rows: transform(
        query('cn.signalLog', DATE),
        [
          {
            filter: watchlist
              ? '(length(signals) === 0 || indexof(signals, datum.signal) >= 0) && indexof(watchlist, datum.symbol) >= 0'
              : 'length(signals) === 0 || indexof(signals, datum.signal) >= 0',
          },
        ],
        { signals: { path: '/signals' }, ...(watchlist ? { watchlist: { path: '/watchlist' } } : {}) },
      ),
      link: 'symbol',
      limit: ROWS.signalLog,
      empty: watchlist ? t`自选里的票昨天没有信号` : t`昨天没有信号`,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        boardBadge(),
        signalBadge(),
        {
          key: 'status',
          label: t`状态`,
          item: 'badge',
          map: { filled: t`买入`, unfilled: t`一字买不进`, noQuote: t`今天没有行情` },
        },
        { key: 'entry', label: t`买入价`, format: 'price', signed: false },
        { key: 'last', label: t`最新`, format: 'price', signed: false },
        { key: 'changePercent', label: t`当日浮盈`, format: 'percent', item: 'centerBar' },
        { key: 'signalDate', label: t`信号日`, format: 'text' },
      ],
    },
    note(
      'note',
      t`信号是前一个交易日收盘后认出来的，口径同「信号对账」。买入价是今天的开盘价；A 股 T+1，今天卖不了，所以这一列是浮盈。一字涨停买不进的没有买入价。一只票同一天中了两类信号是两行。`,
    ),
  ],
})
export const cnSignalLog = (): AnalysisDefinition => signalLog(false)
/** 自选信号结果（#2461）：同「昨日信号今日结果」，只留面板选的自选列表里的票。 */
export const cnSignalLogWatchlist = (): AnalysisDefinition => signalLog(true)

/** 「信号明细」的曲线：逐日那一批的哪一个数。比例与收益在表里是小数，图上乘 100 画成百分数。 */
const SIGNAL_METRICS: readonly { value: string; label: () => string; expr: string }[] = [
  { value: 'winRate', label: () => t`赚钱比例（%）`, expr: 'datum.winRate * 100' },
  { value: 'avgReturn1', label: () => t`持有 1 日平均收益（%）`, expr: 'datum.avgReturn1 * 100' },
  { value: 'avgReturn5', label: () => t`持有 5 日平均收益（%）`, expr: 'datum.avgReturn5 * 100' },
  { value: 'count', label: () => t`触发只数`, expr: 'datum.count' },
]

/**
 * 信号明细（#2461）：选一类信号，顺着查下去——逐日那一批的表现（图与表）、按分板拆开、某一天触发的每一则与之后的结果。
 * 逐日表点一行把联动组的交易日写成那天，下面的「当天触发」跟着换，同组的别的 A 股工具也跟。区间的几档同「情绪走势」。
 */
export const cnSignalDetail = (): AnalysisDefinition => {
  const history = query('cn.signalHistory', { signal: { path: '/params/signal' }, days: { path: '/params/window' } })
  const picked = { signal: { path: '/params/signal' }, ...DATE }
  return {
    title: t`信号明细`,
    dataModel: { params: { signal: 'firstBoard', metric: 'winRate', window: '30' } },
    components: [
      {
        id: 'root',
        component: 'Column',
        children: ['controls', 'plot', 'days', 'boardsTitle', 'boards', 'samplesTitle', 'samples', 'note'],
      },
      { id: 'controls', component: 'Row', children: ['signal', 'metric', 'window'] },
      {
        id: 'signal',
        component: 'Select',
        label: t`信号`,
        value: { path: '/params/signal' },
        options: Object.entries(signalNames()).map(([value, label]) => ({ value, label })),
      },
      {
        id: 'metric',
        component: 'Select',
        label: t`曲线`,
        value: { path: '/params/metric' },
        options: SIGNAL_METRICS.map((metric) => ({ value: metric.value, label: metric.label() })),
      },
      {
        id: 'window',
        component: 'Select',
        label: t`区间`,
        value: { path: '/params/window' },
        options: [
          { value: '30', label: t`近 30 个交易日` },
          { value: '90', label: t`近 90 个交易日` },
          { value: '180', label: t`近 180 个交易日` },
        ],
      },
      {
        id: 'plot',
        component: 'Plot',
        label: t`信号逐日表现：每个交易日一根柱，那天那一批还没有数的没有柱`,
        spec: {
          data: { name: 'rows' },
          height: 180,
          mark: { type: 'bar' },
          encoding: {
            x: {
              field: 'date',
              type: 'ordinal',
              axis: { title: null, labelOverlap: true, labelExpr: 'slice(datum.label, 5)' },
            },
            y: { field: 'value', type: 'quantitative', axis: { title: null, tickCount: 4 } },
          },
        },
        data: {
          rows: transform(
            history,
            [
              {
                calculate: `${SIGNAL_METRICS.slice(1)
                  .map((metric) => `metric === '${metric.value}' ? ${metric.expr} : `)
                  .join('')}${SIGNAL_METRICS[0].expr}`,
                as: 'value',
              },
            ],
            { path: '/params' },
          ),
        },
      },
      {
        id: 'days',
        component: 'Table',
        rows: history,
        link: 'date',
        linkAs: 'tradeDate',
        sortBy: 'date',
        descending: true,
        limit: ROWS.signalDays,
        empty: t`还没有存下来的交易日`,
        columns: [
          { key: 'date', label: t`信号日`, format: 'text' },
          { key: 'count', label: t`触发`, format: 'number', digits: 0, signed: false },
          { key: 'settled', label: t`已有结果`, format: 'number', digits: 0, signed: false },
          { key: 'unfilled', label: t`买不进`, format: 'number', digits: 0, signed: false },
          { key: 'winRate', label: t`赚钱比例`, format: 'percent', signed: false },
          { key: 'avgReturn1', label: t`持有 1 日`, format: 'percent', item: 'centerBar' },
          { key: 'avgReturn5', label: t`持有 5 日`, format: 'percent', item: 'centerBar' },
        ],
      },
      { id: 'boardsTitle', component: 'Text', variant: 'title', text: t`按分板` },
      {
        id: 'boards',
        component: 'Table',
        rows: transform(query('cn.signalBoards', picked), [
          { calculate: `datum.enough ? '' : ${literal(t`样本不足`)}`, as: 'sampleNote' },
        ]),
        empty: t`这类信号还没有样本`,
        columns: [
          boardBadge(),
          { key: 'triggered', label: t`触发`, format: 'number', digits: 0, signed: false },
          { key: 'samples', label: t`样本数`, format: 'number', digits: 0, signed: false },
          { key: 'sampleNote', label: t`样本`, format: 'text' },
          { key: 'winRate', label: t`赚钱比例`, format: 'percent', signed: false },
          { key: 'avgReturn1', label: t`持有 1 日`, format: 'percent', item: 'centerBar' },
          { key: 'avgReturn5', label: t`持有 5 日`, format: 'percent', item: 'centerBar' },
          { key: 'payoff', label: t`平均盈亏比`, format: 'number', digits: 2, signed: false },
          { key: 'unfilled', label: t`买不进`, format: 'number', digits: 0, signed: false },
        ],
      },
      { id: 'samplesTitle', component: 'Text', variant: 'title', text: t`当天触发（联动的交易日，没选是最近一天）` },
      {
        id: 'samples',
        component: 'Table',
        rows: query('cn.signalSamples', picked),
        link: 'symbol',
        limit: ROWS.signalLog,
        empty: t`这一天这类信号没有触发`,
        columns: [
          { key: 'name', label: t`名称`, format: 'text' },
          boardBadge(),
          {
            key: 'status',
            label: t`状态`,
            item: 'badge',
            map: {
              filled: t`买入`,
              unfilled: t`一字买不进`,
              noQuote: t`买入日没有行情`,
              pending: t`买入日还没到`,
            },
          },
          { key: 'entry', label: t`买入价`, format: 'price', signed: false },
          { key: 'dayReturn', label: t`买入当日`, format: 'percent', item: 'centerBar' },
          { key: 'return1', label: t`持有 1 日`, format: 'percent', item: 'centerBar' },
          { key: 'return5', label: t`持有 5 日`, format: 'percent', item: 'centerBar' },
          { key: 'signalDate', label: t`信号日`, format: 'text' },
        ],
      },
      note(
        'note',
        t`口径同「信号对账」。逐日表里一行是那天触发的那一批：最近两三天的还没到能卖的那天，比例与收益是「—」，不是 0；没存档的日子没有行。点逐日表的一行，联动组的交易日换成那天，「当天触发」列出那天的每一则与之后的结果。各板涨跌幅不同（10%、20%、30%），同一类信号在不同板上不是一回事，所以按分板拆开。逐日表最多显示最近 180 个交易日。`,
      ),
    ],
  }
}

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
      value: { path: '/params/type' },
      options: [
        { value: 'industry', label: t`行业` },
        { value: 'concept', label: t`概念` },
      ],
    },
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.fundFlow', { type: { path: '/params/type' } }),
      link: 'name',
      linkAs: 'sector',
      sortBy: 'changePercent',
      descending: true,
      limit: 200,
      columns: [
        { key: 'name', label: t`板块`, format: 'text' },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'netInflow', label: t`净流入`, format: 'compact' },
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
      rows: query('cn.boardMembers', { board: { path: '/sector' } }),
      link: 'symbol',
      sortBy: 'changePercent',
      descending: true,
      limit: ROWS.members,
      empty: t`先在「新浪板块」里点一个板块`,
      columns: [
        { key: 'name', label: t`名称`, format: 'text' },
        { key: 'last', label: t`最新`, format: 'price', signed: false },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'amount', label: t`成交额`, format: 'compact', signed: false },
        { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
        { key: 'floatMarketCap', label: t`流通市值`, format: 'compact', signed: false },
        { key: 'limitUp', label: t`涨停`, item: 'badge', map: { true: t`涨停`, false: '' } },
      ],
    },
    note(
      'note',
      t`看的是联动组当前的板块，名字或代码要是新浪的板块（东方财富的板块名对不上时会写原因，不拿别的板块顶）。「涨停」标的是这只票今天在不在东方财富涨停池里；涨停池取不到时这一列是「—」。大板块翻页取，约每 100 只一页、每页隔 5 秒（新浪限频），第一次打开大板块要等一会儿。数据来自新浪财经的公开网页接口，不是官方 API。`,
    ),
  ],
})

/** 情绪走势曲线：值都换成「显示的数」（比率 × 100，单位写在选项上）。 */
const METRICS: readonly { value: string; label: () => string; expr: string }[] = [
  { value: 'limitUp', label: () => t`涨停家数`, expr: 'datum.limitUp' },
  { value: 'limitDown', label: () => t`跌停家数`, expr: 'datum.limitDown' },
  { value: 'broken', label: () => t`炸板家数`, expr: 'datum.broken' },
  { value: 'sealRate', label: () => t`封板率（%）`, expr: 'datum.sealRate * 100' },
  { value: 'maxStreak', label: () => t`市场高度（最高连板）`, expr: 'datum.maxStreak' },
  { value: 'tier2Plus', label: () => t`连板家数`, expr: 'datum.tier2Plus' },
  { value: 'promote1to2', label: () => t`一进二晋级率（%）`, expr: 'datum.promote1to2 * 100' },
  { value: 'prevLimitUpRedRate', label: () => t`昨日涨停翻红率（%）`, expr: 'datum.prevLimitUpRedRate * 100' },
  { value: 'risingShare', label: () => t`上涨比例（%）`, expr: 'datum.risingShare * 100' },
  { value: 'newHigh100', label: () => t`百日新高家数`, expr: 'datum.newHigh100' },
]

/** 情绪走势：一个交易日一根柱，选曲线与区间；缺存档的日子没有柱，下面的表里那一行写「—」与原因。 */
export const cnSentimentHistory = (): AnalysisDefinition => ({
  title: t`情绪走势`,
  dataModel: { params: { metric: 'limitUp', window: '30' } },
  components: [
    { id: 'root', component: 'Column', children: ['controls', 'plot', 'table', 'note'] },
    { id: 'controls', component: 'Row', children: ['metric', 'window'] },
    {
      id: 'metric',
      component: 'Select',
      label: t`曲线`,
      value: { path: '/params/metric' },
      options: METRICS.map((metric) => ({ value: metric.value, label: metric.label() })),
    },
    {
      id: 'window',
      component: 'Select',
      label: t`区间`,
      value: { path: '/params/window' },
      options: [
        { value: '30', label: t`近 30 个交易日` },
        { value: '90', label: t`近 90 个交易日` },
        { value: '180', label: t`近 180 个交易日` },
        { value: '400', label: t`全部（图 400 个交易日，表最近 200 个）` },
      ],
    },
    {
      id: 'plot',
      component: 'Plot',
      label: t`情绪走势：每个交易日一根柱，缺存档的日子没有柱`,
      spec: {
        data: { name: 'rows' },
        height: 200,
        mark: { type: 'bar' },
        encoding: {
          x: {
            field: 'date',
            type: 'ordinal',
            axis: { title: null, labelOverlap: true, labelExpr: 'slice(datum.label, 5)' },
          },
          y: { field: 'value', type: 'quantitative', axis: { title: null, tickCount: 4 } },
        },
      },
      data: {
        rows: transform(
          query('cn.sentimentHistory', { days: { path: '/params/window' } }),
          [
            {
              calculate: `${METRICS.slice(1)
                .map((metric) => `metric === '${metric.value}' ? ${metric.expr} : `)
                .join('')}${METRICS[0].expr}`,
              as: 'value',
            },
          ],
          { path: '/params' },
        ),
      },
    },
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.sentimentHistory', { days: { path: '/params/window' } }),
      // 点一天把联动组的交易日写成那天，同组的 A 股工具都切到那天（#2461：每日数据汇总要能顺着查）。
      link: 'date',
      linkAs: 'tradeDate',
      sortBy: 'date',
      descending: true,
      limit: ROWS.history,
      empty: t`还没有存下来的交易日`,
      columns: [
        { key: 'date', label: t`日期`, format: 'text' },
        { key: 'rising', label: t`上涨`, format: 'number', digits: 0, signed: false },
        { key: 'falling', label: t`下跌`, format: 'number', digits: 0, signed: false },
        { key: 'risingShare', label: t`上涨比例`, format: 'percent', signed: false },
        { key: 'amount', label: t`成交额`, format: 'compact', signed: false },
        { key: 'limitUp', label: t`涨停`, format: 'number', digits: 0, signed: false },
        { key: 'limitDown', label: t`跌停`, format: 'number', digits: 0, signed: false },
        { key: 'broken', label: t`炸板`, format: 'number', digits: 0, signed: false },
        { key: 'sealRate', label: t`封板率`, format: 'percent', signed: false },
        { key: 'maxStreak', label: t`最高板`, format: 'number', digits: 0, signed: false },
        { key: 'tier2Plus', label: t`连板`, format: 'number', digits: 0, signed: false },
        { key: 'promote1to2', label: t`一进二`, format: 'percent', signed: false },
        { key: 'prevLimitUpChange', label: t`昨日涨停今日`, format: 'percent', item: 'centerBar' },
        { key: 'prevLimitUpRedRate', label: t`翻红率`, format: 'percent', signed: false },
        { key: 'newHigh100', label: t`百日新高`, format: 'number', digits: 0, signed: false },
        { key: 'missing', label: t`缺什么`, format: 'text' },
      ],
    },
    note(
      'note',
      t`每个交易日一行，是本机服务自己存的：涨停、跌停、炸板、连板高度、晋级率读每日存档的涨停四池（上游只留约 30 天，更早的只有服务一直开着存下的）；上涨比例读每天存的涨跌分布（从开始存的那天攒起）；百日新高由日线存档算（要 100 个交易日）。缺哪一块写「—」与原因，那一天的柱不画，不拿别的日子顶、不插值。情绪总分、周期阶段（冰点、启动、主升、高潮、退潮、修复）的判定规则还没有出处，这一版没做。`,
    ),
  ],
})
