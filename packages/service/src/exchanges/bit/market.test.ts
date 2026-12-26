// SPDX-License-Identifier: AGPL-3.0-only
// 只给 SDK 的行情回调和返回值，不创建 Config、连接或账户。
import { describe, expect, it, vi } from 'vite-plus/test'
import type { QuoteContext } from 'longbridge'
import { sourceInfoSchema } from '@katanaview/market/wire/protocol'
import type { Quote24h } from '@katanaview/market/instruments'
import { systemClock } from '../../sources.ts'
import { bitAdapter } from './market.ts'
import { loadBitSdk } from './quotes.ts'

await loadBitSdk() // 测试里的会话是假的, 不经 securities.ts, 这里自己装载

const first = Date.UTC(2026, 6, 7, 13, 30)
const decimal = (value: number) => ({ toNumber: () => value })
const quoteRow = (symbol: string, last = 110, time = first, prev = 100) => ({
  symbol,
  timestamp: new Date(time),
  lastDone: decimal(last),
  prevClose: decimal(prev),
  turnover: decimal(54321),
  tradeSession: 0,
})
const candle = (time: number, price = 101) => ({
  timestamp: new Date(time),
  open: decimal(100),
  high: decimal(120),
  low: decimal(90),
  close: decimal(price),
  volume: 345,
  tradeSession: 0,
})
function mockSdk() {
  const sdk = {
    staticInfo: vi.fn(async (symbols: string[]) =>
      symbols.map((symbol) => ({ symbol, nameCn: '苹果', currency: 'USD' })),
    ),
    quote: vi.fn(async (symbols: string[]) => symbols.map((symbol) => quoteRow(symbol))),
    subscribe: vi.fn(async () => {}),
    unsubscribe: vi.fn(async () => {}),
    candlesticks: vi.fn(async () => [candle(first)]),
    historyCandlesticksByOffset: vi.fn(async (..._params: unknown[]) => [candle(first)]),
    setOnQuote:
      vi.fn<
        (fn: (error: Error | null, event: { symbol: string; data: ReturnType<typeof quoteRow> }) => void) => void
      >(),
    setOnCandlestick:
      vi.fn<
        (
          fn: (
            error: Error | null,
            event: { symbol: string; data: { period: number; candlestick: ReturnType<typeof candle> } },
          ) => void,
        ) => void
      >(),
    subscribeCandlesticks: vi.fn(async () => [candle(first)]),
    unsubscribeCandlesticks: vi.fn(async () => {}),
  }
  return {
    sdk,
    quote: sdk as unknown as QuoteContext,
    push: (data: ReturnType<typeof quoteRow>) => sdk.setOnQuote.mock.lastCall![0](null, { symbol: data.symbol, data }),
    bar: (symbol: string, period: number, time: number) =>
      sdk.setOnCandlestick.mock.lastCall![0](null, { symbol, data: { period, candlestick: candle(time) } }),
  }
}
function fixture(symbols = ['AAPL.US']) {
  let active = mockSdk()
  let change: () => void = () => {}
  const unwatch = vi.fn()
  const get = vi.fn(async () => ({ quote: active.quote, symbols }))
  const adapter = bitAdapter({
    get,
    configured: () => true,
    watch: (listener) => {
      change = listener
      return unwatch
    },
  })
  return {
    ...active,
    adapter,
    get,
    source: adapter.open(systemClock),
    unwatch,
    replace: () => {
      active = mockSdk()
      change()
      return active
    },
  }
}
const request = { symbol: 'AAPL.BIT', interval: 'M1', limit: 10, signal: new AbortController().signal }
const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

describe('BIT 美股行情适配器', () => {
  it('未配置不碰 SDK，空自选不填示例品种', async () => {
    const get = vi.fn()
    const bare = bitAdapter({ configured: () => false, get })
    expect(sourceInfoSchema.parse(bare.info())).toMatchObject({
      state: 'needs_setup',
      capabilities: { quotes: { ok: false } },
    })
    await expect(bare.open(systemClock).directory!()).rejects.toMatchObject({ reason: { code: 'not_configured' } })
    expect(get).not.toHaveBeenCalled()
    const { source, sdk } = fixture([])
    expect(await source.directory!()).toEqual({ instruments: [], quotes: new Map() })
    expect(sdk.staticInfo).not.toHaveBeenCalled()
    expect(sdk.quote).not.toHaveBeenCalled()
  })
  it('目录去重，保留类别股代码，按成交额和官方昨收生成快照', async () => {
    const { adapter, source, sdk } = fixture(['aapl.US', 'BRK.B.US', 'AAPL.US'])
    const info = sourceInfoSchema.parse(adapter.info())
    expect(info).toMatchObject({
      id: 'bit',
      venues: ['BIT'],
      capabilities: {
        directory: { ok: true },
        quotes: { ok: true },
        bars: { ok: true },
        depth: { ok: false },
        trading: { ok: false },
      },
    })
    const directory = await source.directory!()
    expect(sdk.staticInfo).toHaveBeenCalledExactlyOnceWith(['AAPL.US', 'BRK.B.US'])
    expect(directory.instruments.map((item) => item.ref)).toEqual(['AAPL.BIT', 'BRK.B.BIT'])
    expect(directory.instruments[0]).toMatchObject({ code: 'AAPL', venue: 'BIT', quote: 'USD', name: '苹果' })
    expect(directory.quotes.get('AAPL.BIT')).toEqual({
      last: 110,
      prevClose: 100,
      quoteVolume: 54321,
      changePercent: 10,
    })
  })
  it('权限不足报源错误且不回显 SDK 凭证，没有官方昨收不编涨幅', async () => {
    const { source, sdk } = fixture()
    sdk.quote.mockRejectedValueOnce(new Error('301604 no access secret=SHOULD_NOT_LEAK'))
    const denied = await source.directory!().catch((err: Error) => err)
    expect(denied).toMatchObject({
      code: 'source_error',
      reason: { code: 'tier_insufficient' },
      upstream: { code: '301604' },
    })
    expect(denied).toBeInstanceOf(Error)
    expect((denied as Error).message).not.toContain('SHOULD_NOT_LEAK')
    expect(JSON.stringify(denied)).not.toContain('SHOULD_NOT_LEAK')
    sdk.quote.mockResolvedValueOnce([quoteRow('AAPL.US', 111, first, 0)])
    expect((await source.directory!()).quotes.size).toBe(0)
  })
  it('只向 SDK 查询允许的美股与支持的周期，取消请求后不再查询', async () => {
    const { source, sdk, get } = fixture()
    const feed = source.feed!
    await expect(feed.getBars({ ...request, signal: AbortSignal.abort() })).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(get).not.toHaveBeenCalled()
    for (const symbol of ['AAPL.XNAS', 'TSLA.BIT', 'AAPL.US'])
      await expect(feed.getBars({ ...request, symbol })).rejects.toMatchObject({ code: 'not_found' })
    await expect(feed.getBars({ ...request, interval: 'S1' })).rejects.toMatchObject({ code: 'unsupported' })
    await expect(feed.getBars({ ...request, adjust: 'backward' })).rejects.toMatchObject({ code: 'unsupported' })
    expect(sdk.candlesticks).not.toHaveBeenCalled()
  })
  it('取最新 K 线与特定美东时刻的历史，保持 OHLC 和股数、排序去重、截取闭区间', async () => {
    const { source, sdk } = fixture()
    expect(await source.feed!.getBars(request)).toEqual([
      { time: first, open: 100, high: 120, low: 90, close: 101, volume: 345 },
    ])
    expect(sdk.candlesticks).toHaveBeenCalledExactlyOnceWith('AAPL.US', 1, 10, 0, 0)
    sdk.historyCandlesticksByOffset.mockResolvedValueOnce([
      candle(first + 60000),
      candle(first),
      candle(first),
      candle(first - 60000),
      candle(first + 120000),
    ])
    const rows = await source.feed!.getBars({ ...request, start: first, end: first + 60000 })
    expect(rows.map((row) => row.time)).toEqual([first, first + 60000])
    const args = sdk.historyCandlesticksByOffset.mock.calls[0]
    expect(args.slice(0, 4)).toEqual(['AAPL.US', 1, 0, false])
    expect(String(args[4])).toBe('2026-07-07 09:31:00')
    expect(args.slice(5)).toEqual([10, 0])
  })
  it('超过单次上限按前一根继续向前翻页', async () => {
    const { source, sdk } = fixture()
    sdk.candlesticks.mockResolvedValueOnce(Array.from({ length: 1000 }, (_, i) => candle(first + (i + 1) * 60000)))
    const rows = await source.feed!.getBars({ ...request, limit: 1001 })
    expect(rows).toHaveLength(1001)
    expect(rows[0].time).toBe(first)
    expect(sdk.historyCandlesticksByOffset.mock.calls[0][5]).toBe(1)
  })
  it('两个订阅共用原生回调，过滤其他品种、盘前和乱序，最后一位离开才退订', async () => {
    const { source, sdk, push } = fixture()
    const firstListener = vi.fn<(quotes: ReadonlyMap<string, Quote24h>) => void>()
    const second = vi.fn()
    const stop1 = source.subscribeQuotes!(['AAPL.BIT'], firstListener)
    const stop2 = source.subscribeQuotes!(['AAPL.BIT'], second)
    await flush()
    expect(sdk.subscribe).toHaveBeenCalledExactlyOnceWith(['AAPL.US'], [0])
    expect(firstListener.mock.calls[0][0].get('AAPL.BIT')?.last).toBe(110)
    push(quoteRow('AAPL.US', 113, first + 1))
    push(quoteRow('AAPL.US', 100, first))
    push({ ...quoteRow('AAPL.US', 103, first + 2), tradeSession: 1 })
    push(quoteRow('TSLA.US', 999))
    expect(firstListener).toHaveBeenCalledTimes(2)
    expect(firstListener.mock.lastCall![0].get('AAPL.BIT')?.changePercent).toBe(13)
    stop1()
    await flush()
    expect(sdk.unsubscribe).not.toHaveBeenCalled()
    stop2()
    await flush()
    expect(sdk.unsubscribe).toHaveBeenCalledExactlyOnceWith(['AAPL.US'], [0])
  })
  it('跨日只用新交易日官方昨收，旧快照不能补成今日行情', async () => {
    const { source, sdk, push } = fixture()
    const listener = vi.fn<(quotes: ReadonlyMap<string, Quote24h>) => void>()
    const status = vi.fn()
    const stop = source.subscribeQuotes!(['AAPL.BIT'], listener, status)
    await flush()
    const tomorrow = Date.UTC(2026, 6, 8, 13, 30)
    push(quoteRow('AAPL.US', 120, tomorrow))
    await flush()
    expect(status.mock.lastCall?.[0]).toBe(false)
    expect(listener).toHaveBeenCalledOnce()
    sdk.quote.mockResolvedValueOnce([quoteRow('AAPL.US', 120, tomorrow, 112)])
    push(quoteRow('AAPL.US', 125, tomorrow + 1))
    await flush()
    expect(listener.mock.lastCall![0].get('AAPL.BIT')).toMatchObject({ prevClose: 112, last: 125 })
    expect(status.mock.lastCall?.[0]).toBe(true)
    stop()
  })
  it('切换会话时中止旧目录，迟到的静态数据不再触发快照', async () => {
    const { source, sdk, replace } = fixture()
    let finish!: () => void
    sdk.staticInfo.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve([])
      }),
    )
    const result = source.directory!()
    await flush()
    const next = replace()
    finish()
    await expect(result).rejects.toMatchObject({ code: 'unavailable', reason: { code: 'disconnected' } })
    expect(sdk.quote).not.toHaveBeenCalled()
    await source.directory!()
    expect(next.sdk.quote).toHaveBeenCalledOnce()
  })
  it('切换上下文释放旧会话，K 线只收当前周期，退出退订', async () => {
    const { adapter, source, sdk, bar, replace, unwatch } = fixture()
    const receive = vi.fn()
    const status = vi.fn()
    source.feed!.subscribeBars(request, receive, status)
    await flush()
    expect(sdk.subscribeCandlesticks).toHaveBeenCalledExactlyOnceWith('AAPL.US', 1, 0)
    bar('AAPL.US', 2, first + 60000)
    bar('AAPL.US', 1, first + 60000)
    bar('AAPL.US', 1, first - 60000)
    expect(receive).toHaveBeenCalledTimes(2)
    const next = replace()
    await flush()
    expect(sdk.unsubscribeCandlesticks).toHaveBeenCalledExactlyOnceWith('AAPL.US', 1)
    receive.mockClear()
    bar('AAPL.US', 1, first + 120000)
    expect(receive).not.toHaveBeenCalled()
    next.bar('AAPL.US', 1, first + 120000)
    expect(receive).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ time: first + 120000 }), false)
    adapter.dispose()
    await flush()
    expect(next.sdk.unsubscribeCandlesticks).toHaveBeenCalledExactlyOnceWith('AAPL.US', 1)
    expect(unwatch).toHaveBeenCalledOnce()
  })
  it('后来的窗口先拿到现成的一根，标明不是刚推来的', async () => {
    const { source, bar } = fixture()
    const [one, two] = [vi.fn(), vi.fn()]
    source.feed!.subscribeBars(request, one)
    await flush()
    bar('AAPL.US', 1, first + 60000)
    expect(one).toHaveBeenLastCalledWith(expect.objectContaining({ time: first + 60000 }), false)
    source.feed!.subscribeBars(request, two)
    await flush()
    expect(two).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ time: first + 60000 }), true)
  })
  it('订阅失败明确报告并且不发假数据，异步打开前取消不订阅', async () => {
    const { source, sdk } = fixture()
    const onStatus = vi.fn()
    const receive = vi.fn()
    sdk.subscribe.mockRejectedValueOnce(new Error('301604'))
    source.subscribeQuotes!(['AAPL.BIT'], receive, onStatus)
    source.feed!.subscribeBars(request, receive, onStatus)()
    await flush()
    expect(onStatus).toHaveBeenCalledExactlyOnceWith(false, expect.objectContaining({ id: 'service.bit.denied' }))
    expect(receive).not.toHaveBeenCalled()
    expect(sdk.subscribeCandlesticks).not.toHaveBeenCalled()
  })
})
