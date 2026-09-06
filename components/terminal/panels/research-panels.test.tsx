// @vitest-environment jsdom
// 筛选面板已改为 TSP 真实数据，其渲染与四态覆盖在 screener.test.tsx；本文件只留资讯面板。
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_NEWS, INITIAL_QUOTES } from '@/lib/market-data'
import { buildAlternativeDataSlice } from '@/lib/alternative-data-slice'
import { createAlternativeDataPlan, type AlternativeDataStore } from '../alternative-data-context'
import { NewsFeed } from '../news-feed'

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
  it('keeps research controls reachable at desktop and narrow widths', async () => {
    for (const width of [1440, 390]) {
      window.innerWidth = width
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
