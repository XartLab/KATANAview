// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createLimiter } from '../limiter.ts'
import { BinanceError, createRestClient, withRetry } from './rest.ts'

// REST 客户端：全部用假 fetch（只验证请求的形状和各种状态怎么翻成错误），真连接的行为在别的测试里。

type Seen = { url: string; init?: RequestInit }
function client(reply: (url: string) => Response | Promise<Response>, extra: { now?: () => number } = {}) {
  const seen: Seen[] = []
  const rest = createRestClient({
    product: 'spot',
    base: 'https://api.example.test',
    now: extra.now,
    defaultPauseMs: 5000,
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      seen.push({ url, init })
      return reply(url)
    },
  })
  return { rest, seen }
}
const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, ...init })
const failure = async (run: Promise<unknown>) =>
  run.then(
    () => null,
    (error: unknown) => error as BinanceError,
  )

describe('币安 REST 客户端', () => {
  it('只发 GET，不带任何认证头；查询参数按给的拼，undefined 的不拼', async () => {
    const { rest, seen } = client(() => json([]))
    await rest.get('/api/v3/klines', { symbol: 'BTCUSDT', interval: '1m', endTime: undefined, limit: 3 }, 2)
    expect(seen[0].url).toBe('https://api.example.test/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=3')
    expect(seen[0].init?.method).toBe('GET')
    const headers = Object.keys((seen[0].init?.headers ?? {}) as Record<string, string>).map((name) =>
      name.toLowerCase(),
    )
    expect(headers).toEqual(['accept'])
  })

  it('429：按 Retry-After 暂停限频器，抛 rate_limited 并带建议等待时间', async () => {
    let at = 1_000_000
    const { rest } = client(
      () => json({ code: -1003, msg: 'Too many requests' }, { status: 429, headers: { 'retry-after': '7' } }),
      {
        now: () => at,
      },
    )
    const error = await failure(rest.get('/x', {}, 1))
    expect(error).toBeInstanceOf(BinanceError)
    expect(error).toMatchObject({ kind: 'rate_limited', status: 429, retryAfterMs: 7000 })
    expect(error!.message).toContain('7 秒')
    expect(rest.limiter.state().pausedUntil).toBe(at + 7000)
  })

  it('429 没带 Retry-After：用默认暂停时间', async () => {
    const { rest } = client(() => json({}, { status: 429 }))
    expect(await failure(rest.get('/x', {}, 1))).toMatchObject({ kind: 'rate_limited', retryAfterMs: 5000 })
  })

  it('暂停期的目录和报价不重复请求，Retry-After 到期后恢复', async () => {
    let at = 1_000_000
    let limited = true
    const { rest, seen } = client(
      () => (limited ? json({}, { status: 429, headers: { 'retry-after': '7' } }) : json({ symbols: [] })),
      { now: () => at },
    )
    await expect(rest.get('/api/v3/exchangeInfo', {}, 1)).rejects.toMatchObject({ status: 429 })
    limited = false
    at += 6999
    await expect(rest.get('/api/v3/ticker/24hr', {}, 1)).rejects.toMatchObject({ status: 429 })
    expect(seen).toHaveLength(1)
    expect(rest.limiter.state().queued).toBe(0)
    at += 1
    await expect(rest.get('/api/v3/exchangeInfo', {}, 1)).resolves.toEqual({ symbols: [] })
    expect(seen).toHaveLength(2)
  })

  it('418（IP 被封）：单独一类，不会被当成可重试', async () => {
    const { rest } = client(() => json({}, { status: 418, headers: { 'retry-after': '120' } }))
    const error = await failure(rest.get('/x', {}, 1))
    expect(error).toMatchObject({ kind: 'banned', status: 418, retryAfterMs: 120_000 })
    let calls = 0
    const fresh = client(() => json({}, { status: 418 })).rest
    expect(
      await failure(withRetry(() => (calls++, fresh.get('/x', {}, 1)), { attempts: 3, backoffMs: 1 })),
    ).toMatchObject({ kind: 'banned' })
    expect(calls).toBe(1)
  })

  it('错误带结构化的上游原因（#1670）：币安自己的码优先，没有码是 http:<状态>，没有响应的不带', async () => {
    const rest = (reply: () => Response) => client(reply).rest.get('/x', {}, 1)
    expect(await failure(rest(() => new Response('', { status: 451 })))).toMatchObject({
      upstream: { code: 'http:451', status: 451 },
    })
    const api = new Response(JSON.stringify({ code: -1121, msg: 'Invalid symbol.' }), { status: 400 })
    expect(await failure(rest(() => api))).toMatchObject({ upstream: { code: '-1121', status: 400 } })
    expect((await failure(rest(() => new Response('<html>', { status: 200 }))))?.upstream).toBeUndefined()
  })

  it('451 与 403：地区或防火墙，说人话', async () => {
    expect((await failure(client(() => new Response('', { status: 451 })).rest.get('/x', {}, 1)))!.message).toContain(
      '地区',
    )
    expect(await failure(client(() => new Response('', { status: 403 })).rest.get('/x', {}, 1))).toMatchObject({
      kind: 'blocked',
      status: 403,
    })
  })

  it('币安的错误体（品种不存在 -1121）：抛 api，带币安的错误码与说明', async () => {
    const { rest } = client(() => json({ code: -1121, msg: 'Invalid symbol.' }, { status: 400 }))
    const error = await failure(rest.get('/x', {}, 1))
    expect(error).toMatchObject({ kind: 'api', status: 400, code: -1121 })
    expect(error!.message).toContain('Invalid symbol.')
  })

  it('5xx、不是 JSON、连不上：分别是 server / server / network', async () => {
    expect(await failure(client(() => json({ msg: 'x' }, { status: 503 })).rest.get('/x', {}, 1))).toMatchObject({
      kind: 'server',
    })
    expect(await failure(client(() => new Response('<html>', { status: 502 })).rest.get('/x', {}, 1))).toMatchObject({
      kind: 'server',
    })
    expect(await failure(client(() => new Response('<html>', { status: 200 })).rest.get('/x', {}, 1))).toMatchObject({
      kind: 'format',
    })
    expect(
      await failure(
        client(() => {
          throw new TypeError('fetch failed')
        }).rest.get('/x', {}, 1),
      ),
    ).toMatchObject({ kind: 'network' })
  })

  it('响应头里的已用权重校正限频器（别的程序也在用这个 IP 的额度）', async () => {
    const { rest } = client(() => json([], { headers: { 'x-mbx-used-weight-1m': '3000' } }))
    await rest.get('/x', {}, 2)
    expect(rest.limiter.state().used).toBeGreaterThanOrEqual(3000)
  })

  it('限频器排队：额度用完的请求等到窗口滑过去才发', async () => {
    let at = 0
    const limiter = createLimiter({ capacity: 10, windowMs: 1000, now: () => at })
    const seen: string[] = []
    const rest = createRestClient({
      product: 'spot',
      base: 'https://api.example.test',
      limiter,
      now: () => at,
      fetch: async (input) => (seen.push(typeof input === 'string' ? input : 'other'), json([])),
    })
    await rest.get('/a', {}, 10)
    const second = rest.get('/b', {}, 5)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(seen).toHaveLength(1)
    at = 1001
    limiter.pause(0)
    await second
    expect(seen).toHaveLength(2)
  })

  it('withRetry：限频、5xx、网络错误重试（按 Retry-After 或递增间隔），参数错误不重试', async () => {
    const waits: number[] = []
    const sleep = async (ms: number) => void waits.push(ms)
    let calls = 0
    const value = await withRetry(
      async () => {
        calls += 1
        if (calls === 1) throw new BinanceError('rate_limited', 'x', { retryAfterMs: 900 })
        if (calls === 2) throw new BinanceError('server', 'x')
        return 'ok'
      },
      { attempts: 3, backoffMs: 100, sleep },
    )
    expect(value).toBe('ok')
    expect(waits).toEqual([900, 200])
    let tries = 0
    await failure(
      withRetry(() => (tries++, Promise.reject(new BinanceError('api', 'x'))), { attempts: 3, backoffMs: 1, sleep }),
    )
    expect(tries).toBe(1)
    tries = 0
    await failure(
      withRetry(() => (tries++, Promise.reject(new BinanceError('network', 'x'))), {
        attempts: 3,
        backoffMs: 1,
        sleep,
      }),
    )
    expect(tries).toBe(3)
  })
})
