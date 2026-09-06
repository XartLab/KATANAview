// 告警推送代理路由的契约测试：注入 fetcher 返回可控的上游 SSE 流，不触真实网络。
// 只断言浏览器侧可观察的东西：事件名、信封四态、脱敏文案、连接断开的显式帧。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

const testEnv = (globalThis as typeof globalThis & {
  process?: { env: Record<string, string | undefined> }
}).process?.env ?? {}

type FetchMock = (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>

const priceAlert = { ts: 1_757_000_000_000, source: 'price', rule_name: '涨跌幅监控', symbol: '600000.SH', name: '浦发银行' }
const strategyAlert = { ts: 1_757_000_001_000, source: 'strategy', rule_name: '布林突破' }

/** 上游 SSE：按序发出给定的文本片段后收流，模拟 sse-starlette 的帧与心跳。 */
function upstreamStream(chunks: string[]): Response {
  const encoder = new TextEncoder()
  let index = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close()
        return
      }
      controller.enqueue(encoder.encode(chunks[index]!))
      index += 1
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

/** 读完代理返回的整条流，拆成 {event, data} 序列。 */
async function readProxyFrames(response: Response): Promise<Array<{ event: string; data: unknown }>> {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let text = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  return text
    .split('\n\n')
    .filter((frame) => frame.trim().length > 0)
    .map((frame) => {
      const event = /^event: (.*)$/m.exec(frame)?.[1] ?? ''
      const data = /^data: (.*)$/m.exec(frame)?.[1] ?? 'null'
      return { event, data: JSON.parse(data) as unknown }
    })
}

let fetchMock = vi.fn<FetchMock>()

describe('/api/data-management/alert-stream', () => {
  beforeEach(() => {
    delete testEnv.KATANA_DATA_API_URL
    delete testEnv.KATANA_DATA_API_ALLOW_REMOTE
    fetchMock = vi.fn<FetchMock>()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    delete testEnv.KATANA_DATA_API_URL
    delete testEnv.KATANA_DATA_API_ALLOW_REMOTE
    vi.unstubAllGlobals()
  })

  it('订阅上游 SSE 端点并把告警批次规范化成四态信封', async () => {
    fetchMock.mockImplementation(async () =>
      upstreamStream([`event: strategy_alert\r\ndata: ${JSON.stringify({ alerts: [priceAlert, strategyAlert] })}\r\n\r\n`]),
    )

    const response = await GET(new Request('http://localhost/api/data-management/alert-stream'))
    expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('no-store')

    const [input, init] = fetchMock.mock.calls[0]!
    const url = new URL(String(input))
    expect(url.origin).toBe('http://127.0.0.1:3018')
    expect(url.pathname).toBe('/api/intraday/stream')
    expect(new Headers(init?.headers).get('accept')).toBe('text/event-stream')

    const frames = await readProxyFrames(response)
    expect(frames[0]?.event).toBe('alerts')
    expect(frames[0]?.data).toMatchObject({
      status: 'ok',
      dropped: 0,
      source: 'TSP 监控告警 · A 股研究数据推送',
      records: [
        { category: 'price', symbol: '600000.SS', rule: '涨跌幅监控' },
        { category: 'strategy', rule: '布林突破' },
      ],
    })
  })

  it('把上游心跳注释帧转成显式事件，并丢掉与告警无关的上游事件', async () => {
    fetchMock.mockImplementation(async () =>
      upstreamStream([
        ': ping - 2026-09-06 07:39:18.700104+00:00\r\n\r\n',
        'event: quotes_updated\r\ndata: {}\r\n\r\nevent: depth_updated\r\ndata: {}\r\n\r\n',
      ]),
    )

    const frames = await readProxyFrames(await GET(new Request('http://localhost/api/data-management/alert-stream')))

    expect(frames.map((frame) => frame.event)).toEqual(['heartbeat', 'stream_error'])
    expect(frames[0]?.data).toMatchObject({ at: expect.any(Number) })
  })

  it('上游帧被拆成两块时按帧边界拼回来', async () => {
    fetchMock.mockImplementation(async () =>
      upstreamStream(['event: strategy_alert\r\ndata: {"alerts":[', `${JSON.stringify(priceAlert)}]}\r\n\r\n`]),
    )

    const frames = await readProxyFrames(await GET(new Request('http://localhost/api/data-management/alert-stream')))

    expect(frames[0]?.event).toBe('alerts')
    expect(frames[0]?.data).toMatchObject({ status: 'ok', records: [{ symbol: '600000.SS' }] })
  })

  it('非法记录产出 partial 且丢弃计数正确，格式非法的帧产出错误信封但不断连接', async () => {
    fetchMock.mockImplementation(async () =>
      upstreamStream([
        `event: strategy_alert\r\ndata: ${JSON.stringify({ alerts: [priceAlert, { source: 'price' }] })}\r\n\r\n`,
        'event: strategy_alert\r\ndata: {"detail":"Field required"}\r\n\r\n',
        `event: strategy_alert\r\ndata: ${JSON.stringify({ alerts: [strategyAlert] })}\r\n\r\n`,
      ]),
    )

    const frames = await readProxyFrames(await GET(new Request('http://localhost/api/data-management/alert-stream')))

    expect(frames[0]?.data).toMatchObject({ status: 'partial', dropped: 1, warning: '已丢弃 1 条非法监控告警记录' })
    expect(frames[1]?.data).toMatchObject({ status: 'error', error: 'TSP 告警推送返回格式无效', fetchedAt: null })
    expect(frames[2]?.data).toMatchObject({ status: 'ok', records: [{ rule: '布林突破' }] })
    expect(frames[3]?.event).toBe('stream_error')
  })

  it('上游收流时发出显式断开帧，不静默停更', async () => {
    fetchMock.mockImplementation(async () => upstreamStream([': ping\r\n\r\n']))

    const frames = await readProxyFrames(await GET(new Request('http://localhost/api/data-management/alert-stream')))
    const last = frames.at(-1)!

    expect(last.event).toBe('stream_error')
    expect(last.data).toMatchObject({ status: 'error', error: 'TSP 告警推送已断开', fetchedAt: null })
  })

  it('上游连接失败回脱敏错误信封，不泄漏上游细节', async () => {
    fetchMock.mockImplementation(async () => {
      throw new Error('connect ECONNREFUSED 10.1.2.3:3018 /internal/socket')
    })

    const response = await GET(new Request('http://localhost/api/data-management/alert-stream'))
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toMatchObject({ status: 'error', error: 'TSP 告警推送连接失败', records: [], fetchedAt: null })
    expect(JSON.stringify(body)).not.toContain('10.1.2.3')
    expect(JSON.stringify(body)).not.toContain('/internal/socket')
  })

  it('上游非 2xx 回错误信封而不是伪装成空推送', async () => {
    fetchMock.mockImplementation(async () => new Response('database_password=upstream-secret', { status: 500 }))

    const response = await GET(new Request('http://localhost/api/data-management/alert-stream'))
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body.status).toBe('error')
    expect(JSON.stringify(body)).not.toContain('upstream-secret')
  })

  it('并发订阅数达上限后拒绝新连接，断开后名额归还', async () => {
    fetchMock.mockImplementation(async () => upstreamStream([': ping\r\n\r\n']))
    const opened = await Promise.all(
      Array.from({ length: 4 }, () => GET(new Request('http://localhost/api/data-management/alert-stream'))),
    )
    expect(opened.map((response) => response.status)).toEqual([200, 200, 200, 200])

    const rejected = await GET(new Request('http://localhost/api/data-management/alert-stream'))
    expect(rejected.status).toBe(503)
    expect((await rejected.json()).error).toBe('TSP 告警推送连接数已达上限')

    for (const response of opened) await readProxyFrames(response)
    expect((await GET(new Request('http://localhost/api/data-management/alert-stream'))).status).toBe(200)
  })
})
