// SPDX-License-Identifier: AGPL-3.0-only
// 币安连接器测试共用：读真实样本、造一个登记好样本响应的假交易所、快的重连参数。
import { readFileSync } from 'node:fs'
import { createFakeBinance, type FakeBinance } from './fake-binance.ts'
import { createMarket, type BinanceTuning, type Market } from '../exchanges/binance/market.ts'
import type { BinanceProduct } from '../exchanges/binance/symbols.ts'

const read = (name: string) =>
  JSON.parse(readFileSync(new URL(`../exchanges/binance/fixtures/${name}`, import.meta.url), 'utf8')) as Record<
    string,
    any
  >

/** 2026-10-17 从真接口抓的样本（fixtures/README.md）。 */
export const spotRest = read('spot-rest.json')
export const futuresRest = read('futures-rest.json')
export const wsMessages = read('ws-messages.json')
export const futuresRoutes = read('futures-ws-routes.json')

/** 测试用的重连、探活、补历史参数：比真实的快两个数量级，行为一样。 */
export const FAST: BinanceTuning = {
  backoff: { baseMs: 20, maxMs: 120 },
  idleMs: 600,
  stableMs: 150,
  syncMs: 10,
  retryMs: 10,
  timeoutMs: 2000,
  defaultPauseMs: 200,
}

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function until(found: () => boolean, message = '等不到', timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  while (!found()) {
    if (Date.now() > deadline) throw new Error(message)
    await wait(5)
  }
}

/** 一个登记了真实样本响应的假币安：现货与 U 本位的 exchangeInfo、klines、aggTrades、depth、ticker/24hr、openInterest。 */
export async function sampleExchange(): Promise<FakeBinance> {
  const fake = await createFakeBinance()
  fake.on('spot', '/api/v3/exchangeInfo', { body: spotRest.spot_exchangeInfo_BTCUSDT })
  fake.on('spot', '/api/v3/klines', { body: spotRest.spot_klines_1m_limit3 })
  fake.on('spot', '/api/v3/aggTrades', { body: spotRest.spot_aggTrades_limit3 })
  fake.on('spot', '/api/v3/depth', { body: spotRest.spot_depth_limit5 })
  fake.on('spot', '/api/v3/ticker/24hr', { body: [spotRest.spot_ticker24hr] })
  fake.on('perp', '/fapi/v1/exchangeInfo', { body: futuresRest.fut_exchangeInfo_BTCUSDT })
  fake.on('perp', '/fapi/v1/klines', { body: futuresRest.fut_klines_1m_limit3 })
  fake.on('perp', '/fapi/v1/aggTrades', { body: futuresRest.fut_aggTrades_limit3 })
  fake.on('perp', '/fapi/v1/depth', { body: futuresRest.fut_depth_limit5 })
  fake.on('perp', '/fapi/v1/ticker/24hr', { body: [futuresRest.fut_ticker24hr] })
  fake.on('perp', '/fapi/v1/openInterest', { body: futuresRest.fut_openInterest })
  return fake
}

/** 连到假交易所的两个产品。 */
export function marketsOn(fake: FakeBinance): Record<BinanceProduct, Market> {
  const options = { endpoints: fake.endpoints, tuning: FAST }
  return { spot: createMarket('spot', options), perp: createMarket('perp', options) }
}

const MINUTE = 60_000
/** 合成历史的起点：2026-10-17 00:00 UTC。样本的形状（字段、字符串小数）照真实抓取，数值是合成的。 */
export const T0 = Date.UTC(2026, 9, 17)

/** REST klines 的一行（形状同真实样本：数字都是字符串）。 */
export const klineRow = (time: number, close: number): unknown[] => [
  time,
  String(close - 1),
  String(close + 2),
  String(close - 2),
  String(close),
  '1.5',
  time + MINUTE - 1,
  '1000',
  10,
  '0.7',
  '500',
  '0',
]

/** 流里 kline 消息的负载。 */
export const klineEvent = (time: number, close: number, closed = false, interval = '1m') => ({
  e: 'kline',
  E: time + 1000,
  s: 'BTCUSDT',
  k: {
    t: time,
    T: time + MINUTE - 1,
    s: 'BTCUSDT',
    i: interval,
    o: String(close - 1),
    c: String(close),
    h: String(close + 2),
    l: String(close - 2),
    v: '1.5',
    n: 10,
    x: closed,
    q: '1000',
    V: '0.7',
    Q: '500',
  },
})

/**
 * 登记一条会分页的 klines：历史是 [T0, T0 + count 分钟) 的合成 1 分钟线，close = 100000 + 序号。
 * 照币安的规则回：只给 endTime = 不晚于它的最近 limit 根；给 startTime = 从它起往后 limit 根。
 */
export function serveKlines(fake: FakeBinance, product: BinanceProduct, count: () => number) {
  fake.on(product, product === 'spot' ? '/api/v3/klines' : '/fapi/v1/klines', ({ query }) => {
    const all = Array.from({ length: count() }, (_, index) => klineRow(T0 + index * MINUTE, 100_000 + index))
    const limit = Number(query.limit ?? 500)
    const start = query.startTime === undefined ? undefined : Number(query.startTime)
    const end = query.endTime === undefined ? undefined : Number(query.endTime)
    let rows = all.filter(
      (row) => (end === undefined || (row[0] as number) <= end) && (start === undefined || (row[0] as number) >= start),
    )
    rows = start === undefined ? rows.slice(Math.max(0, rows.length - limit)) : rows.slice(0, limit)
    return { body: rows }
  })
}

/** 合成的归集成交：id = 序号 + 1，时间每笔递增 10ms，m 按奇偶（偶数 id 主动卖）。 */
export const aggTradeRaw = (id: number) => ({
  a: id,
  p: String(100_000 + id),
  q: '0.5',
  f: id,
  l: id,
  T: T0 + id * 10,
  m: id % 2 === 0,
})

/** 登记 aggTrades：历史是 id 1..count()；fromId 往后取 limit 条；没 fromId 给最近的（可带 startTime / endTime）。 */
export function serveAggTrades(fake: FakeBinance, product: BinanceProduct, count: () => number) {
  fake.on(product, product === 'spot' ? '/api/v3/aggTrades' : '/fapi/v1/aggTrades', ({ query }) => {
    const limit = Number(query.limit ?? 500)
    const ids = Array.from({ length: count() }, (_, index) => index + 1)
    let found: number[]
    if (query.fromId !== undefined) found = ids.filter((id) => id >= Number(query.fromId)).slice(0, limit)
    else {
      const from = query.startTime === undefined ? -Infinity : Number(query.startTime)
      const until = query.endTime === undefined ? Infinity : Number(query.endTime)
      found = ids.filter((id) => aggTradeRaw(id).T >= from && aggTradeRaw(id).T <= until)
      found = query.startTime === undefined ? found.slice(Math.max(0, found.length - limit)) : found.slice(0, limit)
    }
    return { body: found.map(aggTradeRaw) }
  })
}
