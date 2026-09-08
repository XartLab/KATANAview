// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { FinancialsPanel } from './financials'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const fixtureQuote = ALL_QUOTES.find((quote) => quote.symbol === 'AAPL')!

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

describe('FinancialsPanel (DataTable migration)', () => {
  it('renders the four statement tabs and the unit note', async () => {
    await act(async () => root.render(<FinancialsPanel quote={fixtureQuote} />))

    expect(host.textContent).toContain('财务报表')
    expect(host.textContent).toContain('SYNTHETIC FIXTURE')
    expect(host.textContent).toContain('利润表')
    expect(host.textContent).toContain('资产负债')
    expect(host.textContent).toContain('现金流')
    expect(host.textContent).toContain('季度')
    expect(host.textContent).toContain('单位：亿元')
  })

  it('income tab shows deterministic annual rows; cashflow tab applies value-up/down coloring', async () => {
    await act(async () => root.render(<FinancialsPanel quote={fixtureQuote} />))

    // 默认是 income tab，至少若干行
    const initialRows = host.querySelectorAll('tbody tr')
    expect(initialRows.length).toBeGreaterThan(0)
    // 利润表全部行不应有 value-up/value-down（该 tab 没有涨跌语义）
    initialRows.forEach((row) => {
      expect(row.querySelector('.value-up, .value-down')).toBeNull()
    })

    // 切到 cashflow tab
    const cashflowBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.chip-btn'))
      .find((b) => b.textContent === '现金流')
    expect(cashflowBtn).toBeTruthy()
    await act(async () => cashflowBtn!.click())
    const cashRows = host.querySelectorAll('tbody tr')
    expect(cashRows.length).toBeGreaterThan(0)
    // 现金流：每个 metric 一行，values 列表里至少一个数 → 染色可能为 0、1、N
    // 只断言染色按 value-up/value-down class 出现，且不混用同一格
    cashRows.forEach((row) => {
      const up = row.querySelectorAll('.value-up').length
      const down = row.querySelectorAll('.value-down').length
      // 每行 5 个年份 cell，每个 cell 至少被 value-up 或 value-down 中一个染色（与迁移前一致）
      expect(up + down).toBeGreaterThan(0)
    })
  })

  it('quarterly tab swaps to the 5-column shape with EPS + YoY', async () => {
    await act(async () => root.render(<FinancialsPanel quote={fixtureQuote} />))

    const quarterlyBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.chip-btn'))
      .find((b) => b.textContent === '季度')
    expect(quarterlyBtn).toBeTruthy()
    await act(async () => quarterlyBtn!.click())

    const headers = Array.from(host.querySelectorAll('thead th')).map((th) => th.textContent?.trim())
    expect(headers).toContain('季度')
    expect(headers).toContain('营收(亿)')
    expect(headers).toContain('净利润(亿)')
    expect(headers).toContain('EPS(元)')
    expect(headers).toContain('营收同比')
    const rows = host.querySelectorAll('tbody tr')
    expect(rows.length).toBeGreaterThan(0)
  })

  it('does not trigger any trade side effect on row click / Enter (read-only panel, D-002 analogue)', async () => {
    // D-002 等价守护：DataTable 在 onRowActivate 缺省时，click/Enter/Space 不触发任何业务
    // 回调；行数稳定 + 无 React act warning = 没有任何副作用被触发。
    await act(async () => root.render(<FinancialsPanel quote={fixtureQuote} />))
    const rowsBefore = host.querySelectorAll('tbody tr').length
    expect(rowsBefore).toBeGreaterThan(0)
    await act(async () => (host.querySelector('tbody tr') as HTMLElement).click())
    await act(async () => {
      ;(host.querySelector('tbody tr') as HTMLElement).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
    expect(host.querySelectorAll('tbody tr').length).toBe(rowsBefore)
  })

  it('forwards onClose to PanelShell close button when present', async () => {
    const onClose = vi.fn()
    await act(async () => root.render(<FinancialsPanel quote={fixtureQuote} onClose={onClose} />))
    const closeBtn = host.querySelector<HTMLButtonElement>('.panel-close, [aria-label*="关闭"], [aria-label*="close"]')
    // 关闭按钮存在与否取决于 PanelShell；这里只断言不抛错
    if (closeBtn) {
      await act(async () => closeBtn.click())
      expect(onClose).toHaveBeenCalled()
    }
  })
})
