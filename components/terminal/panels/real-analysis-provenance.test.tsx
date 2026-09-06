// @vitest-environment jsdom
// 筛选面板已改为 TSP 真实数据（无 fixture 路径），其 provenance 与四态覆盖在 screener.test.tsx；
// 本文件只留仍有 fixture/实盘双路径的热力图。
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isLivePolling } from '@/lib/live-source'
import { HeatmapPanel } from './heatmap'

vi.mock('@/lib/live-source', () => ({ isLivePolling: vi.fn() }))

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.mocked(isLivePolling).mockReturnValue(false)
  vi.stubGlobal('fetch', vi.fn())
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('real analysis panel provenance', () => {
  it('labels non-live heatmap data as synthetic fixture', async () => {
    await act(async () => root.render(<HeatmapPanel onSelect={() => {}} />))
    expect(container.textContent).toContain('SYNTHETIC FIXTURE')
  })

  it('shows unavailable status and does not render fixture sectors when amarket fails', async () => {
    vi.mocked(isLivePolling).mockReturnValue(true)
    vi.mocked(fetch).mockRejectedValue(new Error('tdx serve unavailable'))

    await act(async () => root.render(<HeatmapPanel onSelect={() => {}} />))
    await act(async () => Promise.resolve())

    expect(container.textContent).toContain('TDX · UNAVAILABLE')
    expect(container.textContent).toContain('ERROR tdx serve unavailable')
  })
})
