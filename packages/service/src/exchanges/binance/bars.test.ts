// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '@katanaview/market/wire/message'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { Bar } from '@katanaview/market/datafeed'
import type { FakeBinance } from '../../dev/fake-binance.ts'
import { barFromRow, barFromStream, createBars, intervalMs } from './bars.ts'
import {
  FAST,
  T0,
  klineEvent,
  klineRow,
  marketsOn,
  sampleExchange,
  serveKlines,
  until,
  wait,
  wsMessages,
  futuresRoutes,
} from '../../dev/binance-test-support.ts'

let fake: FakeBinance
afterEach(async () => {
  await (fake as FakeBinance | undefined)?.close()
  fake = undefined as unknown as FakeBinance
})
const MINUTE = 60_000

function bars(extra: { known?: boolean } = {}) {
  return createBars({ markets: marketsOn(fake), known: async () => extra.known ?? true, retryMs: FAST.retryMs })
}
const live = new AbortController().signal

describe('K 线解析（真实样本）', () => {
  it('REST 行：现货与永续的真实样本都能解析，买入量也带上', () => {
    const row = barFromRow([
      1792233780000,
      '81671.96000000',
      '81671.96000000',
      '81658.19000000',
      '81658.19000000',
      '1.59179000',
      1792233839999,
      '129991.35',
      424,
      '0.30669000',
      '25046.9',
      '0',
    ])
    expect(row).toEqual({
      time: 1792233780000,
      open: 81671.96,
      high: 81671.96,
      low: 81658.19,
      close: 81658.19,
      volume: 1.59179,
      buyVolume: 0.30669,
    })
    expect(barFromRow(['x'])).toBeNull()
  })

  it('流里的 kline：现货与永续（多了 st 字段）的真实消息都能解析；周期对不上的不要', () => {
    const spot = wsMessages.spot_ws['btcusdt@kline_1m'][0].data
    expect(barFromStream(spot, '1m')).toMatchObject({
      time: spot.k.t,
      close: Number(spot.k.c),
      volume: Number(spot.k.v),
    })
    const perp = futuresRoutes.kline.data
    expect(perp.k.i).toBe('1m')
    expect(barFromStream(perp, '1m')).toMatchObject({ time: perp.k.t, close: 81624.8 })
    expect(barFromStream(perp, '5m')).toBeNull()
    expect(barFromStream({ e: 'aggTrade' }, '1m')).toBeNull()
  })
})

describe('周期换算', () => {
  it('币安周期 → 毫秒（月按 31 天），认不得的是 0', () => {
    expect([
      intervalMs('1s'),
      intervalMs('15m'),
      intervalMs('4h'),
      intervalMs('1d'),
      intervalMs('1w'),
      intervalMs('1M'),
    ]).toEqual([1000, 900_000, 14_400_000, 86_400_000, 604_800_000, 31 * 86_400_000])
    expect([intervalMs('x'), intervalMs('0m'), intervalMs('m')]).toEqual([0, 0, 0])
  })
})

describe('历史 K 线 getBars', () => {
  it('一页放得下：按 endTime 往回取，升序给出', async () => {
    fake = await sampleExchange()
    serveKlines(fake, 'spot', () => 120)
    const got = await bars().getBars({ symbol: 'BTCUSDT.BINANCE', interval: 'M1', limit: 50, signal: live })
    expect(got).toHaveLength(50)
    expect(got[0].time).toBe(T0 + 70 * MINUTE)
    expect(got.at(-1)!.time).toBe(T0 + 119 * MINUTE)
    expect(fake.requests.filter((request) => request.path === '/api/v3/klines')).toHaveLength(1)
    expect(fake.requests.at(-1)!.query).toMatchObject({ symbol: 'BTCUSDT', interval: '1m', limit: '50' })
  })

  it('要得多就一页一页往左翻（每页 1000），页与页首尾相接，不重不漏', async () => {
    fake = await sampleExchange()
    serveKlines(fake, 'spot', () => 3000)
    const got = await bars().getBars({ symbol: 'BTCUSDT.BINANCE', interval: 'M1', limit: 2200, signal: live })
    expect(got).toHaveLength(2200)
    for (let i = 1; i < got.length; i += 1) expect(got[i].time - got[i - 1].time).toBe(MINUTE)
    expect(got.at(-1)!.time).toBe(T0 + 2999 * MINUTE)
    const pages = fake.requests.filter((request) => request.path === '/api/v3/klines')
    expect(pages.map((page) => page.query.limit)).toEqual(['1000', '1000', '200'])
    // 第二页的 endTime = 第一页最老一根的开盘时间 − 1。
    expect(Number(pages[1].query.endTime)).toBe(T0 + 2000 * MINUTE - 1)
  })

  it('end 与 start：不晚于 end 的最近 limit 根，且只要 ≥ start 的', async () => {
    fake = await sampleExchange()
    serveKlines(fake, 'spot', () => 500)
    const got = await bars().getBars({
      symbol: 'BTCUSDT.BINANCE',
      interval: 'M1',
      end: T0 + 99 * MINUTE,
      start: T0 + 90 * MINUTE,
      limit: 1000,
      signal: live,
    })
    expect(got.map((bar) => bar.time)).toEqual(Array.from({ length: 10 }, (_, i) => T0 + (90 + i) * MINUTE))
    expect(fake.requests.filter((request) => request.path === '/api/v3/klines')).toHaveLength(1)
  })

  it('永续走 fapi，周期 1 小时 → 1h；永续没有秒线', async () => {
    fake = await sampleExchange()
    serveKlines(fake, 'perp', () => 10)
    await bars().getBars({ symbol: 'BTCUSDT-PERP.BINANCE', interval: 'H1', limit: 5, signal: live })
    expect(fake.requests.at(-1)).toMatchObject({ product: 'perp', path: '/fapi/v1/klines', query: { interval: '1h' } })
    await expect(
      bars().getBars({ symbol: 'BTCUSDT-PERP.BINANCE', interval: 'S1', limit: 5, signal: live }),
    ).rejects.toThrow('没有这个周期')
  })

  it('币安报错原样抛（品种不存在）；取消时中止', async () => {
    fake = await sampleExchange()
    fake.on('spot', '/api/v3/klines', { status: 400, body: { code: -1121, msg: 'Invalid symbol.' } })
    await expect(
      bars().getBars({ symbol: 'NOPE.BINANCE', interval: 'M1', limit: 5, signal: live }),
    ).rejects.toMatchObject({ code: -1121 })
    const abort = new AbortController()
    abort.abort(new Error('取消'))
    await expect(
      bars().getBars({ symbol: 'BTCUSDT.BINANCE', interval: 'M1', limit: 5, signal: abort.signal }),
    ).rejects.toThrow('取消')
  })
})

describe('实时 K 线 subscribeBars', () => {
  const subscribe = async (feed = bars(), symbol = 'BTCUSDT.BINANCE') => {
    const got: Bar[] = []
    const backfills: boolean[] = []
    const status: [boolean, string | undefined][] = []
    const stop = feed.subscribeBars(
      { symbol, interval: 'M1' },
      (bar, backfill = false) => {
        got.push(bar)
        backfills.push(backfill)
      },
      (ok, message) => status.push([ok, message === undefined ? undefined : textOf(message)]),
    )
    await until(() => fake.sockets('spot').length === 1 && fake.sockets('spot')[0].streams.has('btcusdt@kline_1m'))
    return { got, backfills, status, stop, conn: () => fake.sockets('spot')[0] }
  }

  it('订的是 <品种>@kline_<周期>；来一条推一条，同一根重复的最新状态也推，完全一样的不重复推', async () => {
    fake = await sampleExchange()
    const { got, status, conn, stop } = await subscribe()
    await until(() => status.some(([ok]) => ok))
    conn().push('btcusdt@kline_1m', klineEvent(T0, 100))
    conn().push('btcusdt@kline_1m', klineEvent(T0, 100))
    conn().push('btcusdt@kline_1m', klineEvent(T0, 105))
    conn().push('btcusdt@kline_1m', klineEvent(T0 + MINUTE, 106))
    await until(() => got.length === 3)
    expect(got.map((bar) => [bar.time, bar.close])).toEqual([
      [T0, 100],
      [T0, 105],
      [T0 + MINUTE, 106],
    ])
    stop()
  })

  it('比已经推过的更老的柱不再推（乱序）', async () => {
    fake = await sampleExchange()
    const { got, conn, stop } = await subscribe()
    conn().push('btcusdt@kline_1m', klineEvent(T0 + MINUTE, 1))
    conn().push('btcusdt@kline_1m', klineEvent(T0, 2))
    await wait(50)
    expect(got.map((bar) => bar.time)).toEqual([T0 + MINUTE])
    stop()
  })

  it('断线重连后用 REST 补断开期间错过的柱，补完接着推实时；补的时候新来的实时柱排在后面，按序不重不漏', async () => {
    fake = await sampleExchange()
    let count = 5
    serveKlines(fake, 'spot', () => count)
    const { got, backfills, status, conn, stop } = await subscribe()
    await until(() => status.some(([ok]) => ok))
    conn().push('btcusdt@kline_1m', klineEvent(T0 + 4 * MINUTE, 100_004))
    await until(() => got.length === 1)
    const first = conn()
    // 断线期间走了 3 根（5、6、7），其中 7 还没收盘。
    count = 8
    first.drop()
    await until(() => fake.sockets('spot').length === 1 && fake.sockets('spot')[0] !== first, '没有重连')
    await until(() => got.length >= 4, '没有补上错过的柱')
    expect(got.map((bar) => bar.time)).toEqual([4, 5, 6, 7].map((i) => T0 + i * MINUTE))
    // 补完以后实时继续。
    fake.sockets('spot')[0].push('btcusdt@kline_1m', klineEvent(T0 + 8 * MINUTE, 100_008))
    await until(() => got.length === 5)
    expect(got.at(-1)!.time).toBe(T0 + 8 * MINUTE)
    // 补来的标明是补的，直播的不标。
    expect(backfills).toEqual([false, true, true, true, false])
    expect(status.filter(([ok]) => !ok).length).toBeGreaterThan(0) // 断开时报过「没连上」
    expect(status.at(-1)![0]).toBe(true)
    stop()
  })

  it('订阅以后一根都没收到就断了：从订阅时刻所在的那根起补，不等第一根实时柱', async () => {
    fake = await sampleExchange()
    const now = Date.now()
    fake.on('spot', '/api/v3/klines', ({ query }) => ({
      body: Number(query.startTime) <= now ? [klineRow(Math.floor(now / MINUTE) * MINUTE, 7)] : [],
    }))
    const { got, status, conn, stop } = await subscribe()
    // 订阅时刻取自订阅里的 Date.now()，跟上面的 now 可能差一两毫秒：只能夹在订阅前后之间
    const subscribed = Date.now()
    await until(() => status.some(([ok]) => ok))
    const first = conn()
    first.drop()
    await until(() => fake.sockets('spot').length === 1 && fake.sockets('spot')[0] !== first)
    await until(() => got.length === 1, '没有补上')
    const startTime = Number(fake.requests.at(-1)!.query.startTime)
    expect(startTime).toBeGreaterThanOrEqual(now - MINUTE)
    expect(startTime).toBeLessThanOrEqual(subscribed - MINUTE)
    stop()
  })

  it('补历史失败也不装没事：报出来（中间可能缺几根），实时照旧', async () => {
    fake = await sampleExchange()
    fake.on('spot', '/api/v3/klines', { status: 400, body: { code: -1100, msg: 'bad' } })
    const { got, status, conn, stop } = await subscribe()
    conn().push('btcusdt@kline_1m', klineEvent(T0, 1))
    await until(() => got.length === 1)
    const first = conn()
    first.drop()
    await until(() => fake.sockets('spot').length === 1 && fake.sockets('spot')[0] !== first)
    await until(() => status.some(([, message]) => message?.includes('补 K 线失败')), '没有报补失败')
    fake.sockets('spot')[0].push('btcusdt@kline_1m', klineEvent(T0 + MINUTE, 2))
    await until(() => got.length === 2)
    stop()
  })

  it('币安没有这个品种：订阅照样成功（币安就是这样），所以另外核对目录并把原因报给面板', async () => {
    fake = await sampleExchange()
    const seen: [boolean, string | undefined][] = []
    const stop = bars({ known: false }).subscribeBars(
      { symbol: 'NOPEUSDT.BINANCE', interval: 'M1' },
      () => {},
      (ok, message) => seen.push([ok, message === undefined ? undefined : textOf(message)]),
    )
    await until(() => seen.some(([ok, message]) => !ok && message?.includes('没有这个品种') === true))
    stop()
  })

  it('周期或 ref 不对：不连，直接报原因', async () => {
    fake = await sampleExchange()
    const seen: [boolean, string | undefined][] = []
    bars().subscribeBars(
      { symbol: 'BTCUSDT.SIM', interval: 'M1' },
      () => {},
      (ok, message) => seen.push([ok, message === undefined ? undefined : textOf(message)]),
    )
    expect(seen[0]).toEqual([false, '不是币安的品种：BTCUSDT.SIM'])
    expect(fake.history('spot')).toHaveLength(0)
  })

  it('取消订阅以后连接关掉（没人订就不连）', async () => {
    fake = await sampleExchange()
    const { stop } = await subscribe()
    stop()
    await until(() => fake.sockets('spot').length === 0, '取消订阅后连接还开着')
  })
})
