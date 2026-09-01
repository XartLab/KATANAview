// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_QUOTES } from '@/lib/market-data'
import { isLivePolling } from '@/lib/live-source'
import { HeatmapPanel } from './heatmap'
import { ScreenerPanel } from './screener'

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
  it('labels non-live screener and heatmap data as synthetic fixture', async () => {
    await act(async () => {
      root.render(<ScreenerPanel quotes={ALL_QUOTES.slice(0, 1)} onSelect={() => {}} />)
    })
    expect(container.textContent).toContain('SYNTHETIC FIXTURE')

    await act(async () => root.render(<HeatmapPanel onSelect={() => {}} />))
    expect(container.textContent).toContain('SYNTHETIC FIXTURE')
  })

  it('shows unavailable status and does not render fixture sectors when amarket fails', async () => {
    vi.mocked(isLivePolling).mockReturnValue(true)
    vi.mocked(fetch).mockRejectedValue(new Error('tdx serve unavailable'))

    await act(async () => {
      root.render(<ScreenerPanel quotes={ALL_QUOTES.slice(0, 1)} onSelect={() => {}} />)
      await Promise.resolve()
    })
    expect(container.textContent).toContain('TDX · UNAVAILABLE')
    expect(container.textContent).toContain('ERROR tdx serve unavailable')
    expect(container.textContent).not.toContain('市盈率')

    await act(async () => root.render(<HeatmapPanel onSelect={() => {}} />))
    await act(async () => Promise.resolve())
    expect(container.textContent).toContain('TDX · UNAVAILABLE')
    expect(container.textContent).toContain('ERROR tdx serve unavailable')
  })
})
