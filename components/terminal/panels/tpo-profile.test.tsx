// tpo-profile.test.tsx —— Phase 4.2 TPO profile 面板冒烟测试（jsdom）。
// 挂载验证（主 loop 补）：纯逻辑已有 lib/tpo-profile.test.ts 覆盖；本文件证明面板在
// fixture（kd-feed footprint lane）与实盘（useOrderflowTrades）两条路径下都能真实挂载不崩溃。
// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { genFootprintBars, inferTick, type TradePrint } from '@/lib/orderflow-data'
import { TpoProfilePanel } from './tpo-profile'
import { subscribeLane } from '@/lib/kd-feed'
import { useOrderflowTrades } from '@/lib/orderflow-live'
import type * as LiveModule from '@/lib/orderflow-live'
import type * as FeedModule from '@/lib/kd-feed'
import type { FootprintFrame } from '@/lib/kd-feed'

vi.mock('@/lib/orderflow-live', async (importOriginal) => {
  const actual = await importOriginal<typeof LiveModule>()
  return { ...actual, useOrderflowTrades: vi.fn() }
})

vi.mock('@/lib/kd-feed', async (importOriginal) => {
  const actual = await importOriginal<typeof FeedModule>()
  return { ...actual, subscribeLane: vi.fn() }
})

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
type LaneCb = (frame: FootprintFrame) => void
const laneCallbacks = new Map<string, LaneCb>()

beforeEach(() => {
  // 无实盘源的标的：hook 真实返回 source:null + status:'UNSUPPORTED'（见 orderflow-live.ts
  // 的 unsupportedState），mock 镜像真实形状——面板靠 source!==null 区分 fixture/real。
  vi.mocked(useOrderflowTrades).mockReturnValue({
    source: null,
    symbol: 'BTC-USDT',
    trades: [],
    status: 'UNSUPPORTED',
    lastUpdated: null,
    lastEventTime: null,
  } as ReturnType<typeof useOrderflowTrades>)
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

describe('TpoProfilePanel', () => {
  it('fixture 标的：订阅 footprint lane，渲染 FIXTURE FOOTPRINT · 1M 徽标且不崩溃', async () => {
    const aapl = ALL_QUOTES.find((q) => q.symbol === 'AAPL')!
    await act(async () => root.render(<TpoProfilePanel quote={aapl} onClose={() => {}} />))
    expect(container.textContent).toContain('FIXTURE FOOTPRINT · 1M')
    expect(laneCallbacks.has('AAPL:footprint')).toBe(true)
  })

  it('fixture footprint 帧到达后按窗口重渲染且不崩溃', async () => {
    const aapl = ALL_QUOTES.find((q) => q.symbol === 'AAPL')!
    await act(async () => root.render(<TpoProfilePanel quote={aapl} onClose={() => {}} />))
    const cb = laneCallbacks.get('AAPL:footprint')
    expect(cb).toBeDefined()
    const bars = genFootprintBars(aapl.symbol, aapl.price, inferTick(aapl.price), 20)
    await act(async () => {
      cb!({ bars } as FootprintFrame)
    })
    // 徽标仍在，无异常（渲染不抛即通过）
    expect(container.textContent).toContain('FIXTURE FOOTPRINT · 1M')
    expect(container.textContent).toContain('TPO')
  })

  it('实盘 crypto：消费真实逐笔成交，渲染 REAL 徽标，不订阅 fixture lane', async () => {
    const btc = ALL_QUOTES.find((q) => q.symbol === 'BTC-USDT')!
    const print: TradePrint = {
      id: 1,
      time: '10:00:01.000',
      eventTime: 1_700_000_001_000,
      price: 96491.2,
      size: 0.5,
      side: 'buy',
      direction: 1,
    }
    vi.mocked(useOrderflowTrades).mockReturnValue({
      source: 'Binance USDS-M public trade',
      symbol: 'BTC-USDT',
      trades: [print],
      status: 'LIVE',
      lastUpdated: print.eventTime,
      lastEventTime: print.eventTime,
    } as ReturnType<typeof useOrderflowTrades>)
    await act(async () => root.render(<TpoProfilePanel quote={btc} onClose={() => {}} />))
    expect(container.textContent).toContain('REAL')
    expect(container.textContent).not.toContain('FIXTURE FOOTPRINT · 1M')
    expect(laneCallbacks.has('BTC-USDT:footprint')).toBe(false)
  })
})
