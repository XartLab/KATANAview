// SPDX-License-Identifier: AGPL-3.0-only
import { subscribeLive } from './live.ts'
import type { StreamHub } from './stream.ts'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { Bar, Trade } from '@katanaview/market/datafeed'
import { until } from '../../dev/binance-test-support.ts'
import { FAKE_ALPACA_KEY, FAKE_ALPACA_SECRET, createFakeAlpaca, type FakeAlpaca } from '../../dev/fake-alpaca.ts'
import { systemClock } from '../../sources.ts'
import { createLimiter } from '../limiter.ts'
import { fixedCredentials } from './credentials.ts'
import { ALPACA_ENDPOINTS } from './endpoints.ts'
import { alpacaAdapter } from './index.ts'
import { SNAPSHOT_CEILING, STALE_ROUNDS, createQuotes } from './quotes.ts'
import { createRestClient } from './rest.ts'

// 连接器自己的行为（不经本机服务）：没配密钥不发请求、走动中的柱与官方柱的交接、流的符号数与连接数上限、自选轮询的预算与中断。
// 假 Alpaca 的形状读自 2026-11-15 的 Alpaca 文档（endpoints.ts 的出处）。

const MINUTE = 60_000
const GOOD = { key: FAKE_ALPACA_KEY, secret: FAKE_ALPACA_SECRET, env: 'demo' as const, feed: 'iex' as const }
const FAST = {
  backoff: { baseMs: 20, maxMs: 100 },
  idleMs: 5000,
  stableMs: 200,
  syncMs: 10,
  timeoutMs: 3000,
  defaultPauseMs: 200,
  quotesIntervalMs: 30,
}
const urlOf = (input: Parameters<typeof fetch>[0]): string => (input instanceof Request ? input.url : input.toString())
const signal = () => new AbortController().signal

let fake: FakeAlpaca | undefined
const closers: (() => void)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) close()
  await fake?.close()
  fake = undefined
})

async function start(credentials: typeof GOOD | null = GOOD, options: Parameters<typeof createFakeAlpaca>[0] = {}) {
  const exchange = (fake = await createFakeAlpaca(options))
  const adapter = alpacaAdapter({
    endpoints: exchange.endpoints,
    tuning: FAST,
    credentials: fixedCredentials(credentials),
  })
  return { exchange, adapter, source: adapter.open(systemClock) }
}

const idsOf = (value: unknown) => JSON.stringify(value)

describe('没配密钥：连接器自己就不发请求，不连流', () => {
  it('取历史、逐笔、目录、数据集、订阅实时与自选，一个请求也没发，错误是 not_configured', async () => {
    const { exchange, source } = await start(null)
    const feed = source.feed!
    const failed = async (run: () => Promise<unknown>) => {
      const error = (await run().then(
        () => null,
        (reason: unknown) => reason,
      )) as { code?: string; reason?: { code?: string } } | null
      expect(error).not.toBeNull()
      expect(idsOf(error)).toContain('not_configured')
    }
    await failed(() => feed.getBars({ symbol: 'AAPL.XNAS', interval: 'M1', limit: 5, signal: signal() }))
    await failed(() => feed.getTrades!({ symbol: 'AAPL.XNAS', limit: 5, signal: signal() }))
    await failed(() => source.directory!())
    await failed(() => source.query!('us.sessions', {}, signal()))
    const status: boolean[] = []
    closers.push(
      feed.subscribeBars(
        { symbol: 'AAPL.XNAS', interval: 'M1' },
        () => {},
        (live) => status.push(live),
      ),
    )
    closers.push(
      feed.subscribeTrades!(
        { symbol: 'AAPL.XNAS' },
        () => {},
        (live) => status.push(live),
      ),
    )
    closers.push(source.subscribeQuotes!(['AAPL.XNAS'], () => {}))
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(exchange.requests).toHaveLength(0)
    expect(exchange.history()).toHaveLength(0)
  })
})

describe('走动中的柱与官方柱的交接', () => {
  const X = Math.floor(Date.now() / MINUTE) * MINUTE - 10 * MINUTE
  const iso = (time: number) => new Date(time).toISOString()
  const trade = (id: number, price: number, time: number, size = 10, codes: string[] = ['@']) => ({
    T: 't' as const,
    S: 'AAPL',
    i: id,
    x: 'V',
    p: price,
    s: size,
    c: codes,
    t: iso(time),
    z: 'C',
  })
  const official = (time: number, patch: Record<string, number> = {}) => ({
    T: 'b' as const,
    S: 'AAPL',
    o: 9.5,
    h: 12.5,
    l: 9,
    c: 11,
    v: 5000,
    n: 50,
    vw: 10.5,
    t: iso(time),
    ...patch,
  })

  async function open() {
    const { exchange, source } = await start()
    const bars: Bar[] = []
    closers.push(source.feed!.subscribeBars({ symbol: 'AAPL.XNAS', interval: 'M1' }, (bar) => bars.push(bar)))
    await until(
      () =>
        exchange.sockets()[0]?.channels.bars.has('AAPL') === true &&
        exchange.sockets()[0]?.channels.trades.has('AAPL') === true,
    )
    return { exchange, bars }
  }
  const last = (bars: Bar[]) => bars.at(-1)!

  it('成交拼出这一分钟，官方柱到了以官方的为准（开盘价与量都换成官方的），不重复计量', async () => {
    const { exchange, bars } = await open()
    exchange.push(trade(1, 10, X + 1000, 10))
    exchange.push(trade(2, 12, X + 5000, 5))
    await until(() => bars.length === 2)
    expect(last(bars)).toMatchObject({ time: X, open: 10, high: 12, close: 12, volume: 15 })
    exchange.push(official(X))
    await until(() => bars.length === 3)
    expect(last(bars)).toMatchObject({ time: X, open: 9.5, high: 12.5, low: 9, close: 11, volume: 5000 })
  })

  it('官方柱之后到的这一分钟的迟到成交：不输出，盖不掉官方的', async () => {
    const { exchange, bars } = await open()
    exchange.push(trade(1, 10, X + 1000))
    exchange.push(official(X))
    await until(() => bars.length === 2)
    exchange.push(trade(2, 99, X + 30_000))
    // 同一条流上随后的一笔下一分钟的成交到了说明上一笔已经处理过
    exchange.push(trade(3, 20, X + MINUTE + 1000))
    await until(() => bars.some((bar) => bar.time === X + MINUTE))
    expect(bars.filter((bar) => bar.time === X)).toHaveLength(2)
    expect(bars.filter((bar) => bar.time === X).every((bar) => bar.close !== 99)).toBe(true)
  })

  it('下一分钟的成交先于上一分钟的官方柱到：官方柱只替换上一分钟，下一分钟的柱不被清掉', async () => {
    const { exchange, bars } = await open()
    exchange.push(trade(1, 10, X + 1000))
    exchange.push(trade(2, 20, X + MINUTE + 1000, 3))
    await until(() => bars.some((bar) => bar.time === X + MINUTE))
    exchange.push(official(X))
    await until(() => bars.some((bar) => bar.time === X && bar.volume === 5000))
    exchange.push(trade(3, 22, X + MINUTE + 20_000, 4))
    await until(() => last(bars).time === X + MINUTE && last(bars).close === 22)
    expect(last(bars)).toMatchObject({ time: X + MINUTE, open: 20, high: 22, volume: 7 })
  })

  it('Z、4、W、I 这几类条件码的成交只加量，不动开高低收；一分钟里的第一笔就是这类时不开柱', async () => {
    const { exchange, bars } = await open()
    exchange.push(trade(1, 50, X + 500, 100, ['Z']))
    exchange.push(trade(2, 10, X + 1000, 10))
    await until(() => bars.length === 1)
    expect(last(bars)).toMatchObject({ open: 10, volume: 10 })
    exchange.push(trade(3, 99, X + 2000, 5, ['W']))
    await until(() => bars.length === 2)
    expect(last(bars)).toMatchObject({ high: 10, close: 10, volume: 15 })
  })
})

describe('补数与时段', () => {
  it('断开期间的缺口超过一次能取的上限：不悄悄截断，报断开并让图表丢缓存重取', async () => {
    const { exchange, source } = await start()
    let resets = 0
    const status: boolean[] = []
    closers.push(
      source.feed!.subscribeBars(
        { symbol: 'AAPL.XNAS', interval: 'M1' },
        () => {},
        (live) => status.push(live),
        () => resets++,
      ),
    )
    await until(() => exchange.sockets()[0]?.channels.bars.has('AAPL') === true)
    // 最后一根官方柱在 2 万分钟（约 14 天）以前：重连后缺口大于一次能取的
    const old = Date.now() - 25_000 * MINUTE
    exchange.push({ T: 'b', S: 'AAPL', o: 1, h: 2, l: 1, c: 2, v: 1, n: 1, vw: 1, t: new Date(old).toISOString() })
    await new Promise((resolve) => setTimeout(resolve, 100))
    const requestsBefore = exchange.requests.length
    exchange.dropAll()
    await until(() => resets > 0, '没有触发丢缓存重取')
    expect(status.at(-1)).toBe(false)
    expect(exchange.requests.length).toBe(requestsBefore)
  })

  it('重连后补来的标明是补的，直播的和补的时候排着的不标', async () => {
    let listener!: Parameters<StreamHub['subscribe']>[2]
    const hub = { subscribe: (_channel, _symbol, value) => ((listener = value), () => {}) } as Partial<StreamHub>
    const got: [number, boolean][] = []
    subscribeLive<number>({
      hub: hub as StreamHub,
      channel: 'bars',
      symbol: 'AAPL',
      parse: (message) => message.n as number,
      backfill: async () => [2, 3],
      push: (items, backfill) => items.forEach((item) => got.push([item, backfill])),
    })
    listener.message({ n: 1 }, 0)
    listener.up(true)
    listener.message({ n: 4 }, 0)
    await until(() => got.length === 4)
    expect(got).toEqual([
      [1, false],
      [2, true],
      [3, true],
      [4, false],
    ])
  })

  it('交易时段数据集默认从美东的今天起：北京时间凌晨、美东还是前一天晚上的盘后时段，当天那行不丢', async () => {
    const { exchange, source } = await start()
    exchange.setClock('2026-01-15T01:30:00Z')
    await source.query!('us.sessions', {}, signal())
    const calendar = exchange.requests.find((request) => request.path === '/v2/calendar')!
    expect(calendar.query.start).toBe('2026-01-14')
    expect(calendar.query.end).toBe('2026-01-28')
  })
})

describe('2、4 小时线没有实时', () => {
  it('订 H2、H4 的实时：马上报没有实时、不订流；H1 照常订', async () => {
    const { exchange, source } = await start()
    for (const interval of ['H2', 'H4']) {
      const status: [boolean, unknown][] = []
      closers.push(
        source.feed!.subscribeBars(
          { symbol: 'AAPL.XNAS', interval },
          () => {},
          (live, why) => status.push([live, why]),
        ),
      )
      expect(status).toHaveLength(1)
      expect(status[0][0]).toBe(false)
      expect(idsOf(status[0][1])).toContain('service.alpaca.liveUnaligned')
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(exchange.history()).toHaveLength(0)
    closers.push(source.feed!.subscribeBars({ symbol: 'AAPL.XNAS', interval: 'H1' }, () => {}))
    await until(() => exchange.sockets()[0]?.channels.trades.has('AAPL') === true)
  })
})

describe('流的上限', () => {
  const message = (reason: unknown) => idsOf(reason)

  it('第 3 个符号超过上限（假 Alpaca 上限 2）：只回 405 不回订阅列表，界面看得到原因，已订的不受影响', async () => {
    const { exchange, source } = await start(GOOD, { symbolLimit: 2 })
    const feed = source.feed!
    const got: Trade[] = []
    const status: Record<string, [boolean, unknown][]> = { AAPL: [], MSFT: [], IBM: [] }
    for (const symbol of ['AAPL', 'MSFT', 'IBM'])
      closers.push(
        feed.subscribeTrades!(
          { symbol: `${symbol}.XNAS` },
          (batch) => got.push(...batch),
          (live, why) => status[symbol].push([live, why]),
        ),
      )
    await until(() => status.IBM.some(([live]) => !live), '第三个符号没有收到失败')
    const refused = status.IBM.find(([live]) => !live)!
    expect(message(refused[1])).toContain('service.alpaca.symbolLimit')
    expect(message(refused[1])).toContain('30')
    expect(status.AAPL.some(([live]) => live)).toBe(true)
    expect(status.MSFT.some(([live]) => live)).toBe(true)
    expect(exchange.sockets()[0].channels.trades.has('IBM')).toBe(false)
  })

  it('同一个账号已在别处连着（406）：说明里写明原因，不是只有「连接断开」', async () => {
    const { exchange, source } = await start()
    closers.push(source.feed!.subscribeTrades!({ symbol: 'AAPL.XNAS' }, () => {}))
    await until(() => exchange.sockets().length === 1 && exchange.sockets()[0].channels.trades.has('AAPL'))
    const other = alpacaAdapter({
      endpoints: exchange.endpoints,
      tuning: FAST,
      credentials: fixedCredentials(GOOD),
    }).open(systemClock)
    const status: [boolean, unknown][] = []
    closers.push(
      other.feed!.subscribeTrades!(
        { symbol: 'AAPL.XNAS' },
        () => {},
        (live, why) => status.push([live, why]),
      ),
    )
    await until(() => status.some(([live, why]) => !live && message(why).includes('service.alpaca.alreadyConnected')))
  })
})

describe('自选快照轮询：一个调度器，不抢历史的额度，取不到就报中断', () => {
  const rest = (fetcher: typeof fetch, capacity = 160) =>
    createRestClient({
      endpoints: ALPACA_ENDPOINTS,
      credentials: fixedCredentials(GOOD),
      fetch: fetcher,
      limiter: createLimiter({ capacity, windowMs: 60_000 }),
    })
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const ref = (index: number) => `S${String(index).padStart(3, '0')}.XNAS`
  const snapshots = (url: string) =>
    Object.fromEntries(
      (new URL(url).searchParams.get('symbols') ?? '')
        .split(',')
        .map((symbol) => [symbol, { latestTrade: { p: 10 }, prevDailyBar: { c: 9 }, dailyBar: { v: 1, vw: 10 } }]),
    )

  it('同一批符号被几个面板订阅：一轮只发一次请求；250 个符号分 3 批', async () => {
    const urls: string[] = []
    const client = rest(async (input) => {
      urls.push(urlOf(input))
      return json(snapshots(urlOf(input)))
    })
    const quotes = createQuotes({ rest: client, feed: () => 'iex', intervalMs: 100_000 })
    const seen: number[] = [0, 0, 0]
    const stops = [0, 1, 2].map((index) =>
      quotes.subscribe(
        Array.from({ length: 250 }, (_, at) => ref(at)),
        (map) => (seen[index] = map.size),
      ),
    )
    await until(() => seen.every((size) => size === 250))
    expect(urls).toHaveLength(3)
    for (const stop of stops) stop()
  })

  it('快照只用到桶的一半：之后历史请求立刻放行，不排队', async () => {
    const client = rest(async (input) => json(snapshots(urlOf(input))))
    const quotes = createQuotes({ rest: client, feed: () => 'iex', intervalMs: 5 })
    const stop = quotes.subscribe(
      Array.from({ length: 500 }, (_, at) => ref(at)),
      () => {},
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    const state = client.limiter.state()
    expect(state.used).toBeLessThanOrEqual(state.capacity * SNAPSHOT_CEILING + 5)
    expect(state.queued).toBe(0)
    const before = Date.now()
    await client.get('data', '/v2/stocks/bars', { symbols: 'AAPL' })
    expect(Date.now() - before).toBeLessThan(100)
    stop()
  })

  it('连续取不到：报行情中断（订阅者据此不再显示旧价）；恢复后报 true 并推新价', async () => {
    let failing = false
    const client = rest(async (input) => (failing ? json({ message: 'down' }, 500) : json(snapshots(urlOf(input)))))
    const quotes = createQuotes({ rest: client, feed: () => 'iex', intervalMs: 20 })
    const status: [boolean, unknown][] = []
    const got: number[] = []
    const stop = quotes.subscribe(
      [ref(1)],
      (map) => got.push(map.size),
      (live, why) => status.push([live, why]),
    )
    await until(() => got.length >= 1)
    failing = true
    await until(() => status.some(([live]) => !live), '没有报中断')
    expect(idsOf(status.find(([live]) => !live)![1])).toContain('service.alpaca.quotesStale')
    // 没取满 STALE_ROUNDS 轮之前不报：这里至少等了这么多轮
    expect(STALE_ROUNDS).toBeGreaterThan(1)
    failing = false
    const before = got.length
    await until(() => status.some(([live]) => live) && got.length > before, '没有恢复')
    stop()
  })
})
