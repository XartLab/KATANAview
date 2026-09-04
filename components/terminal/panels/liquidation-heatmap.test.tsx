// liquidation-heatmap.test.tsx —— Phase 3.1 清算热图面板冒烟测试（jsdom）。
// 挂载验证（主 loop 补）：纯逻辑已有 lib/liquidation-market.test.ts + lib/use-liquidation-events.test.ts
// 覆盖；本文件证明面板在 fixture / 实盘两条路径下都能真实挂载。useLiquidationEvents 被 mock，
// 面板只消费返回的 state，浏览器绝不打 /api/aliquidation 之外的东西。
// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { LiquidationHeatmapPanel } from './liquidation-heatmap'
import { useLiquidationEvents } from '@/lib/use-liquidation-events'
import type * as LiqModule from '@/lib/use-liquidation-events'
import type { LiquidationState } from '@/lib/use-liquidation-events'

vi.mock('@/lib/use-liquidation-events', async (importOriginal) => {
  const actual = await importOriginal<typeof LiqModule>()
  return { ...actual, useLiquidationEvents: vi.fn() }
})

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

function baseState(overrides: Partial<LiquidationState>): LiquidationState {
  return {
    source: null,
    symbol: 'BTC-USDT',
    status: 'EMPTY',
    reason: 'connecting',
    events: [],
    live: false,
    lastUpdated: null,
    lastEventTime: null,
    error: null,
    cursor: null,
    ...overrides,
  }
}

beforeEach(() => {
  vi.mocked(useLiquidationEvents).mockReturnValue(baseState({}))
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

describe('LiquidationHeatmapPanel', () => {
  it('fixture 数据源：渲染 SIM · FIXTURE 徽标与合成来源标注', async () => {
    vi.mocked(useLiquidationEvents).mockReturnValue(
      baseState({ source: 'fixture', status: 'LIVE', live: true, lastEventTime: 1_700_000_000_000 }),
    )
    const btc = ALL_QUOTES.find((q) => q.symbol === 'BTC-USDT')!
    await act(async () => root.render(<LiquidationHeatmapPanel quote={btc} onClose={() => {}} />))
    expect(container.textContent).toContain('SIM · FIXTURE')
    expect(container.textContent).toContain('SYNTHETIC FIXTURE')
    expect(container.textContent).not.toContain('UNSUPPORTED SYMBOL')
  })

  it('实盘 Binance 数据源：渲染 LIVE 徽标与清算标题', async () => {
    vi.mocked(useLiquidationEvents).mockReturnValue(
      baseState({
        source: 'binance-usds-m-futures',
        status: 'LIVE',
        live: true,
        lastEventTime: 1_700_000_000_000,
        events: [{ symbol: 'BTCUSDT', side: 'sell', price: 95000, qty: 1.2, notional: 114000, time: 1_700_000_000 }],
      }),
    )
    const btc = ALL_QUOTES.find((q) => q.symbol === 'BTC-USDT')!
    await act(async () => root.render(<LiquidationHeatmapPanel quote={btc} onClose={() => {}} />))
    expect(container.textContent).toContain('LIVE')
    expect(container.textContent).toContain('LIQUIDATION')
    expect(container.textContent).not.toContain('SIM · FIXTURE')
  })

  it('UNSUPPORTED 状态诚实标注，不落到 fixture', async () => {
    vi.mocked(useLiquidationEvents).mockReturnValue(
      baseState({ source: null, status: 'UNSUPPORTED', reason: 'unsupported-symbol', error: 'unsupported liquidation symbol: XXX' }),
    )
    const fake = { ...ALL_QUOTES[0], symbol: 'XXX-YYY', universe: 'crypto' } as typeof ALL_QUOTES[0]
    await act(async () => root.render(<LiquidationHeatmapPanel quote={fake} onClose={() => {}} />))
    expect(container.textContent).toContain('UNSUPPORTED SYMBOL')
    expect(container.textContent).not.toContain('SIM · FIXTURE')
  })
})
