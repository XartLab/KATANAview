// 四条 TSP 分析流的客户端边界契约测试：注入 fetcher 与时钟，不触真实网络、不依赖挂钟。
// 覆盖服务端解码（provenance、参数校验、脱敏错误）、四态结算（增量/中断/非法行/空/错误）
// 以及"服务端事件 → 代理 NDJSON → 浏览器客户端事件"的往返一致性。四条流共用同一套解码与
// 结算，各流只有 meta 字段不同——泛化后轮动这一组断言必须原样成立，是本文件的回归门。
import { describe, expect, it, vi } from 'vitest'
import { DataManagementHttpClient } from './data-management-client'
import { DataManagementService, DataManagementServiceError } from './data-management-service'
import {
  decodeTspAnalysisStream,
  encodeTspAnalysisNdjson,
  initialTspAnalysisState,
  reduceTspAnalysisEvent,
  settleTspAnalysis,
  TSP_FINANCIAL_ANALYSIS,
  TSP_RECAP_ANALYSIS,
  TSP_ROTATION_ANALYSIS,
  TSP_STOCK_ANALYSIS,
  TSP_STRATEGY_BUILD,
  type TspAnalysisEvent,
  type TspAnalysisResult,
  type TspAnalysisStream,
} from './tsp-rotation-analysis'

type FetchMock = (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>

const NDJSON_HEADERS = { 'Content-Type': 'application/x-ndjson' }

function ndjsonResponse(lines: string[], status = 200): Response {
  return new Response(`${lines.join('\n')}\n`, { status, headers: NDJSON_HEADERS })
}

function chunkedResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
        controller.close()
      },
    }),
    { status: 200, headers: NDJSON_HEADERS },
  )
}

function serviceWith(handler: FetchMock, now: () => number = () => 1_000) {
  const fetcher = vi.fn<FetchMock>(handler)
  return { fetcher, service: new DataManagementService({ fetcher, now }) }
}

async function collect<F extends object>(events: AsyncIterable<TspAnalysisEvent<F>>): Promise<Array<TspAnalysisEvent<F>>> {
  const collected: Array<TspAnalysisEvent<F>> = []
  for await (const event of events) collected.push(event)
  return collected
}

async function settleAll(events: AsyncIterable<TspAnalysisEvent>): Promise<TspAnalysisResult> {
  let state = initialTspAnalysisState()
  for await (const event of events) state = reduceTspAnalysisEvent(state, event)
  return settleTspAnalysis(state)
}

/** 非轮动流的结算：初始状态按该流的声明建，其余与轮动完全同一条代码路径。 */
async function settleStream<F extends object>(
  stream: TspAnalysisStream<F>,
  events: AsyncIterable<TspAnalysisEvent<F>>,
): Promise<TspAnalysisResult<F>> {
  let state = initialTspAnalysisState(stream)
  for await (const event of events) state = reduceTspAnalysisEvent(state, event)
  return settleTspAnalysis(state)
}

describe('轮动 AI 分析流 · 服务端边界', () => {
  it('按核实过的上游路径与参数发起流式读，并在上游事件前插入 provenance', async () => {
    const { fetcher, service } = serviceWith(async () =>
      ndjsonResponse(['{"type":"meta","days":7,"summary":"主线: 煤化工 | 新晋 8"}', '{"type":"delta","content":"结论"}', '{"type":"done"}']),
    )

    const events = await collect(await service.streamRotationAnalysis({ kind: 'industry', days: 7, level: 2 }))

    const request = fetcher.mock.calls[0]
    expect(new URL(String(request?.[0])).origin).toBe('http://127.0.0.1:3018')
    expect(new URL(String(request?.[0])).pathname).toBe('/api/rps/rotation-analyze')
    expect(request?.[1]?.method).toBe('POST')
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({ days: 7, kind: 'industry', level: 2 })
    expect(events).toEqual([
      { type: 'provenance', source: TSP_ROTATION_ANALYSIS.source, fetchedAt: 1_000, dimension: 'industry', days: 7, level: 2 },
      { type: 'meta', days: 7, summary: '主线: 煤化工 | 新晋 8' },
      { type: 'delta', content: '结论' },
      { type: 'done' },
    ])
  })

  it('概念维度不把行业层级写进上游请求', async () => {
    const { fetcher, service } = serviceWith(async () => ndjsonResponse(['{"type":"done"}']))
    await collect(await service.streamRotationAnalysis({ kind: 'concept', level: 3 }))

    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({ days: 12, kind: 'concept' })
  })

  it('参数越界直接拒绝且不访问上游', async () => {
    const { fetcher, service } = serviceWith(async () => ndjsonResponse(['{"type":"done"}']))

    await expect(service.streamRotationAnalysis({ days: 5 })).rejects.toThrow('轮动回看天数范围无效')
    await expect(service.streamRotationAnalysis({ kind: 'industry', level: 9 })).rejects.toThrow('行业层级范围无效')
    await expect(service.streamRotationAnalysis({ kind: 'sector' as 'concept' })).rejects.toThrow('轮动维度无效')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('上游非 2xx 抛出脱敏错误，不泄露上游响应体', async () => {
    const { service } = serviceWith(async () => new Response('database_password=upstream-secret', { status: 500 }))

    const failure = await service.streamRotationAnalysis().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(DataManagementServiceError)
    expect(String(failure)).toBe('Error: 数据服务请求失败')
    expect(String(failure)).not.toContain('upstream-secret')
  })

  it('上游超时抛出脱敏错误', async () => {
    const { service } = serviceWith(async () => {
      throw Object.assign(new Error('connect timeout 10.1.2.3:3018 /internal/socket'), { name: 'TimeoutError' })
    })

    const failure = await service.streamRotationAnalysis().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(DataManagementServiceError)
    expect((failure as DataManagementServiceError).reason).toBe('timeout')
    expect(String(failure)).not.toContain('10.1.2.3')
  })
})

describe('轮动 AI 分析流 · 四态结算', () => {
  it('完整流产出 ok，正文按 delta 顺序拼接', async () => {
    const { service } = serviceWith(async () =>
      ndjsonResponse([
        '{"type":"meta","days":12,"summary":"主线: 高股息"}',
        '{"type":"delta","content":"轮动"}',
        '{"type":"delta","content":"在接力"}',
        '{"type":"done"}',
      ]),
    )

    const result = await settleAll(await service.streamRotationAnalysis())
    expect(result.status).toBe('ok')
    expect(result.text).toBe('轮动在接力')
    expect(result.summary).toBe('主线: 高股息')
    expect(result.fetchedAt).toBe(1_000)
    expect(result.source).toBe(TSP_ROTATION_ANALYSIS.source)
    expect(result.warning).toBeUndefined()
  })

  it('格式非法的行被跳过而不使整条流失败，丢弃计数进 partial', async () => {
    const { service } = serviceWith(async () =>
      ndjsonResponse([
        '{"type":"delta","content":"保留"}',
        'not json at all',
        '{"type":"unknown"}',
        '{"type":"delta","content":123}',
        '',
        '{"type":"delta","content":"也保留"}',
        '{"type":"done"}',
      ]),
    )

    const result = await settleAll(await service.streamRotationAnalysis())
    expect(result.text).toBe('保留也保留')
    expect(result.dropped).toBe(3)
    expect(result.status).toBe('partial')
    expect(result.warning).toContain('已丢弃 3 条非法轮动分析记录')
  })

  it('流中途中断保留已接收内容并进入 partial，不谎报完成', async () => {
    const { service } = serviceWith(async () => ndjsonResponse(['{"type":"delta","content":"已读到一半"}']))

    const result = await settleAll(await service.streamRotationAnalysis())
    expect(result.status).toBe('partial')
    expect(result.text).toBe('已读到一半')
    expect(result.completed).toBe(false)
    expect(result.warning).toContain('分析流已中断')
  })

  it('一个字都没产出就中断是 error，不是 empty', async () => {
    const { service } = serviceWith(async () => ndjsonResponse(['{"type":"meta","days":12,"summary":"主线"}']))

    const result = await settleAll(await service.streamRotationAnalysis())
    expect(result.status).toBe('error')
    expect(result.error).toBe('分析流在产生内容前中断')
  })

  it('干净收尾但没有内容是 empty，与 error 严格区分', async () => {
    const { service } = serviceWith(async () => ndjsonResponse(['{"type":"meta","days":12,"summary":"主线"}', '{"type":"done"}']))

    const result = await settleAll(await service.streamRotationAnalysis())
    expect(result.status).toBe('empty')
    expect(result.error).toBeUndefined()
    expect(result.summary).toBe('主线')
  })

  it('上游报错时：已有正文进 partial 保留内容，无正文进 error', async () => {
    const { service: withText } = serviceWith(async () =>
      ndjsonResponse(['{"type":"delta","content":"半截结论"}', '{"type":"error","message":"模型连接中断"}']),
    )
    const partial = await settleAll(await withText.streamRotationAnalysis())
    expect(partial.status).toBe('partial')
    expect(partial.text).toBe('半截结论')
    expect(partial.warning).toContain('模型连接中断')

    const { service: withoutText } = serviceWith(async () => ndjsonResponse(['{"type":"error","message":"模型未配置"}']))
    const failed = await settleAll(await withoutText.streamRotationAnalysis())
    expect(failed.status).toBe('error')
    expect(failed.error).toBe('模型未配置')
    expect(failed.text).toBe('')
  })

  it('跨 chunk 的行边界被正确拼接', async () => {
    const { service } = serviceWith(async () =>
      chunkedResponse(['{"type":"delta","con', 'tent":"跨块"}\n{"type":"delta","content":"拼接"}\n', '{"type":"done"}\n']),
    )

    const result = await settleAll(await service.streamRotationAnalysis())
    expect(result.status).toBe('ok')
    expect(result.text).toBe('跨块拼接')
  })

  it('超出体积上限时停止读取，已接收部分保留为 partial', async () => {
    const body = chunkedResponse(['{"type":"delta","content":"先到的"}\n', '{"type":"delta","content":"被上限拦下"}\n', '{"type":"done"}\n']).body
    const result = await settleAll(decodeTspAnalysisStream(body!, { maxLineBytes: 1_024, maxStreamBytes: 40 }))

    expect(result.text).toBe('先到的')
    expect(result.truncated).toBe(true)
    expect(result.completed).toBe(false)
    expect(result.status).toBe('partial')
    expect(result.warning).toContain('分析流超出体积上限')
  })

  it('超长单行按非法行丢弃，后续行照常解析', async () => {
    const body = ndjsonResponse([
      `{"type":"delta","content":"${'x'.repeat(200)}"}`,
      '{"type":"delta","content":"短行"}',
      '{"type":"done"}',
    ]).body
    const result = await settleAll(decodeTspAnalysisStream(body!, { maxLineBytes: 64, maxStreamBytes: 1_024 }))

    expect(result.text).toBe('短行')
    expect(result.dropped).toBe(1)
    expect(result.status).toBe('partial')
  })
})

describe('轮动 AI 分析流 · 代理往返', () => {
  it('浏览器客户端从代理的 NDJSON 还原出同一串事件', async () => {
    const { service } = serviceWith(async () =>
      ndjsonResponse(['{"type":"meta","days":12,"summary":"主线: 白酒"}', '{"type":"delta","content":"接力"}', '{"type":"done"}']),
    )
    const proxied = encodeTspAnalysisNdjson(await service.streamRotationAnalysis())
    const fetcher = vi.fn<FetchMock>(async () => new Response(proxied, { status: 200, headers: NDJSON_HEADERS }))
    const client = new DataManagementHttpClient({ fetcher })

    const events = await collect(await client.streamRotationAnalysis({ days: 12 }))

    expect(String(fetcher.mock.calls[0]?.[0])).toBe('/api/data-management?view=tsp-rotation-analysis')
    expect(fetcher.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(events).toEqual([
      { type: 'provenance', source: TSP_ROTATION_ANALYSIS.source, fetchedAt: 1_000, dimension: 'concept', days: 12, level: null },
      { type: 'meta', days: 12, summary: '主线: 白酒' },
      { type: 'delta', content: '接力' },
      { type: 'done' },
    ])
  })

  it('代理返回错误信封时客户端抛出，面板据此走显式错误态', async () => {
    const fetcher = vi.fn<FetchMock>(async () => Response.json({ error: '数据服务请求失败' }, { status: 502 }))
    const client = new DataManagementHttpClient({ fetcher })

    await expect(client.streamRotationAnalysis()).rejects.toThrow('数据服务请求失败')
  })
})

const STOCK_META_LEVELS = {
  sr: [{ value: 1_302.17, label: '成交密集区(POC)', type: 'sr', side: 'support', strength: 'strong' }],
  pivot: [{ value: 1_297.97, label: '枢轴位 P', type: 'pivot', side: 'neutral', strength: 'strong', rank: 0 }],
}
const PARSED_STOCK_LEVELS = [
  { category: 'sr', value: 1_302.17, label: '成交密集区(POC)', type: 'sr', side: 'support', strength: 'strong', rank: null },
  { category: 'pivot', value: 1_297.97, label: '枢轴位 P', type: 'pivot', side: 'neutral', strength: 'strong', rank: 0 },
]

type StreamCase = {
  label: string
  stream: TspAnalysisStream<object>
  call: (service: DataManagementService) => Promise<AsyncIterable<TspAnalysisEvent<object>>>
  /** 期望发给上游的请求体（字段名是上游侧的 snake_case）。 */
  body: unknown
  /** provenance 事件里该流自己断言的请求回执字段。 */
  provenance: Record<string, unknown>
  metaLine: string
  parsedMeta: unknown
  /** meta 累积进状态后的字段快照。 */
  settledMeta: Record<string, unknown>
}

// 三条流的 meta 字段各不相同，解码器与结算器却只有一份——这张表就是这条约定的证据。
const streamCases: StreamCase[] = [
  {
    label: '大盘复盘',
    stream: TSP_RECAP_ANALYSIS,
    call: (service) => service.streamRecapAnalysis({ asOf: '2026-09-07', focus: '情绪' }),
    body: { as_of: '2026-09-07', focus: '情绪' },
    provenance: { asOf: '2026-09-07' },
    metaLine: '{"type":"meta","as_of":"2026-09-07","emotion_score":68,"emotion_label":"偏暖","summary":"三大指数齐涨"}',
    parsedMeta: { type: 'meta', asOf: '2026-09-07', emotionScore: 68, emotionLabel: '偏暖', summary: '三大指数齐涨' },
    settledMeta: { asOf: '2026-09-07', emotionScore: 68, emotionLabel: '偏暖', summary: '三大指数齐涨' },
  },
  {
    label: '个股四维',
    stream: TSP_STOCK_ANALYSIS,
    call: (service) => service.streamStockAnalysis({ symbol: '600519.SS' }),
    body: { symbol: '600519.SH' },
    provenance: { symbol: '600519.SH' },
    metaLine: `{"type":"meta","symbol":"600519.SH","summary":"当前价 1309.79","levels":${JSON.stringify(STOCK_META_LEVELS)},"close":1309.79}`,
    parsedMeta: { type: 'meta', symbol: '600519.SH', summary: '当前价 1309.79', levels: PARSED_STOCK_LEVELS, close: 1_309.79 },
    settledMeta: { symbol: '600519.SH', summary: '当前价 1309.79', levels: PARSED_STOCK_LEVELS, close: 1_309.79 },
  },
  {
    label: '财务解读',
    stream: TSP_FINANCIAL_ANALYSIS,
    call: (service) => service.streamFinancialAnalysis({ symbol: '600519.SS', focus: '现金流' }),
    body: { symbol: '600519.SH', focus: '现金流' },
    provenance: { symbol: '600519.SH' },
    metaLine: '{"type":"meta","symbol":"600519.SH","summary":"近 8 期","periods":32}',
    parsedMeta: { type: 'meta', symbol: '600519.SH', summary: '近 8 期', periods: 32 },
    settledMeta: { symbol: '600519.SH', summary: '近 8 期', periods: 32 },
  },
]

describe.each(streamCases)('TSP 分析流 · $label', (streamCase) => {
  const { stream } = streamCase

  it('按核实过的上游路径与请求体发起，provenance 在前，meta 按本流的字段透传', async () => {
    const { fetcher, service } = serviceWith(async () =>
      ndjsonResponse([streamCase.metaLine, '{"type":"delta","content":"结论"}', '{"type":"done"}']),
    )

    const events = await collect(await streamCase.call(service))

    const request = fetcher.mock.calls[0]
    expect(new URL(String(request?.[0])).origin).toBe('http://127.0.0.1:3018')
    expect(new URL(String(request?.[0])).pathname).toBe(stream.path)
    expect(request?.[1]?.method).toBe('POST')
    expect(JSON.parse(String(request?.[1]?.body))).toEqual(streamCase.body)
    expect(events).toEqual([
      { type: 'provenance', source: stream.source, fetchedAt: 1_000, ...streamCase.provenance },
      streamCase.parsedMeta,
      { type: 'delta', content: '结论' },
      { type: 'done' },
    ])
  })

  it('增量正文按 delta 顺序拼接，完整流产出 ok 且 meta 字段留在结果里', async () => {
    const { service } = serviceWith(async () =>
      ndjsonResponse([
        streamCase.metaLine,
        '{"type":"delta","content":"先"}',
        '{"type":"delta","content":"后"}',
        '{"type":"done"}',
      ]),
    )

    const result = await settleStream(stream, await streamCase.call(service))

    expect(result.status).toBe('ok')
    expect(result.text).toBe('先后')
    expect(result.source).toBe(stream.source)
    expect(result.fetchedAt).toBe(1_000)
    expect(result).toMatchObject(streamCase.settledMeta)
  })

  it('流中途中断保留已接收内容并进入 partial，不谎报完成', async () => {
    const { service } = serviceWith(async () => ndjsonResponse([streamCase.metaLine, '{"type":"delta","content":"半截"}']))

    const result = await settleStream(stream, await streamCase.call(service))

    expect(result.status).toBe('partial')
    expect(result.text).toBe('半截')
    expect(result.completed).toBe(false)
    expect(result.warning).toContain('分析流已中断')
  })

  it('格式非法的行被跳过而不使整条流失败，丢弃注记用本流的记录名', async () => {
    const { service } = serviceWith(async () =>
      ndjsonResponse([
        '{"type":"delta","content":"保留"}',
        'not json at all',
        '{"type":"unknown"}',
        '',
        '{"type":"delta","content":"也保留"}',
        '{"type":"done"}',
      ]),
    )

    const result = await settleStream(stream, await streamCase.call(service))

    expect(result.text).toBe('保留也保留')
    expect(result.dropped).toBe(2)
    expect(result.status).toBe('partial')
    expect(result.warning).toContain(`已丢弃 2 条非法${stream.recordLabel}记录`)
  })

  it('超出体积上限时停止读取，已接收部分保留为 partial', async () => {
    const body = chunkedResponse([
      '{"type":"delta","content":"先到的"}\n',
      '{"type":"delta","content":"被上限拦下"}\n',
      '{"type":"done"}\n',
    ]).body
    const result = await settleStream(
      stream,
      decodeTspAnalysisStream(body!, { ...stream, maxLineBytes: 1_024, maxStreamBytes: 40 }),
    )

    expect(result.text).toBe('先到的')
    expect(result.truncated).toBe(true)
    expect(result.status).toBe('partial')
    expect(result.warning).toContain('分析流超出体积上限')
  })

  it('超长单行按非法行丢弃，后续行照常解析', async () => {
    const body = ndjsonResponse([
      `{"type":"delta","content":"${'x'.repeat(200)}"}`,
      '{"type":"delta","content":"短行"}',
      '{"type":"done"}',
    ]).body
    const result = await settleStream(stream, decodeTspAnalysisStream(body!, { ...stream, maxLineBytes: 64, maxStreamBytes: 1_024 }))

    expect(result.text).toBe('短行')
    expect(result.dropped).toBe(1)
    expect(result.status).toBe('partial')
  })
})

describe('TSP 分析流 · 各流的专属分支', () => {
  it('财务流：标的没有任何财务数据时上游直发 error，信封落 error 并带上游原文', async () => {
    const upstream = '标的 600519.SH 暂无任何财务数据,请先同步财务表'
    const { service } = serviceWith(async () => ndjsonResponse([`{"type":"error","message":"${upstream}"}`]))

    const result = await settleStream(TSP_FINANCIAL_ANALYSIS, await service.streamFinancialAnalysis({ symbol: '600519.SS' }))

    expect(result.status).toBe('error')
    expect(result.error).toBe(upstream)
    expect(result.text).toBe('')
    expect(result.periods).toBeNull()
  })

  it('个股流：上游没有日 K 时同样是错误态，不表现成空白成功', async () => {
    const { service } = serviceWith(async () => ndjsonResponse(['{"type":"error","message":"标的 600519.SH 暂无日 K 数据,请先同步"}']))

    const result = await settleStream(TSP_STOCK_ANALYSIS, await service.streamStockAnalysis({ symbol: '600519.SS' }))

    expect(result.status).toBe('error')
    expect(result.error).toBe('标的 600519.SH 暂无日 K 数据,请先同步')
  })

  it('复盘流：不带截止日期时请求体里整体缺席，由上游取最近交易日', async () => {
    const { fetcher, service } = serviceWith(async () => ndjsonResponse(['{"type":"done"}']))
    await collect(await service.streamRecapAnalysis())

    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({})
  })

  it('参数越界或非 A 股交易品种直接拒绝且不访问上游', async () => {
    const { fetcher, service } = serviceWith(async () => ndjsonResponse(['{"type":"done"}']))

    await expect(service.streamRecapAnalysis({ asOf: '2026-9-7' })).rejects.toThrow('截止日期无效')
    await expect(service.streamRecapAnalysis({ focus: 'x'.repeat(201) })).rejects.toThrow('分析关注点无效')
    await expect(service.streamStockAnalysis({ symbol: '00700.HK' })).rejects.toThrow('A 股交易品种代码无效')
    await expect(service.streamFinancialAnalysis({ symbol: '' })).rejects.toThrow('A 股交易品种代码无效')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('上游非 2xx 抛出脱敏错误，不泄露上游响应体', async () => {
    const { service } = serviceWith(async () => new Response('database_password=upstream-secret', { status: 500 }))

    const failure = await service.streamStockAnalysis({ symbol: '600519.SS' }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(DataManagementServiceError)
    expect(String(failure)).toBe('Error: 数据服务请求失败')
    expect(String(failure)).not.toContain('upstream-secret')
  })

  it('浏览器客户端从代理的 NDJSON 还原出同一串事件，流特定的 meta 字段不丢', async () => {
    const { service } = serviceWith(async () =>
      ndjsonResponse([
        '{"type":"meta","as_of":"2026-09-07","emotion_score":68,"emotion_label":"偏暖","summary":"三大指数齐涨"}',
        '{"type":"delta","content":"复盘"}',
        '{"type":"done"}',
      ]),
    )
    const proxied = encodeTspAnalysisNdjson(await service.streamRecapAnalysis({ asOf: '2026-09-07' }))
    const fetcher = vi.fn<FetchMock>(async () => new Response(proxied, { status: 200, headers: NDJSON_HEADERS }))
    const client = new DataManagementHttpClient({ fetcher })

    const events = await collect(await client.streamRecapAnalysis({ asOf: '2026-09-07' }))

    expect(String(fetcher.mock.calls[0]?.[0])).toBe('/api/data-management?view=tsp-recap-analysis')
    expect(events).toEqual([
      { type: 'provenance', source: TSP_RECAP_ANALYSIS.source, fetchedAt: 1_000, asOf: '2026-09-07' },
      { type: 'meta', asOf: '2026-09-07', emotionScore: 68, emotionLabel: '偏暖', summary: '三大指数齐涨' },
      { type: 'delta', content: '复盘' },
      { type: 'done' },
    ])
  })

  it('个股流往返：meta 里的价位分组经代理重新序列化后仍能还原成带 category 的记录', async () => {
    const { service } = serviceWith(async () =>
      ndjsonResponse([
        `{"type":"meta","symbol":"600519.SH","summary":"当前价 1309.79","levels":${JSON.stringify(STOCK_META_LEVELS)},"close":1309.79}`,
        '{"type":"delta","content":"技术面"}',
        '{"type":"done"}',
      ]),
    )
    const proxied = encodeTspAnalysisNdjson(await service.streamStockAnalysis({ symbol: '600519.SS' }))
    const fetcher = vi.fn<FetchMock>(async () => new Response(proxied, { status: 200, headers: NDJSON_HEADERS }))
    const client = new DataManagementHttpClient({ fetcher })

    const result = await settleStream(TSP_STOCK_ANALYSIS, await client.streamStockAnalysis({ symbol: '600519.SS' }))

    expect(String(fetcher.mock.calls[0]?.[0])).toBe('/api/data-management?view=tsp-stock-analysis')
    expect(result.status).toBe('ok')
    expect(result.levels).toEqual(PARSED_STOCK_LEVELS)
    expect(result.close).toBe(1_309.79)
  })
})

// 策略构建流是唯一以「携带载荷的 result」收尾的流：其余四条流不声明 parseResult，
// 同样的 result 行对它们仍是非法行——这组断言就是这条约定的证据。
describe('策略 AI 构建流', () => {
  const resultLine = '{"type":"result","valid":true,"code":"META = {}\\n","error":null,"meta":{"id":"custom_x"}}'

  it('按核实过的上游路径与两步请求体发起，meta 给出策略标识与步骤', async () => {
    const { fetcher, service } = serviceWith(async () =>
      ndjsonResponse(['{"type":"meta","strategy_id":"custom_x","step":1}', '{"type":"delta","content":"import"}', resultLine]),
    )

    const events = await collect(
      await service.streamStrategyBuild({ step: 1, strategyId: 'custom_x', name: '自定义', rules: '放量突破' }),
    )

    expect(new URL(String(fetcher.mock.calls[0]?.[0])).pathname).toBe('/api/strategies/build/stream')
    expect(JSON.parse(String((fetcher.mock.calls[0]?.[1] as RequestInit).body))).toEqual({
      step: 1,
      strategy_id: 'custom_x',
      name: '自定义',
      description: '',
      direction: 'long',
      rules: '放量突破',
      execution_backend: 'polars_expr',
      current_code: '',
      instruction: '',
    })
    expect(events[0]).toEqual({ type: 'provenance', source: TSP_STRATEGY_BUILD.source, fetchedAt: 1_000, step: 1, strategyId: 'custom_x' })
    expect(events[1]).toEqual({ type: 'meta', strategyId: 'custom_x', step: 1 })
  })

  it('result 收尾算完成，判定与生成的代码都留在结果里', async () => {
    const { service } = serviceWith(async () =>
      ndjsonResponse(['{"type":"meta","strategy_id":"custom_x","step":1}', '{"type":"delta","content":"META = {}"}', resultLine]),
    )

    const result = await settleStream(TSP_STRATEGY_BUILD, await service.streamStrategyBuild({ step: 1, strategyId: 'custom_x' }))

    // 上游发完 result 就结束，不会再补 done：不认这条事件就会被误判成「流中断」。
    expect(result.status).toBe('ok')
    expect(result.valid).toBe(true)
    expect(result.code).toBe('META = {}\n')
    expect(result.error).toBeNull()
  })

  it('上游判定代码不合格时 error 原样保留，状态仍是完成而不是失败', async () => {
    const { service } = serviceWith(async () =>
      ndjsonResponse([
        '{"type":"delta","content":"import subprocess"}',
        '{"type":"result","valid":false,"code":"import subprocess","error":"禁止导入模块 subprocess"}',
      ]),
    )

    const result = await settleStream(TSP_STRATEGY_BUILD, await service.streamStrategyBuild({ step: 2, currentCode: 'x' }))

    expect(result.status).toBe('ok')
    expect(result.valid).toBe(false)
    expect(result.error).toBe('禁止导入模块 subprocess')
  })

  it('没声明 parseResult 的流照旧把 result 行当非法行，只计丢弃不收尾', async () => {
    const { service } = serviceWith(async () =>
      ndjsonResponse(['{"type":"delta","content":"结论"}', '{"type":"result","valid":true}']),
    )

    const result = await settleAll(await service.streamRotationAnalysis())

    expect(result.status).toBe('partial')
    expect(result.dropped).toBe(1)
    expect(result.completed).toBe(false)
  })

  it('浏览器客户端从代理的 NDJSON 还原出同一串事件，result 的载荷不丢', async () => {
    const { service } = serviceWith(async () =>
      ndjsonResponse(['{"type":"meta","strategy_id":"custom_x","step":2}', '{"type":"delta","content":"改好了"}', resultLine]),
    )
    const proxied = encodeTspAnalysisNdjson(await service.streamStrategyBuild({ step: 2, strategyId: 'custom_x' }))
    const fetcher = vi.fn<FetchMock>(async () => new Response(proxied, { status: 200, headers: NDJSON_HEADERS }))
    const client = new DataManagementHttpClient({ fetcher })

    const result = await settleStream(TSP_STRATEGY_BUILD, await client.streamStrategyBuild({ step: 2, strategyId: 'custom_x' }))

    expect(String(fetcher.mock.calls[0]?.[0])).toBe('/api/data-management?view=tsp-strategy-build')
    expect(result.status).toBe('ok')
    expect(result.strategyId).toBe('custom_x')
    expect(result.code).toBe('META = {}\n')
    expect(result.text).toBe('改好了')
  })

  it('步骤非法直接拒绝且不访问上游', async () => {
    const { fetcher, service } = serviceWith(async () => ndjsonResponse([resultLine]))

    await expect(service.streamStrategyBuild({ step: 3 as 1 })).rejects.toThrow('策略构建步骤无效')
    await expect(service.streamStrategyBuild({ step: 1, strategyId: '../etc' })).rejects.toThrow('策略标识无效')
    expect(fetcher).not.toHaveBeenCalled()
  })
})
