// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startFakeBinanceAccounts } from '../dev/fake-binance-account.ts'
import { BINANCE_RULES } from './binance/rules.ts'
import { FAKE_CREDENTIALS } from '../dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../dev/fake-okx.ts'
import { createOkxPrivateRest } from './okx/account/rest.ts'
import { OKX_RULES } from './okx/rules.ts'
import { createRateMeter, createRatePacer, type VenueRules } from './rate-rules.ts'

const RULES: VenueRules = {
  landsMs: 1,
  pools: {
    weight: { limit: 10, windowMs: 1_000, per: 'ip' },
    orders: { limit: 2, windowMs: 1_000, per: 'user' },
    each: { limit: 1, windowMs: 1_000, per: 'user', each: 'instrument' },
  },
  routes: { read: { weight: 4 }, order: { weight: 1, orders: 1 }, one: { each: 1 } },
}

describe('按规则表记账', () => {
  it('一个请求同时花几个池；不够的时候一个都不扣，说清差哪个池、等多久', () => {
    let now = 0
    const meter = createRateMeter(RULES, { now: () => now })
    expect(meter.spend('order', { user: 'a' }).ok).toBe(true)
    now = 400
    expect(meter.spend('order', { user: 'a' }).ok).toBe(true)
    expect(meter.spend('order', { user: 'a' })).toEqual({ ok: false, pool: 'orders', limit: 2, waitMs: 600 })
    expect(meter.used('weight', { user: 'a' })).toBe(2)
    // 按账户算的池各算各的，按 IP 算的合在一起
    expect(meter.spend('order', { user: 'b' }).ok).toBe(true)
    expect(meter.used('weight', { user: 'b' })).toBe(3)
    now = 1_000
    expect(meter.spend('order', { user: 'a' }).ok).toBe(true)
  })

  it('按品种分开算；表里没有的接口直接报错', () => {
    const meter = createRateMeter(RULES)
    expect(meter.spend('one', { user: 'a', instrument: 'BTC' }).ok).toBe(true)
    expect(meter.spend('one', { user: 'a', instrument: 'ETH' }).ok).toBe(true)
    expect(meter.spend('one', { user: 'a', instrument: 'BTC' }).ok).toBe(false)
    expect(() => meter.spend('unknown', { user: 'a' })).toThrow('no entry for unknown')
  })

  it('交易所说超了：账上还有余量才算表不对，账上本来就满了的不算', async () => {
    const wrong: string[] = []
    const pace = createRatePacer(RULES, { isLimited: () => true, onMismatch: (route) => wrong.push(route) })
    const refused = () => Promise.reject(new Error('429'))
    await expect(pace('order', refused, { urgent: true })).rejects.toThrow('429')
    expect(wrong).toEqual(['order'])
    await expect(pace('order', refused, { urgent: true })).rejects.toThrow('429')
    expect(wrong).toEqual(['order'])
  })
})

describe('假 OKX 照真规则拒绝，真客户端不会撞上', () => {
  let fake: FakeOkx | null = null
  afterEach(async () => {
    await fake?.close()
    fake = null
  })
  const open = async () => {
    const okx = (fake = await startFakeOkx())
    return { okx, rest: createOkxPrivateRest({ credentials: FAKE_CREDENTIALS, env: 'demo', baseUrl: okx.url }) }
  }
  const { limit } = OKX_RULES.demo.pools['GET /api/v5/trade/orders-algo-pending']!

  it('一口气读得比额度多：排队，一次都没被拒', async () => {
    const { okx, rest } = await open()
    await Promise.all(Array.from({ length: limit + 5 }, () => rest.pendingAlgos('trigger')))
    expect(okx.limited).toEqual([])
  })

  it('急停的读法不排队：超出的那几个马上被 OKX 拒，不拖着', async () => {
    const { okx, rest } = await open()
    const all = await Promise.allSettled(Array.from({ length: limit + 5 }, () => rest.urgent!.pendingAlgos('trigger')))
    expect(all.filter((item) => item.status === 'rejected')).toHaveLength(5)
    expect(okx.limited).toHaveLength(5)
  })
})

describe('假币安照真规则拒绝', () => {
  it('下单次数用完：-1015，说清多久以后再试；读账户不受影响；表里现成的上限报在 exchangeInfo 里', async () => {
    const fake = await startFakeBinanceAccounts()
    try {
      const { limit, windowMs } = BINANCE_RULES.demo.pools.spotOrders10s!
      const send = () => fetch(`${fake.endpoints.spot}/api/v3/order`, { method: 'POST' })
      const statuses = await Promise.all(Array.from({ length: limit }, async () => (await send()).status))
      expect(statuses).not.toContain(429)
      const refused = await send()
      expect(refused.status).toBe(429)
      expect(await refused.json()).toMatchObject({ code: -1015 })
      expect(Number(refused.headers.get('retry-after'))).toBeLessThanOrEqual(windowMs / 1000)
      expect((await fetch(`${fake.endpoints.spot}/api/v3/account`)).status).not.toBe(429)
      const info = (await (await fetch(`${fake.endpoints.perp}/fapi/v1/exchangeInfo`)).json()) as {
        rateLimits: { limit: number }[]
      }
      expect(info.rateLimits[0]!.limit).toBe(BINANCE_RULES.demo.pools.perp!.limit)
    } finally {
      await fake.close()
    }
  })
})
