// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '@katanaview/market/wire/message'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { Trade } from '@katanaview/market/datafeed'
import type { FakeBinance } from '../../dev/fake-binance.ts'
import { createTrades, tradeFromRaw } from './trades.ts'
import {
  FAST,
  aggTradeRaw,
  futuresRest,
  futuresRoutes,
  marketsOn,
  sampleExchange,
  serveAggTrades,
  spotRest,
  until,
  wsMessages,
} from '../../dev/binance-test-support.ts'

let fake: FakeBinance
afterEach(async () => {
  await (fake as FakeBinance | undefined)?.close()
  fake = undefined as unknown as FakeBinance
})
const trades = () => createTrades({ markets: marketsOn(fake), known: async () => true, retryMs: FAST.retryMs })
const live = new AbortController().signal

describe('逐笔解析（真实样本）', () => {
  it('现货 REST：m=true（买方是做市方）→ 主动方是卖；m=false → 买', () => {
    const [a, b] = spotRest.spot_aggTrades_limit3
    expect(tradeFromRaw(a)).toMatchObject({
      id: '4091835851',
      time: 1792233951525,
      price: 81650.26,
      amount: 0.0003,
      side: 'sell',
    })
    expect(tradeFromRaw(b)).toMatchObject({ id: '4091835852', price: 81650.27, side: 'buy' })
  })

  it('永续 REST 与流（多了 nq、st 字段）和现货流都能解析', () => {
    expect(tradeFromRaw(futuresRest.fut_aggTrades_limit3[0])).toMatchObject({ price: 81617.2, side: 'buy' })
    expect(tradeFromRaw(wsMessages.spot_ws['btcusdt@aggTrade'][0].data)).toMatchObject({
      id: '4091837065',
      side: 'sell',
    })
    expect(tradeFromRaw({ a: 1 })).toBeNull()
  })
})

describe('历史逐笔 getTrades', () => {
  it('不带时间：最近的 limit 笔，升序；没有成交前后的买一卖一', async () => {
    fake = await sampleExchange()
    serveAggTrades(fake, 'spot', () => 50)
    const got = await trades().getTrades({ symbol: 'BTCUSDT.BINANCE', limit: 10, signal: live })
    expect(got.map((trade) => trade.id)).toEqual(Array.from({ length: 10 }, (_, i) => String(41 + i)))
    expect(got[0]).not.toHaveProperty('before')
    expect(got[0]).not.toHaveProperty('seq')
  })

  it('要得多就用 fromId 往左翻页（id 在一个品种里连续），页首尾相接', async () => {
    fake = await sampleExchange()
    serveAggTrades(fake, 'spot', () => 2600)
    const got = await trades().getTrades({ symbol: 'BTCUSDT.BINANCE', limit: 2300, signal: live })
    expect(got).toHaveLength(2300)
    expect(got[0].id).toBe('301')
    expect(got.at(-1)!.id).toBe('2600')
    for (let i = 1; i < got.length; i += 1) expect(Number(got[i].id) - Number(got[i - 1].id)).toBe(1)
    const calls = fake.requests
      .filter((request) => request.path === '/api/v3/aggTrades')
      .map((request) => request.query)
    expect(calls[0]).not.toHaveProperty('fromId')
    // 第一页是最近 1000 笔（id 1601..2600），之后每页的 fromId 比上一页最老的小 1000（到头了最小取 0）。
    expect(calls.slice(1).map((query) => query.fromId)).toEqual(['601', '0'])
  })

  it('start 把更早的丢掉并停止翻页；end 限定最晚', async () => {
    fake = await sampleExchange()
    serveAggTrades(fake, 'spot', () => 100)
    const got = await trades().getTrades({
      symbol: 'BTCUSDT.BINANCE',
      start: aggTradeRaw(60).T,
      end: aggTradeRaw(80).T,
      limit: 500,
      signal: live,
    })
    expect(got.map((trade) => trade.id)).toEqual(Array.from({ length: 21 }, (_, i) => String(60 + i)))
    expect(fake.requests.filter((request) => request.path === '/api/v3/aggTrades')).toHaveLength(1)
  })

  it('永续走 fapi', async () => {
    fake = await sampleExchange()
    serveAggTrades(fake, 'perp', () => 5)
    expect(await trades().getTrades({ symbol: 'BTCUSDT-PERP.BINANCE', limit: 3, signal: live })).toHaveLength(3)
    expect(fake.requests.at(-1)).toMatchObject({ product: 'perp', path: '/fapi/v1/aggTrades' })
  })
})

describe('实时逐笔 subscribeTrades', () => {
  const subscribe = async () => {
    const batches: Trade[][] = []
    const status: [boolean, string | undefined][] = []
    const stop = trades().subscribeTrades(
      { symbol: 'BTCUSDT.BINANCE' },
      (batch) => batches.push(batch),
      (ok, message) => status.push([ok, message === undefined ? undefined : textOf(message)]),
    )
    await until(() => fake.sockets('spot').length === 1 && status.some(([ok]) => ok))
    return { batches, status, stop, conn: () => fake.sockets('spot')[0] }
  }
  const ids = (batches: Trade[][]) => batches.flat().map((trade) => Number(trade.id))

  it('订 <品种>@aggTrade，来一笔推一笔；同一个 id 不重复推', async () => {
    fake = await sampleExchange()
    const { batches, conn, stop } = await subscribe()
    await until(() => conn().streams.has('btcusdt@bookTicker'))
    expect([...conn().streams].sort()).toEqual(['btcusdt@aggTrade', 'btcusdt@bookTicker'])
    conn().push('btcusdt@aggTrade', { e: 'aggTrade', ...aggTradeRaw(1) })
    conn().push('btcusdt@aggTrade', { e: 'aggTrade', ...aggTradeRaw(1) })
    conn().push('btcusdt@aggTrade', { e: 'aggTrade', ...aggTradeRaw(2) })
    await until(() => ids(batches).length === 2)
    expect(ids(batches)).toEqual([1, 2])
    stop()
  })

  it('带成交前后的买一卖一（现货，同一条连接，按到达顺序）：先到的更新是 before，后到的是 after', async () => {
    fake = await sampleExchange()
    const { batches, conn, stop } = await subscribe()
    await until(() => conn().streams.has('btcusdt@bookTicker'))
    const book = (bid: number, ask: number) => ({
      u: bid,
      s: 'BTCUSDT',
      b: String(bid),
      B: '1',
      a: String(ask),
      A: '2',
    })
    conn().push('btcusdt@bookTicker', book(100, 101))
    conn().push('btcusdt@aggTrade', { e: 'aggTrade', ...aggTradeRaw(1) })
    conn().push('btcusdt@bookTicker', book(100, 102))
    await until(() => batches.flat().length === 1)
    expect(batches.flat()[0]).toMatchObject({
      id: '1',
      before: { bid: 100, bidSize: 1, ask: 101, askSize: 2 },
      after: { bid: 100, ask: 102 },
    })
    expect(batches.flat()[0]).not.toHaveProperty('seq')
    stop()
  })

  it('永续：成交在 /market、买一卖一在 /public，按交易所时间配对（买一卖一先到也行）', async () => {
    fake = await sampleExchange()
    const batches: Trade[][] = []
    const status: boolean[] = []
    const markets = marketsOn(fake)
    const stop = createTrades({ markets, known: async () => true, retryMs: FAST.retryMs }).subscribeTrades(
      { symbol: 'BTCUSDT-PERP.BINANCE' },
      (batch) => batches.push(batch),
      (ok) => status.push(ok),
    )
    // 成交和买一卖一在两条连接上，到达先后不由测试定：成交先到、买一卖一流还没上线时按设计不等、不带前后盘口（见 top-of-book.ts）。
    // 所以推成交之前，用同一个流上排在被测订阅后面的探针确认：两条买一卖一都已被被测订阅处理（同一条消息按订阅先后同步分发）。
    let seen = 0
    const stopProbe = markets.perp.stream('public').subscribe('btcusdt@bookTicker', {
      message: () => (seen += 1),
      up() {},
      down() {},
    })
    await until(() => fake.sockets('market').length === 1 && fake.sockets('public').length === 1)
    await until(() => fake.sockets('public')[0].streams.has('btcusdt@bookTicker') && status.some(Boolean))
    const real = futuresRoutes.bookTicker.data // 2026-10-17 在真接口上抓的永续 bookTicker
    const book = (at: number, ask: string) => ({ ...real, T: at, E: at, a: ask })
    const t = aggTradeRaw(1).T
    fake.sockets('public')[0].push('btcusdt@bookTicker', book(t - 5, '81624.80'))
    fake.sockets('public')[0].push('btcusdt@bookTicker', book(t + 1, '81624.90'))
    await until(() => seen === 2)
    fake.sockets('market')[0].push('btcusdt@aggTrade', { e: 'aggTrade', ...aggTradeRaw(1) })
    await until(() => batches.flat().length === 1)
    expect(batches.flat()[0]).toMatchObject({ before: { ask: 81624.8 }, after: { ask: 81624.9 } })
    stopProbe()
    stop()
  })

  it('REST 取来的历史笔不带买一卖一', async () => {
    fake = await sampleExchange()
    serveAggTrades(fake, 'spot', () => 5)
    const got = await trades().getTrades({ symbol: 'BTCUSDT.BINANCE', limit: 5, signal: live })
    for (const trade of got) expect(trade).not.toHaveProperty('before')
  })

  it('断线重连后按 id 补上断开期间的成交（从最后一笔 id + 1 起），补完接着推，不重不漏', async () => {
    fake = await sampleExchange()
    let count = 3
    serveAggTrades(fake, 'spot', () => count)
    const { batches, conn, stop } = await subscribe()
    for (const id of [1, 2, 3]) conn().push('btcusdt@aggTrade', { e: 'aggTrade', ...aggTradeRaw(id) })
    await until(() => ids(batches).length === 3)
    const first = conn()
    count = 7 // 断开期间成交了 4..7
    first.drop()
    await until(() => fake.sockets('spot').length === 1 && fake.sockets('spot')[0] !== first, '没有重连')
    await until(() => ids(batches).length === 7, '没有补上')
    expect(ids(batches)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(fake.requests.filter((request) => request.path === '/api/v3/aggTrades').at(-1)!.query.fromId).toBe('4')
    // 补完之后的实时：7 号再来一次（重复）被忽略，8 号推出。
    fake.sockets('spot')[0].push('btcusdt@aggTrade', { e: 'aggTrade', ...aggTradeRaw(7) })
    fake.sockets('spot')[0].push('btcusdt@aggTrade', { e: 'aggTrade', ...aggTradeRaw(8) })
    await until(() => ids(batches).length === 8)
    expect(ids(batches).at(-1)).toBe(8)
    stop()
  })

  it('订阅以后一笔都没收到就断了：没有 id 可接，从订阅那一刻的时间起补', async () => {
    fake = await sampleExchange()
    const before = Date.now()
    fake.on('spot', '/api/v3/aggTrades', ({ query }) => ({
      body: Number(query.startTime) >= before ? [{ ...aggTradeRaw(1), T: before + 5 }] : [],
    }))
    const { batches, conn, stop } = await subscribe()
    const first = conn()
    first.drop()
    await until(() => fake.sockets('spot').length === 1 && fake.sockets('spot')[0] !== first)
    await until(() => ids(batches).length === 1, '没有补上')
    expect(Number(fake.requests.at(-1)!.query.startTime)).toBeGreaterThanOrEqual(before)
    stop()
  })

  it('补历史失败：报出来，实时照旧', async () => {
    fake = await sampleExchange()
    fake.on('spot', '/api/v3/aggTrades', { status: 400, body: { code: -1, msg: 'x' } })
    const { batches, status, conn, stop } = await subscribe()
    conn().push('btcusdt@aggTrade', { e: 'aggTrade', ...aggTradeRaw(1) })
    await until(() => ids(batches).length === 1)
    const first = conn()
    first.drop()
    await until(() => fake.sockets('spot').length === 1 && fake.sockets('spot')[0] !== first)
    await until(() => status.some(([, message]) => message?.includes('补逐笔失败')))
    fake.sockets('spot')[0].push('btcusdt@aggTrade', { e: 'aggTrade', ...aggTradeRaw(2) })
    await until(() => ids(batches).length === 2)
    stop()
  })
})
