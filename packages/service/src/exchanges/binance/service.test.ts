// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { readFileSync } from 'node:fs'
import type { Bar, DepthUpdate, Liquidation, Trade } from '@katanaview/market/datafeed'
import { createRemoteSource, setReplay } from '@katanaview/market/wire/remote'
import { generateToken } from '../../access.ts'
import { createService, type Service } from '../../server.ts'
import { createMainHub } from '../../sources.ts'
import { connectLink } from '../../test-support.ts'
import type { FakeBinance } from '../../dev/fake-binance.ts'
import { binanceAdapter, binanceInfo } from './index.ts'
import {
  FAST,
  T0,
  aggTradeRaw,
  klineEvent,
  sampleExchange,
  serveAggTrades,
  serveKlines,
  until,
} from '../../dev/binance-test-support.ts'

// 整条路：假币安 ← 连接器 ← 本机服务（真的 HTTP / WebSocket）← 前端一侧的链路（和浏览器里是同一个核心）。
// 回放的是 fixtures/ 里 2026-10-17 的真实抓取，和照它形状合成的历史。

const forceOrderSample = JSON.parse(
  readFileSync(new URL('./fixtures/futures-force-order.json', import.meta.url), 'utf8'),
) as Record<string, any>
const ORIGIN = 'katana://app'
const MINUTE = 60_000
let fake: FakeBinance
let service: Service | undefined
afterEach(async () => {
  await service?.close()
  service = undefined
  await (fake as FakeBinance | undefined)?.close()
  fake = undefined as unknown as FakeBinance
})

async function start() {
  return (await startWithLink()).source
}

async function startWithLink(perpBannedUntil?: number) {
  fake = await sampleExchange()
  const token = generateToken()
  service = createService({
    token,
    allowedOrigins: [ORIGIN],
    version: '1.2.3',
    hub: createMainHub([binanceAdapter({ endpoints: fake.endpoints, tuning: FAST, perpBannedUntil })]),
  })
  const port = await service.listen()
  const link = await connectLink(port, ORIGIN, token)
  return { link: link.core.link, source: createRemoteSource(link.core.link, binanceInfo()) }
}
const signal = () => new AbortController().signal

describe('能力声明', () => {
  it('给的与不给的都写在声明里，不给的有原因', () => {
    const { capabilities } = binanceInfo()
    for (const id of [
      'directory',
      'bars',
      'quotes',
      'trades',
      'depth',
      'tradeQuotes',
      'liquidations',
      'replay',
      // 声明了数据集（crypto.tickers）就要有 query，前端按它决定接不接数据集。
      'query',
    ] as const)
      expect(capabilities[id]).toMatchObject({ ok: true })
    for (const id of ['depthHistory', 'volumeAtPrice'] as const) {
      expect(capabilities[id]).toMatchObject({
        ok: false,
        reason: {
          code: 'source_unsupported',
          text: expect.objectContaining({ id: expect.stringMatching(/^service\.binance\./) }),
        },
      })
    }
    expect(binanceInfo()).toMatchObject({ id: 'binance', venues: ['BINANCE'], state: 'ready' })
  })
})

describe('经本机服务取币安的数据', () => {
  it('品种目录与 24 小时行情：现货与永续都在，价格来自 REST 样本', async () => {
    const source = await start()
    const { instruments, quotes } = await source.directory!()
    expect(instruments.map((item) => item.ref).sort()).toEqual(['BTCUSDT-PERP.BINANCE', 'BTCUSDT.BINANCE'])
    expect(quotes.get('BTCUSDT.BINANCE')!.last).toBe(81650.26)
    expect(quotes.get('BTCUSDT-PERP.BINANCE')!.last).toBe(81617.1)
  })

  it('永续 418 暂停期间，首次和再次搜索都能拿到现货，不排队等永续报价', async () => {
    const source = await start()
    fake.on('perp', '/fapi/v1/exchangeInfo', { status: 418, headers: { 'retry-after': '120' }, body: {} })
    for (let i = 0; i < 2; i++) {
      const { instruments, quotes } = await source.directory!()
      expect(instruments.map((item) => item.ref)).toEqual(['BTCUSDT.BINANCE'])
      expect(quotes.get('BTCUSDT.BINANCE')?.last).toBe(81650.26)
    }
    expect(fake.count('perp', '/fapi/v1/exchangeInfo')).toBe(1)
    expect(fake.count('perp', '/fapi/v1/ticker/24hr')).toBe(0)
  })

  it('重启时沿用已知的 418 截止时间，首次加载现货不探测永续', async () => {
    const { source } = await startWithLink(Date.now() + 120_000)
    const { instruments, quotes } = await source.directory!()
    expect(instruments.map((item) => item.ref)).toEqual(['BTCUSDT.BINANCE'])
    expect(quotes.get('BTCUSDT.BINANCE')?.last).toBe(81650.26)
    expect(fake.requests.some((request) => request.product === 'perp')).toBe(false)
  })

  it('历史 K 线；币安没有的周期（2 分钟）由 1 分钟线合成', async () => {
    const source = await start()
    serveKlines(fake, 'spot', () => 40)
    const native = await source.feed!.getBars({
      symbol: 'BTCUSDT.BINANCE',
      interval: 'M1',
      limit: 10,
      signal: signal(),
    })
    expect(native).toHaveLength(10)
    const merged = await source.feed!.getBars({ symbol: 'BTCUSDT.BINANCE', interval: 'M2', limit: 5, signal: signal() })
    expect(merged).toHaveLength(5)
    expect(merged[1].time - merged[0].time).toBe(2 * MINUTE)
    expect(
      fake.requests
        .filter((request) => request.path === '/api/v3/klines')
        .every((request) => request.query.interval === '1m'),
    ).toBe(true)
  })

  it('实时 K 线、断网又恢复：错过的柱由 REST 补上，面板看到连续的柱', async () => {
    const source = await start()
    let count = 3
    serveKlines(fake, 'spot', () => count)
    const got: Bar[] = []
    const status: [boolean, string | undefined][] = []
    source.feed!.subscribeBars(
      { symbol: 'BTCUSDT.BINANCE', interval: 'M1' },
      (bar) => got.push(bar),
      (ok, message) => status.push([ok, message]),
    )
    await until(() => fake.sockets('spot').length === 1 && status.some(([ok]) => ok))
    fake.sockets('spot')[0].push('btcusdt@kline_1m', klineEvent(T0 + 2 * MINUTE, 100_002))
    await until(() => got.length === 1)
    // 网断了：交易所那头走了两根。
    count = 5
    fake.refuseUpgrades(503)
    fake.dropAll()
    await until(() => status.some(([ok, message]) => !ok && message !== undefined), '没有报断开')
    fake.refuseUpgrades(null)
    await until(() => got.length >= 3, '没有补上')
    expect(got.map((bar) => bar.time)).toEqual([2, 3, 4].map((i) => T0 + i * MINUTE))
    expect(status.at(-1)![0]).toBe(true)
  })

  it('逐笔：历史 + 实时 + 断线补', async () => {
    const source = await start()
    let count = 20
    serveAggTrades(fake, 'spot', () => count)
    const history = await source.feed!.getTrades!({ symbol: 'BTCUSDT.BINANCE', limit: 5, signal: signal() })
    expect(history.map((trade) => trade.id)).toEqual(['16', '17', '18', '19', '20'])
    const got: Trade[] = []
    source.feed!.subscribeTrades!({ symbol: 'BTCUSDT.BINANCE' }, (batch) => got.push(...batch))
    await until(() => fake.sockets('spot').length === 1 && fake.sockets('spot')[0].streams.has('btcusdt@aggTrade'))
    fake.sockets('spot')[0].push('btcusdt@aggTrade', { e: 'aggTrade', ...aggTradeRaw(21) })
    await until(() => got.length === 1)
    count = 24
    fake.dropAll()
    await until(() => got.length === 4, '没有补上')
    expect(got.map((trade) => trade.id)).toEqual(['21', '22', '23', '24'])
  })

  it('永续订单簿：快照在先，增量在后', async () => {
    const source = await start()
    fake.on('perp', '/fapi/v1/depth', { body: { lastUpdateId: 100, bids: [['10', '1']], asks: [['11', '1']] } })
    const updates: DepthUpdate[] = []
    source.feed!.subscribeDepth!({ symbol: 'BTCUSDT-PERP.BINANCE' }, (update) => updates.push(update))
    await until(() => updates.length === 1)
    expect(updates[0]).toMatchObject({ snapshot: true, bids: [{ price: 10, amount: 1 }] })
    fake.sockets('public')[0].push('btcusdt@depth@100ms', {
      e: 'depthUpdate',
      E: 5,
      s: 'BTCUSDT',
      U: 99,
      u: 105,
      pu: 90,
      b: [['10', '4']],
      a: [],
    })
    await until(() => updates.length === 2)
    expect(updates[1]).toMatchObject({ snapshot: false, bids: [{ price: 10, amount: 4 }] })
  })

  it('强平：永续的 forceOrder 经本机服务到前端一侧，方向与价量对；没人订阅了币安那头的连接就断；现货没有', async () => {
    const source = await start()
    const got: Liquidation[] = []
    const status: [boolean, string | undefined][] = []
    const stop = source.feed!.subscribeLiquidations!(
      { symbol: 'BTCUSDT-PERP.BINANCE' },
      (batch) => got.push(...batch),
      (ok, message) => status.push([ok, message]),
    )
    await until(
      () => fake.sockets('market').length === 1 && fake.sockets('market')[0].streams.has('btcusdt@forceOrder'),
    )
    // 样本不是实录（云端连不上永续接口），字段读自 2026-10-25 的币安文档，见 fixtures/futures-force-order.json。
    fake.sockets('market')[0].push('btcusdt@forceOrder', forceOrderSample.forceOrder.data)
    await until(() => got.length === 1)
    expect(got[0]).toMatchObject({ side: 'sell', price: 9910, amount: 0.014, time: 1568014460893 })
    stop()
    await until(() => fake.sockets('market').length === 0, '没人订阅了连接还开着')
    const spot: [boolean, string | undefined][] = []
    source.feed!.subscribeLiquidations!(
      { symbol: 'BTCUSDT.BINANCE' },
      () => {},
      (ok, message) => spot.push([ok, message]),
    )
    await until(() => spot.length > 0)
    expect(spot[0]).toEqual([false, expect.stringContaining('现货没有强平')])
  })

  it('离线时说真话：目录和 K 线都带出币安返回的原因，不给假数据', async () => {
    const source = await start()
    fake.on('spot', '/api/v3/exchangeInfo', { status: 451, body: {} })
    fake.on('perp', '/fapi/v1/exchangeInfo', { status: 451, body: {} })
    fake.on('spot', '/api/v3/klines', { status: 451, body: {} })
    await expect(source.directory!()).rejects.toMatchObject({ message: expect.stringContaining('地区') })
    await expect(
      source.feed!.getBars({ symbol: 'BTCUSDT.BINANCE', interval: 'M1', limit: 5, signal: signal() }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('地区'),
    })
  })

  it('没有人订阅就不连币安（开关默认开不等于一启动就连）', async () => {
    await start()
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(fake.history('spot')).toHaveLength(0)
    expect(fake.requests).toHaveLength(0)
  })
})

describe('回放币安的真实历史（#394）', () => {
  /** 暂停在 time 的一段回放：经线路同步给服务，返回这一段回放的数据源。 */
  async function replayAt(time: number) {
    const { link } = await startWithLink()
    const wall = Date.now()
    await setReplay(link, { session: 1, rev: 1, step: MINUTE, speed: 1, playing: false, wall, time })
    return createRemoteSource(link, binanceInfo(), { replay: 1 })
  }

  it('K 线截在回放时刻：后面的一根都不露（永续最细是 1 分钟，正在走的那一分钟只露开盘价）', async () => {
    const replay = await replayAt(T0 + 30 * MINUTE + 15_000)
    serveKlines(fake, 'perp', () => 120)
    const bars = await replay.feed!.getBars({
      symbol: 'BTCUSDT-PERP.BINANCE',
      interval: 'M1',
      limit: 5,
      signal: signal(),
    })
    expect(bars.map((bar) => (bar.time - T0) / MINUTE)).toEqual([26, 27, 28, 29, 30])
    expect(bars[3].close).toBe(100_029)
    // 30 分那一根：样本的开盘价是 100030 − 1，最高最低收盘都还是它，量为 0。
    expect(bars[4]).toMatchObject({ open: 100_029, high: 100_029, low: 100_029, close: 100_029, volume: 0 })
  })

  it('逐笔截在回放时刻；订单簿回放里没有，明说', async () => {
    const replay = await replayAt(T0 + 1000)
    serveAggTrades(fake, 'spot', () => 500)
    const trades = await replay.feed!.getTrades!({ symbol: 'BTCUSDT.BINANCE', limit: 1000, signal: signal() })
    expect(trades.at(-1)!.id).toBe('100')
    await expect(
      new Promise((resolve, reject) =>
        replay.feed!.subscribeDepth!({ symbol: 'BTCUSDT.BINANCE' }, resolve, (ok, message) =>
          ok ? null : reject(new Error(message)),
        ),
      ),
    ).rejects.toThrow('数据源没有 subscribeDepth')
  })

  it('永续早于最近 48 小时：逐笔取不到，原因写明', async () => {
    const replay = await replayAt(Date.now() - 72 * 3_600_000)
    await expect(
      replay.feed!.getTrades!({ symbol: 'BTCUSDT-PERP.BINANCE', limit: 10, signal: signal() }),
    ).rejects.toThrow('48 小时')
  })
})
