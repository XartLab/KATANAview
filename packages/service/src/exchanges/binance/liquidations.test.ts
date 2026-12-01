// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '@katanaview/market/wire/message'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { Liquidation } from '@katanaview/market/datafeed'
import type { FakeBinance } from '../../dev/fake-binance.ts'
import { createLiquidations, liquidationFromRaw, liquidationsFromFrame } from './liquidations.ts'
import { marketsOn, sampleExchange, until, wait } from '../../dev/binance-test-support.ts'

// 样本：fixtures/futures-force-order.json。永续的强平样本不是实录（云端连不上 fapi.binance.com），字段读自 2026-10-25 的币安文档，见该文件的 _source。
const sample = JSON.parse(
  readFileSync(new URL('./fixtures/futures-force-order.json', import.meta.url), 'utf8'),
) as Record<string, any>

let fake: FakeBinance
afterEach(async () => {
  await (fake as FakeBinance | undefined)?.close()
  fake = undefined as unknown as FakeBinance
})
const make = () => createLiquidations({ markets: marketsOn(fake), known: async () => true })
const signal = new AbortController().signal

describe('forceOrder 解析', () => {
  it('单品种：SELL = 多头被强平 → sell；价取成交均价，量取累计成交量，时间取成交时间', () => {
    expect(liquidationFromRaw(sample.forceOrder.data)).toEqual({
      id: '1568014460893-sell-9910-0.014',
      symbol: 'BTCUSDT',
      time: 1568014460893,
      price: 9910,
      amount: 0.014,
      side: 'sell',
    })
  })

  it('BUY = 空头被强平 → buy；成交均价和委托价不同时用成交均价', () => {
    expect(liquidationFromRaw(sample.allMarketForceOrder.data)).toMatchObject({
      symbol: 'ETHUSDT',
      side: 'buy',
      price: 251.5,
      amount: 0.5,
    })
  })

  it('没成交过（均价与累计量是 0）退到委托价与委托量', () => {
    expect(liquidationFromRaw(sample.notFilled)).toMatchObject({ price: 9900, amount: 0.03, side: 'sell' })
  })

  it('全市场那条流：对象和数组两种形状都认，只留要的品种', () => {
    expect(liquidationsFromFrame(sample.allMarketForceOrder.data, 'BTCUSDT')).toEqual([])
    expect(liquidationsFromFrame(sample.allMarketForceOrderArray.data, 'BTCUSDT')).toEqual([
      { id: '1568014461000-buy-9921-0.02', time: 1568014461000, price: 9921, amount: 0.02, side: 'buy' },
    ])
    expect(liquidationsFromFrame(sample.allMarketForceOrderArray.data, 'ETHUSDT')).toHaveLength(1)
  })

  it('币安以后多发的字段不影响；缺字段、方向不认识、数不对的整条丢掉，不猜', () => {
    expect(liquidationFromRaw(sample.withUnknownFields)).toMatchObject({ side: 'buy', price: 9931, amount: 0.04 })
    for (const bad of sample.missingFields) expect(liquidationFromRaw(bad)).toBeNull()
  })
})

describe('订阅强平', () => {
  const subscribe = (liquidations = make(), symbol = 'BTCUSDT-PERP.BINANCE') => {
    const got: Liquidation[] = []
    const status: [boolean, string | undefined][] = []
    const stop = liquidations.subscribeLiquidations(
      { symbol },
      (batch) => got.push(...batch),
      (ok, message) => status.push([ok, message === undefined ? undefined : textOf(message)]),
    )
    return { got, status, stop, liquidations }
  }
  const conn = () => fake.sockets('market')[0]

  it('永续订 <品种>@forceOrder，走 /market；来一笔推一笔，不碰 REST', async () => {
    fake = await sampleExchange()
    const { got, status, stop } = subscribe()
    await until(() => conn()?.streams.has('btcusdt@forceOrder') && status.some(([ok]) => ok))
    expect(fake.sockets('public')).toHaveLength(0)
    conn().push('btcusdt@forceOrder', sample.forceOrder.data)
    await until(() => got.length === 1)
    expect(got[0]).toMatchObject({ side: 'sell', price: 9910, amount: 0.014 })
    expect(fake.requests.filter((request) => request.path.includes('force'))).toHaveLength(0)
    stop()
  })

  it('同一笔不重复推；全市场形状的帧只推属于这个品种的', async () => {
    fake = await sampleExchange()
    const { got, status, stop } = subscribe()
    await until(() => conn()?.streams.has('btcusdt@forceOrder') && status.some(([ok]) => ok))
    conn().push('btcusdt@forceOrder', sample.forceOrder.data)
    conn().push('btcusdt@forceOrder', sample.forceOrder.data)
    conn().push('btcusdt@forceOrder', sample.allMarketForceOrderArray.data)
    await until(() => got.length === 2)
    await wait(30)
    expect(got.map((item) => item.side)).toEqual(['sell', 'buy'])
    stop()
  })

  it('没人订阅就断开；断线重连后继续收，不回补（币安没有强平历史）', async () => {
    fake = await sampleExchange()
    const { got, status, stop } = subscribe()
    await until(() => conn()?.streams.has('btcusdt@forceOrder') && status.some(([ok]) => ok))
    const first = conn()
    first.drop()
    await until(() => status.some(([ok, message]) => !ok && message !== undefined), '没有报断开')
    await until(() => fake.sockets('market')[0] !== undefined && fake.sockets('market')[0] !== first)
    await until(() => status.at(-1)![0])
    conn().push('btcusdt@forceOrder', sample.forceOrder.data)
    await until(() => got.length === 1)
    expect(fake.requests).toHaveLength(0)
    stop()
    await until(() => fake.sockets('market').length === 0, '没人订阅了连接还开着')
  })

  it('getLiquidations 只给这次运行里收到过的：按时间范围和条数截取，升序', async () => {
    fake = await sampleExchange()
    const liquidations = make()
    const { status, got, stop } = subscribe(liquidations)
    await until(() => conn()?.streams.has('btcusdt@forceOrder') && status.some(([ok]) => ok))
    conn().push('btcusdt@forceOrder', sample.forceOrder.data)
    conn().push('btcusdt@forceOrder', sample.notFilled)
    conn().push('btcusdt@forceOrder', sample.withUnknownFields)
    await until(() => got.length === 3)
    const ask = (extra: { start?: number; end?: number; limit: number }) =>
      liquidations.getLiquidations({ symbol: 'BTCUSDT-PERP.BINANCE', signal, ...extra })
    expect((await ask({ limit: 10 })).map((item) => item.time)).toEqual([1568014460893, 1568014462000, 1568014463000])
    expect((await ask({ limit: 2 })).map((item) => item.time)).toEqual([1568014462000, 1568014463000])
    expect((await ask({ limit: 10, start: 1568014462000, end: 1568014462500 })).map((item) => item.time)).toEqual([
      1568014462000,
    ])
    // 退订以后这段记录还在（给前端断线续传用）。
    stop()
    expect(await ask({ limit: 10 })).toHaveLength(3)
    // 没订阅过的品种没有历史。
    expect(await liquidations.getLiquidations({ symbol: 'ETHUSDT-PERP.BINANCE', limit: 10, signal })).toEqual([])
  })

  it('现货没有强平：订阅直接说没有，不开连接；历史给空', async () => {
    fake = await sampleExchange()
    const { got, status } = subscribe(make(), 'BTCUSDT.BINANCE')
    expect(status).toEqual([[false, expect.stringContaining('现货没有强平')]])
    await wait(50)
    expect(fake.history('spot')).toHaveLength(0)
    expect(got).toEqual([])
    expect(await make().getLiquidations({ symbol: 'BTCUSDT.BINANCE', limit: 10, signal })).toEqual([])
  })

  it('不是币安的品种：报出来', () => {
    const { status } = subscribe(createLiquidations({ markets: undefined as never, known: async () => true }), 'X.OKX')
    expect(status[0]).toEqual([false, expect.stringContaining('不是币安的品种')])
  })
})
