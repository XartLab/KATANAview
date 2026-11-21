// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258 第 3 步）：声明式轮询的实时。假时钟（手动拨）+ 假交易所，不连外网，不等真时间。
// 要证明的：订阅后第一次轮询就推走动中的那根；同一根变了再推（替换）；不倒退；退订后停；
// 一次取不到状态报断开带原因、下一次取到恢复；逐笔只推订阅之后的、按成交号去重；
// 图表的 subscribeBars 走同一条路，没声明轮询的周期报没有实时。
import { describe, expect, it, vi } from 'vite-plus/test'
import type { RecordOf } from '@katanaview/market/wire/standard/records'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { parseConfig, type CustomSourceConfig } from './config.ts'
import { createBarsFeed } from './bridge.ts'
import { DEMO_YAML, FIRST_BAR, MINUTE, createFakeExchange } from './exchange-fixture.ts'
import { createRecordSource } from './source.ts'
import { customAdapter } from './sources.ts'

const START = FIRST_BAR + 3 * 60 * MINUTE + 10_000
const ID = 'BTCUSDT.DEMOEX'
const ns = (ms: number) => BigInt(ms) * 1_000_000n

/** 手动拨的钟：every 登记的轮询在拨过它的间隔时触发。 */
function manualClock(start: number) {
  let now = start
  const timers = new Set<{ every: number; due: number; tick: () => void }>()
  const clock: ServiceClock = {
    now: () => now,
    every: (every, tick) => {
      const timer = { every, due: now + every, tick }
      timers.add(timer)
      return () => void timers.delete(timer)
    },
  }
  return {
    clock,
    advance(ms: number) {
      now += ms
      for (const timer of timers)
        while (timers.has(timer) && timer.due <= now) {
          timer.due += timer.every
          timer.tick()
        }
    },
    /** 不动时间，只触发一遍轮询。 */
    fire() {
      for (const timer of timers) timer.tick()
    },
    get timers() {
      return timers.size
    },
    set(at: number) {
      now = at
    },
  }
}

const TRADES_YAML = DEMO_YAML.replace(
  'datasets:',
  `  trades:
    history:
      url: https://api.demo-ex.test/v1/trades
      partition: { param: symbol, format: 'template:{base}-{quote}' }
      params:
        start: { name: since, format: epoch_ms }
      response_path: data.trades
      field_map: { ts: ts_event, px: price, qty: size, taker: side, id: x_trade_id }
      formats: { ts_event: epoch_ms, side: buy_sell }
      single_page: { max_records: 1000 }
      rpm: 6000
    poll: { interval: 5, lookback: 60 }
    probe: { instrument: BTCUSDT, start: '2026-10-06T09:10:00Z', end: '2026-10-06T09:11:00Z', min_records: 1 }
datasets:`,
)

const configOf = (text: string): CustomSourceConfig => {
  const parsed = parseConfig(text, { venues: ['DEMOEX'] })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))
  return parsed.config
}

function rig(text = DEMO_YAML) {
  const time = manualClock(START)
  const exchange = createFakeExchange({ now: time.clock.now })
  const source = createRecordSource(configOf(text), { clock: time.clock, fetch: exchange.fetch })
  return { time, exchange, source }
}

const collect = <S extends 'ohlcv-1m' | 'trades'>(source: ReturnType<typeof rig>['source'], schema: S) => {
  const got: RecordOf<S>[] = []
  const status: Array<{ live: boolean; reason?: string }> = []
  const stop = source.subscribe!(
    { schema, instrument: ID },
    (records) => got.push(...(records as RecordOf<S>[])),
    (live, reason) => status.push({ live, reason }),
  )
  return { got, status, stop }
}

describe('用户源的实时：声明式轮询', () => {
  it('声明了 poll 的 schema 才有实时能力；没声明的订阅报 unsupported', () => {
    const { source } = rig()
    expect(source.capabilities().map((c) => `${c.schema}:${c.mode}`)).toEqual(['ohlcv-1m:history', 'ohlcv-1m:live'])
    expect(() => source.subscribe!({ schema: 'trades', instrument: ID }, () => {})).toThrowError(
      expect.objectContaining({ code: 'unsupported' }),
    )
  })

  it('订阅后第一次轮询就推走动中的那一根；之后每个间隔取一次，同一根变了再推（后到的替换），新的一根接上', async () => {
    const { time, source } = rig()
    const { got, status, stop } = collect(source, 'ohlcv-1m')
    await source.settle()
    expect(got.map((bar) => bar.hd.ts_event)).toEqual([ns(START - 10_000)])
    expect(status).toEqual([{ live: true, reason: undefined }])
    const firstClose = got[0]!.close

    time.advance(5_000)
    await source.settle()
    expect(got).toHaveLength(2)
    expect(got[1]!.hd.ts_event).toBe(got[0]!.hd.ts_event)
    expect(got[1]!.close).toBeGreaterThan(firstClose)

    // 过了这一分钟：上一根收盘的最后样子（若有变）与新的一根
    time.advance(50_000)
    await source.settle()
    const times = new Set(got.map((bar) => bar.hd.ts_event))
    expect(times).toEqual(new Set([ns(START - 10_000), ns(START + 50_000)]))
    expect(got.at(-1)!.hd.ts_event).toBe(ns(START + 50_000))
    stop()
  })

  it('没变的不重复推：钟没动、上游这一根没变，再轮询一次就不推', async () => {
    const { time, source } = rig()
    const { got } = collect(source, 'ohlcv-1m')
    await source.settle()
    expect(got).toHaveLength(1)
    time.fire()
    await source.settle()
    time.fire()
    await source.settle()
    expect(got).toHaveLength(1)
  })

  it('退订之后不再取、不再推，定时器也撤了', async () => {
    const { time, exchange, source } = rig()
    const { got, stop } = collect(source, 'ohlcv-1m')
    await source.settle()
    expect(time.timers).toBe(1)
    stop()
    expect(time.timers).toBe(0)
    const requests = exchange.requests.length
    const received = got.length
    time.advance(30_000)
    await source.settle()
    expect(exchange.requests).toHaveLength(requests)
    expect(got).toHaveLength(received)
  })

  it('取不到：状态报断开并带原因，不推东西；下一次取到了恢复', async () => {
    const { time, exchange, source } = rig()
    const { got, status } = collect(source, 'ohlcv-1m')
    await source.settle()
    exchange.failWith(503)
    time.advance(5_000)
    await source.settle()
    expect(status.at(-1)).toMatchObject({ live: false })
    expect(status.at(-1)!.reason).toBeTruthy()
    const received = got.length
    time.advance(5_000)
    await source.settle()
    expect(status.filter((s) => !s.live)).toHaveLength(1)
    expect(got).toHaveLength(received)
    exchange.failWith(null)
    time.advance(5_000)
    await source.settle()
    expect(status.at(-1)).toEqual({ live: true, reason: undefined })
    expect(got.length).toBeGreaterThan(received)
  })

  it('一次轮询还没回来，下一次到点就跳过，不叠着发请求', async () => {
    const time = manualClock(START)
    const exchange = createFakeExchange({ now: time.clock.now })
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    let calls = 0
    const source = createRecordSource(configOf(DEMO_YAML), {
      clock: time.clock,
      fetch: (async (...args: Parameters<typeof fetch>) => {
        calls += 1
        await gate
        return exchange.fetch(...args)
      }) as typeof fetch,
    })
    collect(source, 'ohlcv-1m')
    await vi.waitFor(() => expect(calls).toBe(1))
    time.advance(5_000)
    time.advance(5_000)
    time.fire()
    release()
    await source.settle()
    // 请求口一次只放一个请求，叠着的轮询会排在后面；跳过了的话总共只有一次轮询的页数（翻页：3 根一页）
    const single = rig()
    collect(single.source, 'ohlcv-1m')
    await single.source.settle()
    expect(calls).toBe(single.exchange.requests.length)
  })

  it('退订时一次轮询正在路上：它回来之后不推记录也不报状态', async () => {
    const { source } = rig()
    const { got, status, stop } = collect(source, 'ohlcv-1m')
    stop()
    await source.settle()
    expect(got).toEqual([])
    expect(status).toEqual([])
  })

  it('K 线不倒退：上游把比已推过的最新一根更老的一根改了，不推', async () => {
    const { time, exchange, source } = rig()
    const { got } = collect(source, 'ohlcv-1m')
    await source.settle()
    time.advance(60_000)
    await source.settle()
    const received = got.length
    // 上一根（已经收盘）被上游改了收盘价：不推
    exchange.mutateRows((row) =>
      (row[0] as number) === START - 10_000 ? [row[0], row[1], row[2], row[3], '100.5', ...row.slice(5)] : row,
    )
    time.advance(5_000)
    await source.settle()
    expect(got.slice(received).every((bar) => bar.hd.ts_event >= ns(START + 50_000))).toBe(true)
  })

  it('逐笔：只推订阅之后的，按成交号去重，不把历史当实时', async () => {
    const { time, source } = rig(TRADES_YAML)
    const { got } = collect(source, 'trades')
    await source.settle()
    // 假交易所每 10 秒一笔；订阅那一刻之前的不推
    expect(got.every((trade) => trade.hd.ts_event >= ns(START))).toBe(true)
    const firstBatch = got.length
    time.advance(5_000)
    await source.settle()
    time.advance(5_000)
    await source.settle()
    const ids = got.map((trade) => trade.x_trade_id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(got.length).toBeGreaterThan(firstBatch)
    expect(got.map((trade) => trade.hd.ts_event)).toEqual(
      got.map((trade) => trade.hd.ts_event).sort((a, b) => (a < b ? -1 : 1)),
    )
  })
})

describe('轮询的配置', () => {
  it('lookback 比 interval 短：配置不过（两次轮询之间会有一段谁也取不到）', () => {
    const parsed = parseConfig(
      DEMO_YAML.replace('poll: { interval: 5, lookback: 180 }', 'poll: { interval: 60, lookback: 30 }'),
      {
        venues: ['DEMOEX'],
      },
    )
    expect(parsed.ok ? [] : parsed.problems.map((problem) => `${problem.path.join('.')}:${problem.detail}`)).toContain(
      'records.ohlcv-1m.poll.lookback:lookback < interval',
    )
  })
})

describe('逐笔没有成交号：按整条记录去重，但同一时刻两笔一模一样的成交都推', () => {
  it('上游同一时刻给两笔一样的成交：两笔都推；再轮询几次不多推', async () => {
    const time = manualClock(START)
    const exchange = createFakeExchange({ now: time.clock.now })
    const doubled = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const body = (await (await exchange.fetch(input, init)).json()) as { data: { trades: unknown[] } }
      body.data.trades = body.data.trades.flatMap((trade) => [trade, trade])
      return new Response(JSON.stringify(body))
    }) as typeof fetch
    const text = TRADES_YAML.replace(', id: x_trade_id', '')
    const source = createRecordSource(configOf(text), { clock: time.clock, fetch: doubled })
    const { got } = collect(source, 'trades')
    await source.settle()
    time.advance(30_000)
    await source.settle()
    time.advance(5_000)
    await source.settle()
    const at = got.map((trade) => trade.hd.ts_event)
    expect(at.length).toBeGreaterThan(0)
    // 每个时刻正好两笔：不漏第二笔，也不在后面几次轮询里重复推
    const counts = new Map<bigint, number>()
    for (const t of at) counts.set(t, (counts.get(t) ?? 0) + 1)
    expect([...counts.values()].every((n) => n === 2)).toBe(true)
  })
})

describe('图表的 subscribeBars 走同一条路', () => {
  it('声明了轮询的周期：推 Bar，同一根的更新是同一个 time；退订', async () => {
    const { time, source } = rig()
    const feed = createBarsFeed({ source, now: time.clock.now })
    const bars: Array<{ time: number; close: number }> = []
    const stop = feed.subscribeBars({ symbol: ID, interval: 'M1' }, (bar) => bars.push(bar))
    await source.settle()
    time.advance(5_000)
    await source.settle()
    expect(bars).toHaveLength(2)
    expect(bars[0]!.time).toBe(START - 10_000)
    expect(bars[1]!.time).toBe(bars[0]!.time)
    stop()
    expect(time.timers).toBe(0)
  })

  it('没声明轮询的周期：不推，状态报没有实时', () => {
    const text = DEMO_YAML.replace('    poll: { interval: 5, lookback: 180 }\n', '')
    const { time, source } = rig(text)
    const feed = createBarsFeed({ source, now: time.clock.now })
    const statuses: Array<{ live: boolean; message: unknown }> = []
    const stop = feed.subscribeBars(
      { symbol: ID, interval: 'M1' },
      () => {},
      (live, message) => statuses.push({ live, message }),
    )
    expect(statuses).toEqual([{ live: false, message: expect.objectContaining({ id: 'service.custom.noLive' }) }])
    expect(time.timers).toBe(0)
    stop()
  })
})

describe('界面上的说明', () => {
  it('实时是轮询：数据源说明里写「靠轮询、每 N 秒」，不冒充推送；没有 poll 的源没有这句', () => {
    const polling = customAdapter(configOf(DEMO_YAML), {}).info()
    expect(polling.note).toMatchObject({ id: 'service.custom.polling', values: { seconds: 5 } })
    const plain = customAdapter(
      configOf(DEMO_YAML.replace('    poll: { interval: 5, lookback: 180 }\n', '')),
      {},
    ).info()
    expect(plain.note).toBe('')
  })
})
