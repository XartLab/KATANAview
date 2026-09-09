// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ShareholdingPanel } from './shareholding'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const ashareQuote = {
  symbol: '600519.SS',
  name: '贵州茅台',
  market: 'SSE',
  price: 1462,
  prevClose: 1448.9,
  open: 1450,
  high: 1468.8,
  low: 1446.5,
  volume: 2_860_000,
  universe: 'cn' as const,
}

const nonAShareQuote = {
  symbol: 'AAPL',
  name: '苹果',
  market: 'NASDAQ',
  price: 228.44,
  prevClose: 226.1,
  open: 226.8,
  high: 229.3,
  low: 225.9,
  volume: 48_213_000,
  universe: 'us' as const,
}

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('ShareholdingPanel (DataTable migration)', () => {
  it('renders the three view tabs and the breakdown chart for an A-share symbol', async () => {
    await act(async () => root.render(<ShareholdingPanel quote={ashareQuote} />))

    expect(host.textContent).toContain('股东结构 · 600519.SS')
    expect(host.textContent).toContain('SYNTHETIC FIXTURE')
    expect(host.textContent).toContain('结构')
    expect(host.textContent).toContain('趋势')
    expect(host.textContent).toContain('十大股东')
  })

  it('switches to the holders table with the expected 4 columns and rows', async () => {
    await act(async () => root.render(<ShareholdingPanel quote={ashareQuote} />))

    const holdersBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.chip-btn')).find(
      (b) => b.textContent === '十大股东',
    )
    expect(holdersBtn).toBeTruthy()
    await act(async () => holdersBtn!.click())

    const headers = Array.from(host.querySelectorAll('thead th')).map((th) => th.textContent?.trim())
    expect(headers).toEqual(['股东名称', '占比', '持股(万股)', '环比'])

    const rows = host.querySelectorAll('tbody tr')
    expect(rows.length).toBeGreaterThan(0)
    // 环比列应当按 value-up / value-down 上色（D-004 走主题变量）。
    const toneCells = host.querySelectorAll('.value-up, .value-down')
    expect(toneCells.length).toBeGreaterThan(0)
  })

  it('shows the 不适用 status and does not render any chart/table for non-A-share symbols', async () => {
    await act(async () => root.render(<ShareholdingPanel quote={nonAShareQuote} />))

    expect(host.textContent).toContain('股东结构 · AAPL')
    expect(host.textContent).toContain('该品种非 A 股，股东结构面板不适用')
    expect(host.querySelector('tbody')).toBeNull()
    // tab 仍渲染（用户可手动切），但不论切到哪个视图都只显示「不适用」。
  })

  it('does not issue any network fetch when rendering either A-share or non-A-share quotes', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('ShareholdingPanel must not call fetch')
    })
    try {
      await act(async () => root.render(<ShareholdingPanel quote={ashareQuote} />))
      await act(async () => root.unmount())
      host.remove()
      host = document.createElement('div')
      document.body.append(host)
      root = createRoot(host)
      await act(async () => root.render(<ShareholdingPanel quote={nonAShareQuote} />))
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('Enter on a holders row does not trigger any trade side effect (read-only panel, D-002 analogue)', async () => {
    await act(async () => root.render(<ShareholdingPanel quote={ashareQuote} />))
    const holdersBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.chip-btn')).find(
      (b) => b.textContent === '十大股东',
    )
    await act(async () => holdersBtn!.click())

    const rowsBefore = host.querySelectorAll('tbody tr').length
    expect(rowsBefore).toBeGreaterThan(0)
    await act(async () => {
      (host.querySelector('tbody tr') as HTMLElement).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
    expect(host.querySelectorAll('tbody tr').length).toBe(rowsBefore)
  })
})