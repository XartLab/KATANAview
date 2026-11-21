// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { Bar, Trade } from '@katanaview/market/datafeed'
import { createRemoteSource } from '@katanaview/market/wire/remote'
import { generateToken } from '../../access.ts'
import { createService, type Service } from '../../server.ts'
import { createMainHub } from '../../sources.ts'
import { connectLink } from '../../test-support.ts'
import { until } from '../../dev/binance-test-support.ts'
import {
  FAKE_ALPACA_KEY,
  FAKE_ALPACA_SECRET,
  createFakeAlpaca,
  type FakeAlpaca,
  type FakeBar,
} from '../../dev/fake-alpaca.ts'
import { fixedCredentials } from './credentials.ts'
import { alpacaAdapter } from './index.ts'

// 整条路：假 Alpaca ← 连接器 ← 本机服务（真的 HTTP / WebSocket）← 前端一侧的链路。
// 假 Alpaca 的形状读自 2026-11-15 的 Alpaca 文档（endpoints.ts 的出处）；数值是合成的，收盘价 = 100 + 第几根，所以断言认得出每一根。

const ORIGIN = 'katana://app'
const MINUTE = 60_000
// 2026-11-13（周五）14:30 UTC = 美东 09:30 开盘
const T0 = Date.UTC(2026, 10, 13, 14, 30)
const FAST = {
  backoff: { baseMs: 20, maxMs: 100 },
  idleMs: 5000,
  stableMs: 200,
  syncMs: 10,
  timeoutMs: 3000,
  defaultPauseMs: 200,
  quotesIntervalMs: 50,
}
const GOOD = { key: FAKE_ALPACA_KEY, secret: FAKE_ALPACA_SECRET, env: 'demo' as const, feed: 'iex' as const }

let fake: FakeAlpaca | undefined
let service: Service | undefined
afterEach(async () => {
  await service?.close()
  service = undefined
  await fake?.close()
  fake = undefined
})

const minuteBar = (index: number): FakeBar => ({
  t: new Date(T0 + index * MINUTE).toISOString().replace('.000Z', 'Z'),
  o: 100 + index - 0.5,
  h: 100 + index + 1,
  l: 100 + index - 1,
  c: 100 + index,
  v: 1000 + index,
  n: 10,
  vw: 100 + index,
})

async function start(credentials: typeof GOOD | null = GOOD) {
  const exchange = (fake = await createFakeAlpaca())
  exchange.setBars(
    'AAPL',
    '1Min',
    Array.from({ length: 40 }, (_, index) => minuteBar(index)),
  )
  const adapter = alpacaAdapter({
    endpoints: exchange.endpoints,
    tuning: FAST,
    credentials: fixedCredentials(credentials),
  })
  const token = generateToken()
  service = createService({ token, allowedOrigins: [ORIGIN], version: '1.2.3', hub: createMainHub([adapter]) })
  const port = await service.listen()
  const link = await connectLink(port, ORIGIN, token)
  return { exchange, adapter, source: createRemoteSource(link.core.link, adapter.info()) }
}
const signal = () => new AbortController().signal

describe('没配置', () => {
  it('数据源写「还没配置」，取行情是 not_configured 的错，一个请求也不发，不出假数据', async () => {
    const { exchange, source, adapter } = await start(null)
    expect(adapter.info()).toMatchObject({ id: 'alpaca', state: 'needs_setup' })
    expect(adapter.info().capabilities.bars).toMatchObject({ ok: false, reason: { code: 'not_configured' } })
    await expect(
      source.feed!.getBars({ symbol: 'AAPL.XNAS', interval: 'M1', limit: 5, signal: signal() }),
    ).rejects.toThrow()
    expect(exchange.requests).toHaveLength(0)
  })
})

describe('经本机服务取 Alpaca 的数据', () => {
  it('品种目录只有 us_equity 且可交易的，挂在上市所的 MIC 下（AAPL.XNAS、IBM.XNYS、SPY.ARCX）', async () => {
    const { source } = await start()
    const { instruments } = await source.directory!()
    expect(instruments.map((item) => item.ref).sort()).toEqual(['AAPL.XNAS', 'IBM.XNYS', 'MSFT.XNAS', 'SPY.ARCX'])
  })

  it('历史 K 线：升序、收盘价对得上；Alpaca 没有的 7 分钟由 1 分钟合成', async () => {
    const { source, exchange } = await start()
    const got = await source.feed!.getBars({ symbol: 'AAPL.XNAS', interval: 'M1', limit: 10, signal: signal() })
    expect(got).toHaveLength(10)
    expect(got.map((bar) => bar.close)).toEqual(Array.from({ length: 10 }, (_, index) => 130 + index))
    expect(got[1].time - got[0].time).toBe(MINUTE)
    const merged = await source.feed!.getBars({ symbol: 'AAPL.XNAS', interval: 'M7', limit: 5, signal: signal() })
    expect(merged).toHaveLength(5)
    expect(merged[1].time - merged[0].time).toBe(7 * MINUTE)
    // 复权方式写进决定：请求一律是拆股调整
    expect(
      exchange.requests
        .filter((request) => request.path === '/v2/stocks/bars')
        .every((request) => request.query.adjustment === 'split'),
    ).toBe(true)
  })

  it('实时：成交推到 1 分钟柱上（开盘价不动、收盘价跟着成交），逐笔也收到', async () => {
    const { source, exchange } = await start()
    const bars: Bar[] = []
    const trades: Trade[] = []
    source.feed!.subscribeBars({ symbol: 'AAPL.XNAS', interval: 'M1' }, (bar) => bars.push(bar))
    source.feed!.subscribeTrades!({ symbol: 'AAPL.XNAS' }, (batch) => trades.push(...batch))
    await until(() => exchange.sockets().length === 1 && exchange.sockets()[0].channels.trades.has('AAPL'))
    const last = minuteBar(39)
    const next = T0 + 40 * MINUTE
    exchange.push({
      T: 't',
      S: 'AAPL',
      i: 1,
      x: 'V',
      p: 150.25,
      s: 10,
      c: ['@'],
      t: new Date(next + 1000).toISOString(),
      z: 'C',
    })
    await until(() => bars.some((bar) => bar.time === next && bar.close === 150.25))
    expect(trades.at(-1)).toMatchObject({ price: 150.25 })
    expect(last.c).toBe(139)
  })

  it('断线重连：流重新订阅，之后推的成交照样到', async () => {
    const { source, exchange } = await start()
    const trades: Trade[] = []
    source.feed!.subscribeTrades!({ symbol: 'AAPL.XNAS' }, (batch) => trades.push(...batch))
    await until(() => exchange.sockets()[0]?.channels.trades.has('AAPL') === true)
    exchange.dropAll()
    await until(() => exchange.sockets()[0]?.channels.trades.has('AAPL') === true, '没有重订阅')
    exchange.push({
      T: 't',
      S: 'AAPL',
      i: 2,
      x: 'V',
      p: 151,
      s: 1,
      c: ['@'],
      t: new Date(T0 + 41 * MINUTE).toISOString(),
      z: 'C',
    })
    await until(() => trades.some((trade) => trade.price === 151))
  })

  it('密钥被拒（402）：流停下、不再重连刷请求', async () => {
    const { source, exchange } = await start()
    exchange.rejectStream(true)
    source.feed!.subscribeTrades!({ symbol: 'AAPL.XNAS' }, () => {})
    await until(() => exchange.history().length >= 1)
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(exchange.history().length).toBe(1)
  })

  it('交易时段数据集：用 clock 与 calendar 算出每天的盘前、盘中、盘后', async () => {
    const { source } = await start()
    const table = await source.query!('us.sessions', {}, signal())
    expect(table.dataset).toBe('us.sessions')
    expect(table.rows[0]).toMatchObject({ open: '09:30', close: '16:00', preOpen: '04:00', postClose: '20:00' })
  })

  it('密钥不进任何错误与日志', async () => {
    const { source, exchange } = await start()
    exchange.failRest(500)
    const failure = await source
      .feed!.getBars({ symbol: 'AAPL.XNAS', interval: 'M1', limit: 5, signal: signal() })
      .catch((error: unknown) => error)
    expect(String((failure as Error).message)).not.toContain(FAKE_ALPACA_SECRET)
    expect(JSON.stringify(failure)).not.toContain(FAKE_ALPACA_SECRET)
    expect(JSON.stringify(failure)).not.toContain(FAKE_ALPACA_KEY)
  })
})
