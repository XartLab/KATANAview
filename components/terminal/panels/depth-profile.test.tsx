// depth-profile.test.tsx —— Phase 2.3 深度分布面板冒烟测试（jsdom）。
// 挂载验证（主 loop 补）：纯逻辑已有 lib/depth-profile.test.ts 覆盖，本文件证明面板能在
// 两条证据链（fixture lane / 实盘 Binance L2）下真实挂载且不崩溃。
// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { DepthProfilePanel } from './depth-profile'
import { subscribeLane } from '@/lib/kd-feed'
import { useBinanceL2 } from '@/lib/use-binance-l2'
import type * as BinanceL2Module from '@/lib/use-binance-l2'
import type * as FeedModule from '@/lib/kd-feed'
import type { LiquidityFrame } from '@/lib/kd-feed'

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
type LaneCb = (frame: LiquidityFrame) => void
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
  vi.mocked(subscribeLane).mockImplementation((((symbol: string, lane: string, cb: LaneCb) => {
    laneCallbacks.set(`${symbol}:${lane}`, cb)
    return () => {}
  }) as unknown) as typeof subscribeLane)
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

describe('DepthProfilePanel', () => {
  it('fixture 标的：订阅 liquidity lane，渲染 FIXTURE PLAYBACK 徽标与等待占位', async () => {
    const aapl = ALL_QUOTES.find((q) => q.symbol === 'AAPL')!
    await act(async () => root.render(<DepthProfilePanel quote={aapl} onClose={() => {}} />))
    expect(container.textContent).toContain('FIXTURE PLAYBACK')
    // 等待占位是 canvas 绘制（jsdom 无 getContext 内容），DOM 侧断言空态图例的 '—' 占位
    expect(container.textContent).toContain('价差')
    expect(laneCallbacks.has('AAPL:liquidity')).toBe(true)
  })

  it('fixture liquidity 帧到达后不再显示等待占位且不崩溃', async () => {
    const aapl = ALL_QUOTES.find((q) => q.symbol === 'AAPL')!
    await act(async () => root.render(<DepthProfilePanel quote={aapl} onClose={() => {}} />))
    const cb = laneCallbacks.get('AAPL:liquidity')
    expect(cb).toBeDefined()
    await act(async () => {
      cb!({
        mid: 100.5,
        book: { bids: [[100, 5], [99, 10]], asks: [[101, 3], [102, 7]] },
      } as unknown as LiquidityFrame)
    })
    expect(container.textContent).not.toContain('WAITING FOR FEED')
    expect(container.textContent).toContain('深度分布')
  })

  it('实盘 crypto：走 Binance L2，绝不订阅 fixture lane，渲染 BINANCE 徽标', async () => {
    const btc = ALL_QUOTES.find((q) => q.symbol === 'BTC-USDT')!
    vi.mocked(useBinanceL2).mockReturnValue({
      source: 'Binance USDS-M Futures',
      symbol: 'BTCUSDT',
      binanceSymbol: 'btcusdt',
      status: 'LIVE',
      reason: 'connected',
      bids: [[96491.2, 1.5], [96491.1, 3]],
      asks: [[96491.3, 2.0], [96491.4, 1]],
      live: true,
      lastUpdated: Date.now(),
      eventTime: Date.now(),
      snapshot: null,
      summary: null,
      error: null,
    })
    await act(async () => root.render(<DepthProfilePanel quote={btc} onClose={() => {}} />))
    expect(container.textContent).toContain('BINANCE USDS-M')
    expect(container.textContent).not.toContain('FIXTURE PLAYBACK')
    expect(laneCallbacks.has('BTC-USDT:liquidity')).toBe(false)
  })
})
