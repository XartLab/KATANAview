// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createLimiter } from '../../limiter.ts'
import { createPrivateRest, signOf } from './rest.ts'

const credentials = { apiKey: 'my-api-key', apiSecret: 'my-api-secret' }
const rest = (answer: () => Response | Promise<Response>, seen: { url: string; init?: RequestInit }[] = []) =>
  createPrivateRest({
    env: 'demo',
    base: 'https://demo-api.binance.com',
    credentials,
    limiter: createLimiter({ capacity: 1000, windowMs: 60_000 }),
    now: () => 1_700_000_000_000,
    fetch: (async (url: string, init?: RequestInit) => {
      seen.push({ url, init })
      return answer()
    }) as typeof fetch,
  })
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

describe('币安签名请求', () => {
  it('签名照官方文档的例子（rest-api.md 的 HMAC 示例）', () => {
    expect(
      signOf(
        'symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559',
        'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j',
      ),
    ).toBe('c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71')
  })

  it('Key 在头里、签的是整串参数，密钥不出现在地址里，不跟跳转', async () => {
    const seen: { url: string; init?: RequestInit }[] = []
    await rest(() => json(200, {}), seen).call('GET', '/api/v3/account', { symbol: 'BTCUSDT', skipped: undefined })
    const query = 'symbol=BTCUSDT&timestamp=1700000000000'
    expect(seen[0]!.url).toBe(
      `https://demo-api.binance.com/api/v3/account?${query}&signature=${signOf(query, credentials.apiSecret)}`,
    )
    expect(seen[0]!.init).toMatchObject({ redirect: 'error', headers: { 'X-MBX-APIKEY': credentials.apiKey } })
  })

  it.each([
    ['交易所拒了', () => json(400, { code: -2010, msg: 'insufficient balance' }), 'rejected'],
    ['限频，没执行', () => json(429, { code: -1003, msg: 'too many' }), 'rejected'],
    ['5xx', () => json(503, {}), 'unknown'],
    ['币安说不知道', () => json(400, { code: -1007, msg: 'Timeout' }), 'unknown'],
    ['回的不是 JSON', () => new Response('<html>', { status: 200 }), 'unknown'],
    ['断了', () => Promise.reject(new Error('socket hang up')), 'unknown'],
  ] as const)('下单的结果：%s', async (_name, answer, kind) => {
    expect((await rest(answer).trade('POST', '/api/v3/order')).kind).toBe(kind)
  })

  it('被限频以后：下单不排队，马上说没发；等过了也不会再冒出来', async () => {
    const seen: { url: string }[] = []
    const limited = () =>
      new Response('{"code":-1003,"msg":"too many"}', { status: 429, headers: { 'retry-after': '1' } })
    const limiter = createLimiter({ capacity: 1000, windowMs: 60_000 })
    const client = createPrivateRest({
      env: 'demo',
      base: 'http://x',
      credentials,
      limiter,
      fetch: (async (url: string) => {
        seen.push({ url })
        return seen.length === 1 ? limited() : json(200, {})
      }) as typeof fetch,
    })
    await client.trade('POST', '/api/v3/order')
    const outcome = await client.trade('POST', '/api/v3/order')
    expect(outcome).toMatchObject({ kind: 'rejected', code: 'paused' })
    await expect(client.call('GET', '/api/v3/account')).rejects.toMatchObject({ code: 'paused' })
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    expect(seen).toHaveLength(1)
    expect((await client.trade('POST', '/api/v3/order')).kind).toBe('ok')
  })

  it('读的把权重用满了：下单不等它', async () => {
    const limiter = createLimiter({ capacity: 20, windowMs: 60_000 })
    const client = createPrivateRest({
      env: 'demo',
      base: 'http://x',
      credentials,
      limiter,
      fetch: (async () => json(200, {})) as typeof fetch,
    })
    await client.call('GET', '/api/v3/account')
    void client.call('GET', '/api/v3/account')
    expect((await client.trade('POST', '/api/v3/order')).kind).toBe('ok')
    expect(limiter.state()).toMatchObject({ used: 21, queued: 1 })
  })

  it('失败原因里不带密钥', async () => {
    const leak = () => json(400, { code: -1, msg: `bad ${credentials.apiKey} ${credentials.apiSecret}` })
    expect(JSON.stringify(await rest(leak).trade('POST', '/api/v3/order'))).not.toMatch(/my-api/)
    await expect(rest(leak).call('GET', '/api/v3/account')).rejects.toMatchObject({ raw: 'bad *** ***' })
  })
})
