// 轮动 AI 分析流的客户端边界契约测试：注入 fetcher 与时钟，不触真实网络、不依赖挂钟。
// 覆盖服务端解码（provenance、参数校验、脱敏错误）、四态结算（增量/中断/非法行/空/错误）
// 以及"服务端事件 → 代理 NDJSON → 浏览器客户端事件"的往返一致性。
import { describe, expect, it, vi } from 'vitest'
import { DataManagementHttpClient } from './data-management-client'
import { DataManagementService, DataManagementServiceError } from './data-management-service'
import {
  decodeTspAnalysisStream,
  encodeTspAnalysisNdjson,
  initialTspAnalysisState,
  reduceTspAnalysisEvent,
  settleTspAnalysis,
  TSP_ROTATION_ANALYSIS,
  type TspAnalysisEvent,
  type TspAnalysisResult,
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

async function collect(events: AsyncIterable<TspAnalysisEvent>): Promise<TspAnalysisEvent[]> {
  const collected: TspAnalysisEvent[] = []
  for await (const event of events) collected.push(event)
  return collected
}

async function settleAll(events: AsyncIterable<TspAnalysisEvent>): Promise<TspAnalysisResult> {
  let state = initialTspAnalysisState()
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
