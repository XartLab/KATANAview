// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { FakeBinance } from '../../dev/fake-binance.ts'
import { futuresRest, marketsOn, sampleExchange, spotRest } from '../../dev/binance-test-support.ts'
import { createCatalog } from './catalog.ts'
import { createTickers, TICKERS_TTL_MS } from './tickers.ts'

let fake: FakeBinance
afterEach(async () => {
  await (fake as FakeBinance | undefined)?.close()
  fake = undefined as unknown as FakeBinance
})

async function setup(now: () => number = Date.now) {
  fake = await sampleExchange()
  fake.on('perp', '/fapi/v1/premiumIndex', { body: [futuresRest.fut_premiumIndex] })
  const markets = marketsOn(fake)
  return createTickers(markets, createCatalog(markets), now)
}

const hits = (path: string) => fake.requests.filter((request) => request.path === path).length

describe('crypto.tickers（#705）', () => {
  it('现货与永续一行一个：价格、最高最低、成交额来自真实样本，资金费率换成百分数，现货没有资金费率', async () => {
    const query = await setup()
    const table = await query({})
    expect(table.source).toEqual({ provider: 'binance', fallback: false })
    const spot = spotRest.spot_ticker24hr
    const perp = futuresRest.fut_ticker24hr
    expect(table.rows).toEqual([
      {
        symbol: 'BTCUSDT.BINANCE',
        base: 'BTC',
        product: 'spot',
        last: Number(spot.lastPrice),
        changePercent: ((Number(spot.lastPrice) - Number(spot.openPrice)) / Number(spot.openPrice)) * 100,
        high: Number(spot.highPrice),
        low: Number(spot.lowPrice),
        quoteVolume: Number(spot.quoteVolume),
        fundingRate: null,
      },
      {
        symbol: 'BTCUSDT-PERP.BINANCE',
        base: 'BTC',
        product: 'perp',
        last: Number(perp.lastPrice),
        changePercent: ((Number(perp.lastPrice) - Number(perp.openPrice)) / Number(perp.openPrice)) * 100,
        high: Number(perp.highPrice),
        low: Number(perp.lowPrice),
        quoteVolume: Number(perp.quoteVolume),
        fundingRate: Number(futuresRest.fut_premiumIndex.lastFundingRate) * 100,
      },
    ])
    expect(fake.requests.find((request) => request.path === '/api/v3/ticker/24hr')!.query).toEqual({ type: 'MINI' })
  })

  it('十秒内再取、同时取：只拉一次；过了十秒重拉', async () => {
    let now = 1_000_000
    const query = await setup(() => now)
    await Promise.all([query({}), query({})])
    await query({})
    expect(hits('/api/v3/ticker/24hr')).toBe(1)
    now += TICKERS_TTL_MS
    await query({})
    expect(hits('/api/v3/ticker/24hr')).toBe(2)
  })

  it('永续被地区限制：只给现货，来源写明缺永续；两个都取不到报原因', async () => {
    const query = await setup()
    fake.on('perp', '/fapi/v1/ticker/24hr', { status: 451, body: {} })
    const table = await query({})
    expect(table.rows.map((row) => row.product)).toEqual(['spot'])
    expect(table.source).toMatchObject({ fallback: true, difference: expect.stringContaining('No Binance perp rows') })
    await fake.close()
    const failing = await setup()
    fake.on('perp', '/fapi/v1/ticker/24hr', { status: 451, body: {} })
    fake.on('spot', '/api/v3/ticker/24hr', { status: 451, body: {} })
    await expect(failing({})).rejects.toMatchObject({ code: 'source_error', reason: { code: 'source_unsupported' } })
  })

  it('永续的品种目录拉不到、行情拉到了：也只给现货，来源写明缺永续（不静默少一半）', async () => {
    const query = await setup()
    fake.on('perp', '/fapi/v1/exchangeInfo', { status: 451, body: {} })
    const table = await query({})
    expect(table.rows.map((row) => row.product)).toEqual(['spot'])
    expect(table.source).toMatchObject({ fallback: true, difference: expect.stringContaining('No Binance perp rows') })
  })

  it('不收参数', async () => {
    const query = await setup()
    await expect(query({ count: 1 })).rejects.toMatchObject({ code: 'invalid_request' })
  })
})
