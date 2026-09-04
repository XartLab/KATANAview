import { describe, expect, it } from 'vitest'
import {
  dataClearConfirmation,
  mutationHasSameOrigin,
  parseDataAction,
  sanitizePreferences,
  toUpstreamAction,
  type DataAction,
  type UpstreamAction,
} from './data-management'

describe('parseDataAction', () => {
  it('解析无参数操作并忽略输入对象中的额外字段', () => {
    expect(parseDataAction({ type: 'sync', ignored: true })).toEqual({ type: 'sync' })
    expect(parseDataAction({ type: 'rebuildEnriched' })).toEqual({ type: 'rebuildEnriched' })
    expect(parseDataAction({ type: 'refreshCache' })).toEqual({ type: 'refreshCache' })
  })

  it('只接受真实存在且不晚于今天的 ISO 日期', () => {
    expect(parseDataAction({ type: 'repairDaily', startDate: '2024-02-29' })).toEqual({
      type: 'repairDaily',
      startDate: '2024-02-29',
    })

    for (const startDate of ['2024-2-29', '2023-02-29', '2024-04-31', '2024-13-01', 'not-a-date']) {
      expect(() => parseDataAction({ type: 'repairDaily', startDate })).toThrow('起始日期必须是有效的 YYYY-MM-DD 日期')
    }
    expect(() => parseDataAction({ type: 'repairDaily', startDate: '9999-12-31' })).toThrow('起始日期不能晚于今天')
  })

  it('按月和按年分别执行扩展范围边界', () => {
    expect(parseDataAction({ type: 'extendHistory', value: 1, unit: 'month' })).toEqual({
      type: 'extendHistory',
      value: 1,
      unit: 'month',
    })
    expect(parseDataAction({ type: 'extendHistory', value: 36, unit: 'month' })).toEqual({
      type: 'extendHistory',
      value: 36,
      unit: 'month',
    })
    expect(parseDataAction({ type: 'extendHistory', value: 10, unit: 'year' })).toEqual({
      type: 'extendHistory',
      value: 10,
      unit: 'year',
    })

    for (const value of [0, 1.5, 37]) {
      expect(() => parseDataAction({ type: 'extendHistory', value, unit: 'month' })).toThrow('扩展范围必须是 1 到 36 的整数')
    }
    expect(() => parseDataAction({ type: 'extendHistory', value: 11, unit: 'year' })).toThrow('扩展范围必须是 1 到 10 的整数')
    expect(() => parseDataAction({ type: 'extendHistory', value: 1, unit: 'week' })).toThrow('扩展单位无效')
  })

  it('要求清除确认短语完全匹配', () => {
    expect(parseDataAction({ type: 'clearData', confirmation: dataClearConfirmation })).toEqual({
      type: 'clearData',
      confirmation: dataClearConfirmation,
    })

    for (const confirmation of ['', 'clear local market data', ` ${dataClearConfirmation}`, `${dataClearConfirmation} `]) {
      expect(() => parseDataAction({ type: 'clearData', confirmation })).toThrow('清除确认短语不匹配')
    }
  })

  it('端点只接受登记表使用的 HTTPS origin 并忽略客户端 rounds', () => {
    expect(parseDataAction({ type: 'testEndpoint', url: 'https://quotes.example.com/', rounds: 10 })).toEqual({
      type: 'testEndpoint',
      url: 'https://quotes.example.com',
    })

    for (const url of [
      'http://quotes.example.com',
      'quotes.example.com',
      'https://',
      ' https://quotes.example.com',
      'https://user:secret@quotes.example.com',
      'https://quotes.example.com/v1',
      'https://quotes.example.com?token=secret',
      'https://quotes.example.com/#fragment',
    ]) {
      expect(() => parseDataAction({ type: 'testEndpoint', url })).toThrow('端点必须是已登记的 HTTPS 地址')
    }
  })

  it('校验数值、调度和拉取开关范围', () => {
    expect(parseDataAction({ type: 'setQuoteInterval', interval: 0.5 })).toEqual({ type: 'setQuoteInterval', interval: 0.5 })
    expect(parseDataAction({ type: 'setQuoteInterval', interval: 60 })).toEqual({ type: 'setQuoteInterval', interval: 60 })
    expect(() => parseDataAction({ type: 'setQuoteInterval', interval: 0.49 })).toThrow('轮询间隔必须在 0.5 到 60 秒之间')
    expect(() => parseDataAction({ type: 'setQuoteInterval', interval: Number.POSITIVE_INFINITY })).toThrow(
      '轮询间隔必须在 0.5 到 60 秒之间',
    )

    expect(parseDataAction({ type: 'setSchedule', schedule: 'pipeline', hour: 0, minute: 59 })).toEqual({
      type: 'setSchedule',
      schedule: 'pipeline',
      hour: 0,
      minute: 59,
    })
    expect(() => parseDataAction({ type: 'setSchedule', schedule: 'pipeline', hour: 24, minute: 0 })).toThrow('小时必须是 0 到 23 的整数')
    expect(() => parseDataAction({ type: 'setSchedule', schedule: 'instruments', hour: 0, minute: 60 })).toThrow(
      '分钟必须是 0 到 59 的整数',
    )

    expect(parseDataAction({ type: 'setPullTypes', aShare: true, index: false, etf: true })).toEqual({
      type: 'setPullTypes',
      aShare: true,
      index: false,
      etf: true,
    })
    expect(() => parseDataAction({ type: 'setPullTypes', aShare: false, index: false, etf: true })).toThrow('A 股基础数据不能关闭')
  })

  it('扩展数据 id 仅接受限定长度的安全路径片段', () => {
    for (const id of ['northbound-flow', 'vendor_2', 'A1', 'x'.repeat(80)]) {
      expect(parseDataAction({ type: 'runExtension', id })).toEqual({ type: 'runExtension', id })
    }

    for (const id of ['', '../secret', 'vendor/name', 'vendor.name', 'x'.repeat(81), '含中文']) {
      expect(() => parseDataAction({ type: 'runExtension', id })).toThrow('扩展数据标识无效')
    }
  })


  it('校验分钟线、指数和批处理动作边界', () => {
    expect(parseDataAction({ type: 'setMinuteSync', enabled: true, days: 5, segmentDays: 20 })).toEqual({
      type: 'setMinuteSync',
      enabled: true,
      days: 5,
      segmentDays: 20,
    })
    expect(parseDataAction({ type: 'syncMinute', days: 40, extend: true })).toEqual({
      type: 'syncMinute',
      days: 40,
      extend: true,
    })
    expect(() => parseDataAction({ type: 'setMinuteSync', enabled: true, days: 31 })).toThrow('分钟线同步天数')
    expect(() => parseDataAction({ type: 'syncMinute', days: 366, extend: true })).toThrow('分钟线同步范围')
    expect(() => parseDataAction({ type: 'syncIndexDaily', days: 0 })).toThrow('指数同步范围')
    expect(() => parseDataAction({ type: 'setEnrichedBatchSize', size: 10_001 })).toThrow('批处理大小')
    expect(() => parseDataAction({ type: 'syncSymbol', symbol: '../secret', days: 250 })).toThrow('证券标识无效')
  })


  it('按 OpenAPI 字段收窄实时行情范围', () => {
    expect(
      parseDataAction({
        type: 'setRealtimeScope',
        stock: true,
        etf: false,
        index: true,
        indexMode: 'core',
        indexSymbols: ['000001.SH', '399001.SZ'],
      }),
    ).toEqual({
      type: 'setRealtimeScope',
      stock: true,
      etf: false,
      index: true,
      indexMode: 'core',
      indexSymbols: ['000001.SH', '399001.SZ'],
    })
    expect(() => parseDataAction({ type: 'setRealtimeScope' })).toThrow('实时行情范围不能为空')
    expect(() => parseDataAction({ type: 'setRealtimeScope', indexSymbols: ['../secret'] })).toThrow('指数实时标的无效')
  })
  it('仅接受白名单数据集路由并要求至少一个来源', () => {
    expect(
      parseDataAction({
        type: 'setDataProviders',
        providers: { daily_data_provider: 'custom', depth5_data_provider: 'tickflow' },
      }),
    ).toEqual({
      type: 'setDataProviders',
      providers: { daily_data_provider: 'custom', depth5_data_provider: 'tickflow' },
    })
    expect(() => parseDataAction({ type: 'setDataProviders', providers: {} })).toThrow('至少选择一个数据集路由')
    expect(() =>
      parseDataAction({ type: 'setDataProviders', providers: { unknown_provider: 'custom' } }),
    ).toThrow('至少选择一个数据集路由')
    expect(() =>
      parseDataAction({ type: 'setDataProviders', providers: { daily_data_provider: '../secret' } }),
    ).toThrow('数据源标识无效')
  })

  it('规范化扩展定义的必需字段并要求删除时精确匹配 id', () => {
    const definition = {
      id: 'concept',
      label: '概念',
      mode: 'snapshot',
      fields: [
        { name: 'symbol', dtype: 'string', label: '标的代码' },
        { name: 'code', dtype: 'string', label: '代码' },
      ],
      symbolMap: { type: 'mapped', col: 'symbol' },
      codeMap: { type: 'computed', from: 'symbol', method: 'strip_exchange' },
    }
    expect(parseDataAction({ type: 'createExtension', definition })).toEqual({ type: 'createExtension', definition })
    expect(() => parseDataAction({ type: 'createExtension', definition: { ...definition, id: '../secret' } })).toThrow(
      '扩展数据标识无效',
    )
    expect(
      parseDataAction({
        type: 'createExtension',
        definition: {
          ...definition,
          symbolMap: undefined,
          codeMap: undefined,
          fields: [{ name: 'score', dtype: 'float', label: '评分' }],
        },
      }),
    ).toMatchObject({
      definition: {
        fields: [
          { name: 'symbol', dtype: 'string', label: '标的代码' },
          { name: 'code', dtype: 'string', label: '代码' },
          { name: 'score', dtype: 'float', label: '评分' },
        ],
      },
    })
    expect(() => parseDataAction({ type: 'deleteExtension', id: 'concept', confirmation: 'CONCEPT' })).toThrow(
      '删除扩展确认不匹配',
    )
  })
  it('支持取消进行中的同步任务', () => {
    expect(parseDataAction({ type: 'cancelPipelineJob', id: 'job_123' })).toEqual({
      type: 'cancelPipelineJob',
      id: 'job_123',
    })
    expect(() => parseDataAction({ type: 'cancelPipelineJob', id: 'job id' })).toThrow('任务标识无效')
    expect(() => parseDataAction({ type: 'cancelPipelineJob' })).toThrow('任务标识无效')
  })
  it('拒绝缺少或未知的操作类型', () => {
    expect(() => parseDataAction(null)).toThrow('缺少操作类型')
    expect(() => parseDataAction({})).toThrow('缺少操作类型')
    expect(() => parseDataAction({ type: 'unknown' })).toThrow('不支持的数据管理操作')
  })
})

describe('toUpstreamAction', () => {
  const cases: Array<{ action: DataAction; expected: UpstreamAction }> = [
    { action: { type: 'sync' }, expected: { path: '/api/pipeline/run', method: 'POST' } },
    { action: { type: 'cancelPipelineJob', id: 'job_123' }, expected: { path: '/api/pipeline/jobs/job_123/cancel', method: 'POST' } },
    {
      action: { type: 'repairDaily', startDate: '2024-01-02' },
      expected: { path: '/api/kline/repair_daily', method: 'POST', body: { start_date: '2024-01-02' } },
    },
    {
      action: {
        type: 'setDataProviders',
        providers: { daily_data_provider: 'custom', depth5_data_provider: 'tickflow' },
      },
      expected: {
        path: '/api/settings/preferences/data-providers',
        method: 'PUT',
        body: { daily_data_provider: 'custom', depth5_data_provider: 'tickflow' },
      },
    },
    {
      action: { type: 'extendHistory', value: 6, unit: 'month' },
      expected: { path: '/api/kline/extend_history', method: 'POST', body: { value: 6, unit: 'month' } },
    },
    { action: { type: 'clearData', confirmation: dataClearConfirmation }, expected: { path: '/api/data/clear', method: 'POST' } },
    {
      action: { type: 'testEndpoint', url: 'https://quotes.example.com', rounds: 4 },
      expected: { path: '/api/settings/test_endpoint', method: 'POST', body: { url: 'https://quotes.example.com', rounds: 4 } },
    },
    {
      action: { type: 'setRealtime', enabled: true },
      expected: {
        path: '/api/settings/preferences/realtime-quotes',
        method: 'PUT',
        body: { realtime_quotes_enabled: true },
      },
    },
    {
      action: { type: 'setQuoteInterval', interval: 3 },
      expected: { path: '/api/settings/preferences/quote-interval', method: 'PUT', body: { interval: 3 } },
    },
    {
      action: { type: 'setSchedule', schedule: 'pipeline', hour: 8, minute: 30 },
      expected: { path: '/api/settings/preferences/pipeline-schedule', method: 'PUT', body: { hour: 8, minute: 30 } },
    },
    {
      action: { type: 'setSchedule', schedule: 'instruments', hour: 9, minute: 15 },
      expected: { path: '/api/settings/preferences/instruments-schedule', method: 'PUT', body: { hour: 9, minute: 15 } },
    },
    {
      action: { type: 'setPullTypes', aShare: true, index: false, etf: true },
      expected: {
        path: '/api/settings/preferences/pipeline-pull-types',
        method: 'PUT',
        body: { pipeline_pull_a_share: true, pipeline_pull_index: false, pipeline_pull_etf: true },
      },
    },
    {
      action: { type: 'runExtension', id: 'vendor_feed' },
      expected: { path: '/api/ext-data/vendor_feed/pull/run', method: 'POST' },
    },
    { action: { type: 'rebuildEnriched' }, expected: { path: '/api/kline/rebuild_enriched', method: 'POST' } },
    { action: { type: 'refreshCache' }, expected: { path: '/api/data/refresh-cache', method: 'POST' } },
  ]

  it.each(cases)('稳定映射 $action.type 到上游请求', ({ action, expected }: { action: DataAction; expected: UpstreamAction }) => {
    expect(toUpstreamAction(action)).toEqual(expected)
  })
})

describe('sanitizePreferences', () => {
  it('只复制自有的允许字段并剔除敏感 preference', () => {
    const inherited = { realtime_allowed: true }
    const input = Object.assign(Object.create(inherited) as Record<string, unknown>, {
      realtime_quotes_enabled: false,
      daily_data_provider: 'tushare',
      pipeline_schedule: { hour: 6, minute: 30 },
      api_key: 'secret-api-key',
      token: 'secret-token',
      password: 'secret-password',
      endpoint_url: 'https://private.example.com',
    })

    expect(sanitizePreferences(input)).toEqual({
      realtime_quotes_enabled: false,
      daily_data_provider: 'tushare',
      pipeline_schedule: { hour: 6, minute: 30 },
    })
  })

  it('非普通对象返回 null', () => {
    expect(sanitizePreferences(null)).toBeNull()
    expect(sanitizePreferences([])).toBeNull()
    expect(sanitizePreferences('preferences')).toBeNull()
  })
})

describe('mutationHasSameOrigin', () => {
  it('拒绝缺少 Origin 的突变请求', () => {
    expect(mutationHasSameOrigin(new Request('http://localhost/api/data'))).toBe(false)
  })

  it('仅接受协议和端口相同的本机 Origin，并兼容 Next 的 loopback hostname 归一化', () => {
    expect(
      mutationHasSameOrigin(
        new Request('https://localhost:8443/api/data', { headers: { origin: 'https://localhost:8443' } }),
      ),
    ).toBe(true)
    expect(
      mutationHasSameOrigin(new Request('https://localhost/api/data', { headers: { origin: 'http://localhost' } })),
    ).toBe(false)
    expect(
      mutationHasSameOrigin(new Request('https://localhost:8443/api/data', { headers: { origin: 'https://localhost' } })),
    ).toBe(false)
    expect(
      mutationHasSameOrigin(new Request('https://localhost/api/data', { headers: { origin: 'https://127.0.0.1' } })),
    ).toBe(true)
  })

  it('即使 Origin 与请求 URL 匹配也拒绝非本机主机', () => {
    expect(
      mutationHasSameOrigin(
        new Request('https://attacker.example/api/data', { headers: { origin: 'https://attacker.example' } }),
      ),
    ).toBe(false)
  })

  it('拒绝无法解析的 Origin', () => {
    expect(mutationHasSameOrigin(new Request('https://app.example.com/api/data', { headers: { origin: 'not-an-origin' } }))).toBe(false)
  })
})

