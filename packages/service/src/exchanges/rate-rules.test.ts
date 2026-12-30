// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { startFakeBinanceAccounts } from '../dev/fake-binance-account.ts'
import { BINANCE_RULES } from './binance/rules.ts'
import { FAKE_CREDENTIALS } from '../dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../dev/fake-okx.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import type { ExchangeLedgerSink, ReportSource } from './account-sink.ts'
import type { TradeOutcome } from './direct.ts'
import { createOkxAccountManager } from './okx/account/manager.ts'
import { createOkxPrivateRest } from './okx/account/rest.ts'
import { createOkxPrivateStream } from './okx/account/stream.ts'
import { createOkxTradeRest } from './okx/trade/rest.ts'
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

describe('随机跑：平常的读夹着急停的读，对着官方额度', () => {
  type Send = { after: number; urgent: boolean; delay: number }
  /** 假时钟跑一串请求；路上慢多少各不相同。返回平常的读被拒几次、误报几次。 */
  async function play(sends: Send[], limit: number) {
    const rules: VenueRules = {
      landsMs: 1,
      pools: { read: { limit, windowMs: 2_000, per: 'user' } },
      routes: { read: { read: 1 } },
    }
    let clock = 0
    const sleeping: { at: number; wake: () => void }[] = []
    const arrivals: { at: number; urgent: boolean }[] = []
    let wrong = 0
    const pace = createRatePacer(rules, {
      now: () => clock,
      wait: (ms) => new Promise<void>((wake) => sleeping.push({ at: clock + ms, wake })),
      isLimited: () => true,
      onMismatch: () => (wrong += 1),
    })
    const settle = () => new Promise<void>((done) => setImmediate(done))
    const wakeUntil = async (end: number) => {
      for (;;) {
        await settle()
        const next = sleeping.sort((a, b) => a.at - b.at)[0]
        if (!next || next.at > end) break
        sleeping.shift()
        clock = Math.max(clock, next.at)
        next.wake()
      }
    }
    for (const { after, urgent, delay } of sends) {
      await wakeUntil(clock + after)
      clock += after
      void pace('read', async () => void arrivals.push({ at: clock + delay, urgent }), { urgent })
    }
    await wakeUntil(Infinity)
    // 交易所按收到的先后算
    const official = createRateMeter(rules, { now: () => clock })
    let refused = 0
    for (const { at, urgent } of arrivals.sort((a, b) => a.at - b.at)) {
      clock = at
      if (!official.spend('read', { user: '' }).ok && !urgent) refused += 1
    }
    return { refused, wrong, sent: arrivals.length }
  }
  const sendsOf = (maxDelay: number, urgent: fc.Arbitrary<boolean>) =>
    fc.array(
      fc.record({ after: fc.integer({ min: 0, max: 400 }), urgent, delay: fc.integer({ min: 0, max: maxDelay }) }),
      {
        minLength: 1,
        maxLength: 60,
      },
    )

  it('快慢差不超过 200 毫秒：平常的读一次都不会被拒，也不丢', async () => {
    await fc.assert(
      fc.asyncProperty(sendsOf(199, fc.constant(false)), fc.integer({ min: 5, max: 20 }), async (sends, limit) => {
        expect(await play(sends, limit)).toEqual({ refused: 0, wrong: 0, sent: sends.length })
      }),
    )
  })

  it('急停的读占掉的额度也记账：后面平常的读让开', async () => {
    // 第一批过了 2 秒、按我们放长的窗口还没过：这时急停读满官方上限，接着的平常读要等它过去
    const burst = (after: number, count: number) =>
      Array.from({ length: count }, (_, n) => ({ after: n === 0 ? after : 0, urgent: true, delay: 0 }))
    const reads = Array.from({ length: 5 }, () => ({ after: 100, urgent: false, delay: 0 }))
    expect((await play([...burst(0, 9), ...burst(2_050, 10), ...reads], 10)).refused).toBe(0)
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

  it('有人扫端口问根路径：回 404，不当成漏登记的接口', async () => {
    const { okx } = await open()
    expect((await fetch(okx.url)).status).toBe(404)
  })

  it('急停的读法不排队：超出的那几个马上被 OKX 拒，不拖着', async () => {
    const { okx, rest } = await open()
    const all = await Promise.allSettled(Array.from({ length: limit + 5 }, () => rest.urgent.pendingAlgos('trigger')))
    expect(all.filter((item) => item.status === 'rejected')).toHaveLength(5)
    expect(okx.limited).toHaveLength(5)
  })

  it('急停从账户管理器拿到的就是不排队的读法', async () => {
    const { okx } = await open()
    const common = { credentials: FAKE_CREDENTIALS, env: 'demo' as const }
    const manager = createOkxAccountManager({
      vault: createMemoryVault(),
      makeRest: () => createOkxPrivateRest({ ...common, baseUrl: okx.url }),
      makeTrade: () => createOkxTradeRest({ ...common, baseUrl: okx.url }),
      makeStream: () => createOkxPrivateStream({ ...common, wsUrl: okx.wsUrl, reconnectMs: 20, log: () => {} }),
      metas: () => Promise.resolve(new Map()),
    })
    try {
      let source: ReportSource | null = null
      const sink: ExchangeLedgerSink = {
        link: () => {},
        snapshot: () => {},
        update: () => {},
        fillsState: () => Promise.resolve(null),
        begin: () => Promise.resolve(true),
        unresolvedSides: () => Promise.resolve([]),
        unresolvedNow: () => [],
        addSource: (added) => void (source = added),
      }
      manager.attachLedger(sink)
      await manager.configure('c1', { provider: 'okx', ...common })
      manager.connect('c1')
      await vi.waitFor(() => expect(manager.tradeSession()).not.toBeNull(), 5_000)
      const direct = source!.direct(`okx:${manager.tradeSession()!.uid}:demo`)!
      const pool = 'GET /api/v5/account/positions'
      const { limit } = OKX_RULES.demo.pools[pool]!
      await Promise.all(Array.from({ length: limit + 5 }, () => direct.positions()))
      // 连上时读过的也占额度，所以至少 5 次；排队的话一次都不会被拒
      expect(okx.limited.filter((item) => item === pool).length).toBeGreaterThanOrEqual(5)
    } finally {
      manager.close()
    }
  })

  it('额度用光时，下单、撤单、查单不排队：超出的马上被 OKX 拒，回「拒了」', async () => {
    const { okx } = await open()
    const rest = createOkxTradeRest({ credentials: FAKE_CREDENTIALS, env: 'demo', baseUrl: okx.url })
    const instId = 'BTC-USDT'
    const calls: [route: string, send: (n: number) => Promise<TradeOutcome<unknown>>][] = [
      [
        'POST /api/v5/trade/order',
        (n) =>
          rest.submit({
            instId,
            tdMode: 'cash',
            clOrdId: `C${n}`,
            tag: 'T',
            side: 'buy',
            ordType: 'limit',
            sz: '1',
            px: '1',
          }),
      ],
      ['POST /api/v5/trade/cancel-order', (n) => rest.cancel({ instId, clOrdId: `C${n}` })],
      ['GET /api/v5/trade/order', (n) => rest.order({ instId, clOrdId: `C${n}` })],
    ]
    for (const [route, send] of calls) {
      const { limit } = OKX_RULES.demo.pools[route]!
      const outcomes = await Promise.all(Array.from({ length: limit + 10 }, (_, n) => send(n)))
      expect(
        okx.limited.filter((item) => item === route),
        route,
      ).toHaveLength(10)
      expect(outcomes.filter((item) => item.kind === 'rejected').length, route).toBeGreaterThanOrEqual(10)
    }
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
