// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { FakeBinance } from '../../dev/fake-binance.ts'
import { CATALOG_TTL_MS, createCatalog } from './catalog.ts'
import { futuresRest, marketsOn, sampleExchange, spotRest } from '../../dev/binance-test-support.ts'

let fake: FakeBinance
afterEach(() => fake.close())

describe('币安品种目录', () => {
  it('现货与永续合在一起，现货发 symbolStatus=TRADING，永续不带参数', async () => {
    fake = await sampleExchange()
    const catalog = createCatalog(marketsOn(fake))
    const all = await catalog.all()
    expect(all.map((item) => item.ref).sort()).toEqual(['BTCUSDT-PERP.BINANCE', 'BTCUSDT.BINANCE'])
    const spot = fake.requests.find((request) => request.product === 'spot')!
    expect(spot.query).toEqual({ showPermissionSets: 'false', symbolStatus: 'TRADING' })
  })

  it('缓存 30 分钟，期间并发的多次调用只发一次请求；过期以后重取', async () => {
    fake = await sampleExchange()
    let at = 1_000_000
    const catalog = createCatalog(marketsOn(fake), () => at)
    await Promise.all([catalog.all(), catalog.all(), catalog.has('BTCUSDT.BINANCE')])
    expect(fake.count('spot', '/api/v3/exchangeInfo')).toBe(1)
    at += CATALOG_TTL_MS - 1
    await catalog.all()
    expect(fake.count('spot', '/api/v3/exchangeInfo')).toBe(1)
    at += 2
    await catalog.all()
    expect(fake.count('spot', '/api/v3/exchangeInfo')).toBe(2)
  })

  it('has：目录里有的真，没有的、不是币安格式的假', async () => {
    fake = await sampleExchange()
    const catalog = createCatalog(marketsOn(fake))
    expect(await catalog.has('BTCUSDT.BINANCE')).toBe(true)
    expect(await catalog.has('BTCUSDT-PERP.BINANCE')).toBe(true)
    expect(await catalog.has('NOPEUSDT.BINANCE')).toBe(false)
    expect(await catalog.has('BTCUSDT.SIM')).toBe(false)
  })

  it('一个产品拉不下来（永续被地区限制）不拖垮另一个：现货照给，永续的错留给单独问永续的人', async () => {
    fake = await sampleExchange()
    fake.on('perp', '/fapi/v1/exchangeInfo', { status: 451, body: {} })
    const catalog = createCatalog(marketsOn(fake))
    expect((await catalog.all()).map((item) => item.ref)).toEqual(['BTCUSDT.BINANCE'])
    await expect(catalog.of('perp')).rejects.toMatchObject({ kind: 'blocked', status: 451 })
  })

  it('两个产品都拉不下来才报错，错误原样带出（让连接窗口能显示真实原因）', async () => {
    fake = await sampleExchange()
    fake.on('spot', '/api/v3/exchangeInfo', { status: 451, body: {} })
    fake.on('perp', '/fapi/v1/exchangeInfo', { status: 451, body: {} })
    await expect(createCatalog(marketsOn(fake)).all()).rejects.toMatchObject({ kind: 'blocked' })
  })

  it('刷新失败时旧目录比没有强', async () => {
    fake = await sampleExchange()
    let at = 0
    const catalog = createCatalog(marketsOn(fake), () => at)
    expect(await catalog.all()).toHaveLength(2)
    fake.on('spot', '/api/v3/exchangeInfo', { status: 503, body: {} })
    at += CATALOG_TTL_MS + 1
    expect((await catalog.all()).map((item) => item.ref)).toContain('BTCUSDT.BINANCE')
  })

  it('用交易所自己报的权重上限校准限频器（现货 6000、永续 2400，各留 20% 余量）', async () => {
    fake = await sampleExchange()
    const markets = marketsOn(fake)
    await createCatalog(markets).all()
    expect(spotRest.spot_exchangeInfo_BTCUSDT.rateLimits[0].limit).toBe(6000)
    expect(futuresRest.fut_exchangeInfo_BTCUSDT.rateLimits[0].limit).toBe(2400)
    // 容量 = 上限 × 0.8 = 1920，exchangeInfo 自己已经花了 1：再要 1919 立刻放行，再多 1 就要排队。
    expect(markets.spot.rest.limiter.state().queued).toBe(0)
    const probe = async (market: typeof markets.spot, weight: number) => {
      let released = false
      void market.rest.limiter.acquire(weight).then(() => (released = true))
      await new Promise((resolve) => setTimeout(resolve, 10))
      return released
    }
    expect(await probe(markets.perp, 1919)).toBe(true)
    expect(await probe(markets.perp, 1)).toBe(false)
  })
})
