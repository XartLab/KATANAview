// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import type { TapeFrame } from '@/lib/kd-feed'
import { TapePanel } from './tape'
import type * as FeedModule from '@/lib/kd-feed'
import type * as OrderflowModule from '@/lib/orderflow-live'

vi.mock('@/lib/kd-feed', async (importOriginal) => {
  const actual = await importOriginal<typeof FeedModule>()
  return { ...actual, subscribeLane: vi.fn() }
})

vi.mock('@/lib/orderflow-live', async (importOriginal) => {
  const actual = await importOriginal<typeof OrderflowModule>()
  return { ...actual, useOrderflowTrades: vi.fn() }
})

import { subscribeLane } from '@/lib/kd-feed'
import { useOrderflowTrades, type OrderflowTradeState } from '@/lib/orderflow-live'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const fixtureQuote = ALL_QUOTES.find((quote) => quote.symbol === 'AAPL')!
const liveQuote = ALL_QUOTES.find((quote) => quote.symbol === 'BTC-USDT')!

function liveState(overrides: Partial<OrderflowTradeState> = {}): OrderflowTradeState {
  return {
    source: 'Binance USDS-M public trade',
    symbol: liveQuote.symbol,
    status: 'LIVE',
    trades: [],
    lastUpdated: null,
    lastEventTime: null,
    ...overrides,
  }
}

let container: HTMLDivElement
let root: Root
let emitFrame: ((frame: TapeFrame, seq: number) => void) | undefined

beforeEach(() => {
  emitFrame = undefined
  vi.mocked(subscribeLane).mockReset()
  vi.mocked(subscribeLane).mockImplementation((_symbol, _lane, callback) => {
    emitFrame = callback
    return () => {}
  })
  vi.mocked(useOrderflowTrades).mockReturnValue(liveState({ source: null, status: 'UNSUPPORTED', symbol: fixtureQuote.symbol }))
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('TapePanel PanelShell 展示契约', () => {
  it('在 fixture 态显示统一 shell metadata/source、设置约束和关闭回调', async () => {
    const onClose = vi.fn()
    const onConfigChange = vi.fn()
    await act(async () => root.render(<TapePanel quote={fixtureQuote} onClose={onClose} onConfigChange={onConfigChange} />))

    await act(async () => {
      emitFrame?.({
        prints: [{ id: 9000, time: '10:00:00', price: fixtureQuote.price, size: 5, side: 'buy' }],
      }, 1)
    })
    const shell = container.querySelector('.panel.panel-density-compact')
    expect(shell).not.toBeNull()
    expect(shell?.getAttribute('role')).toBe('region')
    expect(shell?.textContent).toContain(fixtureQuote.symbol)
    expect(shell?.textContent).toContain('FIXTURE PLAYBACK')
    expect(container.querySelectorAll('.tape-row').length).toBeGreaterThan(0)
    expect(shell?.textContent).toContain('买')
    expect(shell?.textContent).toContain('卖')
    expect(shell?.querySelector('.panel-header')?.classList.contains('panel-drag-handle')).toBe(true)
    expect(shell?.querySelector('.panel-toolbar')?.classList.contains('no-drag')).toBe(true)

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="TAPE 设置"]')?.click())
    const separated = document.body.querySelector<HTMLFieldSetElement>('.tape-sep-fieldset')
    expect(separated?.disabled).toBe(true)
    expect(separated?.title).toContain('仅在聚合打印关闭时生效')

    const aggregateToggle = document.querySelector<HTMLInputElement>('.settings-field-flag input')
    expect(aggregateToggle?.checked).toBe(true)
    await act(async () => aggregateToggle?.click())
    expect(onConfigChange).toHaveBeenCalledWith(expect.objectContaining({ aggregate: false }))


    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="关闭面板"]')?.click())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('冻结时后台帧只增加待更新角标，不改变可见行', async () => {
    await act(async () => root.render(<TapePanel quote={fixtureQuote} />))
    const rowCount = container.querySelectorAll('.tape-row').length
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="冻结 TAPE"]')?.click())

    await act(async () => {
      emitFrame?.(
        {
          prints: [
            { id: 9001, time: '10:00:01', price: fixtureQuote.price, size: 7, side: 'buy' },
            { id: 9002, time: '10:00:02', price: fixtureQuote.price, size: 9, side: 'buy' },
          ],
        },
        1,
      )
    })

    expect(container.querySelectorAll('.tape-row')).toHaveLength(rowCount)
    expect(container.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.querySelector('.tape-freeze-badge')?.textContent).toContain('+2')
  })

  it('实时环形缓冲达到上限后仍统计新成交', async () => {
    const firstBatch = Array.from({ length: 240 }, (_, index) => ({
      id: 10_000 + index,
      time: '10:00:01',
      price: liveQuote.price,
      size: 1,
      side: 'buy' as const,
    }))
    vi.mocked(useOrderflowTrades).mockReturnValue(liveState({ trades: firstBatch }))
    await act(async () => root.render(<TapePanel quote={liveQuote} />))
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="冻结 TAPE"]')?.click())

    const nextBatch = [
      { id: 20_000, time: '10:00:02', price: liveQuote.price, size: 2, side: 'buy' as const },
      ...firstBatch.slice(0, -1),
    ]
    vi.mocked(useOrderflowTrades).mockReturnValue(liveState({ trades: nextBatch }))
    await act(async () => root.render(<TapePanel quote={liveQuote} />))

    expect(container.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.getAttribute('aria-label')).toContain(
      '1 笔待更新',
    )
  })

  it('时间列按设置显示三位毫秒', async () => {
    await act(async () => root.render(<TapePanel quote={fixtureQuote} config={{ aggregate: false, showMilliseconds: true }} />))
    await act(async () => {
      emitFrame?.(
        {
          prints: [{ id: 9010, time: '10:00:01.25', price: fixtureQuote.price, size: 3, side: 'buy' }],
        },
        1,
      )
    })

    expect(container.querySelector('.tape-time')?.textContent).toMatch(/^\d{2}:\d{2}:\d{2}\.\d{3}$/)
  })

  it('真实 provider ERROR 保留来源与原因且不回退 fixture 行', async () => {
    vi.mocked(useOrderflowTrades).mockReturnValue(liveState({
      status: 'ERROR',
      trades: [],
      error: { code: 'SOCKET_ERROR', message: 'provider unavailable' },
    }))

    await act(async () => root.render(<TapePanel quote={liveQuote} />))

    expect(vi.mocked(subscribeLane)).not.toHaveBeenCalled()
    expect(container.textContent).toContain('ERROR')
    expect(container.textContent).toContain('provider unavailable')
    expect(container.textContent).not.toContain('FIXTURE PLAYBACK')
    expect(container.querySelectorAll('.tape-row')).toHaveLength(0)
  })

  it('真实 provider STALE 保留既有可见成交并显示来源状态', async () => {
    vi.mocked(useOrderflowTrades).mockReturnValue(liveState({
      status: 'STALE',
      trades: [{ id: 77, time: '10:00:03', price: liveQuote.price, size: 4, side: 'sell' }],
      lastUpdated: 100,
    }))

    await act(async () => root.render(<TapePanel quote={liveQuote} />))

    expect(container.textContent).toContain('STALE')
    expect(container.textContent).toContain('Binance USDS-M public trade')
    expect(container.querySelectorAll('.tape-row')).toHaveLength(1)
    expect(container.textContent).not.toContain('FIXTURE PLAYBACK')
  })
})

describe('TapePanel 滚动锚定', () => {
  // 实测缺陷（真实 OS 滚轮，2026-09-17）：滚到 scrollTop=184 后手离开鼠标，3 秒内自行漂到 118，
  // 因为新成交插在列表顶部却不补偿滚动位置。契约：用户不在顶部时视口内容不动；在顶部时跟随最新。
  function stubScrollGeometry(el: HTMLElement, heightRef: { value: number }) {
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => heightRef.value })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 200 })
  }

  it('回溯态插入新行时把 scrollTop 加上新增高度，视口内容不动', async () => {
    await act(async () => root.render(<TapePanel quote={fixtureQuote} onClose={() => {}} />))
    await act(async () => {
      emitFrame?.({ prints: [{ id: 1, time: '10:00:00', price: fixtureQuote.price, size: 1, side: 'buy' }] }, 1)
    })
    const scroller = container.querySelector<HTMLElement>('.tape-scroll')!
    const height = { value: 600 }
    stubScrollGeometry(scroller, height)

    // 用户滚到中段（非顶部）
    scroller.scrollTop = 184
    await act(async () => {
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }))
    })

    // 新成交到达，列表长高 40px
    height.value = 640
    await act(async () => {
      emitFrame?.({
        prints: [
          { id: 2, time: '10:00:01', price: fixtureQuote.price, size: 2, side: 'sell' },
          { id: 3, time: '10:00:02', price: fixtureQuote.price, size: 3, side: 'buy' },
        ],
      }, 2)
    })

    expect(scroller.scrollTop).toBe(224) // 184 + 40：视口里的那几笔没动
  })

  it('停在顶部时不补偿，继续跟随最新成交', async () => {
    await act(async () => root.render(<TapePanel quote={fixtureQuote} onClose={() => {}} />))
    await act(async () => {
      emitFrame?.({ prints: [{ id: 11, time: '10:00:00', price: fixtureQuote.price, size: 1, side: 'buy' }] }, 1)
    })
    const scroller = container.querySelector<HTMLElement>('.tape-scroll')!
    const height = { value: 600 }
    stubScrollGeometry(scroller, height)

    scroller.scrollTop = 0
    await act(async () => {
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }))
    })

    height.value = 660
    await act(async () => {
      emitFrame?.({ prints: [{ id: 12, time: '10:00:01', price: fixtureQuote.price, size: 2, side: 'sell' }] }, 2)
    })

    expect(scroller.scrollTop).toBe(0)
  })
})
