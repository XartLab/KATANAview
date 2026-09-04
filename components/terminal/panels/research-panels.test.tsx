// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_NEWS, INITIAL_QUOTES } from '@/lib/market-data'
import { buildAlternativeDataSlice } from '@/lib/alternative-data-slice'
import { createAlternativeDataPlan, type AlternativeDataStore } from '../alternative-data-context'
import { NewsFeed } from '../news-feed'
import { ScreenerPanel } from './screener'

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

describe('research panel surfaces', () => {
  it('filters the screener and routes a selected symbol', async () => {
    const onSelect = vi.fn()
    await act(async () => root.render(<ScreenerPanel quotes={INITIAL_QUOTES.slice(0, 8)} onSelect={onSelect} />))

    expect(host.textContent).toContain('筛选器 SCR')
    expect(host.textContent).toContain('SYNTHETIC FIXTURE')
    const gainers = Array.from(host.querySelectorAll<HTMLButtonElement>('.chip-btn'))
      .find((button) => button.textContent?.includes('上涨'))
    expect(gainers).toBeTruthy()
    await act(async () => gainers!.click())
    expect(host.querySelectorAll('tbody tr').length).toBeGreaterThan(0)
    await act(async () => (host.querySelector('tbody tr') as HTMLElement).click())
    expect(onSelect).toHaveBeenCalled()
  })
  it('keeps research controls reachable at desktop and narrow widths', async () => {
    for (const width of [1440, 390]) {
      window.innerWidth = width
      await act(async () => root.render(
        <ScreenerPanel quotes={INITIAL_QUOTES.slice(0, 4)} onSelect={vi.fn()} />,
      ))
      expect(host.textContent).toContain('筛选器 SCR')
      expect(host.querySelector('.screener-filters')).toBeTruthy()
      await act(async () => root.render(
        <NewsFeed news={INITIAL_NEWS} symbol={INITIAL_QUOTES[0]!.symbol} />,
      ))
      expect(host.querySelector('[aria-label="新闻筛选"]')).toBeTruthy()
      expect(host.querySelector('[aria-label="分析快照（只读）"]')).toBeTruthy()
    }
  })
  it('filters news observations and keeps the surface read-only', async () => {
    const symbol = INITIAL_QUOTES[0]!.symbol
    const slice = buildAlternativeDataSlice(createAlternativeDataPlan('SSE', symbol, '1D'))
    const alternativeData: AlternativeDataStore = {
      get: () => ({ status: 'ready', slice }),
      request: vi.fn(),
      saveSnapshot: vi.fn(async () => 'snapshot-1'),
      restoreSnapshot: vi.fn(async () => slice),
      latestSnapshotId: null,
    }
    await act(async () => root.render(
      <NewsFeed news={INITIAL_NEWS} symbol={symbol} alternativeData={alternativeData} />,
    ))

    expect(host.textContent).toContain('资讯 NEWS')
    const search = host.querySelector<HTMLInputElement>('[aria-label="搜索标题、类别或来源"]')!
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setValue.call(search, '不存在的新闻')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.textContent).toContain('所选筛选条件暂无')
    expect(host.textContent).toContain('只读 · 不触交易')
    expect(host.textContent).not.toContain('下单')
  })
})
