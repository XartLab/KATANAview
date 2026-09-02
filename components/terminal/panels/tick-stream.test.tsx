// tick-stream.test.tsx —— Phase 2.2 Tick Stream 面板冒烟测试（jsdom）
// 覆盖两条证据链：
//   ① fixture 标的（AAPL）订阅 kd-feed 'liquidity' + 'tape'，渲染逐笔行；
//   ② 实盘 crypto（BTC-USDT）走 useBinanceL2，绝不订阅 fixture lane，逐笔显示占位。
// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { TickStreamPanel } from './tick-stream'
import { subscribeLane } from '@/lib/kd-feed'
import { useBinanceL2 } from '@/lib/use-binance-l2'
import type * as BinanceL2Module from '@/lib/use-binance-l2'
import type * as FeedModule from '@/lib/kd-feed'
import type { LiquidityFrame, TapeFrame } from '@/lib/kd-feed'

vi.mock('@/lib/use-binance-l2', async (importOriginal) => {
  const actual = await importOriginal<typeof BinanceL2Module>()
  return { ...actual, useBinanceL2: vi.fn() }
})

vi.mock('@/lib/kd-feed', async (importOriginal) => {
  const actual = await importOriginal<typeof FeedModule>()
  return { ...actual, subscribeLane: vi.fn() }
})

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

type LaneCb = (frame: LiquidityFrame | TapeFrame) => void
const laneCallbacks = new Map<string, LaneCb>()

beforeEach(() => {
  vi.mocked(useBinanceL2).mockReturnValue({
    source: 'Binance USDS-M Futures',
    symbol: 'BTCUSDT',
    binanceSymbol: null,
    status: 'EMPTY',
    reason: 'connecting',
    bids: [],
    asks: [],
    live: false,
    lastUpdated: null,
    eventTime: null,
    snapshot: null,
    summary: null,
    error: null,
  })
  laneCallbacks.clear()
  vi.mocked(subscribeLane).mockClear()
  vi.mocked(subscribeLane).mockImplementation(((symbol: string, lane: string, cb: LaneCb) => {
    laneCallbacks.set(`${symbol}:${lane}`, cb)
    return () => {}
  }) as typeof subscribeLane)
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    disconnect(): void {}
  })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('TickStreamPanel', () => {
  it('fixture 标的：订阅 liquidity+tape lane，显示 FIXTURE 徽标与等待逐笔占位', async () => {
    const aapl = ALL_QUOTES.find((q) => q.symbol === 'AAPL')!
    await act(async () => root.render(
      <TickStreamPanel quote={aapl} onClose={() => {}} />,
    ))
    expect(container.textContent).toContain('FIXTURE PLAYBACK')
    expect(container.textContent).toContain('等待逐笔数据…')
    expect(container.textContent).toContain('Tick Stream')
    expect(laneCallbacks.has('AAPL:liquidity')).toBe(true)
    expect(laneCallbacks.has('AAPL:tape')).toBe(true)
  })

  it('fixture tape 帧到达后渲染逐笔行（tape-row 类 + 买卖方向色类）', async () => {
    const aapl = ALL_QUOTES.find((q) => q.symbol === 'AAPL')!
    await act(async () => root.render(
      <TickStreamPanel quote={aapl} onClose={() => {}} />,
    ))
    const tapeCb = laneCallbacks.get('AAPL:tape')
    expect(tapeCb).toBeDefined()
    await act(async () => {
      tapeCb!({
        prints: [
          { id: 1, time: '09:30:00.100', price: 228.44, size: 3, side: 'buy' },
          { id: 2, time: '09:30:00.200', price: 228.4, size: 2, side: 'sell' },
        ],
      } as TapeFrame)
    })
    const rows = container.querySelectorAll('.tape-row')
    expect(rows.length).toBe(2)
    // 最新在前：id 2（sell）应在首行
    expect(rows[0].className).toContain('is-sell')
    expect(rows[1].className).toContain('is-buy')
    expect(container.textContent).toContain('228.44')
    expect(container.textContent).not.toContain('等待逐笔数据…')
    // VWAP 摘要随逐笔窗口计算
    expect(container.textContent).toContain('VWAP')
    expect(container.textContent).toContain('窗口量')
  })

  it('实盘 crypto：走 Binance L2，绝不订阅 fixture lane，逐笔显示占位', async () => {
    const btc = ALL_QUOTES.find((q) => q.symbol === 'BTC-USDT')!
    vi.mocked(useBinanceL2).mockReturnValue({
      source: 'Binance USDS-M Futures',
      symbol: 'BTCUSDT',
      binanceSymbol: 'btcusdt',
      status: 'LIVE',
      reason: 'connected',
      bids: [[96491.2, 1.5]],
      asks: [[96491.3, 2.0]],
      live: true,
      lastUpdated: Date.now(),
      eventTime: Date.now(),
      snapshot: null,
      summary: null,
      error: null,
    })
    await act(async () => root.render(
      <TickStreamPanel quote={btc} onClose={() => {}} />,
    ))
    expect(container.textContent).toContain('BINANCE USDS-M')
    expect(container.textContent).toContain('无实时逐笔')
    expect(container.textContent).not.toContain('等待逐笔数据…')
    // 铁律：实盘 crypto 不消费 fixture lane
    expect(laneCallbacks.has('BTC-USDT:liquidity')).toBe(false)
    expect(laneCallbacks.has('BTC-USDT:tape')).toBe(false)
    expect(vi.mocked(subscribeLane)).not.toHaveBeenCalled()
  })

  it('实盘 crypto 连接失败也保持诚实：ERROR 徽标 + 无逐笔占位，不落到 fixture', async () => {
    const btc = ALL_QUOTES.find((q) => q.symbol === 'BTC-USDT')!
    vi.mocked(useBinanceL2).mockReturnValue({
      source: 'Binance USDS-M Futures',
      symbol: 'BTCUSDT',
      binanceSymbol: 'btcusdt',
      status: 'ERROR',
      reason: 'socket-error',
      bids: [],
      asks: [],
      live: false,
      lastUpdated: null,
      eventTime: null,
      snapshot: null,
      summary: null,
      error: 'rate limited',
    })
    await act(async () => root.render(
      <TickStreamPanel quote={btc} onClose={() => {}} />,
    ))
    expect(container.textContent).toContain('ERROR')
    expect(container.textContent).toContain('BINANCE USDS-M')
    expect(container.textContent).toContain('无实时逐笔')
    expect(vi.mocked(subscribeLane)).not.toHaveBeenCalled()
  })
})
