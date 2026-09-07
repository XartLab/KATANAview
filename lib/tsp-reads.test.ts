// TSP A 股研究读的客户端边界契约测试：注入 fetcher 与时钟，不触真实网络、不依赖挂钟。
// 上游 payload 取自活跃 TSP 实例（Tick Stock Panel 0.2.1）的真实响应形状。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DataManagementService, resetTspReadCache } from './data-management-service'
import { TSP_READS, type TspReadId } from './tsp-market-flow'
import type { TspResult } from './tsp-envelope'

type FetchMock = (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>

const A_SHARE_SYMBOL = '600519.SS'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function timeoutError(): Error {
  return Object.assign(new Error('connect timeout 10.1.2.3:3018 /internal/socket'), { name: 'TimeoutError' })
}

function serviceWith(handler: FetchMock, now: () => number = () => 1_000) {
  const fetcher = vi.fn<FetchMock>(handler)
  return { fetcher, service: new DataManagementService({ fetcher, now }) }
}

const dailyRow = {
  symbol: '600519.SH',
  date: '2026-08-24',
  open: 1271.01,
  high: 1313.8,
  low: 1270.33,
  close: 1304.66,
  volume: 48_440,
  amount: 6_299_794_441,
  raw_close: 1304.66,
  prev_close: 1272.83,
  ma5: 1294.972,
}
const screenerRows = [
  { symbol: '603039.SH', date: '2026-08-11', open: 46, high: 46.39, low: 42.62, close: 44.73, volume: 400_115, change_pct: -0.018 },
  { symbol: '002115.SZ', date: '2026-08-11', open: 10, high: 11, low: 9.8, close: 10.9, volume: 1_000, score: 88.5 },
]
const parsedScreenerHits = [
  { symbol: '603039.SS', date: '2026-08-11', close: 44.73, changePct: -0.018 },
  { symbol: '002115.SZ', date: '2026-08-11', close: 10.9, score: 88.5 },
]
const malformedScreenerRows = [screenerRows[0], { symbol: '00700.HK', close: 500 }, { close: 10 }]

// 市场级读的上游 payload：能实测的取自活跃实例，实例未挂路由的三条按上游源码的返回构造。
const regimeRow = {
  date: '2026-09-07',
  state: 'weak',
  score: 16,
  limit_up: 0,
  seal_rate: 0.5,
  up_ratio: 0.3333,
  total_amount: 1_342_823_400,
  trend_score: 51,
}
const phaseSegment = {
  phase: 'ice',
  label: '冰点',
  start: '2025-08-11',
  end: '2025-08-13',
  days: 3,
  avg_height: 1,
  avg_first_board: 38.3,
  avg_ge2: 7.3,
  avg_promo: 0.449,
  avg_seal_rate: 0.639,
  top_mainlines: [{ member: '车联网(车路协同)', top5_days: 2, score_sum: 139.5, max_boards: 2, leader_symbol: '002104.SZ' }],
}
const parsedPhaseSegment = {
  phase: 'ice',
  label: '冰点',
  start: '2025-08-11',
  end: '2025-08-13',
  days: 3,
  avgHeight: 1,
  avgFirstBoard: 38.3,
  avgGe2: 7.3,
  avgPromo: 0.449,
  avgSealRate: 0.639,
  topMainlines: [{ member: '车联网(车路协同)', top5Days: 2, scoreSum: 139.5, maxBoards: 2, leaderSymbol: '002104.SZ' }],
}
const mainlineRow = {
  date: '2025-08-12',
  kind: 'concept',
  member: '新型城镇化',
  limit_up_count: 6,
  max_boards: 1,
  leader_symbol: '300815.SZ',
  score: 67.5,
  rank: 1,
}
const mainlineLeader = { member: '海工装备', top1_days: 18, avg_score: 91.8, max_boards: 8 }
const MEMBERSHIP_NOTE = '概念成分为当前快照回看历史，早年有归属漂移'
const dragonTigerBoards = {
  all: {
    trade_date: '2026-09-05',
    stock_count: 2,
    count: 2,
    stock_items: [{ symbol: '600519.SH', net_buy: 120_000_000 }],
    hot_money_items: [],
  },
  org: {
    trade_date: '2026-09-05',
    stock_count: 1,
    count: 1,
    stock_items: [{ symbol: '000001.SZ', net_buy: 30_000_000 }],
    hot_money_items: [],
  },
  hot_money: {
    trade_date: '2026-09-05',
    stock_count: 1,
    count: 1,
    stock_items: [],
    hot_money_items: [{ name: '章盟主', net_buy: 50_000_000 }],
  },
}
const parsedDragonTiger = [
  {
    board: 'all',
    tradeDate: '2026-09-05',
    stockCount: 2,
    count: 2,
    stockItems: [{ symbol: '600519.SH', net_buy: 120_000_000 }],
    hotMoneyItems: [],
  },
  {
    board: 'org',
    tradeDate: '2026-09-05',
    stockCount: 1,
    count: 1,
    stockItems: [{ symbol: '000001.SZ', net_buy: 30_000_000 }],
    hotMoneyItems: [],
  },
  {
    board: 'hot_money',
    tradeDate: '2026-09-05',
    stockCount: 1,
    count: 1,
    stockItems: [],
    hotMoneyItems: [{ name: '章盟主', net_buy: 50_000_000 }],
  },
]
const auctionItem = {
  thscode: '600519.SH',
  ticker: '600519',
  name: '贵州茅台',
  auction_pct: 0.031,
  tags: ['白酒'],
  day0_oc: 0.012,
  day0_pct: 0.02,
  d1_pct: null,
}
const indexBar = {
  symbol: '000001.SH',
  date: '2026-09-04',
  open: 3_942,
  high: 3_950.2,
  low: 3_920.4,
  close: 3_930.116,
  volume: 412_000_000,
  amount: 501_200_000_000,
  prev_close: 3_942.088,
}
const overviewPayload = {
  as_of: '2026-09-07',
  quote_status: { enabled: true, running: true, mode: 'watchlist', market_phase: 'closed', quote_age_ms: 33_557_348 },
  indices: [{ symbol: '000001.SH', name: '上证指数', last_price: 3_930.116, change_pct: -0.3036, change_amount: -11.97 }],
  breadth: { total: 5, up: 1, down: 3, flat: 1, up_pct: 20, down_pct: 60, avg_pct: -0.0065 },
}

// 个股维度读的上游 payload：五条取自活跃实例的真实响应，维度分时按上游源码的返回构造。
const LEVEL_CATEGORIES = [
  'sr',
  'pivot',
  'extreme',
  'boll',
  'keltner_s',
  'keltner_m',
  'keltner_l',
  'atr_stop',
  'gap',
  'fib',
  'round',
] as const
const levelGroups = Object.fromEntries(
  LEVEL_CATEGORIES.map((category, index) => [
    category,
    [{ value: 1_300 + index, label: `${category} 位`, type: category, side: 'support', strength: 'strong' }],
  ]),
)
const parsedLevels = LEVEL_CATEGORIES.map((category, index) => ({
  category,
  value: 1_300 + index,
  label: `${category} 位`,
  type: category,
  side: 'support',
  strength: 'strong',
  rank: null,
}))
const levelsPayload = {
  levels: levelGroups,
  close: 1_309.79,
  summary: '当前价 1309.79 · 压力支撑: 上方 1400',
  symbol: '600519.SH',
  dates: ['2026-01-12', '2026-01-13'],
  // 指标预热期在并列序列里是 null——有效值，不是非法记录。
  series: { boll: { upper: [null, 1_310.2], lower: [null, 1_290.1], mid: [null, 1_300] } },
}
const emptyLevels = Object.fromEntries(LEVEL_CATEGORIES.map((category) => [category, []]))
const memberRow = { symbol: '600519.SH', name: '贵州茅台', 所属概念: '白酒;消费' }
const CONCEPT_FIELD = '所属概念'
const CONCEPT_VALUE = '白酒'
const dimensionSearch = `?field=${encodeURIComponent(CONCEPT_FIELD)}&value=${encodeURIComponent(CONCEPT_VALUE)}`

// ── R2-A3 的上游 payload：形状取自活跃实例（见 .scratch/tsp-parity-r2/A3-upstream-shapes.md）；
// 告警与自定义信号在本机为空，按上游写侧的构造（monitor_rules.py 的 rule_events / SignalModel）写。
const alertEvent = {
  ts: 1_787_598_585_775,
  rule_id: 'ladder_600000',
  rule_name: '封单监控',
  source: 'ladder',
  type: '炸板预警',
  symbol: '600000.SH',
  name: '浦发银行',
  message: '炸板预警 · 封单 1,200 手 ≤ 5,000 手',
  price: 10.2,
  change_pct: 0.0998,
  signals: [],
  severity: 'warn',
  conditions: [],
  logic: 'and',
}
const customSignal = {
  id: 'csg_ma_cross',
  name: '均线金叉',
  kind: 'entry',
  enabled: true,
  conditions: [{ left: 'ma5', op: '>', right: 'field:ma20', leftDays: 0, rightDays: 0 }],
}
const signalOptionsPayload = {
  fields: [
    { key: 'amount', label: '成交额' },
    { key: 'rsi_14', label: '14 日 RSI' },
  ],
  groups: [{ key: 'quote', label: '行情', fields: [{ key: 'amount', label: '成交额' }] }],
  maxDays: 60,
  operators: ['>'],
  kinds: [{ key: 'entry', label: '入场' }],
}
const strategyPayload = {
  id: 'boll_breakout',
  name: '布林突破',
  description: '突破布林上轨 + 放量, 强势加速信号',
  tags: ['布林', '突破'],
  source: 'builtin',
  execution_backend: 'matrix_native',
  asset_types: ['stock', 'etf'],
  timeframes: ['1d'],
  version: '1.0.0',
  basic_filter: { price_min: 3, price_max: 300, exclude_st: true, float_cap_min: null },
  params: [{ id: 'require_boll_breakout', label: '要求突破布林上轨', type: 'bool', default: true }],
  params_defaults: { require_boll_breakout: true },
  scoring: { vol_ratio_5d: 1 },
  entry_signals: ['signal_boll_break_up'],
  exit_signals: [],
  stop_loss: 0.08,
  take_profit: null,
  max_hold_days: 10,
  order_by: 'score',
  descending: true,
  limit: 30,
  composite_children: null,
}
const parsedStrategy = {
  id: 'boll_breakout',
  name: '布林突破',
  description: '突破布林上轨 + 放量, 强势加速信号',
  source: 'builtin',
  executionBackend: 'matrix_native',
  version: '1.0.0',
  tags: ['布林', '突破'],
  assetTypes: ['stock', 'etf'],
  timeframes: ['1d'],
  entrySignals: ['signal_boll_break_up'],
  params: [{ id: 'require_boll_breakout', label: '要求突破布林上轨', type: 'bool', default: true }],
  paramsDefaults: { require_boll_breakout: true },
  // 上游的 null 表示「不过滤」，与字段缺席同义，标量透传只留有值的键。
  basicFilter: { price_min: 3, price_max: 300, exclude_st: true },
  scoring: { vol_ratio_5d: 1 },
  orderBy: 'score',
  descending: true,
  limit: 30,
  maxHoldDays: 10,
  stopLoss: 0.08,
}
const watchlistEntry = {
  symbol: '300405.SZ',
  added_at: '2026-08-24T03:53:45',
  note: '招商证券只读快照同步；不含数量/成本/盈亏',
  group_ids: ['41cf78cccae747f9aeaaf2a9df7fb0c3'],
  name: '科隆股份',
}
const recapReport = {
  id: 'mkr_1787598585775',
  as_of: '2026-08-24',
  focus: '',
  content: '# 大盘复盘\n三大指数齐跌。',
  summary: '上-0.59%、深-2.13% | 情绪17(冰点)',
  emotion_score: 17,
  emotion_label: '冰点',
  created_at: '2026-08-25T03:09:45',
}
const stockReport = {
  id: 'sar_1787598585775',
  symbol: '600519.SH',
  name: '贵州茅台',
  focus: '',
  content: '# 个股四维\n量价健康。',
  summary: '当前价 1309.79',
  close: 1_309.79,
  levels: { sr: [{ value: 1_302.17, label: '成交密集区(POC)', type: 'sr', side: 'support', strength: 'strong' }] },
  created_at: '2026-08-25T03:09:45',
}
const financialReport = {
  id: 'afr_1787598585775',
  symbol: '600519.SH',
  name: '贵州茅台',
  focus: '',
  content: '# 财务解读\n现金流稳健。',
  summary: '近 8 期',
  periods: 8,
  created_at: '2026-08-25T03:09:45',
}

type ReadCase = {
  id: TspReadId
  label: string
  search: string
  path?: string
  call: (service: DataManagementService) => Promise<TspResult<unknown>>
  valid: unknown
  expected: unknown[]
  /** 上游有「有效空结果」这一形状时才有；单对象读（策略详情）没有空态，缺席即跳过该形状。 */
  empty?: unknown
  /** 能产生部分非法记录时才有；单对象读要么整体解析要么整体作废，没有 partial。 */
  malformed?: unknown
  malformedDropped?: number
  /** 部分非法响应里预期留下的记录数；单对象读可能一条都留不下（仍是 partial）。 */
  malformedKept?: number
  /** 上游自述注记（复盘 state、主线成分口径）并入信封 warning 后的预期文案。 */
  validWarning?: string
  emptyWarning?: string
  malformedNote?: string
}

const readCases: ReadCase[] = [
  {
    id: 'concepts',
    label: '概念成分',
    path: '/api/ext-data/ext_gn_ths/rows',
    search: '?limit=8000',
    call: (service) => service.getConcepts(),
    valid: {
      id: 'ext_gn_ths',
      total: 2,
      rows: [
        { symbol: '600519.SH', name: '贵州茅台', 所属概念: '白酒;消费;白酒' },
        { symbol: '000001.SZ', name: '平安银行', 所属概念: '银行' },
      ],
    },
    expected: [
      { symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒', '消费'] },
      { symbol: '000001.SZ', name: '平安银行', concepts: ['银行'] },
    ],
    empty: { id: 'ext_gn_ths', total: 0, rows: [] },
    malformed: {
      rows: [
        { symbol: '600519.SH', name: '贵州茅台', 所属概念: '白酒' },
        { symbol: '600000', name: '缺少交易场所后缀', 所属概念: '银行' },
        { symbol: '601318.SS', name: '空概念', 所属概念: ' ; ' },
      ],
    },
    malformedDropped: 2,
  },
  {
    id: 'daily',
    label: '日线',
    search: '?symbol=600519.SH&days=120',
    call: (service) => service.getDailyBars({ symbol: A_SHARE_SYMBOL }),
    valid: { symbol: '600519.SH', name: '贵州茅台', rows: [dailyRow], source: 'live' },
    expected: [
      {
        date: '2026-08-24',
        open: 1271.01,
        high: 1313.8,
        low: 1270.33,
        close: 1304.66,
        volume: 48_440,
        amount: 6_299_794_441,
        rawClose: 1304.66,
        prevClose: 1272.83,
      },
    ],
    empty: { symbol: '600519.SH', rows: [], source: 'none' },
    malformed: {
      rows: [
        dailyRow,
        { ...dailyRow, date: '2026-8-25' },
        { ...dailyRow, date: '2026-08-26', high: 1000, low: 1200 },
      ],
    },
    malformedDropped: 2,
  },
  {
    id: 'minute',
    label: '分钟',
    search: '?symbol=600519.SH',
    call: (service) => service.getMinuteBars({ symbol: A_SHARE_SYMBOL }),
    valid: {
      symbol: '600519.SH',
      date: '2026-09-04',
      rows: [
        { symbol: '600519.SH', datetime: '2026-09-04 09:31:00', close: 1300.5, volume: 120 },
        { symbol: '600519.SH', datetime: '2026-09-04 09:32:00', close: 1301.2, volume: 88 },
      ],
    },
    expected: [
      { symbol: '600519.SH', datetime: '2026-09-04 09:31:00', close: 1300.5, volume: 120 },
      { symbol: '600519.SH', datetime: '2026-09-04 09:32:00', close: 1301.2, volume: 88 },
    ],
    empty: { symbol: '600519.SH', date: '2026-09-04', rows: [], source: 'none' },
    malformed: { rows: [{ datetime: '2026-09-04 09:31:00', close: 1300.5 }, '不是记录', 42] },
    malformedDropped: 2,
  },
  {
    id: 'financials',
    label: '财务',
    path: '/api/financials/metrics',
    search: '?symbol=600519.SH',
    call: (service) => service.getFinancials({ symbol: A_SHARE_SYMBOL }),
    valid: { data: [{ symbol: '600519.SH', report_date: '2026-06-30', revenue: 81.9, net_profit: 41.7 }] },
    expected: [{ symbol: '600519.SH', report_date: '2026-06-30', revenue: 81.9, net_profit: 41.7 }],
    empty: { data: [] },
    malformed: { data: [{ symbol: '600519.SH', revenue: 81.9 }, null, []] },
    malformedDropped: 2,
  },
  {
    id: 'screenerStrategies',
    label: '选股内置策略',
    search: '?asset_type=stock&timeframe=1d',
    call: (service) => service.listScreenerStrategies(),
    valid: {
      presets: [
        { id: 'boll_breakout', name: '布林突破', description: '突破布林上轨 + 放量, 强势加速信号', tags: ['布林', '突破'] },
        { id: 'value_rank', name: '低估值' },
      ],
      load_errors: [],
    },
    expected: [
      { id: 'boll_breakout', label: '布林突破', description: '突破布林上轨 + 放量, 强势加速信号', tags: ['布林', '突破'] },
      { id: 'value_rank', label: '低估值' },
    ],
    empty: { presets: [], load_errors: [] },
    malformed: { presets: [{ id: 'boll_breakout', name: '布林突破' }, { id: 'bad id', name: '非法标识' }, { name: '缺少标识' }] },
    malformedDropped: 2,
  },
  {
    id: 'screenerPresetRun',
    label: '选股内置策略运行',
    search: '',
    call: (service) => service.runScreenerStrategy({ strategy: 'boll_breakout' }),
    valid: { as_of: '2026-09-04', strategy_id: 'boll_breakout', rows: screenerRows, total: 2 },
    expected: parsedScreenerHits,
    empty: { as_of: '2026-09-04', strategy_id: 'boll_breakout', rows: [], total: 0 },
    malformed: { rows: malformedScreenerRows },
    malformedDropped: 2,
  },
  {
    id: 'screenerCustomRun',
    label: '选股自定义条件运行',
    search: '',
    call: (service) => service.runScreenerConditions({ conditions: ['close > ma20', 'vol_ratio_5d > 2'] }),
    valid: { as_of: '2026-09-04', rows: screenerRows, total: 2 },
    expected: parsedScreenerHits,
    empty: { as_of: '2026-09-04', rows: [], total: 0 },
    malformed: { rows: malformedScreenerRows },
    malformedDropped: 2,
  },
  {
    id: 'screenerCacheSummary',
    label: '选股缓存概览',
    search: '',
    call: (service) => service.getScreenerCacheSummary(),
    valid: {
      as_of: '2026-08-11',
      results: {
        custom_katana_bottom_breakout_pullback: { total: 16, as_of: '2026-08-11' },
        custom_katana_tail_pullback_reversal: { total: 0, as_of: '2026-08-11' },
      },
    },
    expected: [
      { strategy: 'custom_katana_bottom_breakout_pullback', total: 16, asOf: '2026-08-11' },
      { strategy: 'custom_katana_tail_pullback_reversal', total: 0, asOf: '2026-08-11' },
    ],
    empty: { as_of: '2026-08-11', results: {} },
    malformed: {
      as_of: '2026-08-11',
      results: { good_strategy: { total: 3 }, bad_total: { total: 'many' }, 'bad id': { total: 1 } },
    },
    malformedDropped: 2,
  },
  {
    id: 'screenerCachedResult',
    label: '选股缓存结果',
    path: '/api/screener/cached-result/boll_breakout',
    search: '',
    call: (service) => service.getCachedScreenerResult('boll_breakout'),
    valid: { result: { total: 2, as_of: '2026-08-11', rows: screenerRows }, updated_at: 1_786_475_931_502 },
    expected: parsedScreenerHits,
    empty: { result: { total: 0, as_of: '2026-08-11', rows: [] } },
    malformed: { result: { rows: malformedScreenerRows } },
    malformedDropped: 2,
  },
  {
    id: 'marketSnapshot',
    label: '市场快照',
    search: '',
    call: (service) => service.getMarketSnapshot(),
    valid: {
      as_of: '2026-09-04',
      rows: [
        {
          symbol: '002822.SZ',
          name: 'ST中装',
          close: 3.1,
          change_pct: -0.003_215_434_083_601_254,
          amount: 20_895_700,
          volume: 67_697,
          turnover_rate: 0.633_305_786_990_406_4,
          vol_ratio_5d: 1.399_704_746_387_898_9,
          market_cap: 6_045_000_000,
          consecutive_limit_ups: 0,
        },
      ],
    },
    expected: [
      {
        symbol: '002822.SZ',
        name: 'ST中装',
        close: 3.1,
        changePct: -0.003_215_434_083_601_254,
        amount: 20_895_700,
        volume: 67_697,
        turnoverRate: 0.633_305_786_990_406_4,
        volRatio5d: 1.399_704_746_387_898_9,
        marketCap: 6_045_000_000,
        consecutiveLimitUps: 0,
      },
    ],
    empty: { as_of: '2026-09-04', rows: [] },
    malformed: {
      rows: [
        { symbol: '002822.SZ', name: 'ST中装', close: 3.1, change_pct: -0.003 },
        { symbol: '00700.HK', name: '腾讯控股', close: 500, change_pct: 0.01 },
        { symbol: '002823.SZ', name: '缺少涨跌幅', close: 3.1 },
      ],
    },
    malformedDropped: 2,
  },
  {
    id: 'rotationMatrix',
    label: 'RPS 轮动矩阵',
    search: '?days=12&kind=concept',
    call: (service) => service.getRotationMatrix(),
    valid: {
      dates: ['2026-09-04', '2026-09-02'],
      columns: {
        '2026-09-04': [['煤炭概念', 0.011_325_782_811_459_018], ['中字头股票', 0.009]],
        '2026-09-02': [['粤港澳大湾区', 0.008]],
      },
      concept_count: 393,
    },
    expected: [
      {
        date: '2026-09-04',
        ranking: [
          { name: '煤炭概念', value: 0.011_325_782_811_459_018 },
          { name: '中字头股票', value: 0.009 },
        ],
      },
      { date: '2026-09-02', ranking: [{ name: '粤港澳大湾区', value: 0.008 }] },
    ],
    empty: { dates: [], columns: {}, concept_count: 0 },
    malformed: {
      dates: ['2026-09-04', '2026-09-02', '2026-9-01'],
      columns: { '2026-09-04': [['煤炭概念', 0.011]], '2026-09-02': [['缺少数值', null]] },
      concept_count: 2,
    },
    malformedDropped: 2,
  },
  {
    id: 'limitUpLadder',
    label: '涨停梯队',
    search: '?direction=up',
    call: (service) => service.getLimitUpLadder(),
    valid: {
      as_of: '2026-08-24',
      tiers: [
        {
          boards: 4,
          count: 1,
          stocks: [
            {
              symbol: '002412.SZ',
              name: '汉森制药',
              close: 11.21,
              change_pct: 0.100_098_135_426_889_28,
              boards: 4,
              status: 'limit_up',
              consecutive_limit_ups: 4,
            },
          ],
        },
      ],
      counts: { up: 39, down: 17 },
    },
    expected: [
      {
        boards: 4,
        count: 1,
        stocks: [
          {
            symbol: '002412.SZ',
            name: '汉森制药',
            close: 11.21,
            changePct: 0.100_098_135_426_889_28,
            boards: 4,
            status: 'limit_up',
            consecutiveLimitUps: 4,
          },
        ],
      },
    ],
    empty: { as_of: '2026-09-04', tiers: [], counts: { up: 0, down: 0 } },
    malformed: {
      tiers: [
        { boards: 2, count: 1, stocks: [{ symbol: '002412.SZ', name: '汉森制药', close: 11.21, change_pct: 0.1, boards: 2 }] },
        { boards: 0, count: 1, stocks: [] },
        { boards: 1, count: 1, stocks: [{ symbol: '00700.HK', name: '腾讯控股', close: 500, change_pct: 0.1, boards: 1 }] },
      ],
    },
    malformedDropped: 2,
  },
  {
    id: 'monitorRules',
    label: '监控规则',
    search: '',
    call: (service) => service.getMonitorRules(),
    valid: {
      rules: [
        { id: 'test998', name: '600000.SH 涨跌幅监控', enabled: true, type: 'price', scope: 'symbols', symbols: ['600000.SH'], severity: 'info' },
        { id: 'ladder_watch', name: '涨停梯队监控', enabled: false, type: 'market' },
      ],
    },
    expected: [
      {
        id: 'test998',
        label: '600000.SH 涨跌幅监控',
        type: 'price',
        enabled: true,
        scope: 'symbols',
        severity: 'info',
        symbols: ['600000.SS'],
      },
      { id: 'ladder_watch', label: '涨停梯队监控', type: 'market', enabled: false },
    ],
    empty: { rules: [] },
    malformed: {
      rules: [
        { id: 'test998', name: '涨跌幅监控', enabled: true, type: 'price' },
        { id: 'no_enabled', name: '缺少启用标记', type: 'price' },
        { name: '缺少标识', enabled: true, type: 'price' },
      ],
    },
    malformedDropped: 2,
  },
  {
    id: 'monitorRuleOptions',
    label: '监控规则选项',
    search: '',
    call: (service) => service.getMonitorRuleOptions(),
    valid: {
      types: [
        { key: 'signal', label: '信号' },
        { key: 'price', label: '价格/涨跌' },
      ],
      operators: ['>'],
      intraday_signal_support: { available: false },
    },
    expected: [
      { group: 'types', key: 'signal', label: '信号' },
      { group: 'types', key: 'price', label: '价格/涨跌' },
      { group: 'operators', key: '>', label: '>' },
    ],
    empty: { types: [], operators: [] },
    malformed: { types: [{ key: 'signal', label: '信号' }, { label: '缺少键' }, {}] },
    malformedDropped: 2,
  },
  {
    id: 'abnormalIntraday',
    label: '盘中异动聚合',
    search: '?limit=500',
    call: (service) => service.getAbnormalIntraday(),
    valid: {
      cache_date: '2026-09-07',
      counts: { limit_up: 1, broken: 1 },
      rows: [
        { symbol: '600519.SH', signal: 'limit_up', change_pct: 0.1 },
        { symbol: '000001.SZ', signal: 'broken_limit', change_pct: 0.043 },
      ],
    },
    expected: [
      { symbol: '600519.SH', signal: 'limit_up', change_pct: 0.1 },
      { symbol: '000001.SZ', signal: 'broken_limit', change_pct: 0.043 },
    ],
    empty: { cache_date: null, counts: {}, rows: [] },
    malformed: { rows: [{ symbol: '600519.SH', signal: 'limit_up' }, null, 42] },
    malformedDropped: 2,
  },
  {
    id: 'abnormalOverview',
    label: '异动边缘总览',
    search: '?min_closeness=0.5&limit=200',
    call: (service) => service.getAbnormalOverview(),
    valid: {
      asof: 1_788_797_959.55,
      cache_date: '2026-09-07',
      bench_rt_pct: 0,
      includes_today: false,
      rules: [
        {
          board: '主板',
          st: false,
          thresholds: { '3d': { up: 0.2, down: 0.2 }, '10d': { up: 1, down: 0.5 } },
          note: '3日±20% 异常波动',
        },
      ],
      counts: { triggered: 0, edge: 1, watch: 3 },
      rows: [{ symbol: '600519.SH', closeness: 0.72, window: '3d' }],
    },
    expected: [
      { section: 'counts', counts: { triggered: 0, edge: 1, watch: 3 } },
      {
        section: 'rule',
        board: '主板',
        st: false,
        thresholds: { '3d': { up: 0.2, down: 0.2 }, '10d': { up: 1, down: 0.5 } },
        note: '3日±20% 异常波动',
      },
      { section: 'edge', row: { symbol: '600519.SH', closeness: 0.72, window: '3d' } },
    ],
    empty: { asof: 1_788_797_959.55, cache_date: '2026-09-07', rows: [] },
    malformed: { rules: [{ board: '主板', thresholds: {} }, 42], rows: [null] },
    malformedDropped: 2,
  },
  {
    id: 'regimeLatest',
    label: '市场环境最新',
    search: '',
    call: (service) => service.getRegimeLatest(),
    valid: { row: regimeRow },
    expected: [regimeRow],
    empty: { row: null },
    malformed: { row: {} },
    malformedDropped: 1,
    malformedKept: 0,
  },
  {
    id: 'regimeHistory',
    label: '市场环境历史',
    search: '?limit=120',
    call: (service) => service.getRegimeHistory(),
    valid: { rows: [regimeRow], total: 1 },
    expected: [regimeRow],
    empty: { rows: [], total: 0 },
    malformed: { rows: [regimeRow, {}, '不是记录'] },
    malformedDropped: 2,
  },
  {
    id: 'regimeStates',
    label: '环境状态分布',
    search: '?days=60',
    call: (service) => service.getRegimeStates(),
    valid: { distribution: [{ state: 'weak', label: '弱势', count: 20, pct: 33.3 }], days: 60 },
    expected: [{ state: 'weak', label: '弱势', count: 20, pct: 33.3 }],
    empty: { distribution: [], days: 0 },
    malformed: { distribution: [{ state: 'weak', count: 20 }, {}, null] },
    malformedDropped: 2,
  },
  {
    id: 'regimePhases',
    label: '情绪周期阶段',
    search: '',
    call: (service) => service.getRegimePhases(),
    valid: { segments: [phaseSegment], total: 1 },
    expected: [parsedPhaseSegment],
    empty: { segments: [], total: 0 },
    malformed: { segments: [phaseSegment, { phase: 'ice' }, 42] },
    malformedDropped: 2,
  },
  {
    id: 'regimeMainline',
    label: '概念行业主线',
    search: '?kind=concept&top=10',
    call: (service) => service.getRegimeMainline(),
    valid: {
      rows: [mainlineRow],
      leaders: [mainlineLeader],
      membership_note: MEMBERSHIP_NOTE,
      filter: { min_members: 4, max_members: 600, blacklist: [], exclude_st: true },
    },
    expected: [
      { section: 'daily', row: mainlineRow },
      { section: 'leader', leader: mainlineLeader },
    ],
    validWarning: MEMBERSHIP_NOTE,
    empty: { rows: [], leaders: [], membership_note: MEMBERSHIP_NOTE, filter: {} },
    emptyWarning: MEMBERSHIP_NOTE,
    malformed: { rows: [mainlineRow, {}], leaders: [42], membership_note: MEMBERSHIP_NOTE },
    malformedDropped: 2,
    malformedNote: MEMBERSHIP_NOTE,
  },
  {
    id: 'dragonTiger',
    label: '龙虎榜三榜',
    search: '',
    call: (service) => service.getDragonTiger(),
    valid: { state: 'ok', requested_date: null, trade_date: '2026-09-05', ...dragonTigerBoards },
    expected: parsedDragonTiger,
    empty: { state: 'no_data', message: 'fuyao 拉取失败' },
    emptyWarning: '上游当日没有可用数据',
    malformed: {
      state: 'ok',
      trade_date: '2026-09-05',
      all: { trade_date: '2026-09-05', stock_items: [{ symbol: '600519.SH', net_buy: 1 }, null], hot_money_items: [] },
      org: 42,
    },
    malformedDropped: 2,
  },
  {
    id: 'auctionBenchmark',
    label: '盘前风向标',
    search: '',
    call: (service) => service.getAuctionBenchmark(),
    valid: { state: 'ok', requested_date: '2026-09-05', trade_date: '2026-09-05', count: 1, items: [auctionItem] },
    expected: [
      {
        symbol: '600519.SS',
        ticker: '600519',
        name: '贵州茅台',
        auctionPct: 0.031,
        tags: ['白酒'],
        day0Oc: 0.012,
        day0Pct: 0.02,
        d1Pct: null,
      },
    ],
    empty: { state: 'source_unavailable' },
    emptyWarning: '上游未配置该数据源，本读无数据可给',
    malformed: { state: 'ok', items: [{ thscode: '600519.SH', tags: [] }, { name: '缺少代码' }, 42] },
    malformedDropped: 2,
  },
  {
    id: 'marketOverview',
    label: '看板聚合',
    search: '',
    call: (service) => service.getMarketOverview(),
    valid: overviewPayload,
    expected: [
      { block: 'quoteStatus', quoteStatus: overviewPayload.quote_status },
      { block: 'index', index: overviewPayload.indices[0] },
      { block: 'breadth', breadth: overviewPayload.breadth },
    ],
    empty: { as_of: '2026-09-07', indices: [] },
    malformed: { indices: [{ symbol: '000001.SH', last_price: 3_930.116 }, null, 42] },
    malformedDropped: 2,
  },
  {
    id: 'intradayIndices',
    label: '指数实时行情',
    search: '',
    call: (service) => service.getIntradayIndices(),
    valid: {
      rows: [
        {
          symbol: '000001.SH',
          name: null,
          date: '2026-09-04',
          last_price: 3_930.116,
          prev_close: 3_942.088,
          change_pct: -0.3036,
        },
      ],
      count: 596,
      source: 'index_daily',
    },
    expected: [
      { symbol: '000001.SH', date: '2026-09-04', last_price: 3_930.116, prev_close: 3_942.088, change_pct: -0.3036 },
    ],
    empty: { rows: [], count: 0, source: 'index_daily' },
    malformed: { rows: [{ symbol: '000001.SH', last_price: 3_930.116 }, {}, null] },
    malformedDropped: 2,
  },
  {
    id: 'indexDaily',
    label: '指数日 K',
    search: '?symbol=000001.SH&limit=120',
    call: (service) => service.getIndexDailyBars({ symbol: '000001.SS' }),
    valid: { symbol: '000001.SH', name: '上证指数', index_info: { symbol: '000001.SH' }, rows: [indexBar] },
    expected: [
      {
        date: '2026-09-04',
        open: 3_942,
        high: 3_950.2,
        low: 3_920.4,
        close: 3_930.116,
        volume: 412_000_000,
        amount: 501_200_000_000,
        prevClose: 3_942.088,
      },
    ],
    empty: { symbol: '000001.SH', rows: [], source: 'none' },
    malformed: { rows: [indexBar, { ...indexBar, date: '2026-9-4' }, 42] },
    malformedDropped: 2,
  },
  {
    id: 'indexMinute',
    label: '指数分时',
    search: '?symbol=000001.SH',
    call: (service) => service.getIndexMinuteBars({ symbol: '000001.SS' }),
    valid: {
      symbol: '000001.SH',
      name: '上证指数',
      date: '2026-09-08',
      rows: [{ time: '09:31', close: 3_930.1, volume: 1_200 }],
    },
    expected: [{ time: '09:31', close: 3_930.1, volume: 1_200 }],
    empty: { symbol: '000001.SH', name: '上证指数', date: '2026-09-08', rows: [], source: 'none' },
    malformed: { rows: [{ time: '09:31', close: 3_930.1 }, null, 42] },
    malformedDropped: 2,
  },
  {
    id: 'stockLevels',
    label: '个股关键价位',
    search: '?symbol=600519.SH&days=120',
    call: (service) => service.getStockLevels({ symbol: A_SHARE_SYMBOL }),
    valid: levelsPayload,
    expected: parsedLevels,
    validWarning: '收盘 1309.79 · 指标曲线 2 日 · 当前价 1309.79 · 压力支撑: 上方 1400',
    empty: { levels: emptyLevels, close: null, summary: '无数据', symbol: '600519.SH', dates: [], series: {} },
    emptyWarning: '无数据',
    malformed: {
      levels: { sr: [levelGroups.sr[0], { value: '一千三', label: '坏点', type: 'sr', side: 'support', strength: 'strong' }], pivot: 42 },
      close: 1_300,
      summary: '摘要',
      dates: [],
    },
    malformedDropped: 2,
    malformedNote: '收盘 1300 · 摘要',
  },
  {
    id: 'financialStatus',
    label: '财务同步状态',
    search: '',
    call: (service) => service.getFinancialStatus(),
    valid: {
      available: true,
      tables: { metrics: { rows: 12, symbols: 3 }, income: { rows: 0, symbols: 0 } },
      last_sync: { metrics: '2026-08-24T19:03:38.293043+00:00' },
      syncing: false,
    },
    expected: [{ table: 'metrics', rows: 12, symbols: 3, lastSync: '2026-08-24T19:03:38.293043+00:00' }],
    validWarning: '上游尚未同步：income',
    // 本机实况：available 为真但五表都是 0 行——空结果，不是错误。
    empty: {
      available: true,
      tables: {
        metrics: { rows: 0, symbols: 0 },
        income: { rows: 0, symbols: 0 },
        balance_sheet: { rows: 0, symbols: 0 },
        cash_flow: { rows: 0, symbols: 0 },
        shares: { rows: 0, symbols: 0 },
      },
      last_sync: {},
      syncing: false,
    },
    emptyWarning: '上游尚未同步：metrics、income、balance_sheet、cash_flow、shares',
    malformed: {
      available: true,
      tables: { metrics: { rows: 12, symbols: 3 }, income: { rows: 'many' }, shares: 42 },
      syncing: true,
    },
    malformedDropped: 2,
    malformedNote: '上游尚未同步：income、shares · 上游正在同步',
  },
  {
    id: 'dimensionMembers',
    label: '维度成分穿透',
    path: '/api/ext-data/ext_gn_ths/dimension-members',
    search: `${dimensionSearch}&limit=1000`,
    call: (service) => service.getDimensionMembers({ field: CONCEPT_FIELD, value: CONCEPT_VALUE }),
    valid: {
      id: 'ext_gn_ths',
      label: '同花顺概念',
      date: '2026-09-05',
      field: CONCEPT_FIELD,
      value: CONCEPT_VALUE,
      total: 2,
      limit: 1_000,
      rows: [memberRow],
    },
    expected: [memberRow],
    validWarning: '快照日期 2026-09-05 · 共 2 只',
    empty: { id: 'ext_gn_ths', date: '2026-09-05', total: 0, limit: 1_000, rows: [] },
    emptyWarning: '快照日期 2026-09-05 · 共 0 只',
    malformed: { date: '2026-09-05', total: 3, limit: 1_000, rows: [memberRow, { name: '无代码' }, 42] },
    malformedDropped: 2,
    malformedNote: '快照日期 2026-09-05 · 共 3 只',
  },
  {
    id: 'dimensionIntraday',
    label: '维度成分分时',
    path: '/api/ext-data/ext_gn_ths/dimension-intraday',
    search: dimensionSearch,
    call: (service) => service.getDimensionIntraday({ field: CONCEPT_FIELD, value: CONCEPT_VALUE }),
    valid: {
      status: 'ok',
      date: '2026-09-04',
      basis: 'prev_close',
      member_count: 42,
      members_with_minute: 40,
      points: [
        { time: '09:31', sector: 0.0123, market: 0.004 },
        { time: '09:32', sector: null, market: 0.005 },
      ],
    },
    expected: [
      { time: '09:31', sector: 0.0123, market: 0.004 },
      { time: '09:32', sector: null, market: 0.005 },
    ],
    validWarning: '交易日 2026-09-04 · 基准 prev_close · 成分 42 只（有分钟数据 40 只）',
    empty: { status: 'no_data', reason: 'minute_missing', date: null, points: [] },
    emptyWarning: '上游未给出分时数据（no_data · minute_missing）',
    malformed: {
      status: 'ok',
      date: '2026-09-04',
      member_count: 2,
      points: [{ time: '09:31', sector: 0.01, market: 0.004 }, { time: '9:31' }, 42],
    },
    malformedDropped: 2,
    malformedNote: '交易日 2026-09-04 · 成分 2 只',
  },
  {
    id: 'instrumentSearch',
    label: '标的检索',
    search: '?q=payh&limit=20&asset_types=stock',
    call: (service) => service.searchInstruments({ keyword: 'payh' }),
    valid: { results: [{ symbol: '000001.SZ', name: '平安银行', code: '000001', asset_type: 'stock' }] },
    expected: [{ symbol: '000001.SZ', name: '平安银行', code: '000001', assetType: 'stock' }],
    empty: { results: [] },
    malformed: {
      results: [
        { symbol: '000001.SZ', name: '平安银行', code: '000001', asset_type: 'stock' },
        { symbol: '00700.HK', name: '腾讯控股' },
        { name: '缺代码' },
      ],
    },
    malformedDropped: 2,
  },
  {
    id: 'instrumentNames',
    label: '批量查名称',
    search: '',
    call: (service) => service.getInstrumentNames({ symbols: [A_SHARE_SYMBOL, '000001.SZ'] }),
    valid: { names: { '600519.SH': '贵州茅台', '000001.SZ': '平安银行' } },
    expected: [
      { symbol: '600519.SS', name: '贵州茅台' },
      { symbol: '000001.SZ', name: '平安银行' },
    ],
    empty: { names: {} },
    malformed: { names: { '600519.SH': '贵州茅台', '000001.SZ': null, '00700.HK': '腾讯控股' } },
    malformedDropped: 2,
  },
  // ── R2-A3：写侧配套只读 ──
  {
    id: 'alerts',
    label: '告警历史',
    search: '?days=7&limit=500',
    call: (service) => service.getAlerts(),
    valid: { alerts: [alertEvent], total: 1 },
    expected: [
      {
        ts: 1_787_598_585_775,
        ruleId: 'ladder_600000',
        ruleName: '封单监控',
        origin: 'ladder',
        type: '炸板预警',
        symbol: '600000.SS',
        name: '浦发银行',
        message: '炸板预警 · 封单 1,200 手 ≤ 5,000 手',
        price: 10.2,
        changePct: 0.0998,
        severity: 'warn',
      },
    ],
    empty: { alerts: [], total: 0 },
    // ts 缺席就无法删除这条记录，rule_id 缺席就不知道是谁触发的：两者都是必需字段。
    malformed: { alerts: [alertEvent, { rule_id: 'ladder_600000' }, { ts: 1_787_598_585_775 }] },
    malformedDropped: 2,
  },
  {
    id: 'customSignals',
    label: '自定义信号',
    search: '',
    call: (service) => service.listCustomSignals(),
    valid: { signals: [customSignal] },
    expected: [
      {
        id: 'csg_ma_cross',
        name: '均线金叉',
        kind: 'entry',
        enabled: true,
        conditions: [{ left: 'ma5', op: '>', right: 'field:ma20', leftDays: 0, rightDays: 0 }],
      },
    ],
    empty: { signals: [] },
    // 条件为空的信号永远不会命中，与缺 kind 的信号一样按非法记录丢弃。
    malformed: { signals: [customSignal, { ...customSignal, id: 'csg_empty', conditions: [] }, { id: 'csg_bad' }] },
    malformedDropped: 2,
  },
  {
    id: 'customSignalOptions',
    label: '信号字段选项',
    search: '',
    call: (service) => service.getCustomSignalOptions(),
    valid: signalOptionsPayload,
    expected: [
      { group: 'quote', key: 'amount', label: '成交额' },
      { group: 'ungrouped', key: 'rsi_14', label: '14 日 RSI' },
      { group: 'operators', key: '>', label: '>' },
      { group: 'kinds', key: 'entry', label: '入场' },
    ],
    validWarning: '信号条件最多回看 60 日',
    empty: { fields: [], groups: [], maxDays: 60, operators: [], kinds: [] },
    emptyWarning: '信号条件最多回看 60 日',
    malformed: {
      ...signalOptionsPayload,
      groups: [{ key: 'quote', label: '行情' }, signalOptionsPayload.groups[0]],
      fields: [{ label: '缺 key' }],
    },
    malformedDropped: 2,
    // 组缺 fields、字段缺 key 各丢一条；剩下的 quote 组字段、运算符与信号种类照常成记录。
    malformedKept: 3,
    malformedNote: '信号条件最多回看 60 日',
  },
  {
    id: 'strategies',
    label: '策略库',
    search: '?asset_type=stock&timeframe=1d',
    call: (service) => service.listStrategies(),
    valid: { strategies: [strategyPayload], load_errors: [] },
    expected: [parsedStrategy],
    empty: { strategies: [], load_errors: [] },
    malformed: { strategies: [strategyPayload, { id: 'no_name' }, 42] },
    malformedDropped: 2,
  },
  {
    id: 'strategyDetail',
    label: '策略详情',
    path: '/api/strategies/boll_breakout',
    search: '',
    call: (service) => service.getStrategyDetail({ strategyId: 'boll_breakout' }),
    valid: strategyPayload,
    expected: [parsedStrategy],
    // 详情没有「空」这一形状：策略不存在时上游回 404（走非 2xx 用例）；
    // 也没有 partial——单个对象要么解析成一条记录，要么整体作废成错误态。
  },
  {
    id: 'strategySource',
    label: '策略源码',
    path: '/api/strategies/boll_breakout/source',
    search: '',
    call: (service) => service.getStrategySource({ strategyId: 'boll_breakout' }),
    valid: { code: 'META = {"id": "boll_breakout"}\n', source: 'builtin' },
    expected: [{ code: 'META = {"id": "boll_breakout"}\n', source: 'builtin' }],
    // 源文件为空是有效的空结果（面板显示「无源码」），不是故障。
    empty: { code: '', source: 'custom' },
    // 超长源码整条作废但仍要说清丢了东西：0 条记录 + 1 条丢弃 = partial。
    malformed: { code: 'x'.repeat(200_001), source: 'custom' },
    malformedDropped: 1,
    malformedKept: 0,
  },
  {
    id: 'watchlist',
    label: '自选',
    search: '',
    call: (service) => service.getWatchlist(),
    valid: { symbols: [watchlistEntry] },
    expected: [
      {
        symbol: '300405.SZ',
        name: '科隆股份',
        note: '招商证券只读快照同步；不含数量/成本/盈亏',
        addedAt: '2026-08-24T03:53:45',
        groupIds: ['41cf78cccae747f9aeaaf2a9df7fb0c3'],
      },
    ],
    empty: { symbols: [] },
    malformed: { symbols: [watchlistEntry, { symbol: '00700.HK', name: '腾讯控股' }, { name: '缺代码' }] },
    malformedDropped: 2,
  },
  {
    id: 'watchlistEnriched',
    label: '自选行情',
    search: '',
    call: (service) => service.getWatchlistEnriched(),
    valid: { rows: [{ symbol: '300405.SZ', close: 5.85, change_pct: -0.0017, rsi_14: 57.78 }], as_of: '2026-09-05', elapsed_ms: 12 },
    expected: [{ symbol: '300405.SZ', close: 5.85, change_pct: -0.0017, rsi_14: 57.78 }],
    empty: { rows: [], as_of: '2026-09-05', elapsed_ms: 3 },
    malformed: { rows: [{ symbol: '300405.SZ', close: 5.85 }, '不是记录', 42] },
    malformedDropped: 2,
  },
  {
    id: 'watchlistGroups',
    label: '自选分组',
    search: '',
    call: (service) => service.getWatchlistGroups(),
    valid: { groups: [{ id: '41cf78cccae747f9aeaaf2a9df7fb0c3', name: '招商证券持仓（只读同步）', color: 'blue' }] },
    expected: [{ id: '41cf78cccae747f9aeaaf2a9df7fb0c3', name: '招商证券持仓（只读同步）', color: 'blue' }],
    empty: { groups: [] },
    malformed: { groups: [{ id: 'g1', name: '自选一组' }, { id: 'g2' }, { name: '缺 id' }] },
    malformedDropped: 2,
  },
  {
    id: 'watchlistOcrStatus',
    label: 'OCR 引擎状态',
    search: '',
    call: (service) => service.getOcrStatus(),
    valid: { provider: 'tesseract', available: true },
    expected: [{ provider: 'tesseract', available: true }],
    // 引擎没装是「上游可用但能力缺席」：空结果 + 注记，不是错误。
    empty: { provider: 'tesseract', available: false },
    emptyWarning: 'OCR 引擎「tesseract」不可用，自选截图导入暂不可用',
  },
  {
    id: 'recapReports',
    label: '复盘报告库',
    search: '',
    call: (service) => service.listRecapReports(),
    valid: { reports: [recapReport] },
    expected: [
      {
        id: 'mkr_1787598585775',
        asOf: '2026-08-24',
        content: '# 大盘复盘\n三大指数齐跌。',
        summary: '上-0.59%、深-2.13% | 情绪17(冰点)',
        emotionScore: 17,
        emotionLabel: '冰点',
        createdAt: '2026-08-25T03:09:45',
      },
    ],
    empty: { reports: [] },
    malformed: {
      reports: [recapReport, { ...recapReport, id: 'mkr_2', as_of: '2026-8-24' }, { ...recapReport, id: 'mkr_3', content: '' }],
    },
    malformedDropped: 2,
  },
  {
    id: 'stockReports',
    label: '个股报告库',
    search: '',
    call: (service) => service.listStockReports(),
    valid: { reports: [stockReport] },
    expected: [
      {
        id: 'sar_1787598585775',
        symbol: '600519.SS',
        name: '贵州茅台',
        content: '# 个股四维\n量价健康。',
        summary: '当前价 1309.79',
        close: 1_309.79,
        levels: [
          {
            category: 'sr',
            value: 1_302.17,
            label: '成交密集区(POC)',
            type: 'sr',
            side: 'support',
            strength: 'strong',
            rank: null,
          },
        ],
        createdAt: '2026-08-25T03:09:45',
      },
    ],
    empty: { reports: [] },
    malformed: {
      reports: [stockReport, { ...stockReport, id: 'sar_2', symbol: '00700.HK' }, { ...stockReport, id: 'sar_3', content: '' }],
    },
    malformedDropped: 2,
  },
  {
    id: 'financialReports',
    label: '财务报告库',
    search: '',
    call: (service) => service.listFinancialReports(),
    valid: { reports: [financialReport] },
    expected: [
      {
        id: 'afr_1787598585775',
        symbol: '600519.SS',
        name: '贵州茅台',
        content: '# 财务解读\n现金流稳健。',
        summary: '近 8 期',
        periods: 8,
        createdAt: '2026-08-25T03:09:45',
      },
    ],
    // 无财务权限时上游回 {"reports": []}：那是「没权限」的空结果，不是错误。
    empty: { reports: [] },
    malformed: { reports: [financialReport, { ...financialReport, id: 'afr_2', symbol: '600519' }, 42] },
    malformedDropped: 2,
  },
]

beforeEach(() => resetTspReadCache())

describe.each(readCases)('TSP 读契约 · $label', (readCase) => {
  const spec = TSP_READS[readCase.id]

  it('从核实过的上游路径解析正常响应', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse(readCase.valid))
    const result = await readCase.call(service)

    expect(result).toEqual({
      records: readCase.expected,
      fetchedAt: 1_000,
      source: spec.source,
      status: 'ok',
      dropped: 0,
      ...(readCase.validWarning === undefined ? {} : { warning: readCase.validWarning }),
    })
    const url = new URL(String(fetcher.mock.calls[0]?.[0]))
    expect(url.origin).toBe('http://127.0.0.1:3018')
    expect(url.pathname).toBe(readCase.path ?? spec.path)
    expect(url.search).toBe(readCase.search)
  })

  // 上游没有「空」这一形状的读（策略详情只会 404）跳过本形状，不造假 payload 凑数。
  it.runIf(readCase.empty !== undefined)('空上游响应产出 empty 而不是 error', async () => {
    const { service } = serviceWith(async () => jsonResponse(readCase.empty))
    expect(await readCase.call(service)).toEqual({
      records: [],
      fetchedAt: 1_000,
      source: spec.source,
      status: 'empty',
      dropped: 0,
      ...(readCase.emptyWarning === undefined ? {} : { warning: readCase.emptyWarning }),
    })
  })
  // 单对象读没有 partial：要么解析成一条记录，要么整体作废成错误态。
  it.runIf(readCase.malformed !== undefined)('部分非法记录产出 partial 且丢弃计数正确', async () => {
    const { service } = serviceWith(async () => jsonResponse(readCase.malformed))
    const result = await readCase.call(service)

    expect(result.status).toBe('partial')
    expect(result.dropped).toBe(readCase.malformedDropped)
    expect(result.records).toHaveLength(readCase.malformedKept ?? 1)
    const droppedWarning = `已丢弃 ${readCase.malformedDropped} 条非法${spec.recordLabel}记录`
    expect(result.warning).toBe(
      readCase.malformedNote === undefined ? droppedWarning : `${droppedWarning}；${readCase.malformedNote}`,
    )
    expect(result.fetchedAt).toBe(1_000)
  })

  it('上游非 2xx 产出脱敏错误态且不缓存', async () => {
    const { fetcher, service } = serviceWith(async () => new Response('database_password=upstream-secret', { status: 500 }))
    const first = await readCase.call(service)
    const second = await readCase.call(service)

    expect(first).toEqual({
      records: [],
      fetchedAt: null,
      source: spec.source,
      status: 'error',
      dropped: 0,
      error: 'TSP 接口返回 HTTP 500',
    })
    expect(second.status).toBe('error')
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(first)).not.toContain('upstream-secret')
  })

  it('超时产出超时错误态且不缓存', async () => {
    const { fetcher, service } = serviceWith(async () => {
      throw timeoutError()
    })
    const first = await readCase.call(service)
    const second = await readCase.call(service)

    expect(first).toMatchObject({ records: [], fetchedAt: null, status: 'error', error: 'TSP 接口请求超时' })
    expect(second.status).toBe('error')
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(first)).not.toContain('10.1.2.3')
    expect(JSON.stringify(first)).not.toContain('/internal/socket')
  })

  it('上游返回非集合形状产出错误态', async () => {
    const { service } = serviceWith(async () => jsonResponse({ detail: 'Field required' }))
    expect(await readCase.call(service)).toMatchObject({ status: 'error', error: 'TSP 接口返回格式无效', fetchedAt: null })
  })

  it('成功结果在 TTL 内命中缓存、到期后重取', async () => {
    let clock = 1_000
    const fetcher = vi.fn<FetchMock>(async () => jsonResponse(readCase.valid))
    const service = new DataManagementService({ fetcher, now: () => clock })

    const first = await readCase.call(service)
    clock = 1_000 + spec.ttlMs - 1
    const cached = await readCase.call(service)
    clock = 1_000 + spec.ttlMs
    const refreshed = await readCase.call(service)

    expect(cached.fetchedAt).toBe(first.fetchedAt)
    expect(refreshed.fetchedAt).toBe(1_000 + spec.ttlMs)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})

describe('TSP 读的 A 股门控与参数校验', () => {
  const symbolReads: Array<{ label: string; call: (service: DataManagementService, symbol: string) => Promise<unknown> }> = [
    { label: '日线', call: (service, symbol) => service.getDailyBars({ symbol }) },
    { label: '分钟', call: (service, symbol) => service.getMinuteBars({ symbol }) },
    { label: '财务', call: (service, symbol) => service.getFinancials({ symbol }) },
  ]

  for (const { label, call } of symbolReads) {
    it(`${label}读在非 A 股交易品种上拒绝且不访问上游`, async () => {
      const { fetcher, service } = serviceWith(async () => jsonResponse({ rows: [] }))
      for (const symbol of ['00700.HK', 'AAPL', '600519', '']) {
        await expect(call(service, symbol)).rejects.toThrow('A 股交易品种代码无效')
      }
      expect(fetcher).not.toHaveBeenCalled()
    })
  }

  it('拒绝越界或非法参数且不访问上游', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ rows: [] }))

    await expect(service.getDailyBars({ symbol: A_SHARE_SYMBOL, days: 9 })).rejects.toThrow('日线天数范围无效')
    await expect(service.getDailyBars({ symbol: A_SHARE_SYMBOL, days: 2_001 })).rejects.toThrow('日线天数范围无效')
    await expect(service.getDailyBars({ symbol: A_SHARE_SYMBOL, startDate: '2026-8-1' })).rejects.toThrow('起始日期无效')
    await expect(service.getMinuteBars({ symbol: A_SHARE_SYMBOL, date: '20260904' })).rejects.toThrow('交易日期无效')
    await expect(service.getFinancials({ symbol: A_SHARE_SYMBOL, table: 'pnl' as 'metrics' })).rejects.toThrow('财务数据表无效')
    await expect(service.getRotationMatrix({ days: 60 })).rejects.toThrow('轮动回看天数范围无效')
    await expect(service.getRotationMatrix({ kind: 'sector' as 'concept' })).rejects.toThrow('轮动维度无效')
    await expect(service.runScreenerStrategy({ strategy: 'bad strategy' })).rejects.toThrow('选股策略标识无效')
    await expect(service.runScreenerConditions({ conditions: [] })).rejects.toThrow('自定义选股条件无效')
    await expect(service.runScreenerConditions({ conditions: ['close > ma20\n注入'] })).rejects.toThrow('自定义选股条件无效')
    await expect(service.getLimitUpLadder({ asOf: '2026-8-1' })).rejects.toThrow('交易日期无效')
    await expect(service.getLimitUpLadder({ direction: 'sideways' as 'up' })).rejects.toThrow('梯队方向无效')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('内置策略与自定义条件都走上游 POST 并按 TSP 的请求体字段发送', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ rows: [] }))
    await service.runScreenerStrategy({ strategy: 'boll_breakout', asOf: '2026-09-04' })
    await service.runScreenerConditions({ conditions: ['  close > ma20  '], limit: 50, orderBy: 'score' })

    const [presetInput, presetInit] = fetcher.mock.calls[0]!
    expect(new URL(String(presetInput)).pathname).toBe('/api/screener/run_preset')
    expect(presetInit?.method).toBe('POST')
    expect(JSON.parse(String(presetInit?.body))).toEqual({
      strategy_id: 'boll_breakout',
      asset_type: 'stock',
      as_of: '2026-09-04',
    })

    const [customInput, customInit] = fetcher.mock.calls[1]!
    expect(new URL(String(customInput)).pathname).toBe('/api/screener/run')
    expect(customInit?.method).toBe('POST')
    expect(JSON.parse(String(customInit?.body))).toEqual({
      conditions: ['close > ma20'],
      limit: 50,
      order_by: 'score',
    })
  })

  it('行业层级只在行业维度上传给上游', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ dates: [], columns: {} }))
    await service.getRotationMatrix({ kind: 'industry', days: 20, level: 2 })
    await service.getRotationMatrix({ kind: 'concept', days: 20, level: 2 })

    expect(new URL(String(fetcher.mock.calls[0]?.[0])).search).toBe('?days=20&kind=industry&level=2')
    expect(new URL(String(fetcher.mock.calls[1]?.[0])).search).toBe('?days=20&kind=concept')
  })

  it('按参数隔离缓存，不同交易品种各自读一次上游', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ rows: [] }))
    await service.getDailyBars({ symbol: A_SHARE_SYMBOL })
    await service.getDailyBars({ symbol: A_SHARE_SYMBOL })
    await service.getDailyBars({ symbol: '000001.SZ' })

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(new URL(String(fetcher.mock.calls[1]?.[0])).search).toBe('?symbol=000001.SZ&days=120')
  })

  it('概念成分读固定在 TSP 实例侧的数据集与概念列上，不接受调用方参数', async () => {
    const { fetcher, service } = serviceWith(async () =>
      jsonResponse({ rows: [{ symbol: '600519.SH', name: '贵州茅台', 所属概念: '白酒;消费', concept_names: '不该被读' }] }),
    )
    const result = await service.getConcepts()

    expect(result.records).toEqual([{ symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒', '消费'] }])
    const url = new URL(String(fetcher.mock.calls[0]?.[0]))
    expect(url.pathname).toBe('/api/ext-data/ext_gn_ths/rows')
    expect(url.search).toBe('?limit=8000')
  })

  it('涨停梯队按交易日与方向读取', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ tiers: [] }))
    await service.getLimitUpLadder({ asOf: '2026-08-24', direction: 'down' })

    expect(new URL(String(fetcher.mock.calls[0]?.[0])).search).toBe('?direction=down&as_of=2026-08-24')
  })
})

describe('复盘类读的 state → 四态映射', () => {
  const recapReads: Array<{ label: string; call: (service: DataManagementService) => Promise<TspResult<unknown>> }> = [
    { label: '龙虎榜', call: (service) => service.getDragonTiger() },
    { label: '盘前风向标', call: (service) => service.getAuctionBenchmark() },
  ]

  for (const { label, call } of recapReads) {
    it(`${label}：未配数据源是空结果而不是故障`, async () => {
      const { service } = serviceWith(async () => jsonResponse({ state: 'source_unavailable' }))
      const result = await call(service)

      expect(result.status).toBe('empty')
      expect(result.error).toBeUndefined()
      expect(result.warning).toBe('上游未配置该数据源，本读无数据可给')
    })

    it(`${label}：当日无数据是空结果而不是故障`, async () => {
      const { service } = serviceWith(async () => jsonResponse({ state: 'no_data', message: 'FuyaoError: 1002' }))
      const result = await call(service)

      expect(result.status).toBe('empty')
      expect(result.error).toBeUndefined()
      expect(result.warning).toBe('上游当日没有可用数据')
      // 上游异常文本不外泄。
      expect(JSON.stringify(result)).not.toContain('FuyaoError')
    })
  }

  it('龙虎榜回退上一交易日仍是 ok，注记给出实际日期与请求日', async () => {
    const { service } = serviceWith(async () =>
      jsonResponse({
        state: 'fallback_prev',
        requested_date: '2026-09-07',
        trade_date: '2026-09-05',
        ...dragonTigerBoards,
      }),
    )
    const result = await service.getDragonTiger()

    expect(result.status).toBe('ok')
    expect(result.records).toEqual(parsedDragonTiger)
    expect(result.warning).toBe('上游已回退到 2026-09-05 的数据（请求日 2026-09-07）')
  })

  it('盘前风向标回退上一交易日仍是 ok 且注记非空', async () => {
    const { service } = serviceWith(async () =>
      jsonResponse({
        state: 'fallback_prev',
        requested_date: '2026-09-07',
        trade_date: '2026-09-05',
        count: 1,
        items: [auctionItem],
      }),
    )
    const result = await service.getAuctionBenchmark()

    expect(result.status).toBe('ok')
    expect(result.records).toHaveLength(1)
    expect(result.warning).toBe('上游已回退到 2026-09-05 的数据（请求日 2026-09-07）')
  })

  it('未知 state 说明响应形状不对，产出错误态', async () => {
    const { service } = serviceWith(async () => jsonResponse({ state: 'partially_ok', all: dragonTigerBoards.all }))

    expect(await service.getDragonTiger()).toMatchObject({ status: 'error', error: 'TSP 接口返回格式无效' })
  })
})

describe('市场级读的嵌套数据保留', () => {
  it('情绪周期段保留段内主导主线列表', async () => {
    const { service } = serviceWith(async () => jsonResponse({ segments: [phaseSegment], total: 1 }))
    const [segment] = (await service.getRegimePhases()).records

    expect(segment?.topMainlines).toEqual([
      { member: '车联网(车路协同)', top5Days: 2, scoreSum: 139.5, maxBoards: 2, leaderSymbol: '002104.SZ' },
    ])
  })

  it('主线读同时保留每日排行、领跑者与成分口径自述', async () => {
    const { service } = serviceWith(async () =>
      jsonResponse({ rows: [mainlineRow], leaders: [mainlineLeader], membership_note: MEMBERSHIP_NOTE, filter: {} }),
    )
    const result = await service.getRegimeMainline()

    expect(result.records.filter((record) => record.section === 'daily')).toEqual([{ section: 'daily', row: mainlineRow }])
    expect(result.records.filter((record) => record.section === 'leader')).toEqual([
      { section: 'leader', leader: mainlineLeader },
    ])
    expect(result.warning).toBe(MEMBERSHIP_NOTE)
  })

  it('龙虎榜三榜各自的名单都在，不互相覆盖', async () => {
    const { service } = serviceWith(async () => jsonResponse({ state: 'ok', trade_date: '2026-09-05', ...dragonTigerBoards }))
    const result = await service.getDragonTiger()

    expect(result.records.map(({ board }) => board)).toEqual(['all', 'org', 'hot_money'])
    expect(result.records.map(({ stockItems }) => stockItems.length)).toEqual([1, 1, 0])
    expect(result.records.map(({ hotMoneyItems }) => hotMoneyItems.length)).toEqual([0, 0, 1])
  })

  it('机构榜的 institution 拼写与源码的 org 键等价', async () => {
    const { service } = serviceWith(async () =>
      jsonResponse({ state: 'ok', trade_date: '2026-09-05', institution: dragonTigerBoards.org }),
    )
    const result = await service.getDragonTiger()

    expect(result.records).toEqual([parsedDragonTiger[1]])
  })

  it('盘前风向标未叠加收益的 raw_items 容器同样接受', async () => {
    const { service } = serviceWith(async () =>
      jsonResponse({ state: 'ok', trade_date: '2026-09-05', count: 1, raw_items: [auctionItem] }),
    )
    const [item] = (await service.getAuctionBenchmark()).records

    expect(item).toMatchObject({ symbol: '600519.SS', day0Oc: 0.012, day0Pct: 0.02, d1Pct: null })
  })

  it('看板聚合按子块建记录，三块都在且形状各自保留', async () => {
    const { service } = serviceWith(async () => jsonResponse(overviewPayload))
    const result = await service.getMarketOverview()

    expect(result.records.map((record) => record.block)).toEqual(['quoteStatus', 'index', 'breadth'])
    expect(result.records).toEqual([
      { block: 'quoteStatus', quoteStatus: overviewPayload.quote_status },
      { block: 'index', index: overviewPayload.indices[0] },
      { block: 'breadth', breadth: overviewPayload.breadth },
    ])
  })

  it('异动总览保留规则的嵌套阈值与计数块', async () => {
    const { service } = serviceWith(async () =>
      jsonResponse({
        counts: { triggered: 2, edge: 3, watch: 9 },
        rules: [{ board: '创业板', st: true, thresholds: { '3d': { up: 0.3, down: 0.3 } }, note: '3日±30%' }],
        rows: [],
      }),
    )
    const result = await service.getAbnormalOverview()

    expect(result.records).toEqual([
      { section: 'counts', counts: { triggered: 2, edge: 3, watch: 9 } },
      { section: 'rule', board: '创业板', st: true, thresholds: { '3d': { up: 0.3, down: 0.3 } }, note: '3日±30%' },
    ])
  })

  it('盘中异动按上游的信号优先级行序透传，不重排', async () => {
    const rows = [
      { symbol: '000002.SZ', signal: 'limit_up', priority: 1 },
      { symbol: '600000.SH', signal: 'broken_limit', priority: 2 },
      { symbol: '000001.SZ', signal: 'volume_spike', priority: 7 },
    ]
    const { service } = serviceWith(async () => jsonResponse({ cache_date: '2026-09-07', counts: {}, rows }))

    expect((await service.getAbnormalIntraday()).records).toEqual(rows)
  })

  it('指数实时行情的 name 为 null 只丢该字段，不丢整行', async () => {
    const { service } = serviceWith(async () =>
      jsonResponse({ rows: [{ symbol: '000001.SH', name: null, last_price: 3_930.116 }], count: 1 }),
    )
    const result = await service.getIntradayIndices()

    expect(result.status).toBe('ok')
    expect(result.dropped).toBe(0)
    expect(result.records).toEqual([{ symbol: '000001.SH', last_price: 3_930.116 }])
  })
})

describe('市场级读的参数校验与门控', () => {
  it('拒绝越界或非法参数且不访问上游', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ rows: [] }))

    await expect(service.getAbnormalIntraday({ limit: 0 })).rejects.toThrow('异动数量范围无效')
    await expect(service.getAbnormalIntraday({ limit: 2_001 })).rejects.toThrow('异动数量范围无效')
    await expect(service.getAbnormalOverview({ minCloseness: 1.5 })).rejects.toThrow('异动接近度范围无效')
    await expect(service.getAbnormalOverview({ minCloseness: Number.NaN })).rejects.toThrow('异动接近度范围无效')
    await expect(service.getRegimeHistory({ start: '2026-9-1' })).rejects.toThrow('起始日期无效')
    await expect(service.getRegimeHistory({ limit: 1_001 })).rejects.toThrow('环境历史天数范围无效')
    await expect(service.getRegimeStates({ days: 0 })).rejects.toThrow('状态分布天数范围无效')
    await expect(service.getRegimePhases({ end: '20260907' })).rejects.toThrow('截止日期无效')
    await expect(service.getRegimeMainline({ kind: 'sector' as 'concept' })).rejects.toThrow('主线维度无效')
    await expect(service.getRegimeMainline({ top: 31 })).rejects.toThrow('主线名次范围无效')
    await expect(service.getDragonTiger({ date: '20260905' })).rejects.toThrow('交易日期无效')
    await expect(service.getAuctionBenchmark({ date: '2026/09/05' })).rejects.toThrow('交易日期无效')
    await expect(service.getMarketOverview({ asOf: '2026-9-5' })).rejects.toThrow('截止日期无效')
    await expect(service.getIntradayIndices({ symbols: [] })).rejects.toThrow('指数代码列表无效')
    await expect(service.getIndexDailyBars({ symbol: '000001.SS', limit: 9 })).rejects.toThrow('指数日线天数范围无效')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('指数读同样走 A 股门控，非 A 股代码不访问上游', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ rows: [] }))

    for (const symbol of ['00700.HK', 'AAPL', '000001', '']) {
      await expect(service.getIndexDailyBars({ symbol })).rejects.toThrow('A 股交易品种代码无效')
      await expect(service.getIndexMinuteBars({ symbol })).rejects.toThrow('A 股交易品种代码无效')
      await expect(service.getIntradayIndices({ symbols: [symbol] })).rejects.toThrow('A 股交易品种代码无效')
    }
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('指数行情按代码列表读，沪市代码转成 TSP 后缀', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ rows: [] }))
    await service.getIntradayIndices({ symbols: ['000001.SS', '399001.SZ'] })

    const url = new URL(String(fetcher.mock.calls[0]?.[0]))
    expect(url.pathname).toBe('/api/intraday/indices')
    expect(url.searchParams.get('symbols')).toBe('000001.SH,399001.SZ')
  })

  it('指数日线用 limit 而不是 days，日期区间照常追加', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ rows: [] }))
    await service.getIndexDailyBars({ symbol: '000001.SS', limit: 200, startDate: '2026-01-05', endDate: '2026-09-04' })

    const url = new URL(String(fetcher.mock.calls[0]?.[0]))
    expect(url.search).toBe('?symbol=000001.SH&limit=200&start_date=2026-01-05&end_date=2026-09-04')
    expect(url.searchParams.has('days')).toBe(false)
  })
})

describe('个股维度读的形状、门控与参数校验', () => {
  it('关键价位保留 11 个类别分组，category 取自分组键，枢轴位的名次不丢', async () => {
    const { service } = serviceWith(async () =>
      jsonResponse({
        levels: {
          sr: [{ value: 1_302.17, label: '成交密集区(POC)', type: 'sr', side: 'support', strength: 'strong' }],
          pivot: [{ value: 1_297.97, label: '枢轴位 P', type: 'pivot', side: 'neutral', strength: 'strong', rank: 0 }],
          ...Object.fromEntries(
            LEVEL_CATEGORIES.slice(2).map((category) => [
              category,
              [{ value: 1_400, label: `${category} 位`, type: category, side: 'resistance', strength: 'weak' }],
            ]),
          ),
        },
        close: 1_309.79,
        summary: '当前价 1309.79',
        dates: [],
        series: {},
      }),
    )
    const result = await service.getStockLevels({ symbol: A_SHARE_SYMBOL })

    expect(result.status).toBe('ok')
    expect(result.records.map(({ category }) => category)).toEqual([...LEVEL_CATEGORIES])
    expect(result.records[0]).toEqual({
      category: 'sr',
      value: 1_302.17,
      label: '成交密集区(POC)',
      type: 'sr',
      side: 'support',
      strength: 'strong',
      rank: null,
    })
    expect(result.records[1]).toMatchObject({ category: 'pivot', side: 'neutral', rank: 0 })
  })

  it('指标曲线里的 null 是预热期，不丢行也不计丢弃数', async () => {
    const { service } = serviceWith(async () => jsonResponse(levelsPayload))
    const result = await service.getStockLevels({ symbol: A_SHARE_SYMBOL })

    expect(result.dropped).toBe(0)
    expect(result.status).toBe('ok')
    expect(result.records).toHaveLength(LEVEL_CATEGORIES.length)
  })

  it('财务同步状态：没有财务权限同样是空结果，注记说清原因', async () => {
    const { service } = serviceWith(async () => jsonResponse({ available: false, tables: {} }))
    const result = await service.getFinancialStatus()

    expect(result.status).toBe('empty')
    expect(result.error).toBeUndefined()
    expect(result.warning).toBe('上游未开通财务数据权限')
  })

  it('维度成分：字段名不合法时透出上游说明，且错误态不进缓存', async () => {
    const { fetcher, service } = serviceWith(
      async () => new Response(JSON.stringify({ detail: "字段 '不存在的列' 不存在" }), { status: 400 }),
    )
    const first = await service.getDimensionMembers({ field: '不存在的列', value: CONCEPT_VALUE })
    const second = await service.getDimensionMembers({ field: '不存在的列', value: CONCEPT_VALUE })

    expect(first).toMatchObject({
      status: 'error',
      fetchedAt: null,
      error: "TSP 接口返回 HTTP 400：字段 '不存在的列' 不存在",
    })
    expect(second.status).toBe('error')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('上游说明里带内部路径时不透出，只回状态码', async () => {
    const { service } = serviceWith(
      async () => new Response(JSON.stringify({ detail: '/srv/tickflow/data/ext/ext_gn_ths.parquet 打不开' }), { status: 400 }),
    )
    const result = await service.getDimensionMembers({ field: CONCEPT_FIELD, value: CONCEPT_VALUE })

    expect(result.error).toBe('TSP 接口返回 HTTP 400')
    expect(JSON.stringify(result)).not.toContain('/srv/tickflow')
  })

  it('批量查名称给上游发的是裸数组请求体，不是对象', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ names: {} }))
    await service.getInstrumentNames({ symbols: [A_SHARE_SYMBOL, '000001.SZ'] })

    const [input, init] = fetcher.mock.calls[0]!
    expect(new URL(String(input)).pathname).toBe('/api/kline/instruments/names')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual(['600519.SH', '000001.SZ'])
  })

  it('检索按关键词、数量与资产类型拼参数', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ results: [] }))
    await service.searchInstruments({ keyword: ' 平安 ', limit: 5, assetTypes: ['stock', 'etf'] })

    expect(new URL(String(fetcher.mock.calls[0]?.[0])).search).toBe(
      `?q=${encodeURIComponent('平安')}&limit=5&asset_types=stock%2Cetf`,
    )
  })

  it('拒绝越界或非法参数且不访问上游', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ rows: [] }))

    await expect(service.getStockLevels({ symbol: A_SHARE_SYMBOL, days: 29 })).rejects.toThrow('价位样本天数范围无效')
    await expect(service.getStockLevels({ symbol: A_SHARE_SYMBOL, days: 501 })).rejects.toThrow('价位样本天数范围无效')
    await expect(service.getDimensionMembers({ field: '', value: CONCEPT_VALUE })).rejects.toThrow('扩展字段名无效')
    await expect(service.getDimensionMembers({ field: CONCEPT_FIELD, value: '白酒\n注入' })).rejects.toThrow('扩展字段值无效')
    await expect(
      service.getDimensionMembers({ configId: '../etc', field: CONCEPT_FIELD, value: CONCEPT_VALUE }),
    ).rejects.toThrow('扩展数据集标识无效')
    await expect(service.getDimensionMembers({ field: CONCEPT_FIELD, value: CONCEPT_VALUE, limit: 10_001 })).rejects.toThrow(
      '成分数量范围无效',
    )
    await expect(service.getDimensionIntraday({ field: CONCEPT_FIELD, value: CONCEPT_VALUE, date: '2026-9-4' })).rejects.toThrow(
      '快照日期无效',
    )
    await expect(service.searchInstruments({ keyword: '   ' })).rejects.toThrow('检索关键词无效')
    await expect(service.searchInstruments({ keyword: 'x'.repeat(51) })).rejects.toThrow('检索关键词无效')
    await expect(service.searchInstruments({ keyword: 'payh', limit: 51 })).rejects.toThrow('检索结果数量范围无效')
    await expect(service.searchInstruments({ keyword: 'payh', assetTypes: [] })).rejects.toThrow('标的类型列表无效')
    await expect(service.getInstrumentNames({ symbols: [] })).rejects.toThrow('标的代码列表无效')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('个股维度读同样走 A 股门控，非 A 股代码不访问上游', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ levels: {} }))

    for (const symbol of ['00700.HK', 'AAPL', '600519', '']) {
      await expect(service.getStockLevels({ symbol })).rejects.toThrow('A 股交易品种代码无效')
      await expect(service.getInstrumentNames({ symbols: [symbol] })).rejects.toThrow('A 股交易品种代码无效')
    }
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('写侧配套只读的专项行为', () => {
  it('策略库的加载失败数进注记，策略列表本身照常返回', async () => {
    const { service } = serviceWith(async () =>
      jsonResponse({ strategies: [strategyPayload], load_errors: ['custom_a.py: SyntaxError', 'ai_b.py: 重复 id'] }),
    )
    const result = await service.listStrategies()

    expect(result.status).toBe('ok')
    expect(result.records).toHaveLength(1)
    expect(result.warning).toBe('上游有 2 个策略文件加载失败')
  })

  it('告警按回看天数、数量、来源与类型拼参数', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ alerts: [], total: 0 }))
    await service.getAlerts({ days: 3, limit: 50, origin: 'ladder', type: '炸板预警' })

    const url = new URL(String(fetcher.mock.calls[0]?.[0]))
    expect(url.pathname).toBe('/api/alerts')
    expect(url.searchParams.get('days')).toBe('3')
    expect(url.searchParams.get('limit')).toBe('50')
    expect(url.searchParams.get('source')).toBe('ladder')
    expect(url.searchParams.get('type')).toBe('炸板预警')
  })

  it('拒绝越界的告警与策略参数且不访问上游', async () => {
    const { fetcher, service } = serviceWith(async () => jsonResponse({ alerts: [] }))

    await expect(service.getAlerts({ days: 91 })).rejects.toThrow('告警回看天数范围无效')
    await expect(service.getAlerts({ limit: 5_001 })).rejects.toThrow('告警数量范围无效')
    await expect(service.getStrategyDetail({ strategyId: '../etc/passwd' })).rejects.toThrow('策略标识无效')
    await expect(service.getStrategySource({ strategyId: '' })).rejects.toThrow('策略标识无效')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('报告正文整段保留，不做截断', async () => {
    const content = `# 复盘\n${'长正文'.repeat(5_000)}`
    const { service } = serviceWith(async () => jsonResponse({ reports: [{ ...recapReport, content }] }))
    const [report] = (await service.listRecapReports()).records

    expect(report?.content).toBe(content)
  })

  it('告警的板块类记录没有交易品种也照常保留', async () => {
    const { service } = serviceWith(async () =>
      jsonResponse({ alerts: [{ ts: 1_787_598_585_775, rule_id: 'sector_1', message: '板块异动', symbol: null }] }),
    )
    const result = await service.getAlerts()

    expect(result.status).toBe('ok')
    expect(result.records[0]).toEqual({ ts: 1_787_598_585_775, ruleId: 'sector_1', message: '板块异动' })
  })
})
