// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { Quote24h } from '@katanaview/market/instruments'
import type { FakeBinance } from '../../dev/fake-binance.ts'
import { createQuotes } from './quotes.ts'
import { futuresRest, marketsOn, sampleExchange, spotRest, until, wait } from '../../dev/binance-test-support.ts'

let fake: FakeBinance
afterEach(async () => {
  await (fake as FakeBinance | undefined)?.close()
  fake = undefined as unknown as FakeBinance
})

const mini = (symbol: string, close: number, open: number, quote: number) => ({
  e: '24hrMiniTicker',
  s: symbol,
  c: String(close),
  o: String(open),
  h: '0',
  l: '0',
  v: '1',
  q: String(quote),
})
const mark = (symbol: string, price: number, rate: number) => ({
  e: 'markPriceUpdate',
  E: 1_790_000_000_000,
  s: symbol,
  p: String(price),
  r: String(rate),
})

describe('24 小时行情', () => {
  it('REST 一次取全部：现货发 type=MINI；最新价、涨跌幅（%）、成交额来自真实样本', async () => {
    fake = await sampleExchange()
    const quotes = createQuotes(marketsOn(fake))
    await quotes.load()
    expect(fake.requests.find((request) => request.path === '/api/v3/ticker/24hr')!.query).toEqual({ type: 'MINI' })
    const spot = quotes.snapshot().get('BTCUSDT.BINANCE')!
    expect(spot.last).toBe(Number(spotRest.spot_ticker24hr.lastPrice))
    const open = Number(spotRest.spot_ticker24hr.openPrice)
    expect(spot.changePercent).toBeCloseTo(((spot.last - open) / open) * 100, 9)
    expect(spot.quoteVolume).toBe(Number(spotRest.spot_ticker24hr.quoteVolume))
    const perp = quotes.snapshot().get('BTCUSDT-PERP.BINANCE')!
    expect(perp.last).toBe(Number(futuresRest.fut_ticker24hr.lastPrice))
    expect(perp.fundingRate).toBeUndefined() // 资金费率要等标记价流
  })

  it('一个产品取不到（永续被地区限制）：另一个照给；都取不到才报错', async () => {
    fake = await sampleExchange()
    fake.on('perp', '/fapi/v1/ticker/24hr', { status: 451, body: {} })
    const quotes = createQuotes(marketsOn(fake))
    await quotes.load()
    expect([...quotes.snapshot().keys()]).toEqual(['BTCUSDT.BINANCE'])
    fake.on('spot', '/api/v3/ticker/24hr', { status: 451, body: {} })
    await expect(createQuotes(marketsOn(fake)).load()).rejects.toMatchObject({ kind: 'blocked' })
  })

  it('订阅：先给 REST 的当前值；!miniTicker@arr 来了更新就推（只推订阅者要的 ref）', async () => {
    fake = await sampleExchange()
    const quotes = createQuotes(marketsOn(fake), { pollMs: 60_000 })
    const got: ReadonlyMap<string, Quote24h>[] = []
    const stop = quotes.subscribe(['BTCUSDT.BINANCE'], (batch) => got.push(batch))
    await until(() => got.length === 1)
    expect(got[0].get('BTCUSDT.BINANCE')!.last).toBe(81650.26)
    await until(() => fake.sockets('spot').length === 1 && fake.sockets('spot')[0].streams.has('!miniTicker@arr'))
    fake.sockets('spot')[0].push('!miniTicker@arr', [mini('BTCUSDT', 82000, 80000, 123456), mini('ETHUSDT', 1, 1, 1)])
    await until(() => got.length === 2)
    expect(got[1].size).toBe(1)
    expect(got[1].get('BTCUSDT.BINANCE')).toMatchObject({ last: 82000, changePercent: 2.5, quoteVolume: 123456 })
    expect(got[1].get('BTCUSDT.BINANCE')!.markPrice).toBeUndefined() // 现货没有标记价
    stop()
    await until(() => fake.sockets('spot').length === 0)
  })

  it('永续：标记价流给资金费率，持仓量 = REST 的基础币数量 × 标记价（计价货币口径）', async () => {
    fake = await sampleExchange()
    const quotes = createQuotes(marketsOn(fake), { pollMs: 60_000 })
    const got: ReadonlyMap<string, Quote24h>[] = []
    const stop = quotes.subscribe(['BTCUSDT-PERP.BINANCE'], (batch) => got.push(batch))
    await until(() => got.length >= 1)
    await until(() => fake.sockets('market').length === 1 && fake.sockets('market')[0].streams.has('!markPrice@arr'))
    // 持仓量先到（REST），再来标记价。
    await until(() => fake.count('perp', '/fapi/v1/openInterest') >= 1)
    fake.sockets('market')[0].push('!markPrice@arr', [mark('BTCUSDT', 80000, 0.0001)])
    await until(() => got.some((batch) => batch.get('BTCUSDT-PERP.BINANCE')?.fundingRate === 0.0001))
    const latest = got
      .findLast((batch) => batch.get('BTCUSDT-PERP.BINANCE')?.fundingRate !== undefined)!
      .get('BTCUSDT-PERP.BINANCE')!
    expect(latest.openInterest).toBeCloseTo(Number(futuresRest.fut_openInterest.openInterest) * 80000, 3)
    // 时间是币安给的，不是收到的时刻（强平按它认新价，#3260）
    expect(latest).toMatchObject({ markPrice: 80000, markTime: 1_790_000_000_000 })
    stop()
  })

  it('持仓量只对订阅了的永续轮询；现货订阅者不会引来 fapi 请求', async () => {
    fake = await sampleExchange()
    const quotes = createQuotes(marketsOn(fake), { pollMs: 60_000 })
    const stop = quotes.subscribe(['BTCUSDT.BINANCE'], () => {})
    await wait(100)
    expect(fake.count('perp', '/fapi/v1/openInterest')).toBe(0)
    expect(fake.sockets('market')).toHaveLength(0)
    stop()
  })

  it('多个订阅者共用一个持仓量轮询：同一个永续不会因为订阅者多而被重复请求；全退订后停', async () => {
    fake = await sampleExchange()
    const markets = marketsOn(fake)
    const get = vi.spyOn(markets.perp.rest, 'get')
    // 只控制轮询周期；本地 HTTP、超时与 readiness 检查仍用真实时钟。
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const timersBefore = vi.getTimerCount()
    const stops: (() => void)[] = []
    try {
      const quotes = createQuotes(markets, { pollMs: 100 })
      for (const refs of [
        ['BTCUSDT-PERP.BINANCE'],
        ['BTCUSDT-PERP.BINANCE'],
        ['BTCUSDT-PERP.BINANCE', 'ETHUSDT-PERP.BINANCE'],
      ])
        stops.push(quotes.subscribe(refs, () => {}))
      const countOf = (symbol: string) =>
        fake.requests.filter((request) => request.path === '/fapi/v1/openInterest' && request.query.symbol === symbol)
          .length
      const interestCall = (index: number) => get.mock.calls[index][0] === '/fapi/v1/openInterest'
      const settledRound = async (count: number) => {
        await until(() => countOf('BTCUSDT') >= count && countOf('ETHUSDT') >= count)
        // 服务器收到请求不等于客户端已经读完响应；等这些真实请求完成再推进下一轮。
        await Promise.all(get.mock.results.filter((_, index) => interestCall(index)).map((result) => result.value))
        expect(countOf('BTCUSDT')).toBe(count)
        expect(countOf('ETHUSDT')).toBe(count)
      }
      await settledRound(1)
      for (let count = 2; count <= 4; count++) {
        await vi.advanceTimersByTimeAsync(100)
        await settledRound(count)
      }
      stops.splice(0).forEach((stop) => stop())
      expect(vi.getTimerCount()).toBe(timersBefore)
      const settled = fake.count('perp', '/fapi/v1/openInterest')
      const attempted = get.mock.calls.filter((_, index) => interestCall(index)).length
      await vi.advanceTimersByTimeAsync(300)
      expect(fake.count('perp', '/fapi/v1/openInterest')).toBe(settled)
      expect(get.mock.calls.filter((_, index) => interestCall(index))).toHaveLength(attempted)
    } finally {
      stops.splice(0).forEach((stop) => stop())
      get.mockRestore()
      vi.useRealTimers()
    }
  })

  it('断流要报；断着的时候标记价、持仓量也不把旧价推出去，重订也拿不到；连回来用 REST 重取', async () => {
    fake = await sampleExchange()
    const quotes = createQuotes(marketsOn(fake), { pollMs: 20 })
    const REF = 'BTCUSDT-PERP.BINANCE'
    const seen: (number | boolean)[] = []
    const stop = quotes.subscribe(
      [REF],
      (batch) => seen.push(batch.get(REF)!.last),
      (live) => seen.push(live),
    )
    const live = () => fake.sockets('market').find((socket) => socket.streams.has('!miniTicker@arr'))
    await until(() => live() !== undefined && seen.includes(true))
    live()!.push('!miniTicker@arr', [mini('BTCUSDT', 110, 100, 1)])
    await until(() => seen.at(-1) === 110)
    // 断开，行情的 REST 也取不到；持仓量的 REST 还通着，照样在轮询
    fake.on('perp', '/fapi/v1/ticker/24hr', { status: 500, body: {} })
    fake.on('spot', '/api/v3/ticker/24hr', { status: 500, body: {} })
    live()!.drop()
    await until(() => seen.includes(false))
    const lost = seen.lastIndexOf(false)
    await wait(120)
    expect(seen.slice(lost).filter((item) => typeof item === 'number')).toEqual([])
    stop()
    const again: number[] = []
    const stopAgain = quotes.subscribe([REF], (batch) => again.push(batch.get(REF)!.last))
    await wait(120)
    expect(again).toEqual([])
    stopAgain()
  })

  it('断了又连上：没有新成交的冷门品种也用 REST 重取到现在的价', async () => {
    fake = await sampleExchange()
    const quotes = createQuotes(marketsOn(fake), { pollMs: 60_000 })
    const REF = 'BTCUSDT.BINANCE'
    const seen: (number | boolean)[] = []
    const stop = quotes.subscribe(
      [REF],
      (batch) => seen.push(batch.get(REF)!.last),
      (live) => seen.push(live),
    )
    await until(() => seen.includes(true) && seen.some((item) => typeof item === 'number'))
    fake.on('spot', '/api/v3/ticker/24hr', { body: [{ ...spotRest.spot_ticker24hr, lastPrice: '70000' }] })
    fake.sockets('spot')[0].drop()
    await until(() => seen.at(-1) === 70000)
    expect(seen.slice(seen.indexOf(false))).toEqual([false, true, 70000])
    stop()
  })

  it('挂了很久才回来的 REST 不盖掉流已经推过的新价，换品种再换回来也一样', async () => {
    fake = await sampleExchange()
    let release: () => void = () => {}
    const hung = new Promise<void>((resolve) => (release = resolve))
    const old = [{ ...spotRest.spot_ticker24hr, lastPrice: '100' }]
    fake.on('spot', '/api/v3/ticker/24hr', async (_request, count) => {
      if (count === 1) await hung
      // 换回来以后重取失败：只剩挂着的那一趟
      return count === 1 ? { body: old } : { status: 500, body: {} }
    })
    const quotes = createQuotes(marketsOn(fake), { pollMs: 60_000 })
    const REF = 'BTCUSDT.BINANCE'
    const seen: number[] = []
    const watch = (ref: string) => quotes.subscribe([ref], (batch) => seen.push(batch.get(ref)!.last))
    const streaming = () => fake.sockets('spot').find((socket) => socket.streams.has('!miniTicker@arr'))
    const stop = watch(REF)
    await until(() => streaming() !== undefined)
    await wait(30)
    streaming()!.push('!miniTicker@arr', [mini('BTCUSDT', 111, 100, 1)])
    await until(() => seen.at(-1) === 111)
    stop()
    const stopOther = watch('ETHUSDT.BINANCE')
    await wait(30)
    stopOther()
    seen.length = 0
    const stopAgain = watch(REF)
    await wait(50)
    release()
    await wait(100)
    expect(seen).toEqual([])
    expect(quotes.snapshot().get(REF)!.last).toBe(111)
    stopAgain()
  })

  /** 流推 E=T+firstE 的 108，断开重连，REST 回 closeTime=T+rest 的 111。 */
  async function reconnect(firstE: number, rest: number) {
    const T = 1_792_234_000_000
    fake = await sampleExchange()
    const quotes = createQuotes(marketsOn(fake), { pollMs: 60_000 })
    const REF = 'BTCUSDT.BINANCE'
    const seen: (number | boolean)[] = []
    const stop = quotes.subscribe(
      [REF],
      (batch) => seen.push(batch.get(REF)!.last),
      (live) => seen.push(live),
    )
    await until(() => seen.includes(true) && seen.some((item) => typeof item === 'number'))
    const push = (after: number, price: number) =>
      fake
        .sockets('spot')
        .at(-1)!
        .push('!miniTicker@arr', [{ ...mini('BTCUSDT', price, 100, 1), E: T + after }])
    push(firstE, 108)
    await until(() => seen.at(-1) === 108)
    fake.on('spot', '/api/v3/ticker/24hr', {
      body: [{ ...spotRest.spot_ticker24hr, lastPrice: '111', closeTime: T + rest }],
    })
    fake.sockets('spot')[0].drop()
    await until(() => seen.includes(false) && typeof seen.at(-1) === 'number')
    return { seen, push, stop }
  }

  it('重连后 REST 给了更新的价：迟到的旧 miniTicker 按交易所时间比，不盖回去；更新的照推', async () => {
    const { seen, push, stop } = await reconnect(6800, 7400)
    expect(seen.at(-1)).toBe(111)
    push(6900, 109)
    await wait(50)
    expect(seen.at(-1)).toBe(111)
    push(7500, 112)
    await until(() => seen.at(-1) === 112)
    expect(seen).not.toContain(109)
    stop()
  })

  it('重连后 REST 的交易所时间比手上的还早：留着手上较新的价，照样恢复现价', async () => {
    const { seen, stop } = await reconnect(7400, 6900)
    expect(seen.slice(seen.indexOf(false))).toEqual([false, true, 108])
    stop()
  })

  it('刷新时永续取到了、现货没取到：现货的旧价不跟着算新的', async () => {
    fake = await sampleExchange()
    let time = 1_000_000
    const quotes = createQuotes(marketsOn(fake), { pollMs: 60_000, now: () => time })
    await quotes.load()
    time += 90_000
    fake.on('spot', '/api/v3/ticker/24hr', { status: 500, body: {} })
    await quotes.load()
    const seen: number[] = []
    const stop = quotes.subscribe(['BTCUSDT.BINANCE'], (batch) => seen.push(batch.get('BTCUSDT.BINANCE')!.last))
    await wait(150)
    expect(seen).toEqual([])
    stop()
  })

  it('持仓量轮询碰到限频就收手，不继续顶着发', async () => {
    fake = await sampleExchange()
    fake.on('perp', '/fapi/v1/openInterest', { status: 429, headers: { 'retry-after': '1' }, body: {} })
    const quotes = createQuotes(marketsOn(fake), { pollMs: 60_000 })
    const stop = quotes.subscribe(['BTCUSDT-PERP.BINANCE', 'ETHUSDT-PERP.BINANCE'], () => {})
    await wait(150)
    expect(fake.count('perp', '/fapi/v1/openInterest')).toBe(1)
    stop()
  })
})
