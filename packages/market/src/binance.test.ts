import { describe, expect, it, vi } from 'vitest'
import { binanceInterval, createBinanceFeed, parseExchangeInfo, parseKlineEvent, parseKlines, parseTickers, resolveBinanceRef } from './binance'

// 报文格式照币安官方文档（REST /klines、/exchangeInfo、/ticker/24hr，WebSocket <symbol>@kline_<interval>）。
const KLINES = [
  [1759708800000, '62000.10', '62100.00', '61950.00', '62050.50', '12.345', 1759708859999, '765432.1', 321, '6.1', '378000.0', '0'],
  [1759708860000, '62050.50', '62080.00', '62010.00', '62020.00', '3.5', 1759708919999, '217000.0', 88, '1.2', '74400.0', '0'],
]

describe('币安报文解析', () => {
  it('K 线：字符串转数字，开盘时间作 time', () => {
    expect(parseKlines(KLINES)).toEqual([
      { time: 1759708800000, open: 62000.1, high: 62100, low: 61950, close: 62050.5, volume: 12.345, buyVolume: 6.1 },
      { time: 1759708860000, open: 62050.5, high: 62080, low: 62010, close: 62020, volume: 3.5, buyVolume: 1.2 },
    ])
  })

  it('K 线：格式不对就报错，不悄悄吞', () => {
    expect(() => parseKlines({ code: -1121, msg: 'Invalid symbol.' })).toThrow('Invalid symbol.')
    expect(() => parseKlines([[1, 'x']])).toThrow()
  })

  it('WebSocket K 线事件', () => {
    const event = { e: 'kline', E: 1759708865000, s: 'BTCUSDT', k: { t: 1759708860000, T: 1759708919999, s: 'BTCUSDT', i: '1m', o: '62050.50', c: '62030.00', h: '62080.00', l: '62010.00', v: '4.1', V: '2.5', x: false } }
    expect(parseKlineEvent(event)).toEqual({ time: 1759708860000, open: 62050.5, high: 62080, low: 62010, close: 62030, volume: 4.1, buyVolume: 2.5 })
    expect(parseKlineEvent({ result: null, id: 1 })).toBeNull()
  })

  it('交易对目录：只要在交易的；永续代码加 .P；精度来自 tickSize', () => {
    const spot = parseExchangeInfo({ symbols: [
      { symbol: 'BTCUSDT', status: 'TRADING', baseAsset: 'BTC', quoteAsset: 'USDT', filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.01000000' }] },
      { symbol: 'OLDUSDT', status: 'BREAK', baseAsset: 'OLD', quoteAsset: 'USDT', filters: [] },
    ] }, 'spot')
    expect(spot).toEqual([{ ref: 'BTCUSDT@binance', code: 'BTCUSDT', symbol: 'BTCUSDT', venue: 'binance', category: 'crypto', product: 'spot', base: 'BTC', quote: 'USDT', precision: 2 }])
    const perp = parseExchangeInfo({ symbols: [
      { symbol: 'BTCUSDT', status: 'TRADING', contractType: 'PERPETUAL', baseAsset: 'BTC', quoteAsset: 'USDT', filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.10' }] },
      { symbol: 'BTCUSDT_261225', status: 'TRADING', contractType: 'CURRENT_QUARTER', baseAsset: 'BTC', quoteAsset: 'USDT', filters: [] },
    ] }, 'perp')
    expect(perp).toEqual([{ ref: 'BTCUSDT.P@binance', code: 'BTCUSDT.P', symbol: 'BTCUSDT', venue: 'binance', category: 'crypto', product: 'perp', base: 'BTC', quote: 'USDT', precision: 1 }])
  })

  it('24 小时行情', () => {
    const tickers = parseTickers([{ symbol: 'BTCUSDT', lastPrice: '62020.00', priceChangePercent: '-1.25', quoteVolume: '1234567890.5' }])
    expect(tickers.get('BTCUSDT')).toEqual({ last: 62020, changePercent: -1.25, quoteVolume: 1234567890.5 })
  })
})

describe('品种与周期', () => {
  it('代码@数据源 → 现货 / 永续', () => {
    expect(resolveBinanceRef('BTCUSDT@binance')).toEqual({ symbol: 'BTCUSDT', product: 'spot' })
    expect(resolveBinanceRef('BTCUSDT.P@binance')).toEqual({ symbol: 'BTCUSDT', product: 'perp' })
    expect(resolveBinanceRef('BTCUSDT@okx')).toBeNull()
  })

  it('周期：币安有的直接用，没有的由小周期合成', () => {
    expect(binanceInterval('M5', 'spot')).toEqual({ interval: '5m', rule: null, factor: 1 })
    expect(binanceInterval('M45', 'perp')).toEqual({ interval: '15m', rule: { kind: 'minutes', size: 45 }, factor: 3 })
    expect(binanceInterval('Y', 'spot')).toEqual({ interval: '1M', rule: { kind: 'months', size: 12 }, factor: 12 })
    expect(binanceInterval('S1', 'spot')).toEqual({ interval: '1s', rule: null, factor: 1 })
    expect(binanceInterval('S1', 'perp')).toBeNull()
  })
})

describe('数据源', () => {
  it('拉历史：现货走 data-api，永续走 fapi，带 endTime 与 limit', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(KLINES)))
    const feed = createBinanceFeed({ fetch: fetchImpl as typeof fetch, WebSocket: class {} as unknown as typeof WebSocket })
    const signal = new AbortController().signal
    const bars = await feed.getBars({ symbol: 'BTCUSDT@binance', interval: 'M1', limit: 500, end: 1759708919999, signal })
    expect(bars).toHaveLength(2)
    expect(fetchImpl).toHaveBeenCalledWith('https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=500&endTime=1759708919999', { signal })
    await feed.getBars({ symbol: 'BTCUSDT.P@binance', interval: 'H1', limit: 2000, signal })
    expect(fetchImpl).toHaveBeenLastCalledWith('https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=1h&limit=1500', { signal })
  })

  it('HTTP 出错时带状态码报错', async () => {
    const feed = createBinanceFeed({ fetch: (async () => new Response('', { status: 451 })) as typeof fetch, WebSocket: class {} as unknown as typeof WebSocket })
    await expect(feed.getBars({ symbol: 'BTCUSDT@binance', interval: 'M1', limit: 10, signal: new AbortController().signal })).rejects.toThrow('HTTP 451')
  })

  it('订阅实时：连上报 live，收到 K 线就推，断开会重连', () => {
    const sockets: FakeSocket[] = []
    class FakeSocket {
      onopen: (() => void) | null = null
      onmessage: ((event: { data: string }) => void) | null = null
      onclose: (() => void) | null = null
      onerror: (() => void) | null = null
      closed = false
      constructor(public url: string) { sockets.push(this) }
      close() { this.closed = true }
    }
    vi.useFakeTimers()
    const feed = createBinanceFeed({ fetch: fetch, WebSocket: FakeSocket as unknown as typeof WebSocket })
    const bars: unknown[] = []
    const live: boolean[] = []
    const stop = feed.subscribeBars({ symbol: 'BTCUSDT.P@binance', interval: 'M1' }, (bar) => bars.push(bar), (state) => live.push(state))
    expect(sockets[0].url).toBe('wss://fstream.binance.com/ws/btcusdt@kline_1m')
    sockets[0].onopen?.()
    sockets[0].onmessage?.({ data: JSON.stringify({ e: 'kline', k: { t: 60000, o: '1', h: '2', l: '0.5', c: '1.5', v: '10' } }) })
    expect(bars).toEqual([{ time: 60000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }])
    sockets[0].onclose?.()
    expect(live).toEqual([true, false])
    vi.advanceTimersByTime(1000)
    expect(sockets).toHaveLength(2)
    stop()
    expect(sockets[1].closed).toBe(true)
    vi.advanceTimersByTime(60_000)
    expect(sockets).toHaveLength(2)
    vi.useRealTimers()
  })
})
