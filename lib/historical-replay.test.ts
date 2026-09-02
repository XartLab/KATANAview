// historical-replay 会话（Phase 3.2）：加载/播放/步进/seek/窗口视图/足迹派生。全部走 mock fetch，
// 播放用 fake timers 确定性推进。不依赖真实网络与挂钟。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FetchLike } from './market-data-real-sources'
import {
  aggTradeToPrint,
  exitHistoricalReplay,
  getHistoricalReplayState,
  klinesToFootprintBars,
  playHistoricalReplay,
  replayWindowCandles,
  replayWindowFootprintBars,
  replayWindowRange,
  resetHistoricalReplayForTest,
  seekHistoricalReplayPct,
  startHistoricalReplay,
  stepHistoricalReplay,
  subscribeHistoricalReplay,
} from './historical-replay'
import type { AggTrade } from './historical-klines'
import type { Candle } from './market-data'

const BASE = 1_700_000_040 // 60 的倍数，便于分钟桶对齐

function makeCandles(count: number): Candle[] {
  const out: Candle[] = []
  for (let i = 0; i < count; i++) {
    const close = 100 + i
    out.push({ time: BASE + i * 60, open: close - 1, high: close + 1, low: close - 2, close, volume: 100 + i })
  }
  return out
}

function makeAggTrade(id: number, second: number, side: 'buy' | 'sell'): AggTrade {
  return { id, time: second, price: 100, qty: 1, side, firstTradeId: id, lastTradeId: id }
}

function mockReplayFetch(candles: Candle[], aggTrades: AggTrade[], opts: { klinesStatus?: string } = {}): FetchLike {
  return async (input) => {
    const url = String(input)
    if (url.includes('/api/klines')) {
      if (opts.klinesStatus === 'UNAVAILABLE') {
        return { ok: false, status: 502, json: async () => ({ candles: [], status: 'UNAVAILABLE', error: 'upstream down' }) } as unknown as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ candles, status: 'LIVE' }),
      } as unknown as Response
    }
    if (url.includes('/api/agg-trades')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ trades: aggTrades, truncated: false }),
      } as unknown as Response
    }
    throw new Error(`unexpected fetch ${url}`)
  }
}

async function load(candles: Candle[], aggTrades: AggTrade[], windowBars: number): Promise<void> {
  await startHistoricalReplay({
    symbol: 'BTC-USDT',
    interval: '1m',
    windowBars,
    endTimeMs: BASE * 1000 + (candles.length - 1) * 60_000,
    fetchImpl: mockReplayFetch(candles, aggTrades),
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-09-01T02:00:00.000Z'))
  resetHistoricalReplayForTest()
})

afterEach(() => {
  vi.useRealTimers()
  resetHistoricalReplayForTest()
})

describe('startHistoricalReplay', () => {
  it('loads klines + aggTrades, sorts ascending, parks cursor at the first window', async () => {
    const candles = makeCandles(10)
    await load(candles, [makeAggTrade(1, BASE + 10, 'buy')], 3)
    const s = getHistoricalReplayState()
    expect(s.status).toBe('ready')
    expect(s.symbol).toBe('BTC-USDT')
    expect(s.exchangeSymbol).toBe('BTCUSDT')
    expect(s.interval).toBe('1m')
    expect(s.candles.map((c) => c.time)).toEqual(candles.map((c) => c.time))
    expect(s.cursor).toBe(2) // min(3,10)-1
    expect(s.aggTrades).toHaveLength(1)
    expect(s.aggTradesTruncated).toBe(false)
  })

  it('notifies subscribers on state transitions', async () => {
    const seen: string[] = []
    const unsub = subscribeHistoricalReplay((s) => seen.push(s.status))
    await load(makeCandles(5), [], 2)
    expect(seen).toEqual(['loading', 'ready'])
    unsub()
  })

  it('enters error state when klines are UNAVAILABLE (no fabricated candles)', async () => {
    await startHistoricalReplay({
      symbol: 'BTC-USDT',
      interval: '1m',
      windowBars: 5,
      endTimeMs: 1_700_000_000_000,
      fetchImpl: mockReplayFetch([], [], { klinesStatus: 'UNAVAILABLE' }),
    })
    const s = getHistoricalReplayState()
    expect(s.status).toBe('error')
    expect(s.candles).toEqual([])
    expect(s.error).toMatch(/unavailable/i)
  })

  it('rejects unsupported symbols before fetching', async () => {
    let hit = false
    await startHistoricalReplay({
      symbol: 'AAPL',
      interval: '1m',
      windowBars: 5,
      fetchImpl: async () => {
        hit = true
        return { ok: true, status: 200, json: async () => ({}) } as unknown as Response
      },
    })
    expect(hit).toBe(false)
    expect(getHistoricalReplayState().status).toBe('error')
    expect(getHistoricalReplayState().error).toMatch(/unsupported/)
  })
})

describe('window view + cursor movement', () => {
  it('exposes replayWindowRange / replayWindowCandles as copies', async () => {
    await load(makeCandles(10), [], 3)
    const s = getHistoricalReplayState()
    expect(replayWindowRange(s)).toEqual({ start: 0, end: 2 })
    expect(replayWindowCandles(s).map((c) => c.time)).toEqual([BASE, BASE + 60, BASE + 120])
    // copy 语义：改动返回数组不影响内部
    const w = replayWindowCandles(s)
    w[0].close = 999
    expect(getHistoricalReplayState().candles[0].close).not.toBe(999)
  })

  it('step advances the cursor and scrolls the window', async () => {
    await load(makeCandles(10), [], 3)
    stepHistoricalReplay(5)
    const s = getHistoricalReplayState()
    expect(s.cursor).toBe(7)
    expect(replayWindowRange(s)).toEqual({ start: 5, end: 7 })
  })

  it('step clamps at the last bar', async () => {
    await load(makeCandles(10), [], 3)
    stepHistoricalReplay(99)
    const s = getHistoricalReplayState()
    expect(s.cursor).toBe(9)
    expect(replayWindowRange(s)).toEqual({ start: 7, end: 9 })
  })

  it('seekPct maps 0..100 onto the candle range', async () => {
    await load(makeCandles(10), [], 3)
    seekHistoricalReplayPct(0)
    expect(getHistoricalReplayState().cursor).toBe(0)
    seekHistoricalReplayPct(100)
    expect(getHistoricalReplayState().cursor).toBe(9)
    seekHistoricalReplayPct(50)
    expect(getHistoricalReplayState().cursor).toBe(5) // round(4.5)=5
  })
})

describe('play / pause', () => {
  it('play advances the cursor every speedMs and auto-pauses at the end', async () => {
    await load(makeCandles(10), [], 2) // cursor=1, end=9
    playHistoricalReplay()
    expect(getHistoricalReplayState().status).toBe('playing')
    vi.advanceTimersByTime(3000) // 3 步 → cursor=4
    expect(getHistoricalReplayState().cursor).toBe(4)
    vi.advanceTimersByTime(5000) // 再 5 步 → cursor=9=end → auto ready
    const s = getHistoricalReplayState()
    expect(s.status).toBe('ready')
    expect(s.cursor).toBe(9)
    // 已到末尾，再播放不再推进
    playHistoricalReplay()
    vi.advanceTimersByTime(5000)
    expect(getHistoricalReplayState().cursor).toBe(9)
  })

  it('play is a no-op when the cursor is already at the last bar', async () => {
    await load(makeCandles(10), [], 10) // cursor = min(10,10)-1 = 9
    playHistoricalReplay()
    expect(getHistoricalReplayState().status).toBe('ready')
    vi.advanceTimersByTime(5000)
    expect(getHistoricalReplayState().cursor).toBe(9)
  })

  it('pause stops advancing', async () => {
    await load(makeCandles(10), [], 2)
    playHistoricalReplay()
    vi.advanceTimersByTime(2000)
    const { pauseHistoricalReplay } = await import('./historical-replay')
    pauseHistoricalReplay()
    const cursor = getHistoricalReplayState().cursor
    vi.advanceTimersByTime(5000)
    expect(getHistoricalReplayState().cursor).toBe(cursor)
    expect(getHistoricalReplayState().status).toBe('ready')
  })

  it('setHistoricalReplaySpeed retimes an active playback without moving the cursor', async () => {
    await load(makeCandles(10), [], 2) // cursor=1
    playHistoricalReplay() // speedMs 默认 1000
    const { setHistoricalReplaySpeed } = await import('./historical-replay')
    setHistoricalReplaySpeed(250)
    expect(getHistoricalReplayState().speedMs).toBe(250)
    expect(getHistoricalReplayState().status).toBe('playing')
    vi.advanceTimersByTime(500) // 新间隔 250ms → 2 步 → cursor=3
    expect(getHistoricalReplayState().cursor).toBe(3)
  })

  it('setHistoricalReplaySpeed clamps and is a no-op outside an active session', async () => {
    const { setHistoricalReplaySpeed } = await import('./historical-replay')
    setHistoricalReplaySpeed(10) // idle → no-op
    expect(getHistoricalReplayState().speedMs).toBe(1000)
    await load(makeCandles(5), [], 2)
    setHistoricalReplaySpeed(1) // clamp 到 50
    expect(getHistoricalReplayState().speedMs).toBe(50)
  })
})

describe('footprint derivation', () => {
  it('klinesToFootprintBars maps OHLC to empty-level bars honestly', () => {
    const bars = klinesToFootprintBars(makeCandles(2))
    expect(bars).toHaveLength(2)
    expect(bars[0].levels).toEqual([])
    expect(bars[0].delta).toBe(0)
    expect(bars[0].totalVolume).toBe(100)
    expect(bars[0].close).toBe(100)
  })

  it('aggTradeToPrint maps to the TradePrint contract', () => {
    const p = aggTradeToPrint(makeAggTrade(7, BASE, 'buy'))
    expect(p).toMatchObject({ id: 7, price: 100, size: 1, side: 'buy', direction: 1 })
    expect(p.eventTime).toBe(BASE * 1000)
  })

  it('replayWindowFootprintBars aggregates aggTrades inside the visible window', async () => {
    const aggTrades = [
      makeAggTrade(1, BASE + 10, 'buy'),
      makeAggTrade(2, BASE + 70, 'buy'),
      makeAggTrade(3, BASE + 130, 'buy'), // 超出窗口 [BASE, BASE+120]
    ]
    await load(makeCandles(10), aggTrades, 3) // cursor=2 → window [BASE, BASE+120]
    const bars = replayWindowFootprintBars(getHistoricalReplayState(), 0.1)
    expect(bars.length).toBe(2)
    expect(bars[0].askVolume).toBe(1) // buy 打在卖一
    expect(bars[1].askVolume).toBe(1)
    expect(bars[0].levels.length).toBe(1)
  })

  it('replayWindowFootprintBars falls back to empty-level klines when no aggTrades', async () => {
    await load(makeCandles(10), [], 3)
    const bars = replayWindowFootprintBars(getHistoricalReplayState(), 0.1)
    expect(bars).toHaveLength(3)
    expect(bars.every((b) => b.levels.length === 0)).toBe(true)
  })
})

describe('exit / reset', () => {
  it('exitHistoricalReplay returns to idle and clears playback', async () => {
    await load(makeCandles(10), [], 2)
    playHistoricalReplay()
    exitHistoricalReplay()
    const s = getHistoricalReplayState()
    expect(s.status).toBe('idle')
    expect(s.candles).toEqual([])
    expect(s.cursor).toBe(-1)
    vi.advanceTimersByTime(5000) // 定时器已清除，不抛错
    expect(getHistoricalReplayState().status).toBe('idle')
  })
})
