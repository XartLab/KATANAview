// SPDX-License-Identifier: AGPL-3.0-only
import { listenHttp } from '../listen-http.ts'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  buildBody,
  buildTextBody,
  checkDestination,
  dingtalkSign,
  feishuSign,
  noticeText,
  requestUrl,
  sendWebhook,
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
      reason: '手机：飞书返回 code 19024（消息里没有机器人设置的关键词）',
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

  it('企业微信、钉钉：HTTP 200 但 errcode 不是 0 算失败，限频不重试，原因带人话', async () => {
    const tooFast = vi.fn(async () => respond(200, { errcode: 45009, errmsg: 'api freq out of limit' }))
    expect(await sendWebhook(dest('wecom'), notice, { fetch: tooFast, sleep: noSleep })).toEqual({
      ok: false,
      attempts: 1,
      reason: '手机：企业微信返回 errcode 45009（发得太快：企业微信每个机器人每分钟最多 20 条）',
    })
    const noToken = vi.fn(async () => respond(200, { errcode: 300005, errmsg: 'token is not exist' }))
    expect(await sendWebhook(dest('dingtalk'), notice, { fetch: noToken, sleep: noSleep })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('access_token'),
    })
    const refused = vi.fn(async () => respond(200, { errcode: 310000, errmsg: 'sign not match' }))
    expect((await sendWebhook(dest('dingtalk'), notice, { fetch: refused, sleep: noSleep })).ok).toBe(false)
    expect(refused).toHaveBeenCalledTimes(1)
    const fine = vi.fn(async () => respond(200, { errcode: 0, errmsg: 'ok' }))
    expect(await sendWebhook(dest('wecom'), notice, { fetch: fine, sleep: noSleep })).toEqual({ ok: true, attempts: 1 })
    const noCode = vi.fn(async () => respond(200, {}))
    expect((await sendWebhook(dest('dingtalk'), notice, { fetch: noCode, sleep: noSleep })).ok).toBe(false)
  })

  it('飞书设了密钥：每次重试都用当时的时刻重新签名', async () => {
    const bodies: { timestamp: string; sign: string }[] = []
    const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(init?.body as string) as { timestamp: string; sign: string })
      return bodies.length === 1 ? respond(200, { code: 11232 }) : respond(200, { code: 0 })
    })
    let clock = 1_000_000
    const now = () => (clock += 5000)
    const result = await sendWebhook(dest('feishu', { secret: 'demo' }), notice, {
      fetch: fetch as unknown as typeof globalThis.fetch,
      sleep: noSleep,
      now,
    })
    expect(result.ok).toBe(true)
    expect(bodies.map((body) => body.timestamp)).toEqual(['1005', '1010'])
    expect(bodies[0]!.sign).toBe(feishuSign('demo', 1005))
    expect(bodies[0]!.sign).not.toBe(bodies[1]!.sign)
  })

  it('目的地配错：不发请求，原因里没有 URL', async () => {
    const fetch = vi.fn(async () => respond(204))
    const result = await sendWebhook(dest('telegram'), notice, { fetch })
    expect(result).toEqual({ ok: false, attempts: 0, reason: '手机：Telegram 目的地要填 chatId' })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('新增的渠道：请求体与签名', () => {
  it('企业微信、钉钉、Slack 各出各的格式；企业微信按 2048 字节截断且不断在字符中间', () => {
    expect(buildBody(dest('wecom'), notice)).toEqual({ msgtype: 'text', text: { content: TEXT } })
    expect(buildBody(dest('dingtalk'), notice)).toEqual({ msgtype: 'text', text: { content: TEXT } })
    expect(buildBody(dest('slack'), notice)).toEqual({ text: TEXT })
    const long = buildTextBody(dest('wecom'), '汉'.repeat(1000)) as { text: { content: string } }
    expect(Buffer.byteLength(long.text.content)).toBe(2046)
    expect(long.text.content).toBe('汉'.repeat(682))
  })

  it('飞书签名对得上独立算出来的值（openssl：密钥是「时间戳换行密钥」，消息为空）', () => {
    expect(feishuSign('demo', 100)).toBe('jquNHnVOwmDRfw+vqTIrY5dooJAgi5EcRtLsQE4wfXg=')
    expect(buildTextBody(dest('feishu', { secret: 'demo' }), 'x', {}, 100_500)).toEqual({
      timestamp: '100',
      sign: 'jquNHnVOwmDRfw+vqTIrY5dooJAgi5EcRtLsQE4wfXg=',
      msg_type: 'text',
      content: { text: 'x' },
    })
    expect(buildTextBody(dest('feishu'), 'x')).toEqual({ msg_type: 'text', content: { text: 'x' } })
  })

  it('钉钉加签对得上独立算出来的值，签名 urlencode 后接在地址上', () => {
    expect(dingtalkSign('SEC-demo-secret', 1_600_000_000_000)).toBe(
      encodeURIComponent('+MDGdoB5WbF1cF8gssAteukIVkCwPdhfEW4ArBrVKtA='),
    )
    const url = requestUrl(
      dest('dingtalk', { url: 'https://oapi.dingtalk.com/robot/send?access_token=abc', secret: 'SEC-demo-secret' }),
      1_600_000_000_000,
    )
    expect(url).toBe(
      'https://oapi.dingtalk.com/robot/send?access_token=abc&timestamp=1600000000000&sign=%2BMDGdoB5WbF1cF8gssAteukIVkCwPdhfEW4ArBrVKtA%3D',
    )
    expect(requestUrl(dest('dingtalk', { url: SECRET_URL }))).toBe(SECRET_URL)
  })

  it('签名密钥只有飞书、钉钉能设，太长不行', () => {
    expect(checkDestination(dest('feishu', { secret: 'abc' }))).toBeNull()
    expect(checkDestination(dest('dingtalk', { secret: 'abc' }))).toBeNull()
    expect(checkDestination(dest('slack', { secret: 'abc' }))).toContain('签名密钥')
    expect(checkDestination(dest('feishu', { secret: 'x'.repeat(201) }))).toContain('太长')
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
    await listenHttp(server)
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

describe('占位符消息模板（CAP-05）', () => {
  it('note 含已知占位符时按上下文渲染；JSON 模板自动转义引号且不泄漏原始 note 字段', () => {
    const watched: AlertNotice = {
      ...notice,
      note: '{"ticker":"{{ticker}}","name":"{{alert.name}}","close":{{close}},"open":{{open}}}',
      watch: {
        label: '突破"前高"',
        interval: 'M15',
        timing: 'close',
        bar: AT,
        value: 71.5,
        bound: 70,
        ohlcv: { open: 99900, high: 100100, low: 99850, close: 100012.5, volume: 320 },
      },
    }
    const rendered = noticeText(watched)
    expect(JSON.parse(rendered)).toEqual({
      ticker: 'BTCUSDT-PERP',
      name: '突破"前高"',
      close: 100012.5,
      open: 99900,
    })
    const body = buildBody(dest('json'), watched) as Record<string, unknown>
    expect(body.text).toBe(rendered)
    expect(body.note).toBeUndefined()
  })

  it('仅含未知 {{TODO}} 或普通备注时保留默认句子，不误覆盖；空白备注不变', () => {
    expect(noticeText({ ...notice, note: '突破颈线' })).toBe(`${TEXT} · 突破颈线`)
    expect(noticeText({ ...notice, note: 'check {{support}}' })).toBe(`${TEXT} · check {{support}}`)
    expect(noticeText({ ...notice, note: '   ' })).toBe(TEXT)
  })

  it('重试发送时冻结 {{timenow}} 正文保持幂等，同时仍用新时刻重算签名', async () => {
    let clock = 1_000_000
    const texts: string[] = []
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      texts.push((JSON.parse(init!.body as string) as { content: { text: string } }).content.text)
      return texts.length === 1 ? respond(500) : respond(200, { code: 0 })
    })
    const res = await sendWebhook(
      dest('feishu', { secret: 'demo' }),
      { ...notice, note: '{{ticker}} {{timenow}}' },
      { fetch, sleep: noSleep, now: () => (clock += 5000) },
    )
    expect(res.ok).toBe(true)
    expect(texts).toHaveLength(2)
    expect(texts[0]).toBe(texts[1])
  })

  it('错过汇总（watch.missed）保留默认错过说明，不被模板覆盖', () => {
    const missed: AlertNotice = {
      ...notice,
      note: 'BUY {{ticker}}',
      watch: {
        label: 'RSI 14',
        interval: 'M15',
        timing: 'close',
        bar: AT,
        value: 72,
        bound: 70,
        missed: { count: 2, from: AT - 900_000, to: AT, partial: false },
      },
    }
    expect(noticeText(missed)).toContain('在服务没看着的时候发生过 2 次')
  })
})
