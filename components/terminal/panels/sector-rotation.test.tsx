// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SectorRotationPanel } from './sector-rotation'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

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

describe('SectorRotationPanel (DataTable migration)', () => {
  it('renders the chart legend, table headers and sector rows from the deterministic fixture', async () => {
    await act(async () => root.render(<SectorRotationPanel />))

    expect(host.textContent).toContain('板块轮动 RRG')
    expect(host.textContent).toContain('相对强度 · 相对动量')
    expect(host.textContent).toContain('SYNTHETIC FIXTURE')

    const headers = Array.from(host.querySelectorAll('thead th')).map((th) => th.textContent?.trim())
    expect(headers).toEqual(['板块', '相对强度', '相对动量', '象限'])

    const rows = host.querySelectorAll('tbody tr')
    expect(rows.length).toBeGreaterThan(0)
  })

  it('renders one quadrant badge per row with the matching data-quadrant attribute', async () => {
    await act(async () => root.render(<SectorRotationPanel />))

    const badges = host.querySelectorAll('[data-quadrant]')
    expect(badges.length).toBe(host.querySelectorAll('tbody tr').length)

    const seen = new Set<string>()
    badges.forEach((b) => seen.add(b.getAttribute('data-quadrant') ?? ''))
    // 至少 2 个象限出现（fixture 不是单象限全集），证明 quadrant 分类在渲染层落到 cell。
    expect(seen.size).toBeGreaterThanOrEqual(2)
  })

  it('routes onSelect through DataTable onRowActivate (Enter triggers the callback)', async () => {
    const onSelect = vi.fn()
    await act(async () => root.render(<SectorRotationPanel onSelect={onSelect} />))

    const firstRow = host.querySelector('tbody tr') as HTMLElement
    expect(firstRow).toBeTruthy()
    firstRow.focus()
    expect(document.activeElement).toBe(firstRow)

    await act(async () => {
      firstRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onSelect).toHaveBeenCalledWith(expect.any(String))
  })

  it('does not issue any network fetch (symbol-free panel, no live data path)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('SectorRotationPanel must not call fetch')
    })
    try {
      await act(async () => root.render(<SectorRotationPanel />))
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('supports DataTable keyboard navigation: ArrowDown moves focus to the next row', async () => {
    await act(async () => root.render(<SectorRotationPanel />))

    const firstRow = host.querySelector('tbody tr') as HTMLElement
    expect(firstRow).toBeTruthy()
    firstRow.focus()
    expect(document.activeElement).toBe(firstRow)

    await act(async () => {
      firstRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    const secondRow = host.querySelectorAll('tbody tr')[1] as HTMLElement
    expect(document.activeElement).toBe(secondRow)
  })
})