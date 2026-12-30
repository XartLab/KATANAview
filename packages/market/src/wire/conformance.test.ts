// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar, DepthUpdate, Liquidation, OrderEvent, Trade } from '@katanaview/chart/datafeed'
import type { Quote24h } from '../instruments'
import { OrderEventBook, orderDerivedFeed, type OrderBookTexts } from '../order-events'
import { tradingDayClockOf } from '../rules'
import { simFactors } from '../sim'
import {
  BARS_SINCE_MAX,
  CHUNK_BYTES,
  STREAM_SINCE_MS,
  servesBars,
  sourceInfoSchema,
  WireError,
  type OpInput,
  type OpName,
} from './protocol.ts'
import { createRemoteSource, endReplay, setReplay } from './remote.ts'
import { TRADE_COLUMN_ROWS, type TradeColumns } from './trade-columns.ts'
import { collector, createHarness, signal, SIM1, SIM2, SIM_EX_RIGHTS, START, type Harness } from './test-support.ts'

// 一致性测试：同一组请求分别打在「直连的数据源」和「经线路的数据源」（服务 → 文本帧 → 前端一侧）上，要求逐项相等。
// 直连的是标准答案，线路的是被测对象：JSON、分块、取消、续传、能力缺失，任何一处和直连不同都会在这里现形。

const WINDOW = { start: START - 120_000, end: START - 60_000 }
/** 一个交易日（周五）的 09:15 开盘集合竞价：A 股逐笔委托的测试从这天盘中起。 */
const ASHARE_OPEN = Date.parse('2026-11-20T09:15:00+08:00')
const ORDER_TEXTS: OrderBookTexts = {
  loading: '正在从交易日开盘重建逐笔委托盘口',
  gap: '逐笔委托续传有缺口，正在从交易日开盘重建盘口',
  failed: '逐笔委托历史没取到：{error}。连接恢复后重取',
  noDay: '不知道这个品种的交易日从几点开始，没法从开盘重建盘口',
}

function call(harness: Harness, op: OpName, params: Record<string, unknown>) {
  return new Promise<{ data: unknown[]; error?: WireError }>((resolve) => {
    const data: unknown[] = []
    harness.transport.link.open(op, params as OpInput<OpName>, {
      data: (body) => data.push(body),
      status: () => {},
      done: () => resolve({ data }),
      error: (error) => resolve({ data, error }),
    })
  })
}

describe('一致性：请求', () => {
  it('K 线：默认、按时间段、不限条数（Infinity 走线路写成 null）都和直连相等', async () => {
    const h = createHarness()
    const remote = h.remote()
    const ask = (request: { interval: string; start?: number; end?: number; limit: number }) =>
      [
        remote.feed.getBars({ symbol: SIM1, signal: signal(), ...request }),
        h.direct.feed.getBars({ symbol: SIM1, signal: signal(), ...request }),
      ] as const
    for (const request of [
      { interval: 'M5', limit: 50 },
      { interval: 'M1', ...WINDOW, limit: 1000 },
      { interval: 'S1', ...WINDOW, limit: Infinity },
      { interval: 'H1', end: START - 86_400_000, limit: 24 },
    ]) {
      const [wire, direct] = ask(request)
      const [got, want] = await Promise.all([wire, direct])
      expect(want.length).toBeGreaterThan(0)
      expect(got).toEqual(want)
    }
    // Infinity 在线上真的是 null，不是被 JSON 悄悄写成别的。
    const limits = h.transport.frames.up.filter((text) => text.includes('"bars.get"') && text.includes('"S1"'))
    expect(limits).toHaveLength(1)
    expect(JSON.parse(limits[0]).params.limit).toBeNull()
  })

  it('复权的 K 线（#460）：前、后复权的日线与周线都和直连相等，跟不复权的不一样；不复权时线上不写 adjust', async () => {
    const h = createHarness()
    const remote = h.remote()
    const ask = (request: { interval: string; adjust?: 'none' | 'forward' | 'backward'; limit: number }) =>
      Promise.all([
        remote.feed.getBars({ symbol: SIM_EX_RIGHTS, signal: signal(), ...request }),
        h.direct.feed.getBars({ symbol: SIM_EX_RIGHTS, signal: signal(), ...request }),
      ])
    const [raw] = await ask({ interval: 'D', limit: 200 })
    for (const interval of ['D', 'W']) {
      for (const adjust of ['forward', 'backward'] as const) {
        const [wire, direct] = await ask({ interval, adjust, limit: 60 })
        expect(direct.length, `${interval} ${adjust}`).toBeGreaterThan(10)
        expect(wire, `${interval} ${adjust}`).toEqual(direct)
      }
    }
    const [forward] = await ask({ interval: 'D', adjust: 'forward', limit: 200 })
    expect(forward).toHaveLength(raw.length)
    // 模拟深主板 2026-06-15 除权：那之前的前复权价都比不复权的低，之后的一样。
    const exDay = Date.UTC(2026, 5, 15)
    forward.forEach((bar, index) =>
      bar.time < exDay ? expect(bar.close).toBeLessThan(raw[index].close) : expect(bar).toEqual(raw[index]),
    )
    const sent = h.transport.frames.up.filter((text) => text.includes('"bars.get"')).map((text) => JSON.parse(text))
    expect(sent.filter((frame) => frame.params.adjust === undefined)).toHaveLength(1)
    expect(sent.filter((frame) => frame.params.adjust === 'forward')).toHaveLength(3)
    // none 和不写一样：线上不带。
    await remote.feed.getBars({ symbol: SIM_EX_RIGHTS, interval: 'D', adjust: 'none', limit: 5, signal: signal() })
    expect(
      JSON.parse(h.transport.frames.up.filter((text) => text.includes('"bars.get"')).at(-1)!).params,
    ).not.toHaveProperty('adjust')
  })

  it('不支持复权的数据源（能力里没写 adjust）：要前、后复权服务拒绝，不回不复权的柱；none 照常', async () => {
    const h = createHarness({ adjust: false })
    const forward = await call(h, 'bars.get', {
      source: 'sim',
      symbol: SIM_EX_RIGHTS,
      interval: 'D',
      limit: 5,
      adjust: 'forward',
    })
    expect(forward.error?.code).toBe('unsupported')
    expect(forward.data).toEqual([])
    const subscribed = await call(h, 'bars.subscribe', {
      source: 'sim',
      symbol: SIM_EX_RIGHTS,
      interval: 'D',
      adjust: 'backward',
    })
    expect(subscribed.error?.code).toBe('unsupported')
    const none = await call(h, 'bars.get', {
      source: 'sim',
      symbol: SIM_EX_RIGHTS,
      interval: 'D',
      limit: 5,
      adjust: 'none',
    })
    expect(none.error).toBeUndefined()
  })

  it('逐笔（含成交前后的买一卖一）、强平、订单簿历史、价位成交量都和直连相等', async () => {
    const h = createHarness()
    const remote = h.remote()
    const trades = await remote.feed.getTrades!({ symbol: SIM1, ...WINDOW, limit: Infinity, signal: signal() })
    expect(trades.length).toBeGreaterThan(100)
    expect(trades.some((trade) => trade.before && trade.after)).toBe(true)
    expect(trades).toEqual(
      await h.direct.feed.getTrades!({ symbol: SIM1, ...WINDOW, limit: Infinity, signal: signal() }),
    )

    const liquidations = await remote.feed.getLiquidations!({
      symbol: SIM1,
      start: START - 3_600_000,
      limit: 50,
      signal: signal(),
    })
    expect(liquidations).toEqual(
      await h.direct.feed.getLiquidations!({ symbol: SIM1, start: START - 3_600_000, limit: 50, signal: signal() }),
    )

    const depth = {
      symbol: SIM1,
      start: START - 600_000,
      end: START,
      step: 60_000,
      group: 1,
      depth: 20,
      signal: signal(),
    }
    const book = await remote.feed.getDepthHistory!(depth)
    expect(book).toHaveLength(11)
    expect(book).toEqual(await h.direct.feed.getDepthHistory!(depth))

    const volume = { symbol: SIM1, start: START - 600_000, end: START, group: 5, signal: signal() }
    const rows = await remote.feed.getVolumeAtPrice!(volume)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows).toEqual(await h.direct.feed.getVolumeAtPrice!(volume))
  })

  it('品种目录与 24 小时行情（Map 走线路写成数组再还原）和直连相等', async () => {
    const h = createHarness()
    const got = await h.remote().directory!()
    const want = await h.direct.directory!()
    expect(want.quotes.size).toBeGreaterThan(0)
    expect(got.instruments).toEqual(want.instruments)
    expect(got.quotes).toEqual(want.quotes)
  })

  it('交易所口径的昨收 prevClose 经线路往返不丢：目录里的和订阅推来的都带着', async () => {
    const h = createHarness({ prevClose: 12.34 })
    const remote = h.remote()
    const { quotes } = await remote.directory!()
    expect(quotes.size).toBeGreaterThan(0)
    expect([...quotes.values()].every((quote) => quote.prevClose === 12.34)).toBe(true)
    const pushed = collector<ReadonlyMap<string, Quote24h>>()
    const stop = remote.subscribeQuotes!([SIM1], pushed.push)
    await h.transport.flush()
    h.clock.advance(1000)
    await h.transport.flush()
    stop()
    expect(pushed.items.length).toBeGreaterThan(0)
    expect(pushed.items[0].get(SIM1)?.prevClose).toBe(12.34)
  })

  it('大历史切成多块发，每块不超过上限；拼起来仍和直连相等', async () => {
    const h = createHarness()
    const request = { symbol: SIM1, start: START - 240_000, end: START, limit: Infinity, signal: signal() }
    const got = await h.remote().feed.getTrades!(request)
    expect(got).toEqual(await h.direct.feed.getTrades!(request))
    const chunks = h.transport.frames.down.filter((text) => text.startsWith('{"type":"data"'))
    expect(chunks.length).toBeGreaterThan(2)
    for (const chunk of chunks) expect(chunk.length).toBeLessThan(CHUNK_BYTES)
    const rows = (chunk: string) => (JSON.parse(chunk).body as TradeColumns).id.length
    for (const chunk of chunks) expect(rows(chunk)).toBeLessThanOrEqual(TRADE_COLUMN_ROWS)
    expect(chunks.reduce((sum, chunk) => sum + rows(chunk), 0)).toBe(got.length)
  })

  it('逐笔在线上是列式的：没有逐笔对象的键名，帧比对象式小得多', async () => {
    const h = createHarness()
    const request = { symbol: SIM1, ...WINDOW, limit: Infinity, signal: signal() }
    const got = await h.remote().feed.getTrades!(request)
    expect(got.length).toBeGreaterThan(100)
    const down = h.transport.frames.down.filter((text) => text.startsWith('{"type":"data"')).join('')
    expect(down).not.toContain('"bidSize"')
    expect(down).toContain('"book":[')
    expect(down.length).toBeLessThan(JSON.stringify(got).length / 2)
  })

  it('数据源报错：消息原样到前端，错误代码是 source_error；不认识的品种也一样', async () => {
    const h = createHarness()
    const failure = await h
      .remote()
      .feed.getBars({ symbol: 'BTCUSDT.BINANCE', interval: 'M5', limit: 10, signal: signal() })
      .then(
        () => null,
        (error: unknown) => error,
      )
    expect(failure).toBeInstanceOf(WireError)
    expect((failure as WireError).code).toBe('source_error')
    expect((failure as WireError).message).toContain('不是模拟品种')
  })
})

describe('一致性：上游的结构化原因（#1670）', () => {
  const upstreamFailure = (error: Error) =>
    createHarness({ directoryError: error }).remote().directory!().then(
      () => null,
      (failure: unknown) => failure,
    )

  it('数据源抛的错带 upstream（交易所码、HTTP 状态）：随 error 帧到前端，message 照旧原样', async () => {
    const error = Object.assign(new Error('币安不允许这个网络所在的地区访问（HTTP 451）'), {
      upstream: { code: 'http:451', status: 451 },
    })
    const failure = await upstreamFailure(error)
    expect(failure).toBeInstanceOf(WireError)
    expect(failure).toMatchObject({
      code: 'source_error',
      message: '币安不允许这个网络所在的地区访问（HTTP 451）',
      upstream: { code: 'http:451', status: 451 },
    })
  })

  it('没有 upstream、或形状不对：前端的错误上没有这一项', async () => {
    expect((await upstreamFailure(new Error('超时'))) as WireError).toHaveProperty('upstream', undefined)
    const bad = Object.assign(new Error('x'), { upstream: { status: 'oops' } })
    expect((await upstreamFailure(bad)) as WireError).toHaveProperty('upstream', undefined)
  })
})

describe('一致性：取消', () => {
  it('请求发出前就取消：马上以 signal.reason 拒绝，线上一帧都不发', async () => {
    const h = createHarness()
    const abort = new AbortController()
    const reason = new Error('不要了')
    abort.abort(reason)
    await expect(
      h.remote().feed.getBars({ symbol: SIM1, interval: 'M1', limit: 5, signal: abort.signal }),
    ).rejects.toBe(reason)
    expect(h.transport.frames.up).toHaveLength(0)
  })

  it('进行中取消：前端马上拒绝并发 close，服务停掉不再回话（没有 done、没有 data）', async () => {
    const h = createHarness()
    const abort = new AbortController()
    const reason = new Error('换品种了')
    const pending = h.remote().feed.getDepthHistory!({
      symbol: SIM1,
      start: START - 3_600_000,
      end: START,
      step: 1000,
      group: 1,
      signal: abort.signal,
    })
    const caught = pending.then(
      () => null,
      (error: unknown) => error,
    )
    // 等服务收到 open 并开始算（盘口历史每 50 本让出一次主线程）。
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(h.transport.server()!.pending()).toBe(1)
    abort.abort(reason)
    expect(await caught).toBe(reason)
    await h.transport.flush()
    expect(JSON.parse(h.transport.frames.up.at(-1)!)).toMatchObject({ type: 'close' })
    expect(h.transport.server()!.pending()).toBe(0)
    expect(h.transport.frames.down.filter((text) => /"(data|done|error)"/.test(text))).toEqual([])
  })
})

describe('一致性：订阅', () => {
  it('K 线、逐笔、强平、订单簿、行情：订阅后时钟走的每一步，前端收到的和直连逐项相等', async () => {
    const h = createHarness()
    const remote = h.remote()
    const wire = {
      bars: collector<Bar>(),
      trades: collector<Trade>(),
      liquidations: collector<Liquidation>(),
      depth: collector<DepthUpdate>(),
      quotes: collector<ReadonlyMap<string, Quote24h>>(),
    }
    const direct = {
      bars: collector<Bar>(),
      trades: collector<Trade>(),
      liquidations: collector<Liquidation>(),
      depth: collector<DepthUpdate>(),
      quotes: collector<ReadonlyMap<string, Quote24h>>(),
    }
    const stops: (() => void)[] = []
    for (const [source, to] of [
      [remote, wire],
      [h.direct, direct],
    ] as const) {
      stops.push(
        source.feed.subscribeBars({ symbol: SIM1, interval: 'M1' }, to.bars.push, to.bars.status),
        source.feed.subscribeTrades!({ symbol: SIM1 }, to.trades.push, to.trades.status),
        source.feed.subscribeLiquidations!({ symbol: SIM1 }, to.liquidations.push, to.liquidations.status),
        source.feed.subscribeDepth!({ symbol: SIM1 }, to.depth.push, to.depth.status),
        source.subscribeQuotes!([SIM1, SIM2], to.quotes.push),
      )
      await h.transport.flush()
    }
    for (let step = 0; step < 12; step += 1) {
      h.clock.advance(step % 3 === 0 ? 40_000 : 1000)
      await h.transport.flush()
    }
    for (const key of ['bars', 'trades', 'liquidations', 'depth', 'quotes'] as const) {
      expect(direct[key].items.length, key).toBeGreaterThan(1)
      expect(wire[key].items, key).toEqual(direct[key].items)
    }
    expect(wire.bars.statuses).toEqual([{ live: true }])
    expect(wire.depth.items[0].snapshot).toBe(true)

    // 退订：服务一侧的定时都停了，不再有帧。
    for (const stop of stops) stop()
    await h.transport.flush()
    expect(h.clock.active()).toBe(0)
    const before = h.transport.frames.down.length
    h.clock.advance(5000)
    await h.transport.flush()
    expect(h.transport.frames.down).toHaveLength(before)
  })
})

describe('一致性：复权的订阅（#460）', () => {
  it('后复权的实时柱和直连逐项相等，按因子调过（不是不复权的）；订阅帧带着 adjust', async () => {
    const h = createHarness()
    const wire = collector<Bar>()
    const direct = collector<Bar>()
    const raw = collector<Bar>()
    const request = { symbol: SIM_EX_RIGHTS, interval: 'D', adjust: 'backward' as const }
    h.remote().feed.subscribeBars(request, wire.push, wire.status)
    h.direct.feed.subscribeBars(request, direct.push, direct.status)
    h.direct.feed.subscribeBars({ symbol: SIM_EX_RIGHTS, interval: 'D' }, raw.push, raw.status)
    await h.transport.flush()
    h.clock.advance(1000)
    await h.transport.flush()
    expect(direct.items.length).toBeGreaterThan(0)
    expect(wire.items).toEqual(direct.items)
    // 除权以后的柱：后复权 = 不复权 × 因子。
    const [{ factor }] = simFactors(SIM_EX_RIGHTS)
    expect(direct.items.map((bar) => bar.close)).toEqual(raw.items.map((bar) => bar.close * factor))
    const subscribe = h.transport.frames.up
      .map((text) => JSON.parse(text))
      .find((frame) => frame.op === 'bars.subscribe')
    expect(subscribe.params).toMatchObject({ adjust: 'backward' })
  })
})

describe('一致性：断线续传', () => {
  it('逐笔：断线期间走过的成交，重连后按 since 补上，不重不漏，和一直连着的直连相等', async () => {
    const h = createHarness()
    const wire = collector<Trade>()
    const direct = collector<Trade>()
    h.remote().feed.subscribeTrades!({ symbol: SIM1 }, wire.push, wire.status)
    h.direct.feed.subscribeTrades!({ symbol: SIM1 }, direct.push, direct.status)
    await h.transport.flush()
    h.clock.advance(1000)
    h.clock.advance(1000)
    await h.transport.flush()
    const beforeDrop = wire.items.length
    expect(beforeDrop).toBeGreaterThan(0)

    h.transport.drop()
    expect(wire.statuses.at(-1)).toEqual({ live: false, message: '本机服务已断开' })
    h.clock.advance(5000)
    h.transport.connect()
    await h.transport.flush()
    h.clock.advance(1000)
    await h.transport.flush()

    expect(wire.items.length).toBeGreaterThan(beforeDrop)
    expect(wire.items.map((trade) => trade.id)).toEqual(direct.items.map((trade) => trade.id))
    expect(wire.items).toEqual(direct.items)
    expect(wire.statuses.at(-1)).toEqual({ live: true })
    // 重订时带上了最后一笔的 time 与 id。
    const reopen = JSON.parse(h.transport.frames.up.filter((text) => text.includes('trades.subscribe')).at(-1)!)
    expect(reopen.params.since).toEqual({ time: wire.items[beforeDrop - 1].time, id: wire.items[beforeDrop - 1].id })
  })

  it('强平：同样按 since 补上，和直连相等', async () => {
    const h = createHarness()
    const wire = collector<Liquidation>()
    const direct = collector<Liquidation>()
    h.remote().feed.subscribeLiquidations!({ symbol: SIM1 }, wire.push, wire.status)
    h.direct.feed.subscribeLiquidations!({ symbol: SIM1 }, direct.push, direct.status)
    await h.transport.flush()
    h.clock.advance(120_000)
    await h.transport.flush()
    h.transport.drop()
    h.clock.advance(600_000)
    h.transport.connect()
    await h.transport.flush()
    h.clock.advance(120_000)
    await h.transport.flush()
    expect(direct.items.length).toBeGreaterThan(0)
    expect(wire.items).toEqual(direct.items)
  })

  it('K 线：重订带最后一根的开盘时间；补上断线期间走完的每一根，最后一根和直连相同', async () => {
    const h = createHarness()
    const wire = collector<Bar>()
    const direct = collector<Bar>()
    h.remote().feed.subscribeBars({ symbol: SIM1, interval: 'M1' }, wire.push, wire.status)
    h.direct.feed.subscribeBars({ symbol: SIM1, interval: 'M1' }, direct.push, direct.status)
    await h.transport.flush()
    h.clock.advance(1000)
    await h.transport.flush()
    h.transport.drop()
    h.clock.advance(3 * 60_000)
    h.transport.connect()
    await h.transport.flush()
    h.clock.advance(1000)
    await h.transport.flush()
    expect(wire.items.at(-1)).toEqual(direct.items.at(-1))
    const times = new Set(wire.items.map((bar) => bar.time))
    for (const bar of direct.items) expect(times.has(bar.time)).toBe(true)
    for (let index = 1; index < wire.items.length; index += 1)
      expect(wire.items[index].time).toBeGreaterThanOrEqual(wire.items[index - 1].time)
  })

  it('K 线：断得比续传上限（BARS_SINCE_MAX 根）还久，通知前端整张重取，不发残缺的尾巴；没超上限不通知', async () => {
    const h = createHarness()
    const got = collector<Bar>()
    let resets = 0
    h.remote().feed.subscribeBars({ symbol: SIM1, interval: 'M1' }, got.push, got.status, () => (resets += 1))
    await h.transport.flush()
    h.clock.advance(1000)
    await h.transport.flush()
    h.transport.drop()
    h.clock.advance(3 * 60_000)
    h.transport.connect()
    await h.transport.flush()
    expect(resets).toBe(0)

    const last = got.items.at(-1)!.time
    h.transport.drop()
    h.clock.advance((BARS_SINCE_MAX + 100) * 60_000)
    h.transport.connect()
    await h.transport.flush()
    expect(resets).toBe(1)
    // 残缺的尾巴（上限那一段）没有发下来：到的柱里没有断线前最后一根之后紧跟的那些。
    expect(got.items.some((bar) => bar.time > last && bar.time < last + 60 * 60_000)).toBe(false)
  })

  it('逐笔委托：断线在续传窗口内按 since 补上；断得更久不补残缺的一段，叫前端重建（#2638）', async () => {
    const h = createHarness({ start: ASHARE_OPEN + 3_600_000 })
    const wire = collector<OrderEvent>()
    let resets = 0
    h.remote().feed.subscribeOrderEvents!({ symbol: SIM_EX_RIGHTS }, wire.push, wire.status, () => (resets += 1))
    await h.transport.flush()
    const walk = (ms: number) => {
      for (let t = 0; t < ms; t += 1000) h.clock.advance(1000)
    }
    walk(2000)
    await h.transport.flush()
    h.transport.drop()
    walk(60_000)
    h.transport.connect()
    await h.transport.flush()
    walk(2000)
    await h.transport.flush()
    const seqs = (events: readonly OrderEvent[]) => events.map((event) => event.seq)
    const truth = (from: number, to: number) =>
      h.direct.feed.getOrderEvents!({ symbol: SIM_EX_RIGHTS, start: from, end: to, limit: Infinity, signal: signal() })
    expect(resets).toBe(0)
    expect(seqs(wire.items)).toEqual(seqs(await truth(wire.items[0].time, h.clock.now())))

    h.transport.drop()
    walk(STREAM_SINCE_MS + 60_000)
    h.transport.connect()
    await h.transport.flush()
    expect(resets).toBe(1)
  })

  it('逐笔委托重建的盘口：断得比续传窗口久，重连期间报不可用、重连后整日重建，跟直接重放一样（#2638）', async () => {
    const h = createHarness({ start: ASHARE_OPEN + 3_600_000 })
    const remote = h.remote().feed
    const instrument = (await h.direct.directory!()).instruments.find((item) => item.ref === SIM_EX_RIGHTS)!
    const feed = orderDerivedFeed(
      { getOrderEvents: remote.getOrderEvents!, subscribeOrderEvents: remote.subscribeOrderEvents! },
      h.clock.now,
      tradingDayClockOf(instrument, h.clock.now()),
      ORDER_TEXTS,
    )
    const book = { bids: new Map<number, number>(), asks: new Map<number, number>() }
    const statuses: { live: boolean; message?: string }[] = []
    feed.subscribeDepth(
      { symbol: SIM_EX_RIGHTS },
      (update) => {
        if (update.snapshot) {
          book.bids.clear()
          book.asks.clear()
        }
        for (const [side, levels] of [
          [book.bids, update.bids],
          [book.asks, update.asks],
        ] as const)
          for (const level of levels) {
            if (level.amount > 0) side.set(level.price, level.amount)
            else side.delete(level.price)
          }
      },
      (live, message) => statuses.push(message === undefined ? { live } : { live, message }),
    )
    const walk = async (ms: number) => {
      for (let t = 0; t < ms; t += 1000) h.clock.advance(1000)
      await h.transport.flush()
    }
    await h.transport.flush()
    await walk(10_000)
    expect(statuses.at(-1)).toEqual({ live: true })
    expect(book.bids.size).toBeGreaterThan(0)
    h.transport.drop()
    await walk(STREAM_SINCE_MS + 60_000)
    h.transport.connect()
    await h.transport.flush()
    expect(statuses.some((status) => !status.live && status.message?.includes('缺口'))).toBe(true)
    await walk(2000)
    const direct = new OrderEventBook()
    direct.apply(
      await h.direct.feed.getOrderEvents!({
        symbol: SIM_EX_RIGHTS,
        start: ASHARE_OPEN,
        end: h.clock.now(),
        limit: Infinity,
        signal: signal(),
      }),
    )
    expect(book.bids.size).toBeGreaterThan(0)
    expect(Object.fromEntries(book.bids)).toEqual(Object.fromEntries(direct.bids))
    expect(Object.fromEntries(book.asks)).toEqual(Object.fromEntries(direct.asks))
    expect(statuses.at(-1)).toEqual({ live: true })
  })

  it('断线时进行中的请求以 disconnected 拒绝；断着时新请求同样；取消订阅后重连不再订回来', async () => {
    const h = createHarness()
    const remote = h.remote()
    const pending = remote.feed.getDepthHistory!({
      symbol: SIM1,
      start: START - 3_600_000,
      end: START,
      step: 1000,
      group: 1,
      signal: signal(),
    }).then(
      () => null,
      (error: unknown) => error,
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    const stopped = collector<Trade>()
    const stop = remote.feed.subscribeTrades!({ symbol: SIM1 }, stopped.push, stopped.status)
    // 盘口历史还在算，flush 会等它算完；这里只让订阅的 open、close 帧过去。
    await new Promise((resolve) => setTimeout(resolve, 0))
    stop()
    await new Promise((resolve) => setTimeout(resolve, 0))
    h.transport.drop()
    expect(((await pending) as WireError).code).toBe('disconnected')
    await expect(
      remote.feed.getBars({ symbol: SIM1, interval: 'M1', limit: 3, signal: signal() }),
    ).rejects.toMatchObject({
      code: 'disconnected',
    })
    h.transport.connect()
    await h.transport.flush()
    expect(h.clock.active()).toBe(0)
    expect(h.transport.frames.up.filter((text) => text.includes('trades.subscribe'))).toHaveLength(1)
  })
})

describe('能力声明', () => {
  it('声明里没有的数据，前端的数据源对象上就没有对应方法；服务收到也拒绝并带原因，不拿别的凑', async () => {
    const h = createHarness({
      without: ['trades', 'liquidations', 'depth', 'depthHistory', 'volumeAtPrice', 'directory', 'quotes'],
    })
    const remote = h.remote()
    expect(remote.feed.getBars).toBeTypeOf('function')
    for (const name of [
      'getTrades',
      'subscribeTrades',
      'getLiquidations',
      'subscribeLiquidations',
      'subscribeDepth',
      'getDepthHistory',
      'getVolumeAtPrice',
    ] as const)
      expect(remote.feed[name], name).toBeUndefined()
    expect(remote.directory).toBeUndefined()
    expect(remote.subscribeQuotes).toBeUndefined()

    const raw = await call(h, 'trades.get', { source: 'sim', symbol: SIM1, limit: 5 })
    expect(raw.error).toMatchObject({ code: 'unsupported', reason: { code: 'source_unsupported' } })
    expect(raw.data).toEqual([])
  })

  it('逐笔覆盖独立于存档声明，保留存档的足迹柱能力和未声明时的行为', async () => {
    const h = createHarness()
    expect(h.remote().feed.getTradeCoverage).toBeUndefined()
    expect(h.remote().feed.getTradeBars).toBeUndefined()
    h.info.capabilities.trades = { ok: true, coverage: true }
    const info = sourceInfoSchema.parse(h.info)
    const remote = createRemoteSource(h.transport.link, info).feed!
    expect(remote.getTradeBars).toBeUndefined()
    const request = { symbol: SIM1, ...WINDOW, signal: signal() }
    expect(await remote.getTradeCoverage!(request)).toEqual({ from: WINDOW.start, rest: 'complete', gaps: [] })
    expect(await remote.getTradeCoverage!({ ...request, symbol: 'UNKNOWN' })).toBeNull()
    expect(h.transport.frames.up.some((text) => text.includes('tradeCoverage.get'))).toBe(true)
    expect(h.transport.frames.up.some((text) => text.includes('tradeBars.get'))).toBe(false)
    h.info.capabilities.trades = { ok: true, archive: true }
    expect(h.remote().feed.getTradeCoverage).toBeTypeOf('function')
    expect(h.remote().feed.getTradeBars).toBeTypeOf('function')
    h.info.capabilities.trades = { ok: false, coverage: true }
    expect(h.remote().feed.getTradeCoverage).toBeUndefined()
  })

  it('K 线能力在时，别的没声明的数据不影响取 K 线', async () => {
    const h = createHarness({ without: ['trades'] })
    const bars = await h.remote().feed.getBars({ symbol: SIM1, interval: 'M5', limit: 5, signal: signal() })
    expect(bars).toHaveLength(5)
  })

  it('数据源列表：sources.watch 先给一次完整的清单', async () => {
    const h = createHarness()
    const body = new Promise<unknown>((resolve) => {
      h.transport.link.open('sources.watch', {}, { data: resolve, status: () => {}, done: () => {}, error: () => {} })
    })
    expect(await body).toEqual({ sources: [h.info] })
  })
})

describe('回放', () => {
  const params = (over: Partial<OpInput<'replay.set'>> = {}): OpInput<'replay.set'> => ({
    session: 1,
    rev: 1,
    step: 60_000,
    speed: 1,
    playing: false,
    wall: START,
    time: START - 3_600_000,
    ...over,
  })

  it('逐笔覆盖经线路按回放时刻核对，不拿墙钟为未来成交作证', async () => {
    const h = createHarness()
    h.info.capabilities.trades = { ok: true, coverage: true }
    const replay = params()
    await setReplay(h.transport.link, replay)
    const feed = h.remote({ replay: replay.session }).feed
    const request = { symbol: SIM1, start: replay.time - 1000, end: replay.time, signal: signal() }
    const proof = { from: request.start, rest: 'complete', gaps: [] }
    expect(await feed.getTradeCoverage!(request)).toEqual(proof)
    const future = { ...request, end: request.end + 1 }
    expect(await feed.getTradeCoverage!(future)).toBeNull()
    expect(await h.remote().feed.getTradeCoverage!(future)).toEqual(proof)
    await setReplay(h.transport.link, params({ rev: 2, time: future.end }))
    expect(await feed.getTradeCoverage!(future)).toEqual(proof)
  })

  it('同步回放时钟以后，带 replay 的请求按回放时刻取数，和直连在那一刻的数据相等', async () => {
    const h = createHarness()
    expect(await setReplay(h.transport.link, params())).toBe(true)
    const at = { now: () => START - 3_600_000, every: () => () => {} }
    const request = { symbol: SIM1, interval: 'M1', limit: 20, signal: signal() }
    const got = await h.remote({ replay: 1 }).feed.getBars(request)
    expect(got).toEqual(await h.directAt(at).feed.getBars(request))
    // 没带 replay 的还是现在：两边不同。
    expect(await h.remote().feed.getBars(request)).not.toEqual(got)
  })

  it('放着时回放时刻跟着墙钟走；rev 不比已有的大的参数被忽略；结束以后这一段不存在', async () => {
    const h = createHarness()
    await setReplay(h.transport.link, params({ playing: true }))
    h.clock.advance(3000)
    const ask = () => h.remote({ replay: 1 }).feed.getBars({ symbol: SIM1, interval: 'M1', limit: 1, signal: signal() })
    const first = (await ask())[0]
    // 3 秒、每秒一步、一步一分钟：回放到了 3 分钟以后。
    const want = (
      await h.directAt({ now: () => START - 3_600_000 + 180_000, every: () => () => {} }).feed.getBars({
        symbol: SIM1,
        interval: 'M1',
        limit: 1,
        signal: signal(),
      })
    )[0]
    expect(first.time).toBe(want.time)

    expect(await setReplay(h.transport.link, params({ rev: 1, time: START - 7_200_000 }))).toBe(false)
    expect((await ask())[0].time).toBe(want.time)
    expect(
      await setReplay(
        h.transport.link,
        params({ rev: 2, playing: false, wall: START + 3000, time: START - 7_200_000 }),
      ),
    ).toBe(true)
    expect((await ask())[0].time).toBeLessThan(want.time)

    await endReplay(h.transport.link, 1)
    await expect(ask()).rejects.toMatchObject({ code: 'not_found' })
  })

  it('取表：声明了回放里出表的按回放时刻取；只有行情能回放的（币安、OKX）拒绝（unsupported），不落成「数据源没有 query」', async () => {
    const replayed = createHarness({ replayDatasets: true })
    expect(await setReplay(replayed.transport.link, params())).toBe(true)
    const at = { now: () => START - 3_600_000, every: () => () => {} }
    const got = await replayed.remote({ replay: 1 }).query!('sim.movers', {}, signal())
    expect(got.rows).toEqual((await replayed.directAt(at).query!('sim.movers', {}, signal())).rows)

    const barsOnly = createHarness()
    expect(await setReplay(barsOnly.transport.link, params())).toBe(true)
    await expect(barsOnly.remote({ replay: 1 }).query!('sim.movers', {}, signal())).rejects.toMatchObject({
      code: 'unsupported',
      message: expect.stringContaining('回放里没有数据集'),
    })
    // 不带 replay 的照常取实时的表。
    expect((await barsOnly.remote().query!('sim.movers', {}, signal())).rows.length).toBeGreaterThan(0)
  })

  it('没同步过的回放段、没有回放能力的源：带 replay 的请求被拒绝', async () => {
    const h = createHarness()
    await expect(
      h.remote({ replay: 7 }).feed.getBars({ symbol: SIM1, interval: 'M1', limit: 1, signal: signal() }),
    ).rejects.toMatchObject({ code: 'not_found' })
    const bare = createHarness({ without: ['replay'] })
    await expect(
      bare.remote({ replay: 1 }).feed.getBars({ symbol: SIM1, interval: 'M1', limit: 1, signal: signal() }),
    ).rejects.toMatchObject({ code: 'unsupported', reason: { code: 'source_unsupported' } })
  })
})

describe('帧不合法', () => {
  it('不是 JSON、多余字段、缺字段、重复的通道 id：服务要传输层按 1002 关连接，前端一侧所有通道以 disconnected 结束', async () => {
    for (const bad of ['not json', '{"type":"ping","extra":1}', '{"type":"open","id":"x"}', '[]']) {
      const h = createHarness()
      h.transport.sendRaw(bad)
      await h.transport.flush()
      expect(h.transport.closes, bad).toEqual([{ code: 1002, reason: expect.any(String) }])
      expect(h.transport.link.state()).toBe('down')
    }
    const h = createHarness()
    const open = '{"type":"open","id":"7","op":"sources.watch","params":{}}'
    h.transport.sendRaw(open)
    h.transport.sendRaw(open)
    await h.transport.flush()
    expect(h.transport.closes).toHaveLength(1)
  })

  it('只是这一个通道不对（没有这个 op、参数多余或越界、没有这个源）：回 error 帧，连接和别的通道不受影响', async () => {
    const h = createHarness()
    expect((await call(h, 'nope' as OpName, {})).error?.code).toBe('not_found')
    expect((await call(h, 'bars.get', { source: 'sim', symbol: SIM1, interval: 'M1', limit: -1 })).error?.code).toBe(
      'invalid_request',
    )
    expect(
      (await call(h, 'bars.get', { source: 'sim', symbol: SIM1, interval: 'M1', limit: 1, extra: true })).error?.code,
    ).toBe('invalid_request')
    // 复权只认三个值（#460）。
    const bars = { source: 'sim', symbol: SIM1, interval: 'M1' }
    expect((await call(h, 'bars.get', { ...bars, limit: 1, adjust: 'sideways' })).error?.code).toBe('invalid_request')
    expect((await call(h, 'bars.subscribe', { ...bars, adjust: 'sideways' })).error?.code).toBe('invalid_request')
    expect((await call(h, 'bars.get', { source: 'nobody', symbol: SIM1, interval: 'M1', limit: 1 })).error?.code).toBe(
      'not_found',
    )
    expect(h.transport.closes).toEqual([])
    expect(h.transport.link.state()).toBe('up')
    const ok = await call(h, 'bars.get', { source: 'sim', symbol: SIM1, interval: 'M1', limit: 2 })
    expect(ok.error).toBeUndefined()
    expect(ok.data).toHaveLength(1)
  })

  it('ping 回 pong', async () => {
    const h = createHarness()
    h.transport.sendRaw('{"type":"ping"}')
    await h.transport.flush()
    expect(h.transport.frames.down.at(-1)).toBe('{"type":"pong"}')
  })
})

describe('数据集（query.get，#441）', () => {
  it('取表：直连和经线路逐项相等，参数传得过去', async () => {
    const h = createHarness()
    expect(h.info.datasets?.map((spec) => spec.id)).toEqual(['sim.movers', 'crypto.tickers'])
    for (const params of [{}, { count: 2 }]) {
      const got = await h.remote().query!('sim.movers', params, signal())
      const want = await h.direct.query!('sim.movers', params, signal())
      expect(want.rows.length).toBeGreaterThan(0)
      expect(got).toEqual(want)
    }
    expect((await h.remote().query!('sim.movers', { count: 2 }, signal())).rows).toHaveLength(2)
  })

  it('取不到：原因码和中文原因传到前端，不回空表', async () => {
    const h = createHarness()
    const failure = await h.remote().query!('sim.movers', { date: '2099-01-01' }, signal()).catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(WireError)
    expect(failure).toMatchObject({
      code: 'source_error',
      message: '2099-01-01 的数据还没出',
      reason: { code: 'not_ready', text: '2099-01-01 的数据还没出' },
    })
    // 今天之前的日子：模拟没有，不拿今天的排行冒充。
    await expect(h.remote().query!('sim.movers', { date: '2020-01-01' }, signal())).rejects.toMatchObject({
      code: 'source_error',
      reason: { code: 'source_unsupported' },
    })
  })

  it('能力声明里没写的数据集：服务拒绝（unsupported），不去问数据源', async () => {
    const h = createHarness()
    const raw = await call(h, 'query.get', { source: 'sim', dataset: 'cn.limitUp', params: {} })
    expect(raw.error).toMatchObject({ code: 'unsupported' })
    expect(raw.error?.message).toContain('cn.limitUp')
  })

  it('没有 query 能力：前端对象上没有 query，服务收到也拒绝', async () => {
    const h = createHarness({ without: ['query'] })
    expect(h.info.datasets).toBeUndefined()
    expect(h.remote().query).toBeUndefined()
    const raw = await call(h, 'query.get', { source: 'sim', dataset: 'sim.movers', params: {} })
    expect(raw.error).toMatchObject({ code: 'unsupported', reason: { code: 'source_unsupported' } })
  })

  it('只提供表格的数据源（没有 K 线）：前端没有 feed，K 线请求服务拒绝；表照样能取', async () => {
    const h = createHarness({ without: ['bars'] })
    expect(servesBars(h.info)).toBe(false)
    const remote = createRemoteSource(h.transport.link, h.info)
    expect(remote.feed).toBeUndefined()
    const raw = await call(h, 'bars.get', { source: 'sim', symbol: SIM1, interval: 'M1', limit: 1 })
    expect(raw.error).toMatchObject({ code: 'unsupported' })
    expect((await remote.query!('sim.movers', {}, signal())).rows.length).toBeGreaterThan(0)
  })

  it('断着的行情源仍是行情源：K 线暂时断开（disconnected）不当成只提供表格', () => {
    const h = createHarness()
    const down = {
      ...h.info,
      capabilities: {
        ...h.info.capabilities,
        bars: { ok: false, reason: { code: 'disconnected' as const, text: '断了' } },
      },
    }
    expect(servesBars(down)).toBe(true)
    expect(servesBars({ ...h.info, capabilities: {} })).toBe(false)
  })
})
