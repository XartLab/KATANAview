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

type ReadCase = {
  id: TspReadId
  label: string
  search: string
  path?: string
  call: (service: DataManagementService) => Promise<TspResult<unknown>>
  valid: unknown
  expected: unknown[]
  empty: unknown
  malformed: unknown
  malformedDropped: number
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
    })
    const url = new URL(String(fetcher.mock.calls[0]?.[0]))
    expect(url.origin).toBe('http://127.0.0.1:3018')
    expect(url.pathname).toBe(readCase.path ?? spec.path)
    expect(url.search).toBe(readCase.search)
  })

  it('空上游响应产出 empty 而不是 error', async () => {
    const { service } = serviceWith(async () => jsonResponse(readCase.empty))
    expect(await readCase.call(service)).toEqual({
      records: [],
      fetchedAt: 1_000,
      source: spec.source,
      status: 'empty',
      dropped: 0,
    })
  })

  it('部分非法记录产出 partial 且丢弃计数正确', async () => {
    const { service } = serviceWith(async () => jsonResponse(readCase.malformed))
    const result = await readCase.call(service)

    expect(result.status).toBe('partial')
    expect(result.dropped).toBe(readCase.malformedDropped)
    expect(result.records).toHaveLength(1)
    expect(result.warning).toBe(`已丢弃 ${readCase.malformedDropped} 条非法${spec.recordLabel}记录`)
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
