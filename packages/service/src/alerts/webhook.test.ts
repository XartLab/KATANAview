// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  buildBody,
  checkDestination,
  noticeText,
  normalizeWebhookUrl,
  sendWebhook,
  sendWebhookText,
  type AlertNotice,
  type WebhookDestination,
} from './webhook.ts'

// 告警的 Webhook 推送（#733 的消息体与发送两条）：四种预设的请求体、超时与重试、URL 不出现在返回的原因里，
// 另有一条起真实本地 HTTP 接收端的测试，证明请求真的发出去、500 时真的重试 2 次。

const AT = Date.UTC(2026, 10, 9, 8, 0, 0)
const notice: AlertNotice = {
  id: 't1',
  alert: 'a1',
  symbol: 'BTCUSDT-PERP.BINANCE',
  condition: 'cross',
  price: 100000,
  upper: null,
  last: 100012.5,
  at: AT,
}
const TEXT = 'BTCUSDT-PERP.BINANCE 价格告警触发：最新价 100012.5（穿越 100000），2026-11-09T08:00:00.000Z'
const SECRET_URL = 'https://hooks.example.com/services/SECRET-TOKEN-123'
const dest = (preset: WebhookDestination['preset'], extra: Partial<WebhookDestination> = {}): WebhookDestination => ({
  name: '手机',
  url: SECRET_URL,
  preset,
  ...extra,
})
const noSleep = vi.fn(async () => {})
const respond = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers })

describe('消息体', () => {
  it('通用句子带品种、最新价、条件与 UTC 时间', () => {
    expect(noticeText(notice)).toBe(TEXT)
    expect(noticeText({ ...notice, condition: 'enter', price: 90, upper: 110 })).toContain('进入通道 90 到 110')
  })

  it('四种预设各出各的格式', () => {
    expect(buildBody(dest('feishu'), notice)).toEqual({ msg_type: 'text', content: { text: TEXT } })
    expect(buildBody(dest('discord'), notice)).toEqual({ content: TEXT })
    expect(buildBody(dest('telegram', { chatId: '42' }), notice)).toEqual({ chat_id: '42', text: TEXT })
    expect(buildBody(dest('json'), notice)).toEqual({ ...notice, text: TEXT })
  })

  it('Discord 超过 2000 个字符就截断，Telegram 超过 4096', () => {
    const long = { ...notice, symbol: 'X'.repeat(5000) }
    expect((buildBody(dest('discord'), long) as { content: string }).content).toHaveLength(2000)
    expect((buildBody(dest('telegram', { chatId: '1' }), long) as { text: string }).text).toHaveLength(4096)
  })

  it('Telegram 没有 chatId 抛错，保存前的检查先拦下', () => {
    expect(() => buildBody(dest('telegram'), notice)).toThrow('chatId')
    expect(checkDestination(dest('telegram'))).toContain('chatId')
    expect(checkDestination(dest('json', { url: 'not a url' }))).toContain('URL')
    expect(checkDestination(dest('json', { url: 'ftp://x.example.com' }))).toContain('http')
    expect(checkDestination(dest('json', { name: ' ' }))).toContain('名字')
    expect(checkDestination(dest('json'))).toBeNull()
  })
})

describe('发送', () => {
  it('一次成功', async () => {
    const fetch = vi.fn(async () => respond(204))
    expect(await sendWebhook(dest('json'), notice, { fetch, sleep: noSleep })).toEqual({ ok: true, attempts: 1 })
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(SECRET_URL)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ ...notice, text: TEXT })
  })

  it('500 重试，第三次成功算成功；一直 500 试 3 次（首次加重试 2 次）后失败', async () => {
    const flaky = vi
      .fn()
      .mockResolvedValueOnce(respond(500))
      .mockResolvedValueOnce(respond(502))
      .mockResolvedValue(respond(204))
    expect(await sendWebhook(dest('json'), notice, { fetch: flaky, sleep: noSleep })).toEqual({ ok: true, attempts: 3 })
    const down = vi.fn(async () => respond(500))
    const result = await sendWebhook(dest('json'), notice, { fetch: down, sleep: noSleep })
    expect(result).toEqual({ ok: false, attempts: 3, reason: '手机：HTTP 500' })
    expect(down).toHaveBeenCalledTimes(3)
  })

  it('4xx（不是 429）不重试', async () => {
    const fetch = vi.fn(async () => respond(400))
    expect(await sendWebhook(dest('json'), notice, { fetch, sleep: noSleep })).toEqual({
      ok: false,
      attempts: 1,
      reason: '手机：HTTP 400',
    })
  })

  it('超时和网络错误会重试，原因里只有错误名，没有 URL', async () => {
    const timeout = vi.fn(async () => {
      throw new DOMException(`The operation timed out: ${SECRET_URL}`, 'TimeoutError')
    })
    const result = await sendWebhook(dest('json'), notice, { fetch: timeout, sleep: noSleep })
    expect(result).toEqual({ ok: false, attempts: 3, reason: '手机：请求失败（TimeoutError）' })
    expect(JSON.stringify(result)).not.toContain('SECRET')
  })

  it('真的带超时信号发出去', async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal)
      return respond(204)
    })
    await sendWebhook(dest('json'), notice, { fetch })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('429：按对方给的等待时间等（Retry-After 头，或 Telegram 的 parameters.retry_after），太久就不等', async () => {
    const sleep = vi.fn(async (_ms: number) => {})
    const header = vi
      .fn()
      .mockResolvedValueOnce(respond(429, {}, { 'retry-after': '2' }))
      .mockResolvedValue(respond(204))
    expect(await sendWebhook(dest('json'), notice, { fetch: header, sleep })).toEqual({ ok: true, attempts: 2 })
    expect(sleep).toHaveBeenLastCalledWith(2000)
    const telegram = vi
      .fn()
      .mockResolvedValueOnce(respond(429, { ok: false, parameters: { retry_after: 3 } }))
      .mockResolvedValue(respond(200, { ok: true }))
    await sendWebhook(dest('telegram', { chatId: '1' }), notice, { fetch: telegram, sleep })
    expect(sleep).toHaveBeenLastCalledWith(3000)
    const tooLong = vi.fn(async () => respond(429, {}, { 'retry-after': '60' }))
    const result = await sendWebhook(dest('json'), notice, { fetch: tooLong, sleep })
    expect(result).toEqual({ ok: false, attempts: 1, reason: '手机：HTTP 429（被限流）' })
  })

  it('429 的 Retry-After 写成 HTTP 日期也认：近的按剩下的时间等，远的不等', async () => {
    const sleep = vi.fn(async (_ms: number) => {})
    const soon = new Date(Date.now() + 2500).toUTCString()
    const near = vi
      .fn()
      .mockResolvedValueOnce(respond(429, {}, { 'retry-after': soon }))
      .mockResolvedValue(respond(204))
    expect(await sendWebhook(dest('json'), notice, { fetch: near, sleep })).toEqual({ ok: true, attempts: 2 })
    const waited = sleep.mock.calls[0]?.[0] as number
    expect(waited).toBeGreaterThan(0)
    expect(waited).toBeLessThanOrEqual(2500)
    const later = new Date(Date.now() + 60_000).toUTCString()
    const far = vi.fn(async () => respond(429, {}, { 'retry-after': later }))
    expect(await sendWebhook(dest('json'), notice, { fetch: far, sleep })).toEqual({
      ok: false,
      attempts: 1,
      reason: '手机：HTTP 429（被限流）',
    })
  })

  it('没有对方给的等待时间时，两次之间等默认间隔', async () => {
    const sleep = vi.fn(async (_ms: number) => {})
    await sendWebhook(dest('json'), notice, { fetch: vi.fn(async () => respond(500)), sleep })
    expect(sleep).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledWith(1000)
  })

  it('飞书：HTTP 200 但 code 不是 0 算失败；11232 限频才重试', async () => {
    const wrongKeyword = vi.fn(async () => respond(200, { code: 19024, msg: 'Key Words Not Found' }))
    expect(await sendWebhook(dest('feishu'), notice, { fetch: wrongKeyword, sleep: noSleep })).toEqual({
      ok: false,
      attempts: 1,
      reason: '手机：飞书返回 code 19024',
    })
    const limited = vi
      .fn()
      .mockResolvedValueOnce(respond(200, { code: 11232 }))
      .mockResolvedValue(respond(200, { code: 0 }))
    expect(await sendWebhook(dest('feishu'), notice, { fetch: limited, sleep: noSleep })).toEqual({
      ok: true,
      attempts: 2,
    })
    const noCode = vi.fn(async () => respond(200, {}))
    expect((await sendWebhook(dest('feishu'), notice, { fetch: noCode, sleep: noSleep })).ok).toBe(false)
  })

  it('目的地配错：不发请求，原因里没有 URL', async () => {
    const fetch = vi.fn(async () => respond(204))
    const result = await sendWebhook(dest('telegram'), notice, { fetch })
    expect(result).toEqual({ ok: false, attempts: 0, reason: '手机：Telegram 目的地要填 chatId' })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('真实本地接收端', () => {
  let server: Server | null = null
  afterEach(async () => {
    server?.closeAllConnections()
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    server = null
  })
  const listen = async (handler: (request: IncomingMessage, body: string) => number, { hangBody = false } = {}) => {
    const received: { path: string; type: string | undefined; body: string }[] = []
    server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        received.push({ path: request.url ?? '', type: request.headers['content-type'], body })
        response.statusCode = handler(request, body)
        if (hangBody) response.write('{')
        else response.end('{}')
      })
    })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as { port: number }
    return { url: `http://127.0.0.1:${port}/hook/SECRET-TOKEN-123`, received }
  }

  it('JSON 预设：接收端收到一条 POST，内容是触发记录加那句话', async () => {
    const { url, received } = await listen(() => 200)
    const result = await sendWebhook(dest('json', { url }), notice)
    expect(result).toEqual({ ok: true, attempts: 1 })
    expect(received).toHaveLength(1)
    expect(received[0]?.path).toBe('/hook/SECRET-TOKEN-123')
    expect(received[0]?.type).toBe('application/json')
    expect(JSON.parse(received[0]!.body)).toEqual({ ...notice, text: TEXT })
  })

  it('飞书：头回来了、体迟迟不来，算超时并重试，不当成「code 缺失」直接失败', async () => {
    const { url, received } = await listen(() => 200, { hangBody: true })
    const result = await sendWebhook(dest('feishu', { url }), notice, { timeoutMs: 100, retryDelayMs: 1 })
    expect(received).toHaveLength(3)
    expect(result).toEqual({ ok: false, attempts: 3, reason: '手机：请求失败（TimeoutError）' })
  })

  it('接收端一直返回 500：试 3 次后失败，失败原因里没有 URL', async () => {
    const { url, received } = await listen(() => 500)
    const result = await sendWebhook(dest('json', { url }), notice, { retryDelayMs: 1 })
    expect(received).toHaveLength(3)
    expect(result).toEqual({ ok: false, attempts: 3, reason: '手机：HTTP 500' })
    expect(JSON.stringify(result)).not.toContain('SECRET')
  })
})

// 企业微信群机器人（#2169，TSP webhook_adapter.py 的 send_wecom）：文本消息、只填 key 补全地址、errcode 判成败。
describe('企业微信', () => {
  const KEY = '12345678-1234-1234-1234-1234567890ab'
  const URL = `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${KEY}`
  const wecom = (extra: Partial<WebhookDestination> = {}) => dest('wecom', { url: URL, ...extra })

  it('请求体是文本消息，正文截到 500 字', () => {
    expect(buildBody(wecom(), notice)).toEqual({ msgtype: 'text', text: { content: TEXT } })
    const long = buildBody(wecom(), { ...notice, symbol: 'X'.repeat(800) }) as { text: { content: string } }
    expect(long.text.content).toHaveLength(500)
    expect(long.text.content.endsWith('…（已截断）')).toBe(true)
    expect((buildBody(wecom(), notice) as { text: { content: string } }).text.content).not.toContain('已截断')
  })

  it('Discord 与 Telegram 截断时也标明', () => {
    const long = { ...notice, symbol: 'X'.repeat(5000) }
    expect((buildBody(dest('discord'), long) as { content: string }).content.endsWith('…（已截断）')).toBe(true)
    expect((buildBody(dest('telegram', { chatId: '1' }), long) as { text: string }).text.endsWith('…（已截断）')).toBe(
      true,
    )
  })

  it('只填 key 拼进地址时编码：& 与 # 不会拼出别的查询参数', () => {
    const odd = 'abcd1234-ef56-7890&x=1#frag-abcdef'
    const url = normalizeWebhookUrl('wecom', odd)
    expect(url).toBe(`${URL.split('?')[0]}?key=${encodeURIComponent(odd)}`)
    expect(new globalThis.URL(url).searchParams.get('key')).toBe(odd)
    expect([...new globalThis.URL(url).searchParams.keys()]).toEqual(['key'])
  })

  it('只填 key：补全成完整地址；不像 key 的原样留着，保存时被拦', () => {
    expect(normalizeWebhookUrl('wecom', KEY)).toBe(URL)
    expect(normalizeWebhookUrl('wecom', ` ${URL} `)).toBe(URL)
    expect(normalizeWebhookUrl('wecom', 'short')).toBe('short')
    expect(normalizeWebhookUrl('wecom', 'has space in it that is long enough')).toBe(
      'has space in it that is long enough',
    )
    // 别的预设不动
    expect(normalizeWebhookUrl('feishu', KEY)).toBe(KEY)
    expect(checkDestination(wecom())).toBeNull()
    expect(checkDestination(wecom({ url: SECRET_URL }))).toContain('企业微信')
    expect(checkDestination(wecom({ url: 'short' }))).not.toBeNull()
  })

  it('HTTP 200 且 errcode 为 0 才算成功；业务失败不重试，原因里没有地址', async () => {
    const ok = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      respond(200, { errcode: 0, errmsg: 'ok' }),
    )
    expect(await sendWebhook(wecom(), notice, { fetch: ok, sleep: noSleep })).toEqual({ ok: true, attempts: 1 })
    expect(JSON.parse(ok.mock.calls[0]![1]!.body as string)).toEqual({
      msgtype: 'text',
      text: { content: TEXT },
    })
    const limited = vi.fn(async () => respond(200, { errcode: 45009, errmsg: 'reach max api daily quota limit' }))
    const result = await sendWebhook(wecom(), notice, { fetch: limited, sleep: noSleep })
    expect(result).toMatchObject({ ok: false, attempts: 1 })
    expect(limited).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(result)).not.toContain(KEY)
    expect('reason' in result && result.reason).toContain('errcode 45009')
  })

  it('回的不是 JSON 当成功（TSP 同）；5xx 重试', async () => {
    const plain = vi.fn(async () => new Response('ok', { status: 200 }))
    expect(await sendWebhookText(wecom(), 'hi', {}, { fetch: plain, sleep: noSleep })).toEqual({
      ok: true,
      attempts: 1,
    })
    const down = vi.fn(async () => respond(502))
    const result = await sendWebhookText(wecom(), 'hi', {}, { fetch: down, sleep: noSleep })
    expect(result).toMatchObject({ ok: false, attempts: 3 })
  })
})
